# SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
# SPDX-License-Identifier: AGPL-3.0-or-later
"""ROOM chat privacy at the database, transaction and actual HTTP boundaries."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import http.client
from http.server import ThreadingHTTPServer
import json
import multiprocessing
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from integral_emulator.api import LeagueApplication, create_handler, run_server
from integral_emulator.database import (
    AuthorityDatabase, BASELINE_SCHEMA_SQL, DATABASE_APPLICATION_ID, SCHEMA_BASELINE_VERSION,
)
from integral_emulator.errors import ValidationError
from integral_emulator.room_session_policy import RoomSessionPolicy
from integral_emulator.sqlite_room import SQLiteRoomManager
from integral_emulator.storage import LeagueStorage


SECRET = "private-chat-sentinel-9d304cbf"


def relay_leave(root, user_id):
    database = AuthorityDatabase(root)
    database.initialize()
    SQLiteRoomManager(database, "primary").leave_room(user_id)


class RoomChatPrivacyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.database = AuthorityDatabase(self.root)
        self.database.initialize()
        self.manager = SQLiteRoomManager(self.database, "primary", enabled_link_rooms=(1, 2))
        self.tokens = {}
        for name in ("a", "b", "c", "d"):
            self.seed(name)

    def seed(self, name, server="primary"):
        now = self.manager._now_ms()
        token = f"token-{server}-{name}"
        with self.database.transaction(write=True) as connection:
            connection.execute(
                "INSERT OR IGNORE INTO users VALUES (?, ?, ?, NULL, 'hash', 'active', 0, ?, ?)",
                (name, name, name, now, now),
            )
            connection.execute(
                "INSERT INTO auth_sessions (token_digest, user_id, server_id, created_at_ms, expires_at_ms, last_access_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
                (token, name, server, now, now + 86400000, now),
            )
        self.tokens[(server, name)] = token

    def create(self, manager=None, name="a", mode="link_cable"):
        manager = manager or self.manager
        return manager.create_room(mode, name, name, self.tokens[(manager.server_id, name)])

    def join(self, room, name="b", manager=None):
        manager = manager or self.manager
        return manager.join_room_by_code(room.room_code, name, name, self.tokens[(manager.server_id, name)])

    def chat(self, room, name="a", text=SECRET, manager=None):
        return (manager or self.manager).add_chat(room.room_number, name, name, text)

    def test_normal_shape_limit_fifo_and_no_sqlite_payload(self):
        room = self.join(self.create())
        message = self.chat(room, text="あ" * 160).chat[-1]
        self.assertEqual(set(message), {"username", "message", "created_at"})
        self.assertEqual(message["username"], "a")
        datetime.fromisoformat(message["created_at"])
        for text in ("", "  ", "あ" * 161):
            with self.assertRaises(ValidationError):
                self.chat(room, text=text)
        for index in range(40):
            self.chat(room, text=f"entry-{index}")
        history = self.manager.chat_for_viewer(self.manager.room(room.room_number), "b")
        self.assertEqual([m["message"] for m in history], [f"entry-{i}" for i in range(8, 40)])
        self.assertEqual(self.database.room_chat._buffers[("primary", room.room_number)][1].maxlen, 32)
        self.chat(room)
        with self.database.connect() as connection:
            self.assertNotIn("room_chat", self.database._table_names(connection))
            self.assertNotIn(SECRET, "\n".join(connection.iterdump()))
        for suffix in ("", "-wal"):
            path = Path(str(self.database.path) + suffix)
            if path.exists():
                self.assertNotIn(SECRET.encode(), path.read_bytes())

    def test_other_room_and_server_are_isolated(self):
        first = self.join(self.create())
        self.chat(first)
        other = self.create(name="c")
        self.assertEqual(self.manager.chat_for_viewer(other, "c"), [])
        secondary = SQLiteRoomManager(self.database, "secondary", enabled_link_rooms=(1,))
        self.seed("a", "secondary")
        second = self.create(manager=secondary)
        self.assertEqual(secondary.chat_for_viewer(second, "a"), [])
        self.chat(second, text="secondary-only", manager=secondary)
        self.assertEqual(self.manager.chat_for_viewer(first, "b")[-1]["message"], SECRET)
        self.assertEqual(secondary.chat_for_viewer(second, "a")[-1]["message"], "secondary-only")

    def test_nonmember_cannot_read_or_send_even_with_code(self):
        room = self.chat(self.join(self.create()))
        for viewer in ("", "c", "d"):
            self.assertEqual(self.manager.chat_for_viewer(room, viewer), [])
            with self.assertRaises(ValidationError):
                self.chat(room, name=viewer)
        self.assertEqual(len(self.manager.chat_for_viewer(room, "b")), 1)

    def test_membership_change_discards_even_when_time_is_identical(self):
        room = self.create()
        self.chat(room, text="owner-alone")
        room = self.join(room)
        self.assertEqual(room.chat, [])
        old = self.chat(room)
        with patch.object(self.manager, "_now_ms", return_value=1234567890000):
            self.manager.leave_room("b")
            self.assertEqual(self.manager.room(room.room_number).chat, [])
            current = self.join(self.manager.room(room.room_number), "c")
        self.assertEqual(self.manager.chat_for_viewer(old, "a"), [])
        self.assertEqual(self.manager.chat_for_viewer(old, "b"), [])
        self.assertEqual(current.chat, [])
        fresh = self.chat(current, text="new-group")
        # Serializing an old snapshot must not erase the new group's messages.
        self.assertEqual(self.manager.chat_for_viewer(old, "a"), [])
        self.assertEqual(self.manager.chat_for_viewer(fresh, "c")[-1]["message"], "new-group")
        self.assertEqual(len(self.database.room_chat._buffers), 1)

    def test_timeout_clears_history_but_heartbeat_keeps_it(self):
        room = self.chat(self.join(self.create()))
        self.manager.heartbeat("b", self.tokens[("primary", "b")])
        self.assertEqual(len(self.manager.chat_for_viewer(room, "b")), 1)
        with self.database.transaction(write=True) as connection:
            connection.execute("UPDATE room_members SET last_seen_at_ms=1 WHERE user_id='b'")
        self.manager.prune_stale_users()
        self.assertEqual(self.manager.room(room.room_number).chat, [])
        self.assertEqual(self.database.room_chat._buffers, {})
        self.assertEqual(self.join(self.manager.room(room.room_number), "c").chat, [])

    def test_creator_timeout_idle_close_and_game_end_clear(self):
        for action in ("timeout", "idle", "end", "close"):
            with self.subTest(action=action):
                room = self.chat(self.join(self.create()))
                if action == "timeout":
                    with self.database.transaction(write=True) as connection:
                        connection.execute("UPDATE room_members SET last_seen_at_ms=1")
                    self.manager.prune_stale_users()
                elif action == "idle":
                    self.manager.prune_idle_rooms(RoomSessionPolicy(waiting_room_idle_seconds=1), datetime.now(timezone.utc) + timedelta(seconds=5))
                elif action == "end":
                    self.manager.set_link_session(room.room_number, "test-session")
                    self.manager.end_game_for_room(room.room_number)
                else:
                    self.manager.leave_room("a")
                self.assertEqual(self.database.room_chat._buffers, {})
                self.manager.leave_room("a")

    def test_room_number_reuse_and_process_restart_do_not_inherit(self):
        self.manager = SQLiteRoomManager(self.database, "primary", enabled_link_rooms=(1,))
        old = self.chat(self.join(self.create()))
        self.manager.leave_room("a")
        new = self.join(self.create())
        self.assertEqual(new.room_number, old.room_number)
        self.assertNotEqual(new.chat_generation, old.chat_generation)
        self.assertEqual(self.manager.chat_for_viewer(old, "a"), [])
        self.chat(new)
        restarted_db = AuthorityDatabase(self.root)
        restarted_db.initialize()
        restarted = SQLiteRoomManager(restarted_db, "primary")
        self.assertEqual(restarted.room(new.room_number).chat, [])
        self.assertEqual(len(restarted.room(new.room_number).users), 2)

    def test_outer_rollback_neither_clears_nor_publishes_messages(self):
        room = self.chat(self.join(self.create()))
        with self.assertRaisesRegex(RuntimeError, "rollback"):
            with self.database.write_unit():
                self.manager.leave_room("b")
                raise RuntimeError("rollback")
        self.assertEqual(self.manager.chat_for_viewer(room, "b")[-1]["message"], SECRET)
        with self.assertRaises(RuntimeError):
            with self.database.write_unit():
                self.chat(room, text="must-not-publish")
                raise RuntimeError("rollback")
        self.assertEqual([m["message"] for m in self.manager.room(room.room_number).chat], [SECRET])
        with self.database.write_unit():
            self.manager.leave_room("b")
        self.assertEqual(self.database.room_chat._buffers, {})

    def test_sqlite_commit_failure_does_not_publish(self):
        room = self.chat(self.join(self.create()))
        @contextmanager
        def failing_connection():
            with original() as connection:
                class FailedCommit:
                    def __getattr__(self, name):
                        return getattr(connection, name)
                    def commit(self):
                        raise sqlite3.OperationalError("injected commit failure")
                yield FailedCommit()
        original = self.database.connect
        with patch.object(self.database, "connect", side_effect=failing_connection):
            with self.assertRaises(sqlite3.OperationalError):
                self.chat(room, text="must-not-publish")
        self.assertEqual([m["message"] for m in self.manager.room(room.room_number).chat], [SECRET])
        with patch.object(self.database, "connect", side_effect=failing_connection):
            with self.assertRaises(sqlite3.OperationalError):
                self.manager.leave_room("b")
        self.assertEqual(len(self.manager.room(room.room_number).users), 2)
        self.assertEqual(self.manager.chat_for_viewer(room, "b")[-1]["message"], SECRET)

    def test_parallel_send_leave_join_and_old_snapshot_reads(self):
        old = self.chat(self.join(self.create()))
        start = threading.Barrier(3)
        def sender():
            start.wait(timeout=5)
            for _ in range(35):
                try:
                    self.chat(old, name="b")
                except ValidationError:
                    pass
        def membership():
            start.wait(timeout=5)
            self.manager.leave_room("b")
            return self.join(self.manager.room(old.room_number), "c")
        def reader():
            start.wait(timeout=5)
            for _ in range(35):
                self.manager.chat_for_viewer(old, "b")
        with ThreadPoolExecutor(max_workers=3) as pool:
            futures = [pool.submit(f) for f in (sender, membership, reader)]
            for future in futures:
                future.result(timeout=15)
        current = self.manager.room(old.room_number)
        self.assertEqual(self.manager.chat_for_viewer(current, "c"), [])
        self.assertEqual(self.manager.chat_for_viewer(old, "b"), [])
        self.assertEqual(self.database.room_chat._buffers, {})

    def test_parallel_sends_keep_32_whole_ordered_messages(self):
        room = self.join(self.create())
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda i: self.chat(room, name="a" if i % 2 else "b", text=f"unique-{i}"), range(80)))
        messages = self.manager.room(room.room_number).chat
        self.assertEqual(len(messages), 32)
        self.assertEqual(len({m["message"] for m in messages}), 32)
        # A snapshot is a copy, never a mutable reference into the buffer.
        messages[0]["message"] = "changed-copy"
        self.assertNotIn("changed-copy", [m["message"] for m in self.manager.room(room.room_number).chat])

    def test_relay_process_invalidation_and_cleanup(self):
        room = self.chat(self.join(self.create()))
        context = multiprocessing.get_context("spawn")
        process = context.Process(target=relay_leave, args=(str(self.root), "b"))
        process.start()
        process.join(timeout=15)
        self.assertEqual(process.exitcode, 0)
        self.assertEqual(self.manager.chat_for_viewer(room, "a"), [])
        self.assertEqual(self.database.room_chat._buffers, {})
        self.assertEqual(self.join(self.manager.room(room.room_number), "c").chat, [])
        # The normal sweeper also discards unreachable buffers without a poll.
        current = self.chat(self.manager.room(room.room_number))
        relay_db = AuthorityDatabase(self.root)
        SQLiteRoomManager(relay_db, "primary").leave_room("a")
        self.manager.prune_chat_buffers()
        self.assertEqual(self.database.room_chat._buffers, {})
        self.assertEqual(self.manager.chat_for_viewer(current, "c"), [])

    def test_new_backup_contains_no_chat(self):
        self.chat(self.join(self.create()))
        backup = self.database.backup(self.root / "backup.sqlite3")
        self.assertNotIn(SECRET.encode(), backup.read_bytes())
        with sqlite3.connect(backup) as connection:
            self.assertNotIn("room_chat", {row[0] for row in connection.execute("SELECT name FROM sqlite_master")})
            self.assertEqual(connection.execute("SELECT count(*) FROM room_members").fetchone()[0], 2)

    def test_v2_migration_removes_history_preserves_room_auth_and_sav(self):
        legacy_root = self.root / "legacy"
        data_dir = legacy_root / "data"
        data_dir.mkdir(parents=True)
        path = data_dir / "integral_emulator.sqlite3"
        old_schema = BASELINE_SCHEMA_SQL.replace("            chat_generation TEXT NOT NULL,\n", "")
        with sqlite3.connect(path) as connection:
            connection.executescript(old_schema)
            connection.executescript("""
                CREATE TABLE room_chat (
                    message_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    server_id TEXT NOT NULL, room_number INTEGER NOT NULL,
                    user_id TEXT NOT NULL REFERENCES users(user_id),
                    username_snapshot TEXT NOT NULL, message TEXT NOT NULL,
                    created_at_ms INTEGER NOT NULL,
                    FOREIGN KEY (server_id, room_number) REFERENCES rooms(server_id, room_number) ON DELETE CASCADE);
                CREATE INDEX room_chat_recent_idx ON room_chat(server_id, room_number, message_id DESC);
            """)
            connection.execute(f"PRAGMA application_id={DATABASE_APPLICATION_ID}")
            connection.execute("PRAGMA user_version=2")
            connection.execute("INSERT INTO users VALUES ('old', 'old', 'old', NULL, 'password-hash', 'active', 0, 1, 1)")
            connection.execute("INSERT INTO auth_sessions VALUES ('token', 'old', 'primary', 1, 9999999999999, 1, NULL)")
            connection.execute("INSERT INTO rooms VALUES ('primary', 1, 'link_cable', '12345', 'old', 'trade', 0, NULL, 1, 1, NULL)")
            connection.execute("INSERT INTO room_members VALUES ('primary', 1, 'old', 1, 'old', 1, NULL, 1, 1, 1, 1, 1, 'token')")
            connection.execute("INSERT INTO room_chat (server_id, room_number, user_id, username_snapshot, message, created_at_ms) VALUES ('primary', 1, 'old', 'old', ?, 1)", (SECRET,))
        sav = legacy_root / "saves" / "unchanged.sav"
        sav.parent.mkdir()
        sav.write_bytes(b"existing-save")
        upgraded = AuthorityDatabase(legacy_root)
        upgraded.initialize()
        upgraded.initialize()
        self.assertTrue(upgraded.integrity_report()["ok"])
        self.assertEqual(upgraded.integrity_report()["schema_version"], SCHEMA_BASELINE_VERSION)
        room = SQLiteRoomManager(upgraded, "primary").room(1)
        self.assertEqual((room.room_code, room.link_mode, room.users[0]["ready"], room.chat), ("12345", "trade", True, []))
        with upgraded.connect() as connection:
            self.assertEqual(connection.execute("SELECT password_hash FROM users").fetchone()[0], "password-hash")
            self.assertEqual(connection.execute("SELECT token_digest FROM auth_sessions").fetchone()[0], "token")
        self.assertEqual(sav.read_bytes(), b"existing-save")
        self.assertNotIn(SECRET.encode(), path.read_bytes())
        backup = upgraded.backup(legacy_root / "new-backup.sqlite3")
        self.assertNotIn(SECRET.encode(), backup.read_bytes())

    def test_interrupted_migration_cleanup_resumes_before_serving(self):
        with self.database.connect() as connection:
            # The schema migration has committed but its cleanup was interrupted.
            from integral_emulator.database import SCHEMA_CHAT_CLEANUP_VERSION
            connection.execute(f"PRAGMA user_version={SCHEMA_CHAT_CLEANUP_VERSION}")
        original = self.database.connect
        @contextmanager
        def fail_vacuum():
            with original() as connection:
                class Interrupt:
                    def __getattr__(self, name):
                        return getattr(connection, name)
                    def execute(self, sql, *args):
                        if sql == "VACUUM":
                            raise sqlite3.OperationalError("injected cleanup interruption")
                        return connection.execute(sql, *args)
                yield Interrupt()
        with patch.object(self.database, "connect", side_effect=fail_vacuum):
            with self.assertRaises(sqlite3.OperationalError):
                self.database.initialize()
        with self.database.connect() as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], SCHEMA_CHAT_CLEANUP_VERSION)
        self.database.initialize()
        self.assertTrue(self.database.integrity_report()["ok"])

    def test_second_api_process_is_rejected_before_startup(self):
        with LeagueStorage(self.root).exclusive_lock("api-process", blocking=False):
            with patch("integral_emulator.api._run_server") as start:
                with self.assertRaises(OSError):
                    run_server("127.0.0.1", 0, self.root)
                start.assert_not_called()


class RoomChatHttpPrivacyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.app = LeagueApplication(self.temp.name)
        self.app.allow_self_registration = True
        self.tokens = {}
        for name in ("owner", "guest", "outsider"):
            self.app.handle_request("POST", "/auth/register", {"username": name, "password": "long-password-1234"})
            self.tokens[name] = self.app.handle_request("POST", "/auth/login", {"username": name, "password": "long-password-1234", "client_version": "0.5.1-beta"})["token"]["token"]
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), create_handler(self.app))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop)
        self.room = self.request("POST", "/room-matching/create", {"mode": "link_cable"}, "owner")[1]["room"]
        self.request("POST", "/room-matching/join", {"room_code": self.room["room_code"]}, "guest")
        self.path = f"/rooms/{self.room['room_number']}/chat"

    def stop(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)

    def request(self, method, path, body=None, name=None, headers=None):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        try:
            headers = dict(headers or {})
            headers["Content-Type"] = "application/json"
            if name:
                headers["Authorization"] = "Bearer " + self.tokens[name]
            conn.request(method, path, json.dumps(body) if body is not None else None, headers)
            response = conn.getresponse()
            return response.status, json.loads(response.read()), dict(response.getheaders())
        finally:
            conn.close()

    def test_client_wire_contract_member_and_nonmember_privacy(self):
        status, payload, headers = self.request("POST", self.path, {"message": SECRET}, "owner")
        self.assertEqual(status, 200)
        self.assertEqual(payload["room"]["chat"][-1]["message"], SECRET)
        self.assertEqual(set(payload["room"]["chat"][-1]), {"username", "message", "created_at"})
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("chat_generation", json.dumps(payload))
        self.assertEqual(self.request("GET", "/room-matching/current", name="guest")[1]["room"]["chat"], payload["room"]["chat"])
        room = self.app.room_manager.room(self.room["room_number"])
        for viewer in ("", "not-a-member"):
            self.assertEqual(self.app.public_room(room, viewer)["chat"], [])
        self.assertEqual(self.request("POST", self.path, {"message": "forbidden"}, "outsider")[0], 400)
        self.assertEqual(self.request("POST", self.path, {"message": "forbidden"})[0], 401)
        self.assertIsNone(self.request("GET", "/room-matching/current", name="outsider")[1]["room"])
        self.assertEqual(self.request("POST", "/room-matching/leave", {}, "guest")[0], 200)
        self.assertEqual(self.request("GET", "/room-matching/current", name="owner")[1]["room"]["chat"], [])
        self.assertEqual(self.request("POST", "/room-matching/join", {"room_code": self.room["room_code"]}, "outsider")[1]["room"]["chat"], [])

    def test_n64_room_and_idempotent_join_keep_wire_contract(self):
        self.request("POST", "/room-matching/leave", {}, "owner")
        room = self.request("POST", "/room-matching/create", {"mode": "n64"}, "owner")[1]["room"]
        self.assertEqual(room["room_type"], "n64")
        self.request("POST", "/room-matching/join", {"room_code": room["room_code"]}, "guest")
        path = f"/rooms/{room['room_number']}/chat"
        self.assertEqual(self.request("POST", path, {"message": SECRET}, "guest")[0], 200)
        same = self.request("POST", "/room-matching/join", {"room_code": room["room_code"]}, "guest")[1]["room"]
        self.assertEqual(same["chat"][-1]["message"], SECRET)
        state = self.request("POST", f"/rooms/{room['room_number']}/state", {"ready": False}, "guest")
        self.assertEqual(state[0], 200)
        self.assertEqual(state[1]["room"]["chat"][-1]["message"], SECRET)

    def test_actual_admin_http_and_metrics_never_contain_messages(self):
        self.request("POST", self.path, {"message": SECRET}, "owner")
        self.app.admin_password = "admin-test-password"
        admin_token = self.app.create_admin_session("admin-test-password")["admin_session"]["token"]
        for path in ("/admin/operations", "/admin/users", "/admin/logs"):
            status, result, _ = self.request("GET", path, headers={"Cookie": "integral_admin_session=" + admin_token})
            self.assertEqual(status, 200)
            encoded = json.dumps(result)
            self.assertNotIn(SECRET, encoded)
            self.assertNotIn('"chat"', encoded)
        summary = self.app.admin_room_summary(self.app.room_manager.room(self.room["room_number"]).to_dict())
        self.assertNotIn("chat", summary)
        self.assertNotIn(SECRET, json.dumps(self.app.performance_metrics.snapshot()))
        self.assertNotIn(SECRET, self.app.log_file.read_text())
        self.assertIn(self.path + " 200", self.app.log_file.read_text())

    def test_stale_public_snapshot_does_not_leak_to_former_member(self):
        self.request("POST", self.path, {"message": SECRET}, "owner")
        old = self.app.room_manager.room(self.room["room_number"])
        former_id = old.users[1]["user_id"]
        self.request("POST", "/room-matching/leave", {}, "guest")
        self.assertEqual(self.app.public_room(old, former_id)["chat"], [])
        self.assertEqual(self.app.public_room(old, old.users[0]["user_id"])["chat"], [])

    def test_error_logging_does_not_echo_payload_or_exception_content(self):
        for exception in (RuntimeError(SECRET), ValidationError(SECRET)):
            with self.subTest(exception=type(exception).__name__):
                with patch.object(self.app.room_manager, "add_chat", side_effect=exception):
                    self.assertIn(self.request("POST", self.path, {"message": SECRET}, "owner")[0], (400, 500))
                self.assertNotIn(SECRET, self.app.log_file.read_text())
        self.assertEqual(self.request("POST", self.path, {"message": SECRET * 10}, "owner")[0], 400)
        self.assertNotIn(SECRET, self.app.log_file.read_text())

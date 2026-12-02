from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import hashlib
import http.client
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from integral_emulator.api import LeagueApplication, create_handler
from integral_emulator.errors import AuthenticationError, NotFoundError, GameSessionExpiredError


class AuthActivityTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.app = LeagueApplication(Path(self.temporary.name))
        self.user = self.app.auth.register("active-player", "test password123")
        self.token = self.app.auth.login("active-player", "test password123", "secondary")
        self.digest = hashlib.sha256(self.token.token.encode()).hexdigest()
        self.original = self.row()
        self.start = self.original["created_at_ms"]
        self.ttl = 24 * 60 * 60 * 1000
        self.interval = 5 * 60 * 1000

    def row(self):
        with self.app.authority_database.transaction() as connection:
            return dict(connection.execute(
                "SELECT * FROM auth_sessions WHERE token_digest = ?", (self.digest,)
            ).fetchone())

    def request(self, at, method="GET", path="/me", body=None):
        with patch.object(self.app.auth, "_now_ms", return_value=at):
            return self.app.handle_request(method, path, body, self.token.token)

    def test_successful_activity_extends_existing_token_with_five_minute_batching(self):
        with patch.object(self.app.auth.repository, "extend_active_session",
                          wraps=self.app.auth.repository.extend_active_session) as extend:
            self.request(self.start + self.interval - 1)
            self.assertEqual(extend.call_count, 0)
            self.assertEqual(self.row()["expires_at_ms"], self.original["expires_at_ms"])
            result = self.request(self.start + self.interval)
            self.assertEqual(result["server"]["id"], "secondary")
            self.assertEqual(extend.call_count, 1)
            extended = self.row()
            self.assertEqual(extended["expires_at_ms"], self.start + self.interval + self.ttl)
            self.request(self.start + self.interval + 1)
            self.assertEqual(extend.call_count, 1)
        self.assertEqual(extended["token_digest"], self.digest)
        self.assertEqual(extended["created_at_ms"], self.original["created_at_ms"])

    def test_successful_requests_keep_session_valid_beyond_original_24_hours(self):
        for hour in range(1, 50):
            at = self.start + hour * 60 * 60 * 1000
            self.request(at)
            self.assertEqual(self.row()["expires_at_ms"], at + self.ttl)
        expired_at = self.row()["expires_at_ms"]
        with self.assertRaisesRegex(AuthenticationError, "token expired"):
            self.request(expired_at)
        self.assertEqual(self.row()["expires_at_ms"], expired_at)

    def test_failed_requests_and_authentication_checks_do_not_extend_deadline(self):
        at = self.start + self.interval
        with patch.object(self.app.auth, "_now_ms", return_value=at):
            self.app.auth.require_identity(self.token.token)
        with self.assertRaises(NotFoundError):
            self.request(at, path="/does-not-exist")
        with self.assertRaises(GameSessionExpiredError):
            self.request(at, "POST", "/game/heartbeat", {
                "game_session_id": "missing", "fencing_token": 1,
            })
        self.assertEqual(self.row()["expires_at_ms"], self.original["expires_at_ms"])
        # A failed request can touch last_access_at; it must not suppress the
        # next successful request's independent deadline update.
        self.request(at)
        self.assertEqual(self.row()["expires_at_ms"], at + self.ttl)

    def test_anonymous_requests_do_not_extend_any_session(self):
        at = self.start + self.interval
        with patch.object(self.app.auth, "_now_ms", return_value=at):
            self.app.handle_request("GET", "/health")
            self.app.handle_request("GET", "/time")
        self.assertEqual(self.row()["expires_at_ms"], self.original["expires_at_ms"])

    def test_activity_updates_only_the_calling_token(self):
        other = self.app.auth.login("active-player", "test password123")
        self.request(self.start + self.interval)
        identity = self.app.auth.repository.find_session_and_user(
            hashlib.sha256(other.token.encode()).hexdigest()
        )
        self.assertEqual(identity[0]["expires_at_ms"], self.app.auth._epoch_ms(
            datetime.fromisoformat(other.expires_at)
        ))

    def test_concurrent_activity_updates_once_without_shortening_deadline(self):
        at = self.start + self.interval
        with patch.object(self.app.auth, "_now_ms", return_value=at):
            with ThreadPoolExecutor(max_workers=4) as executor:
                updated = list(executor.map(
                    lambda _: self.app.auth.record_successful_activity(self.digest, self.token.expires_at),
                    range(8),
                ))
        self.assertEqual(sum(updated), 1)
        self.assertEqual(self.row()["expires_at_ms"], at + self.ttl)
        with patch.object(self.app.auth, "_now_ms", return_value=at - 1):
            self.assertFalse(self.app.auth.record_successful_activity(self.digest, self.token.expires_at))
        self.assertEqual(self.row()["expires_at_ms"], at + self.ttl)

    def test_logout_during_request_cannot_be_undone_by_activity_update(self):
        handle = self.app._handle_request_unlocked

        def logout_after_handler(*args):
            result = handle(*args)
            self.app.auth.logout(self.token.token)
            return result

        with patch.object(self.app, "_handle_request_unlocked", side_effect=logout_after_handler):
            self.request(self.start + self.interval)
        self.assertIsNotNone(self.row()["revoked_at_ms"])
        self.assertEqual(self.row()["expires_at_ms"], self.original["expires_at_ms"])
        with self.assertRaises(AuthenticationError):
            self.request(self.start + self.interval + 1)

    def test_password_reset_revocation_cannot_be_renewed(self):
        self.app.auth.reset_password("active-player", "replacement password")
        with patch.object(self.app.auth, "_now_ms", return_value=self.start + self.interval):
            self.assertFalse(self.app.auth.record_successful_activity(self.digest, self.token.expires_at))
        with self.assertRaises(AuthenticationError):
            self.request(self.start + self.interval)
        self.assertEqual(self.row()["expires_at_ms"], self.original["expires_at_ms"])

    def test_disabled_user_cannot_be_renewed_after_request_authentication(self):
        with self.app.authority_database.transaction(write=True) as connection:
            connection.execute("UPDATE users SET status = 'disabled' WHERE user_id = ?", (self.user.id,))
        with patch.object(self.app.auth, "_now_ms", return_value=self.start + self.interval):
            self.assertFalse(self.app.auth.record_successful_activity(self.digest, self.token.expires_at))
        with self.assertRaisesRegex(AuthenticationError, "not active"):
            self.request(self.start + self.interval)

    def test_expiry_during_request_does_not_revive_token(self):
        expiry = self.original["expires_at_ms"]
        with patch.object(self.app.auth, "_now_ms", side_effect=[expiry - 1, expiry]):
            self.app.handle_request("GET", "/me", bearer_token=self.token.token)
        self.assertEqual(self.row()["expires_at_ms"], expiry)
        with self.assertRaisesRegex(AuthenticationError, "token expired"):
            self.request(expiry)

    def test_stale_expiry_read_does_not_revoke_concurrently_extended_session(self):
        identity = self.app.auth.repository.find_session_and_user(self.digest)
        at = self.original["expires_at_ms"]
        with self.app.authority_database.transaction(write=True) as connection:
            connection.execute("UPDATE auth_sessions SET expires_at_ms = ? WHERE token_digest = ?",
                               (at + self.ttl, self.digest))
        lookup = self.app.auth.repository.find_session_and_user
        with patch.object(self.app.auth.repository, "find_session_and_user",
                          side_effect=[identity, lookup(self.digest)]):
            self.request(at)
        self.assertIsNone(self.row()["revoked_at_ms"])
        self.assertEqual(self.row()["expires_at_ms"], at + self.ttl)

    def test_http_success_extends_and_expired_token_returns_401(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), create_handler(self.app))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def get_me(at):
                with patch.object(self.app.auth, "_now_ms", return_value=at):
                    connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                    try:
                        connection.request("GET", "/me", headers={"Authorization": f"Bearer {self.token.token}"})
                        response = connection.getresponse()
                        return response.status, json.loads(response.read())
                    finally:
                        connection.close()

            self.assertEqual(get_me(self.start + self.interval)[0], 200)
            expiry = self.row()["expires_at_ms"]
            status, payload = get_me(expiry)
            self.assertEqual(status, 401)
            self.assertEqual(payload["error"]["code"], "authentication_failed")
            self.assertEqual(self.row()["expires_at_ms"], expiry)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

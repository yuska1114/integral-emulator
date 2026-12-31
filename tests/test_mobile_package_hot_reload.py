# SPDX-License-Identifier: AGPL-3.0-or-later
"""Generation publication and session replay against real package/session APIs."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import shutil
import tarfile
import tempfile
import threading
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import test_mobile_session_api as fixture
from integral_emulator.api import LeagueApplication
from integral_emulator.errors import ValidationError
from integral_emulator.mobile.package_generations import MARKER, ReloadingMobilePackageCatalog
from integral_emulator.mobile.package_installation import install_package_archive, installed_packages
from integral_emulator import server_cli


class MobileHotReloadTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.managed = self.root / "managed"
        self.sequence = 0
        self.old = self.archive("2026-09-02.1", b"111")
        self.new = self.archive("2026-09-02.2", b"222")
        install_package_archive(self.old, self.managed)
        self.live = ReloadingMobilePackageCatalog([self.managed])

    def archive(self, release_id, content, *, title=None):
        self.sequence += 1
        base = self.root / ("archive-" + str(self.sequence))
        package = base / "synthetic_numbers_a"
        shutil.copytree(fixture.FIXTURE_PACKAGE_ROOT / "synthetic_numbers_a", package)
        old = package / "releases/2026-09-02.1"
        release = package / "releases" / release_id
        if old != release:
            old.rename(release)
        metadata = json.loads((package / "package.json").read_text())
        metadata["active_release_id"] = release_id
        if title is not None: metadata["rom_titles"] = [title]
        (package / "package.json").write_text(json.dumps(metadata))
        (release / "content/number.txt").write_bytes(content)
        data = json.loads((release / "release.json").read_text())
        data["release_id"] = release_id
        for artifact in data["artifacts"]:
            raw = (release / artifact["path"]).read_bytes()
            artifact.update(size=len(raw), sha256=hashlib.sha256(raw).hexdigest())
        entries = [{k:a[k] for k in ("role","content_id","path","size","sha256")} for a in data["artifacts"]]
        data["package_digest"] = hashlib.sha256(json.dumps(
            {"artifacts":entries,"materializers":data["materializers"]},
            ensure_ascii=True, separators=(",", ":"), sort_keys=True).encode()).hexdigest()
        (release / "release.json").write_text(json.dumps(data))
        archive = self.root / ("package-" + str(self.sequence) + ".tar.gz")
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(package, arcname=package.name)
        return archive

    def api(self):
        f = fixture.MobileSessionApiV2Tests()
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.addCleanup(f.tearDown)
        f.app.mobile_package_catalog = self.live
        return f

    def body(self, f, name="reload"):
        return {"save_id":f.slot["save_id"], "rom_id":f.slot["rom_id"], "request_id":"mobile-create:"+name}

    def test_running_session_keeps_old_new_start_uses_new(self):
        f = self.api(); body = self.body(f)
        old = f.request("POST", "/mobile-sessions", body)
        install_package_archive(self.new, self.managed, replace=True)
        session = old["mobile_session"]
        fence = {k:session[k] for k in ("game_session_id", "fencing_token")}
        heartbeat = f.request("POST", f"/mobile-sessions/{session['id']}/heartbeat", fence)
        self.assertEqual(heartbeat["mobile_session"]["release_id"], "2026-09-02.1")
        with self.assertRaisesRegex(ValidationError, "different inputs"):
            f.request("POST", "/mobile-sessions", body)
        self.assertEqual(len(f.rows("mobile_sessions")), 1)
        self.assertEqual(f.rows("mobile_sessions")[0]["status"], "RUNNING")
        self.assertEqual(f.request("POST", "/mobile-scenarios", {"save_id":f.slot["save_id"],"rom_id":f.slot["rom_id"]})["scenarios"][0]["release_id"], "2026-09-02.2")
        f.request("POST", f"/mobile-sessions/{session['id']}/complete", fence)
        new = f.request("POST", "/mobile-sessions", self.body(f, "next"))
        self.assertEqual(new["mobile_session"]["release_id"], "2026-09-02.2")
        self.assertNotEqual(new["runtime_contract"], old["runtime_contract"])

    def test_lost_create_response_fails_after_update_and_expires_normally(self):
        f = self.api();body = self.body(f)
        def lose(point):
            if point == "before_response": raise RuntimeError("lost response")
        f.app.mobile_sessions.fault_injector = lose
        with self.assertRaisesRegex(RuntimeError, "lost response"):
            f.request("POST", "/mobile-sessions", body)
        install_package_archive(self.new, self.managed, replace=True)
        f.app.mobile_sessions.fault_injector = lambda point: None
        original = f.rows("mobile_sessions")[0]
        with self.assertRaisesRegex(ValidationError, "different inputs"):
            f.request("POST", "/mobile-sessions", body)
        self.assertEqual(len(f.rows("mobile_sessions")), 1)
        self.assertEqual(f.rows("mobile_sessions")[0]["release_id"], "2026-09-02.1")
        self.assertEqual(f.rows("mobile_sessions")[0]["session_id"], original["session_id"])
        f.expire(original["session_id"])
        f.app.mobile_sessions.expire_due()
        self.assertEqual(f.rows("game_session_locks"), [])
        new = f.request("POST", "/mobile-sessions", self.body(f, "after-expiry"))
        self.assertEqual(new["runtime_contract"]["release_id"], "2026-09-02.2")
        self.assertEqual(f.app.saves.download(f.slot["save_id"], original["user_id"])[1], fixture.INITIAL_GB_SAVE_DATA)

    def test_new_application_rejects_old_request_after_update(self):
        f = self.api();body = self.body(f)
        old = f.request("POST", "/mobile-sessions", body)
        install_package_archive(self.new, self.managed, replace=True)
        with patch.dict(os.environ, {"INTEGRAL_EMULATOR_GB_RUNTIME_MOBILE_PACKAGE_ROOT":str(self.managed)}):
            f.app = LeagueApplication(Path(f.temporary.name))
        with self.assertRaisesRegex(ValidationError, "different inputs"):
            f.request("POST", "/mobile-sessions", body)
        self.assertEqual(f.rows("mobile_sessions")[0]["session_id"], old["mobile_session"]["id"])
        self.assertFalse(list(Path(f.temporary.name).rglob("mobile_runtime_snapshots")))

    def test_save_upload_and_finish_work_across_update(self):
        f=self.api();created=f.create();session=created["mobile_session"]
        install_package_archive(self.new,self.managed,replace=True)
        result=f.request("PUT",f"/saves/{session['save_id']}",{
            "expected_revision":session["_test_base_revision"],"save_data":fixture.encoded(b"\x22"*32768),
            "game_session_id":session["game_session_id"],"fencing_token":session["fencing_token"],"request_id":"save-hot-update"})
        self.assertEqual(result["save"]["revision"],2)
        f.request("POST",f"/mobile-sessions/{session['id']}/complete",{k:session[k] for k in ("game_session_id","fencing_token")})
        self.assertEqual(f.rows("game_session_locks"),[])

    def test_rejected_update_keeps_marker_and_last_good_catalog(self):
        marker=(self.managed/MARKER).read_bytes()
        with self.assertRaises(ValidationError):
            install_package_archive(self.new,self.managed)
        self.assertEqual((self.managed/MARKER).read_bytes(),marker)
        self.assertEqual(self.live.select("INTEGRAL DEMO A").release_id,"2026-09-02.1")

    def test_failed_publication_keeps_previous_generation(self):
        marker=(self.managed/MARKER).read_bytes();replace=os.replace
        def fail(src,dst):
            if Path(dst).name==MARKER:raise OSError("injected publication failure")
            return replace(src,dst)
        with patch("integral_emulator.mobile.package_installation.os.replace",side_effect=fail):
            with self.assertRaises(OSError):install_package_archive(self.new,self.managed,replace=True)
        self.assertEqual((self.managed/MARKER).read_bytes(),marker)
        self.assertEqual(self.live.select("INTEGRAL DEMO A").release_id,"2026-09-02.1")

    def test_invalid_marker_keeps_live_catalog_and_rejects_fresh_startup(self):
        (self.managed/MARKER).write_text('{}')
        with self.assertLogs('integral_emulator.mobile.package_generations',level='WARNING'):
            self.assertEqual(self.live.select("INTEGRAL DEMO A").release_id,"2026-09-02.1")
        self.assertTrue(self.live.last_reload_error)
        with self.assertRaises(ValidationError):ReloadingMobilePackageCatalog([self.managed])

    def test_readers_observe_complete_generations_while_publishing(self):
        failures=[];stop=threading.Event()
        def read():
            try:
                while not stop.is_set():
                    release=self.live.select("INTEGRAL DEMO A")
                    payload=next(a.data for a in release.artifacts if a.content_id=="number-a")
                    self.assertEqual(payload,{"2026-09-02.1":b"111","2026-09-02.2":b"222"}[release.release_id])
            except BaseException as error:failures.append(error)
        thread=threading.Thread(target=read);thread.start()
        try:
            for archive in (self.new,self.old,self.new):install_package_archive(archive,self.managed,replace=True)
        finally:stop.set();thread.join(timeout=10)
        self.assertFalse(thread.is_alive());self.assertEqual(failures,[])

    def test_cli_install_never_invokes_systemctl(self):
        config=self.root/'server.env'
        config.write_text(f'INTEGRAL_EMULATOR_STORAGE_ROOT={self.root / "storage"}\nINTEGRAL_EMULATOR_GB_RUNTIME_MOBILE_PACKAGE_ROOT={self.managed}\n')
        args=SimpleNamespace(config=str(config),package_command='install',archive=str(self.new),replace=True)
        with patch.dict(os.environ, dict(os.environ), clear=True), patch.object(server_cli,'require_system_privileges',return_value=True), patch.object(server_cli.subprocess,'run') as service:
            self.assertEqual(server_cli.command_mobile_package(args),0)
        service.assert_not_called()
        self.assertEqual(installed_packages(self.managed)[0][1],'2026-09-02.2')

    def test_http_server_and_login_remain_alive_during_publication(self):
        import http.client
        from http.server import ThreadingHTTPServer
        from integral_emulator.api import create_handler
        f=self.api()
        server=ThreadingHTTPServer(('127.0.0.1',0),create_handler(f.app))
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        def request(method,path,body=None,expected=200):
            connection=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)
            connection.request(method,path,json.dumps(body) if body is not None else None,
                {'Authorization':'Bearer '+f.token,'Content-Type':'application/json'})
            response=connection.getresponse();data=json.loads(response.read());status=response.status;connection.close()
            self.assertEqual(status,expected,data);return data
        try:
            old=request('POST','/mobile-sessions',self.body(f,'http'))
            install_package_archive(self.new,self.managed,replace=True)
            self.assertEqual(request('GET','/health')['server_version'],'0.4.2-beta')
            self.assertTrue(request('GET','/me'))
            self.assertTrue(thread.is_alive())
            failed=request('POST','/mobile-sessions',self.body(f,'http'),expected=400)
            self.assertIn('different inputs',failed['error']['message'])
            self.assertNotIn('runtime_contract',failed)
            session=old['mobile_session']
            request('POST',f"/mobile-sessions/{session['id']}/complete",{k:session[k] for k in ('game_session_id','fencing_token')})
            self.assertEqual(request('POST','/mobile-sessions',self.body(f,'http-next'))['runtime_contract']['release_id'],'2026-09-02.2')
        finally:
            server.shutdown();server.server_close();thread.join()

    def second_archive(self):
        base=self.root/'second-package'
        package=base/'synthetic_numbers_b'
        shutil.copytree(fixture.FIXTURE_PACKAGE_ROOT/'synthetic_numbers_b',package)
        archive=self.root/'second.tar.gz'
        with tarfile.open(archive,'w:gz') as tar:tar.add(package,arcname=package.name)
        return archive

    def test_simultaneous_installs_preserve_both_packages(self):
        second=self.second_archive()
        with ThreadPoolExecutor(max_workers=2) as executor:
            results=[executor.submit(install_package_archive,self.new,self.managed,replace=True),
                     executor.submit(install_package_archive,second,self.managed)]
            for result in results:result.result(timeout=10)
        self.assertEqual(len(self.live.active_releases()),2)
        self.assertEqual(self.live.select('INTEGRAL DEMO A').release_id,'2026-09-02.2')
        self.assertEqual(self.live.select('INTEGRAL DEMO B').release_id,'2026-09-02.1')

    def test_legacy_layout_migrates_without_removing_old_files(self):
        legacy=self.root/'legacy'
        shutil.copytree(fixture.FIXTURE_PACKAGE_ROOT/'synthetic_numbers_a',legacy/'synthetic_numbers_a')
        live=ReloadingMobilePackageCatalog([legacy])
        old=live.select('INTEGRAL DEMO A')
        install_package_archive(self.new,legacy,replace=True)
        self.assertEqual(live.select('INTEGRAL DEMO A').release_id,'2026-09-02.2')
        self.assertEqual(old.release_id,'2026-09-02.1')
        self.assertTrue((legacy/'synthetic_numbers_a/releases/2026-09-02.1/release.json').is_file())
        marker=legacy/MARKER
        self.assertEqual(marker.stat().st_mode & 0o777,0o640)

    def test_invalid_artifact_prevents_publication(self):
        bad=self.root/'bad';bad.mkdir()
        with tarfile.open(self.new) as tar:tar.extractall(bad,filter='data')
        (bad/'synthetic_numbers_a/releases/2026-09-02.2/content/number.txt').write_bytes(b'corrupt')
        archive=self.root/'bad.tar.gz'
        with tarfile.open(archive,'w:gz') as tar:tar.add(bad/'synthetic_numbers_a',arcname='synthetic_numbers_a')
        marker=(self.managed/MARKER).read_bytes()
        with self.assertRaises(ValidationError):install_package_archive(archive,self.managed,replace=True)
        self.assertEqual((self.managed/MARKER).read_bytes(),marker)
        self.assertEqual(self.live.select('INTEGRAL DEMO A').release_id,'2026-09-02.1')

    def test_private_root_conflict_prevents_publication(self):
        private=self.root/'private'
        shutil.copytree(fixture.FIXTURE_PACKAGE_ROOT/'synthetic_numbers_b',private/'synthetic_numbers_b')
        conflicting=self.archive('2026-09-02.4',b'444',title='INTEGRAL DEMO B')
        marker=(self.managed/MARKER).read_bytes()
        with self.assertRaisesRegex(ValidationError,'Multiple active'):
            install_package_archive(conflicting,self.managed,replace=True,additional_roots=[private])
        self.assertEqual((self.managed/MARKER).read_bytes(),marker)

    def test_unrelated_package_update_preserves_same_version_replay(self):
        f = self.api()
        body = self.body(f)
        first = f.request("POST", "/mobile-sessions", body)
        install_package_archive(self.second_archive(), self.managed)
        replay = f.request("POST", "/mobile-sessions", body)
        self.assertTrue(replay["idempotent_replay"])
        self.assertEqual(replay["mobile_session"]["id"], first["mobile_session"]["id"])
        self.assertEqual(replay["runtime_contract"], first["runtime_contract"])

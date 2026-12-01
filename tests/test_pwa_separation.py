# SPDX-License-Identifier: AGPL-3.0-or-later
"""Server packaging and operation do not require the PWA client tree."""
import importlib.util,json,os,shutil,subprocess,sys,tarfile,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('standalone_server_build',ROOT/'scripts/build_integral_server_distribution.py');B=importlib.util.module_from_spec(spec);spec.loader.exec_module(B)
from public_source_integrity import canonical_json,sha256_bytes
class SeparationTests(unittest.TestCase):
 def test_server_archive_builds_without_pwa_or_client_runtime(self):
  with tempfile.TemporaryDirectory() as temp:
   root=Path(temp)/'server-source';root.mkdir()
   for relative in B.INCLUDE:
    self.assertFalse(relative.as_posix().startswith(('PWAClient','runtimes','c_client','scripts/build_pwa')))
    src=ROOT/relative;dst=root/relative;dst.parent.mkdir(parents=True,exist_ok=True)
    shutil.copytree(src,dst,ignore=shutil.ignore_patterns('__pycache__','*.pyc')) if src.is_dir() else shutil.copyfile(src,dst)
   paths=[p for p in root.rglob('*') if p.is_file()];files={p.relative_to(root).as_posix():sha256_bytes(p.read_bytes()) for p in paths}
   manifest={'format':4,'release_status':'NOT LICENSED FOR FORMAL RELEASE','source_commit':'a'*40,'source_date_epoch':0,'files':files,'file_modes':{n:'100644' for n in files},'file_count':len(files),'content_manifest_sha256':sha256_bytes(canonical_json(files))}
   (root/'PUBLIC_SOURCE_MANIFEST.json').write_bytes(canonical_json(manifest));output=Path(temp)/'server.tar.gz';B.build(root,output)
   with tarfile.open(output) as t:self.assertFalse(any('/PWAClient/' in p.name or '/runtimes/' in p.name for p in t.getmembers()))
 def test_api_runs_without_any_pwa_assets(self):
  with tempfile.TemporaryDirectory() as temp:
   root=Path(temp);shutil.copytree(ROOT/'src',root/'src',ignore=shutil.ignore_patterns('__pycache__','*.pyc'));shutil.copyfile(ROOT/'pyproject.toml',root/'pyproject.toml')
   script='''import http.client,json,threading
from http.server import ThreadingHTTPServer
from integral_emulator.api import LeagueApplication,create_handler
app=LeagueApplication('storage');server=ThreadingHTTPServer(('127.0.0.1',0),create_handler(app));threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 for path,status in [('/health',200),('/pwa/',404),('/rom-slots',401),('/game/status',401)]:
  c=http.client.HTTPConnection('127.0.0.1',server.server_port);c.request('GET',path);r=c.getresponse();assert r.status==status,(path,r.status);r.read();c.close()
finally:server.shutdown();server.server_close()
'''
   result=subprocess.run([sys.executable,'-c',script],cwd=root,env={**os.environ,'PYTHONPATH':str(root/'src'),'PYTHONDONTWRITEBYTECODE':'1'},capture_output=True,text=True)
   self.assertEqual(result.returncode,0,result.stdout+result.stderr)

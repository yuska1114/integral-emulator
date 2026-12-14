# SPDX-License-Identifier: AGPL-3.0-or-later
import importlib.util,json,shutil,subprocess,sys,tempfile,unittest,zipfile
from pathlib import Path
from unittest.mock import patch
TOOLS=Path(__file__).resolve().parents[1];sys.path.insert(0,str(TOOLS))
import release,deploy,build_release
spec=importlib.util.spec_from_file_location('pwa_migration',TOOLS/'migrate_wakaba.py');migration=importlib.util.module_from_spec(spec);spec.loader.exec_module(migration)

class PWAIndependentTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.temporary=tempfile.TemporaryDirectory();cls.addClassCleanup(cls.temporary.cleanup);cls.base=Path(cls.temporary.name).resolve();pwa=TOOLS.parent
  cls.inventory=json.loads((pwa/'public-assets.json').read_text());cls.added={'mobile-session.js','mobile-emulator.js','runtime/mobile.js','runtime/mobile.wasm','libmobile-LICENSE.txt'}
  cls.original={n:(pwa/n).read_bytes() for n in cls.inventory if n not in cls.added};cls.original['index.html']=b'previous HTML';cls.original['service-worker.js']=b'previous worker'
  major,minor,number=map(int,json.loads((pwa/'package.json').read_text())['version'].split('.'));cls.development=major==999;cls.build_args={'development':True,'public_path':'/integral-emulator_pwa_dev/'} if cls.development else {};cls.previous_version=f'{major}.{minor}.{number-1}' if number else (f'{major}.{minor-1}.0' if minor else f'{major-1}.0.0')
  cls.previous={'pwa_version':cls.previous_version,'assets':{n:release.sha(b) for n,b in cls.original.items()}}
  cls.previous_path=cls.base/'previous.json';cls.previous_path.write_text(json.dumps(cls.previous));cls.built=build_release.build(cls.base/'built',cls.previous_path,**cls.build_args)
 @classmethod
 def tearDownClass(cls):pass
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name).resolve();self.target=self.root/('integral-emulator_pwa_dev' if self.development else 'public');self.target.mkdir();self.state=self.root/('integral-pwa-dev' if self.development else 'state');self.state.mkdir();self.bundle=self.root/'bundle';shutil.copytree(self.base/'built/pwa-release',self.bundle)
  for n,b in self.original.items():p=self.target/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
  self.before=json.dumps(self.previous).encode();(self.state/'current.json').write_bytes(self.before);self.digest=self.built['manifest_sha256']
 def test_development_cannot_publish_to_normal_target(self):
  if not self.development:return
  target=self.root/'integral_emulator_pwa';target.mkdir()
  with self.assertRaisesRegex(ValueError,'only the development'):deploy.deploy(self.bundle,self.digest,target,self.state,True)
 def test_publish_without_server_access_and_keep_worker_last(self):
  writes=[];write=deploy.write_atomic
  def record(p,b):writes.append(p);write(p,b)
  with patch.object(deploy,'write_atomic',side_effect=record):result=deploy.deploy(self.bundle,self.digest,self.target,self.state,True)
  self.assertTrue(result['applied']);m=release.verify(self.bundle,self.digest)
  self.assertTrue(all(release.sha((self.target/n).read_bytes())==h for n,h in m['assets'].items()))
  self.assertEqual([p.name for p in writes if p.is_relative_to(self.target)][-1],'service-worker.js');self.assertEqual(json.loads((self.state/'current.json').read_text())['pwa_version'],m['pwa_version'])
 def test_partial_write_failure_rolls_back_site_and_state(self):
  write=deploy.write_atomic;failed=False
  def fail(p,b):
   nonlocal failed
   if p==self.target/'style.css' and not failed:failed=True;raise OSError('injected disk failure')
   write(p,b)
  with patch.object(deploy,'write_atomic',side_effect=fail),self.assertRaisesRegex(OSError,'injected'):deploy.deploy(self.bundle,self.digest,self.target,self.state,True)
  self.assertEqual((self.state/'current.json').read_bytes(),self.before)
  for n,b in self.original.items():self.assertEqual((self.target/n).read_bytes(),b)
  self.assertEqual(list((self.target/'source').glob('*')),[])
  self.assertTrue(all(not (self.target/n).exists() for n in self.added))
 def test_drift_and_changed_state_refuse_publish(self):
  (self.target/'app.js').write_bytes(b'other deployment')
  with self.assertRaisesRegex(ValueError,'live PWA drift'):deploy.deploy(self.bundle,self.digest,self.target,self.state,True)
  self.assertFalse((self.state/'backups').exists())
  (self.state/'current.json').write_text('{}')
  with self.assertRaisesRegex(ValueError,'state changed'):deploy.deploy(self.bundle,self.digest,self.target,self.state,True)
 def test_requires_no_sudo_and_rejects_tampering_and_symlinks(self):
  with patch.object(deploy.os,'geteuid',return_value=0),self.assertRaisesRegex(ValueError,'without sudo'):deploy.deploy(self.bundle,self.digest,self.target,self.state,True)
  with self.assertRaisesRegex(ValueError,'checksum'):release.verify(self.bundle,'0'*64)
  (self.bundle/'site/app.js').write_bytes(b'tampered')
  with self.assertRaisesRegex(ValueError,'checksum'):release.verify(self.bundle,self.digest)
  (self.target/'alias').symlink_to(self.state,target_is_directory=True)
  with self.assertRaisesRegex(ValueError,'symlink'):release.safe_file(self.target,'alias/current.json')
 def test_source_is_self_contained_without_server_program(self):
  m=release.verify(self.bundle,self.digest)
  with zipfile.ZipFile(self.bundle/'source'/m['source_name']) as z:
   names=z.namelist();self.assertFalse(any(n.startswith(('src/','config/','deploy/','scripts/')) for n in names));self.assertNotIn('pyproject.toml',names);self.assertNotIn('install.sh',names)
   source=self.root/'source-tree';z.extractall(source)
  result=subprocess.run([sys.executable,str(source/'PWAClient/tools/build_release.py'),'--previous',str(self.previous_path),'--output',str(self.root/'rebuilt'),*(['--development','--public-path','/integral-emulator_pwa_dev/'] if self.development else [])],capture_output=True,text=True)
  self.assertEqual(result.returncode,0,result.stderr)
  rebuilt=json.loads((self.root/'rebuilt/pwa-release/PWA_RELEASE.json').read_text());self.assertEqual(rebuilt['assets']['runtime/gb.wasm'],m['assets']['runtime/gb.wasm'])
 def test_no_server_coupling_in_release_contract(self):
  m=release.verify(self.bundle,self.digest);self.assertNotIn('server_version',m);self.assertNotIn('base_server_manifest_sha256',m)
  self.assertEqual(set(m['assets']),set(self.inventory));self.assertEqual(set(m['assets'])-set(self.original),self.added)
 def test_added_asset_must_not_replace_an_untracked_file(self):
  (self.target/'mobile-session.js').write_bytes(b'other application')
  with self.assertRaisesRegex(ValueError,'untracked added asset'):deploy.deploy(self.bundle,self.digest,self.target,self.state,True)
  self.assertFalse((self.state/'backups').exists())
 def test_asset_removal_still_requires_explicit_migration(self):
  previous={**self.previous,'assets':{**self.previous['assets'],'obsolete.js':release.sha(b'old')}};path=self.root/'removed.json';path.write_text(json.dumps(previous))
  with self.assertRaisesRegex(ValueError,'asset removal'):build_release.build(self.root/'removed-build',path,**self.build_args)
 def prepared_retirement(self):
  previous={**self.previous,'assets':{**self.previous['assets'],'retired.js':release.sha(b'old experiment')}}
  path=self.root/'retirement-before.json';path.write_text(json.dumps(previous))
  built=build_release.build(self.root/'retirement-build',path,remove_assets=['retired.js'],**self.build_args)
  bundle=self.root/'retirement-build/pwa-release'
  (self.target/'retired.js').write_bytes(b'old experiment');(self.state/'current.json').write_text(json.dumps(previous))
  return bundle,built['manifest_sha256']
 def test_explicit_asset_retirement_is_verified_backed_up_and_removed(self):
  bundle,digest=self.prepared_retirement()
  result=deploy.deploy(bundle,digest,self.target,self.state,True)
  self.assertFalse((self.target/'retired.js').exists());self.assertEqual(result['removed_assets'],['retired.js'])
  self.assertEqual((Path(result['backup'])/'retired.js').read_bytes(),b'old experiment')
 def test_failed_retirement_restores_old_asset_and_state(self):
  bundle,digest=self.prepared_retirement();before=(self.state/'current.json').read_bytes();write=deploy.write_atomic;failed=False
  def fail(path,data):
   nonlocal failed
   if path==self.target/'service-worker.js' and not failed:failed=True;raise OSError('injected retirement failure')
   return write(path,data)
  with patch.object(deploy,'write_atomic',side_effect=fail),self.assertRaisesRegex(OSError,'retirement failure'):
   deploy.deploy(bundle,digest,self.target,self.state,True)
  self.assertEqual((self.target/'retired.js').read_bytes(),b'old experiment')
  self.assertEqual((self.state/'current.json').read_bytes(),before)
  for n,data in self.original.items():self.assertEqual((self.target/n).read_bytes(),data)
 def test_retirement_manifest_cannot_add_an_unapproved_path(self):
  bundle,digest=self.prepared_retirement();path=bundle/'PWA_RELEASE.json';manifest=json.loads(path.read_text())
  manifest['removed_assets']['unexpected.js']='a'*64;raw=release.encoded(manifest);path.write_bytes(raw)
  with self.assertRaisesRegex(ValueError,'asset removal'):release.verify(bundle,release.sha(raw))
 def test_old_url_is_404_configuration_not_redirect(self):
  original='kanachan.mydns.jp {\nhandle_path /WAKABA/* { reverse_proxy 127.0.0.1:8081 }\n}\nother.example { reverse_proxy 127.0.0.1:9 }\n'
  text=migration.render_caddy(original);self.assertEqual(text.count('respond "Not found" 404'),4);self.assertIn('handle /WAKABA/pwa/*',text);self.assertIn('reverse_proxy 127.0.0.1:8081',text);self.assertIn('other.example',text);self.assertNotIn('redir',text)
  with self.assertRaisesRegex(ValueError,'already migrated'):migration.render_caddy(text)

class MigrationTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name).resolve();self.public=self.root/'public';self.public.mkdir();self.legacy=self.root/'server/PWAClient';self.legacy.mkdir(parents=True);self.state=self.root/'state';self.caddy=self.root/'Caddyfile';self.sources=self.root/'server/src';self.sources.mkdir()
  self.caddy.write_text('kanachan.mydns.jp {\nhandle_path /WAKABA/* { reverse_proxy 127.0.0.1:8081 }\n}\n');self.old_caddy=self.caddy.read_bytes();(self.sources/'server.py').write_bytes(b'unchanged server');(self.public/'index.html').write_bytes(b'unchanged PWA');(self.legacy/'index.html').write_bytes(b'old API-served copy')
  self.seed={'pwa_version':'0.1.0','assets':{'index.html':release.sha(b'unchanged PWA')}};self.plan={'snapshot':'20261129T000000Z','caddy_sha256':release.sha(self.old_caddy)}
  self.addCleanup(patch.stopall);patch.multiple(migration,PUBLIC=self.public,STATE=self.state,LEGACY=self.legacy,CADDY=self.caddy,BACKUPS=self.root/'backups',SERVER_SOURCES=self.sources).start()
  patch.object(migration.os,'geteuid',return_value=0).start();patch.object(migration.socket,'gethostname',return_value='x162-43-7-155').start();patch.object(migration.os,'chown').start()
  self.service=patch.object(migration,'services',return_value='same PID and restart counters').start();patch.object(migration,'health',return_value={'server_version':'same'}).start();self.commands=[]
 def run_command(self,args,**kwargs):self.commands.append(args);return subprocess.CompletedProcess(args,0)
 def test_one_time_migration_keeps_content_and_never_restarts_server(self):
  with patch.object(migration.subprocess,'run',side_effect=self.run_command):migration.migrate(self.root,self.plan,self.seed)
  self.assertFalse(self.legacy.exists());self.assertTrue((self.state/'current.json').exists());self.assertEqual((self.public/'index.html').read_bytes(),b'unchanged PWA');self.assertEqual((self.sources/'server.py').read_bytes(),b'unchanged server');self.assertEqual(self.service.call_count,2)
  self.assertEqual([c for c in self.commands if c[0]=='systemctl'],[['systemctl','reload','caddy']])
 def test_failed_caddy_reload_restores_config_legacy_copy_and_state(self):
  failed=False
  def command(args,**kwargs):
   nonlocal failed
   self.commands.append(args)
   if args==['systemctl','reload','caddy'] and not failed:failed=True;raise subprocess.CalledProcessError(1,args)
   return subprocess.CompletedProcess(args,0)
  with patch.object(migration.subprocess,'run',side_effect=command),self.assertRaises(subprocess.CalledProcessError):migration.migrate(self.root,self.plan,self.seed)
  self.assertEqual(self.caddy.read_bytes(),self.old_caddy);self.assertTrue((self.legacy/'index.html').exists());self.assertFalse(self.state.exists());self.assertEqual((self.public/'index.html').read_bytes(),b'unchanged PWA')

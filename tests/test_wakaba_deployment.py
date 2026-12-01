# SPDX-License-Identifier: AGPL-3.0-or-later
import hashlib,importlib.util,io,json,tempfile,unittest,zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('wakaba_activate',ROOT/'deploy/wakaba/activate.py')
A=importlib.util.module_from_spec(spec);spec.loader.exec_module(A)
class DeploymentTests(unittest.TestCase):
    def test_caddy_scopes_gateway_and_preserves_existing_routes(self):
        text='kanachan.mydns.jp {\n handle_path /WAKABA/* {\n reverse_proxy 127.0.0.1:8081\n }\n}\nother.example { file_server }\n'
        result=A.render_caddy(text,'/WAKABA/gb-room-relay',25166)
        self.assertIn('handle /WAKABA/gb-room-relay*',result)
        self.assertIn('reverse_proxy 127.0.0.1:8081',result)
        self.assertIn('other.example { file_server }',result)
        self.assertEqual(A.render_caddy(result,'/WAKABA/gb-room-relay',25166),result)
        with self.assertRaises(ValueError):A.render_caddy('other.example {}','/WAKABA/gb-room-relay',25166)
    def test_environment_update_keeps_private_existing_settings(self):
        text='SECRET="hidden value"\nINTEGRAL_EMULATOR_NETWORK_MODE=tls\n'
        result=A.set_env(text,'INTEGRAL_EMULATOR_CORRESPONDING_SOURCE_URL','https://example.org/source.zip')
        self.assertEqual(A.read_env(result)['SECRET'],'hidden value')
        self.assertEqual(A.read_env(result)['INTEGRAL_EMULATOR_NETWORK_MODE'],'tls')
        self.assertEqual(A.set_env(result,'INTEGRAL_EMULATOR_CORRESPONDING_SOURCE_URL','https://example.org/source.zip'),result)
    def test_gateway_has_no_secret_environment_and_keeps_tls_validation(self):
        unit=A.gateway_unit({'gateway_port':25166,'origin':'https://kanachan.mydns.jp','gateway_path':'/WAKABA/gb-room-relay'},'kanachan.mydns.jp',25165,'tls','')
        self.assertIn('--relay-transport tls',unit);self.assertIn('127.0.0.1 --port 25166',unit)
        self.assertNotIn('integral-server.env',unit)
        self.assertNotIn('--ca-file',unit)
        with self.assertRaises(ValueError):A.gateway_unit({'gateway_port':1,'origin':'https://example.org','gateway_path':'/x'},'host%u',1,'tls','')
    def test_manifest_rejects_tampering_missing_source_and_unsafe_paths(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'app').mkdir();(root/'source').mkdir();(root/'app/test.py').write_bytes(b'print(1)\n')
            name='INTEGRAL_SERVER_0.3.0-beta_WAKABA_20260101T000000Z_SOURCE.zip'
            def make(meta_files=None,path='app/test.py'):
                files={'test.py':A.sha(b'print(1)\n')} if meta_files is None else meta_files
                data=io.BytesIO()
                with zipfile.ZipFile(data,'w') as z:
                    for n in files:z.writestr(n,b'print(1)\n')
                    z.writestr('WAKABA_SOURCE_SNAPSHOT.json',json.dumps({'files':files}))
                (root/'source'/name).write_bytes(data.getvalue())
                m={'schema':'integral-wakaba-deployment-v1','version':'0.3.0-beta','snapshot':'20260101T000000Z','origin':'https://kanachan.mydns.jp','api_base':'/WAKABA/','gateway_path':'/WAKABA/gb-room-relay','gateway_port':25166,'source_name':name,'source_url':'https://kanachan.mydns.jp/integral_emulator_pwa/source/'+name,'files':{path:A.sha(b'print(1)\n'),'source/'+name:A.sha(data.getvalue())}}
                b=json.dumps(m).encode();(root/'DEPLOYMENT_MANIFEST.json').write_bytes(b);return A.sha(b)
            expected=make();A.verify(root,expected)
            (root/'app/test.py').write_bytes(b'print(2)\n')
            with self.assertRaises(ValueError):A.verify(root,expected)
            (root/'app/test.py').write_bytes(b'print(1)\n')
            with self.assertRaises(ValueError):A.verify(root,make({}))
            with self.assertRaises(ValueError):A.verify(root,make(path='../test.py'))
            with self.assertRaises(ValueError):A.verify(root,'0'*64)

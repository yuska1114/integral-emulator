# SPDX-License-Identifier: AGPL-3.0-or-later
import importlib.util,json,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def module(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
V=module('pwa_version',ROOT/'scripts/update_pwa_version.py')
B=module('pwa_build',ROOT/'scripts/build_wakaba_pwa_update.py')

class PWAVersionTests(unittest.TestCase):
    def test_sync_patch_bump_and_stale_metadata_rejection(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);(p/'package.json').write_text('{"version":"0.1.0"}')
            (p/'manifest.json').write_text('{"name":"test"}')
            (p/'index.html').write_text('<meta name="integral-pwa-version" content="old"><span id="pwa-version">old</span>')
            (p/'app.js').write_text('// code')
            (p/'service-worker.js').write_text('const CACHE = "old";\nconst ASSETS = ["./", "index.html", "app.js", "manifest.json"];')
            first=V.synchronize(p);self.assertEqual(first['version'],'0.1.0');V.synchronize(p,check=True)
            bumped=V.synchronize(p,bump=True);self.assertEqual(bumped['version'],'0.1.1');self.assertNotEqual(first['pwa_cache'],bumped['pwa_cache'])
            self.assertEqual(json.loads((p/'manifest.json').read_text())['version'],'0.1.1');V.synchronize(p,check=True)
            (p/'index.html').write_text((p/'index.html').read_text().replace('0.1.1','0.1.0'))
            with self.assertRaisesRegex(ValueError,'out of sync'):V.synchronize(p,check=True)

    def test_each_deployment_requires_the_next_release_step_after_initial_migration(self):
        B.validate_release_version('0.1.0','0.4.0-beta');B.validate_release_version('0.1.1','0.1.0');B.validate_release_version('0.1.10','0.1.9')
        for version,previous in [('0.1.1','0.4.0-beta'),('0.1.0','0.1.0'),('0.1.2','0.1.0'),('0.1.01','0.1.0')]:
            with self.assertRaises(ValueError):B.validate_release_version(version,previous)
        B.validate_release_version('0.2.0','0.1.6');B.validate_release_version('1.0.0','0.2.0')
        for version,previous in [('0.1.7','0.2.0'),('0.3.0','0.1.6'),('2.0.0','0.2.0')]:
            with self.assertRaises(ValueError):B.validate_release_version(version,previous)
        self.assertEqual(V.next_patch('0.1.9'),'0.1.10')

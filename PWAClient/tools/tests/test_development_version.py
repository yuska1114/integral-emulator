# SPDX-License-Identifier: AGPL-3.0-or-later
import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from version import validate_release_version

class DevelopmentVersionTests(unittest.TestCase):
 def test_development_entry_requires_explicit_channel(self):
  with self.assertRaisesRegex(ValueError,'development channel'):
   validate_release_version('999.0.0','0.2.9')
  validate_release_version('999.0.0','0.2.9',development=True)
 def test_development_followups_keep_normal_increment_rules(self):
  validate_release_version('999.0.1','999.0.0',development=True)
  with self.assertRaisesRegex(ValueError,'increment'):
   validate_release_version('999.0.4','999.0.0',development=True)
 def test_normal_policy_is_unchanged(self):
  validate_release_version('0.2.10','0.2.9')
  with self.assertRaisesRegex(ValueError,'increment'):
   validate_release_version('2.0.0','0.2.9')

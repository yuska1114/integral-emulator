# SPDX-License-Identifier: AGPL-3.0-or-later
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from integral_emulator.api import LeagueApplication
from integral_emulator.server_cli import read_environment, write_initial_configuration
from integral_emulator.errors import AuthenticationError, ClientVersionNotAllowedError


class RTCPolicyTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        with patch.dict(os.environ, {}, clear=True):
            self.app = LeagueApplication(Path(self.directory.name))
        self.app.auth.register("rtc-player", "clock test password123")

    def login(self, version):
        return self.app.handle_request("POST", "/auth/login", {
            "username": "rtc-player", "password": "clock test password123",
            "client_version": version,
        })

    def test_precise_utc_and_policy_do_not_depend_on_login(self):
        sample = self.app.handle_request("GET", "/time")["server_time"]
        self.assertEqual(sample["rtc_policy"], "utc-monotonic-v1")
        self.assertEqual(sample["unix_time_us"] // 1_000_000, sample["unix_time"])
        self.assertTrue(sample["iso"].endswith("+00:00"))

    def test_default_rejects_old_versions_and_missing_version(self):
        self.assertTrue(self.app.client_version_check_enabled)
        self.assertEqual(self.app.allowed_client_versions, {"0.5.*-beta"})
        for version in [None, "", 5, [], {}, "0.4.0-beta", "0.4.1-beta", "0.4.2", "0.4.2-beta",
                        "0.6.0-beta", "1.5.0-beta", "0.5.1", "0.5.1-BETA", "0.5.1-beta-extra",
                        "prefix0.5.1-beta", " 0.5.1-beta", "0.5.1-beta ", "0x5x1-beta"]:
            with self.subTest(version=version), self.assertRaises(ClientVersionNotAllowedError):
                self.login(version)
        for version in ("0.5.0-beta", "0.5.1-beta", "0.5.12-beta"):
            with self.subTest(version=version):
                token = self.login(version)["token"]["token"]
                self.assertTrue(self.app.handle_request("GET", "/me", bearer_token=token))

    def test_operator_can_disable_or_customize_version_check(self):
        self.app.client_version_check_enabled = False
        self.assertTrue(self.login("0.4.2-beta"))
        self.app.client_version_check_enabled = True
        self.app.allowed_client_versions = frozenset({"custom-client"})
        self.assertTrue(self.login("custom-client"))

    def test_glob_patterns_and_exact_versions_can_be_mixed(self):
        self.app.allowed_client_versions = frozenset({"0.5.*-beta", "custom-client", "release-?[12]"})
        for version in ("0.5.9-beta", "custom-client", "release-a1", "release-b2"):
            with self.subTest(version=version):
                self.assertTrue(self.login(version))
        for version in ("CUSTOM-client", "prefixcustom-client", "custom-client-extra", "release-a3", "release-aa1"):
            with self.subTest(version=version), self.assertRaises(ClientVersionNotAllowedError):
                self.login(version)

    def test_all_versions_pattern_still_requires_a_nonempty_string(self):
        self.app.allowed_client_versions = frozenset({"*"})
        self.assertTrue(self.login("custom-client"))
        for version in (None, "", 5, [], {}):
            with self.subTest(version=version), self.assertRaises(ClientVersionNotAllowedError):
                self.login(version)

    def test_initial_configuration_uses_wildcard_and_preserves_existing_file(self):
        path = Path(self.directory.name) / "integral-server.env"
        storage = Path(self.directory.name) / "storage"
        self.assertTrue(write_initial_configuration(path, storage))
        values = read_environment(path)
        self.assertEqual(values["INTEGRAL_EMULATOR_ALLOWED_CLIENT_VERSIONS"], "0.5.*-beta")
        self.assertEqual(values["INTEGRAL_EMULATOR_CLIENT_VERSION_CHECK_ENABLED"], "1")
        with patch.dict(os.environ, values, clear=True):
            app = LeagueApplication(storage)
        self.assertEqual(app.allowed_client_versions, {"0.5.*-beta"})
        original = "# operator configuration\nINTEGRAL_EMULATOR_ALLOWED_CLIENT_VERSIONS=0.5.0-beta\n"
        path.write_text(original)
        self.assertFalse(write_initial_configuration(path, storage))
        self.assertEqual(path.read_text(), original)

    def test_pre_cutover_tokens_need_new_login_only_when_check_enabled(self):
        with patch("integral_emulator.sqlite_auth.issue_secret", return_value="token_pre_cutover"):
            old = self.app.auth.login("rtc-player", "clock test password123")
        with self.assertRaises(ClientVersionNotAllowedError):
            self.app.handle_request("GET", "/me", bearer_token=old.token)
        self.app.client_version_check_enabled = False
        self.assertTrue(self.app.handle_request("GET", "/me", bearer_token=old.token))

    def test_invalid_tokens_still_fail_authentication_before_version_policy(self):
        with self.assertRaises(AuthenticationError):
            self.app.handle_request("GET", "/me", bearer_token="invalid-secret")

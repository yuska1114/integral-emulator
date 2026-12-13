# SPDX-License-Identifier: AGPL-3.0-or-later
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from integral_emulator.api import LeagueApplication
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
        self.assertEqual(self.app.allowed_client_versions, {"0.5.0-beta"})
        for version in [None, "0.4.0-beta", "0.4.1-beta", "0.4.2", "0.4.2-beta"]:
            with self.subTest(version=version), self.assertRaises(ClientVersionNotAllowedError):
                self.login(version)
        token = self.login("0.5.0-beta")["token"]["token"]
        self.assertTrue(self.app.handle_request("GET", "/me", bearer_token=token))

    def test_operator_can_disable_or_customize_version_check(self):
        self.app.client_version_check_enabled = False
        self.assertTrue(self.login("0.4.2-beta"))
        self.app.client_version_check_enabled = True
        self.app.allowed_client_versions = frozenset({"custom-client"})
        self.assertTrue(self.login("custom-client"))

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

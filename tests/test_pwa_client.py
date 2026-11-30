# SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
# SPDX-License-Identifier: AGPL-3.0-or-later
"""PWA HTTP entry point, asset boundary and prefixed deployments."""

import http.client
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

from integral_emulator.api import LeagueApplication, create_handler
from integral_emulator.pwa import PWA_FILES, pwa_asset


class PWAClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.app = LeagueApplication(Path(cls.temporary.name))
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), create_handler(cls.app))
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.temporary.cleanup()

    def request(self, path):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_all_public_assets_are_served_with_the_correct_type(self):
        for filename, content_type in PWA_FILES.items():
            with self.subTest(filename=filename):
                status, headers, data = self.request(f"/pwa/{filename}")
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], content_type)
                self.assertEqual(headers["Cache-Control"], "no-cache")
                self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
                self.assertTrue(data)
        self.assertEqual(self.request("/pwa/")[2], pwa_asset("/pwa/index.html")[0])

    def test_source_and_traversal_are_not_public_assets(self):
        for path in (
            "/pwa/runtime/gb_bridge.c", "/pwa/tests/storage.test.js",
            "/pwa/../pyproject.toml", "/pwa/%2e%2e/pyproject.toml", "/pwa/package.json",
            "/pwa/runtime/room-host-bridge.c", "/pwa/runtime/room-host-report.h",
            "/pwa/runtime/room-host-boot.h",
        ):
            with self.subTest(path=path):
                self.assertEqual(self.request(path)[0], 404)
        self.assertIsNone(pwa_asset("/admin"))

    def test_pwa_redirect_preserves_external_proxy_prefix(self):
        previous = self.app.public_base_path
        try:
            self.app.public_base_path = "/integral"
            status, headers, data = self.request("/pwa")
            self.assertEqual(status, 307)
            self.assertEqual(headers["Location"], "/integral/pwa/")
            self.assertEqual(data, b"")
        finally:
            self.app.public_base_path = previous

    def test_existing_root_and_authentication_requirements_are_preserved(self):
        self.assertEqual(self.request("/")[0], 404)
        self.assertEqual(self.request("/rom-slots")[0], 401)
        self.assertEqual(self.request("/game/status")[0], 401)
        self.assertEqual(self.request("/health")[0], 200)

    def test_built_runtime_is_wasm_and_icons_match_manifest_dimensions(self):
        import json
        import struct
        self.assertTrue(pwa_asset("/pwa/runtime/gb.wasm")[0].startswith(b"\x00asm\x01\x00\x00\x00"))
        manifest = json.loads(pwa_asset("/pwa/manifest.json")[0])
        self.assertEqual(manifest["start_url"], "./")
        self.assertEqual(manifest["scope"], "./")
        for icon in manifest["icons"]:
            data = pwa_asset("/pwa/" + icon["src"])[0]
            width, height = struct.unpack(">II", data[16:24])
            self.assertEqual(icon["sizes"], f"{width}x{height}")

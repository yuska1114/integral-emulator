# SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Explicit public asset inventory for the same-origin PWA client."""

from pathlib import Path


PWA_FILES = {
    "index.html": "text/html; charset=utf-8",
    "style.css": "text/css; charset=utf-8",
    "app.js": "text/javascript; charset=utf-8",
    "emulator.js": "text/javascript; charset=utf-8",
    "room-ui.js": "text/javascript; charset=utf-8",
    "room-remote.js": "text/javascript; charset=utf-8",
    "room-media.js": "text/javascript; charset=utf-8",
    "room-protocol.js": "text/javascript; charset=utf-8",
    "room-host.js": "text/javascript; charset=utf-8",
    "room-host-media.js": "text/javascript; charset=utf-8",
    "room-finalize.js": "text/javascript; charset=utf-8",
    "host-runtime.js": "text/javascript; charset=utf-8",
    "host-worker.js": "text/javascript; charset=utf-8",
    "host-core.js": "text/javascript; charset=utf-8",
    "host-core-input.js": "text/javascript; charset=utf-8",
    "storage.js": "text/javascript; charset=utf-8",
    "server.js": "text/javascript; charset=utf-8",
    "screen.js": "text/javascript; charset=utf-8",
    "layout.js": "text/javascript; charset=utf-8",
    "controller.js": "text/javascript; charset=utf-8",
    "manifest.json": "application/manifest+json",
    "service-worker.js": "text/javascript; charset=utf-8",
    "icon.svg": "image/svg+xml",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
    "runtime/gb.js": "text/javascript; charset=utf-8",
    "runtime/gb.wasm": "application/wasm",
    "runtime/room-host.js": "text/javascript; charset=utf-8",
    "runtime/room-host.wasm": "application/wasm",
    "runtime/audio-worklet.js": "text/javascript; charset=utf-8",
    "LICENSE.txt": "text/plain; charset=utf-8",
    "SameBoy-LICENSE.txt": "text/plain; charset=utf-8",
}


def pwa_asset(path: str) -> tuple[bytes, str] | None:
    relative = path.removeprefix("/pwa/") or "index.html"
    content_type = PWA_FILES.get(relative)
    if not path.startswith("/pwa/") or content_type is None:
        return None
    asset = Path(__file__).resolve().parents[2] / "PWAClient" / relative
    if not asset.is_file():
        return None
    return asset.read_bytes(), content_type

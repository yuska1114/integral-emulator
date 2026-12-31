# SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Immutable package generations, published by one atomic marker replacement."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import threading

from ..errors import ValidationError
from ..storage import LeagueStorage
from .package_catalog import MobilePackageCatalog

MARKER = ".active-generation.json"
GENERATIONS = ".generations"
GENERATION_ID = re.compile(r"[0-9a-f]{32}\Z")


def marker_bytes(root: Path) -> bytes | None:
    path = root / MARKER
    if path.is_symlink():
        raise ValidationError("Mobile generation marker must not be a symlink")
    if not path.exists():
        return None
    if not path.is_file() or path.stat().st_size > 4096:
        raise ValidationError("Invalid Mobile generation marker")
    return path.read_bytes()


def inventory_digest(root: Path) -> str:
    files = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValidationError("Mobile generation contains a nonregular path")
        if path.is_file():
            files[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return hashlib.sha256(json.dumps(files, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def generation_root(root: Path, raw: bytes | None) -> Path:
    if raw is None:
        return root
    try:
        marker = json.loads(raw)
        if set(marker) != {"schema_version", "generation", "content_sha256"} or marker["schema_version"] != 1:
            raise ValueError()
        if not isinstance(marker["generation"], str) or not GENERATION_ID.fullmatch(marker["generation"]):
            raise ValueError()
        if not isinstance(marker["content_sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", marker["content_sha256"]):
            raise ValueError()
    except (ValueError, TypeError):
        raise ValidationError("Invalid Mobile generation marker") from None
    parent = root / GENERATIONS
    path = parent / marker["generation"]
    if parent.is_symlink() or path.is_symlink() or not path.is_dir():
        raise ValidationError("Mobile package generation is unavailable")
    if inventory_digest(path) != marker["content_sha256"]:
        raise ValidationError("Mobile package generation digest mismatch")
    return path


@contextmanager
def installation_lock(root: Path):
    # Reuse the storage layer's cross-process file lock without introducing a service.
    management = root / ".management"
    management.mkdir(parents=True, exist_ok=True)
    if management.is_symlink():
        raise ValidationError("Mobile management path must not be a symlink")
    storage = LeagueStorage(management)
    with storage.exclusive_lock("package-install"):
        yield


def validate_titles(catalog: MobilePackageCatalog) -> None:
    seen = set()
    for release in catalog.active_releases():
        for title in release.rom_titles:
            if title in seen:
                raise ValidationError("Multiple active GB Mobile packages match the ROM header title")
            seen.add(title)


class ReloadingMobilePackageCatalog:
    """Readers capture one immutable catalog; failures retain the last good one."""
    def __init__(self, roots):
        self.roots = tuple(Path(root).resolve() for root in roots)
        self._lock = threading.RLock()
        self._catalog = None
        self._markers = None
        self._failed_markers = None
        self.last_reload_error = None
        self._current()

    def _current(self):
        with self._lock:
            try:
                markers = tuple(marker_bytes(root) for root in self.roots)
                if self._catalog is not None and markers == self._markers:
                    self._failed_markers = None
                    self.last_reload_error = None
                    return self._catalog
                if self._catalog is not None and markers == self._failed_markers:
                    return self._catalog
                roots = [generation_root(root, marker) for root, marker in zip(self.roots, markers)]
                candidate = MobilePackageCatalog(roots)
                validate_titles(candidate)
            except (OSError, ValidationError) as error:
                if self._catalog is None:
                    raise
                self.last_reload_error = str(error)
                if "markers" in locals():
                    self._failed_markers = markers
                logging.getLogger(__name__).warning("Mobile catalog reload rejected: %s", error)
                return self._catalog
            self._catalog, self._markers = candidate, markers
            self._failed_markers = None
            self.last_reload_error = None
            return candidate

    def select(self, rom_header_title, scenario_id=None):
        return self._current().select(rom_header_title, scenario_id)

    def scenarios(self, rom_header_title):
        return self._current().scenarios(rom_header_title)

    def active_releases(self):
        return self._current().active_releases()

    def reload(self):
        with self._lock:
            self._markers = self._failed_markers = None
            return self._current()

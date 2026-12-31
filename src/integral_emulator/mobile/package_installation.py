# SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Install validated GB Mobile package archives into an operator-owned root."""

from __future__ import annotations

import os
import json
import secrets
from pathlib import Path
import shutil
import tarfile
import tempfile

from ..errors import ValidationError
from .package_catalog import MobilePackageCatalog, PACKAGE_ID
from .package_generations import (GENERATIONS, MARKER, generation_root, inventory_digest,
                                  installation_lock, marker_bytes, validate_titles)


def installed_packages(root: Path) -> tuple[tuple[str, str, str], ...]:
    catalog = MobilePackageCatalog([generation_root(root, marker_bytes(root))])
    return tuple(
        (release.package_id, release.release_id, release.display_name)
        for release in catalog.active_releases()
    )


def install_package_archive(
    archive_path: Path, package_root: Path, *, replace: bool = False, additional_roots=()
) -> tuple[tuple[str, str, str], ...]:
    archive_path = archive_path.expanduser().resolve()
    package_root = package_root.expanduser().resolve()
    if not archive_path.is_file():
        raise ValidationError(f"GB Mobile package archive not found: {archive_path}")
    package_root.mkdir(parents=True, exist_ok=True)

    with installation_lock(package_root):
        return _install_locked(archive_path, package_root, replace, additional_roots)


def _install_locked(archive_path, package_root, replace, additional_roots):
    with tempfile.TemporaryDirectory(prefix=".mobile-package-", dir=package_root) as directory:
        incoming = Path(directory) / "incoming"
        incoming.mkdir()
        _extract_archive(archive_path, incoming)
        package_dirs = tuple(path for path in sorted(incoming.iterdir()) if path.is_dir())
        if not package_dirs or any(
            not PACKAGE_ID.fullmatch(path.name) or not (path / "package.json").is_file()
            for path in package_dirs
        ) or any(not path.is_dir() for path in incoming.iterdir()):
            raise ValidationError("GB Mobile package archive must contain package_id directories")
        validated = installed_packages(incoming)
        if {p[0] for p in validated} != {p.name for p in package_dirs}:
            raise ValidationError("GB Mobile package archive contains an inactive package")

        previous = generation_root(package_root, marker_bytes(package_root))
        candidate = Path(directory) / "candidate"
        candidate.mkdir()
        # Legacy roots remain intact. New generations contain complete managed catalogs.
        for old in sorted(previous.iterdir()):
            if old.name.startswith(".") or not (old / "package.json").is_file():
                continue
            _copy_package(old, candidate / old.name)
        conflicts = [p.name for p in package_dirs if (candidate / p.name).exists()]
        if conflicts and not replace:
            raise ValidationError("GB Mobile package already installed: " + ", ".join(conflicts))
        for source in package_dirs:
            target = candidate / source.name
            if target.exists():
                shutil.rmtree(target)
            _copy_package(source, target)
        roots = [candidate, *[generation_root(Path(p), marker_bytes(Path(p))) for p in additional_roots]]
        catalog = MobilePackageCatalog(roots)
        validate_titles(catalog)
        digest = inventory_digest(candidate)
        generations = package_root / GENERATIONS
        if generations.is_symlink():
            raise ValidationError("Mobile generation directory must not be a symlink")
        generations.mkdir(mode=0o2750, exist_ok=True)
        os.chmod(generations, 0o2750)
        generation = secrets.token_hex(16)
        destination = generations / generation
        for path in [candidate, *candidate.rglob("*")]:
            path.chmod(0o750 if path.is_dir() else 0o640)
        _sync_tree(candidate)
        os.replace(candidate, destination)
        _sync_directory(generations)
        marker = json.dumps({"schema_version": 1, "generation": generation,
                             "content_sha256": digest}, sort_keys=True).encode() + b"\n"
        # A crash/failure before this replace leaves the previous generation active.
        fd, temporary = tempfile.mkstemp(prefix=".active-generation-", dir=package_root)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(marker)
                stream.flush()
                os.fsync(stream.fileno())
            os.chmod(temporary, 0o640)
            os.replace(temporary, package_root / MARKER)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        return validated


def _sync_directory(path):
    if os.name == "nt":
        return
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _sync_tree(root):
    for path in root.rglob("*"):
        if path.is_file():
            with path.open("rb") as stream:
                os.fsync(stream.fileno())
    for path in reversed([root, *root.rglob("*")]):
        if path.is_dir():
            _sync_directory(path)


def _copy_package(source, target):
    if source.is_symlink() or any(p.is_symlink() for p in source.rglob("*")):
        raise ValidationError("Mobile package must not contain symlinks")
    shutil.copytree(source, target)


def _extract_archive(archive_path: Path, destination: Path) -> None:
    try:
        archive = tarfile.open(archive_path, "r:gz")
    except (OSError, tarfile.TarError) as error:
        raise ValidationError(f"cannot read GB Mobile package archive: {error}") from error
    with archive:
        members = archive.getmembers()
        if not members:
            raise ValidationError("GB Mobile package archive is empty")
        if len(members) > 2048:
            raise ValidationError("GB Mobile package archive has too many members")
        seen: set[tuple[str, ...]] = set()
        total_size = 0
        for member in members:
            relative = Path(member.name)
            if (
                relative.is_absolute()
                or not relative.parts
                or any(part in {"", ".", ".."} for part in relative.parts)
                or not PACKAGE_ID.fullmatch(relative.parts[0])
                or not (member.isdir() or member.isfile())
            ):
                raise ValidationError(f"invalid GB Mobile package archive member: {member.name}")
            if relative.parts in seen:
                raise ValidationError(f"duplicate GB Mobile package archive member: {member.name}")
            seen.add(relative.parts)
            total_size += member.size
            if total_size > 64 * 1024 * 1024:
                raise ValidationError("GB Mobile package archive exceeds 64 MiB")
            target = destination.joinpath(*relative.parts)
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
                target.chmod(0o750)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            source = archive.extractfile(member)
            if source is None:
                raise ValidationError(f"cannot read archive member: {member.name}")
            with source, target.open("wb") as stream:
                shutil.copyfileobj(source, stream)
            target.chmod(0o640)

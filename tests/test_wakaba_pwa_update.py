# SPDX-License-Identifier: AGPL-3.0-or-later
"""Compatibility discovery entry; PWA release tests belong to PWAClient."""
import importlib.util
from pathlib import Path
path=Path(__file__).resolve().parents[1]/'PWAClient/tools/tests/test_release.py'
spec=importlib.util.spec_from_file_location('pwa_independent_tests',path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
PWAIndependentTests=module.PWAIndependentTests

MigrationTests=module.MigrationTests

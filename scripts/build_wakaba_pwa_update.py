#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Compatibility entry point. PWA releases no longer use Server manifests."""
import runpy,sys
from pathlib import Path
TOOLS=Path(__file__).resolve().parents[1]/'PWAClient/tools'
sys.path.insert(0,str(TOOLS))
from version import validate_release_version
if __name__=='__main__':runpy.run_path(str(TOOLS/'build_release.py'),run_name='__main__')

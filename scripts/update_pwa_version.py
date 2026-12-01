#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Compatibility import/CLI; the version tool belongs to PWAClient."""
import runpy,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'PWAClient/tools'))
from version import next_patch,synchronize,ROOT
if __name__=='__main__':runpy.run_path(str(ROOT/'tools/version.py'),run_name='__main__')

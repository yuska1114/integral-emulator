#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Compatibility CLI for user-owned PWA publication. Never run with sudo."""
import runpy,sys
from pathlib import Path
TOOLS=Path(__file__).resolve().parents[2]/'PWAClient/tools'
sys.path.insert(0,str(TOOLS))
if __name__=='__main__':runpy.run_path(str(TOOLS/'deploy.py'),run_name='__main__')

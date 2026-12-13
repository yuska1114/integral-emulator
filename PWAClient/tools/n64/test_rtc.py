#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Run the actual patched C clock code at halt/day rollover boundaries."""
import os,subprocess
from pathlib import Path
from setup import WORK
core=WORK/'vendor/ejs-mupen64plus-next/mupen64plus-core/src';here=Path(__file__).resolve().parent
output=WORK/'rtc-test'
subprocess.run([os.environ.get('CC','cc'),'-std=c99','-I'+str(core),str(here/'test_rtc.c'),str(core/'device/gb/mbc3_rtc.c'),'-o',str(output)],check=True)
subprocess.run([str(output)],check=True)
print('RTC C tests: ninth day bit, 511-day overflow, halt/resume and latch passed')

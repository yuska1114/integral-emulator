#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Build the actual patched SDL backend and test local gain versus relay capture."""
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='integral-volume-backend-') as directory:
    work = Path(directory).resolve()
    source = ROOT / 'runtimes/n64/third_party/mupen64plus-audio-sdl'
    shutil.copytree(source / 'src', work / 'src')
    for name in ('remote-media', 'core-pacing', 'local-volume', 'integral-change-notices'):
        subprocess.run(['patch', '-p1', '-i', str(ROOT / f'runtimes/n64/patches/mupen64plus-audio-sdl-{name}.patch')], cwd=work, check=True, stdout=subprocess.DEVNULL)
    shutil.copyfile(ROOT / 'runtimes/common/audio_volume.h', work / 'src/integral_audio_volume.h')
    # pkg-config is executable on UCRT64, unlike the sdl2-config shell script.
    cflags = shlex.split(subprocess.check_output(['pkg-config', '--cflags', 'sdl2'], text=True))
    libs = shlex.split(subprocess.check_output(['pkg-config', '--libs', 'sdl2'], text=True))
    export = '-Wl,-export_dynamic' if sys.platform == 'darwin' else '-Wl,--export-dynamic'
    if os.name == 'nt' or sys.platform.startswith(('mingw','msys','win')): export = '-Wl,--export-all-symbols'
    if sys.platform.startswith('linux'): libs.append('-ldl')
    binary = work / ('test-volume.exe' if os.name == 'nt' or sys.platform.startswith(('mingw','msys','win')) else 'test-volume')
    subprocess.run([os.environ.get('CC', 'cc'), '-std=gnu11', '-O2', '-Wall', '-Wextra',
        *cflags, '-I'+str(work/'src'), '-I'+str(ROOT/'runtimes/n64/third_party/mupen64plus-core/src/api'),
        str(ROOT/'runtimes/n64/tests/local_audio_volume_test.c'), str(work/'src/circular_buffer.c'),
        '-o', str(binary), export, *libs], check=True)
    subprocess.run([str(binary)], check=True)

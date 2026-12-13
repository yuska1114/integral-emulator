#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
cd "$(dirname "$0")/.."
PWA_N64_ROOT="$PWD"
PWA_N64_WORK="${INTEGRAL_N64_WORK:-$PWA_N64_ROOT/../dist/pwa-n64-build}"
PWA_N64_SDK="${N64_EMSDK:-$PWA_N64_WORK/tools/emsdk}"
python3 tools/n64/setup.py "$@"
source "$PWA_N64_SDK/emsdk_env.sh" >/dev/null 2>&1
export EM_CONFIG="$PWA_N64_SDK/.emscripten"
export EM_CACHE="$PWA_N64_WORK/em-cache"
export INTEGRAL_N64_WORK="$PWA_N64_WORK"
mkdir -p "$PWA_N64_WORK/logs" runtime/n64
python3 tools/n64/patch.py
emmake make -C "$PWA_N64_WORK/vendor/ejs-mupen64plus-next" -j"${JOBS:-8}" platform=emscripten CPPFLAGS= > "$PWA_N64_WORK/logs/core.log" 2>&1
cp "$PWA_N64_WORK/vendor/ejs-mupen64plus-next/mupen64plus_next_libretro_emscripten.bc" "$PWA_N64_WORK/vendor/ejs-retroarch/libretro_emscripten.a"
emmake make -C "$PWA_N64_WORK/vendor/ejs-retroarch" -f Makefile.emulatorjs -j"${JOBS:-8}" TARGET=mupen64plus_next_libretro.js HAVE_THREADS=0 ASYNC=1 HAVE_OPENGLES3=1 STACK_SIZE=134217728 INITIAL_HEAP=536870912 HAVE_CHD=0 HAVE_7ZIP=0 HAVE_RWEBAUDIO=1 LIGHT_DEBUG=0 > "$PWA_N64_WORK/logs/frontend.log" 2>&1
cp "$PWA_N64_WORK/vendor/ejs-retroarch/mupen64plus_next_libretro.js" "$PWA_N64_WORK/vendor/ejs-retroarch/mupen64plus_next_libretro.wasm" runtime/n64/
python3 tools/n64/provenance.py

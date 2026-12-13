#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
project_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$project_root"
command -v emcc >/dev/null || { echo 'Activate Emscripten 4.0.20 before building.' >&2; exit 1; }
core=runtimes/gb/third_party/SameBoy/Core
mobile=runtimes/gb/third_party/libmobile
version=$(sed -n 's/^VERSION := //p' runtimes/gb/third_party/SameBoy/version.mk)
sources=()
for source in "$core"/*.c; do
 case "$source" in */debugger.c|*/sm83_disassembler.c|*/symbol_hash.c|*/cheat_search.c|*/cheats.c|*/rewind.c) ;; *) sources+=("$source");; esac
done
lib_sources=()
for name in callback commands config debug dns inet_pton mobile relay serial util; do lib_sources+=("$mobile/$name.c"); done
emcc -O3 -std=gnu11 -Wno-multichar -D_GNU_SOURCE -DGB_INTERNAL "-DGB_VERSION=\"$version\"" \
 -DGB_DISABLE_DEBUGGER -DGB_DISABLE_CHEATS -DGB_DISABLE_CHEAT_SEARCH -DGB_DISABLE_REWIND -DGB_DISABLE_TIMEKEEPING \
 -I"$core" -I"$mobile" -Iruntimes/gb/src/mobile -Iruntimes/gb/src/server \
 PWAClient/runtime/mobile_bridge.c runtimes/gb/src/server/rom_profile.c runtimes/gb/src/server/content_hash.c \
 runtimes/gb/src/mobile/mobile_adapter_bridge.c runtimes/gb/src/mobile/mobile_route_engine.c runtimes/gb/src/mobile/mobile_session_manifest.c \
 runtimes/gb/src/serial/serial_peripheral.c "${sources[@]}" "${lib_sources[@]}" \
 -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createMobile -sENVIRONMENT=web,worker,node \
 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=268435456 -sSTACK_SIZE=1048576 -sFILESYSTEM=1 \
 -sEXPORTED_FUNCTIONS='["_malloc","_free","_integral_set_rtc_time","_integral_configure","_integral_ir_off_delay","_integral_load","_integral_close","_integral_reset","_integral_restore","_integral_select","_integral_frame","_integral_pixels","_integral_width","_integral_height","_integral_model","_integral_booting","_integral_samples","_integral_sample_count","_integral_save_size_for","_integral_save_for","_integral_restore_for","_integral_mobile_configure","_integral_mobile_frame","_integral_mobile_close","_integral_mobile_reset","_integral_mobile_error","_integral_mobile_errors","_integral_mobile_stats"]' \
 -sEXPORTED_RUNTIME_METHODS='["HEAPU8","HEAP16","UTF8ToString","FS"]' -o PWAClient/runtime/mobile.js
python3 - <<'PY_TRIM'
from pathlib import Path
p = Path("PWAClient/runtime/mobile.js")
p.write_text("\n".join(line.rstrip() for line in p.read_text().split("\n")))
PY_TRIM
chmod 0644 PWAClient/runtime/mobile.wasm

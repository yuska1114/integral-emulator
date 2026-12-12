#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# GB ROOM Host runtime using the shared desktop Link Engine.
set -euo pipefail
project_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$project_root"
command -v emcc >/dev/null || { echo 'Activate Emscripten 4.0.20 before building.' >&2; exit 1; }
core=runtimes/gb/third_party/SameBoy/Core
version=$(sed -n 's/^VERSION := //p' runtimes/gb/third_party/SameBoy/version.mk)
python3 - <<'PY'
from pathlib import Path
import hashlib
boot=Path('runtimes/gb/assets/bootroms/sgb2_boot.bin').read_bytes()
assert hashlib.sha256(boot).hexdigest()=='8a65465a9da7ec657726a671da9a85963cf19d2c975e499aea6b97eb37e0b6ea'
Path('PWAClient/runtime/room-host-boot.h').write_text('/* SameBoy SameBoot. SPDX-License-Identifier: MIT */\nstatic const unsigned char sgb2_boot[256] = {'+','.join(str(b) for b in boot)+'};\n')
PY
sources=()
for source in "$core"/*.c; do
  case "$source" in */debugger.c|*/sm83_disassembler.c|*/symbol_hash.c|*/cheat_search.c|*/cheats.c|*/rewind.c) ;; *) sources+=("$source");; esac
done
emcc -O3 -std=gnu11 -Wno-multichar -D_GNU_SOURCE -DGB_INTERNAL "-DGB_VERSION=\"$version\"" \
 -DGB_DISABLE_DEBUGGER -DGB_DISABLE_CHEATS -DGB_DISABLE_CHEAT_SEARCH -DGB_DISABLE_REWIND -DGB_DISABLE_TIMEKEEPING \
 -I"$core" -Ic_client -IPWAClient/runtime -Iruntimes/gb/src/common -Iruntimes/gb/src/server \
 PWAClient/runtime/room-host-bridge.c c_client/gb_runtime_fixed_host_runtime.c \
 runtimes/gb/src/server/gb_link_engine.c runtimes/gb/src/server/slot.c \
 runtimes/gb/src/server/secure_memory.c runtimes/gb/src/server/content_hash.c \
 runtimes/gb/src/server/rom_profile.c runtimes/gb/src/server/sgb_boot_resource.c \
 runtimes/gb/src/serial/serial_peripheral.c runtimes/gb/src/common/file_util.c "${sources[@]}" \
 -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createRoomHost -sENVIRONMENT=worker,node \
 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=268435456 -sSTACK_SIZE=1048576 -sFILESYSTEM=1 \
 -sEXPORTED_FUNCTIONS='["_malloc","_free","_room_host_start","_room_host_set_time","_room_host_stop","_room_host_step","_room_host_phase","_room_host_frame","_room_host_frame_ms","_room_host_width","_room_host_height","_room_host_suppressed","_room_host_pixels","_room_host_audio","_room_host_audio_frames","_room_host_checkpoint","_room_host_report_json","_room_host_candidate","_room_host_candidate_size"]' \
 -sEXPORTED_RUNTIME_METHODS='["HEAPU8","HEAP16","UTF8ToString","FS"]' \
 -o PWAClient/runtime/room-host.js
python3 - <<'PY_TRIM'
from pathlib import Path
p = Path("PWAClient/runtime/room-host.js")
p.write_text("\n".join(line.rstrip() for line in p.read_text().split("\n")))
PY_TRIM
chmod 0644 PWAClient/runtime/room-host.wasm

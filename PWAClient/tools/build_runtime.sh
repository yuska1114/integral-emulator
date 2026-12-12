#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
project_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$project_root"
command -v emcc >/dev/null || { echo 'Activate Emscripten 4.0.20 before building.' >&2; exit 1; }
core=runtimes/gb/third_party/SameBoy/Core
version=$(sed -n 's/^VERSION := //p' runtimes/gb/third_party/SameBoy/version.mk)
python3 - <<'PY'
import hashlib
from pathlib import Path
boot = Path("runtimes/gb/assets/bootroms/sgb2_boot.bin").read_bytes()
assert len(boot) == 256 and hashlib.sha256(boot).hexdigest() == "8a65465a9da7ec657726a671da9a85963cf19d2c975e499aea6b97eb37e0b6ea"
lines = ["/* Generated from SameBoy SameBoot. SPDX-License-Identifier: MIT */", "static const unsigned char sgb2_boot[256] = {"]
for offset in range(0, len(boot), 16):
    lines.append("    " + ", ".join(f"0x{byte:02x}" for byte in boot[offset:offset + 16]) + ",")
Path("PWAClient/runtime/sgb2_boot.h").write_text("\n".join(lines + ["};", ""]))
PY
sources=()
for source in "$core"/*.c; do
  case "$source" in
    */debugger.c|*/sm83_disassembler.c|*/symbol_hash.c|*/cheat_search.c|*/cheats.c|*/rewind.c) ;;
    *) sources+=("$source") ;;
  esac
done
emcc -O3 -std=gnu11 -Wno-multichar -D_GNU_SOURCE -DGB_INTERNAL "-DGB_VERSION=\"$version\"" \
  -DGB_DISABLE_DEBUGGER -DGB_DISABLE_CHEATS -DGB_DISABLE_CHEAT_SEARCH -DGB_DISABLE_REWIND -DGB_DISABLE_TIMEKEEPING \
  -I"$core" -Iruntimes/gb/src/server PWAClient/runtime/gb_bridge.c \
  runtimes/gb/src/server/rom_profile.c "${sources[@]}" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createGB \
  -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0 \
  -sEXPORTED_FUNCTIONS='["_malloc","_free","_integral_set_rtc_time","_integral_configure","_integral_ir_off_delay","_integral_load","_integral_load_second","_integral_select","_integral_pair_frame","_integral_save_size_for","_integral_save_for","_integral_restore_for","_integral_close","_integral_reset","_integral_frame","_integral_pixels","_integral_width","_integral_height","_integral_model","_integral_booting","_integral_samples","_integral_sample_count","_integral_save_size","_integral_save","_integral_restore"]' \
  -sEXPORTED_RUNTIME_METHODS='["HEAPU8","HEAP16"]' \
  -o PWAClient/runtime/gb.js
python3 - <<'PY_TRIM'
from pathlib import Path
p = Path("PWAClient/runtime/gb.js")
p.write_text("\n".join(line.rstrip() for line in p.read_text().split("\n")))
PY_TRIM
chmod 0644 PWAClient/runtime/gb.wasm
python3 - <<'PY'
import struct
import zlib
import hashlib
import re
from pathlib import Path

def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

for size in (192, 512):
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            sx, sy = x * 512 / size, y * 512 / size
            bar = 154 <= sx < 358 and (124 <= sy < 176 or 336 <= sy < 388)
            stem = 230 <= sx < 282 and 176 <= sy < 336
            rows.extend((98, 178, 141) if bar or stem else (20, 24, 28))
    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")
    Path(f"PWAClient/icon-{size}.png").write_bytes(png)

root = Path("PWAClient")
worker = root / "service-worker.js"
source = worker.read_text()
names = re.search(r"const ASSETS = (\[.*?\]);", source).group(1)
import json
digest = hashlib.sha256()
for name in json.loads(names):
    digest.update(name.encode())
    digest.update((root / ("index.html" if name == "./" else name)).read_bytes())
# Bind each cached shell to one build. Existing games keep their old worker.
source = re.sub(r'const CACHE = "[^"]+";', f'const CACHE = "integral-pwa-shell-{digest.hexdigest()[:16]}";', source)
worker.write_text(source)
PY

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
# Upstream make does not reliably track our added header dependencies. Never
# package new observer sources with an old object file after a header change.
python3 - <<'PY' > "$PWA_N64_WORK/build-inputs.pending"
import hashlib
from pathlib import Path
paths=[Path('tools/build_n64_runtime.sh'),Path('tools/n64/sources.lock.json'),*sorted(Path('tools/n64').glob('*.h')),Path('tools/n64/gliden64_backports.py'),Path('tools/n64/memory-profiles.json'),Path('tools/n64/memory-baseline.json'),*sorted(p for p in Path('tools/n64/gliden64-backports').rglob('*') if p.is_file())]
h=hashlib.sha256()
for path in paths:h.update(str(path).encode());h.update(path.read_bytes())
print(h.hexdigest())
PY
if ! cmp -s "$PWA_N64_WORK/build-inputs.pending" "$PWA_N64_WORK/build-inputs.sha256"; then
  emmake make -C "$PWA_N64_WORK/vendor/ejs-mupen64plus-next" platform=emscripten clean > "$PWA_N64_WORK/logs/clean.log" 2>&1
fi
emmake make -C "$PWA_N64_WORK/vendor/ejs-mupen64plus-next" -j"${JOBS:-8}" platform=emscripten CPPFLAGS= GIT_VERSION='" de05184"' > "$PWA_N64_WORK/logs/core.log" 2>&1
cp "$PWA_N64_WORK/vendor/ejs-mupen64plus-next/mupen64plus_next_libretro_emscripten.bc" "$PWA_N64_WORK/vendor/ejs-retroarch/libretro_emscripten.a"
# With threads/proxy disabled these three memory options affect linking only.
# Force every link: make does not track changes in command-line linker options.
while read -r profile initial stack growth relative; do
  echo "Building memory profile $profile: INITIAL_MEMORY=$initial STACK_SIZE=$stack ALLOW_MEMORY_GROWTH=$growth"
  rm -f "$PWA_N64_WORK/vendor/ejs-retroarch/mupen64plus_next_libretro.js" "$PWA_N64_WORK/vendor/ejs-retroarch/mupen64plus_next_libretro.wasm"
  emmake make -C "$PWA_N64_WORK/vendor/ejs-retroarch" -f Makefile.emulatorjs -j"${JOBS:-8}" TARGET=mupen64plus_next_libretro.js HAVE_THREADS=0 ASYNC=1 HAVE_OPENGLES3=1 STACK_SIZE="$stack" INITIAL_HEAP="$initial" ALLOW_MEMORY_GROWTH="$growth" HAVE_CHD=0 HAVE_7ZIP=0 HAVE_RWEBAUDIO=1 LIGHT_DEBUG=0 > "$PWA_N64_WORK/logs/frontend-$profile.log" 2>&1
  mkdir -p "runtime/n64/$relative"
  cp "$PWA_N64_WORK/vendor/ejs-retroarch/mupen64plus_next_libretro.js" "$PWA_N64_WORK/vendor/ejs-retroarch/mupen64plus_next_libretro.wasm" "runtime/n64/$relative"
done < <(python3 - <<'PYCONFIG'
import json
for p in json.load(open('tools/n64/memory-profiles.json')):
 if p['id'].startswith('E-AS'):continue
 print(p['id'],p['initialMemory'],p['stackSize'],p['allowMemoryGrowth'],p['base'] or '.')
PYCONFIG
)
python3 tools/n64/provenance.py
PWA_N64_ASYNCIFY=$(mktemp -d "$PWA_N64_WORK/asyncify-XXXXXX")
python3 tools/n64/build_asyncify_variants.py --work "$PWA_N64_ASYNCIFY/build" --seed "$PWA_N64_WORK"
python3 tools/n64/install_asyncify_profiles.py
python3 tools/n64/verify_memory.py
cp "$PWA_N64_WORK/build-inputs.pending" "$PWA_N64_WORK/build-inputs.sha256"

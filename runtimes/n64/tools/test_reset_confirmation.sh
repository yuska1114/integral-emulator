#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
from pathlib import Path
import sys
root=Path(sys.argv[1])
source=(root/'build/work/mupen64plus-core/src/main/eventloop.c').read_text()
begin=source.index('static SDL_atomic_t l_stop_confirmation_state;')
end=source.index('/*********************************************************************************************************',begin)
(root/'build/reset_confirmation.inc').write_text(source[begin:end])
assert source.count('request_reset_confirmation();') == 2
PY
extension=
case $(uname -s) in MINGW*|MSYS*|CYGWIN*) extension=.exe;; esac
${CC:-cc} -std=c11 -Wall -Wextra -Werror $(sdl2-config --cflags) -I"$root/build" \
    "$root/tests/reset_confirmation_test.c" $(sdl2-config --libs) -o "$root/build/test-reset-confirmation$extension"
"$root/build/test-reset-confirmation$extension"

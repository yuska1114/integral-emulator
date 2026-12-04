#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
prefix=${N64_RUNTIME_TEST_PREFIX:-"$root/build/prefix"}
run="$root/runtime/implicit-shortcuts/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$run/config" "$root/build"
case $(uname -s) in
    Darwin) core="$prefix/lib/libmupen64plus.dylib"; extension=dylib; executable= ;;
    MINGW*|MSYS*|CYGWIN*) core="$prefix/lib/mupen64plus.dll"; extension=dll; executable=.exe ;;
    *) core="$prefix/lib/libmupen64plus.so.2.0.0"; extension=so; executable= ;;
esac
SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy \
    "$root/build/test-implicit-input-plugin$executable" "$core" \
    "$prefix/lib/mupen64plus/mupen64plus-input-sdl.$extension" \
    "$prefix/share/mupen64plus" "$run/config"
python3 - "$root" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
source = (root / 'third_party/GLideN64/src/VI.cpp').read_text()
start = source.index('static void checkHotkeys()')
end = source.index('\nvoid VI_UpdateScreen()', start)
config = (root / 'third_party/GLideN64/src/mupenplus/Config_mupenplus.cpp').read_text()
begin = config.index('static bool integralDisableImplicitShortcuts()')
finish = config.index('\nbool Config_SetDefault()', begin)
(root / 'build/gliden64_check_hotkeys.inc').write_text(config[begin:finish] + source[start:end])
PY
${CXX:-c++} -std=c++11 -Wall -Wextra -Werror \
    -I"$root/third_party/GLideN64/src" -I"$root/third_party/GLideN64/src/inc" -I"$root/build" \
    "$root/tests/implicit_video_hotkeys_test.cpp" \
    -o "$root/build/test-implicit-video-hotkeys$executable"
"$root/build/test-implicit-video-hotkeys$executable"
case $(uname -s) in
    MINGW*|MSYS*|CYGWIN*) dynamic_source=osal_dynamiclib_win32.c; dynamic_libs= ;;
    Darwin) dynamic_source=osal_dynamiclib_unix.c; dynamic_libs= ;;
    *) dynamic_source=osal_dynamiclib_unix.c; dynamic_libs=-ldl ;;
esac
${CC:-cc} -std=c11 -D_GNU_SOURCE=1 -Wall -Wextra -Wno-unused-parameter $(sdl2-config --cflags) \
    -I"$root/build/prefix/include/mupen64plus" -I"$root/build/work/mupen64plus-input-sdl/src" \
    "$root/tests/implicit_mouse_test.c" \
    "$root/build/work/mupen64plus-input-sdl/src/$dynamic_source" \
    $(sdl2-config --libs) $dynamic_libs -lm -o "$root/build/test-implicit-mouse$executable"
"$root/build/test-implicit-mouse$executable"
echo "Implicit shortcut tests passed; config/log directory: $run"

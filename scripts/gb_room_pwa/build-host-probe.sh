#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
cd "$(dirname "$0")/../.."
out=${1:-dist/gb-room-pwa/phase2-stage1/host-core-native}
mkdir -p "$(dirname "$out")"
make -C runtimes/gb/third_party/SameBoy lib >/dev/null
cc -O2 -std=gnu11 -DGB_INTERNAL -Wno-multichar -Ic_client -IPWAClient/runtime \
 -Iruntimes/gb/src/common -Iruntimes/gb/third_party/SameBoy/Core \
 scripts/gb_room_pwa/host-core-native.c c_client/gb_runtime_fixed_host_runtime.c \
 runtimes/gb/src/server/{gb_link_engine,slot,secure_memory,content_hash,rom_profile,sgb_boot_resource}.c \
 runtimes/gb/src/serial/serial_peripheral.c runtimes/gb/src/common/{file_util,net_compat}.c \
 runtimes/gb/third_party/SameBoy/build/lib/libsameboy.a -lm -o "$out"

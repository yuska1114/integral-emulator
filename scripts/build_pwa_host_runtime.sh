#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Compatibility entry point; implementation belongs to PWAClient.
set -euo pipefail
exec bash "$(dirname "$0")/../PWAClient/tools/build_host_runtime.sh" "$@"

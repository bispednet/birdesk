#!/bin/sh
# SPDX-License-Identifier: MIT
# Native host build only. Prerequisites are reported, never installed implicitly.
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec python3 "$SCRIPT_DIR/build_native_server.py" "$@"

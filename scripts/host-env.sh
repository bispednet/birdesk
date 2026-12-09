#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Source this file in Bash to use the tools installed inside this checkout.
BIRDESK_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
export BIRDESK_ROOT
export RUSTUP_HOME="$BIRDESK_ROOT/runtime/toolchains/rustup"
export CARGO_HOME="$BIRDESK_ROOT/runtime/toolchains/cargo"
export npm_config_cache="$BIRDESK_ROOT/runtime/cache/npm"
export XDG_CACHE_HOME="$BIRDESK_ROOT/runtime/cache"
export TMPDIR="$BIRDESK_ROOT/runtime/tmp"
mkdir -p -- "$TMPDIR"
export PATH="$BIRDESK_ROOT/runtime/bin:$CARGO_HOME/bin:$PATH"

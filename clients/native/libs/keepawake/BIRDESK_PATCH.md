# Vendored keepawake library

Source: https://github.com/rustdesk-org/keepawake-rs at commit `64d568586dd16551d02120e19668d2b0fec8e3c9`, crate version 0.4.3. All files under `src/` are unchanged; MIT license and upstream documentation are retained.

Birdesk consumes only the library. The source checkout contains no CLI binary, but its build script unconditionally invokes shadow-rs (including libgit2-sys) and Windows CLI resource generation. This library snapshot removes that unused build script and its shadow-rs/winres build dependencies, plus unused optional CLI dependencies. `build=false` explicitly prevents accidental build-script execution. Runtime dependencies, Builder/AwakeHandle API and all platform implementations are unchanged.

This removes unnecessary vulnerable build-time libgit2 code from the native dependency graph; it does not change remote-control or sleep-inhibition behavior. The upstream README describes optional CLI distribution and should not be read as a claim that this library snapshot ships the CLI.

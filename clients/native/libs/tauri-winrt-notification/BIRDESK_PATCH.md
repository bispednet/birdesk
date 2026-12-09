# Vendored Windows notification adapter

Source: the published `tauri-winrt-notification` crate 0.1.3, https://github.com/tauri-apps/winrt-notification. The original source and MIT/Apache-2.0 licenses are retained.

The only functional manifest change is `quick-xml` 0.30 → 0.42. The adapter uses only `quick_xml::escape::escape` to quote notification text, alternative text and image paths; it does not parse untrusted XML through quick-xml. All nine escape call sites retain the same API. The Windows bindings stay at 0.51 and all Rust source files are unchanged. The declared minimum Rust version is updated to 1.86, matching quick-xml 0.42; birdesk pins Rust 1.100.1.

The old quick-xml parser advisory was not reachable through these escape-only call sites. Updating the dependency removes it from the shipped dependency graph without changing the Windows notification API. Cross-target type checking is recorded in the infrastructure dependency audit; a live Windows toast remains part of platform acceptance.

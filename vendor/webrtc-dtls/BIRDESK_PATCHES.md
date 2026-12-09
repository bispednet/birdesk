# Birdesk: DTLS dependency security backport

## Provenance and license

This directory is a copy of `dtls/` from the Birdesk/RustDesk WebRTC fork:

- Repository: <https://github.com/rustdesk-org/webrtc>
- Commit: `49c89bd8d30e6e62e4c1a96cee38fdc11f79ef63`
- Original package: `webrtc-dtls` 0.12.0, used by WebRTC 0.13.
- Original MIT and Apache-2.0 license texts are preserved in `LICENSE-MIT` and `LICENSE-APACHE`.

The local package keeps version 0.12.0 so the pinned parent WebRTC fork can use it through a Cargo patch. The matching `webrtc-util` 0.11.0 dependency, including the example hub's dependency, is pinned to the same fork commit. Existing fork changes to ICE/SCTP/utility behavior are retained by the parent application's pins.

## Patch scope

1. Upgrade P-256/P-384 to 0.14, SEC1 to 0.8, and X25519 to 3. Use their documented OS-backed random key generation APIs and `Sec1Point` representation. Preserve the existing uncompressed NIST point encodings and key exchange protocol.
2. Add explicit minimum versions for `crypto-bigint` 0.7.9 and `curve25519-dalek` 5.1.0, preventing an independent resolver from selecting the affected older transitive versions. The validation lock resolved 0.7.11 and 5.1.0 respectively.
3. Import the existing `subtle` crate's constant-time comparison trait directly for CBC; no cipher or MAC implementation is replaced.
4. Reject non-contributory X25519 peer keys using the upstream constant-time `SharedSecret::was_contributory()` check. RFC 8422 section 5.11 requires aborting when the computed premaster secret is all zero. NIST peers continue to be validated through `PublicKey::from_sec1_bytes`.
5. Add regressions covering symmetric ECDH results and wire encodings for P-256, P-384 and X25519; malformed/off-curve/mismatched peer keys; and the X25519 low-order points u=0 and u=1.

Changed original files: `Cargo.toml`, `examples/hub/Cargo.toml`, `src/curve/named_curve.rs`, `src/crypto/crypto_cbc.rs`, `src/error.rs`, `src/prf/mod.rs`, `src/prf/prf_test.rs`. All other original files, including certificates, remain byte-for-byte identical to the pinned source.

## Validation

On Linux x86_64 with Rust 1.100.1, the full library suite passed **65 tests**, with zero failures and zero ignored tests. This includes the original cipher, PRF, certificate, in-memory connection and handshake tests plus three new regressions. A second locked run of all targets passed the same 65 tests and compiled all six dial/listen examples. Documentation tests completed successfully with zero test cases. See `VALIDATION.json` for commands and resolved versions.

A RustSec scan of the isolated validation lock reported **zero vulnerabilities**, with explicit advisory warnings for unmaintained `atty`, `bincode`, `chrono`, `pin-utils` and `rustls-pemfile`, plus the `atty` unaligned-read warning. `atty` enters through the upstream examples’ dev-only Clap 3 dependency. These warnings are recorded in `VALIDATION.json`; the result is not a claim that every dependency is actively maintained. The application release locks are audited separately.

Tests ran in an isolated copy outside the product workspace, with an empty `[workspace]` appended to the copied manifest. This avoids changing the application's lockfiles. The parent workspace/native lockfiles are the release dependency records; use `--locked` for release builds. The focused library tests do not establish native GUI/install or physical peer acceptance on Windows, macOS or mobile.

## Public test material

`examples/certificates/` and `src/crypto/crypto_test.rs` contain upstream **public test/example keys**, never deployment credentials. The examples' documentation also includes public sample keys. These files are retained to preserve test/build functionality. `PUBLIC_FIXTURES.json` records exact path and SHA-256 matches against the pinned source for packaging exceptions. Never reuse these keys or certificates for an installation. No customer database or installation key is included here.

## Primary technical references

- P-256 ECDH API: <https://docs.rs/p256/0.14.0/p256/ecdh/index.html>
- Elliptic-curve ephemeral secret generation: <https://docs.rs/elliptic-curve/0.14.0/elliptic_curve/ecdh/struct.EphemeralSecret.html>
- X25519 API: <https://docs.rs/x25519-dalek/3.0.0/x25519_dalek/struct.StaticSecret.html>
- Required peer validation: <https://www.rfc-editor.org/rfc/rfc8422.html#section-5.11>

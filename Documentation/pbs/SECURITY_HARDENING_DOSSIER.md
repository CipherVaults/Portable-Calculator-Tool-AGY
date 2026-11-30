# Security Hardening Dossier — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-11-30
**Scope:** M0 and M1 hardening controls, with the v1.6.0 desktop window, IPC and shared-history controls below.

## 1. Memory Safety & `unsafe` Containment

- **Pure engine crates (`date-core`, `percent-core`, `pcalc-api`):** `#![forbid(unsafe_code)]` at crate root; zero `unwrap()`, `expect(...)`, `panic!`, `unreachable!`, `todo!`, or `unimplemented!` in non-test code.
- **WASM crate (`pcalc-wasm`):** `#![deny(unsafe_code)]` with `#[allow(unsafe_code)]` permitted ONLY on the four `#[unsafe(no_mangle)]` C ABI exports (`pc_abi`, `pc_in`, `pc_call`, `pc_out`). Zero `wasm-bindgen` glue.
- **Store crate (`pcalc-store`):** `unsafe` limited strictly to OS file-locking / permission primitives (or zero `unsafe` where safe std/OS APIs suffice).
- **Automated Gate:** `scripts/check-unsafe.mjs` verifies `#![forbid(unsafe_code)]`, bans panicking macros/calls in pure engines, checks `unsafe` containment, and runs in both Ubuntu and Windows CI jobs.

## 2. Least-Privilege Desktop Capabilities & CSP (Closing Date Dossier Gap)

- **Capability lock.** The manifest allows exactly `main`, `mini` and `mini-*` with an empty permissions array. Runtime construction limits numbered Mini labels to 1 through 50. `scripts/check-unsafe.mjs` enforces the manifest.
- **About links.** The two fixed HTTPS anchors are the only external destinations permitted by the offline web audit. Desktop dispatches a closed choice of project link IDs to the OS browser. The page retains its existing resource CSP.
- **Authenticated local IPC.** Tauri 2.13 initially tries to fetch an IPC URL. The desktop CSP rejects that attempt before Tauri retries with WebView messaging. The app now selects that local transport directly using `tauri::Builder::invoke_system` and `src-tauri/src/ipc.js` on Windows and Linux. Tauri supplies the per-runtime invoke key, validates it on receipt, dispatches only registered commands, and routes replies to its original callback or error ID. All application command payloads are JSON. The `customProtocolIpcBlocked` flag selects Tauri's built-in callback reply path even for larger response objects. The corresponding upstream implementation in the locked `tauri` crate is in `src/app.rs` (`invoke_system`), `scripts/ipc-protocol.js` and `src/ipc/protocol.rs`.
- **Strict Desktop CSP:** `src-tauri/tauri.conf.json` sets:
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  No `'unsafe-inline'`, no `'unsafe-eval'`, no `'wasm-unsafe-eval'`, no external origins.

## 3. Input Validation & Resource Bounding (`pcalc-api` & `pcalc-wasm`)

- **Closed Op Enum:** Only explicitly enumerated `Op` variants execute; anything else returns `unknown_op`.
- **Pre-parse Request Caps:** Checked on raw UTF-8 byte length BEFORE invoking `serde_json`:
  - Calc / Date / Percent / Meta / `history.validate_entry`: `64 KiB` (`65,536` B)
  - `settings.validate`, `state.validate`, `countdowns.validate`: `256 KiB` (`262,144` B)
  - `history.validate_doc`: `4.5 MiB` (`4,718,592` B)
  - `notes.validate`: `6.5 MiB` (`6,815,744` B)
  - Import / Global max request cap: `8 MiB` (`8,388,608` B)
- **Strict Schema Parsing:** All request structs carry `#[serde(deny_unknown_fields)]`. Invalid UTF-8 and malformed JSON return structured `invalid_request` errors without panicking.
- **WASM Memory Ceiling:** Linked with `--max-memory=67108864` (64 MiB), preventing unbounded linear-memory growth.
- **No Path Leaks:** `scripts/build-wasm.mjs` remaps local paths (`CARGO_HOME=/cargo`, `ROOT=/src`) and scans the compiled WASM binary for local user/workspace paths before emitting `target/engine/engine.wasm`.

## 4. Hardened Offline File Storage (`pcalc-store`)

- **Symlink & Non-Regular File Refusal:** Uses metadata/open checks to refuse symlinks, directories, and special device files so an attacker cannot redirect writes via link attacks.
- **Atomic Private Writes:** Writes to a unique sibling temp file, calls `sync_all()`, restricts Unix permissions (`0o600`), and atomically renames over the target.
- **Cross-Process Lock:** Exclusive OS lock on `docs.lock` serializes writes and clears across processes.
- **Shared Mini history.** Main and numbered Minis compare their canonical history snapshot under that lock through `store_save_if`. An interleaved edit retries against the newer snapshot. The frontend waits for the write before notifying peers. The Casio payload has its own version and a 48 KiB serialized byte limit.
- **Data-Loss Prevention:** Raw `schemaVersion`-first check (`Status::Newer` is read-only, never backed up, never cleared); clock-setback-safe backup pruning (FI-05); re-validating `clear()` returning `Recovered` if valid again (FI-13).

## 5. Supply-Chain & Source Integrity

- **SHA-Pinned CI:** `.github/workflows/ci.yml` pins every GitHub Action to an exact 40-char commit SHA, sets `persist-credentials: false`, and scopes top-level `permissions: { contents: read }`.
- **Workflow-Free `main`:** `main` contains zero `.github/workflows/` until an explicitly authorized release promotion.
- **Unicode / Trojan-Source Defense:** `scripts/check-unicode.mjs` blocks BOM, zero-width, and bidi override/isolate control characters across all tracked source files (FI-11).

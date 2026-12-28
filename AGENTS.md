# Agent Entry — Portable Calculator Tool (Antigravity Edition)

This file holds persistent engineering instructions for AI and human collaborators working on `CipherVaults/Portable-Calculator-Tool-AGY`. It does not grant release, publishing, or scope-expansion authority; current authorized work is tracked in [Current State](Documentation/pbs/CURRENT_STATE.md) and [Continuation State](Documentation/pbs/CONTINUATION_STATE.md).

## 1. Read the Smallest Sufficient Context

1. The active request, then [Current State](Documentation/pbs/CURRENT_STATE.md) and [Continuation State](Documentation/pbs/CONTINUATION_STATE.md).
2. [Source & Ownership Map](Documentation/pbs/SOURCE_OWNERSHIP_MAP.md) to locate which document owns each question.
3. [Architecture](Documentation/2-%20ARCHITECTURE.md) and [Roadmap](Documentation/3-%20ROADMAP.md) for system structure, milestones, and the 10-point UI Fidelity Contract.

## 2. Core Engineering & Safety Conventions

- **Engine purity:** Pure calculation crates (`date-core`, `percent-core`, and future `calc-num`, `calc-core`, `units-core`, `graph-core`) enforce `#![forbid(unsafe_code)]`, serde-only runtime dependencies (except `graph-core` → `libm`), no system clock, no time zone, no locale, no I/O, and no panicking calls (`unwrap()`, `expect(...)`, `panic!`, `unreachable!`, `todo!`, `unimplemented!`) in non-test code. "Today" and "now" are always explicit inputs.
- **Unified API (`pcalc-api`):** Every surface calls `pcalc_api::call(op, req) -> String` (or `call_bytes`). `#![forbid(unsafe_code)]`, `serde_json` with `features = ["float_roundtrip"]` so native and WASM parse IEEE-754 floats identically. Closed `Op` enum; unknown ops return `unknown_op`; per-op request byte caps are checked BEFORE JSON parsing and return `request_too_large`; all request structs use `#[serde(deny_unknown_fields)]`; unified envelope `{"ok":"true","result":...}` / `{"ok":"false","error":{"code":...,"field":...,"message":...}}`.
- **Restricted `unsafe` & OS I/O:** `unsafe` is strictly restricted to `crates/pcalc-wasm` (`#![deny(unsafe_code)]` with `#[allow(unsafe_code)]` ONLY on the four `#[unsafe(no_mangle)]` C ABI exports) and `crates/pcalc-store` (OS file locking/permissions/atomic I/O). Enforced by `scripts/check-unsafe.mjs`.
- **Least-privilege Tauri capabilities:** `src-tauri/capabilities/default.json` MUST keep `"permissions": []` unless explicitly authorized and updated in the Security Hardening Dossier. Enforced by `scripts/check-unsafe.mjs`.
- **Raw-ABI WASM (zero `wasm-bindgen`):** `crates/pcalc-wasm` exports only `pc_abi`, `pc_in`, `pc_call`, `pc_out` with `--max-memory=67108864`. Built exclusively via `scripts/build-wasm.mjs` with `--remap-path-prefix` (no machine-local paths embedded), deterministic double-build SHA-256 verification, and size budget ≤ 2.5 MB.
- **Native = WASM parity:** `node scripts/check-wasm.mjs` replays 100% of `date-core` (13,965) + `percent-core` (10,661) golden cases across `TZ=UTC`, `America/New_York`, and `Africa/Cairo`, plus 200,000 seeded random requests, cap/cap+1 edge checks, invalid UTF-8 / malformed JSON checks, and `float_roundtrip` last-bit checks.
- **Hardened atomic store (`pcalc-store`):** Cross-platform Windows + Linux `DocStore` with exclusive `docs.lock`, symlink/non-regular file refusal, raw `schemaVersion`-first inspection (newer → read-only, never backed up, never cleared), clock-setback-safe 3-backup pruning (FI-05), re-validating `clear()` returning `recovered` if valid again (FI-13), and per-note files in `notes/`.
- **Fixtures:** `crates/date-core/tests/fixtures/vectors.json` and `crates/percent-core/tests/fixtures/golden.json` are inherited oracles and are never edited to make code pass. `crates/date-core/tests/fixtures/golden.json` is verified by `cargo run -p date-core --example gen_golden --locked -- --check`.
- **Unicode & Line-Ending Hygiene:** `git config core.autocrlf false`; `.gitattributes` enforces LF across all text files. `scripts/check-unicode.mjs` blocks raw BOM (`U+FEFF`), invisible zero-width chars (`U+200B..U+200D`), and bidi control characters (`U+202A..U+202E`, `U+2066..U+2069`, `U+200E..U+200F`) in tracked source files (FI-11).
- **Decoupled Versions:** App version (`3.0.0` in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `crates/pcalc-api/Cargo.toml`, `crates/pcalc-wasm/Cargo.toml`, `crates/pcalc-store/Cargo.toml`) is checked independently from engine crate versions (`date-core` `1.0.0`, `percent-core` `2.3.0`) by `scripts/check-versions.mjs`.
- **Public-repo privacy:** Never commit local user paths, temp/scratch paths, secrets, or personal email addresses.
- **Windows shell rule:** Run `cargo` / Tauri builds from PowerShell (not Git Bash, where `/usr/bin/link` shadows the MSVC linker).

## 3. Git & GitHub Rhythm

- **Branches:** Integrate on `dev`. Keep `main` and release tags unchanged until release promotion is authorized. Use separate `wip/<topic>`, `duet/<topic>` or `codex/<topic>` branches for parallel or unfinished work.
- **Public checkpoints:** Push project source, tests and documentation at each coherent checkpoint and before handing off or pausing. This applies to every contributor, including temporary machines. Keep diagnostics, recordings, credentials and private reports outside Git. If a contributor cannot push, transfer a checksummed patch or bundle with the base and expected tree to the integrator for immediate publication and verification. Treat that work as pending until it is on GitHub.
- **Commits:** One coherent step per commit; stage explicit paths (`git add ...`), inspect `git diff --cached --stat`. Plain-language subject + `Why / Changed / Checks / Remaining` bullet body. Unfinished checkpoints use `WIP:`.
- **Check honesty:** State exact commands, counts, and tested commit/tree state. Never claim checks passed if they were skipped or only partially run.
- **Push verification:** Verify the push URL points to `CipherVaults/Portable-Calculator-Tool-AGY` on GitHub. After every push, compare `git ls-remote origin refs/heads/<branch>` with `git rev-parse HEAD`. Never force-push.
- **Hosted checks:** Confirm CI runs for the exact pushed SHA on both Ubuntu and Windows. On an older branch without the trigger, run `gh workflow run ci.yml --ref <branch>` and verify the run's head SHA. Record the branch, commit link, run link and each platform's result in the handoff. Investigate failures, preserve the original run and follow any correction through CI. Report queued, skipped, interrupted or blocked checks explicitly. Keep deployment and release approval separate.

## 4. Verification Commands (M0/M1)

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo clippy -p pcalc-api -p pcalc-wasm -p date-core -p percent-core --target wasm32-unknown-unknown --locked -- -D warnings
cargo test --workspace --locked
cargo run -p date-core --example gen_golden --locked -- --check
node scripts/build-wasm.mjs --check-twice
node scripts/check-wasm.mjs
node --test scripts/*.test.mjs
node scripts/check-unsafe.mjs
node scripts/check-unicode.mjs
node scripts/check-versions.mjs
node scripts/build-web.mjs
node scripts/safety-eval.mjs --ci
node scripts/security-v3-qa.mjs   # SA3-07 static policy, import/CSV probes, WASM boundary fuzz, browser fault injection
```

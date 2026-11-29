# Execution & Coding Ledger — Portable Calculator Tool (Antigravity Edition)

**Repository:** `CipherVaults/Portable-Calculator-Tool-AGY`
**Ordering:** Chronological (E-01 onward)

---

## E-01 — 2026-11-29 — M0 Bootstrap (`main` Workflow-Free Root & `dev` Governance/CI)

- **Scope:** Install `wasm32-unknown-unknown`, initialize clean repository, create public GitHub repository `CipherVaults/Portable-Calculator-Tool-AGY`, push workflow-free `main`, branch `dev`, author AI PBS v1.1 documentation set, hygiene scripts (`check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`), and SHA-pinned `.github/workflows/ci.yml`.
- **Commits:**
  - `main`: `3882e61ed6e63a7d132c4edd6653703cb201b67e` (verified `git ls-remote origin main` == local `HEAD`; 0 `.github/workflows/` entries; 4 LF-verified files).
  - `dev` (M0): `e0216e946df16850001c58a2b6d8fcf08d9f5824` (17 files: `AGENTS.md`, `HANDOFF.md`, `Documentation/{1..4,pbs/*}`, `.github/workflows/ci.yml`, `scripts/check-{unsafe,unicode,versions}.mjs`).
- **Checks:**
  - `rustup target list --installed`: `wasm32-unknown-unknown`, `x86_64-pc-windows-msvc` on `rustc 1.99.1`.
  - `node scripts/check-unsafe.mjs`: PASS (`#![forbid(unsafe_code)]`, 0 panics in engine `src/`, `pcalc-wasm` unsafe strictly on 4 C ABI exports, `capabilities/default.json` `permissions === []`, desktop CSP `connect-src 'none'`).
  - `node scripts/check-unicode.mjs`: PASS (91 text files scanned, 0 BOM/invisible/bidi chars in source files, 0 CR bytes in LF-enforced paths; fixture JSON files checked for LF + no leading UTF-8 BOM while preserving intentional adversarial Unicode test vectors).
  - `node scripts/check-versions.mjs`: PASS (`app=0.1.0`, `date-core=1.0.0`, `percent-core=2.3.0`).

---

## E-02 — 2026-11-29 — M1 Unified Rust Engine, Raw-ABI WASM, Hardened Store & Minimal Tauri Shell

- **Scope:** Workspace `Cargo.toml` + `rust-toolchain.toml` (`1.99.1`), hardened `crates/date-core` (`1.0.0`, provenance `f0feb2e7d4cc07f74345c0c7907df905262d0d53`), hardened `crates/percent-core` (`2.3.0`, provenance `6edbfff8a48c3767ec04188cfd3f0465d3ee22da`, `#![forbid(unsafe_code)]` + zero `.expect()`/`.unwrap()` in `src/`), `crates/pcalc-api` (`0.1.0`, 24 closed ops, pre-parse byte caps, `float_roundtrip`, incremental `history.validate_entry`), raw-ABI `crates/pcalc-wasm` (`0.1.0`, `--max-memory=67108864`, zero `wasm-bindgen`), cross-platform atomic `crates/pcalc-store` (`0.1.0`, `docs.lock`, symlink refusal, `schemaVersion`-first, FI-05/FI-13, `notes/`), minimal `src-tauri` (`0.1.0`, `permissions: []`, `connect-src 'none'`, `--smoke-test`), placeholder `web/`, and `scripts/{build-wasm,check-wasm}.mjs`.
- **Commit:**
  - `dev` (M1): `52245aace8a182b5535efd15d1c4dcd82599629b` (verified `git ls-remote origin dev` == local `HEAD`).
- **Local Verification Results (Windows, `rustc 1.99.1`, Node `v24.14.0`):**
  - `cargo fmt --all -- --check`: PASS.
  - `cargo clippy --workspace --all-targets --locked -- -D warnings`: PASS (0 warnings).
  - `cargo clippy -p date-core -p percent-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings`: PASS (0 warnings).
  - `cargo test --workspace --locked`: **151 passed, 0 failed** (`date-core` 104: 23 unit + 7 `business_properties` + 12 `calendar_api` + 8 `copy_text_limits` + 1 `golden_parity` + 20 `holiday_tables` + 5 `oracle_chrono` + 10 `properties` + 9 `safety_evaluations` + 5 `vectors` + 4 `eval_bridge`; `percent-core` 24: 13 unit + 5 `golden_parity` + 6 `safety_evaluations`; `pcalc-api` 9; `pcalc-store` 10; `pcalc-wasm` 2; `portable-calculator-tool` 2).
  - `cargo run -p date-core --example gen_golden --locked -- --check`: PASS (`cases=13965 bytes=22063565`, up to date).
  - `node scripts/build-wasm.mjs --check-twice`: PASS (`401,405` bytes ≤ `1,500,000` B budget, `maxMemory=67,108,864` B, `abi=1`, 0 local-path leaks, second clean build byte-identical SHA-256 `9436b5246b06cb1fc1b1cb33e943a390b9c0c195977d47c09ae351bdb6cca9e5`).
  - `node scripts/check-wasm.mjs`: PASS (13,965 date + 10,661 percent = 24,626 golden cases × 3 TZs [`UTC`, `America/New_York`, `Africa/Cairo`], identical digest `873d8ad214200117...`; 200,000 seeded random requests `seed=20261129` 100% byte-identical; 9 cap/cap+1 edge pairs; 6 invalid UTF-8/malformed/unknown-field edges; 8 `float_roundtrip` last-bit checks).
  - `cargo run -p portable-calculator-tool --locked -- --smoke-test`: PASS (`SMOKE_TEST_OK portable-calc-smoke-test app=0.1.0`, exit code `0`).
- **GitHub Actions CI Evidence:**
  - Run `46270534224` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46270534224`) on `52245aace8a182b5535efd15d1c4dcd82599629b`: **SUCCESS** (both `Rust, WASM Determinism, Parity & Hygiene (Ubuntu)` job `141370208328` and `Rust Tests, WASM Parity & Hygiene (Windows)` job `141370208559` passed green).

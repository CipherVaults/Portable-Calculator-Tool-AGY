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

---

## E-03 — 2026-11-29 — M2-A Faithful Dark-Terminal UI, Web Worker WASM Host, Dual Web Bundles, CDP Visual QA & Tauri Wiring

- **Scope:** Freshly engineered iconic dark-terminal UI in `web/` (`web/styles/{tokens,base,shell,components,tools}.css`, `web/index.html`, `web/i18n/en.json`, `web/manifest.webmanifest`, `web/sw.template.js`, `web/src/worker/engine-worker.js`, `web/src/{engine,dom,i18n,storage,calendar-ui,modals,main,tools/date,tools/percent}.js`) with all 6 Date cards + all 8 Percentage cards wired 100% to M1 `pcalc-api` ops, Dedicated Web Worker raw-ABI WASM host + No-WASM rescue view, dual-bundle build (`scripts/build-web.mjs`), static/security/WCAG/CSP/i18n audits (`scripts/check-web.mjs`, `scripts/check-i18n.mjs`), loopback static server (`scripts/serve-web.mjs`), zero-dependency CDP boot & visual QA (`scripts/browser-boot.mjs`, `scripts/visual-qa.mjs`), `src-tauri/tauri.conf.json` `frontendDist: "../target/web"`, and updated SHA-pinned `.github/workflows/ci.yml` (Ubuntu + Windows).
- **Commits:**
  - `dev` (M2-A pre-quota WIP checkpoint): `107bc39118bb54ef9d193bf9d8af16017a8c4655`.
  - `dev` (M2-A implementation + CI + visual polish): `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc` (verified `git ls-remote origin dev` == local `HEAD`).
- **Local Verification Results (Windows, `rustc 1.99.1`, Node `v24.14.0`, local Chrome CDP):**
  - `cargo fmt --all -- --check`: PASS.
  - `cargo clippy --workspace --all-targets --locked -- -D warnings`: PASS (0 warnings).
  - `cargo clippy -p date-core -p percent-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings`: PASS (0 warnings).
  - `cargo test --workspace --locked`: **151 passed, 0 failed**.
  - `cargo run -p date-core --example gen_golden --locked -- --check`: PASS (`cases=13965 bytes=22063565`).
  - `node scripts/build-wasm.mjs --check-twice`: PASS (`401,405` B <= `1,500,000` B, `maxMemory=67,108,864` B, `abi=1`, 2nd clean build byte-identical SHA-256 `9436b5246b06cb1fc1b1cb33e943a390b9c0c195977d47c09ae351bdb6cca9e5`).
  - `node scripts/check-wasm.mjs`: PASS (24,626 goldens × 3 TZs + 200,000 seeded random `seed=20261129` + 9 cap/cap+1 + 6 UTF-8/edge + 8 `float_roundtrip`).
  - `node scripts/build-web.mjs`: PASS (`target/web/` 22 assets, cache `pcalc-2ef45be17222`; `target/web-single/portable-calculator-tool.html` `785,707` B with exact SHA-256 CSP hashes).
  - `node scripts/check-web.mjs`: PASS (11 JS + 5 CSS clean; 0 DOM sinks, 0 `.style` writes, 0 `@keyframes`, role-token & logical CSS verified, 37 WCAG AA >= 4.5:1 token pairs verified, SHA-256 CSP & 0 external URLs verified on served + single-file outputs).
  - `node scripts/check-i18n.mjs`: PASS (203 keys in `web/i18n/en.json`, 200 referenced keys and placeholders verified).
  - `node scripts/check-unsafe.mjs`: PASS.
  - `node scripts/check-unicode.mjs`: PASS (113 text files scanned, 0 BOM/invisible/bidi chars, 0 CR bytes).
  - `node scripts/check-versions.mjs`: PASS (`app=0.1.0`, `date-core=1.0.0`, `percent-core=2.3.0`).
  - `cargo run -p portable-calculator-tool --locked -- --smoke-test`: PASS (`SMOKE_TEST_OK portable-calc-smoke-test app=0.1.0 date=365d pct=20.00%`, exit code `0`).
  - `node scripts/browser-boot.mjs`: PASS (served PWA Dedicated Web Worker WASM + single-file `file://` HTML + live Date/Percent ops + 0 horizontal overflow at 360/390/440/1280px + 0 console/page errors + no-WASM rescue view).
  - `node scripts/visual-qa.mjs`: PASS (7 PNGs captured in `target/visual-qa/` and visually inspected against legacy baselines; Countdown mini calendar above fold at 1280×800: `top=508px, bottom=759px <= 800px`; 0 console/page errors; 0 horizontal overflow).
- **GitHub Actions CI Evidence:**
  - Run `46292145492` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46292145492`) on `f43e46c415ba1f864f6a7a2c34f7e040c90b75cc`: **SUCCESS** (`Rust, WASM Determinism, Web UI & Hygiene (Ubuntu)` job `141437913746` in 2m17s + `Rust Tests, WASM Parity, Web UI & Hygiene (Windows)` job `141437913943` in 3m0s).
  - Run `46292573648` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46292573648`) on `941747b425b4b58183f578d89351076acdbb5f8f`: **SUCCESS** (`@verifier` & `@coordinator` 10/10 visual audit PASS).

---

## E-04 — 2026-11-29 — M2-B `v1.0.0` Release Preparation (Version Bump, Dual-OS Smoke CI, `release.yml`, `pages.yml`, `README.md`)

- **Scope:** Bumped app version `0.1.0` → `1.0.0` across `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `crates/pcalc-api/Cargo.toml`, `crates/pcalc-wasm/Cargo.toml`, `crates/pcalc-store/Cargo.toml`, `Cargo.lock`, and `web/index.html` fallback (preserving `date-core=1.0.0` and `percent-core=2.3.0`); set `tauri.conf.json` `bundle.targets: "all"`; enhanced `.github/workflows/ci.yml` to run real Tauri `--smoke-test` on Ubuntu (Xvfb) and Windows plus full Windows clippy/parity/hygiene; added 40-char SHA-pinned `.github/workflows/release.yml` (Windows NSIS/MSI/Portable + Linux `.deb`/`.AppImage` + Web PWA `.zip` + Single-File HTML + verified `SHA256SUMS.txt` + `gh release create`) and `.github/workflows/pages.yml` (`target/web/`); updated `README.md` and AI PBS v1.1 records.
- **Commit:**
  - `dev` (M2-B implementation): `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2` (verified `git ls-remote origin dev` == local `HEAD`).
- **Local Verification Results (Windows, `rustc 1.99.1`, Node `v24.14.0`, local Chrome CDP):**
  - 40-char workflow SHA-pin audit across `ci.yml`, `release.yml`, `pages.yml`: PASS (0 unpinned `uses:`).
  - `cargo fmt --all -- --check`, native + `wasm32-unknown-unknown` `clippy -D warnings`: PASS (0 warnings).
  - `cargo test --workspace --locked`: **151 passed, 0 failed**.
  - `cargo run -p date-core --example gen_golden --locked -- --check`: PASS (13,965 cases).
  - `node scripts/build-wasm.mjs --check-twice`: PASS (`401,397` B <= 1.5 MB, `maxMemory=67,108,864` B, `abi=1`, byte-identical SHA-256 `d580c61ca7ac16202368e5ffcf25099ca561bd3ebb303f128b97564b472704c2`).
  - `node scripts/check-wasm.mjs`: PASS (24,626 goldens × 3 TZs + 200,000 seeded random + 9 cap/cap+1 + 6 UTF-8/edge + 8 `float_roundtrip`).
  - `node scripts/build-web.mjs`: PASS (`target/web/` 22 assets, cache `pcalc-20b527c32dd6`; `target/web-single/portable-calculator-tool.html` `785,695` B).
  - `node scripts/check-web.mjs`, `check-i18n.mjs` (203 keys), `check-unsafe.mjs`, `check-unicode.mjs` (115 files), `check-versions.mjs` (`app=1.0.0`, `date-core=1.0.0`, `percent-core=2.3.0`): ALL PASS.
  - `cargo run -p portable-calculator-tool --locked -- --smoke-test`: PASS (`SMOKE_TEST_OK portable-calc-smoke-test app=1.0.0 date=365d pct=20.00%`).
  - `node scripts/browser-boot.mjs` & `node scripts/visual-qa.mjs`: PASS (7 PNGs, Countdown calendar `508..759px <= 800px`, 0 errors, 0 overflow).
- **GitHub Actions CI Evidence:**
  - Run `46293946269` (`https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/46293946269`) on `4d0c55a452fe3b0eb9311e9c2ceb19c71b542cd2`: **SUCCESS** (`Rust, WASM Determinism, Web UI, Smoke & Hygiene (Ubuntu)` job `141443563783` in 2m6s including real Xvfb `--smoke-test` + `Rust Tests, WASM Parity, Web UI, Smoke & Hygiene (Windows)` job `141443564034` in 4m7s including real Windows `--smoke-test`).

---

## E-05 — 2026-11-29 — M3 `v1.1.0` & M4-A Pure-Rust Calculator Engine (`calc-num` + `calc-core` + 60-Digit Oracle)

- **M3 (`v1.1.0`):** Merged to `main` via PR #2 (`29152b5`) and tagged `v1.1.0`.
- **M4-A Scope (on `dev`, app version held at `1.1.0` for M4-B UI):**
  - Added pure-Rust `crates/calc-num` (`1.0.0`, `#![forbid(unsafe_code)]`, serde-only, 0 panicking calls in `src/`, 0 `f32`/`f64`): 34-digit IEEE-754 decimal128-class `Dec` (`±9999`, half-even rounding, explicit `DivideByZero`/`Overflow`/`Underflow`/`Domain`/`Parse`), 63-digit base-`10^9` `WorkDec` internal working precision for transcendentals (`exp`, `ln`, `log10`, `log2`, `pow`, `pow_int`, `sqrt`, `cbrt`, `sin`/`cos`/`tan`/`asin`/`acos`/`atan` with exact `Deg`/`Grad` reduction + 108-digit `HALF_PI` radian reduction, `sinh`/`cosh`/`tanh`/`asinh`/`acosh`/`atanh`, `factorial`/Stirling-Gamma, `nPr`, `nCr`, `PI`, `E`).
  - Added pure-Rust `crates/calc-core` (`1.0.0`, `#![forbid(unsafe_code)]`, 0 panicking calls in `src/`): Standard state machine (Windows `%` semantics, immediate execution, repeat `=`, `1/x`, `x²`, `√x`, `±`, `CE`, `C`, `⌫`, 20-slot memory, live expression & trace steps) and Scientific recursive-descent evaluator + keypad reducer (full precedence, implicit multiplication, right-associative `^`, `Deg`/`Rad`/`Grad`, bounded depth 64 / token cap 1024 / byte cap 4096, `Ans`, 20-slot memory, structured `steps` and byte-span errors).
  - Wired 5 closed ops into `crates/pcalc-api` (`calc.standard.press`, `calc.standard.eval`, `calc.scientific.eval`, `calc.scientific.press`, `calc.memory` — 29 total ops, all `CAP_ENGINE` = 64 KiB, `#[serde(deny_unknown_fields)]`, `meta.versions` reports `calcNum` & `calcCore`).
  - Added independent 60+ digit Python `decimal` oracle (`scripts/check-calc-oracle.py`, 729 checks), expanded `scripts/check-wasm.mjs` with 42 `calc.*` goldens × 3 TZs + 50,000 seeded random `calc.*` requests (250,000 total random requests) + 5 new `cap`/`cap+1` pairs, updated `scripts/check-unsafe.mjs`, `scripts/check-versions.mjs`, and `.github/workflows/ci.yml`.

---

## E-06 — 2026-11-30 — v1.6.0 Scientific, Mini and Countdown candidate

Development started on `dev` at `85b36adafd19da0eb9a3af8128ebc90371adc2be`. The engine and independent oracle are in `01a888d69ad4139bb7961d7ea54527d1aabb8bb7`. The tested implementation, including the desktop driver, browser code, locales, packaging and CI, is `ecffb620cc2834e38443ce91f93e4f296f0577b6`. Its successor adds the documentation and the screenshots copied from these runs. The checks covered the integrated source on Windows with Rust 1.99.1, Node 24.14.0 and Python 3.14.3.

### Build identity

| Artifact | Verified output |
|---|---|
| Engine | 1,097,017 bytes, ABI 1, four exports, 64 MiB maximum memory. SHA-256 `cd0d542786facf481a85bbc1e01800922b627445f0908f03cf633be20f16c2cc`. |
| Offline web | 51 PWA assets, cache `pcalc-57a9f4251f9a`, single-file HTML 2,464,833 bytes. |
| Windows | Release executable 12,217,856 bytes. SHA-256 `9b4af1f04d81b1677b873805a0b58405d85ef82efe5302e4543238a270d1c814`. |

### Local verification

All 21 commands exited 0. Native and WASM comparisons below cover the full serialized response, including structured errors.

| Command | Observed result |
|---|---|
| `cargo fmt --all -- --check` | Clean. |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | Passed on Windows. |
| `cargo clippy -p date-core -p percent-core -p calc-num -p calc-core -p units-core -p graph-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings` | Passed for all eight packages. |
| `cargo test --workspace --locked` | 177 passed, zero failed. |
| `cargo run -p date-core --example gen_golden --locked -- --check` | 13,965 cases, 22,063,565 bytes matched the inherited fixture. |
| `node scripts/build-wasm.mjs --check-twice` | Two clean builds produced the engine hash above, within the 1.5 MB limit. |
| `node scripts/build-web.mjs` | Packaged the PWA and self-contained HTML and regenerated the static catalogs. |
| `node scripts/check-wasm.mjs` | 24,691 goldens in each of UTC, New York and Cairo. All 275,000 seeded requests, 28 byte-cap pairs, six malformed-input cases and eight last-bit cases matched. |
| `python scripts/check-calc-oracle.py` | 729 checks against an independent 60+ digit decimal oracle. |
| `node scripts/check-prog-units-oracle.mjs` | 423 integer operations and 524 unit checks. |
| `node scripts/check-graph-oracle.mjs` | 68 analytic and parity checks. Four-curve sampling medians were 3.87 ms in WASM and 2.45 ms over native IPC. |
| `node scripts/check-casio-oracle.mjs` | 550 analytic and rejection cases across exact forms, calculus, complex arithmetic, equations, matrices, vectors, statistics, distributions and projected graphs. All native and WASM responses matched byte for byte. |
| `node scripts/check-web.mjs` | 26 JS and six CSS files. All 291 contrast pairs passed. Terminal minimum 5.36:1, Daylight 5.09:1, Retro 5.02:1. DOM sinks, style writes, keyframes and external URL checks passed. |
| `node scripts/check-i18n.mjs` | All 12 locales matched on 489 shared keys and four plural groups. Checked 433 UI keys, static catalog sync, zero runtime fetch and zero Intl use. |
| `node scripts/check-unsafe.mjs` | Enforced pure-crate safety, panic restrictions, graph libm usage, four WASM ABI exports, empty permissions for Main and Mini, and desktop CSP. |
| `node scripts/check-unicode.mjs` | Passed forbidden-code-point and line-ending checks, including the Windows QA script. |
| `node scripts/check-versions.mjs` | App 1.6.0 across Tauri config and four crates. Percent engine 2.3.0, other calculation engines 1.0.0. |
| `node scripts/browser-boot.mjs` | Worker/WASM, single-file HTML, restrictive CSP, real Mini popup, six Scientific panels and no-WASM fallback passed. Zero raw keys on the CSP check, zero console/page errors and zero horizontal overflow at 360, 390, 440 and 1280 CSS px. |
| `node scripts/safety-eval.mjs` | Four mutation proofs, CSV defense, recovery, note guard and two-store Undo passed. With 2,200 rows and 4× CPU throttling, the frozen run measured 55.3 ms median and 59.0 ms maximum. The enforced limit is 100 ms. The median exceeded the 50 ms target. An earlier run measured 41.7 ms median and 62.4 ms maximum. |
| `node scripts/visual-qa.mjs` | 30 browser captures. Countdown's calendar occupied y=290–538 at 1280×800. Zero page/console errors and zero horizontal overflow. |
| `powershell -ExecutionPolicy Bypass -File scripts/desktop-visual-qa.ps1` | Built the release executable, verified its 1.6.0 smoke result and captured 11 native windows through PrintWindow. Main and Mini passed focus, shortcut, pin state, concurrent writes, import, clear and Undo checks against their shared native store. |

### Observations for review

The Windows run exposed a lost-history race, insufficient contrast in the pinned state, and a stale formula after selecting a graph preset. The final native run checks each behavior. F2 displays the curve x² − 4 and shades its integral from 0 to 2, reporting −5.33333333333. The Chromium smoke process emitted Windows diagnostic 1412 during window-class teardown. Its exit code, application smoke result and subsequent 11 WebView checks all passed.

An early double-build spanned a change to derivative handling. The accepted comparison used the frozen source for both builds. The numerical calculus, graph and probability routines use deterministic binary64. The algebra and Run-Mat engines use 34-significant-digit decimal arithmetic. S⇔D uses a symbolic result when the exact evaluator can establish it.

All [41 original PNGs](../qa/v1.6.0/) matched the local capture files by SHA-256. The four primary native views are [Countdown](../qa/v1.6.0/desktop-exe-date.png), [Run-Mat](../qa/v1.6.0/desktop-exe-scientific.png), [Graph](../qa/v1.6.0/desktop-exe-graphing.png) and [Mini](../qa/v1.6.0/desktop-exe-mini.png). The coordinator owns independent visual acceptance and promotion after reviewing CI on the pushed revision.

## E-07 · v1.6.0 Pass 2

30 November 2026. Pass 1 base `7203f80d4b20f7248fec44c9a4075a7ba8ffa215`. The frozen product tree is in `f5d1b80ad75505cab25b8ecf83d20c7dca6033f7`. The final QA scripts are in `560eb9874bde100ee61782da82a4472a8d97b2e4`. The checks ran on the local Windows working tree that produced these revisions. The native capture was repeated with the final harness and the same executable.

| Local gate | Result |
|---|---|
| `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` | Passed. |
| `cargo clippy -p calc-num -p calc-core -p date-core -p percent-core -p units-core -p graph-core -p pcalc-api -p pcalc-wasm --target wasm32-unknown-unknown --locked -- -D warnings` | Passed. |
| `cargo test --workspace --locked` | 180 passed, 0 failed. Includes independent native store reopening, Casio bounds, numeral preference migration and the Mini allocator boundary. |
| `cargo run -p date-core --example gen_golden --locked -- --check` | 13,965 cases and 22,063,565 bytes matched the fixture. |
| `node scripts/build-wasm.mjs --check-twice` | Two byte-identical builds. 1,110,693 bytes against the 1,500,000-byte ceiling. SHA-256 `d7e7507f218f509055d32293ce2b72522d31244206acd9c3e121298a9a48b2b8`. |
| `node scripts/build-web.mjs` | 54 served assets, cache `pcalc-69b44b318097`, 2,566,041-byte standalone HTML. The 12 static catalogs were regenerated. |
| `node scripts/check-wasm.mjs` | 24,691 goldens in each of three time zones, 275,000 seeded requests, 28 cap boundary pairs, 6 malformed input cases and 8 float round-trip checks passed. |
| `python scripts/check-calc-oracle.py`, `node scripts/check-prog-units-oracle.mjs` | 729 decimal, 423 Programmer and 524 unit checks passed. |
| `node scripts/check-graph-oracle.mjs`, `node scripts/check-casio-oracle.mjs` | 68 graph checks and 550 Casio cases passed. Four-curve graph medians were 3.65 ms on WASM and 2.43 ms through the native bridge. |
| `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs` | All 291 audited contrast pairs met 4.5:1. Theme minima were 5.36:1 Terminal, 5.09:1 Daylight and 5.02:1 Retro. 526 shared keys and four plural groups passed across 12 locales. The two About links passed the offline resource check. |
| `node scripts/check-unsafe.mjs`, `node scripts/check-unicode.mjs`, `node scripts/check-versions.mjs` | Passed. Desktop capabilities have empty permissions. About reads the active application and six actual engine versions. |
| `python scripts/generate-icons.py --check` | Decoded and compared the 1024px master, 17 native PNGs, seven ICO frames, seven ICNS chunks and the two built PWA icons. The native harness additionally compared the icon obtained from each captured window with the project artwork. |
| `node scripts/browser-boot.mjs` | Served PWA, strict desktop CSP, standalone file, no-WASM recovery, multi-Mini launch, cross-window replay and slot reuse passed. The final CDP helper also rejects pending requests when a closing target disconnects. |
| `node scripts/safety-eval.mjs` | Full suite passed, including concurrent imports of 200 rich rows, pinned-row retention, JSON/CSV output, filtered clear and linked-note Undo. The five samples are recorded below. |
| `node scripts/visual-qa.mjs` | 30 captures. The six tools opened at phone width in all 36 language/theme combinations. Countdown calendar bounds were y=290–538 at 1280 × 800. The suite reported zero page errors and zero horizontal overflow. |
| `powershell -ExecutionPolicy Bypass -File scripts/desktop-visual-qa.ps1` | Release build, native smoke, 13 captures, multi-Mini creation, shared history, pin, closure and slot reuse passed. A second run with `-SkipBuild` confirmed the final harness, closed the owned HWNDs and found zero surviving WebView2 processes in the isolated profiles. Executable SHA-256 `28167944721c85614734e20a88b36dba41ca9fb7c955b88864e6c102085851c1`. |

**History timing.** Under 4× CPU throttling, the benchmark seeded 2,200 rows and recorded five writes. Internal record-to-DOM times were 36.6, 37.7, 32.1, 8.3 and 40.0 ms. Median 36.6 ms, down from Pass 1's 55.3 ms. The outer click-to-observed-count times were 84.4, 66.0, 34.4, 64.6 and 109.0 ms, with a median of 66.0 ms. The benchmark asserts internal median <50 ms and maximum <100 ms. A preliminary build had a 20.6 ms internal median.

**Review boundaries.** The native allocator test fills all 50 slots with alternating live and in-flight reservations, verifies refusal, then reuses a closed slot. Separate tests drive actual native windows. The browser harness exercises independent launchers, nested Full App navigation, and two real Minis with 48 occupied Web Locks for the refusal case. Advanced Mini was exercised at 440 × 680 in the six soft-key panels for all 12 locales and three themes. The Windows hardware key was left configured as found.

**50 live browser Minis.** A separate served Chromium run opened 50 actual Basic Mini windows through the UI. All 50 reached engine-ready state under their expected names. The 51st click displayed the refusal and the count stayed at 50. Ctrl+W closed slot 25. The next click created a new target named `pcalc-mini-25`. Chromium used a four-renderer process limit for this run. All eight owned browser processes exited.

**QA corrections.** Running multiple consumers while the native oracle bridge was being relinked initially hit a Windows binary lock. The final oracle runs used the rebuilt bridge. An older CDP driver could hang when a popup closed before replying. The final driver handles that disconnect and independently checks that the target disappeared. Two interrupted runs left temporary test profiles outside the checkout. Their processes exited. The Windows capture harness now closes the Mini HWNDs before Main and waits for each to disappear. A contrast probe found a brief low-contrast frame during a tab color transition in Daylight. Tab selection now changes its colors immediately.

The [43 archived Pass 2 PNGs](../qa/v1.6.0/pass-2/) matched the capture output by SHA-256 and decoded successfully. Claude CLI owns the independent audit. Coordinator acceptance and release promotion are outstanding.

## E-08 · v1.6.0 independent audit

30 November 2026. Claude CLI Opus 5.5 audited `dev` at `fb5d643563ad6be7b3e25ae8462f3a437e858afd` against `origin/main` `85b36adafd19da0eb9a3af8128ebc90371adc2be`, covering 172 files and 6 commits. **Verdict: zero open security findings.** The controls reviewed are in [Security Hardening Dossier §6](SECURITY_HARDENING_DOSSIER.md#6-v160-independent-security--hygiene-audit-30-november-2026). The CI run `46481437517` on `fb5d643` passed on Ubuntu and Windows.

**Fix FI-16.** `web/src/prepaint.js` resolved URL and storage values with `TABLE[key] || null`. `?theme=constructor&lang=__proto__` therefore wrote the `Object` function source and `[object Object]` into `data-theme` and `lang` until `main.js` replaced them. The behavior dates from v1.5.0, was not a script sink and could not run code. Lookups are now own-property only. `scripts/check-web.mjs` executes the script in a Node `vm` sandbox with inherited names. It failed on the prior file and passes on the fix. [Failure record](FAILURE_INTELLIGENCE.md)

**Housekeeping.** The interrupted QA runs had left browser profiles in the Windows user temp directory. 68 project-generated directories (`pcalc-cdp-*`, `pcalc-boot-*`, `pcalc-dl-*` and `pcalc-exe-qa-*`, 934 MB) were removed after confirming that no process used them. Audit scratch files stayed outside the checkout.

Run 1 executed the 19 gates on the unmodified `fb5d643` tree and all passed. Run 2 below repeated them on the final tree with the fix, then added the full browser safety evaluation and the native capture suite.

| Local gate (run 2, final tree) | Result |
|---|---|
| `cargo fmt --all -- --check`, native and wasm32 `cargo clippy ... -D warnings` | Passed. |
| `cargo test --workspace --locked` | 180 passed, 0 failed. |
| `cargo run -p date-core --example gen_golden --locked -- --check` | 13,965 cases and 22,063,565 bytes matched. |
| `node scripts/build-wasm.mjs --check-twice` | Byte-identical. 1,110,693 bytes, SHA-256 `d7e7507f218f509055d32293ce2b72522d31244206acd9c3e121298a9a48b2b8`. |
| `node scripts/build-web.mjs`, `check-web.mjs`, `check-i18n.mjs` | 54 assets, cache `pcalc-ccb20092e446`, 2,566,192-byte standalone HTML. CSP hashes valid on both outputs, 291 contrast pairs, pre-paint allowlist check passed. 12 locales with 526 keys, 0 `fetch()`, 0 `Intl`. |
| `node scripts/check-wasm.mjs` | 24,691 goldens × 3 time zones, 275,000 seeded requests, 28 cap pairs, 6 malformed inputs and 8 float round-trips, all byte-identical. |
| `check-calc-oracle.py`, `check-prog-units-oracle.mjs`, `check-graph-oracle.mjs`, `check-casio-oracle.mjs` | 729 decimal, 423 Programmer, 524 unit, 68 graph and 550 Casio checks passed. |
| `node scripts/safety-eval.mjs --ci` and full `node scripts/safety-eval.mjs` | Passed. At 2,200 rows under 4× CPU throttling the record median was 34.5 ms and the maximum 43.3 ms. |
| `node scripts/browser-boot.mjs` | Passed, including zero-flash pre-paint, strict desktop CSP, multi-Mini and slot reuse. |
| `powershell -ExecutionPolicy Bypass -File scripts/desktop-visual-qa.ps1` | Release build, `SMOKE_TEST_OK ... app=1.6.0 ... i18n=clean`, 13 native captures in `target/visual-qa`. Executable SHA-256 `a71ec3a329d313a7ae1b44c35236e3f497b4ca22cc2e451da6d59ae72dfa143f`. |
| `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs` | Passed. App 1.6.0, six engine versions unchanged. |

The owner authorized promotion through PR #7 to `main`, the `v1.6.0` tag, the release and Pages.

**Promotion.** The audit commit `d6a9830` passed CI on Ubuntu and Windows in push run `46485694837` and PR run `46486737371`. [PR #7](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/pull/7) merged as `5c857324b691bb21f169432141cf32b27278bcee`, with tree `3d715ca` identical to `d6a9830`. `dev` was fast-forwarded. The annotated tag `v1.6.0` (`90a8c09`) points to the merge. `git ls-remote` showed `main`, `dev` and `v1.6.0^{}` at `5c85732`. CI on `main` (`46487927250`) and `dev` (`46487950932`), Pages (`46487927331`) and Release (`46488018498`, 4 of 4 jobs) all succeeded. The release has 8 assets. The single-file HTML, PWA zip and Windows setup were downloaded and matched `SHA256SUMS.txt`. The live site returned HTTP 200 for v1.6.0, including the FI-16 pre-paint change.

## E-09 · v2.0 Stage D release candidate

3 December 2026. Work began on `dev` at `5316835426cf37d042802bf15e8c04e119d79b6c`. Stage A supplied the editable hardware master, Stage B supplied the handheld and twelve LCD apps (`a0aee0e`), and Stage C delivered Settings, the manual and the mathematical suite (`5316835`). Stage D qualified product revision `079fe953653a45d1ff083693370f3ba3eaddd416`. The separate continuity commit records this evidence.

| Gate or experiment | Windows result |
|---|---|
| Rust formatting, native Clippy and WASM Clippy for all eight engine/API crates | Passed with warnings denied. |
| Locked workspace tests and date golden generator | 196 tests passed, 0 failed. 13,965 generated date cases matched the inherited oracle. |
| Deterministic WASM double build | 1,425,831 bytes, SHA-256 `54433de89821c901191247c42eacc79d41df868b9dfbc05ecf1f60173a33e5d5`. The memory ceiling is 67,108,864 bytes. |
| Full native/WASM parity | 24,789 goldens × 3 time zones, 275,000 seeded general requests, 3,328 seeded instrument requests, 38 cap pairs, 6 malformed requests and 8 float round-trips passed. |
| Independent numeric oracles | 729 decimal, 423 Programmer, 524 Units, 68 graph and 550 scientific checks passed. |
| Mathematical stress and accuracy | 264/264 independent mathematical cases passed on native and WASM, with byte-identical envelopes. The real UI passed 275/275 observations and covered all 264 engine cases. |
| Manual generation and reproducibility, web build, CSP/CSS/DOM, i18n, Unicode, unsafe and version checks | Passed for the served installable app and standalone HTML. Web cache `pcalc-c98e03c78d80`. The twelve catalogs share 1,008 keys. Tauri permissions remain empty. |
| Browser, Settings and offline manual | Browser boot invoked Scientific UI, hardware geometry, graph, natural editor and session suites. Settings covered 72 language/size/scale combinations. Manual covered 120 chapters, 960 table rows, offline restart and standalone HTML. |
| Populated workspaces | All 1,296 unit conversions and 72 populated date results passed in twelve languages. The UI preserved signs, equations, units, copied steps and saved History. The primary walkthrough and hardware grid each covered 288 configurations. There were 120 populated result and handoff checks, 2,865 comparisons of translated control descriptions and 24 multilingual saved Countdown card checks. |
| Storage and safety | The full `safety-eval.mjs` passed. The five 2,200-row History samples at 4× CPU throttling had a median of 31.5 ms and a maximum of 39.9 ms. The conditional store validates the expected state before a byte-identical save and protects externally replaced newer schemas. |
| Locked Windows release and native UI | 15/15 native scenes, smoke marker, normal closure and zero surviving QA WebView2 processes. Extended native workflows included the Calculator-key launch command, simultaneous Mini slots, reopened geometry and 12 manual languages. Executable SHA-256 `2171d772be46d2c84cf032cf5cae54a2b5392391bb7ee5a0e89036bc019b939f`. |

The source of record for the numerical results is `qa_v2_stage_d/math/MATH_ACCURACY_REPORT.json`. The Stage D QA folder also contains timestamped command logs, native captures, walkthrough ledgers and the side-by-side reference registration. Baseline and candidate measurements in `performance-1/PERFORMANCE.md` include all individual runs. In 90 navigation cycles LCD background paints fell from 60 to 30. The 50,000-call WASM sample held at 1,245,184 allocated bytes after its first call. Timings depend on machine load.

[Hosted product CI](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/47100162265) passed on Ubuntu and Windows at the tested product revision. The local release build also passed the smoke and UI gates. The earlier native checks used identical engine sources, dependencies and tests to the frozen commit. The web, native executable and real-UI gates used the final asset bundle.

On the preceding product revision, the first native capture attempt exceeded its existing 12-second WebView2 teardown deadline on the second scene under concurrent QA. Its two captures and failure log were retained. The scoped processes had exited at the subsequent check. The complete repeat used the same executable, limits and requested gate. Reviewing the full native grid revealed two English actions on the Arabic saved Countdown card. The final product translates both and asserts the localized labels in the native gate. The separate multi-instance workflow also observed zero orphan processes after natural close.

Product sources and manuals use PCT naming. A frozen v1 serialization field and the retired-mark audit fixture retain legacy spellings as data. Historical snapshots keep the original working text. Replaying a saved English Date row recalculates in the current language.

The hardware audit compared the supplied Smart Card and software guide with the editable Stage A and Stage D sources and live Windows pixels. The tested behaviors cover the twelve PCT apps and Base-N. A physical instrument was unavailable. Dedicated firmware apps outside this product include Python, 3D, Financial, Geometry and data logging. The final Gate D visual acceptance and release promotion belong to the coordinator and owner.

---

## E-10 — v2.1.0 Everyday Power

3 December 2026. Product commit `77ac5560ffa757f21e99fc029e460e8f623ac6dc` on `dev`, based on `608f419bfea8c567c5d35b3712b57abde0a6d2e9`. The math report captured a clean working tree at the product commit. The subsequent PBS record changes documentation only.

| Qualification | Result |
|---|---|
| Pure engines and resources | 218 workspace tests passed. Native and wasm32 Clippy, formatting and the 13,965-case date golden generator passed. |
| WASM release | Two builds produced the same 1,457,524 bytes, ABI 1, four exports and 67,108,864-byte maximum memory. SHA-256 `3fedad6b2f925893e713e485d917f6a239a1a83dd436ad076a419cd3dc3c0e87`. |
| Raw parity | 24,789 golden inputs across three time zones, 275,000 seeded date/percentage/calculation/programmer/units/graph inputs, 3,328 additional instrument requests, 43 cap/cap+1 pairs, six malformed-input checks and eight floating-point checks passed. |
| Independent math and UI | `math-stress-qa.mjs` passed 385/385 native and WASM cases with byte-identical envelopes. All 385 had real UI coverage. All 413 UI observations passed. Separate oracles passed 729 decimal checks, 423 programmer checks, 524 unit conversions, 68 graph checks and 550 scientific cases. |
| Database and finance | 118 IUPAC 2021 elements and 355 CODATA 2022 constants matched their source fields. All 946 LCD and desktop value readbacks passed. All nine financial modes ran on the 34-significant-digit decimal engine. Finance passed 40 native and WASM cases plus 41 browser observations, including repeated IRR and a named cash-flow list. |
| Offline web | Manual and web builds passed. 78 served assets and a single-file HTML build. 47 JS and 11 CSS files passed static checks, with 315 AA and 330 AAA contrast pairs across the three themes. The 12 locales shared 1,108 keys and four plural groups. The unsafe, Unicode and version gates passed. |
| Instrument, settings and manual | Browser boot exercised the scientific UI, geometry, graph, natural editor and session suites. Settings passed 72 locale/size/scale combinations. Manual QA passed 180 localized chapters, 1,440 example rows and 60 new chapter link checks. |
| Windows release | Executable SHA-256 `5c01e885c32a62b64d29192070d061194fe99b4484ba5d86d1f0f11f396087fc`. The desktop visual gate captured 15/15 native scenes, returned `SMOKE_TEST_OK` and found zero orphan processes. A second native run recorded 12 feature PNGs and zero orphan processes. |
| History safety | Older snapshots and CSV inputs are readable. New History writes use `instrumentState`. The full safety suite covered two-store Undo, future-schema protection, corrupt backups, CSV formula handling and four mutation checks. At 2,200 rows with 4× CPU throttle the final median was 4 ms and the maximum was 35 ms. |

The supplied software guide and two-page reference card informed the five ArtCraft instrument studies and four desktop studies. The enclosure measurement was 88 × 187.5 mm. The editable designs, vector glyphs and native captures are indexed by `design_v2_1/DESIGN_HANDOFF.md`, `qa_v2_1/feature-proof/feature-proof.json` and `qa_v2_1/candidate-final/LOCAL_VERIFICATION.json` in project scratch. Inspection included both database views, TVM, amortization, the seeded dice chart, numbered menus, factorization, SolveN, the recurrence cobweb and the shaded region before and after coefficient and sketch edits.

**Numerical coverage.** SolveN certifies real-root counts for supported polynomials through degree four. Other functions use a finite search interval and may have undetected roots. Three-cash-flow IRR returns the admissible rate nearest zero. Longer cash-flow lists use a sign-change search and can miss a repeated or closely spaced rate. These qualifications appear in the calculator or offline manual. Historical History schema data and the negative brand-test fixture retain the original spellings to read old saves and detect regressions.

---

## E-11 — v2.2.0 3D Graph

3 December 2026. The verified v2.1.0 base was `121b2b6e9a41a693b9319d5e4ec7cfdd71e0539d`. Geometry and WASM packaging landed in `11b0cf9`, the instrument, manual and QA in `4ff6a33`, and the slice corrections in `6ecb116ff0aeb634536e836fe6bef1696a40e49f`. The final math report recorded a clean working tree at the latter product commit.

| Qualification | Result |
|---|---|
| Rust engines | 225 workspace tests passed, including seven focused spatial tests. Formatting, Clippy on native and wasm32, and the 13,965-case date golden check passed. |
| Deterministic WASM | Two builds produced 1,492,463 bytes, SHA-256 `c7da2b1039cfb78be8575307fd9bf01e40a24b6e3628ef18ef5ebeb54b126ba5`. ABI 1, four function exports, zero imports, 67,108,864-byte memory ceiling and the 1,500,000-byte size cap. The packer checked that every byte of initial memory matched the unpacked module. |
| Native/WASM parity | 24,789 golden inputs in three time zones, 275,000 seeded requests, 4,352 instrument requests, 47 cap/cap+1 pairs, six malformed-input checks and eight floating-point checks passed. Another 2,000 independently generated cases compared exact Python fractions against the native and WASM relationship results and checked response bytes. |
| Independent math and UI | 432 of 432 native/WASM cases produced the expected answers and byte-identical envelopes. Every case was exercised in the real UI. All 488 observations passed, including 75 for the 47 spatial cases. Additional suites passed 729 decimal, 423 programmer, 524 unit, 68 graph and 550 scientific checks. |
| Offline product | The web build emitted 80 assets and a 4,599,527-byte single-file build. Browser boot checked both forms, offline operation, Mini, CSP and the 3D entry point. Static checks passed for 49 JS files and 11 stylesheets, including CSP, empty permissions, prohibited sinks and style writes. Contrast passed 315 AA and 330 AAA token pairs. |
| Localization and manual | All 12 locales passed parity for 1,172 shared keys and four plural groups. Settings passed 72 locale/size/scale combinations. Manual QA exercised 192 chapters, 1,620 example rows and 72 chapter links, search, printing, touch, RTL and offline reopening. Unsafe containment, Unicode and version gates passed. |
| Windows executable | The 14,926,336-byte release build has SHA-256 `075a8faf2b028603e45cfd48511c6ca593ae2f371f3fc487ea929fedceb2569a`. The standard gate passed 15 scenes. Five additional native captures show a paraboloid crossing a plane, a sphere section, a line–plane intersection, the standalone Mini and the synchronized Retro torus trace. Both runs returned `SMOKE_TEST_OK` and zero orphan processes. |
| Local timing and storage | Across 90 rotation frames at DPR 1.25 with three objects and both canvases active, the frame interval was 7.0 ms median and 7.1 ms at the 95th percentile. The full 2,200-row, 4×-throttled History safety suite, storage protections and four mutation checks passed. |

The editable FigCraft has six LCD and desktop frames for Graph, Cross section and Relationship, with an 88 × 187.5 mm enclosure. Both desktop transitions were checked in Present. The design and native evidence indexes are `design_v2_2/DESIGN_HANDOFF.md` and `qa_v2_2/INDEX.md` in project scratch. The latter points to the preserved executable, PNGs, full raw math report, deterministic build and parity evidence.

**Boundary cases and recovery.** An early stress suite passed while four targeted cases still failed. The final regression tests cover the tangent circle of a torus, a helix tangent point, a revolution tangent segment and the discontinuity in a rational profile. An inconclusive numerical search now displays the resolution and extent. Initial over-budget builds and captures were retained in scratch. The native harness was corrected to check the window structure of a standalone Mini. A Windows linker conflict between simultaneous golden and workspace-test invocations cleared when the checks ran sequentially.

**Numerical coverage.** Relationship classifications and rational intersection coordinates are exact for the stored binary64 inputs. Angles and shortest distances are floating-point results. Sections include the defining equation, with analytic conic or parameter data where available. The displayed outlines are finite polylines. An arbitrary entered surface can have a small disconnected component or tangency between grid samples. When the finite search locates no contour, the calculator reports the unresolved search with its settings.

---

## E-12 — v2.3.0 Statistics and Data Lab

3 December 2026. The verified v2.2.0 base was `98f8e7f9d8f66eae4cae43bb4b91e77e1b111b58`. The statistics engines and strict input reader landed in `1f1648c`, the instrument and desktop in `0af41ed`, the partial-window logistic correction in `b53996f`, and the manuals in `d8ad290`. Oracle and verification changes end at `beb031580d3d26c65f23c67a170074b47499dbd1`. The release build and final math report identify this revision. The double WASM build ran at `ae16d73`. The following two commits only adjusted test navigation and manual expectations.

| Qualification | Result |
|---|---|
| Rust | 243 workspace tests passed. Formatting, native and wasm32 Clippy, date golden regeneration, unsafe containment, Unicode and version checks passed. |
| WASM | 1,444,514 bytes. Two clean builds produced SHA-256 `a939abf161469d653449e37e1bcd44980bed013efc575c9e5afe220f7fb5d92d`. The four-export ABI retains its 64 MiB limit. A diagnostic comparison of the compact input reader with the previous reader agreed on all 21,641 responses. |
| Independent math | 528/528 independent native and WASM cases, 528 byte-identical envelopes and 607/607 real UI observations. The UI exercised every oracle case. The set includes 96 Statistics and Data Lab cases. References include NIST Norris and SiRstv, SciPy, high-precision mpmath, NumPy and Python CSV. Additional suites passed 729 Decimal, 423 programmer, 524 units, 68 graph and 550 scientific checks. |
| Web and languages | 83 assets and a 4,674,511-byte single-file build. The 12 locales share 1,231 keys and four plural groups. Manual QA checked 204 chapters, 1,704 table rows and 84 chapter links/examples. The 139-page printable manual has 217 bookmarks and 12 cover links. |
| Desktop | Windows release executable, 14,748,160 bytes, SHA-256 `d9fc90b3ccade892ea9ede1f254bf2eab225ee0b29edcfcad6189df8b7b92940`. Project scratch holds the verified binary, native captures, smoke outputs and cleanup receipts. |
| Cross-engine replay | 24,789 golden cases in each of three time zones, 275,000 seeded random requests, 4,352 additional instrument cases, 51 cap/cap+1 pairs, six malformed inputs and eight float round-trip cases passed. |
| Browser | Offline boot, settings (72 combinations), visual QA (30 screenshots and 216 phone combinations) and 288 workspace configurations passed. The separate multilingual checks passed 72 populated date results and 1,296 rendered unit conversions. |
| Native workflow | All 55 native PNGs decoded, including 20 workflow captures spanning both Minis and all 12 manual windows. All three capture suites returned `SMOKE_TEST_OK`. All four native suites reported zero orphan processes. |
| History and recovery | The full 4× CPU-throttled 2,200-row history, corrupt-store recovery, protected schema, CSV and four mutation checks passed. |

**Statistical conventions.** The 11 test families include one-way and two-way ANOVA as separate choices. The six intervals accept list or summary data where applicable. Coefficients, probabilities and quantiles are deterministic binary64 results. Sample correlation and coefficient of determination are reported where the model defines them. The sinusoidal search covers 1/64 through min(64, (distinct x values − 1)/2) observed-span cycles. Nonlinear fits use bounded numerical searches. The validated inference domain extends to 100,000 degrees of freedom. Two-way ANOVA uses sequential sums of squares in factor A, factor B, interaction order for replicated complete cells. For unreplicated cells it fits an additive model.

**Evidence and recovery.** Read `qa_v2_3/INDEX.md` and `design_v2_3/DESIGN_HANDOFF.md` in project scratch. The initial engine exceeded the 1,500,000-byte budget. The compact strict reader recovered the budget while preserving the checked request behavior. Additional one-sided logistic examples exposed a local minimum in the initial fit. Both windows are in the final oracle suite. Diagnostic data and preliminary captures are preserved alongside the final evidence.

---

## E-13 — v3.0.0 Geometry, GPT-6 Pro Audit P1/P2 Hardening & `AGY-100 PRO` QoL

10 December 2026. Built on verified v3.0.0 Geometry baseline `fd65ff73ac0036452a0716bef0c09c71d6786bd5` on `dev`. Phase 2 hardening and Phase 3 independent verification landed in four logical product commits (`4a83282` core Rust numerical/algebra/recurrence/sheet/units/percent, `a298587` graph/3D/stats/calculus/financial/pcalc-api, `2acf488` web UI/locale/persistence/accessibility/12-locale i18n/AGY-100 PRO QoL + 3 Phase 3 UI defect fixes, `c5953b3` test harness sync/durable audit+QoL regression suite/dual-OS CI), followed by cherry-picked `origin/main` `README.md` + 17 `docs/screenshots/*.png` (`30b9457`, resolving `README.md` cleanly for `dev` with zero third-party trademarks) and this PBS record. Every check below ran fresh on the integrated source at product tip `c5953b3ab7f022dffc743b03a9f4046530478a71` on Windows (`rustc 1.99.1`, Node `v24.14.0`, Python `3.14` + `mpmath 1.3.0` / `numpy 2.5.5` / `scipy 1.18.1`, Chromium & WebView2).

### Findings & QoL Closed

- **Core / Numerical / Algebra / Recurrence / Sheet / Units / Percent:** `NUM-01`, `NUM-02`, `NUM-03`, `NUM-04`, `NUM-05`, `NUM-06`, `NUM-07`, `NUM-09`, `NUM-11`, `NUM-12`, `NUM-13`, `NUM-14`, `NUM-15`, `NUM-16`, `NUM-19`, `NUM-21`, `NUM-22`, `NUM-25`, `NUM-26`, `NUM-29`, `MG-01`, `MG-02`, `MG-03`, `MG-04`, `MG-05`, `MG-06`, `MG-07`, `MG-08`, `MG-10`, `C04`, `C05`, `ROOT-01`, `ROOT-02`, `ROOT-03`, `ROOT-04`.
- **Web UI / Locale / Persistence / Accessibility / Worker:** `UX-01`, `UX-02`, `UX-03`, `UX-04`, `UX-05`, `UX-06`, `UX-07`, `UX-09`, `UX-10`, `UX-11`, `UX-12`, `UX-13`, `UX-16`, `UX-18`, `UX-20`.
- **Three `AGY-100 PRO` QoL fixes:** (1) Mobile touch (`390×844`, `hasTouch: true`) OS soft-keyboard suppression on handheld keypad/LCD taps while keeping intentional search/text inputs & desktop typing working; (2) true edge-to-edge full-LCD power-off on `SHIFT + AC` (`OFF`) via pure CSS semantic tokens; (3) authentic `OFF -> ON` landing on `HOME` by default preserving state + opt-in Settings toggle (`#settingsSciResumeCheckbox`, default `false`) across all 12 locales.
- **Phase 3 Independent Verifier Catches (fixed by UI owner & re-verified):** (a) `graph-sketch.js` horizontal-line sketch regression from `MG-02` finite-slope guard (`bundle-sketch-ui`); (b) `.history-item` `content-visibility: auto` layout-skip race causing intermittent empty `.working-steps-list` `innerText` on `units-locale-qa.mjs:84` (fixed via `.history-item.is-expanded { content-visibility: visible; }`); (c) `graph3d.js` `<details class="g3-window">` closing asynchronously on `extent` edits and staying open across tab/reset transitions (`3d-control-window`).

### Verification Matrix

| Qualification | Observed Result |
|---|---|
| Rust fmt, Clippy & tests | `cargo fmt --all -- --check` PASS; native + `wasm32-unknown-unknown` `cargo clippy --locked -- -D warnings` PASS (0 warnings); `cargo test --workspace --locked` **287/287 PASS** (incl. 12/12 `audit_p1_p2`, 10/10 `geometry`, 17 `calc-core`, 8 `calc-num`, 6 `units-core`, 25 `percent-core`, 16 `graph-core`); `gen_golden --check` **13,965 cases** up to date. |
| Deterministic WASM | `node scripts/build-wasm.mjs --check-twice`: **1,732,986 B** (≤ 2,500,000 B budget), `maxMemory=67,108,864 B`, `abi=1`, 4 exports, 0 imports, 0 path leaks, 100% byte-identical SHA-256 `c5df38efa2e3018951e0cd516cd49c87c26fd746486b19310ba42557355b392a`. |
| Native vs WASM parity | `node scripts/check-wasm.mjs`: **24,789** goldens × 3 TZs (`digest=a14ab9bf1217a268...`) + **5,120** seeded instrument (with degree-7 cap test) + **275,000** seeded random + **53** cap/cap+1 pairs + 6 malformed + 8 `float_roundtrip` — 100% byte-identical. |
| Standalone math oracles | `check-calc-oracle.py` (**729/729**), `check-prog-units-oracle.mjs` (**423** Programmer + **524** Units), `check-graph-oracle.mjs` (**68/68**, WASM median `2.54 ms <= 16 ms`, native median `1.45 ms <= 50 ms`), `check-scientific-oracle.mjs` (**550/550**) — ALL PASS. |
| Web, manual, i18n & hygiene | `build-manual --check` (12 languages × 18 chapters, `676,727 B`); `build-web` (`86` assets, cache `pcalc-cc049f04150c`, single-file HTML `5,313,333 B`); `check-web` (`55` JS + `11` CSS clean, 0 sinks/`.style`/`@keyframes`, 315 AA + 330 AAA + instrument contrast, SHA-256 CSP); `check-i18n` (12 locales, `1,371` shared keys + 4 CLDR plural groups, 0 `fetch`/`Intl`); `check-unicode` (324 files); `check-unsafe`; `check-versions` (`app=3.0.0`); zero-trademark audit clean. |
| Safety & Browser QA | `safety-eval.mjs --ci` PASS (incl. `UX-05` 128 MiB bundle + `UX-07` pinned retention); `browser-boot.mjs` PASS; `settings-qa.mjs` PASS (5 migrations, 72 combos); `date-results-qa.mjs` PASS (72 results); `units-locale-qa.mjs` PASS (1,296 conversions + Arabic history replay); `manual-qa.mjs` PASS (216 chapters, 1,764 rows). |
| Math stress + GPT-6 Audit/QoL | `node scripts/math-stress-qa.mjs` (`F:\AGY Working Scratch\qa_v3_phase3\math-stress-final\MATH_ACCURACY_REPORT.md`): **547/547** engine (547/547 parity), **645/645** UI (incl. 75/75 3D UI, 37/37 Geometry UI, 96/96 stats, `ux01-real-vs-complex-mode`), **49/49** GPT-6 Pro audit engine cases (100% native=WASM parity), **4/4** desktop & mobile (`390×844`, `hasTouch: true`) audit/QoL suites — **100% PASS**. |
| Native Windows release `.exe` | `target/release/portable-calculator-tool.exe`: `15,598,080 B`, SHA-256 `549586482184db1b6cf2a048d3d590e8b73bc7afd1888a3c278e9c97f254370d`. `desktop-visual-qa.ps1` **15/15** standard + **5/5** Geometry + `desktop-workflows-qa.mjs` **20/20** (Calculator-key dual Mini + 3 Settings themes + 12 native Manual windows), `SMOKE_TEST_OK`, `ORPHAN_PROCESS_COUNT=0`, `FINAL_APP_PROCS=0`. Eight key PNGs visually inspected via `read_file` with crisp contrast and zero regressions. |

**Scoped precision & remaining scope (Audit Section 16.3, WP4–WP11).** Scalar arithmetic, units, finance, and canonical-string percentage operations run in 34-digit decimal (`±9999` exponent domain) with explicit exact-vs-rounded factor labeling; graphing, 3D meshes, numerical calculus, statistics, distributions, and legacy JSON-number percentage calls run in deterministic `libm`-only binary64 with declared diagnostics (`arithmeticTier`, `method`, `derivativeStatus`, discontinuity masks). Remaining WP4–WP11 work (extended numerical diagnostics, additional OS 2.20 catalog/CAS commands, expanded Dyna/data workflows, post-baseline Geometry polish, nonvisual graph narration, Android host packaging, and v3.0.0 screenshot refresh/manual closure/owner promotion sign-off) remains tracked for subsequent milestones.

---

## E-14 — Wave 1 integration and local qualification

10 December 2026. Local `dev` integration from `ec871cf7a37bde81745b691904a2eadbd65fd80d`. The four merged lanes are the input. This entry covers local numerical, web and Windows qualification. The independent Security/D4 and governance decisions belong to Antigravity.

The browser gate now follows legacy Mini URLs through the normal workspace on desktop, phone and single-file HTML. Its migration exercise checks cancellation, opt-in confirmation, the active-session backup, original slot bytes and the companion list file. Native smoke and workflow tests use the real Mini windows, the enabled History replay control and the manual language selector.

Parity covers the accepted 999-row recurrence and first rejected count of 1,000. A unique keyed constant from the reference database exposes the same edition, exactness and measurement uncertainty as the worksheet. The Scientific forms preserve named Solver targets and bindings and send complex matrix scalars using the engine's complex field. A continued integer simulation retains its draw columns across sum overflow. The 3D slice controls use axis-specific ranges and mesh dimensions. The manual embeds the current theme tokens.

The sprint runner executes the independent references and the established UI and audit suites in one invocation against the same bridge and WASM. Its UI observers read the rendered numbers, navigate the current format menus and check the worksheet export header and data. Native cap checks measure rounded keys and the circular directional controls.

The browser fixture server closes outstanding test connections when its tab finishes. This avoids waiting for Chromium to discard a speculative connection. During integration the first double-build spanned the keyed-constant API edit. The qualification receipt uses two builds of the same source.

Side-by-side inspection against the E-13 captures covered Scientific, Scientific Mini, Graphing, Geometry locus, Units, Settings Terminal, Arabic RTL and Daylight. The flat caps and directional keys fit the Mini through the EXE row. The graph curves, locus markers and value tables remained readable. Settings Terminal matched the archived PNG byte for byte. The Arabic capture preserves its mirrored layout and reflects the new countdown time.

Qualified Git subtrees are `crates` `9aefdcf5f19a5562f2ea89be7ff99ae9c30b6b3c`, `web` `2e8e89b7296d169a597e4f7b4c75230ed51e1d5a`, `scripts` `4b4ef1177b1d9fac9dedc92a7cfc6edcfec7a995`, `src-tauri` `5468e43fd65fb9b1453e8d840654b2ec74bf737d`. The external math reports record the Git and artifact identities of the run.

| Qualified artifact | Identity |
|---|---|
| Offline WASM | 2,012,206 bytes, SHA-256 `fd9a3daa399b32237ec7304530c51bbaf18d774c2a5fbecc36e38b85de348f67`. Two builds matched byte for byte. Download limit 2,500,000 bytes. Runtime memory ceiling 67,108,864 bytes. |
| Windows release executable | 16,654,336 bytes, SHA-256 `73f752c308ce34f8919cd5d77b51cb71f7c68ad47abadec2175302c33e12ab0a`. The Geometry and workflow receipts carry this digest. |
| Native reference bridge | 5,094,400 bytes, SHA-256 `767c9c18058eebfd003b0ce95283cc44601f54c58de6bfde48a86e65b9a94a49`. |
| Generated offline manual | 781,401 bytes, SHA-256 `122d50b670f421d5070733bd12cfcdd363d95da645584239a782a494aa88015b`. 12 languages × 18 chapters. |
| Single-file web application | 5,946,533 bytes, SHA-256 `cff99efe56778cab7d3ee961a8b11ea79faedaaf952ed0d38223792ceb942509`. |
| Independent reference manifest | SHA-256 `5515dda2d8e85eb1c0f47a39032085e25a8dd4393020cd2d48f3700f764e5c8a`. |

| Gate commands | Local result |
|---|---|
| `node scripts/build-wasm.mjs --check-twice`<br>`node scripts/check-wasm.mjs` | Two identical builds. 24,792 fixtures in each of three time zones. 275,000 seeded random requests and 5,120 additional instrument cases. All 53 size-boundary pairs, six malformed inputs and eight float round trips passed. |
| `node scripts/build-manual.mjs --check`<br>`node scripts/build-web.mjs` | 12 languages × 18 chapters. 94 served assets and the standalone file. The served and embedded WASM bytes match the engine artifact. |
| `node scripts/check-web.mjs`<br>`node scripts/check-i18n.mjs` | 57 JavaScript and 12 CSS files. Zero DOM sinks, inline style writes or keyframes. 315 AA and 330 AAA token pairs. Twelve catalogs, 1,462 keys and four plural groups. |
| `node scripts/check-unicode.mjs`<br>`node scripts/check-unsafe.mjs`<br>`node scripts/check-versions.mjs` | Tracked source hygiene, engine restrictions, desktop capability checks and independent application/engine versions passed. |
| `cargo fmt --all -- --check`<br>`cargo clippy --workspace --all-targets --locked -- -D warnings`<br>`cargo clippy --target wasm32-unknown-unknown -p calc-num -p calc-core -p date-core -p percent-core -p units-core -p graph-core -p pcalc-api -p pcalc-wasm --locked -- -D warnings` | Formatting and both Clippy invocations passed with warnings denied. |
| `cargo test --workspace --locked`<br>`cargo run --release --locked -p date-core --example gen_golden -- --check` | 362 Rust tests passed, zero ignored. The date generator checked 13,965 cases and the 22,063,565-byte fixture with zero diff. |
| `python scripts/check-calc-oracle.py`<br>`node scripts/check-prog-units-oracle.mjs`<br>`node scripts/check-graph-oracle.mjs`<br>`node scripts/check-scientific-oracle.mjs` | 729 decimal, 423 programmer, 524 units, 68 graph and 550 scientific checks. The graph benchmark passed both median budgets. |
| `node scripts/safety-eval.mjs --ci` | Storage, import, CSV, limits and all four mutation checks passed in CI mode. |
| `node scripts/browser-boot.mjs`<br>`node scripts/settings-qa.mjs`<br>`node scripts/date-results-qa.mjs`<br>`node scripts/units-locale-qa.mjs`<br>`node scripts/manual-qa.mjs <manual-dir>` | Served PWA and single-file browser boot, native-only control separation and opt-in Mini migration passed with zero page/console errors. 72 Settings combinations, 72 localized Date results and 1,296 Units conversions. The reader passed 216 chapters, 1,788 table rows, 96 links/examples and nine reading layouts. |
| `node scripts/math-stress-qa.mjs --v3-sprint` | 96/96 independent sprint references, 547/547 established engine and parity cases, 645/645 UI observations covering all 547 cases, 49/49 audit engine and 4/4 audit UI/QoL. |
| `cargo build --release --locked -p portable-calculator-tool`<br>`scripts/desktop-visual-qa.ps1 -SkipBuild -OutputDirectory <standard-dir>`<br>`scripts/desktop-visual-qa.ps1 -SkipBuild -Geometry -OutputDirectory <geometry-dir>`<br>`node scripts/desktop-workflows-qa.mjs <workflows-dir>` | Release build passed. Native captures comprised 15 standard, five Geometry and 20 workflow scenes. Both visual runs returned SMOKE_TEST_OK. All three native suites reported zero orphan processes. |

**Audit §16.3.** Exact symbolic identities apply only to supported forms. Decimal operations use the project’s 34-digit profile. Binary64 graphing, statistics and numerical methods are qualified on the recorded inputs, branches and tolerances. A measurement uncertainty is distinct from a numerical error estimate. Unsupported bounds remain unknown. The run supplies local evidence for the exercised methods and surfaces. Standards certification, physical-device qualification, independent security review, owner acceptance and release are outside this result.

## E-15 — v3.0.0 release-candidate closure

11–12 December 2026. Local Claude Code (Claude Opus 5.5 xHigh) closure of the `v3.0.0` candidate on `dev`, from `c5cb56d217a1b2089836f41472d293d62b10b6d6`. The owner authorized GOV-01, the `SA3-07` audit, the Mini window fix, the AI development credits and the merge of Claude Duet's PR #8. Owner acceptance, the `dev → main` promotion and the `v3.0.0` tag remain the owner's decisions; none of them was made.

**Commits.** `bda7c22` import hardening and the `SA3-07` suite; `2db980d` Apache-2.0 with ownership and AI development credits; `21a7bab` Mini opening and the standby window; `82f7f52` Units QA timing fix; `0327836` merge of PR #8 (`c814152`, `e1257a7`: 34-digit `e^x`, Student *t* and *F* at large degrees of freedom, CI green on both jobs before the merge); `f936738` HOME launcher layout; then one commit with the README, screenshots and these records, with no code change.

**SA3-07.** The new `scripts/security-v3-qa.mjs` found four defects, all fixed in `bda7c22`: rollback registered after each project stage instead of before it, an import that could overwrite a Scientific session saved by a newer version, a `__proto__` Geometry figure dropped from backup and restore, and one corrupt figure aborting the export loop. CSV negative-number cells are kept as numbers. Details, mutation proofs and limits are in the [Security Hardening Dossier §7](SECURITY_HARDENING_DOSSIER.md#7-v300-sa3-07-security-crash-resilience--adversarial-boundary-audit-11-december-2026).

**GOV-01.** Official Apache-2.0 `LICENSE` (`Copyright 2026 Ahmed Emara`), `NOTICE`, `SECURITY.md` and `CONTRIBUTING.md`. All ten manifests now read `license = "Apache-2.0"` and `authors = ["Ahmed Emara"]`; Claude Duet's review caught the earlier multi-name authors lists. No crate or app version changed.

**Mini windows.** The owner's recording (`mini-flash-repro.mkv`, decoded through Windows Media Foundation) showed a white window for about 0.5 s, then the Date view, then the calculator. Minis now start hidden on their theme surface, keep the body hidden until the Basic or Scientific Pro view is mounted, and are shown after a painted frame with a 1.5 s safety timer. A hidden standby Mini is promoted with the cold-start route and replaced 1.2 s later; the last visible window's close destroys it. Disabling WebView2's `CalculateNativeWinOcclusion` removed stale frames from before the window was shown. On the final executable, 12 openings across the three themes again showed no white or Date-view frame. See [Dossier §8](SECURITY_HARDENING_DOSSIER.md#8-v300-mini-window-opening-and-standby-lifecycle-11-december-2026) for the evidence and trade-off.

**HOME layout.** While refreshing the screenshots, the 17-app HOME showed overlapping tiles. The grid still declared the four rows of the 16-app layout, so the Geometry row squeezed the others and the next row's icons covered the app names in the main window, in Minis and on phones. `f936738` makes every row at least as tall as its tiles, scrolls instead of overlapping and shrinks the icons slightly. English, Arabic, Turkish, Chinese and Korean fit all five rows without scrolling. In German, Spanish, French, Italian, Portuguese, Russian and Japanese some names need two lines, so HOME scrolls and the arrow keys keep the selected app in view. A new check in `scientific-ui-qa.mjs` and in the native Mini workflow flagged 16 of 17 tiles with the old style sheet and none after the fix. A scratch probe across 12 languages and four window sizes found no overflow or overlap.

**Credits.** About shows the license line and "AI development credits: Gemini 4 Neon xHigh · GPT-6.2 Astra Ultra · Claude Opus 5.5 xHigh", with the label translated in all 12 languages and the names left as written. The manual's Shortcuts, privacy and limits chapter gained an "About and credits" section in every language. README and the release-notes draft carry the same credits.

**Flake.** In the first full run of this closure, `units-locale-qa` failed once with `Cannot read properties of undefined (reading 'ref')`; three isolated reruns passed. The cause was an async `waitForFunction` predicate whose Promise is truthy at once. `82f7f52` polls from Node instead. The final run below passed it on the first attempt.

**Walkthrough.** Computer Use was not connected to this Claude Code session, and the Windows desktop could not be screen-captured ("The handle is invalid"), so no live mouse-and-screen session took place. Instead, a scratch script drove the final release executable through WebView2's loopback debugging port with real input events, following the owner's checklist. HOME listed 17 apps with flat caps. `SHIFT + AC` blanked the whole LCD and `ON` returned to HOME, or to the last app with the resume option on. A Geometry drag with a locked right angle kept 90° (`@1^2+@2^2-@3^2 = 0`). 3D rotation redrew the LCD and the solver showed `V = 16.8`. Units showed its conversion chain, and Daylight, Retro and both contrast settings applied. About showed the license line, the AI credits and only its two links. A Basic Mini computed `9 × 7 = 63`, and a resized Scientific Mini reopened at 292 × 656. The manual showed its credits section. No page errors occurred, the app exited with code 0 and no processes were left behind. The 16 screenshots were checked by eye. This does not replace the owner's own hands-on pass.

| Candidate artifact | Identity |
|---|---|
| Offline WASM | 2,020,650 bytes, SHA-256 `beffc510fd4dedc9521edaab7494f76438ab1206b1f5704efda8ce1ac250bcb6`. Two builds matched byte for byte, unchanged since `0327836`. Download limit 2,500,000 bytes. Runtime memory ceiling 67,108,864 bytes. |
| Windows release executable | 16,721,920 bytes, SHA-256 `8e5bfc82b77f3dcf5c9facc9d599b2428e19484bbddb6561cac3b982eaea4a92`. The workflow and showcase receipts carry this digest. |
| Native reference bridge | SHA-256 `62bd0170fbe201650747ba575a061dd7f448c0bb2ff9ec4ad4720a9801d1c554`. |
| Generated offline manual | 786,770 bytes, SHA-256 `2139fee85f035bdf2e5f4004b9df71353df597d4f294f8d392fcf2c42aad3acc`. 12 languages × 18 chapters. |
| Single-file web application | 5,970,741 bytes, SHA-256 `22788a7bb86904256659bf54b1e98d5fec65a0ecc26863eb6c9c6070ae76b2b2`. |

The matrix below ran on `f936738`, from PowerShell on Windows (Rust 1.99.1, Node v24.14.0, Chromium and WebView2). The same matrix had also passed on `0327836` before the HOME fix.

| Gate commands | Local result |
|---|---|
| `node scripts/build-wasm.mjs --check-twice`<br>`node scripts/check-wasm.mjs` | Two identical builds. 24,792 fixtures in each of three time zones. 275,000 seeded random requests and 5,120 instrument cases. All 53 size-boundary pairs, six malformed inputs and eight float round trips passed. |
| `node scripts/build-manual.mjs --check`<br>`node scripts/build-web.mjs` | 12 languages × 18 chapters. 94 served assets and the standalone file. |
| `node scripts/check-web.mjs`<br>`node scripts/check-i18n.mjs` | 57 JavaScript and 12 CSS files. Zero DOM sinks, inline style writes or keyframes. 315 AA and 330 AAA token pairs. Twelve catalogs, 1,464 keys and four plural groups. |
| `node scripts/check-unicode.mjs`<br>`node scripts/check-unsafe.mjs`<br>`node scripts/check-versions.mjs` | Passed. App `3.0.0`; engine versions unchanged. |
| `cargo fmt --all -- --check`<br>`cargo clippy --workspace --all-targets --locked -- -D warnings`<br>`cargo clippy --target wasm32-unknown-unknown -p calc-num -p calc-core -p date-core -p percent-core -p units-core -p graph-core -p pcalc-api -p pcalc-wasm --locked -- -D warnings` | Formatting and both Clippy invocations passed with warnings denied. |
| `cargo test --workspace --locked`<br>`cargo run --release --locked -p date-core --example gen_golden -- --check` | 370 Rust tests passed in 49 suites, zero failed or ignored. The date generator reported zero diff. |
| `python scripts/check-calc-oracle.py`<br>`node scripts/check-prog-units-oracle.mjs`<br>`node scripts/check-graph-oracle.mjs`<br>`node scripts/check-scientific-oracle.mjs` | 729 decimal, 423 programmer, 524 units, 68 graph and 550 scientific checks. |
| `node scripts/safety-eval.mjs --ci`<br>`node scripts/safety-eval.mjs` | Both modes passed, including the four mutation proofs and the record-latency budget. |
| `node scripts/security-v3-qa.mjs` | Static 641, Node 117, WebAssembly 2,885 (1,428 structured envelopes over 68 operations, zero traps), browser 51 in nine scenarios. |
| `node scripts/browser-boot.mjs`<br>`node scripts/settings-qa.mjs`<br>`node scripts/date-results-qa.mjs`<br>`node scripts/units-locale-qa.mjs`<br>`node scripts/manual-qa.mjs <manual-dir>` | All passed with zero page or console errors, including the new HOME tile check. 72 Settings combinations, 72 localized Date results and 1,296 Units conversions. The reader passed 216 chapters, 1,788 table rows, 96 links and nine reading layouts. |
| `node scripts/math-stress-qa.mjs --v3-sprint` | 96/96 sprint references, 547/547 engine and parity cases, 645/645 UI observations, 49/49 audit engine, 4/4 audit UI, 47/47 3D engine and 75/75 3D UI observations. |
| `cargo build --release --locked -p portable-calculator-tool`<br>`scripts/desktop-visual-qa.ps1 -SkipBuild -OutputDirectory <standard-dir>`<br>`scripts/desktop-visual-qa.ps1 -SkipBuild -Geometry -OutputDirectory <geometry-dir>`<br>`node scripts/desktop-workflows-qa.mjs <workflows-dir>` | Release build passed. 15 standard, five Geometry and 20 workflow scenes, including the new Mini HOME check. Both visual runs returned `SMOKE_TEST_OK`. All three suites reported zero orphan processes. |

On the same executable, the `-Graph3D` (5 scenes) and `-Statistics` (15 scenes) captures, four README scenes, the walkthrough and the 12 Mini openings all ended with zero orphan processes. The README screenshots come from these runs, except images 03, 10, 11 and 14, which are `v2.3.0` captures of views that did not change.

**Not covered.** Physical phone and tablet checks, assistive-technology sessions, Linux desktop runs, installer packaging, an independent security review and the owner's visual acceptance are outside this entry.

## E-16 · Scientific fidelity baseline

13 December 2026 · Lead engineering · Windows · `dev` base `95de090079e6faf5f8ec09a4f7208af711d37e11`.

The M1 survey covered 31 questions on the local draft with 18 pre-existing changes. Six matched in the inspected paths, 16 matched partly, five were missing, two were wrong and two could not be verified. The full observations and reference materials remain outside the repository. The 50 controls have 28 shifted functions and 29 ALPHA entries. The isolated routing probe found 23 aligned controls, 16 partial and 11 with a mismatch. A routed action alone does not establish its result.

| Reproduction in Calculate | Observed before changes | Target |
| --- | --- | --- |
| 2 + 3 EXE × 4 EXE | 14 from the original expression | 20 from Ans by default. Keep formula editing available as a preference and after deliberate cursor movement. |
| sin 3 0 ) EXE in degrees | Extra closing parenthesis and a syntax error | One closing parenthesis and 0.5 |
| SHIFT power 2 Right 1 6 EXE | 0.25 | Enter base first and get 4 without changing existing formulas. |
| SHIFT radical 5 Right 3 2 EXE | Incomplete index | Fifth root of 32 gives 2. |
| 1 2 3 SHIFT 0 Left OK | Evaluated 123 | Offer Copy and Cut without adding a history entry. |

The first repair removes the unconditional full battery from the LCD and keeps the angle unit visible. The visual test now checks a German desktop Mini link in a 390 × 600 browser. It must open the main Scientific view with an explanation and no desktop controls. The old assertion waited for an unavailable native window and stopped after 22 captures.

**Evidence.** On the local draft, `node scripts/browser-boot.mjs`, `settings-qa.mjs`, `date-results-qa.mjs`, `units-locale-qa.mjs` and `manual-qa.mjs` passed. Coverage included 72 settings layouts, 72 date results, 1,296 conversions and 216 manual chapters. The existing Windows executable passed five Geometry and 20 workflow captures. Three standard native attempts timed out at the 10-second readiness check, twice during Mini scenarios and once before Daylight. The isolated attempt completed both Mini scenarios. Keep native startup open.

**Candidate checks.** An isolated export of the base with only the five changed product and QA files used the existing 2,020,650-byte engine from E-15, verified by SHA-256. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/build-manual.mjs --check`, `node scripts/browser-boot.mjs` and `node scripts/visual-qa.mjs` passed, with 30 distinct visual captures. The 18 prior changes were excluded. No engine rebuild or new native qualification is claimed here. The key profile, input and graph work, physical devices, accessibility review and owner acceptance remain open.

## E-17 · Artwork and key profile

13 December 2026 · Windows · Lead engineering · M2 on `29c85b3`. The [artwork](../../assets/README.md) uses the same P and equals sign on desktop and mobile. The icon and wordmark are editable SVGs. The rendered desktop and installation exports have different masks.

The keypad keeps its original positions and shared Page rocker. The 48 circular faces have a gentle shoulder, a broad reading area and reduced contact shadow on press. The simulated travel is 3.6% of the cap diameter up to 2 CSS pixels. The units are a design choice. The test checks the stationary input surface and printed legends in both motion modes. The former flat-only draft has been superseded.

**Scope.** The recheck of the earlier Windows binary completed 15 standard scenes using the original timeout in a fresh isolated run. This does not explain the three earlier timeouts. The first new profile on the branded Windows build passed 15 standard and 20 workflow scenes. A subsequent lettering pass enlarged FORMAT, narrowed ALPHA and centered OFF above AC.

**Lettering pass.** The isolated web build used the same engine as E-16 and excluded the unrelated local edits. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/build-manual.mjs --check`, `python -B scripts/generate-icons.py --check`, `node scripts/browser-boot.mjs` and `cargo build --release --locked --offline -p portable-calculator-tool` passed. The pack check compared 17 native PNGs, seven ICO frames, seven ICNS chunks, five installation files and nine built copies.

`node --test scripts/instrument-geometry-qa.test.mjs` passed three groups covering shape, registration and travel. `node scripts/instrument-light-qa.mjs` checked 576 rendered cap surfaces across three themes, two contrasts and two viewport sizes. The minimum computed ink contrast against the sampled reading area was 6.96 to 1 in normal and 13.71 to 1 in high contrast. Maximum contrast within a face was 1.33 to 1. The independent checks rejected a bright dome and illegible ink. These tests cannot establish real-world legibility or tactile preference.

Hosted QA for `2ea870b` reported a failure on Ubuntu. Keep the gate open for independent review. Physical phones, pinned launch icons, macOS behavior, the other M1 corrections and final acceptance remain outstanding.

## E-18 · Scientific worksheet recall

13 December 2026 · M4 · Development on `d9a6c45`. After saving 2 + 3, submitting 7 + 8 and recalling the earlier row in one event turn could display and save 2 + 3 = 15. The regression failed on the prior built web app. This is a controlled ordering test. Its frequency during normal use is unknown.

EXE now captures which worksheet row to change at submission. A subsequent recall controls the display. Pending calculations still resolve Ans in sequence, and row positions survive the 30-row window shifting. Editing the recalled formula to 2 + 4 keeps the later 7 + 8 row with prior answer 6 and latest answer 15.

The isolated export with these two changed code files passed `node scripts/build-web.mjs`, `node scripts/check-web.mjs` and `node scripts/browser-boot.mjs` using the existing E-16 engine. The focused browser test also passed 17 consecutive cycles across the row limit. Native and physical-device qualification remains open. The preceding hosted run on `d9a6c45` passed Windows and repeated the Ubuntu failure under independent review.

## E-19 · Scientific entry and correction

13 December 2026 · M4 · The tested product and test tree is `d25bcaeebe86ce2aa28cf34e14656690acb1717e` on parent `0e5ba47`, before this record and the continuation note. The parent passed both hosted jobs in [run 49154591739](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49154591739). The two earlier Ubuntu failures still need independent review.

After 2 + 3 = 5, multiplying by 4 starts from 5 and returns 20. The editing preference keeps 2 + 3 × 4 and returns 14. Cursor movement allows deliberate correction. Rapid dependent keys wait for the preceding answer. A failed calculation leaves the draft and prior answer intact. Undo, reload and corrected worksheet chains have separate checks. The selected value and a different latest Ans are shown together. Keypad log and root templates ask for the base or index first while retaining existing stored argument order. Settings, Help and the offline reader use matching examples.

The clean export used the unchanged E-16 engine. `node scripts/build-manual.mjs --check`, `node scripts/build-web.mjs`, `node scripts/check-web.mjs` and `node scripts/check-i18n.mjs` passed. The reader was 820,266 bytes with SHA-256 `4f652986436ba2bdac4b177ad7fc56cdf3725671a3371c9a19a7b3ca08fffa0f`. Its embedded CSS, script and policy match the parent. `node scripts/browser-boot.mjs` passed including 14 continuation cases, `node scripts/settings-qa.mjs` covered both choices in a second open window and 72 layout combinations, and `node scripts/manual-qa.mjs` covered 216 chapters, 96 worked links, offline use and print. The working checkout also passed `node scripts/check-unicode.mjs`, `node scripts/check-unsafe.mjs` and `node scripts/check-versions.mjs`.

`cargo build --release --offline --locked -p portable-calculator-tool -j 6` produced Windows SHA-256 `927e0198191822d156367efec5d255802c34c3d86066eeced8479a7e86eb67be`. A separate local test in an isolated native QA profile verified 20 and 14 in the desktop and an open Scientific Mini, including changing back to the default from the desktop, with zero remaining profile processes. Eight additional served and single-file keyboard and keypad combinations passed in Chromium. Physical devices, a full qualification of the final tree and owner acceptance remain open.

## E-20 · Phone navigation and Percentage Change

13 December 2026 · M3 · The initial layout is `54cef56` and the follow-up for Workspaces and enlarged Date labels is `eac5fdc`. All 503 tracked files of `87a000b` (tree `dcde851b5313c50b7e39432f8f8a6767f0983c4b`) matched the isolated export before the PBS notes. The existing E-16 WASM was reused.

The new small-screen selectors follow the active focus profile. Shortcuts can still reach a tool outside the list without changing the saved profile. Returning from the bottom of Scientific reveals the picker. The Percentage Change fields, comparison and actions now precede presets on small screens. Arabic numbers keep the sign before the digits.

Two numeric display failures and one input race were reproduced in the web app. A +10% preset on 0.000001 used to return zero. Two inputs a unit apart above the safe integer boundary looked identical. A late response could repaint a cleared calculation. Presets now use `percent.what` with canonical operands. The difference uses the decimal Standard reducer in an independent state. A nonzero change rounded to zero is shown as less than 0.01%. Replies are scoped to the current calculation. No engine, storage schema or shared memory change was needed.

The clean export passed `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/browser-boot.mjs`, `node scripts/settings-qa.mjs`, `node scripts/manual-qa.mjs`, `node scripts/date-results-qa.mjs` (72 results) and `node scripts/units-locale-qa.mjs` (1,296 conversions). Additional Chromium checks found no horizontal page overflow across 432 Percentage Change cases and kept Copy in the first viewport in 36 default-size phone cases. Vertical scrolling can be necessary with enlarged text. A separate 150% text test covered all six tools, three Date widths and five Scientific openings in 12 languages. These are simulated layouts. Real mobile browsers, keyboards, assistive technology, PWA installation and owner acceptance are outstanding.

`node scripts/check-wasm.mjs` passed 24,792 cases in each of three time zones, 275,000 random requests, 5,120 seeded instrument checks and the boundary tests. `cargo build --release --offline --locked -p portable-calculator-tool -j 5` produced Windows SHA-256 `74898277c034df08b6fb38c2aee7f4c08efac57615d49af0f0e14c15fab5c471`. An isolated desktop test for the percentage comparisons, preset, Clear, Swap and both Scientific preferences in the main and Mini windows passed, with zero profile processes remaining. Single-file HTML SHA-256 is `be4eefd52387221f62492ed206fa338a5cf488880a10b53d88f90deff41032fe`.

## E-21 · Scientific text selection

13 December 2026 · M4 · `45f02a6`. All 503 tracked files matched the test export. Type 123, press SHIFT, 0, Left and OK. The menu offers Copy and Cut for the selected 3. Back returns to the same selection and preserves the prior buffer. Copy and Cut use the instrument buffer for SHIFT and the decimal key. The selection command must not submit 123 or change calculation history. The selection prompt now describes confirmation in all 12 languages.

An independent browser probe passed one of four cases on `87a000b` and all four on `45f02a6`. The older repeat SHIFT 0 shortcut remains available. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/build-manual.mjs --check`, `node scripts/browser-boot.mjs` (15 continuation and selection cases) and `node scripts/check-unicode.mjs` passed. The HTML SHA-256 was `a8bdc5cd9586a2ac9bba346b127575d05fcbe853424e42251e036a13e6e61c0c`. This is separate from the Windows build and numerical checks in E-20. The preceding Scientific [hosted run](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49156910555) passed Windows and Ubuntu at `fd2ae7e`. The earlier independent review remains open.

## E-22 · Mini OFF clearance

13 December 2026 · M2 · `4a5ae57` (tree `0bbd22fe20abe5da3d2faf7aff3645d9380962a9`). The Mini OFF badge met the bottom edge of the right parenthesis at rest. The first spacing trial cleared the resting cap but failed during a press. The final CSS reduces the line box and centers the ink, retaining the original type size, cap motion and touch area.

All 503 tracked files matched the isolated sources. `node --test scripts/instrument-geometry-qa.test.mjs` passed 5 tests, including controls for contact, a smaller font and excess travel. Six isolated Mini scenes passed. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-unicode.mjs` and `node scripts/instrument-light-qa.mjs` passed, including 576 painted caps. The subsequent Windows build in E-23 passed Mini registration at 316 × 708 CSS pixels, including reduced motion.

## E-23 · Scientific assignment and replay

13 December 2026 · M4 · `17c7eec` (tree `b51ba65fe0e5f093c2b0f39a57727e541cba695e`). In Calculate enter 120 EXE, then 1 SHIFT x ALPHA ÷ EXE. The new row stores 1 in T. The separate T ← Ans command still uses the latest answer. Both Unicode and keyboard arrows work with a single uppercase letter. Unit conversions and list destinations retain their own grammar.

Edits replay the original inputs and stage writes until every later calculation succeeds. Manual changes, including repeat writes of an identical value, take precedence at their original positions. Optional v1 session data records a bounded letter set per retained row and an unfinished correction's index and source. A missing write record cannot authorize propagating a new store through an old row. Existing ordinary calculations and new rows remain available. A matching saved correction reopens with its row number visible. Review compatibility before promotion.

All 504 tracked paths matched the isolated export. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/build-manual.mjs --check` and `node scripts/check-unicode.mjs` passed. `node scripts/browser-boot.mjs` passed including 12 assignment and 15 continuation cases. A local Chromium probe calculated through T offline in all 36 locale and theme combinations at 390 × 844 CSS pixels. `cargo build --release -p portable-calculator-tool --locked` succeeded. A separate Windows QA profile verified entry, variable use, recalculation, both answer settings and selection in the main window and Mini. The QA processes exited. The single HTML SHA-256 is `2888909f89a6e9b2568cade470ee36272f83ea0f455ce21968df0a896867120a`. The previous [hosted run](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49159295759) passed both platforms at `1ced76f`. Independent review and hardware acceptance remain outstanding.

## E-24 · Trace, Root and table coordinates

14 December 2026 · M4 · `4c19395`, `ce6c419`, `023578d`. Trace accepts a coordinate, OK marks the selected point and Back cancels a draft. Up and Down change curves. The limit of 32 temporary marks is an app choice. Root previews the proposed curve, solves on confirmation and remembers a keyboard selection. Leaving a table while a new range is being evaluated must not restore the previous result.

The engine uses the same coordinates, domains and slopes in projections, Trace and tables. `cargo test -p graph-core -p pcalc-api --locked` passed 163 tests. `node scripts/build-wasm.mjs --check-twice` produced the same 2,022,876 bytes twice. `node scripts/check-wasm.mjs` passed, including 24,792 golden cases in each of three time zones. The engine SHA-256 is `d59faaa758cfa60b662dc23417ce7d2a1d61726e6192c584138ca13475368473`. An integrable singular endpoint can still reach the evaluation budget. Review these cases separately.

At `023578d`, `node scripts/browser-boot.mjs` passed with 22 Trace and solver cases. The Windows release-profile build passed isolated desktop and Mini checks. [Hosted Windows passed and Ubuntu failed](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49170643326). Independent review remains open.

## E-25 · Graph variable entry

14 December 2026 · M4 · `a703be0`. The function key inserts x, y, θ or t according to the draft. Lowercase t keeps the parameter separate from the T coefficient. A collapsed panel cannot receive an invisible entry. Both plots hide the previous coordinate while choosing a curve.

`node scripts/browser-boot.mjs` passed including the Graph, Projected and Dynamic workflows. Targeted browser checks went from 7/25 to 25/25. Simulated touch passed at 390 × 844 CSS pixels across 12 languages and three finishes. Hardware and assistive technology checks remain open.

## E-26 · Numerical probability trials

14 December 2026 · M4 · `0b50490`. The binary experiment displays 0 or 1. With multiple draws, the result and accessible chart name show the possible totals, including 0 through 3 for three draws. Σ x is the cumulative sum of single draws. Saved fields, request identifiers and sampling are unchanged.

All 509 source files matched tree `3200cc364e847986e3af5974d31ae0029878e93c`. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/build-manual.mjs --check` and `node scripts/check-unicode.mjs` passed. Fourteen browser cases covered 12 served languages and English and Arabic offline. With weights 0 and 1, eight results all equaled 1. Continuing produced 16. With three draws the eight totals all equaled 3. The standalone file preserved the draw count across a language change.

## E-27 · Worksheet navigation

14 December 2026 · M4 · `3f34879` (tree `aff1b1bfe1745d28a54ff47f84e7c45c28327651`). In Calculate enter 2→A, then A×3. Recall the first row and change it to 5→A. Choosing Calculate again, clearing a coefficient in Equation or reloading History must preserve the pending edit. EXE updates both answers to 5 and 15 and keeps two rows. A separate History recalculation still starts a new row.

All three navigation cases failed on `0b50490`. The isolated assignment suite then passed all 16 cases. All 509 files matched the tested tree. `node scripts/build-web.mjs`, `node scripts/check-web.mjs` and `node scripts/check-unicode.mjs` passed. The single HTML SHA-256 is `cccd4b5c7628ea658eddaa46b8037d966de8b8b6463c5b7190fe0d3182c0b374`. Hardware acceptance and independent review remain open.

## E-28 · Scientific startup

14 December 2026 · M4 · 6e1d1a1 (tree `b89af2b8845ad547af1ffda477cd18655e1f020d`). Opening Date leaves Scientific untouched. Viewing Scientific draws the sample without starting a saved worksheet. Calculating FResult[2,2] and immediately switching away preserves the value 0.375. A save requested during the first redraw of a restored graph preserves the existing table.

The isolated export matched all 510 files. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/browser-boot.mjs` and `node scripts/security-v3-qa.mjs` passed locally. Independent review remains open.

## E-29 · Angles and Arabic expression order

14 December 2026 · M4 · c1cb9cc (tree `857599813922cc443dbbfb368f1dfb43b2ccbdfe`). Enter 1, SHIFT, +, 1, 5, SHIFT, + and EXE. One degree and 15 minutes gives 5/4. Changing the first row from 1°15°→A to 1°30°→A changes A×4 from 5 to 6. The input, typeset preview and recalled expressions keep mathematical order while Arabic labels read right to left.

All 511 files matched the test tree. `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/build-manual.mjs --check` and `node scripts/manual-qa.mjs` passed. Chromium checked 216 localized chapters, 1,836 table rows, 96 worked links and nine reading layouts. `node scripts/browser-boot.mjs` passed, including 15 continuation cases, 16 assignment cases, 22 graph cases, startup and Arabic glyph and caret positions. `node scripts/security-v3-qa.mjs` passed with 650 static, 117 Node, 2,885 WASM and 51 browser checks. Cached web and single-file tests gave 5/4 and 1/4 offline.

`cargo build --release -p portable-calculator-tool --locked` and `node scripts/desktop-workflows-qa.mjs` passed on Windows. Additional main and Mini angle checks gave both fractions. One shutdown observation found two WebView processes after the observation interval. An isolated repeat on the same executable found zero. Retain the first observation for reliability review. Independent review, translation and physical-device acceptance are pending.

## E-30 · Units on phones and across languages

14 December 2026 · M3 · b34b224 (tree `f56628e879cc44dfa9482faec4b886ead48344f5`). A phone category selector replaces the grid at narrow widths. One Tab moves from category to source unit. Enter 1.234 km in English, switch to German and choose centimetres. The input should read 1,234 and the result should read 123.400 cm. The exact value remains 123400. An unfinished decimal retains its separator. An invalid draft remains editable.

The 511-file export passed `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/units-locale-qa.mjs` (1,296 conversions in 12 languages and Arabic history replay), `node scripts/browser-boot.mjs` and `node scripts/security-v3-qa.mjs`. In 12 simulated phone layouts the answer to 1 km in metres was visible without scrolling in three cases before and all 12 afterward. These covered 360 and 390 CSS pixels, two text scales and English, German and Arabic. `cargo build --release -p portable-calculator-tool --locked` passed. A separate 22-scene Windows check verified conversion across languages and both Minis. Native phone pickers, software keyboards, enlarged text and hardware review remain open.

## E-31 · Queued Mini launches

14 December 2026 · 818f138 (tree `2813e9ddd8776ea60672f08003f6e242c54159ad`). Forwarded launches used to overlap WebView creation and could leave the next Mini waiting. Windows now queues requests, creates windows off the event loop and gives a reused storage slot a fresh window identity.

The isolated Windows workflow passed three runs of 20 scenes each. Across those runs 45 rapid requests completed and no child processes remained. `cargo test -p portable-calculator-tool --locked` passed nine tests. This measures reliability. See E-33 for the separate launch observations.

## E-32 · Scientific opens on HOME

14 December 2026 · acc68b1 (tree `7363b950a91b3ef3e40498fcc476ce8f97dd8581`). A new Scientific session starts on the directory with Calculate selected. The first twelve positions follow the handheld layout. Five additional apps remain accessible by scrolling inside the LCD. A saved active session still restores its work. The user can choose to load an example.

`node scripts/browser-boot.mjs` covered all twelve phone locales at 150% text, session recovery and the single file. A separate 84-layout study checked HOME. Keep new, resumed and explicitly requested views separate when checking startup.

## E-33 · First visible Windows frame

14 December 2026 · 34c5597 (tree `207e887ba0aa7c20752b927cf7bc98f602bb2780`). Main and Mini windows wait for a mounted layout and a content paint, with bounded fallbacks. Restored windows account for resize borders and the work area. Each reveal belongs to one launch.

On one Windows display at 125%, eleven usable launches showed content without a sampled blank frame. Four warm Basic launches settled in 209–272 ms and four Scientific launches in 324–411 ms. With a new profile the corresponding single observations were 1,222 and 1,558 ms. A short flash between samples is possible. `node scripts/desktop-workflows-qa.mjs <out> --stress` passed 20 scenes with 15 rapid requests. No process remained.

## E-34 · Windows tray and full exit

14 December 2026 · 32af025 (tree `de55c21be8c2f8fb487edca8fb6f7431c85f8dc1`). Portable and installed Windows sessions explain the last window close. Keeping the app in the tray is the default choice. Users can cancel or quit completely, and change the saved choice under Advanced. An explicit quit coordinates note review and saving across windows. This adds no login task.

`node scripts/desktop-tray-qa.mjs <out>` checked 38 localized dialogs and eight exits in an isolated Windows profile. `cargo test -p portable-calculator-tool --locked` passed 15 tests. Test tray icon interaction, shortcuts and packaged persistence on the real shell before acceptance.

## E-35 · Localized Mini captions

14 December 2026 · 25d7a1b (tree `56ffb4e05418f27cbb778d117a3b71913a47a2b4`). At large text sizes the two Mini tabs compete with window controls and the drag strip. They now use the rendered label width and can fall back to named symbols. Arrow navigation keeps focus on the matching tab.

A browser study covered 540 combinations of twelve languages, three themes, three text scales and five layouts. `node scripts/desktop-tray-qa.mjs <out>` covered 26 actual Windows headers, 38 dialogs and eight exits. Check screen reader names and touch target comfort on hardware.

## E-36 · Memory operations in order

14 December 2026 · 420b288 (tree `046bc2634b7262d21dea884cf2159d994596a0a6`). With 16 stored and 8 on screen, three fast presses of M+ should leave 40. Memory and key operations share one queue in the current window. Ordinary typing no longer broadcasts the bank. Long history controls and grouped Programmer values have room to wrap.

`node scripts/browser-boot.mjs` exercised rapid additions, recall, focus in Arabic and a full QWORD. Keep concurrent edits from two independent windows in the review plan.

## E-37 · Date entry and calendars

14 December 2026 · 5ed6e2a (tree `5f30299c8d583438f6709e7229cec16337d97fde`). Date fields now adapt to the card width. On a 360-pixel French phone layout at 150% text the countdown target gained space from 73 to 272 CSS pixels. The clock can update without repeating a live announcement every second.

`node scripts/date-results-qa.mjs` checked 72 results and copies, twelve calendars, keyboard focus, leap days, countdown and right-to-left text. Private browser sweeps covered 864 Date layouts and 1,008 drawer and value cases. Mobile native pickers still need device checks.

## E-38 · Independent instrument finishes

14 December 2026 · 108d598 (tree `bf83a7161473c90d35a1cab0035949d0a7206dcf`). Settings offers Follow app, Obsidian, Daylight and Retro for the AGY-100 PRO. The choice stays in sync across windows and applies at first paint. Existing preferences retain their prior appearance.

`node scripts/settings-qa.mjs` exercised nine fixed theme pairs, three automatic pairs and 120 layouts. `node scripts/instrument-light-qa.mjs` covered 576 caps. A separate Windows check held 42 on screen while changing finishes and exposed a stale Mini language, addressed in E-40.

## E-39 · Percentage values across languages

14 December 2026 · 3b6adc9 (tree `4f44e5e36d0c42f3e9124f0725d316f63e6e4352`). Enter 1.234 and 2 in English Percentage Change, then switch to German. The first field should show 1,234 and the result should remain an increase of 62,07%. Previously a separator could change the answer to a 99,84% decrease. New history entries record the original decimal values.

`node scripts/settings-qa.mjs` covered eight forms in twelve languages, two Arabic digit settings, sixteen history replays, invalid drafts, swap and handoff. The exact value 0.02468 arrived in Standard. A Windows run verified 104 populated forms and eight unchanged records.

## E-40 · Language changes in open windows

14 December 2026 · b1e0b17 (tree `539b67795abc3c7117cbae03d48bc9cd1f1e3d11`). Main and Mini windows now read the latest committed language and digit settings when notified. An explicit launch override remains local until the user changes it. A sleeping calculator stays asleep, and language changes preserve the editor and selection.

`node scripts/settings-qa.mjs` tested changes in both directions, reload and launch overrides. A three-window Windows sequence kept 42 in the main window, 7 in Basic and HOME in Scientific through twelve language and finish changes. A further overlapping close case led to E-41.

## E-41 · One close question at a time

14 December 2026 · 3ceed33 (tree `a07f0c9f93226c1cfa8ff2b5913b8d7d301c9edf`). Opening and closing another Mini while the last-window decision was pending could ask twice. The decision owner is now tracked separately from windows saving their data. A language change refreshes the existing question.

`cargo test -p portable-calculator-tool --locked` passed 16 tests. `node scripts/desktop-tray-qa.mjs <out>` covered 38 dialogs, 26 headers and eight exits. `node scripts/desktop-workflows-qa.mjs <out> --stress` passed 20 scenes including 15 rapid requests, with zero leftover children. The three-window overlap case also passed.

## E-42 · Readable Percentage results

14 December 2026 · 2c31d98 (tree `f1c548175abf43d6636ad93dc89d00f8b7095a29`). Phone layouts show the inputs before the result and put shortcuts after the main actions. Amounts have their own line when a label is needed. Arabic signs and figures stay together. Japanese, Simplified Chinese and Korean result text uses the control font stack.

`node scripts/settings-qa.mjs` measures the gap between the last Arabic digit and its percent sign, checks all eight phone forms at 150% text in twelve languages and preserves a selection when widening the window. A separate sweep completed 576 cases at six viewport and scale combinations. Windows checked 104 populated forms. Phone sizes here are browser simulations. Actual IME composition, fonts, screen reader speech and touch need device trials.

## Development review · 14 December 2026

E-43 through E-89 cover the work after the first Windows and language review. Each revision links to its changes and the checks recorded at commit time. A linked Actions result covers the tree at that revision. Rows without a run were tested locally or as part of a later push. Subsequent green runs leave the earlier independent storage and shutdown reviews open.

## E-43 · Settings viewport

[6319990](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/6319990cdf580b5ff01f7b685c23d67e5f38029a) · Tree `f794b9a40c71cffdf1efe33890a75b010d5d1093` · [Run 49211992188](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49211992188) passed

Settings scrolls as one document. Shortcuts return to a section without covering the controls. Failed saves are visible beside the affected controls.

## E-44 · Composing text

[fc5f9f4](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/fc5f9f47739f9cf596be253f36f775a65c82f83f) · Tree `6bf9b479fddec7497b3d177dbb899c052e1b16a3` · [Run 49214523614](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49214523614) passed

Draft text stays separate until an input method confirms it. E-88 covers an action in the same turn as the confirmation.

## E-45 · Worksheet review

[92fdcae](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/92fdcaec6f4c4f4fda6e21eb45ab5609883cafba) · Tree `5408a45006033a0c7f1259ba5e3aaa9124a264c5` · [Run 49219749328](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49219749328) passed

Review an example, choose a row and edit it without losing the working calculation.

## E-46 · Scientific errors

[47b519c](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/47b519cb9e2c81766c420540a1fba72a288afb52) · Tree `bd34fb574b1accfadaaeb6e09f0e66f9e29b27bf` · [Run 49221439313](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49221439313) passed

Errors use the active language and leave the last valid answer available.

## E-47 · Scientific navigation

[18b0279](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/18b02793a881dd544443f0ce61b0e6c54b4e582c) · Tree `53b4a8258f8792ec12256b5d3dd0177d9e0d8f9b` · [Run 49224772905](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49224772905) passed

Retain the route back from Graph and keep the keypad stable while the view changes.

## E-48 · Number grammar

[0cfdfbd](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/0cfdfbdf0840e9cde4ddf3fdf681ac5d7fdf9acb) · Tree `db897ff17cd6d6941bb6baa16a91abb41b362044` · [Run 49227226275](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49227226275) passed

Reject ambiguous numbers consistently in Scientific and Graph.

## E-49 · Full-width formulas

[e817921](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/e8179214c2a7f75190ba3898f19e727ab4d3579f) · Tree `0c6671c7f978eb752af62179300d1391dfd758ed` · [Run 49228894227](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49228894227) passed

Accept supported full-width digits, punctuation and functions from East Asian keyboards.

## E-50 · Graph correction

[fc3d7b5](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/fc3d7b569746e231b29d89ede3a40d5e4f26c916) · Tree `5ab95f1fb54e8a4f6b172f0cf49d07c9cb30fe3e` · [Run 49231187793](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49231187793) passed

Return an error to the intended formula and select the affected part.

## E-51 · Swipes and keys

[3e24e1d](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/3e24e1d9daa986aaab72cd39bf7e6570795c6505) · Tree `cfb117e84d30857516234c2b175d80fd03981f6d` · [Run 49233990767](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49233990767) passed

After a sideways swipe the next intentional key still registers.

## E-52 · Large keys

[e284b63](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/e284b63116cdecb676f309087dc3c45ff36d0ed1) · Tree `de95acd20592ae5ab44177c62e20e629a5163b99` · [Run 49237948643](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49237948643) passed

Keep the display and enlarged controls reachable together.

## E-53 · Spoken key names

[88c4cb1](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/88c4cb19b1142a6ba0ffa2a273e6e49730080d7c) · Tree `a6d2af826a4e282fcdf0dfa76668ca9bbc0db703` · [Run 49239948875](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49239948875) passed

Name the current action of each key as the shift state changes. Physical assistive-technology review remains open.

## E-54 · Catalog

[d485486](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/d4854860271f4495d371a9a6b2ac6e237932ba01) · Tree `1968ea33c8f09ff2964ab6f8529eff2cd0d63649` · [Run 49244381965](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49244381965) passed

Recall recent entries and pin choices within the ten available places.

## E-55 · Distribution handoff

[ee362bb](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/ee362bb00a22207e36842fb30a8a4284b7a8f6ce) · Tree `b127c7699e1ccf8186b5c1f5364a183d9bd5703e` · [Run 49253051047](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49253051047) passed

Carry Distribution results into Calculate while preserving the original inputs.

## E-56 · Edited decimals

[1d982f2](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/1d982f22167b736412ac8c89f73bbf182c7e06b1) · Tree `93da5c8b18fdf2c6afe594c93c1c336dce0d5b19` · [Run 49255198504](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49255198504) failed

Keep values in Scientific forms stable across language changes.

## E-57 · Statistics lists

[c457fbd](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/c457fbd51eef4a90e439216d0ff67cf00a969654) · Tree `50d453f66b798e17c01d9e4a75cb41c35839f82e` · [Run 49257219954](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49257219954) failed

Preserve lists and decimal estimates across languages.

## E-58 · Late worksheet results

[4db551d](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/4db551d163e42ae9fc53dd6f679247104196c6ee) · Tree `f615b7193ce159594076cca7ce528cd42051220e` · [Run 49263656129](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49263656129) passed

A delayed saved result no longer replaces the active editor. The test holds a worker response while the coefficient selection changes.

E-56 and E-57 failed the Settings step on Windows and Ubuntu. Both jobs passed on E-58.

## E-59 · Statistics explanations

[8188683](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8188683a6886d4bf4d1a0635f5b337396cd48841) · Tree `f56dd8a0174438a204c5788943fa44ff6e1f722e` · [Run 49266392253](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49266392253) passed

Explain calculated statistics in the selected language.

## E-60 · 3D Graph inputs

[3fc7a5c](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/3fc7a5c955e66cc8b51ce9d82da95a2818c28774) · Tree `f482e2af078694e49d7e5c045c5329beb5510eda` · [Run 49268696748](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49268696748) passed

Keep coordinates, cross-sections and trace units aligned when display language or angle units change.

## E-61 · Probability values

[4edba4d](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/4edba4d2f35368ffc4825c5409f4edc6a37a3050) · Tree `aeb19281d4e2c8cdb72e4defc35b9c80a5386c96` · [Run 49273389341](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49273389341) passed

Keep numeric trials, controls and results legible in all twelve languages.

## E-62 · Programmer input order

[13273fc](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/13273fc85ee0eef91778ac1af3e5ce090faff23c) · Tree `741dfdcda631909c4cc1ea3f757bcb99f9754c7d` · [Run 49276910493](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49276910493) passed

Copy and transfer the value associated with the requested action even if a worker replies later.

## E-63 · Probability continuation

[53e7a30](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/53e7a30f2abcbf3a4e619d2289786ee2e09dd78a) · Tree `a0b722d498a8fe76eacae4922fc358d0c541b1a6` · [Run 49280743835](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49280743835) passed

Reopen the full experiment and continue it. The tests cover all 10,001 binary splits. The simulation uses numeric outcomes.

## E-64 · Early material study

[fd09141](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/fd09141c5eca6fee49f4306fa23dab8f113411d9) · Tree `49da7e05f23fceb9d43eec6ef9c317c3233f7d3b` · [Run 49284748620](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49284748620) passed

Apply an initial ink-blue and brass study to controls and the reader. E-77 records the later finish.

## E-65 · Graph window

[85cc68d](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/85cc68d2dc694960b6e3c71b072d0c72f2f1e604) · Tree `980a066efbec421b5b71e52763df25fc39b3d974`

Review the graph bounds before drawing. The local math stress run reported 547 engine and parity cases, 645 UI observations, 49 engine audits, four UI audits and 75 spatial checks. After one disconnect, three unchanged desktop reruns completed.

## E-66 · Graph bounds

[07ec75b](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/07ec75b075d0d665559fdf5f24d44e93b50db5cc) · Tree `4c14fd069df2049939b520278eb82d67cc053f6c` · [Run 49297921764](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49297921764) passed

Preserve numeric values when revisiting a range and switching languages.

## E-67 · Graph readability

[0483684](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/0483684cda8138e3e774477016de82af712c889d) · Tree `b29b6b4c56c8a5ec94e588888167202b0baff466` · [Run 49300812411](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49300812411) passed

Separate scales and formulas from the plotted lines.

## E-68 · Offline updates

[bf90174](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/bf90174b962015a57c00d6b30ac69398699e6bd5) · Tree `84d53ce34312da7e2ee0cf61cea696bd5a5aa608`

Verify the offline update before replacing an existing working cache.

## E-69 · First launcher mark

[b0088ec](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/b0088ec961ec3e8a37bc108d4f8ae0c5b9918925) · Tree `6d48985be39ccac4cbdabdce2bfc3032dfeb8825` · [Run 49305622357](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49305622357) passed

Use the original teal mark inside the app. The finish-specific artwork follows at E-76.

## E-70 · Reading surfaces

[65be0ed](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/65be0ed932cedb5b73facc156427551c85027804) · Tree `6ca6a06ec1e7ed7be09a6dd0c418efedaf8b1778`

Apply a warmer material study to the app and manual. The later approved palette is recorded at E-77.

## E-71 · Preview changes

[7a07a59](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/7a07a594d521d084c04cd814619402a0fae1a567) · Tree `12e9d28a4cacf78b2cfd99e9c258b493c40765b3` · [Run 49308970051](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49308970051) passed

Explain the v3.0 development changes in About and the offline manual.

## E-72 · Retro finish

[db5432c](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/db5432c90783df3cfacd6931ae586b174f433664) · Tree `c9bd9e9c7eb8079c501e037f25ac171c94b01d52`

Restore the classic Retro colors and remove the fixed shine from Obsidian.

## E-73 · Page key

[bc80923](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/bc809234d94d6de5841b9b464ca0ba03f39c97d8) · Tree `a58b2aacc02e7562948f86ceb9dde603a559c84c`

Tilt the two ends of the rocker independently. A change of direction releases the previous end.

## E-74 · Tool credits

[a7db94a](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/a7db94aff0681225145aeb498417b16c0108d1a2) · Tree `69e21b3152d6e6ae10f8e61b251d67db82fde07d`

Record tools used for the calculator and references in About and the manual.

## E-75 · Molded keys

[c7d9c54](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/c7d9c54638a8646fbc377c0da491cb950e85c865) · Tree `81580a3656fb1f13bfad2dc75acea3acb8b6ce95` · [Run 49346033289](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49346033289) passed

Separate the controls from the smooth reading surface. The interim color study is superseded by E-77.

## E-76 · Theme marks

[41eff85](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/41eff8577c6b9ec7884f08c48e140abe4bcda704) · Tree `2c7d117006bb16804090e383418c969fd74d116d` · [Run 49357178195](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49357178195) passed

Use a distinct P and equals mark for each finish, with a gold Windows default.

## E-77 · Obsidian and manual

[b79a49e](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/b79a49e96f7cf23f3a5d102866f8625dc03237cc) · Tree `4f3d41f5a362fca0ad624e4aabf81aba39ac654a` · [Run 49361070695](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49361070695) passed

Use gold for the selected control and slate blue for secondary controls on matte graphite. The reading page uses warm ink. Daylight and Retro retain their separate colors.

## E-78 · Scientific workbench

[6cf185b](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/6cf185b37637b496619e11755fbc44f95f0f461f) · Tree `b0c0c7a4a0953a9e6cce3a7544ce76e970f29f51` · [Run 49366639608](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49366639608) failed

Back returns to the previous view. Link the panel to the handheld or keep a reference panel open independently while calculating.

## E-79 · Calculator settings

[6c896a4](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/6c896a40faac91ba43553cad9d84e49e45287898) · Tree `6aef69f5c53638ff243c25bcc203723c5f3297c3` · [Run 49368436379](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49368436379) passed

The LCD and workbench share display settings. Change letter size and brightness while preserving the current work.

## E-80 · Launcher choice

[f473185](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/f4731854e479a392ca80614e1b01fcb205afb5c6) · Tree `83f6e88695a671e078e394c04bd98d726bc157c3`

Offer a separate icon choice for the active Windows app and web launchers. A pinned shortcut or installed web icon may retain the mark cached by the operating system.

## E-81 · Graph redraw

[b239453](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/b239453332637ded4a7c1ec2f7084922f7b981ff) · Tree `3b32095f5c577f5c66c3663653338a544fb8a898` · [Run 49376931748](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49376931748) failed

Retire the old sample while drawing a new range. Keep the displayed curves and table on the same result.

## E-82 · Graph display

[22bffe3](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/22bffe33c1d3f756a40fe7d9dda146b934843ef9) · Tree `e56feb464051a0ebde308cab940a29a4de321870` · [Run 49381915415](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49381915415) passed

Preview the grid, axes, scale labels, formulas and trace coordinate choices. The display reset leaves the functions and range intact.

## E-83 · Graph zoom

[4f5e67e](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/4f5e67e334cd32de60d75712af8ffd313d9906bc) · Tree `63da1a29172c74e5f25c783837599879ddf409c6`

Choose two opposite corners with the keypad or touch. Use Back to correct a corner. Restore the previous range or use equal units on the LCD.

## E-84 · Settings verification

[4c0ccdd](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/4c0ccdd515b3f0432c54c9bba6e5702aac31eaad) · Tree `7158768edf070b837c9cee400a1b175138f6f317` · [Run 49384613007](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49384613007) passed

Run independent browser checks two at a time with the same assertions and shared cases. No workflow timeout was extended.

Ubuntu failed the Settings step at E-78 and E-81. Windows passed those two runs. Both platforms passed at E-79, E-82 and E-84. The time limit and the workflows are unchanged.

## E-85 · Optional key sounds

[8c44f2a](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8c44f2a8f9268924a95cb0f95f12278de1b45f51) · Tree `64aec5cb831364dd64b9589e412c5e8f46fe4dc7`

Press and return respond separately to contact, key shape and hold time. Automatic uses Thumb press on the web and Fingertip on Windows. Sound starts off. The selected profile starts at 24% volume and 50% return.

## E-86 · Dialog dismissal

[11d04c4](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/11d04c4a84f4e0af8a11da0f5c6ae3f3cc91abdf) · Tree `36d805cfe078a4394d94902c4d2517f059adfc21`

A drag that starts inside a dialog and ends outside leaves it open. Intentional backdrop dismissal and Escape remain available.

## E-87 · Note drafts

[9d20c29](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/9d20c2974fa6be8358d0097dd210bc370274685e) · Tree `17bed27adc210b17ecbd62935082190e70b05f1c`

Preserve unsaved text, ask before deletion and restore focus. The first local settings run stalled at composition. The unchanged retest passed and E-88 addresses the reproduced input race.

## E-88 · Immediate calculations

[e682e4c](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/e682e4c448649d7967d2a7f7993b3dbccb14df22) · Tree `df9c89ff9962d5f695178651f4923eb41b2dec90`

Commit accepted input before Enter or EXE. A full-width expression that previously left 3 on screen now gives 15. Four consecutive simulated composition runs passed.

## E-89 · Note links

[8e07bff](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8e07bffeaf0e84483b2af8a15c5356a8f2354d6b) · Tree `5e2279af634bc1ffa0c148c92ef3610c31afbaf4` · [Run 49394723548](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49394723548) started

Detect stale saves and deletions. Keep the draft available to copy. IndexedDB commits the note, parent and history counts together. Windows checks the parent and compensates for a refused link. Separate files still require interruption testing.

### Checks at E-89

The local build passed `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/build-manual.mjs --check`, `node scripts/build-web.mjs`, `node scripts/manual-qa.mjs`, `node scripts/browser-boot.mjs`, `node scripts/settings-qa.mjs` (27 isolated checks plus shared cases), `node scripts/safety-eval.mjs --ci` and `node scripts/security-v3-qa.mjs`. The safety, Unicode and version checks ran against the staged tree. The note checks covered twelve languages, six refused writes and two browser windows.

The Windows build used `cargo build --release -p portable-calculator-tool --locked`. Both `node scripts/desktop-tray-qa.mjs <out>` and `node scripts/desktop-workflows-qa.mjs <out> --stress` passed. A separate isolated main and Mini exercise checked a conflicting note and a successful edit after reopening. No remaining child processes were detected in those runs.

**Remaining risk.** E-89 protects edits made through the note editor. A different path still writes the entire countdown list. A stale rename can remove a link. A failed copy can leave a detached note and a failed deletion can lose the body of a note. Reproduce with disposable data. Check each write and the 200-entry boundary before acceptance.

The [E-89 run](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49394723548) subsequently passed on Windows and Ubuntu. E-91 addresses the stale countdown writes identified above. Review of the multi-file interruption case remains open.

## Development review · 15 December 2026

Each link identifies the exact commit checked by that hosted run. For intermediate commits, see the local checks in the commit message. Passing a later job leaves earlier failures in the record.

## E-90 · Review record

[771eed2](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/771eed2fc2fce160b53aeb88810bf344c52a11cf) · Tree `1b98cc9c6475b53b00ccf28ff0e8d375d5a3c382`

Recorded the development review through E-89 and the outstanding countdown risk. The revision check covered 47 commit and tree pairs and 109 links and anchors.

## E-91 · Linked countdown edits

[7813a52](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/7813a5270e7978f96756d408414cd4474ddada4a) · Tree `783b8a901d3dced074b863ba4eec18aa3bb4fdfa`

Preserve concurrent changes and detect outdated edits. Keep note bodies attached to their countdowns when a copy or deletion fails. Browser writes share a transaction. The Windows store uses separate files and still needs interruption review. Browser, manual and Windows main and Mini workflows exercised this change.

## E-92 · Portable build checks

[066aa0d](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/066aa0d4ced163c8cc3c184f04dd7b765ebaef8a) · Tree `eca064f61d5025150e6d3c3d14f81cfdd27b42f1` · [Run 49401575932](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49401575932) passed

Parse the generated scripts before replacing an existing build. Local negative tests caught a duplicate constant, an early closing tag and invalid JavaScript with a valid hash. The 133 expected outputs matched E-91 byte for byte.

## E-93 · Independent calculator finishes

[e587c4b](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/e587c4ba69a3e51daac1ae11d642ef1089e816f8) · Tree `34f171bfac4a74473bf03431efdefd6ee9e62759` · [Run 49406916601](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49406916601) Windows Settings failed, Ubuntu passed

The calculator keeps a dedicated Obsidian, Daylight or Retro finish. A fresh selection starts on Obsidian. The app theme and launcher have their own settings. Tested six surface maps and all nine theme pairs in both Windows views.

## E-94 · Opening screen

[b70b3e1](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/b70b3e16743cd4e48502bc050987c202ae430e4e) · Tree `8294f066cbd598e620f6818b0c2134a3afd4bfe3` · [Run 49414125677](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49414125677) passed

New sessions start in Calculate. Open the calculator settings from the key or from HOME after the 17 applications. Choose Calculate, HOME or the last app. Retain explicit earlier choices. Tests exercised power cycles, a second window, draft recovery and a refused write.

## E-95 · Illustrated reference

[61bc5b4](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/61bc5b43f99bc0fb10bd89f1b48bfd163e29a56d) · Tree `9605c98729b3818bbb556eb11d5f63a4570e009c` · [Run 49439018729](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49439018729) Windows Settings failed, Ubuntu passed

Reorganized the offline reference into 44 chapters in seven groups. Search, illustrations, answer tables, cross-links and printing use all 12 languages. The reader checks replayed 66 catalog examples, 57 menu results, nine conic forms, nine financial modes and ten spreadsheet formulas. The full local boot and settings checks preceded the final print adjustment. The [reviewer guide](../REVIEWER_GUIDE.md) separates demonstrations, evidence and unresolved checks.

## E-96 · Powered-off keys

[677fc42](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/677fc42904fb25b70d07d8c41c399aee6602378a) · Tree `725d5ffcd4f50a272f6360988c6cdd2da3def71d` · [Run 49443407501](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49443407501) Settings failed on Windows and Ubuntu

SHIFT and AC show a brief signature for the selected calculator finish. ON interrupts it immediately. Other keys continue to move and sound without entering commands. New profiles have sound on at 24% volume and 50% return. Previously chosen silence is retained. Covered both input edges in Windows main and Mini windows.

## E-97 · Local diagnostic report

[a93b820](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/a93b8200a4520fa2cc79c70a9f0f096a7433f2aa) · Tree `9ecf286fb343c9c4d26be48bf6af1a9ca2ac4415` · [Run 49449071168](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49449071168) passed

The [diagnostics reference](../DIAGNOSTICS.md) describes the allowlisted report, startup recovery and incomplete desktop sessions. Users review the report and choose whether to save or copy it. Tested nine diagnostic cases, 33 browser contexts, 12 report languages and 411 workspace tests. Abrupt termination can leave an incomplete session without identifying a cause.

## E-98 · Statistical benchmarks

[117c889](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/117c889f351c8a5e624a16faecb2bcbd55ba83d0) · Tree `ebc9d576cf6ba55dd8d9c90776c528245bb97d54`

The [statistical checks](STATISTICAL_REFERENCE_CHECKS.md) distinguish the published measurements from their binary64 projections. The numeric path met the arithmetic tests, but 11 requests missed the source target after losing input detail. A negative control tested the judge. The graph checker also handles the minus sign shown on the LCD and implied coefficients.

## E-99 · Decimal measurements

[6a1f66f](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/6a1f66fed5a9b2a7a550ba9f59cd8fc1be3e86ea) · Tree `020085b07bf39965a8519af0ac43c0b5c1a39c1f` · [Run 49457352939](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49457352939) passed

Summary statistics and supported ANOVA methods can now center decimal strings before the binary calculation. The 47-case decimal plan produced 45 answers within their stated targets and two expected refusals. Other statistics operations and existing numeric callers retain their documented precision limits. The local checks included 417 Rust tests, deterministic WASM, both browser formats, and input recovery in all 12 languages.

## E-100 · Native test executable

[5969e1b](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/5969e1bb8f5e682773d2142d16279be7b25b99a6) · Tree `55d24c64f10f145d1cabeec6d1662dd07ca0e632`

Use the example executable identified by Cargo for parity checks. Checked 68 graph cases, 550 scientific cases, the 47-case decimal plan and the full WASM comparison with a separate build directory containing a space. The 550 cases were also run with the default directory.

## E-101 · Probability plots

[be869db](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/be869dbbd235f13a8699b95f83c09e76151e42d2) · Tree `d536210edec200397a892dbbf222a08005eecebc`

A concentrated F density could hide the shaded tail. Use a logarithmic axis for qualifying positive ranges and display density per logarithmic interval. The raw probability and test statistic keep their original meanings. The shaded fraction measured 0.0212454 against a target of 0.0213116 on the finite plot. The local settings suite passed on rerun after a browser reload timed out.

## E-102 · Multilingual statistics

[3a11063](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/3a110636fe6c0ee4f62539e7c370c04d1ed0ef74) · Tree `3b55befaa515873f4e61382bf2e73c51504ea323` · [Run 49464479373](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49464479373) passed

Keep inequalities in mathematical order in Arabic. Align table columns and keep values together in the LCD and companion. The tests check the direction of the actual glyphs, column edges, row labels and shaded area in all 12 languages, both served and single file.

## E-103 · Interrupted web startup

[cb1ceab](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/cb1ceab928a5e20c55da2b30de35e3a53934063a) · Tree `1d82429253b8e1f371805c90e83a28a28f1ed79e` · [Run 49468802902](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49468802902) passed

A local stress run at E-102 captured two aborted module requests before the database opened. One of 361 attempts failed. The E-103 served app uses one startup module and one stylesheet. A transient resource failure gets one retry. If the module remains unavailable, a localized restart control replaces the blank page. Sound samples still load on demand.

### Verification through E-103

* On E-101, `cargo test --workspace --locked` passed 419 tests. Workspace formatting and Clippy, wasm32 Clippy, `node scripts/build-wasm.mjs --check-twice`, `node scripts/check-wasm.mjs`, the 550 scientific cases and the decimal reference suite passed. The 2,046,091-byte engine had SHA-256 `4c6b7666709c4cfb74fa02cd97c56cee1d6b664ea2724048591dd4aeb7f1e234`. The next two revisions used the same bytes.
* On clean checkouts of E-102 and E-103, `node scripts/math-stress-qa.mjs --v3-sprint` passed 96 reference comparisons, 547 engine cases with native and WASM parity, 645 UI observations, 49 additional engine cases and four additional UI observations. The E-103 run was repeated from a clean checkout because the initial test folder had no Git revision to record. Totals for individual subjects overlap those sets.
* On E-103, `node scripts/build-web.mjs`, `node scripts/check-web.mjs`, `node scripts/check-i18n.mjs`, `node scripts/browser-boot.mjs`, `node scripts/settings-qa.mjs` (34 contexts), `node scripts/date-results-qa.mjs` (72 results), `node scripts/units-locale-qa.mjs` (1,296 conversions), `node scripts/manual-qa.mjs` (636 captures), `node scripts/safety-eval.mjs --ci` and `node scripts/security-v3-qa.mjs` passed. The staged tree passed the unsafe, Unicode and version checks. A separate local stress run completed 1,098 startup attempts in three isolated Chromium profiles. Settings QA also interrupts real requests, verifies the recovery screen in twelve languages and checks that only one worker starts and the saved expression survives.
* The Windows build from `cargo build --release -p portable-calculator-tool --locked` passed `node scripts/desktop-tray-qa.mjs <out>` and `node scripts/desktop-workflows-qa.mjs <out> --stress` with no orphan WebViews detected. Installed upgrades, physical devices, independent recovery review and the full feature and standards audit are separate checks. No release or external certification is recorded.

## E-104 · Review record through E-103

[51ccacd](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/51ccacdaa233dc7c322d90017e354b751dbbc258) · Tree `c1e4e96861b97e4cee06824053b06a7539a5e78f`

The project record separated working builds and outstanding release checks. No product code changed.

## E-105 · Small normal probabilities

[d5d910c](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/d5d910cae8589cc8d2b0d356fd84cb6373ff311e) · Tree `f341b12219662dc5deb65c7f9e17e666d89b424c` · [Run 49482422881](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49482422881) passed on Windows and failed on Ubuntu

The normal distribution can return a decimal tail when the binary64 value loses relative precision. Below the supported range it reports an upper bound. A bound cannot become a point value through reuse. See [probability limits and reproduction](STATISTICAL_REFERENCE_CHECKS.md#very-small-normal-probabilities). The hosted Ubuntu failure involved diagnostics. E-107 records the separate lock investigation.

## E-106 · Professional workloads

[76aeb22](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/76aeb224203067dc2db321993e7279e0e0ab3833) · Tree `703256118a59e3ed276a362a3ecf633d2adf21ed`

The [workload suite](PROFESSIONAL_REFERENCE_CHECKS.md) models civil engineering, economics, mathematics, laboratory science and teaching. It registers the inputs, reference methods and tolerances before the candidate runs. The preferred fields passed all 126 comparisons, including two expected refusals. Three narrow peaks used the full integration budget. Two 38-sigma checks missed the relative target on the compatibility fields. E-108 addresses integration. The two binary64 exceptions remain reproducible with `node scripts/professional-reference.mjs --strict`.

## E-107 · Diagnostics lock lifetime

[f0ac450](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/f0ac4509d2beb1c0e2159e36c169e8dafd2bc4b1) · Tree `dd1a412981dc440489d8f67a9d4070c1d2c8198b` · [Run 49486378984](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49486378984) passed

With an extra handle still open, dropping the journal could leave the next session unable to acquire its lock. The deterministic regression reproduces that condition. The store now releases the lease explicitly. The original Ubuntu run did not identify who retained a handle. The independent review of multi-file recovery covers a different issue.

## E-108 · Peaks and integration limits

[1594d95](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/1594d95daf50c1fed5f27bf2a39274244a7b3422) · Tree `62c6b83bc910cf8b729026b3223728cd7131d8d2` · [Run 49502682613](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49502682613) passed

A narrow feature or a pole between sample points could lead to a misleading finite result. The integrator now checks for likely features in the expression, preserves small coordinate differences and flags lost terms. All three registered narrow peaks converged. Scientific carries warnings into its two graph views and provides a route to edit the limits. The [integral review](PROFESSIONAL_REFERENCE_CHECKS.md#narrow-peaks-and-unresolved-areas) records the remaining finite-sampling risks.

On this tree, `cargo test --workspace --locked` passed 429 tests. Formatting, both Clippy targets, date goldens, the double WASM build, parity and the 550 scientific oracle cases passed. The clean math sprint passed the same counts listed under E-109.

## E-109 · Graph coefficient editing

[d45a1ac](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/d45a1ac8a1482e1bd2607288917f95d2dc30182c) · Tree `f3b80fac2ede3acc98b8a030cd8c02cceddaeef3` · [Run 49518417750](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49518417750) passed

The [fx-CG100 user guide](https://support.casio.com/global/en/calc/manual/fx-CG100_1AUGRAPHv220_en/JEAWSYadjpqxtp.html) informed the control sequence. The previous editor offered a phantom A for plain curves and ignored direct numerical entry. Modify now finds the active letters, respects fixed parameters and supports typed values, positive steps and cancellation. Copy uses an empty slot. Coefficients written into the formula become numbers. References to other lines remain linked.

For a reproducible check, enter `Ax^2+Bx+C`. Set A to 2, B to 0.5, C to −0.25 and the step to 0.25. Copy the curve and increase B by one step. At x = 1 the live curve gives 2.5 and the copy gives 2.25. Each manual language shows the same example with a captured screen.

### Verification through E-109

* A clean `node scripts/math-stress-qa.mjs --v3-sprint` run checked 96 reference comparisons, 547 native and WASM cases and 645 on-screen observations. The 49 additional engine and four additional UI checks passed.
* `node scripts/professional-reference.mjs --integrals --tails --ui` passed 546 integration probes, 1,425 normal probability probes, 126 preferred workload comparisons and 718 screen checks. The screen count includes the 645 from the main suite. The raw score remains 124 of 126.
* `node scripts/build-manual.mjs --check` and `node scripts/manual-qa.mjs` passed with 528 localized chapters, 648 screen captures and 5,376 table rows. Offline A4 exports had 68–74 pages with 55 images per language including the keypad. All 44 internal chapter targets resolved in each export.
* The web build, locale and CSS checks, browser boot, safety, security, unsafe-code, Unicode and version checks passed. `node scripts/settings-qa.mjs` passed 37 contexts. A separate run of the coefficient entry scenario covered all 12 languages. The Windows release-profile build passed the tray and workflow stress scripts with no orphan processes observed.
* These tests exercise selected workflows. Hardware comparison, installation, independent recovery checks, standards review and owner acceptance remain open.

### Windows package check

On the clean E-109 checkout, `cargo tauri build --bundles nsis,msi --config <tools-config> -- --locked` used a private tools directory. The two packages initially embedded different, validly signed versions of the WebView2 bootstrapper. A second `cargo tauri bundle --bundles nsis --config <tools-config>` with the same bootstrapper as the MSI produced matching bootstrapper bytes. Check them again at release time.

The executables extracted from both packages matched the Tauri build except for the three-byte bundle identifier. Both passed `--smoke-test`, tray and workflow stress checks with temporary profiles. Those tests covered the packaged executables. Setup, upgrade, repair, registration and removal on a clean Windows system still need verification.

### Follow-up from Calculate

After the copy comparison, Calculate rejected both `y1(1)` and `Y3(1)`. The [reference guide](https://support.casio.com/global/en/calc/manual/fx-CG100_1AUGRAPHv220_en/BONDSYslsipywd.html) describes function variables. Keep G20 open until the copied expression, current coefficients and saved-row replay all work from Calculate.

## E-110 · Review record through E-109

[00dc86d](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/00dc86d74b39ea5b972abcd3932302224c275f6b) · Tree `0e61861b14d162af3a03686777d7b81971f5858d`

Recorded the evidence for numerical integration, the graph editor and the Windows installer payloads. No product code changed.

## E-111 · Use a stored graph in Calculate

[d22c285](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/d22c2853db171cd08e8e5695abd4325bb350e3ed) · Tree `2b7959848073d94f0a51ae03e4e4ebc66bd01fa7` · [Run 49537221797](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49537221797) passed on Windows and Ubuntu

With Y1 set to `3x`, insert Y1 from VARIABLE → Functions and enter `Y1(10)`. The answer is 30. A saved row retains the equations and coefficients it used. An explicit point on a real Cartesian curve uses the graph evaluator and its domain rules. This path uses binary64. Enter formulas directly for sequences and calculus.

The browser checked function recall across 12 languages. The [reference suite](PROFESSIONAL_REFERENCE_CHECKS.md) exercised 546 integrals, 1,425 probability cases and 718 interface checks. The two raw probability exceptions described there remain open. The local build passed manual navigation, boot, 38 settings contexts, safety, security, tray and native workflow checks.

## E-112 · Distinguish close cash-flow roots

[a629c3d](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/a629c3df01cc2b9730cad5c01b9369063d544733) · Tree `f6b4532e11883cb9b20e4bb0ad3ddf4f06270e3a` · [Run 49557294830](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49557294830) passed on Windows and Ubuntu

The cash flows 100, −120, −99 and 121 have one distinct rate of 10%. Raising the last flow by 10⁻¹⁹ removes that solution. Lowering it by the same amount gives two. The previous search could add a spurious root or lose a pair. The new search isolates roots with integer arithmetic and checks the residual against the original payments. It can withhold an answer when separation or precision is insufficient.

The [rate checks](../REVIEWER_GUIDE.md#verify-cash-flow-rates) passed 75 registered cases and 800 additional symbolic comparisons. The screens, restored payments, recalculation, copied answers and CSV were checked in all 12 languages. Workspace tests, native and WASM lint, date fixtures, two deterministic WASM builds and parity passed. See the reviewer guide for the tested limits.

Replaying an earlier reference set gave matching native and WASM output on 671 requests. Of 528 original expectations, 527 matched. The older scalar cross product conflicts with NUM-06, which requires a three-component answer for two planar inputs. Of 27 additional expectations, 26 matched. N027 sends a decimal comma to the raw decimal-point API. In the interface, a localized 1.5 km became 1,500 m. The replay also exposed a separate delay after Clear.

## E-113 · Discard obsolete conversions

[53c5dd7](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/53c5dd779adf7293452e1f74e62ecb34565aebbb) · Tree `b4702e6835480dfed21d86ec58df5cfb7391410f` · [Run 49568092527](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49568092527) passed on Windows and Ubuntu

A slow reply could restore 9,000 m after Clear and allow a transfer. Units now ties each conversion to its submitted inputs, cancels obsolete work and prevents transfer until the current result is ready. Delayed responses were tested in 12 languages alongside 1,296 conversion traces and 40 settings contexts. The browser simulated composition events. Physical input methods still need a device check.

## E-114 · Read rectangular matrices and keep full answers

[8f67894](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8f678943799809293b2b5c0df4969e9010dc10ce) · Tree `e21b6329880b6f9d6196a2df361558efd03dca65` · [Run 49589110408](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49589110408) passed on Windows and Ubuntu

A decimal comma could create a third column and change a reduction. RREF now accepts a grid with independent row and column counts up to 16 and an explicit format for pasted text. A stored draft keeps its original format. History keeps the complete result for copy, export and restore.

The [entry checks](../../scripts/matrix-entry-qa.mjs) ran in all 12 languages. A 16 × 16 result was copied, exported and restored in three languages. The [professional suite](PROFESSIONAL_REFERENCE_CHECKS.md) passed 126 preferred comparisons and 718 interface checks. Two raw fields still missed tolerance. Boot, 41 settings contexts, safety, security, tray and native workflow stress passed. A later check found that a vector answer could leave an older Mat Ans accessible.

## E-115 · Read signs and tables in print

[2805d1b](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/2805d1b9f0a14a35a9263c15ce54c08ecbcd0b78) · Tree `adfa905084eba1c1862e6b984405bbf3c05a89bd` · [Run 49598147801](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49598147801) passed on Windows and Ubuntu

The Arabic manual now keeps signs and numbers together in mixed text. Short tables stay together where possible. The next chapter can use space below related links. The browser manual checks counted 44 chapters per language, 684 screenshots, 2,028 anchors and 3,264 links across all 12 languages. Each printed edition also includes the keypad image.

Local Chromium output covered all 12 languages on A4 and US Letter. The 24 PDFs contained 1,720 pages. Checks verified the page counters, link destinations and the short matrix comparison. Arabic and Japanese pages received additional visual inspection. Printer drivers, other PDF engines and a complete human review of translations remain open. This revision also passed web build, startup, Windows tray and native workflow stress checks.

### Processor contention

In a separate local run of `node scripts/math-stress-qa.mjs --v3-sprint` under heavy CPU load, 635 of 645 interface observations passed. Nine checks timed out waiting for startup and one waiting for HOME. The failures affected three 3D Graph checks and seven Statistics checks. All 547 engine cases passed. On the same revision a repeat with the original time limits passed 645 interface observations, 547 engine cases, 96 sprint checks, 49 additional engine cases and four additional interface checks. Keep both outcomes in the performance review. Neither run establishes a minimum hardware requirement.

## Development review · 16 December 2026

## E-116 · Record the reference review

[3c27eed](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/3c27eedbd81748e37f342b0f8e1d12ad4bdb4b99) · Tree `ca292c9fd814cbc1a9f20d3d5678fb1d9a8b16d4` · [Run 49612442846](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49612442846) passed on Windows and Ubuntu

Updated the status and continuation records through E-115. The first overloaded run and the successful repeat remain recorded together.

## E-117 · Share compatible matrix and vector answers

[1f88742](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/1f8874209c1a45988c3ea436c52bfb3faa6a3f71) · Tree `6b89a23de2a8ce05694001a4b34a1fe988236a7b` · [Run 49625003886](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49625003886) passed on Windows and Ubuntu

The [register checks](../../scripts/matrix-entry-qa.mjs) exercise all 12 languages. A vector answer updates Vct Ans and a row in Mat Ans. A single matrix row or column updates Vct Ans. A larger matrix updates Mat Ans alone. A scalar leaves both memories intact. The manual explains these cases. The 24 A4 and Letter editions contain 1,742 pages in total. Page counters and the register comparison were checked. Human review covered selected pages. Confirm the vector orientation on hardware.

## E-118 · Open one manual language at a time

[dd4db92](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/dd4db921ecddf5b2871f87a31a3d8e6474f364c5) · Tree `a2bfa95d987bbea6cf80aebfb37303dc38362fee` · [Run 49637027889](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49637027889) caught a chapter jump on Ubuntu and timed out in Windows Settings

The standalone calculator now stores shared element templates. A language opens from a sequence of template references and plain text. The [reader checks](../../scripts/manual-navigation-qa.mjs) compare the resulting document with the separate manual. On screen the browser can defer distant chapters. The print layout still includes the whole manual. A rapidly selected chapter could move when the chapter above it finished layout.

## E-119 · Keep a chapter jump on its destination

[9633a41](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/9633a41a1feffcbc38705b399c9927687a964e2d) · Tree `ae8cce9f903427b40ffd318f40129898d18fcb87` · [Run 49646841198](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49646841198) passed on Windows and Ubuntu

The reader prepares the destination and its preceding chapter before aligning the chosen passage. Three local runs of `node scripts/manual-qa.mjs` each checked 528 chapter instances and 144 worked links. A further 220 fresh and 176 in-page destinations were checked. The tests inspect the on-screen offset as well as the selected chapter.

## E-120 · Show progress during a slow start

[664fab8](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/664fab8b4d838be2dde7fdc68c89fa791e04ddea) · Tree `5b450481ef1766cfc10e37013f5de57571fd39a5` · [Run 49666278829](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49666278829) passed on Ubuntu and on a second Windows attempt

A half-second delay keeps quick starts clear. The bar advances with actual startup work. The separate reader counts the translated templates as they arrive. A dormant Mini stays hidden. A failed web request can retry once without starting a second editable session. A longer wait offers an explicit retry. The first Windows Settings attempt timed out.

## E-121 · Skip a redundant initial layout

[5803c9a](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/5803c9a94d1d6e40748cf9bc6810b9b3a02ec8dd) · Tree `80cb784231ea197743c2e442e5733adc7fe25ef8` · [Run 49678712157](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49678712157) passed on Ubuntu and timed out in Windows Settings

A fresh Scientific panel starts at the top without a scroll write. Later switches still reset the position. The first local boot run reported a network buffer error. Two reruns passed. An unthrottled fresh web visit remained slower in the local sample.

## E-122 · Decode sound and engine data once

[af1e8f9](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/af1e8f969a01e29979e6e58f0ae91849cff3f3bb) · Tree `720328d713c624fe39980a94cf967fff2b6d015c` · [Run 49683273141](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49683273141) passed on Ubuntu and timed out in Windows Settings

The embedded calculator engine and the selected sound bank use one typed-array decoder with a single-loop fallback. Local checks included 25 audio tests, 19 browser byte comparisons on both paths, 216 comparison launches and three interrupted updates. Decoding improved. Overall times also depend on the processor and resource delivery.

## E-123 · Start the longest browser groups first

[a1fcb60](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/a1fcb607093435bc043d01209bb9e8062074be01) · Tree `af3bf38db6a8da51b044048c77ad9cda34ab252a` · [Run 49687685042](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49687685042) passed on Ubuntu and timed out in Windows Settings

All 41 calls retained the same arguments. Two Windows runs of `node scripts/settings-qa.mjs` took 301 and 309 seconds locally with four concurrent groups. The hosted Windows job still reached the existing eight-minute step limit.

## E-124 · Cover the first web requests

[f842cfd](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/f842cfdbd99dffb9654f477cfbb3f1fc6b13a341) · Tree `70d5393e2f4c630c16db02d25d43fb0481ea05aa`

A self-contained PCT mark and short bar can appear before the first script and stylesheet arrive. The localized meter takes over when its palette is ready. A delayed first script still relies on the browser for a manual reload. Neither the operating system's process launch nor the first HTML response can be painted by the page.

Local Chromium checks covered 72 delayed starts across 12 languages, three themes and two viewport sizes with 150% text. All 36 Mini retries and 36 delayed completions recovered. Eleven early-resource checks sampled the pixels of the indicator. A first attempt sampled a blank frame during heavy contention. The repeat measured the visible mark separately from the browser's first paint timestamp. Three interrupted service worker upgrades retained a draft and recovered offline.

In 216 launches with three revisions, two formats, three CPU settings and two visits per context, every first digit reached the display. With 6× CPU throttling, the medians of six first visits per cell changed from 2,851 to 2,444 ms for the served calculator and from 4,287 to 3,816 ms for standalone HTML between E-119 and E-124. With no imposed slowdown the fresh web median rose from 652 to 780 ms. Background activity varied. These observations do not establish minimum hardware or a speed guarantee.

A clean Windows checkout passed `node scripts/math-stress-qa.mjs --v3-sprint` with 96 sprint cases, 547 engine cases, 645 interface observations and 547 matched results. All 49 additional engine and four additional interface checks passed. The [professional checks](PROFESSIONAL_REFERENCE_CHECKS.md) still have two secondary raw probability fields outside the strict tolerance. The tray, native stress, browser boot, manual, safety and security suites passed locally. E-124 and E-125 were pushed together.

## E-125 · Keep all browser groups in the hosted checks

[1b56ca3](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/1b56ca392e968c8a75ac0a3c6336f77edbefb6ae) · Tree `6bdbdb0a20676638252bd883fa99fd6dd4b2a28a` · [Run 49696203907](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49696203907) passed on Windows and Ubuntu

Run `node scripts/settings-qa.mjs`, `node scripts/date-results-qa.mjs` and `node scripts/units-locale-qa.mjs` together. Settings runs 31 groups. Ten input and display groups now run with the locale suite. Both share a [bounded queue](../../scripts/browser-groups.mjs) that reports failures after all tasks finish. The shared profile stays sequential.

Local Windows runs passed all 41 groups, 72 Date results and 1,296 Units conversions. The groups took 280 and 215 seconds respectively, excluding the separate Date and Units checks. Two injected failures in a synthetic queue reached the caller after all 12 tasks completed. The web manifest and standalone HTML matched E-124. No workflow or timeout changed.

## Startup and recall review · 16 December 2026

The following measurements use Windows and local Chromium with changing background activity. CPU throttling exercises slow paths. It cannot establish timings for a particular device. Each hosted run below identifies the tested revision.

## E-126 · Record the first opening checks

[131a4ca](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/131a4ca18bb9d565ab5a30248fbb2e6153ffbfdc) · Tree `3cd3e729dc4a14b7ca8675801fe9dae76771ff30`

The preceding review records the measurements through E-125, including earlier timeouts, and explains how to recover from a long wait. Documentation only.

## E-127 · Assemble one manual language at a time

[55d8f1e](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/55d8f1e86807328afdcde5edea7d836e23cda7dd) · Tree `3f942ce1655b351d917510028d0eb57ee0d723d9` · [Run 49706317158](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49706317158) passed on Windows and Ubuntu

Desktop and served readers now share inert element definitions. Each reader builds only its selected language. The editable HTML remains an independent reference. At 6× CPU slowdown, three visits per condition gave median times to the second frame after readiness of 4,562 → 3,485 ms for English desktop, 4,822 → 3,376 ms for an Arabic phone layout and 6,093 → 4,868 ms for Japanese desktop. The browser counted about 145,580 → 21,830 nodes. Reported JavaScript heap use increased from 2.36 to 3.58 MB. Neither measurement represents total process memory.

## E-128 · Keep focus while a reader opens

[7701034](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/770103418249f63fd27f02d7653e972d9a7632f1) · Tree `4fd29b6301e003c8eff64289c5f4f4e101265391` · [Run 49710818554](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49710818554) passed on Windows and Ubuntu

An early hidden Windows reader could take focus in about 80 ms. After the change the new reader starts unfocused. In three openings, no sample showed it in the foreground before it was visible. A repeated request during the last opening produced one reader and a working Mini. Sampling cannot rule out shorter interruptions.

## E-129 · Show progress inside the standalone reader

[c0f66ad](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/c0f66adfd257332db9fbab78d1c52e0a6e4a0b37) · Tree `a9ba86e9a6ad87655a8f294f59d85f8295fe0d63`

A slow first visit to the embedded manual gives the reader an exit during indexing and layout. Reopening reuses only a matching language. Search and hover state reset. Three visits per condition at 6× gave warm medians of 685 → 290 ms in English and 550 → 237 ms in Arabic. The first opening was slightly slower. Tested locally and pushed with E-130.

## E-130 · Avoid measuring a hidden first chapter

[beb8f4e](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/beb8f4ed9015acf95f8163bc02c22e035ea92b9c) · Tree `02d210e68558df9f14e3f8205fcfd821713ef283` · [Run 49717934206](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49717934206) passed on Windows and Ubuntu

Skip the initial measurement when the reader already knows that it must open at the top. Keep the saved position and links to sections. In a separate comparison, first openings changed from 1,915 → 1,769 ms for English and 2,277 → 2,017 ms for Arabic at 6×. Japanese at 4× changed from 2,031 → 1,867 ms. The comparison covered 90 opens in 30 sessions. A further 22 cases checked all languages, Back, Escape, overlapping requests, printing, search, the first key and an existing draft.

## E-131 · Keep Retry available on long waits

[8a2be88](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8a2be88f99ea7c423fae9f7989e64f0de1c9080b) · Tree `213a5831d0eb3ff16a126b95b76a606138b358b8`

A real delay exposed an invalid variable reference in the timeout. Holding the program, workspace styles, engine or early styles separately for about 14 seconds now leaves a usable retry control. A keyboard retry and three uninterrupted completions accepted the first 7 exactly once. A slow launch never forces a reload. Tested locally and pushed with E-132.

## E-132 · Cover the transition between opening screens

[6cba12a](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/6cba12abaf0228fabd3f0830d80c895213f509e0) · Tree `fe9b30f14456b574f0113464aee6203eac50cf7c` · [Run 49729009376](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49729009376) passed on Windows and Ubuntu

A previous prototype could lose the opening card for one frame when the stylesheet arrived. Keep the initial indicator visible until the themed one can take over. Hide unstyled controls and keep them out of keyboard navigation. If both scripts fail, the initial document offers **Reload PCT**. The link can be delayed while the parser is stalled on the first script.

Nineteen recordings showed no sampled solid frame after the first non-solid frame. First non-solid frames ranged from 137 to 681 ms. The browser cannot display the card until it receives some HTML. Among 144 visits and reloads, 36 were offline. The 6× fresh web median through the frame after the first digit was 2,549 ms against 2,696 ms on the earlier build. Standalone was 4,018 ms against 3,855 ms. The host load varied. Treat these results as observations on this system. The measurements do not show a universal speedup.

## E-133 · Keep graph inputs with saved answers

[2f84f79](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/2f84f79bb85ff2e7a3fbf165ed89a3ce831daf2e) · Tree `dabd521821ec73ad5458969765c0f602a711aedd` · [Run 49734186726](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49734186726) passed on Windows and Ubuntu

A Calculate row now preserves the inputs behind its graph call. History can show the saved functions, bounds, coefficients and angle. Copy steps includes the working. Restoring a row in degrees previously changed the live graph angle. Restore now leaves a radian graph in radians. An explicit change in Settings still updates both.

The [recall test](../../scripts/function-recall-qa.mjs) uses a graph returning 22 at X = 1. After editing the graph, restoring the row gives 22, correcting the earlier input to X = 2 gives 97 with the stored graph and recalculating against the edited graph gives 11. A live sine check at 1 radian still gives 0.8414709848078965. Twelve language runs covered the operation, clipboard and CSV. Twelve layouts covered the History control.

On this tree `node scripts/manual-qa.mjs` checked 44 chapters in each of 12 languages, 696 screenshots, 2,052 anchors and 3,264 links. Browser boot, Settings, Date, Units, safety, security, Windows tray and desktop stress checks passed. A clean Windows checkout ran `node scripts/math-stress-qa.mjs --v3-sprint` with 96/96 references, 547/547 engine cases, 547/547 native and WASM matches, 645/645 interface observations, 49/49 additional engine checks and 4/4 additional interface checks. `node scripts/professional-reference.mjs --integrals --tails --ui` ran 718 checks. All 126 preferred answers matched, while [two secondary binary64 comparisons](PROFESSIONAL_REFERENCE_CHECKS.md) remain outside the raw target. Three interrupted offline updates retained the test result. Independent review, package checks and physical hardware comparisons remain open.

## E-134 · Document the previous opening and graph review

[c6dd91a](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/c6dd91a2c46e5fa3c528d94defa6caa3b2dac736) · Tree `3effea5ba19c3792aafae8109e1ff6ef56bc9e54` · [Run 49739017135](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49739017135) passed on Windows and Ubuntu.

Recorded the opening and History checks through E-133. Explained the difference between restoring an answer and evaluating against edited graph functions.

## E-135 · Recover history with unreadable warnings

[86c0649](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/86c06494726651dafb08c7fce14bdc1f2480ea18) · Tree `f5d92eb39f51eff429668e850955073413fdcd69` · [Run 49745635648](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49745635648) passed on Windows and Ubuntu after a retry. The first Ubuntu attempt stopped at a package index HTTP 403.

A malformed warning on a saved calculation could prevent Scientific from opening. A plain string remains readable. An incomplete list keeps its readable warnings and adds a localized caution. Displaying the warning leaves the stored record intact.

Eight profile checks included an older warning and a 4,000-row workspace. Additional served and standalone runs exercised five warning shapes in all 12 languages, including display, copy and restore. Deliberately altered records establish the consequence of malformed data. The source of such data in a real profile is unknown.

## E-136 · Show progress before layout

[f982f07](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/f982f075c5baa911af13b763052cd72d5b342322) · Tree `540ec00be874252b9a8a4ec267b9f7fff1b32490` · [Run 49756998313](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49756998313) passed on Windows and Ubuntu.

After half a second the opening card has a chance to show the final status before layout. A 120 ms timer lets work continue if the browser withholds the next frame. Scientific begins loading the selected finish in parallel and budgets up to 40 ms for decoding. Standard, forced colors and standalone HTML skip this extra request.

The final progress step was visible in nine of nine throttled observations, up from zero of nine. Twelve further recordings checked different finishes, stale settings, forced colors, failed requests and delayed image delivery. The first key worked before the delayed image arrived. A busy main thread can delay timers. A web page needs its first response before it can show anything.

## E-137 · Copy a calculation and protect menu input

[3cab4c6](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/3cab4c66b3b05c76fbb582234209a2634fd5c758) · Tree `75d5b5bf723f7b79240a25ce87dbcde1efef0af9` · [Run 49782938946](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49782938946) passed on Windows and Ubuntu.

In Calculate, SHIFT followed by ×10ˣ copies the expression with its visible answer or error. SHIFT followed by the decimal key pastes the expression. The last item in CATALOG exposes the saved text when the host declines a clipboard write. The buffer holds at most 4,096 characters. Six shifted keys previously changed a draft behind a menu in 36 of 42 private checks. Four repeat groups protected it in all 168 attempts.

The 48 served and standalone scenarios covered all languages at normal and enlarged scale using an isolated clipboard. A Windows tray exercise once observed an extra character during a simulated conflict. A repeat on the same executable passed. Keep this case in the native review.

## E-138 · Group fractions entered from the keypad

[2f9147f](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/2f9147f539d6724faf5de3808a329162dbbe2b9e) · Tree `a7a4aad30b19a76a3cb1422a6b01c36d535f58e4` · [Run 49795728684](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49795728684) passed on Ubuntu and on a Windows retry. See E-139 for the timing investigation.

The fraction key now groups the numerator and denominator. With SHIFT, the three boxes make a single mixed number. Dividing 6 by a stacked 2/3 previously gave 1 and now gives 9. Multiplying 3 by a mixed 2¼ gives 27/4. Typed `6/2/3` still divides from left to right. Inspect old records manually because their syntax cannot reveal the intended grouping.

A rational reference checked 409 results from 370 distinct inputs. Twenty-four sessions covered clicks and taps. The revised manual includes a captured mixed fraction in each language. Thirty-six reader layouts and 24 A4 and Letter exports were checked. The 1,768 exported pages included 60 illustrations per book.

## E-139 · Test the shutdown deadline

[00049f1](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/00049f111b074a1be5fdb315ed8022f07d3af237) · Tree `114d16ae781d9f47d65f2d398bea33ce4dbd502f`

A slow Windows job could finish the 900 ms shutdown interval before its next click. Introducing a 1,160 ms test delay reproduced the failure locally. [The power check](../../scripts/instrument-power-qa.mjs) controls the browser clock, checks the signature at 899 ms and expects it to expire at 900 ms. Both early and late mutations were detected. Six additional trials included a delayed test and 4× and 6× emulated CPU slowdown. The shipped shutdown behavior is unchanged. This test first ran on the hosted service with E-140.

## E-140 · Keep long answers visible

[88bdfba](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/88bdfba0f20eb2db1ea88ee43a0fe2f35ffe3e7e) · Tree `9d776b60f333718746d3fca4440dc7072bfa02f5` · [Run 49809125268](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49809125268) passed on Windows and Ubuntu.

An answer could contain the correct digits while some lay outside the LCD. In 198 matched observations, 99 answers were clipped before the change and none after it. The same expressions produced the same values. [The continuation tests](../../scripts/scientific-continuation-qa.mjs) check character bounds and the position of the selected fraction box. A further 2,304 display observations covered 32 examples, three font and size combinations, two browser formats and all twelve languages. These include 504 answers with exponents. A long expression pans separately from the answer.

On the tested tree, `node scripts/manual-qa.mjs` checked 44 chapters per language, 708 images, 2,076 anchors and 3,264 links. Windows tray and desktop stress checks passed. Of 144 observed browser starts and reloads, 36 were offline. Three interrupted updates preserved the test result. No real device timing can be inferred from CPU throttling alone.

A clean Windows checkout ran `node scripts/math-stress-qa.mjs --v3-sprint`. The 96 sprint examples, 547 engine checks, 547 native and WASM pairs, 645 interface observations, 49 further engine checks and four further interface checks passed. The separate `node scripts/professional-reference.mjs --integrals --tails --ui` run included 718 interface observations. All 126 preferred answers matched. The strict legacy field still misses two extreme tails. Of 51 [statistical comparisons](STATISTICAL_REFERENCE_CHECKS.md), 11 still lack sufficient input resolution on the legacy path. The separate decimal run met 45 targets and correctly refused two cases. The two strict legacy commands still fail.

A manual-guided check filled 20 shared slots. Three layouts retained the expressions, enabled states, line styles and colors after editing the last slot in Dynamic Graph and reloading. A separate exercise found that drawing in one app can discard an unfinished draft in the other. Do not count stored-row continuity as draft recovery. Independent review, physical device comparison and release qualification remain open.

## E-141 · Record the fraction and display review

[5de44d3](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/5de44d3561edbc27d01705dec8b353424fd75787) described the revised input keys, full-length answers and remaining graph draft issue through E-140. The next code revision includes these documentation changes.

## E-142 · Preserve unsubmitted graph edits

[2c1fea7](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/2c1fea7d8d60dc3a3ee6c90462eb5cbee9cc568b) · [Ubuntu and Windows passed](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49825698070). In Graph & Table, edit a row without drawing. Draw in Dynamic Graph and return to the first editor. Each editor retains its draft. When edits compete for a row, compare the formula, domain and style before choosing which to keep. EXE submits the edit. The clean Windows checkout repeated 282 observations of graph edits and 708 key observations on desktop, phone and tablet layouts. Separate testing found a domain loss in Dynamic Graph.

## E-143 · Carry the selected relation into each frame

[b8d6992](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/b8d69922cdf1fe2b7a944ca1135a8325b627d331) · [Ubuntu and Windows passed](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49853399541). Domains, inequality shading, references to other rows and the selected region now use the current coefficient. Disabled rows keep their color positions. The clean checkout repeated 168 observations of regions, boundary cases and exports. The development tests included 96 SVG checks. Chapter 23 shows a moving region.

## E-144 · Keep decimal steps and playback in sync

[388b6aa](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/388b6aa6c6ca479ac55f1a055a6aca0c26391f28) · [Ubuntu passed and Windows passed on retry](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49896246675). The first Windows test browser missed its startup deadline. The rerun used the same code. In Dynamic Graph, move from 0 through 0.3 by 0.1. The stop belongs to the sequence. Choose a row or the enabled set, pause, save and inspect the coefficient and trail on return. The clean checkout repeated 369 observations. In the separate development comparison, all 4,542 cases agreed with the reference grid on native and WASM.

The local Windows run of `cargo test --workspace --locked` passed 448 tests. `node scripts/build-wasm.mjs --check-twice` produced identical 2,053,846-byte engines. `node scripts/check-wasm.mjs` included 24,829 golden requests in three time zones, 275,000 seeded requests and 5,120 instrument cases. `node scripts/manual-qa.mjs` checked 44 chapters in 12 languages, 744 screen references, 2,112 anchors and 3,264 links. The local print checks covered 1,821 pages in 24 files across A4 and US Letter. Independent language and device checks remain open.

## E-145 · Uncover the result after restoring History

[af77658](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/af77658bd1c6cc1b50736dbf2139d040f2d47c59) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49906972687). The first Ubuntu attempt timed out during browser startup before the affected checks could run. The History panel could cover a result even after focus moved behind it. A successful restore now dismisses the temporary overlay. A wide panel stays beside the calculator. The [History exercise](../../scripts/history-restore-qa.mjs) runs under `node scripts/settings-qa.mjs` and covers touch, keyboard, Escape, resizing and continuing a calculation.

On Windows, the local tree `44946260655a5414e49c1e651ed924cc60872cf0` passed the 33 Settings browser checks, 72 populated Date results and ten localized input and display groups. Both Windows Mini modes restored a result in a four-window exercise across four languages. The 408 restore observations and 50 cross-tool and recalculation checks used separate test profiles. A clean checkout repeated 113 of these observations. `node scripts/desktop-tray-qa.mjs` and `node scripts/desktop-workflows-qa.mjs --stress` passed on the test binary. Local browser measurements included 144 starts and reloads, 36 of them offline, three interrupted updates and 12 early reader starts. Simulated load does not represent a particular phone or computer.

On the clean checkout, `node scripts/math-stress-qa.mjs --v3-sprint` passed 96 sprint examples, 547 engine comparisons, 645 interface observations, 49 extra engine cases and four extra screen observations. The local `node scripts/professional-reference.mjs --integrals --tails --ui` run included 718 on-screen checks. Keep the two strict binary64 and 11 legacy input-resolution misses visible in the [review index](V3_REVIEW_INDEX.md#findings-to-keep-visible). The Windows development executable has SHA-256 `df7234f0d6a568bbe9aa7424269d8472c88fffeb4ae3ef93864f9b7885d78cf5`. Its web cache is `pcalc-f3a990598eba`. The runtime engine and generated reader bytes remain unchanged from E-144.

## E-146 · Connect review questions to examples

[dc4b9df](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/dc4b9dfe78eec389a04d4cfe35fedcc6b067f7bd) was included in the E-147 push. The [review index](V3_REVIEW_INDEX.md) connects 132 of 199 questions to examples and leaves 52 for review and 15 for future work. Its original baseline linked 269 different cases. The checker accepted the intact report and rejected all twelve altered reports. A passing example establishes only the behavior it exercises.

## E-147 · Recognize a slow test browser

[e60e4db](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/e60e4db34931585e3df1db9eb0f443f723ff6ea8) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49914556140). The test runner waits up to 60 seconds for a complete connection line and stops waiting when the browser exits. A failed start now cleans up its process. Four isolated checks and 16 fresh launches exercised the change. Timings for the first usable calculator screen still use the original thresholds.

## E-148 · Keep very small probabilities through recall

[a1d7f78](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/a1d7f7895d8c193c0b35eba286f69bb24771f3d5) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49976224243). For a Student t distribution with 999 degrees of freedom, the right tail above 100 is about 5.60646 × 10⁻⁵²³. An earlier field rounded it to zero. Distribution and the two-sample t test now retain scaled results. The stored two-sample example with 50,000 observations per group gives about 1.82309 × 10⁻⁴⁸⁴⁸. Recall preserves the value. A probability smaller than the supported range is shown as an upper bound and clears any previous reusable value.

## E-149 · Read the same formula consistently

[6fc5a06](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/6fc5a0695863860e0f216403f4e7cba82589092d) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49995230068). Enter −8 in A1 and `=A1^(1/3)` in B1. Spreadsheet now gives −2, matching Calculate and Recursion. The distinction between an exact fractional power and a rounded decimal matters for a negative base. Checks of implied multiplication and real roots covered 7,007 values and derivatives from 5,005 paired requests, plus 504 interface observations across the twelve languages.

## E-150 · Reconcile all shares of a bill

[8e45a9c](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8e45a9c6721791ad85227a445f7e86c1e4ed0139) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/49999683076). In Tip & Bill Split, three people sharing 10.00 with no tip pay 3.34, 3.33 and 3.33. The summary gives both amounts and the number of people paying each. An independent decimal calculation rounded the total to hundredths and split that integer. The 7,292 comparisons included 6,309 uneven splits and 983 equal splits.

## E-151 · Trace an error to the cell that needs repair

[f7e8a18](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/f7e8a186b75e9efb51e39e1cfe5dc3703f938b74) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50005887846). If A1 contains `=1/0` and B1 contains `=A1+2`, B1 can take the reader to the error in A1 and back again. Changing languages keeps the active edit. History records the result without the temporary navigation link. Both engines returned identical results for 6,000 workbooks with 42,000 cells. Comparing the replies without the added cause confirmed the earlier values and error categories.

## E-152 · Illustrate spreadsheet repair and uneven bills

[652a983](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/652a983c7b21c2363ca1d0fe833a5ea500e37248) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50011641916). The reference shows the failed and repaired sheet and explains how to read a split payment. All twelve languages gained the same illustrations and table layout fixes. The A4 and US Letter exports had 44 chapter destinations and 66 images each. All 5,354 internal links resolved across 1,860 pages.

## E-153 · Preserve a small term between large offsets

[8317177](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/83171772bd40030cee9bc12c2f36c33d5eb90c9c) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50015297586). Near the origin, the graph of `(1e20+x)-1e20` had a flat zero line. The corrected plot follows x, with a slope of 1. Both engines agreed even when the old answer was wrong. Against independent expectations 3,852 of 4,824 targeted stress cases failed before the fix. All 4,824 passed afterwards. The test deliberately overrepresents extreme offsets.

## E-154 · Inspect one cycle

[3dd7834](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/3dd7834c34646a8d3fc473ff5673e531649b6ba0) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50025019644). In radian mode, `sin(1024*pi*x)` on [0, 1] completes 512 cycles. Its signed area is zero and its absolute area is 2/π. When there are too few samples to draw the curve, Graph & Table shows the range of a supported wave. The reader can inspect a single cycle, then return to the original bounds and area. The illustrated guide includes both views.

The new integration method handles a bounded sine or cosine with a linear phase and an optional constant offset, subject to explicit scale and period limits. It does not claim an adaptive error estimate. The targeted check compared 242 cases against high-precision quadrature, with the same answers from native and WebAssembly. It also covered 1,338 interface observations across 36 layouts. The first US Letter export left the final links by themselves in Russian.

## E-155 · Keep About together in print

In the Russian US Letter edition, the last page contained only links to related chapters. The printable reader now keeps the credits and their links together whenever the article fits on a page. The [navigation check](../../scripts/manual-navigation-qa.mjs) also inspects print styling.

The 24 new PDF exports covered 1,873 pages in A4 and US Letter. All 5,354 internal links resolved. Each edition had 68 images and 44 chapter destinations. Scanning the extracted text found no page with fewer than three body lines or repeated text across a page break. The browser check counted 804 screenshots, 2,196 anchors and 3,300 link observations. In a separate 36-layout check, closing the enlarged cycle picture returned focus to its button. The local Windows development build opened the reference in all twelve languages, restored both Minis and exited the tray cleanly.

[8c57c1b](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8c57c1ba694b14d62344806ac03aaef0a3afe303) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50027753438) confirmed both hosted jobs for the print fix.

## E-156 · Read pasted exponents and distinguish powers

[b997be6](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/b997be6056ceb8638e913a5026c145fdb833e313) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50033087469). The minus in `1e−3` now belongs to the exponent in Calculate, Graph, Recursion and Spreadsheet. Display and speech preserve the grouping in powers. The comparison covered 3,120 numerical cases and 30,285 graph positions.

## E-157 · Distinguish a pole from an integrable endpoint

[5c76a75](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/5c76a75a7ebcb345697e2014718a824f7a96048d) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50042209826). A small multiplier could conceal an undefined interior point. Inspect the expression before sampling. For an integral such as `1/sqrt(1−x)` on [0, 1], the improper method preserves the distance from the upper endpoint. The method switch carries the formula and bounds and waits for evaluation. The comparison covered 5,912 cases. Finite sampling cannot establish convergence for arbitrary inputs.

## E-158 · Carry list answers through calculation, storage and recall

[7ab4308](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/7ab43085db1188d7468998431d1ce0a5cba73f63) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50058919678). Calculate applies 26 functions and preserves an exact scalar exponent for list powers. The review caught small negative angles collapsing to zero, fractional indices selecting an unintended row, stale scalar formatting of a list and an export button that moved during a click. Both engines agreed on 804 extra requests covering 29,023 checked values and 156 refusals. See the [API tests](../../crates/pcalc-api/tests/worksheet_functions.rs) and [worksheet checks](../../scripts/worksheet-view-qa.mjs).

**Correction to the commit message.** The 273 tests before the commit came from `cargo test --locked -p pcalc-api -p calc-core -p calc-num`. The separate `cargo test --workspace --locked` on the clean Windows checkout passed 491 tests with zero ignored. Native workspace and WASM lint, the date fixture check and both hosted jobs passed.

## E-159 · Preserve small percentage changes

Compared against 7ab4308. The wire check sent 47,648 requests to native and WASM. Their replies matched byte for byte. The 1,825 inherited change examples and 15,683 browser number pairs kept the earlier replies. An independent 34-digit decimal calculation checked 15,683 quoted pairs and 14,450 pairs with extra integer digits. Among those intentionally difficult cases, 4,989 had previously collapsed to zero.

The [wire examples](../../crates/pcalc-api/tests/percentage_change.rs) distinguish a browser number, a supplied integer token and quoted input. The [interface checks](../../scripts/percentage-qa.mjs) cover the signed clipboard result, working steps, original inputs after reload and partial gauge segments. Quoting both values remains the reliable method for preserving a caller's own digits.

[8b448f6](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/8b448f6f4b35aeca18c9a33240784a3c557c57d6) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50067797080) passed both hosted jobs for signed percentage changes.

## E-160 · Preserve sample differences and the area in both tails

Compared against 8b448f6. Moving the sample and its null by 10¹⁶ changed a two-sided p-value from about 0.03047 to 0.07960. At 10²⁰ the browser rejected the same test. The new [mean tests](../../crates/pcalc-api/tests/decimal_inference.rs) cover shifted lists and summaries, zero frequencies, refusal and ordering of narrow intervals. The [reference comparison](STATISTICAL_REFERENCE_CHECKS.md#decimal-mean-tests-and-confidence-intervals) passed 1,422 requests and 17,660 checks. Changing the probability, collapsing the bounds and accepting an invalid sample in a copy of the observations triggered all three negative controls.

The area of the two shaded tails for the sample 0, 2 and null 0 occupied 76.12% of the drawn curve while the result said 50%. Both calculator surfaces now draw 50.003% in that comparison. The horizontal scale compresses long tails, the height accounts for the scale change and zero is an actual sample. The [browser test](../../scripts/plot-tail-qa.mjs) checks the filled areas independently.

History used to restore a 512-character preview. A Statistics snapshot now keeps the complete result, a working line per quantity or note, and the fields needed for recalculation. A matching two-line trace can supply the end of older clipped results. Existing stored documents stay intact. A native copy check also exposed a duplicated English warning alongside the translated result. The [interface checks](../../scripts/decimal-statistics-qa.mjs) compare the copied text with the restored text and check the precision disclosure. Only the text passed to the clipboard interface is captured.

The two new illustrations per language bring the total to 864 screen captures plus a keypad in each reference. The 24 A4 and US Letter review documents cover 1,959 pages. The print check found all 44 chapter destinations, all 73 expected images per document and no unresolved internal links. This comparison leaves the raw binary64 cases and the independent release reviews open.

[e9c3d90](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/e9c3d90f740c40bd8dcb44106c0fcfe15751611c) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50082870703) passed both hosted jobs for the mean-test and interval changes.

## E-161 · Preserve group identity and check counts before rounding

Compared against e9c3d90. Replacing A codes 1, 2 and 3 with three adjacent integers starting at 10¹⁶ merged two groups in the browser. The ordinary one-way test changed from F = 100 to about 11.32. The two-way example changed from F = 1201 to about 5.25. The [decimal column tests](../../crates/pcalc-api/tests/decimal_statistics.rs) first failed on the old API, then passed with ordered decimal grouping. Numeric columns keep their earlier response types.

The [independent reference](STATISTICAL_REFERENCE_CHECKS.md#decimal-group-labels-and-whole-counts) covered 1,020 requests and 19,170 comparisons. All 816 renamings preserved the results outside the interaction grid, with the grid checked separately. The first comparison flagged 168 differences in trailing zeroes on expected labels. Exact decimal comparison confirmed equality. The repeatable checker removes redundant fractional zeroes from the expected labels only. It also detects a one-digit collision, interchanged cell means and a changed probability. The raw requests and calculated observations stayed unchanged.

A binary list ending in 1.00000000000000001 previously gave an estimate of 0.5 for the four observations 0, 1, 0 and that final entry. Regression weights and observed chi-square counts had similar failures. The [browser scenarios](../../scripts/discrete-statistics-qa.mjs) exercise both refusal and correction. An initial multilingual run exposed stale warnings during correction. The regression now checks both calculator views while editing and the recomputed result. The interaction graph uses marker shapes and a selectable legend, with full group names retained in the table.

The guide has 73 screen captures per language, 876 in all, plus the keypad in each edition. Across A4 and US Letter the 24 review files had 1,995 pages, 44 chapter destinations and 74 images per file, with no broken internal links. The raw reference exclusions and independent release checks remain open.

[06ef4b9](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/06ef4b99029a28fa599426b2de6642d34fec8cbe) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50093760176) passed on Windows and Ubuntu.

## E-162 · Put the standard deviation first without changing saved draws

The [fx-CG100 v2.20 command reference](https://support.casio.com/global/en/calc/manual/fx-CG100_1AUGRAPHv220_en/BONDSYppplcdpd.html) puts the standard deviation before the mean. The earlier calculator refused `RanNorm#(1,0)` and accepted `RanNorm#(0,1)`. The more dangerous case was `RanNorm#(8,68,3)`. Both numbers pass the range checks. The earlier calculator drew around 8 with a spread of 68. The corrected one draws around 68 with a spread of 8.

Calculate and the Statistics list editor identify the arguments at entry. A successful draw has a sampling note. Invalid input gives an error. The worksheet keeps the note once on screen and includes it on each applicable button for a reader navigating row by row. Long decimals use the column width. Copy precedes the extended explanation on a phone.

Earlier saved expressions, including unfinished drafts, reopen with `NormAvg#`. Both names have the same length. Keeping arguments in place protects selections and the evaluation order of nested draws. A test opened five real preview rows, including a list assignment and a draw inside another draw. Correcting an earlier entry preserved every saved value and random state. History found the same entry under both names. Plain text from another build has no order marker.

In a separate comparison, 1,090 outputs from the browser agreed with a 100-digit evaluation of the same transform. The largest absolute difference divided by the largest magnitude among the reference result, mean and deviation was below 2.21 × 10⁻³³. All continuation states matched. A list with 999 entries survived reload. Zero, 1,000 and a value just above one failed the integer range check without advancing the state. These checks establish examples for PCT's generator. They do not certify a distribution or reproduce the hardware sequence.

The 12 guides place both examples under the command table. In the first English proof, a line ended between a function name and its arguments. The final 24 A4 and US Letter editions keep both spellings on the same page as the command row, including in Arabic. The 1,997 pages had 44 chapter destinations and 74 images in each edition. Numbered sequences still require separate verification.

[97acbfc](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/97acbfcbccbf8a1888521e34bbc47779a37ddbc1) · [Hosted checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50103157534) passed on Windows and Ubuntu.

## E-163 · Continue numbered draws through lists and worksheet edits

The earlier worksheet rejected `Ran# 1` and `RanList#(3,1)`. A number in parentheses already set a seed. The [device command reference](https://support.casio.com/global/en/calc/manual/fx-CG100_1AUGRAPHv220_en/BONDSYppplcdpd.html) distinguishes a numbered series and its reset. PCT now supports these controls while retaining the earlier seed syntax. PCT's actual numbers differ from those of the device.

A scalar and a list use the same starting rule. Selecting a different series starts it afresh. Reset keeps both answer memories. A correction replays dependent rows from their saved inputs. Tests changed a count from two to four and followed the resulting change in a later scalar. Another correction caused division by zero after a series change and left the original worksheet intact. Statistics list fills run independently.

A separate integer implementation checked 63,567 values in 517 requests including 13 refusals. Native and WebAssembly responses matched byte for byte. The comparison included all nine series, 999 draws at once, positions above the largest safe JavaScript integer and the last possible batch before overflow. The [reviewer guide](../REVIEWER_GUIDE.md) lists the commands.

At 150% text on a 390-pixel phone, the row label column took 115 pixels of a 307-pixel table. A compact heading frees space for the value while keeping the translated heading for assistive technology. A line break near the middle preserves the copied number. A separate Arabic check found the browser drawing the number and # to the left of Ran even though the text matched. The worksheet and History now isolate the command. All 24 A4 and US Letter manuals include the command examples. Physical device comparison and independent review remain open.

[The numbered command build](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/ac016d44833bdf79e9b3a21a3776d7c4ba1e5196) passed [Windows and Ubuntu checks](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50114269759).

## E-164 · Preserve very small results in Calculate and Distribution

Calculate read the rounded numeric field even when the operation returned a separate exponent. A normal cumulative probability at −40 standard deviations therefore became zero. Its logarithm failed. The result now remains usable in an expression, in Ans and in the worksheet. At the lower limit, a bound is reported and the last good answer is retained. A check of character positions found the less-than sign and exponent out of order in Arabic. Both the message and Distribution now isolate the mathematical part.

Forward normal queries subtract the decimal mean before conversion to binary64. The old calculation of `normalCdf(1.0000000000000001,1,1e-16)` gave 0.5. The corrected result starts with 0.841344746. Density and binomial tails carry an exponent where an ordinary float loses significant digits. The app checks written trial counts and probability endpoints before rounding.

The independent [comparison](../../scripts/distribution-precision-reference.mjs) covers 1,258 requests. It checks exact integer ratios for dyadic binomial examples and standard normal references for 18 decimal offsets. The public [API tests](../../crates/pcalc-api/tests/distribution_precision.rs) include exact zero, a strict bound and a difference that would overflow before division. [Browser verification](../../scripts/distribution-precision-qa.mjs) passed on the served and single-file calculators in all twelve languages. Further details and limitations are in the [reviewer guide](../REVIEWER_GUIDE.md). The two original 38σ numeric comparisons and the eleven statistical differences in pre-rounded inputs remain recorded.

The 999-value sine list exposed a discrepancy between the LCD and History. The worksheet, recorded steps, result card and calculator now use the same saved approximation marker. A literal list keeps its equals sign. Copy still returns the complete list without any marker. [The regression check](../../scripts/worksheet-view-qa.mjs) covers the two signs, copy, reload, correction and recovery at the session limit.

The next release target is 3.0 Beta 1. Keep a complete change record from 2.3.0 and establish a consistent installation identity for future updates.

## E-165 · Prepare the 3.0 Beta 1 upgrade baseline

[Windows and Ubuntu](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/50124604023) passed for [the last calculation change](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/edd734c9bc34d31b36c335ac0cc25ae6131c4202). The release identity is `3.0.0-beta.1`. The Windows installers use separate numeric package versions. Debian uses a tilde so its beta sorts before the final build. A disposable upgrade fixture exercises both installers and portable replacement. The fixture is excluded from distribution.

A browser update rehearsal used the new release and a synthetic successor at the same project URL. Desktop and phone-sized profiles kept a saved result, note and very small probability through offline reopening. The nine theme and icon combinations resolved to one installation identity. Hardware installation remains a separate check.

The [release notes](../RELEASE_NOTES_v3.0.0-beta.1.md) cover the changes since 2.3.0. The [capture record](../../docs/beta-1/captures.json) identifies 24 original screenshots. [Pages packaging](../../scripts/build-showcase.mjs) stages the gallery separately from the 63 application assets. The [showcase check](../../scripts/check-showcase.mjs) exercised the finish and zoom controls at four viewport sizes. It also checked six examples, six workspace launches and eight manual links. The [release workflow](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/workflows/release.yml) records package results by commit.

## E-166 · Check keypad routing, rounding and calendar recovery

The first group on 30 December covers CSV downloads (`e1e6689`), test order (`b0e25bf`), Database (`a1e4437`), weekend configuration (`dd83128`), Calculate rounding (`a05c61a`) and calendar order and focus (`dcdd069`, `c551ccb`). The individual commits specify the source revisions and commands.

- The Database checks exercised 60 scenarios each in Chromium, Firefox and WebKit. Eight cases also ran in the integrated Settings check. The focused tests covered input routing and unfinished edits.
- A decimal reference generated 1,281 rounding cases for 2,562 WebAssembly comparisons. A separate browser run exercised 23 key sequences. Both hosted jobs now build the engine before running the JavaScript tests.
- The seven-day week checks passed 46 of 46 cases. Calendar navigation passed all 45 Chromium cases, including 22 that failed before the fix. A separate delayed-reply check exercised the order of weekend changes on all three browser engines.

These are local results on the respective changes. Review [current hosted jobs](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions) by commit. Recheck Matrix, Date history, large imports and numerical edge cases on their own revisions.

## E-167 · Verify recall, recalculation and offline updates

The second group covers Date responses (`82193de`), Matrix drafts and navigation (`d30c45d`, `a096ae5`), Calculate distribution functions (`813d34a`, `5d8cd88`), saved text and distinct questions (`9e50683`, `ffa6216`), Percentage recall (`4b3f2e3`) and transfer to Spreadsheet (`7e236e5`).

- The distribution check on tree `7dd00c4` covered 525 reference examples and 2,106 comparisons around 702 discrete jumps. The combined run through the first Spreadsheet transfer change passed 282 Node tests with the engine required. These counts cover different checks.
- [Both hosted jobs on 7e236e5](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/52758663285) stopped at Equation replay. The new answer was saved, consuming its parent link. The drawer then remained over Edit. Commit `a553ba4` gives the latest restore its own identity. Chromium and WebKit passed the solver and History checks in English, Arabic and Japanese, including a visible, usable Edit control and a linked child row.
- The offline simulation on a parallel branch sometimes inherited an installed worker from a previous test. Forcing a new server to reuse the same port reproduced this. The same exercise passed after `a8aa0e9` isolated the browser profile, with two tabs, incomplete updates, cache repair, offline reopening and a preserved draft. This is test isolation. It does not establish an upgrade on a physical phone.
- All 43 Settings groups passed on the local web build with the corrected drawer. The manual in `b10de96` explains saved result previews in all 12 editions. Generation and a separate rebuild check matched across 44 chapters. Assess translation quality separately.

Both Ubuntu and Windows passed [the hosted rerun on a8aa0e9](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/52848818584). The 52 review questions and 68 keypad scenarios retain their own evidence and scope.

## E-168 · Preserve weighted statistics, clipboard values and large restores

- The [browser recovery record](RECOVERY_REVIEW_2026_12_30.md) links the findings from `609270e` and checks from `a7d5ff9` to UX-03 through UX-07 and UX-20. Integrated `3a73cfe` adds five hosted storage cases. A matching local build passed the five cases, 282 Node tests with no skips, web checks, Date response ordering and Percentage in twelve languages. Track [the two hosted jobs](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions/runs/52852448231) separately.
- `beaac56` uses the weighted products from `3ff2cde`. On that source the two optimized builds were identical. All parity checks and 550 scientific reference cases passed. A separate native run compared 8,636 pairs against rational calculations with decimal square roots. The integrated branch passed seven weighted and nine line-fit tests. See [the WebAssembly cases](../../scripts/weighted-range.test.mjs) for directly reproducible small cases. Work on the precision and cost of fitting lines is separate.
- On the previous build, copying 1.625 from Units or English Standard into German Units and converting kilometres to metres produced 1,625,000 instead of 1,625. `6652e5b` and `4eb4ce5` preserve the quantity by adding a zero only to ambiguous ordinary clipboard text. The [number tests](../../scripts/units-copy.test.mjs) checked 28 values across all 144 language pairs. Chromium, Firefox and WebKit passed both [button paths](../../scripts/unit-transfers-qa.mjs), including Units in all 12 languages. The test captures the browser write in a fresh profile. Physical device paste and assistive technology checks remain open.

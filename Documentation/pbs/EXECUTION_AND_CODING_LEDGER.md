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

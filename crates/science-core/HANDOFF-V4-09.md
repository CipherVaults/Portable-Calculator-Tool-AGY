# V4-09 handoff: science engine (units, uncertainty, sweeps, Monte Carlo)

Copyright 2026 Ahmed Emara. Apache-2.0.

This branch adds two new, self-contained engine crates and nothing else of substance:

- `crates/science-core`: unit-aware quantities, a small model language, first-order
  uncertainty with correlated inputs, the nonlinearity check, and parameter sweeps.
- `crates/science-mc`: a seeded, bounded Monte Carlo check of an uncertainty result.

They are pure Rust (`#![forbid(unsafe_code)]`, no I/O, clock, locale or network), so they
run the same in the web/phone build (WASM) and the desktop build. Nothing here is a
desktop-only feature. They are not wired into the UI, the command registry or receipts yet.

## Handoff block

1. **Engine & Branch:** Duet (Claude, cloud thread), branch `duet/v4-science-uncertainty`.
   Push-only backup; no pull request until v3.0.0 closes on `dev` and Ahmed says go.
2. **Base SHA:** `c5cb56d217a1b2089836f41472d293d62b10b6d6` (`dev`).
3. **Owned Globs:** `crates/science-core/**`, `crates/science-mc/**`.
   Shared files touched, smallest change: root `Cargo.toml` (two workspace member lines,
   `"crates/science-core",` and `"crates/science-mc",`) and `Cargo.lock` (two new package
   entries; no new third-party packages: `libm` and `serde` were already locked).
   Not touched: `crates/calc-core/**`, `crates/graph-core/**` (math-fix lane), command
   registry and receipts (V4-01/02, Codex), `web/**`, `src-tauri/capabilities/**`, CSP,
   `scripts/safety-eval.mjs`, `LICENSE`, `SECURITY.md`, `Documentation/pbs/**`.
4. **Requirement IDs:** V4-09. rev02 acceptance: A4-048, A4-049, A4-050, A4-051, A4-058
   (exponent and domain parts), A4-060 (SI unit part only; no CODATA constants in this
   lane), A4-068, A4-069, A4-070, A4-071, A4-072. Standards: STD-03, STD-06, SA3-05.
   Example vectors: SA-EX-01, 02, 03, 06, 07, 08, 09. Track-b vectors: Q-*, U-LIN-01..06,
   U-UNIT-01, U-EXP-01, U-INV-01..08, U-NL-01..04, S-GRID-01..06, S-ORDER-01, S-RUN-01/02,
   RNG vectors.
5. **Exact Verified Commands + Counts + OS** (Linux 6.18, rustc 1.99.1, on the tip that
   adds this file; the code it describes is unchanged from `cd77436`):
   - `cargo test -p science-core -p science-mc`: 54 passed, 0 failed (debug).
   - `cargo test --release -p science-core -p science-mc`: 54 passed, 0 failed.
   - `cargo clippy -p science-core -p science-mc --all-targets -- -D warnings`: clean.
   - `cargo clippy -p science-core -p science-mc --target wasm32-unknown-unknown -- -D warnings`: clean.
   - `cargo fmt --check -p science-core -p science-mc`: clean.
   - `node scripts/check-unicode.mjs`, `check-versions.mjs`, `check-unsafe.mjs`: pass.
   - Not run: Windows, macOS, the repo's full workspace test, CI (CI does not run on
     `duet/*` pushes).
6. **Open Risks / Next Owner:** see "Not done and open risks" below. Next owner for
   wiring: V4-02 receipts (Codex) for result fields, V4-04 jobs for running sweeps and
   Monte Carlo off the UI thread, then UI.

## What the engine does

- **Quantities:** exact decimal values with SI units and prefixes. Adding metres to
  seconds is refused. Absolute temperatures and temperature differences are kept apart:
  two absolute temperatures cannot be added, absolute minus absolute is a difference, and
  degC/degF absolutes cannot be scaled. A temperature whose kind is lost through
  multiplication or division is refused where the kind matters (`temperature_kind_unknown`).
  1 km is exactly 1000 m (SA-EX-01).
- **Uncertainty (first order, GUM):** sensitivities by exact Taylor jets, `u_y^2 = J Σ Jᵀ`
  with a correlation or covariance matrix. Matrices are checked exactly (LDLᵀ over
  rationals); invalid ones are refused and never repaired. With two or more inputs the
  caller must state the correlation (`identity` if independent): `missing_correlation`.
- **Nonlinearity check:** the GUM second-order term, checked on both sides. It is a
  non-blocking warning at `|ratio| > 0.05`, adjustable from 0.001 to 0.5. A non-positive
  second-order total gives `inconclusive`.
- **Sweeps:** linear, log10 and list grids, up to 3 axes and 100,000 points; more is
  refused, never truncated. Failing rows are kept with their error.
- **Monte Carlo:** xoshiro256** seeded through SplitMix64, Box-Muller normals, correlated
  draws. Default 50,000 draws, 1,000 to 1,000,000 allowed. Cancellable.
- **Every result says how it was made:** unit table id, version, source and digest;
  `numericalRounding` (kept apart from the measurement uncertainty); Monte Carlo records
  the generator and version, each input's distribution, the correlation used, the
  invalid-draw policy, a two-halves convergence check, `coverageInterval: null` and
  `exact: false`.

## How it was checked

- Expected values come from independent generators (the track-b Python reference with
  exact fractions and mpmath; the rev02 example vectors; Python's `decimal` module for a
  few hand cases), never from this code.
- `tests/units_crosscheck.rs` checks every unit factor against the existing `units-core`.
- `tests/rev02_assurance.rs` pins the unit table digest
  (`fnv1a64:c8cfe728a571a729`, version `1`): changing any unit, factor, offset or kind
  fails the test until the version is bumped and the digest updated.
- An independent math review (separate agent) found 2 serious and 10 smaller issues;
  9 are fixed with regression tests in `tests/review_regressions.rs`, 3 are listed below.
- Monte Carlo statistics are tested with z = 5 bands built from exact moments; the RNG
  matches the published reference outputs bit for bit.

## Not done and open risks

1. **Rounding of elementary functions (review finding 3):** `sin`, `exp`, `ln`, etc. run on
   34-digit arguments, so a result can be off in the last digit or two. It is labelled
   `elementary_functions_at_34_digits`, never called exact. Fix: evaluate on more digits
   and round once.
2. **Log10 grid points** are not always correctly rounded in the last digit (exact where
   the point is a power of ten). Documented in `sweep.rs`.
3. **Variance overflow (finding 10):** `exp(23000)`-sized models can be refused because
   the variance overflows Decimal34 even though the standard uncertainty would fit.
4. **Over-cautious refusals (finding 12):** `x^1.5` at `x = 0`, and `x^(e/e)` for negative
   `x`, are refused rather than evaluated.
5. **Track-b vector defect U-LIN-06:** the generator's `mp_to_fraction` drops the sign of
   negative values, so dy/dT is listed as positive. The test checks magnitude and sign
   separately. Fix in `track-b/lane2-science-uncertainty/reference/gen_lane2_vectors.py`.
6. **`scripts/check-unsafe.mjs`** does not list the two new crates in `PURE_CRATES`; the
   crates' own `engine_purity` tests cover the same rules. Adding two lines there is a
   shared-file change left to the repo owner.
7. **Schemas:** `track-b/.../schemas/uncertainty_result.schema.json` predates the build
   and lacks the new fields (it carries a `$comment` saying so). Regenerate it from the
   implementation before V4-02 receipts depend on it. Request and sweep schemas were
   updated to the adopted caps.
8. **Open owner questions:** whether `missing_correlation` should stay an error or the UI
   should send `identity` from an "inputs independent" switch; whether temperatures should
   also support ratio-scale use of absolute kelvin (for example `T1/T2`) beyond today's
   rules.
9. **Not wired:** no UI, no receipt fields, no job runner, no translations of the error
   messages into the 12 locales.
10. **No coverage probability is claimed anywhere** (`coverageClaim` and
    `coverageInterval` are null). This is deliberate and should stay until a method that
    supports it is added and reviewed.

## Commits on this branch

- `f85031c` Add exact science engine: units, uncertainty and sweeps
- `e49a9e7` Add a seeded, bounded Monte Carlo check for uncertainty results
- `3c05f51` Fix the math review findings in the science engine
- `1cbc8d0` Record how each science result was made, and add rev02 examples
- `cd77436` Allow big powers that fit, and follow the adopted sweep cap
- (this file) Add the V4-09 handoff notes

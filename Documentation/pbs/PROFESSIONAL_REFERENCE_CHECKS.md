# Professional reference checks

These synthetic problems test calculator behavior in five settings. All
data is fictional. The scores describe these examples only. They confer
no professional qualification, safety approval or independent certification.

## How to reproduce the review

Use the repository's Rust and Node toolchains, the locked dependencies in
`scripts`, Python 3.10 or newer with mpmath 1.3.0, and a local Chromium
browser for the optional on-screen run. Set `PYTHON` when the interpreter
is outside the normal search path. Run from the checkout root.

```sh
node scripts/build-wasm.mjs --check-twice
node scripts/build-web.mjs
node scripts/professional-reference.mjs --tails --ui
node scripts/professional-reference.mjs --strict
```

The default run exercises the native bridge and the same WebAssembly bytes
that power the browser. It rejects missing or unexpected cases, unequal
responses, new misses, unexpected convergence warnings and any failed
comparison on the preferred result. A successful regression run can still
contain the known limitations below. The stricter run also fails on every
unresolved integration estimate or compatibility field outside tolerance.
Keep that outcome visible when assessing readiness.

Use `PCT_MATH_QA_DIR` to preserve runs in separate folders. The default is
`target/math-stress/professional`. In that folder, compare these files.

- `plan.json` records all 126 input requests, reference answers, roles and
  tolerances. The generator checks the registered digest before running the
  engine. The digest covers the expected answers as well as the questions.
- `evidence.json` records response text from each engine, input hashes and
  hashes of the reference code, runner and compiled engines.
- `report.json` records individual field errors and verdicts. Byte equality
  checks transport. The independent comparisons check the mathematics.
  A value may meet its tolerance while its solver remains inconclusive.
- With `--ui`, `ui.json` records 73 additional on-screen problems among the
  existing controls. The UI count is separate from the API count. The UI
  checks use English and do not cover every workflow or platform.
- With `--tails`, `normal-plans.json` and the three results files record
  the more demanding normal-distribution checks. Each group has a separate
  registered digest. The 1,425 comparisons include overlapping cases.

## What gets checked

| Setting | Cases | Examples and independent checks |
| --- | ---: | --- |
| Civil engineering | 20 | Convert drawing and survey units, resolve a grade, compare a quadratic volume to Simpson’s formula and solve nearly dependent observation equations. |
| Economics | 23 | Sum discounted payments at both ends of a period, change compounding schedules and day counts, and factor cash-flow polynomials with repeated or multiple roots. |
| Scientific work | 35 | Compare short normal tails with the complementary error function, count binomial events, shift calibration timestamps and convert physical units. |
| Mathematics | 34 | Preserve small increments, reverse integration limits, compare shifted peaks with their arctangent integrals and evaluate near-singular determinants. |
| Teaching | 14 | Contrast sample and population spread, angle settings and grouping. Reject dependent equations, identify inconsistent equations and solve the corrected system. |

The reference generator uses 110 decimal digits and stores up to 85
significant digits of an answer. These are working precisions for the
reference computation. Product accuracy is assessed separately, using
the limits in the plan. A numeric field passes when the absolute error
is at most the absolute allowance plus the relative allowance times
the magnitude of the expected value. Categorical responses and designated
refusals must match exactly. A short probability has no absolute allowance,
so zero cannot stand in for a tiny nonzero result.

## Initial observations

On the initial development build, 124 of 126 compatibility results met
the targets. Both misses involved the upper tail at 38 standard deviations.
The input is beyond the point where a single binary64 result can meet the
relative target. This remains true even when the nearest value is returned.

After the [normal probability change](STATISTICAL_REFERENCE_CHECKS.md#very-small-normal-probabilities),
the preferred results met all 126 numerical or categorical comparisons.
Both compatibility misses remain visible in `rawMisses`. Of the 126 cases,
121 supplied answers without a convergence warning, two were the expected
refusals and three returned estimates with a warning. In those three
integrals, the peak width was 10⁻¹⁰ and the evaluation budget ran out.
Do not count them as converged. Review `status` and `convergence` alongside
the result and look at the entered expression before relying on it.

The normal supplement compares 1,019 short-tail queries with the
complementary error function, 280 narrow intervals with independent
high-precision integration and 126 cases around powers of ten and the
smallest storable exponent. It checks mantissas at a common exponent,
with a maximum permitted relative error of 10⁻¹⁰. Below the storage range
only a correctly labelled strict bound qualifies. A bound is never counted
as a decimal estimate.

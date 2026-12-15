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
node scripts/professional-reference.mjs --tails --integrals --ui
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
- With `--integrals`, the translated and transformed plans are saved as
  exact JSON bytes. Check their hashes against the two registered digests
  in the runner. Each results file includes both responses and the measured
  error for every row.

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

## Narrow peaks and unresolved areas

The three 10⁻¹⁰ peaks in the original professional plan now converge
and meet their registered targets. In that plan, 124 cases return the
requested results and two refuse the stipulated invalid problems.
All 126 match using the preferred fields. The compatibility score is still
124 of 126. The strict command exits with a failure on both 38-sigma cases.

The finite integral routine uses Gauss–Kronrod quadrature. It locates
potential peaks from translated parts of an expression and checks both
ends of each panel for spikes and dips. Extra precision for a small
difference such as `x - c` helps when `c` is large compared with the
peak width. This does not increase the precision of input literals or
change the binary64 arithmetic tier. At most 32 automatic interior points
supplement the user’s 200 allowed breakpoints. The total budget remains
16,384 function evaluations per adaptive call. Graph can split a range at
crossings and run a separate integration on each segment.

The `--integrals` option checks two more registered plans. It requires
a converged status, a finite result, matching native and WebAssembly
responses, and an absolute error no larger than 10⁻⁹ times one plus
the magnitude of the reference. The target in the solver and this
independent acceptance threshold serve different purposes.

| Plan | Inputs | Analytical reference | Observed maximum evaluations |
| --- | ---: | --- | ---: |
| Translated | 458 | Arctangent, error function, exponential and power integrals with shifts, two peaks, reverse limits and optional breakpoints | 5,236 |
| Transformed | 88 | Gaussian areas after linear, squared, sine and exponential substitutions with the corresponding derivative factor | 2,380 |

Before the change, the first plan had 202 converged answers within
tolerance and 79 outside tolerance marked as converged. The two engines
agreed in every case, including on those errors. On the revised build
all 546 comparisons pass with convergence. These two plans overlap the
types of problems in the professional set. Keep the counts separate.

**What to check when a result is in doubt**

- A component of the expression can round to zero at every sample even
  while the rest of the curve varies. The finite integrator tracks each
  exponential and power separately. This also catches a missed peak
  against a sloping background. The open-endpoint rule refuses cases where
  the transformed samples provide no evidence for such a term.
- With `unresolved_narrow_feature` the returned estimate is inconclusive.
  The LCD withholds the number. Look for discontinuities and specify an
  interior breakpoint at a suspected peak. With `budget_exhausted` an
  estimate is shown with a warning. Split the interval and check each part.
  A reported error estimate is a heuristic. It is never a guaranteed bound.
- Graph refuses an unresolved residual at machine resolution. For example,
  `1/(3*x-1)` on `[0,1]` has a pole at one third. A finite number obtained
  by cancellation across it would be misleading. An ordinary integral
  does not exist there.
- The tests in `crates/pcalc-api/tests/integration_accuracy.rs` and
  `scientific_contracts.rs` cover warnings as well as successful answers.
  Run `node scripts/settings-qa.mjs` for the warning, input recovery and
  revised answer on the LCD and desktop companion. These checks do not
  prove that finite samples will reveal every feature or singularity.

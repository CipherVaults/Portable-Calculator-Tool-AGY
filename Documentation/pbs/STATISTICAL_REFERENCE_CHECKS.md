# Statistical reference checks for v3

A correct calculation on rounded inputs can give an inaccurate answer to the
question someone typed. These tests measure the two effects separately. For
example, an analysis of variance (ANOVA) on the SmLs07 measurements should give
an F statistic of 21. Rounding each measurement to a binary64 number first gives
about 21.000812. Native and WebAssembly can agree on the latter down to the last
byte.

## Repeat the comparison

Use the repository's locked Rust toolchain and WebAssembly build, Node.js and
Python 3.11 or later. The statistical reference calculation uses only the Python
standard library. No network request is made for data at test time.

```text
node scripts/build-wasm.mjs --check-twice
python scripts/statistical-reference.py self-test
node scripts/statistical-reference.mjs
node scripts/statistical-reference.mjs --require-source
```

Set `PYTHON` to choose an interpreter and `PCT_MATH_QA_DIR` to change the
output directory from `target/math-stress`. Save each run separately. Inspect
the three JSON files in its `statistical-reference` directory.

* `plan.json` gives each request, source link, input coverage, comparator,
  printed reference values where available, and tolerances before execution.
* `observations.json` records the response, request size, hashes of the request
  and both responses, and byte comparison. A mismatch retains both responses.
* `review.json` gives the measured errors for each field, the plan and artifact
  hashes, tool versions and platform. Exact parity is required on errors too.

The basic command fails on arithmetic, transport, refusal and new source-field
regressions. It reports known input-resolution misses explicitly. The strict
command fails on **any** missed source target. Keep its outcome alongside the
basic result. The self-test introduces wrong answers, wrong refusals, missing
records, byte mismatches and contradictory envelopes to check the judge.

## Source coverage

The [NIST Statistical Reference Datasets](https://www.itl.nist.gov/div898/strd/)
provide observations and published comparisons. The compact numeric records in
[the fixture](../../scripts/fixtures/statistical-references.json) include the
source URL, row count, number of rows inspected and a subset of printed values.
The scope is limited to the following outputs.

| Family | Data reviewed | Fields compared |
| --- | --- | --- |
| Univariate | All rows of Lew, Lottery, Mavro, Michelso, NumAcc1–4 and PiDigits | Count, mean, population and sample standard deviations |
| Polynomial fits | All rows of Norris and Pontius | Coefficients, residual mean square and R² |
| One-way ANOVA | All rows of AtmWtAg, SiRstv, SmLs01, SmLs04, SmLs05, SmLs07, SmLs08 | Factor and error degrees of freedom, sums of squares, mean squares and F |
| Reconstructed large problems | SmLs03, SmLs06, SmLs09 | Same ANOVA outputs where admitted |
| Analytical control | Balanced 9 × 201 design | Same ANOVA outputs |

For the three 18,009-row series the deterministic pattern was checked against
1,243, 1,070 and 941 source rows respectively. These are **partial** source
checks. The 9 × 201 control was constructed independently and receives no
credit for SmLs02. Reversal and frequency compression check ordering and
weighting. A frequency table for PiDigits tests summary statistics only.
Autocorrelation, regression standard errors, nonlinear fits, p-values and
real-device agreement need separate evidence.

## Decision rules

The [independent reference](../../scripts/statistical-reference.py) uses 82
decimal digits. It evaluates the definitions on both the source decimals and
the exact decimal expansions of each input's binary64 value. The two regression
fits use a small high-precision linear system. Group means and corrected sums of
squares determine ANOVA. Printed values must agree with the source calculation
to relative error 5 × 10⁻¹⁴. That check covers only the fields printed in the
fixture.

* Counts and degrees of freedom must be exact. Other comparisons use absolute
  error divided by the magnitude of the reference, or absolute error at zero.
* The arithmetic limit is 10⁻¹⁰, with 10⁻⁹ for Pontius. The source limit is
  the same except for NumAcc1 (10⁻¹³) and NumAcc4 (10⁻⁸). These are project
  acceptance thresholds. They carry no certification or guarantee of fitness
  for an individual decision.
* A source miss with a passing projected comparison is an input-resolution
  finding. A miss on the projected comparison is an arithmetic failure.
* A raw list of 5,000 PiDigits values exceeds the 4,096-observation summary
  limit. The largest SmLs09 request exceeds the 256 KiB inference limit.
  These cases must return the declared errors without a numerical result.
  A correct refusal counts separately from a correct numerical answer.

## Initial binary64 results

The engine at `a93b820` ran 51 requests under plan
`1c47121a441f9a77c16badd343ab222cc3bf2dd3b2a79879046575e70c89ccc6`.
All 51 pairs matched byte for byte. Of 49 numerical answers, 38 met every
source target. Eleven passed the projected comparison but missed a source
target. The other two requests returned their specified errors. The strict
command failed as intended.

| Input | Affected comparisons | Example |
| --- | --- | --- |
| NumAcc3 | Both standard deviations in three representations | Sample SD 0.1000000000349246 instead of 0.1 |
| SmLs05, SmLs06 | Between-group sum and mean squares in both orders | Small differences around one million |
| SmLs07, SmLs08 | Both sums and mean squares and F in both orders | SmLs08 F ≈ 201.0130041 instead of 201 |

These results describe the numeric API on the recorded build. A different
input path needs its own comparison, including entry and display checks. This
is an internal reproduction of selected published values. It establishes no
NIST endorsement, external audit or certification.

### Decimal entry in Summary and ANOVA

The Statistics summary form, one-way ANOVA (including Welch) and two-way
ANOVA now send the entered responses as canonical decimal strings. Existing
numeric callers keep their binary64 behaviour. This change does not extend
to other inference procedures, regression, or plotting raw chart series.

Each response accepts up to 34 significant digits after leading and trailing
zeros are removed. The engine subtracts the same decimal baseline from every
response before evaluating differences in binary64. For samples of one sign it
chooses the observed endpoint nearest zero. Otherwise it uses zero. A row of
zero frequency has no effect on the choice. The order of entry is immaterial
to the choice. Summary locations and two-way interaction means retain the
original units. The overall computation is approximate. In particular,
sums, sums of squares, quantiles and absolute plot coordinates still have
binary64 limits.

The API accepts `decimalValues` instead of `values` on the corresponding
requests. The two forms are mutually exclusive. For example, submit this
object to `calc.stats`.

```json
{"action":"summary","decimalValues":["1000000000000.3","1000000000000.4","1000000000000.5"]}
```

The sample standard deviation is approximately 0.1. The response reports
`arithmeticTier: mixed`, `inputTreatment: decimal34_centered` and
`exactness: approximate`. If the required coordinates cannot be distinguished
at working precision, the calculator refuses the request. A one-way F test can
still operate on distinct offsets when the absolute values cannot be displayed
separately. Factor labels and frequencies remain numeric.

### Reproduction

```text
cargo test -p pcalc-api --locked --test decimal_statistics
node scripts/statistical-reference.mjs --decimal
node scripts/build-web.mjs
node scripts/decimal-statistics-qa.mjs
node scripts/decimal-statistics-qa.mjs --single
```

The independent decimal plan was frozen before changing the engine. Its
SHA-256 is `bb79fce98e85f12f1054f97cd66742962d7223afb265218940c130035aeda9d5`.
It uses the same source observations, tolerances, orderings and frequency
variants for the affected operations. It omits the four regression requests.
Both numerical comparisons now target the original decimals. A missing
precision label or any missed target fails the command.

With WASM `b6e8a21ab018104a8d37604be835ea3ff9119216cbdb37810614c44da17d7e62`,
45 numerical answers met the targets, both refusals matched and all 47
responses matched native output byte for byte. SmLs07 returned
21.000000000000004 and SmLs08 returned 200.99999999999997. Running the
original 51 numeric requests still exposes the same 11 input-resolution
findings.

The browser test enters measurements through the visible fields, checks a
localized refusal, corrects the data, reads the displayed sample standard
deviation and checks an independently constructed F statistic of 13.5 on
both the LCD and the companion. It also checks the precision explanation in
the selected language. Times in its report include browser automation overhead.
These checks do not measure human response time.

## Very small normal probabilities

For a standard normal variable, the probability above 38 is about
2.885428360069 × 10⁻³¹⁶. Even the nearest binary64 value misses a relative
error goal of 10⁻¹⁰. At 40 the nearest binary64 value is zero. Use the
upper-tail option directly. Subtracting a rounded cumulative probability
from one can give zero much earlier.

The Distribution app and normal tests keep a separate exponent for the
short tail from 37 standard deviations out. When an interval is very narrow
the engine integrates over its width before rounding, including near the
mean. The worksheet can recall a numeric result as `p` from Distribution.
An upper bound has no reusable value. A list with a bound cannot replace a
missing value with zero or silently drop an index.

API clients reading `calc.stats` (normal CDF, survival and interval, including
each row of a batch) or `stats.inference` (normal tests) should check these
fields in order.

1. `normalTail.upperBound` means a positive probability below that decimal
   bound. Display the inequality. Do not substitute the bound for the answer.
2. `normalTail.decimal` is an approximate decimal string such as
   `"3.655893540915e-350"`. Keep it as a decimal or split the mantissa
   and power before arithmetic. Parsing the whole string with a binary64
   parser can lose all of its significant digits.
3. If both are absent, read the ordinary numeric `value` or `p` field. These
   fields remain available for compatibility, including a rounded zero
   for probabilities too small for binary64.

The calculation uses the first eight terms of the
[asymptotic expansion of the complementary error function](https://dlmf.nist.gov/7.12#i)
in the short tail. For a narrow interval it factors out the density at the
nearer endpoint and integrates a local series on a unit interval. It separates
the decimal exponent before exponentiating the mantissa. Inputs and test
statistics still have binary64 precision. The number of digits printed does
not establish an error bound for arbitrary inputs. This treatment covers
normal probabilities, excluding density values and inverse queries.
Other distribution families have their own numerical limits.

Run `cargo test --locked -p pcalc-api --test inference` and, after the
web build, `node scripts/settings-qa.mjs`. The latter checks Distribution
and Statistics on the LCD, the desktop panel, reuse in a second expression
and the disappearance of a stale result when only a bound is available.

## Very small Student’s t probabilities

For two independent samples of 50,000 observations each, with means 1
and 0, sample standard deviations 1 and equal variances assumed, a
two-sided t test of equal means gives about 158.113883 for the statistic
and 99,998 degrees of freedom. Its p-value is about **1.82309 × 10⁻⁴⁸⁴⁸**.
This is a numerical example. The p-value alone does not describe the
practical size of the difference or establish the assumptions.

In Distribution, select `t(ν)`, `P(X > x)`, `ν = 999` and `x = 100`.
The probability is about 5.60646 × 10⁻⁵²³. In Calculate, `p*10^523`
returns about 5.60646. Below the worksheet limit, Distribution clears
the old value of `p`, including when one member of a list is a bound.
The displayed p-value for a test in Statistics goes to History.
It does not replace the Distribution variable.

The normal field rules above also apply to `studentTail` in each
Student t CDF, survival or interval result from `calc.stats` and to
one- and two-sided Student t test results from `stats.inference`.
A positive probability below `1e-9999` has an `upperBound`. A small
positive result within the worksheet range has a `decimal` string when
its natural logarithm is below −690. The legacy numeric field can round
to zero in both cases. An interval whose endpoints are equal has an
exactly zero probability and no extended field. Input and test statistic
rounding remain relevant near a cutoff. These fields do not extend the
range of density, quantile or other distribution queries.

For positive t, use the [Student t right tail](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/TDist.html)
with z = ν/(ν+t²). Evaluate half the regularized incomplete beta in log
space using the [continued fraction](https://dlmf.nist.gov/8.17#E22).
For very short intervals the calculator integrates relative to the density
at the nearer endpoint. When ν is very small, the substitution
t = √ν sinh(y) gives a bounded integral even when both cumulative values
round to 0.5. A ratio that overflows for large t is handled in logarithms.

At the worksheet limit a rounded natural logarithm can lose the distinction
between adjacent inputs. A second calculation evaluates the logarithm
relative to the limit, retaining the low part of each intermediate.
It uses the [logarithm series](https://dlmf.nist.gov/4.6#E4) and the
[shifted log-gamma expansion](https://dlmf.nist.gov/5.11#E8).

After building the web files, run `node scripts/professional-reference.mjs --tails`
with the reference Python environment. The [Student reference generator](../../scripts/student-tail-reference.py)
uses high-precision incomplete beta and a separate change of variables for
large shape parameters. It registers 519 distribution and test cases and
236 cases around the minimum storable probability. Compare native and
WebAssembly responses byte for byte, require the right kind of result,
and compare the coefficients at a common power of ten with relative
tolerance 10⁻¹⁰. Run `node scripts/settings-qa.mjs` for the manual example,
reload, reuse, History and the bound that clears a saved result. These
finite checks provide evidence for the named cases only.

## Decimal mean tests and confidence intervals

A change of origin is a useful check. Start with 1, 2, 3 and 4, test against zero, then add 10¹⁶ to every observation **and** to the hypothesized mean. The two-sided one-sample t test gives the same statistic √15, three degrees of freedom and p ≈ 0.030466291662171 in both cases. Passing the shifted data through binary64 first gave about 0.079605 in the original browser check. That error crosses the common 0.05 threshold. A change of units or origin should preserve the decision whenever the supplied digits support it.

For the formulas, see the NIST handbook on [one-sample Z and t tests](https://www.itl.nist.gov/div898/handbook/prc/section2/prc22.htm), [Welch and pooled two-sample tests](https://www.itl.nist.gov/div898/handbook/eda/section3/eda353.htm) and [reading a two-sided critical value](https://www.itl.nist.gov/div898/handbook/eda/section3/eda3672.htm). Choose pooling only when a common variance is justified. The two-sample mean tests here use independent samples. For paired measurements form the within-pair differences first.

### Repeat the checks

Use the normal workspace build and a Python interpreter with SciPy for the optional comparison. The engine itself has no Python dependency.

```text
cargo test -p pcalc-api --locked --test decimal_inference
node scripts/build-wasm.mjs --check-twice
node scripts/decimal-inference-reference.mjs
node scripts/build-web.mjs
node scripts/decimal-statistics-qa.mjs
node scripts/decimal-statistics-qa.mjs --single
```

The [runner](../../scripts/decimal-inference-reference.mjs) writes the plan before calling the engines, compares each complete reply and saves the numerical fields for scoring. Look under `decimal-inference` in `PCT_MATH_QA_DIR` or `target/math-stress`. Preserve `plan.json`, `observations.json` and `summary.json` with the tested revision. The summary includes the engine hashes, package versions, largest discrepancies and failing cases.

* The input digest is `2988177d8cc7abde7e4fce2c7e0208250b9f40b9c254de9a6f12ff38f3293fc2`. Seed 20261217 fixes 1,240 weighted and 120 summary requests. Another 26 reuse the order, reverse order or frequency representation of observations in the [NIST StRD collection](https://www.itl.nist.gov/div898/strd/). The hypotheses are our own. The remaining 36 cover translations, cancellation, boundaries and 11 expected refusals.
* The [independent calculation](../../scripts/decimal-inference-reference.py) uses Python Decimal at precision 140 for the totals, residuals and contrasts, with SciPy for distribution functions. The relative limits are 2 × 10⁻³³ for returned locations, 3 × 10⁻¹⁵ for sample deviations, 5 × 10⁻¹³ for standard errors, degrees of freedom and test statistics, 5 × 10⁻¹⁰ for critical values and 2 × 10⁻⁹ for probabilities. Expected zeros must be zero. Both interval endpoints must straddle the estimate. Compare each half-width to the reference radius within 6 × 10⁻¹⁰ relative error. A check against the full coordinate alone can miss a collapsed interval.
* The comparison covers 17,660 checks. A second pass deliberately changes a probability, collapses a confidence interval and accepts a bad request in memory. All three errors must be detected. Leave the original observations untouched.
* Browser checks use the rendered calculator and companion. For 0 and 2 against zero, the t statistic is 1 with one degree of freedom. Each shaded tail represents 0.25. The test checks geometric area independently of the displayed probability. Sampling the curve is approximate and the graph has finite extent.

The older binary64 comparison, including any differences against the original source digits, remains a separate measure. These examples establish behavior for specified inputs. They confer no certification or guarantee about other data or the assumptions of a particular study.

## Decimal group labels and whole counts

### Reproduce the two examples

Use Statistics → Tests. For ordinary one-way ANOVA with Welch off, enter A = (1, 1, 2, 2, 3, 3) and Y = (0, 2, 10, 12, 20, 22). The means are 1, 11 and 21. The between-group sum of squares is 400 with 2 degrees of freedom. The within-group sum is 6 with 3 degrees of freedom. Dividing the two mean squares gives **F = 100**, p ≈ 0.00179654.

For two-way ANOVA, retain A, add B = (0, 1, 0, 1, 0, 1) and replace Y with (0, 2, 10, 13, 20, 22). The means at A = 2 are 10 and 13. With one value per cell, the additive fit gives **F = 1201** for A, p ≈ 0.00083195. There is no separate interaction test in this design. The graph connects cell means. Selecting a B series isolates it visually while retaining the other row of the table and the same fitted result.

In each example replace A with the [long decimal identifiers](../SCIENTIFIC_METHODS_AND_LIMITS.md#decimal-group-labels-and-whole-counts). Keep the two responses in each group together. Verify both F values and the order of the groups. Check the full column headers against the short axis labels. Reverse the two factors to put the long names in the row headers of the table. The table should transpose. Sequential sums of squares can depend on factor order in an unbalanced design.

### Independent numerical comparison

Use the Python interpreter in `PYTHON` with NumPy and SciPy supporting `f_oneway(equal_var=False)`. These packages are test dependencies only. The recorded comparison used NumPy 2.5.5 and SciPy 1.18.1.

```text
node scripts/build-wasm.mjs --check-twice
cargo test -p pcalc-api --test decimal_statistics --locked
node scripts/anova-label-reference.mjs
node scripts/build-web.mjs
node scripts/decimal-statistics-qa.mjs
node scripts/decimal-statistics-qa.mjs --single
```

The [generator](../../scripts/anova-label-reference.py) fixes seed 62312026 before it sees an engine answer. The [comparator](../../scripts/anova-label-reference.mjs) checks the request digest, the complete native and WebAssembly responses, and the reference quantities. It writes the plan, observations without density curves and a summary under `anova-labels` inside the math QA output directory. The summary identifies the exact inputs, engine binaries, library versions and largest differences. The input SHA-256 is `8cd55fb8bebc2704aace93c20a4bd298cc7e290e693e7a2e179d231aa0f6c697`.

- Compare 60 ordinary and 60 Welch tests with SciPy on groups of 3 to 11 observations. Each test has 2 to 9 groups.
- Compare 84 complete two-factor layouts, 28 each with one observation per cell, three per cell and varying replication. Use 2 to 6 levels of A and 2 to 5 levels of B. Compute cell averages from exact rational sums. Fit an intercept, then A, then B, then the interaction where replication permits it. Differences of residual sums of squares give sequential effect sums. Divide each effect mean square by the final residual mean square. Use the F survival function for the right tail.
- Repeat each design with numeric ranks, adjacent integers around 10¹⁶, negative 34-digit integers, signed values around zero and decimals separated by 10⁻³⁴. Vary the spelling within a group. The 816 renamings must retain all fields outside the interaction grid exactly. Compare the grid levels and means independently. Degrees of freedom, source names and canonical group labels must match exactly.
- For p use absolute error at most 10⁻¹² + 10⁻⁹ × |reference|. For the remaining approximate quantities use 3 × 10⁻¹⁰ + 10⁻¹⁰ × |reference|. The 1,020 requests yield 19,170 comparisons. The check must also detect a changed p-value, a merged group label and two interchanged cell means in a copy of the observations.

The [interface cases](../../scripts/discrete-statistics-qa.mjs) cover the LCD and companion view, localized decimal punctuation, the linked graph and table, a fractional editor index, fractions mistaken for whole counts and recovery after editing. Verify that a binary list containing `1.00000000000000001` flags the item, that `1.0` works and that fractional expected chi-square counts remain valid. This evidence covers the specified inputs and tolerances. External review and a general error bound are separate questions.

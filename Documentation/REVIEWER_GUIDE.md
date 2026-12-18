# Reviewing PCT 3.0 calculations

Start with the result under review. **Which operation ran, with what inputs and settings, in which build?** Two screens can show the same rounded number while storing different values. Keep the original request, the response with its warnings and a view of the result together. Use synthetic examples if a calculation contains personal or proprietary information.

The offline **Manual → Technical reference** explains Precision and limits, Numerical methods, Standards and sources, and Verification and audit. This document connects those chapters to inspectable files. It defines checks and how to interpret them. A result needs its own dated evidence. PCT makes no claim of certification, external approval or suitability for a particular high-consequence decision.

## Finding the evidence

Find the feature in the [review index](pbs/V3_REVIEW_INDEX.md). It links case IDs to the reports, related checks and a further exercise for each row. Use the [reproduction steps](pbs/V3_REVIEW_INDEX.md#reproduce-the-named-observations) before interpreting a past result on a new build.

| ID | Question | First place to inspect | Further evidence needed |
| --- | --- | --- | --- |
| SA3-01 | Which functions and numerical tiers are in scope? | [Coverage and limits by feature](pbs/V3_CONFORMANCE_MATRIX.md), [method cards](SCIENTIFIC_METHODS_AND_LIMITS.md) | Exact source revision, changes, flags, binary and asset digests |
| SA3-02 | Can the original finding be reproduced in the product? | [Candidate cases](../scripts/math-stress-v3-sprint.mjs), [browser checks](../scripts/math-stress-ui.mjs), [manual answer tests](../scripts/manual-navigation-qa.mjs) | A specific input, route, mode, output and expected result for each finding |
| SA3-03 | What does the numerical method promise? | [Method cards](SCIENTIFIC_METHODS_AND_LIMITS.md), [reference implementation and judge](../scripts/math-stress-oracle.py) | Domain, branch, precision, stopping rule, resource limits, ill-conditioned inputs and failure behavior for the method under review |
| SA3-04 | Do the statistics agree with published data? | [Four StRD fixtures](../scripts/math-stress-v3-sprint.mjs), convention table below | Pinned input digest and field-level scores on each engine |
| SA3-05 | Are units and constants traceable? | [Unit code](../crates/units-core/src/), [database checks](../scripts/math-stress-database.mjs), references STD-03 and STD-04 | Edition, exactness, offset convention, display precision, uncertainty and a catalog diff for any revision |
| SA3-06 | Does a warning survive the user's workflow? | [Interface checks](../scripts/math-stress-ui.mjs), [workspaces](../scripts/math-stress-workspaces.mjs) | Compare LCD, companion, copy, saved history and each available export for the same result. Mark unsupported paths explicitly. |
| SA3-07 | Can a failure lose data or leave a false success? | [Fault tests](../scripts/security-v3-qa.mjs), [store](../crates/pcalc-store/), [settings checks](../scripts/settings-qa.mjs) | Separate observations for real native locks, interrupted writes, recovery, cancellation, storage pressure and each supported OS |
| SA3-08 | Can someone else repeat and assess the checks? | Reproduction steps and record below | Reproducible artifacts, an independent review for consequential findings and a separate release decision |

Start with the matrix to distinguish supported behavior, partial support, deferred work and exclusions. A script named here is a route into the evidence. Its presence does not mean every scenario or platform has passed.

### Matching the reference to the build

The [method cards](SCIENTIFIC_METHODS_AND_LIMITS.md) give a dated baseline. Check the version at the top before using a limit. For example, the earlier 200-row recurrence limit changed to 999 in this implementation. See [the recurrence evaluator](../crates/calc-core/src/recurrence.rs) and the Recursion chapter. A graph table has its own limit.

The in-app manual records menu paths and visible results. The conic cases include both axis orders at a displaced center. Check the equation, inputs and features together. The horizontal parabola regression in [the conic code](../crates/graph-core/src/conic.rs) distinguishes a true zero coordinate from a tiny nonzero offset. Engine parity and correctness of an on-screen label are separate observations.

## Reproduce a calculation

For a small check, open **Scientific → HOME → Distribution**. For a binomial variable with two trials and probability 0.5, the probabilities at 0, 1 and 2 are 0.25, 0.5 and 0.25. The cumulative probability at 0 is **0.25**. The inverse at 0.25 is **0**, the smallest integer whose cumulative probability reaches the requested level. Interpolating between integers would change the question. The request and observed fields for this boundary are recorded under `SA-EX-12`.

Use a clean checkout of the revision that produced the build. Use its [toolchain and build instructions](../README.md), the checked-in locks, Python 3.10 or later with mpmath 1.3 and a local Chromium browser. On Windows run the commands from PowerShell. Keep the engine, browser assets and generated manual from the same checkout.

```text
git rev-parse HEAD
git rev-parse "HEAD^{tree}"
git status --porcelain
rustc -Vv
cargo --version
node --version
python --version
python -c "import mpmath as m; print(m.__version__)"
npm ci --ignore-scripts --prefix scripts
python scripts/math-stress-oracle.py v3-sprint-selfcheck
cargo test --workspace --locked
node scripts/build-wasm.mjs --check-twice
node scripts/check-wasm.mjs
node scripts/build-manual.mjs --check
node scripts/build-web.mjs
node scripts/check-web.mjs
node scripts/check-i18n.mjs
node scripts/math-stress-qa.mjs --v3-sprint
node scripts/manual-qa.mjs
node scripts/settings-qa.mjs
node scripts/security-v3-qa.mjs
git status --porcelain
```

Use `python3` if that is the interpreter on the host. The stress runner honors `PYTHON` and `PCT_MATH_QA_DIR`. Give each run an empty output directory or preserve the previous results before repeating it. Use isolated profiles and throwaway data for fault tests. Record the exit status and console output of each command, including failed or incomplete attempts.

* The reference self-check recomputes expected values independently of an app run. It cannot establish what the app returned.
* The stress runner builds a native bridge, runs the WASM API and executes browser checks. In the default output directory, keep `target/math-stress/V3_SPRINT_ORACLES.json` for the named cases and `MATH_ACCURACY_REPORT.json` and `.md` for the wider run. Inspect the scope in each file. The engine-only option omits product checks.
* In the sprint JSON, find the case ID and its comparison policy in the manifest or reference records. Compare the matching raw observations and the native and WASM field checks. Read the parity flag separately. Matching engines can share the same error. A missing observation, skipped route or missing reference stays unresolved.
* The manual suite checks the rendered book and replays 66 catalog entries, 57 menu cases, all nine conic forms, all nine financial modes and ten spreadsheet expressions through the single-file interface. It checks labels, representative results, rounding and ranges for random output. It does not replace the independent numerical oracle or a human review of terminology.
* Check the actual delivered build again. A browser test does not exercise a native window or a physical touchscreen. A clean exit on one machine gives no result for abnormal shutdown on another.

### Trace a spreadsheet error

Enter `=1/0` in A1 and `=A1+2` in B1. Select B1 and check that the formula editor identifies A1. Follow the reference, replace the formula in A1 with 3 and press EXE. B1 should now read 5. Return to B1. Verify that History shows the selected result without saving the return button. With manual recalculation enabled, refresh the sheet before interpreting any error.

For `calc.sheet.recalculate`, the original cell `error` remains stable. The optional `cause` gives the numeric failure code or identifies the failing reference by address. In `=IF(1,5,A1)`, the inactive branch does not read A1. Cycles are a separate structural check. The dependency graph includes both branches. See [the focused API tests](../crates/pcalc-api/tests/formula_parity.rs) and [the UI reference cases](pbs/V3_REVIEW_INDEX.md).

### Check payment amounts and rounding

In Percentage, set the bill to 10, the tip to 0 and the number of people to 3. The payment groups should give 1 × 3.34 + 2 × 3.33 = 10.00. The rounded average of 3.33 alone would leave a shortfall of 0.01. Repeat with a bill of 10.01. Now two people pay 3.34. The person who pays the extra hundredth is up to the group.

The [payment tests](../crates/pcalc-api/tests/bill_payments.rs) verify the sum, headcount and largest difference. For `percent.tip`, divide the displayed total in hundredths by the headcount. The remainder is the number of people who pay one extra hundredth. Uneven splits return two `paymentGroups` with string fields `people` and `amount`. The two-place rule is independent of currency. A uniform split, a total in scientific notation or a headcount beyond the unsigned 128-bit range omits this field. `perPersonExact` is the decimal34 average before display rounding. Older API labels and copy strings still report the average. The app builds the visible and copied breakdown from the structured result.

For a precision check, enter 9007199254740992 and 9007199254740993 under Percentage Change. Verify the one-unit increase, then copy the signed rate and reopen it from History. Compare the exact request text, `arithmeticTier` and `valueExact` using [the input rules](SCIENTIFIC_METHODS_AND_LIMITS.md#percentage-change-and-the-original-digits). A JSON number already rounded by the caller cannot be reconstructed. Test the two fields as quoted decimals, as literal integer tokens and after parsing them into browser numbers.

For Statistics, compare the two-sided t test on 1, 2, 3 and 4 against zero with the same test after adding 10¹⁶ to the four values and the hypothesis. Both give p ≈ 0.03046629. Check the [registered comparisons](pbs/STATISTICAL_REFERENCE_CHECKS.md#decimal-mean-tests-and-confidence-intervals) with `node scripts/decimal-inference-reference.mjs` and SciPy. Then change the list. **Restore original** should still show the saved numbers and complete notes. **Recalculate now** with a list uses the current contents of that list. For a summary it uses the stored fields. The manual illustrates a test, an interval and the means in a two-factor design.

To check group identity, repeat the [one-way and two-way ANOVA examples](pbs/STATISTICAL_REFERENCE_CHECKS.md#decimal-group-labels-and-whole-counts) with adjacent 17-digit group identifiers. The results should still give F = 100 and F = 1201 for A. Run `node scripts/anova-label-reference.mjs` for the 204 designs, five label encodings and negative controls. For proportions, replace a 1 with 1.00000000000000001. Confirm the error identifies the item, then correct it and run the test again.

For a normal probability, enter `normalCdf(-40,0,1)` in Calculate. Check for about 3.65589 × 10⁻³⁵⁰. Close and reopen the calculator, then enter `Ans*10^350`. The result should begin with 3.65589. Enter `ln(normalCdf(-40,0,1))` to get about −804.608442. Compare the first result with the upper tail at 40 in Distribution. The corresponding density at 40 is about 1.46327 × 10⁻³⁴⁸.

For a fair binomial model, `binomialPmf(2000,0,0.5)` is 2⁻²⁰⁰⁰, about 8.70981 × 10⁻⁶⁰³. Enter `normalCdf(-215,0,1)`. A strict upper bound should appear. `Ans*10^603` should still start with 8.70981. For a location check, compare `normalCdf(1.0000000000000001,1,1e-16)` with `normalCdf(1,0,1)`.

After building the engine and web app, run `node scripts/distribution-precision-reference.mjs`, `node scripts/distribution-precision-qa.mjs` and the same browser command with `--single`. The reference comparison uses integer cross multiplication, including a relative tolerance of 10⁻¹¹ for positive binomial cases. A conversion of both answers to ordinary floating point would hide a spurious zero.

To check a numbered series, enter `Ran#0`, `Ran#1`, `RanList#(2,1)` and `Ran#1`. The four PCT values begin with 0.566561, 0.745781, 0.971002 and 0.444359. After a reset, `RanList#(4,1)` should give the same values in order. Compare with `Ran#(1)`, which starts with 0.236455. Opening an original History item restores its saved result and starting position. Recalculate starts at the current position.

After building WASM, run `node scripts/numbered-draw-reference.mjs`. It checks both engines against integer arithmetic at all nine indices, across JavaScript's integer boundary and near the last 64-bit position. After building the web calculator, run `node scripts/numbered-draw-qa.mjs` and repeat with `--single`. Check a corrected count, a later division by zero, a 999-item list, reload, History and Statistics. The visual check for Arabic measures the position of each character in the reset command.

For normal draws, start with a fresh Calculate worksheet. `RanNorm#(1,0)` should succeed. `RanNorm#(0,1)` should flag the first argument. Compare `RanNorm#(8,68,3)` and `NormAvg#(68,8,3)` from the same starting state. Swapping just one pair of values must change the result. Both numbers are positive, so a range check alone cannot catch reversed arguments. Run `node scripts/normal-draw-qa.mjs` and repeat with `--single` after building the web files. Check the saved formula, the next draw and the message when correcting an input.

### Verify cash-flow rates

Use the same checkout and WebAssembly build as above. Python 3.10 or later with the standard library suffices for the first command. The second command uses SymPy 1.14.0 in the test interpreter. Set the PYTHON environment variable if the executable is outside your path. The application runs without Python or SymPy.

    node scripts/financial-reference.mjs
    node scripts/financial-reference.mjs --symbolic

The [reference generator and scorer](../scripts/financial-reference.py) fixes the inputs, expected roots and classifications before the [driver](../scripts/financial-reference.mjs) runs the engines. The first plan has 75 cases built from known factors, identities and high-precision sign brackets. It includes the maximum 255 amounts, changes of scale, repeated and closely spaced roots, trailing zeros, ties and explicit refusals. The second has 600 seeded integer polynomials, 125 repeated-root cases and 75 perturbed minima. Its independent count uses the square-free polynomial. Rational intervals no wider than 10⁻⁴⁸ give the positive growth factors.

Open `target/math-stress/financial/registered/` and `target/math-stress/financial/symbolic/`, or the corresponding folders under PCT_MATH_QA_DIR. Each contains the pinned plan, unmodified response strings for both engines and a report with hashes and mismatches. Require identical responses, exact classifications, distinct rates in order, correct selection and the [residual condition](SCIENTIFIC_METHODS_AND_LIMITS.md#periodic-cash-flows). The allowed rate error is the larger of 10⁻²⁷ percentage points and 10⁻²⁹ times the absolute reference rate. The NPV residual field is cross-checked against an independent decimal evaluation with a scaled allowance of 10⁻³⁰. These checks cover the listed inputs. They provide no certification of investment suitability.

To check what a reader sees, open Financial → Cash flow → IRR. Enter −100, 230 and −132 as three equally spaced flows. Verify both 10% and 20%, then expand the amounts. Repeat with a named list. Change that list before using Restore and Recalculate. The original and current series should give their own answers. The [browser check](../scripts/financial-roots-qa.mjs) also checks copied conclusions and the CSV evidence.

## Read the numbers

For a reference value **E** and observation **A**, the numerical rule is **|A − E| ≤ atol + rtol × |E|**. At zero only the absolute allowance contributes. The sprint manifest starts with both allowances at zero. The case definition can select a profile or supply its own limits. The following are examples of declared test policies, never general claims of accuracy.

| Selection in the sprint runner | Absolute allowance | Relative allowance |
| --- | ---: | ---: |
| Decimal comparison profile | 5 × 10⁻³² | 5 × 10⁻³² |
| Binary comparison profile | 2 × 10⁻¹² | 2 × 10⁻¹¹ |
| `v3-solver-deg` and `v3-solver-rad` | 10⁻²⁵ | 10⁻²⁵ |
| Normal CDF batch of 999 points | 0 | 3 × 10⁻¹² |

Literal checks such as the speed-of-light definition, units, null diagnostics, Boolean flags and error codes have separate equality rules. Inspect the judge before interpreting a numeric string as a literal. A residual measures the equation at a proposed solution. Near a multiple root, even a small residual can coexist with a large error in the root. An estimated error does not give a guaranteed enclosure. A reported standard uncertainty describes a measured quantity. It has a different meaning from numerical rounding.

### Analytical checks

| Case | Reference and convention |
| --- | --- |
| SA-EX-01 | The SI prefix kilo makes 1 km exactly 1,000 m. Check the edition and the exact conversion flag. |
| SA-EX-02 | An absolute temperature of 0 °C equals 273.15 K. |
| SA-EX-03 | A change of 1 °C equals a change of 1 K. Applying the offset here would be wrong. |
| SA-EX-04 | The defined value of c is 299,792,458 m/s. Standard uncertainty is zero. Inapplicable solver diagnostics stay absent or null as specified. |
| SA-EX-05 | For 10¹⁶ and 10¹⁶ + 2 the population standard deviation is 1 and the sample standard deviation is √2. Subtracting large rounded moments can destroy this difference. |
| SA-EX-10 | A sphere of radius 5 centered at the origin cut at z = 3 gives a circle of radius 4 and area 16π. Check its analytical method, symbolic area and numerical value separately. |
| SA-EX-11 | From 150 to 180 the signed change relative to 150 is +20%. The denominator is the original value. |
| SA-EX-12 | Binomial inverse at a jump, as above. The CDF at −1 is zero. |

SA-EX-06 through SA-EX-09 concern future measurement modeling. Keep those examples outside the v3 pass count. Reading a constant with an uncertainty or running a probability simulation does not implement propagation of uncertainty.

### Statistical reference datasets

The [NIST StRD collection](https://www.nist.gov/itl/sed/products-services/statistical-reference-data-sets-strd) supplies data and reference values. The case manifest identifies the data files. The Python checker verifies a separate digest of the normalized fixtures. Check both the observations and the convention before judging a discrepancy. For these nonzero references the score is **−log₁₀(|A − E| / |E|)**. An exact match has infinite score. Each tested field must also meet its declared comparison rule.

| Dataset | Compared quantities and conventions | Minimum score |
| --- | --- | ---: |
| NumAcc1 | Mean and sample standard deviation, denominator n − 1 | 13 |
| NumAcc4 | Mean and sample standard deviation with frequencies 1, 500 and 500, retaining multiplicity. This representation cannot test lag-one correlation | 8 |
| Pontius | Quadratic fit on raw x with intercept. Read coefficients in descending order. Residual mean square uses 37 degrees of freedom. Check R² too. | 9 |
| SiRstv | One factor with five groups of five. Check the F statistic, sums of squares, degrees of freedom and mean squares as selected by the manifest. | 10 |

### Checking large offsets in graphs

Enter `(1e20+x)-1e20` and set the table to start at −2 with a step of 1 and five rows. Both columns must read −2, −1, 0, 1, 2. Trace has slope 1. With `(1e20+1/(x-2))-1e20`, the value at 2 is undefined. Check the curve and the numbers independently. Agreement between the two engines alone once hid a flat line.

The graph compiler matches opposite signed **binary64** constants through addition, subtraction and negation. It keeps the original operators and evaluates the remaining expression at each point. It limits eligible offsets to magnitude `1e280`, stops at a second independent term and never cancels through a product, quotient, power or function call. Previously rounded literals cannot regain lost digits. Do not infer arbitrary precision or general symbolic simplification from these examples.

Run `cargo test -p graph-core -p pcalc-api --locked` for the arithmetic, slopes, poles, overflow and grouped expressions. The instrument fixtures also exercise roots, a 3D trace and integration. After rebuilding the web assets, `node scripts/units-locale-qa.mjs` checks the table in twelve languages.

### Inspecting a dense periodic graph

Use **Graph & Table**, radians and `sin(1024*pi*x)` over `[0,1]`. There are 512 cycles. The two dashed boundaries at −1 and 1 show the range. A regular grid can misrepresent this function even if the sampled values themselves are correct.

* Choose **TOOLS → G-Solv → Integral of absolute value**, with bounds 0 and 1. The expected result is `2/π`, about 0.6366198 on the LCD. The signed integral is zero up to rounding. For `cos(1024*pi*x)-1` the signed integral is −1 and its absolute area is 1. Reversing the limits changes only the signed result.
* Select **One cycle**. The horizontal span becomes `1/512`. The LCD keeps the original result and shows its bounds. **Previous window** returns to the wider graph. To change the area, change its bounds. From 0 to 0.001953125 the absolute area under the sine is `1/(256π)`. Use the appropriate decimal separator.
* Check Trace at `x = 1/2048`. The sine has value 1 there. The table and Trace use the expression, even when the LCD and exported graph show a band. In a multi-curve view the selected wave takes priority. A band can also appear when the sampling grid has fewer than eight samples per period but the integral has only a few cycles.
* Save the plot, switch languages and expand the History entry. Method and limitation text should follow the selected language. Repeat the screenshot sequence with `node scripts/manual-plates.mjs target/manual-plates target/web-single/portable-calculator-tool.html all cycles`.

**Scope of the shortcut.** For `graph.solve`, the compiled operations must identify one sine or cosine with affine phase and constant scale and offset. Area between curves can use a constant reference line. Angle conversion respects radians, degrees and gradians. The solver uses complete cycles and the incomplete pieces at the ends. It handles from 64 to 1,000,000 periods subject to phase, scale, cancellation and finiteness checks. Formula recognition does not infer periodicity from the sampled points. Products of two waves, variable amplitudes, nested trigonometric functions and other unsupported shapes retain the existing numerical path and its work limits.

`periodic_wave_area` is a binary64 result. It has no sampled area polygons and no quadrature convergence test. Read `toleranceKind` and `convergence` as `not_applicable`. The zero tolerance field gives no error bound. The separate range display is limited to recognized rectangular waves. It cannot rule out sampling artifacts in arbitrary curves, regions or root searches. The [test cases](../crates/pcalc-api/tests/integration_accuracy.rs) cover sign, offsets, angular units, domain clipping, Trace, table values and a shorter interval.

### Checking the input and result formats

Record the input representation and each result field separately. The following checks refer to [f7e8a18](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/f7e8a186b75e9efb51e39e1cfe5dc3703f938b74). The two strict commands returned a nonzero exit code. Keep those failures in the review record even if the preferred route meets its targets.

| Command | What to inspect |
| --- | --- |
| `node scripts/statistical-reference.mjs --require-source` | Of 51 trials, 38 met their targets and two produced the expected refusals. Eleven lost input resolution on the numeric path. For NumAcc3 inspect the original order, reversed order and frequency table. For SmLs05 through SmLs08 inspect both orders. Compare the original decimal observations with the binary64 values before evaluating the standard deviations or ANOVA terms. |
| `node scripts/statistical-reference.mjs --decimal` | This separate set covers 47 trials with decimal input. It met 45 targets and produced two expected refusals. Compare by dataset, field and order before drawing conclusions about the other set. |
| `node scripts/professional-reference.mjs --strict` | All 126 cases matched the expected outcomes using the preferred fields. Reading the raw fields alone matched 124. Compare `science-gaussian-38` and `science-test-38` in the report and replay the saved requests. |

At a standard normal score of 38, the upper tail is approximately `2.8854283600687843e-316`. In these two cases the engine returns `normalTail.decimal` as the string `2.885428360069e-316`. The numeric fields `value` and `p` serialize as `2.88542835e-316`. At this scale the spacing between adjacent binary64 numbers exceeds the comparison tolerance. Compare the decimal string in a higher precision type. Converting it back to binary64 first discards the extra precision.

## Standards and editions

The identifiers match the offline manual. Public catalog descriptions establish the scope of ISO and ASME publications. A clause-by-clause assessment would need access to the full texts and a separate review.

| ID | Publication | Use and limits |
| --- | --- | --- |
| STD-01 | [IEEE 754-2019](https://standards.ieee.org/ieee/754/6210/) | Check rounding, representation and exceptional values. A decimal34 label alone does not establish decimal128 or complete IEEE conformance. |
| STD-02 | [IEEE 1788-2015](https://standards.ieee.org/ieee/1788/4431/) | Historical reference, listed as inactive-reserved. PCT 3.0 does not supply guaranteed interval arithmetic. |
| STD-03 | [BIPM SI Brochure, ninth edition, version 4.01](https://www.bipm.org/en/si-brochure-9) · [Edition DOI](https://doi.org/10.59161/AUEZ1291) | Check the definitions and prefixes in effect for the pinned edition. Preserve an exact definition separately from its displayed approximation. |
| STD-04 | [NIST CODATA 2022](https://physics.nist.gov/cuu/Constants/index.html) · [Version 9.0, May 2024](https://physics.nist.gov/cuu/Reference/versioncon.shtml) | Check the quantity, unit, definition status, digits, edition and standard uncertainty. Keep the previous edition identifiable after a catalog update. [Reproduce the full table check](SCIENTIFIC_METHODS_AND_LIMITS.md#reading-a-constant-in-database). |
| STD-05 | [JCGM 100:2008](https://doi.org/10.59161/JCGM100-2008E) · [Amendment 1:2026](https://doi.org/10.59161/PPDI3267) · [GUM-1:2023](https://doi.org/10.59161/JCGMGUM-1-2023) · [GUM-6:2020](https://doi.org/10.59161/JCGMGUM-6-2020) · [GUM-5:2026](https://doi.org/10.59161/YNLY8209) · [BIPM publication list](https://www.bipm.org/en/committees/jc/jcgm/publications) | Distinguish uncertainty in a measurement model from error in a numerical algorithm. These sources also inform future work on nonlinearity and reporting. |
| STD-06 | [JCGM 101:2008](https://doi.org/10.59161/JCGM101-2008) · [JCGM 102:2011](https://doi.org/10.59161/JCGM102-2011) | Monte Carlo propagation and multiple output quantities are prospective references. The simulator samples probability models. |
| STD-07 | [NIST StRD](https://www.nist.gov/itl/sed/products-services/statistical-reference-data-sets-strd) · [Data index](https://www.itl.nist.gov/div898/strd/) | Verify the selected statistics and declared conventions on four pinned datasets. Certification of a dataset value does not certify PCT. |
| STD-08 | [NIST Digital Library of Mathematical Functions](https://dlmf.nist.gov/) | Record the specific formula, domain and branch used in a reference calculation. Chapters 4, 5, 8 and 26 cover elementary functions, gamma functions, incomplete gamma functions and combinatorial analysis. |
| STD-09 | [ISO/IEC 25010:2023](https://www.iso.org/standard/78176.html) | Product quality model. Gather separate evidence for correctness, interaction, reliability and performance. |
| STD-10 | [ISO/IEC/IEEE 29119-2:2021](https://www.iso.org/standard/79428.html) | Test process reference. Link inputs, predeclared checks, observations, failures and decisions. |
| STD-11 | [ASME VVUQ](https://www.asme.org/codes-standards/vvuq-standards) · [V&V 10-2019 (R2025)](https://www.asme.org/codes-standards/find-codes-standards/standard-for-verification-and-validation-in-computational-solid-mechanics/2019) | Verification and validation in computational solid mechanics. Its distinction between solving a model accurately and validating that model is useful here. PCT does not claim compliance with this sector standard. |
| STD-12 | [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | AA is a design target. Combine measured contrast, keyboard and reflow checks with assistive technology testing and human evaluation. |

## Investigating an interruption

Open **Settings → Diagnostics**. The [report field guide](DIAGNOSTICS.md) explains how to compare a reviewed report with a build and how to reproduce the storage and failure tests. Capture the inputs and the reference answer separately using synthetic data. The report deliberately omits them. A missing exit marker or a slow call alone cannot identify the cause of a failure.

## Keep a review record

Record one decision per finding, including failed cases. A useful record contains the following fields.

| Field | What to retain |
| --- | --- |
| Identity | Issue ID, date, source and tree IDs, local changes, artifact SHA-256, target architecture, OS, runtime, browser and test tool versions |
| Scope | User route, operation, supported mode, prerequisites, limits, clock or explicit dates, seed, locale, angle unit and precision |
| Reference | Publication and edition or derivation, fixture digest, expected value, units, field list, comparison rule and rationale recorded before scoring |
| Observation | Exact request and response on both engines, screen output, status, warnings, method, residuals, estimates, stored/exported result and smallest reliable reproduction |
| Verdict | Per-field outcome, failed and skipped cases, uncertainty, exclusions, separate product behavior and unresolved risk |
| Follow-up | Regression test, change, retest on the exact artifact, named independent reviewer when available and separate acceptance decision |

For safety, make a shareable reproduction from synthetic inputs. Check screenshots, paths, exported records and logs for private material before distributing them. Keep any personal diagnostic evidence out of the public repository. A report that a process ended unexpectedly cannot by itself identify a crash or its cause.

## Offline installation and updates

After building the web app, run `node scripts/offline-browsers-qa.mjs` with a local Chromium browser. To repeat across engines, install the browser builds matched to the repository lockfile and run the following commands from the root.

```text
node scripts/node_modules/playwright-core/cli.js install firefox webkit
node scripts/offline-browsers-qa.mjs chromium firefox webkit
```

Each test starts a new profile at a loopback address, checks that the first installation offers no update, then supplies a replacement service worker. With two calculator tabs open, **Save & reload** must wait. With one tab left, the update must finish, remove its prompt and allow an offline multiplication and Arabic manual lookup. These profiles cannot establish behavior on a physical phone.

Run `node scripts/browser-boot.mjs` to check the stored calculation engine. This test adds an empty section to a private copy of the WebAssembly module. The bytes still form a valid module. The worker must reject them, then accept the restored original. The same suite checks an interrupted update and verifies an unfinished scientific expression after reopening offline.

## Maintaining the illustrated reference

* [Manual source](manual-source/) contains localized prose, examples and original PCT screen captures. [Chapter assembly](../scripts/manual-chapters.mjs) reads the same [HOME directory and operations](../web/src/tools/instrument-directory.js) as the app. Adding an app, menu operation or catalog entry requires corresponding coverage.
* Use `node scripts/manual-plates.mjs` on an existing build to produce review captures in `target/manual-plates`. Inspect the screens, use synthetic inputs only and strip metadata before adding an image. Keep the source images, translated labels, example answers and printed figures in agreement.
* To reproduce the spreadsheet and split-bill figures, run `node scripts/manual-plates.mjs target/manual-plates target/web-single/portable-calculator-tool.html all repairs`. The first cell contains a division by zero. The link in B1 identifies A1, and replacing its formula with 3 gives 5 in B1. The three payments in the second example must total 10.00.
* Run `node scripts/build-manual.mjs` after editing the source. Then check freshness, rebuild the web app and run the manual suite. `node scripts/manual-navigation-qa.mjs` runs just the offline answer and navigation checks on that build.
* The [fx-CG100 software guide, version 2.20](https://www.casio.com/content/dam/casio/global/support/manuals/calculators/pdf/2022/mutual/f/fx-CG100_1AUGRAPH_Soft_v220_EN.pdf) informed the use of menu paths, paired displays, keystrokes and conditions. The PCT manual describes its own controls and results. Use the coverage matrix to compare scopes.

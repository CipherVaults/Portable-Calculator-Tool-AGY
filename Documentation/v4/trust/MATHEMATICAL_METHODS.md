# Mathematical methods: index and v4 additions (draft)

Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.

**Status:** draft. The methods PCT uses today are documented in [Scientific methods and limits](../../SCIENTIFIC_METHODS_AND_LIMITS.md); this page does not repeat them. It does two things:

1. Points each workspace to its method card there, with a one-line summary and the reference each method follows.
2. Describes the methods that v4 will add (quantities, uncertainty, sweeps and Monte Carlo), which are written and tested on their own branch but **not merged or wired to the app yet**.

Each entry gives the short version first and the detail after it.

---

## Part 1. Where each workspace's method is described

| Workspace | In one line | Follows or references | Method card |
| --- | --- | --- | --- |
| Standard, Percentage, Financial | Decimal arithmetic, 34 significant digits, ties to even; money and rates stay decimal. | PCT decimal profile modelled on IEEE 754-2019 (STD-01) | [Scalars, algebra and discrete calculation](../../SCIENTIFIC_METHODS_AND_LIMITS.md#scalars-algebra-and-discrete-calculation) |
| Calculate (scalars, complex) | Exact fractions and recognised symbolic forms where supported, otherwise decimal; principal branches for roots and logarithms. | DLMF branch conventions (STD-08) | same |
| Matrix and vector, polynomials | Exact fractions for row reduction; decimal fallback for inversion; degree 5 and 6 polynomials by rational deflation and Aberth–Ehrlich iteration with root polishing. | Standard numerical linear algebra and polynomial practice | same |
| Equation, Inequality, graph roots | Closed-form and exact methods for polynomials up to degree 4 and for linear systems, Aberth–Ehrlich iteration for degrees 5 and 6; numerical search (Newton, bracketing) for general equations, which reports non-convergence. | — | same |
| Programmer | Fixed-width two's complement integers. | Common processor behaviour | same |
| Spreadsheet, Recursion | Dependency-ordered recalculation, 2048-cell cap; term-by-term sequences. | — | same |
| Date | Proleptic Gregorian calendar, ISO 8601 weeks, month-end clamping. | ISO 8601 | same |
| Graphing, Graph & Table, Dynamic, Conic, Param/Polar | Sampled binary64 drawing; separate numerical root search; conic features from standard forms. | IEEE 754-2019 binary64 (STD-01) | [Graphs, Geometry and calculus](../../SCIENTIFIC_METHODS_AND_LIMITS.md#graphs-geometry-and-calculus) |
| 3D Graph, Geometry | Exact sections for spheres, planes and lines; sampled sections for general surfaces; dependency graph for constructions. | — | same |
| Derivatives and integrals | Automatic differentiation where supported; adaptive numerical integration with stated tolerance. | DLMF (STD-08) for reference values | same |
| Statistics, Distribution, Probability | Binary64 summaries, fits and inference; named interval methods (for example Wilson, Clopper–Pearson); seeded simulation. | NIST StRD (STD-07), DLMF (STD-08) | [Statistics, inference and simulation](../../SCIENTIFIC_METHODS_AND_LIMITS.md#statistics-inference-and-simulation) |
| Units, Database | Conversion factors from definitions, exact where defined; CODATA 2022 constants; 2021 atomic weights. | SI Brochure 9th ed. (STD-03), CODATA 2022 (STD-04) | [Units, constants and measurement](../../SCIENTIFIC_METHODS_AND_LIMITS.md#units-constants-and-measurement) |
| PCT's own conventions | 0^0 = 1, factorial through the gamma function, fractional degrees of freedom for χ² and F, dice with 4 to 20 faces. | Stated as PCT extensions | [Intentional PCT extensions (NUM-27)](../../SCIENTIFIC_METHODS_AND_LIMITS.md#intentional-pct-extensions-num-27) |

Independent checks, the four NIST StRD datasets and the reproduction commands are in [Independent checks and interpretation](../../SCIENTIFIC_METHODS_AND_LIMITS.md#independent-checks-and-interpretation).

---

## Part 2. Methods added in v4 (upcoming)

Source: the science engine on branch `duet/v4-science-uncertainty` (crates `science-core` and `science-mc`, handoff `crates/science-core/HANDOFF-V4-09.md`) and the owner decisions D-001 and D-002. Requirement IDs: V4-09, A4-048 to A4-051, A4-068 to A4-072, STD-03, STD-05, STD-06, SA3-05. Not yet merged, wired to the app or translated. The engine is pure Rust with no device-specific parts, so it is intended for the web, phone, tablet and desktop builds alike.

### 2.1 Quantities with units

**In short:** a number can carry a unit. PCT refuses calculations whose units do not make sense, instead of giving a meaningless number.

- Values are exact decimals with SI units and prefixes. 1 km is exactly 1000 m.
- Adding metres to seconds is refused with a units error.
- **Temperatures and temperature differences are different things.** Two temperatures cannot be added. One temperature minus another gives a difference. A difference of 1 °C equals a difference of 1 K, while a temperature of 0 °C equals 273.15 K.
- **Ratios of temperatures (D-002).** Dividing or multiplying temperatures is allowed only in kelvin or rankine. In °C or °F it is refused with a message that suggests kelvin. Differences can still be used in ratios.
- If a calculation loses track of whether a value is a temperature or a difference, and that matters for the next step, PCT refuses rather than guessing.

*Why it works this way:* the SI Brochure (9th edition, section 2.3.1) defines Celsius temperature as an offset from thermodynamic temperature, so Celsius and Fahrenheit readings have an arbitrary zero. A ratio of such readings changes if you change the zero, so it has no physical meaning. Ratios of absolute temperatures do, for example in the ideal-gas law or the Carnot efficiency 1 − Tc/Th. ISO 80000-5 uses the same distinction.

*Detail:* the unit table carries an id, a version, a source and a digest (`fnv1a64:c8cfe728a571a729`, version 1 on the branch). A test fails if any unit, factor, offset or kind changes without a version change.

### 2.2 Standard uncertainty, first order

**In short:** if you know how uncertain each input is, PCT can work out how uncertain the result is, and tells you which assumptions that answer depends on.

- Each input has a value, a unit and a standard uncertainty.
- **Independent by default (D-001).** Inputs are treated as uncorrelated unless you choose *Some inputs are linked*, which opens a correlation table. Every result records whether correlations were used and, when they were, a fingerprint of the table.
- A correlation table that is not valid (not symmetric, values outside −1 to 1, or not positive semi-definite) is refused, never quietly repaired.
- The sensitivity of the result to each input is computed by Taylor expansion of the model. It is exact for models built from arithmetic (rational models); when the model uses functions such as sin, exp or ln, those are evaluated to 34 digits and the result is labelled numeric. The combined variance is u² = J Σ Jᵀ.

Worked example (A4-049, SA-EX-06): a rectangle with a = 3 m ± 0.01 m and b = 4 m ± 0.02 m, independent inputs. The area is 12 m². Its standard uncertainty is √((4 × 0.01)² + (3 × 0.02)²) = √0.0052 ≈ 0.0721 m².

*Why it works this way:* this is the law of propagation of uncertainty in the GUM (JCGM 100:2008, sections 5.1 and 5.2), where uncorrelated inputs are the base case and correlations are added explicitly through correlation coefficients.

### 2.3 When the first-order method is not good enough

**In short:** the first-order method assumes the model is close to straight over the range of the inputs. PCT checks this and warns you when it is not.

- PCT computes the GUM second-order term and compares it with the first-order result, on both sides.
- If the ratio exceeds 0.05, the result carries a non-blocking warning. You can change the threshold between 0.001 and 0.5.
- If the second-order total is not positive, the check reports *inconclusive*.

*Why:* this check is PCT's own design. It is prompted by the GUM's note that the first-order approximation needs higher-order terms when the model is strongly nonlinear (JCGM 100:2008, 5.1.2 NOTE) and by the 2026 amendment on nonlinearity in measurement models (JCGM 100:2008/Amd.1:2026, which revises 4.1.4 and H.1.7). The 0.05 default is PCT's choice, not a value from the GUM. A visible warning lets you decide whether to use a Monte Carlo check instead.

### 2.4 Parameter sweeps

**In short:** run the same calculation over a range of input values.

- Linear, log10 and list grids, up to 3 axes and 100,000 points.
- A request larger than that is refused, never silently cut short.
- A failing row is kept in the output with its error, so gaps are visible.

*Detail:* log10 grid points other than powers of ten may differ from the correctly rounded value in the last digit.

### 2.5 Monte Carlo check

**In short:** a second, independent way to estimate the uncertainty, by trying many random input values.

- Seeded generator (xoshiro256**, seeded through SplitMix64), normal draws by the Box–Muller method, correlated draws when inputs are linked.
- 50,000 draws by default; 1,000 to 1,000,000 allowed. The run can be cancelled.
- The record lists the generator and its version, the seed, each input's distribution, the correlation used, the policy for invalid draws, and a two-halves convergence check.
- **No coverage interval is reported yet**, and the result is never called exact. This stays so until a method that supports a coverage statement is added and reviewed.

*Why:* JCGM 101:2008 describes Monte Carlo propagation as the way to check or replace the first-order method when its conditions are doubtful. A fixed, recorded seed lets anyone repeat the run.

### 2.6 How each result says how it was made

Every science result records the unit table id, version, source and digest; the method; the stated assumptions; any warnings; and `numericalRounding`, which is kept separate from the measurement uncertainty so the two are never confused. Fields that are not known are recorded as unknown. These records will feed the v4 calculation receipts (V4-02).

### 2.7 Known limits of the science engine

1. Elementary functions (sin, exp, ln and similar) inside a model are evaluated on 34-digit arguments, so the last digit or two can be off. Such results are labelled and never called exact.
2. Very large models (around exp(23000)) can be refused because an intermediate variance overflows, even when the final uncertainty would fit.
3. A few cases are refused more cautiously than necessary (for example x^1.5 at x = 0).
4. Not yet wired to the app, the receipts or the background job runner; error messages are not yet translated.

---

## Part 3. How the examples in this documentation are checked

The results shown in the v4 guides and help pages are recomputed by `Documentation/v4/tools/check_examples.py`, using exact fractions and mpmath at 60 digits, never PCT's own code. Fixed facts (such as a cap or an edition year) are matched to their source instead of recomputed. The script also fails if a number appears in the English text that is neither a checked result, a stated input nor a documented fixed fact (such as a cap or an edition year).

```
python3 -I Documentation/v4/tools/check_examples.py
python3 -I Documentation/v4/tools/validate_v4_docs.py --registry <path to command registry JSON>
```

# PCT Trust Center (draft for v4.0)

Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.

**Status:** draft content, not yet in the app. It describes PCT as it is on `dev` today (v3) and marks every v4 item as *upcoming*. Requirement IDs: V4-07, SA3-01, SA3-08, A4-074, STD-01 to STD-12.

This page exists so that nobody has to guess how far to trust a PCT result. A student checking homework and a scientist checking a model should both be able to find out three things here: what kind of answer they are looking at, how that answer was checked, and what PCT can and cannot do for them.

Each section starts with the short version. The detail follows for readers who need it.

---

## 1. What PCT is for

**In short:** PCT is a calculation aid. It helps you calculate, check and document results. It does not decide whether a design, a measurement or a report is acceptable. That decision stays with you and with whoever is responsible for approving it.

**Can PCT approve my design?** No. PCT can help you work out the numbers, check them a second way and keep a record of how you got them. It cannot approve, certify or sign off a design, a measurement or a report. That belongs to qualified people and the processes they answer to (an engineer of record, a laboratory's quality system, a regulator, a supervisor).

**Detail.** PCT is a general mathematical instrument for study, engineering, science and everyday work. Its checks show that specified calculations give the expected answers under the tested assumptions. They do not show that a physical, medical, structural or financial model is the right one for your problem. Validating a model needs real observations, the right units, realistic input uncertainty, context and review by someone qualified in that field. See [Scientific methods and limits](../../SCIENTIFIC_METHODS_AND_LIMITS.md#reproduction-and-intended-use-sa3-02-and-sa3-08).

## 2. Four different questions

People often mix these up. PCT keeps them apart.

| Question | Plain meaning | Who answers it |
| --- | --- | --- |
| Verification | Did the software do the maths it claims to do, correctly? | PCT's tests and independent checks (section 4). |
| Validation | Is this the right calculation for your real-world problem? | You, and experts in your field. PCT can show its assumptions; it cannot know your situation. |
| Uncertainty | How sure can you be, given how sure you are about the inputs? | PCT can propagate the uncertainty you state (upcoming in v4); the input values and their uncertainties come from you. |
| Certification | Has an authorised body formally approved something? | Not PCT. PCT has no certification and cannot give one. |

This split follows the language of the ASME verification, validation and uncertainty quantification (VVUQ) standards (STD-11). PCT uses that vocabulary; it is not a solid-mechanics simulation package and is not certified to ASME V&V 10.

## 3. What kind of answer am I looking at?

**In short:** every result says how it was produced, so you know how much to trust it.

PCT v3 uses three number types:

| Kind | What it means | Example |
| --- | --- | --- |
| Exact | A whole number, fraction or recognised symbolic form, kept without rounding, within the cases each operation supports. | 1/3 + 1/6 = 1/2; a sphere section of area 16π. |
| Decimal | Rounded to 34 significant digits, nearest value, ties to even. Exponents from −9999 to +9999. | √2 ≈ 1.414213562373095048801688724209698 |
| Numerical (binary64) | A fast approximation used for graphs, solvers, geometry and statistical inference. Accuracy is stated where it is known. | A root found by a numerical search inside the graph window. |

When an error estimate is not available, PCT says *unknown*. It never shows a missing estimate as zero.

**Upcoming in v4.** Results will also carry an assurance state, so a reader can see at a glance what was done:

- **Exact within supported domain:** an exact method was used for a case it supports.
- **Numeric:** an approximation with its method named.
- **Checked:** the result passed a second, independent check (for example a Monte Carlo check of an uncertainty).
- **Bounded:** the result would come with a range that a rigorous method shows must contain the true value. *Reserved:* PCT does not offer this yet and will not use the word until a method that truly guarantees a range is added and reviewed.
- **Inconclusive or failed:** a check could not confirm the result, or the method did not converge. The result is shown with that warning, never silently.

None of these states means "certified".

**Detail.** The exact tier list and the diagnostic fields are in [Reading a result (SA3-01)](../../SCIENTIFIC_METHODS_AND_LIMITS.md#reading-a-result-sa3-01).

## 4. How results are checked

**In short:** PCT's answers are compared with answers produced a different way, by code that is not PCT's own. Anyone can rerun these checks from the source code.

- **Independent high-precision checks.** Reference answers are computed with exact fractions and with the mpmath library, never with the code under test. The v3 stress checks (`scripts/math-stress-oracle.py`) use mpmath at 80 to 100 digits and compare some results with SciPy; the v4 documentation examples use mpmath at 60 digits.
- **Public reference datasets.** Statistics routines are compared with the NIST Statistical Reference Datasets (STD-07). PCT reports how well it does on each named dataset; it does not claim a blanket result for all of them.
- **Reference formulas.** Special functions and their branch conventions follow the NIST Digital Library of Mathematical Functions (STD-08).
- **Worked examples.** The examples in the manual, the help pages and the guides are recomputed independently by `Documentation/v4/tools/check_examples.py`.

**Detail and how to rerun.** See [Independent checks and interpretation](../../SCIENTIFIC_METHODS_AND_LIMITS.md#independent-checks-and-interpretation) and [Reproduction and intended use](../../SCIENTIFIC_METHODS_AND_LIMITS.md#reproduction-and-intended-use-sa3-02-and-sa3-08). In short:

```
python scripts/math-stress-oracle.py v3-sprint-selfcheck
node scripts/math-stress-qa.mjs --v3-sprint
```

## 5. Check a result yourself

**In short:** you should be able to repeat any result without PCT.

Today: copy the result and its working steps, note the mode indicators (angle unit, Real or Complex, number format) and redo the calculation another way.

**Upcoming in v4:** each result can carry a *calculation record* (receipt) listing its inputs, units, method, number type, settings, assumptions, warnings, data-table versions and the app version. A receipt can be replayed in PCT or handed to someone else to check by hand or in another tool. Any field PCT does not know is written as unknown.

## 6. Reference standards

**In short:** PCT names the published standards and references its methods follow. Following a reference is not the same as being certified against it, and PCT never claims to be.

The full list, with what each one is used for and its status in PCT, is in [STANDARDS_REGISTER.csv](STANDARDS_REGISTER.csv). Summary:

| ID | Reference | Used for |
| --- | --- | --- |
| STD-01 | IEEE 754-2019 | Binary64 numbers; model for PCT's own decimal profile (no decimal128 conformance claimed). |
| STD-02 | IEEE 1788-2015 | Background for a possible future interval feature only. IEEE lists it as inactive-reserved. Not used. |
| STD-03 | BIPM SI Brochure, 9th edition | Unit names, prefixes and exact definitions. |
| STD-04 | NIST CODATA 2022 | Physical constants and their uncertainties. |
| STD-05 | JCGM 100 (GUM) and related guides | Measurement uncertainty (upcoming in v4). |
| STD-06 | JCGM 101 and 102 | Monte Carlo checks of uncertainty (upcoming in v4); multiple outputs deferred. |
| STD-07 | NIST StRD | Reference datasets for statistics. |
| STD-08 | NIST DLMF | Formulas, domains and branch conventions for special functions. |
| STD-09 | ISO/IEC 25010:2023 | Product-quality vocabulary for planning release evidence. No assessment done. |
| STD-10 | ISO/IEC/IEEE 29119-2:2021 | Structure of the test process. No formal conformity claimed. |
| STD-11 | ASME VVUQ, V&V 10-2019 (R2025) | Vocabulary for verification, validation and uncertainty. PCT is not a solid-mechanics package and not V&V 10 certified. |
| STD-12 | WCAG 2.2 | Accessibility target, level AA where applicable. See [ACCESSIBILITY.md](ACCESSIBILITY.md). |

## 7. Decisions that shape behaviour

Some behaviours are a choice between reasonable options. These choices were made from the point of view of professional users and established practice, and are recorded with their basis:

- **D-001: inputs are independent unless you say they are linked.** In uncertainty calculations (upcoming in v4), inputs are treated as uncorrelated by default. One clearly labelled option, *Some inputs are linked*, opens the correlation table. Every result records whether correlations were used. *Why:* this is the base case of the GUM (JCGM 100, sections 5.1 and 5.2); correlations are added explicitly. An invalid correlation table is refused, never quietly repaired.
- **D-002: temperature ratios only in kelvin or rankine.** Dividing or multiplying temperatures is allowed only on absolute scales. On °C and °F the app refuses and suggests kelvin. Temperature *differences* can still be used in ratios. *Why:* Celsius and Fahrenheit have an arbitrary zero, so a ratio of their readings has no physical meaning (SI Brochure, section 2.3.1; ISO 80000-5). Ratios of absolute temperatures are standard, for example in the ideal-gas law.

## 8. Known limits and their status

**In short:** PCT publishes what it gets wrong or cannot do yet, with the status of each fix. A limit that is known and written down is safer than one you discover by surprise.

| Area | Limit | Status (11 December 2026; figures measured against mpmath in pull request #8) |
| --- | --- | --- |
| Exponential function e^x (Calculate) | e^x is computed by raising a rounded value of e, so the error grows with x: about 1.8 × 10⁻³¹ relative at x = 1000, above PCT's target of 5 × 10⁻³². | Fix written and checked in pull request #8 (exact to 34 digits after the fix). **Not merged into v3 yet.** |
| Student t distribution | At large degrees of freedom (40 to 2,000,000), t quantiles can be off by up to about 1.3 × 10⁻⁹ relative, and t probabilities and density by up to about 4.1 × 10⁻⁹. | Fix written and checked in pull request #8 (about 6 × 10⁻¹⁵ and 2 × 10⁻¹³ after the fix). **Not merged into v3 yet.** |
| F distribution with a small degrees-of-freedom value (2 or less) | Results can be off by up to about 1.3 × 10⁻⁷ relative, because an internal step (the incomplete beta function) loses accuracy when one shape value is large and the other small. | Fix written and checked in pull request #8 (about 1.3 × 10⁻¹³ after the fix). **Not merged into v3 yet.** |
| F distribution with large degrees of freedom | With both shape values above 1 and very large degrees of freedom, results near x = 1 can be off by up to about 3 × 10⁻¹¹ relative; the density at 1,000,000 degrees of freedom by about 6 × 10⁻¹⁰. | Open. Not covered by pull request #8. |
| Graph plotter | The plotter evaluates e^x in binary64, so its relative error grows with x (about x × 5 × 10⁻¹⁷). This affects drawing and values read off the picture only. | By design for drawing; read precise values from Calculate. |
| General equation solver | Does not converge for some extreme cases, such as solving for x = e^1000. It reports that it did not converge rather than showing a doubtful answer. | Open. |
| Sampled graphs and 3D surfaces | A finite grid can miss narrow features or touching points. | By design; increase the grid divisions to look closer. |
| Science engine (upcoming v4) | Elementary functions (sin, exp, ln and similar) inside uncertainty models are evaluated on 34-digit arguments, so the last digit or two can be off; these results are labelled accordingly and never called exact. Very large models (around exp(23000)) can be refused because an intermediate value overflows. | Known; listed in the science engine's handoff. |
| Uncertainty (upcoming v4) | No coverage interval or coverage probability is reported yet. | Deliberate until a method that supports it is added and reviewed. |

The full method cards, with their limits, are in [Scientific methods and limits](../../SCIENTIFIC_METHODS_AND_LIMITS.md). Methods added in v4 are summarised in [MATHEMATICAL_METHODS.md](MATHEMATICAL_METHODS.md).

## 9. Privacy and offline use

After the first load (web) or install (desktop), PCT works fully offline. It stores your work on your device and sends no usage data. Guides use made-up examples and never copy your data. The upcoming Agent Control feature is off by default, desktop only, and works only with an assistant you run on your own computer.

## 10. Report a wrong result

If a result looks wrong, please report it with the input, the result you got, the result you expected and how you got it. A calculation record (upcoming in v4) makes this much easier. Security problems go through the process in the repository's `SECURITY.md`, not a public report.

## 11. Wording rules for anyone writing about PCT

These rules keep every page, release note and message honest:

- Say *follows* or *references* a standard. Do not say *complies with*, *certified to*, *approved by* or *endorsed by*.
- Do not say a result is *accurate everywhere* or *guaranteed*. Say what was checked, how, and on which cases.
- Name the reference and edition (for example "CODATA 2022", "SI Brochure, 9th edition").
- Say *upcoming* for anything not shipped, and *desktop only* for desktop-only features.
- An unknown is written as unknown, never as zero.

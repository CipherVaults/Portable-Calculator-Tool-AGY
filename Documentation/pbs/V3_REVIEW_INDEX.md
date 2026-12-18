# Review index for PCT 3.0

Use this index to answer two questions about a feature. **Which observations can I reproduce? What should I check next?** The [conformance matrix](V3_CONFORMANCE_MATRIX.md) preserves the original findings, the reference guide pages and the earlier assessments. The [reviewer guide](../REVIEWER_GUIDE.md) explains methods, editions, scope and reporting.

For example, find **D04** under [Dynamic Graph](#dynamic-graph). Search the report for `dyna-0`, inspect the request and the expected value, and replay the case at the keyboard. Then count the frames from 0 through 0.3 in steps of 0.1. Check that the four labels agree with the four curves, that pausing freezes the coefficient and that the saved result opens at the same frame. A test of one frame cannot establish all of these properties.

## What the labels mean

The baseline is [af77658](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/af77658bd1c6cc1b50736dbf2139d040f2d47c59). The 199 rows comprise 73 findings, 106 capabilities, eight assurance questions and twelve reference groups. The same example may bear on several questions.

| Label | Rows | Interpretation |
| --- | ---: | --- |
| Examples | 132 | The examples link to 272 distinct case IDs in the two reports below. Check each assertion and surface before inferring coverage. |
| Review | 52 | No named example from those reports has been linked. Separate interface tests, code inspection or an independent check may supply evidence. |
| Future | 15 | The stated work is outside this v3 review. |

The **Related check** column links to code worth inspecting. Some files are helpers run by a larger suite. A link alone gives no verdict. **Further exercise** records a useful repeatable check or the missing evidence. Page numbers in the capability rows refer to the English fx-CG100 software guide used by the matrix. Differences in scope and alternate PCT actions need a separate judgment. The totals cannot be used as completion percentages or certification.

## Reproduce the named observations

Use a clean checkout with the [review toolchain](../REVIEWER_GUIDE.md) and the engine built from that checkout. Use a fresh output directory for each revision. Avoid mixing reports from two runs.

```sh
node scripts/build-wasm.mjs --check-twice
node scripts/build-web.mjs
node scripts/math-stress-qa.mjs --v3-sprint
node scripts/check-v3-review.mjs
```

The [index check](../../scripts/check-v3-review.mjs) reads `V3_SPRINT_ORACLES.json` and `MATH_ACCURACY_REPORT.json` under `target/math-stress` or `PCT_MATH_QA_DIR`. It checks the revision, clean-source flags, WASM digest, case results and the references in the tables. To review saved evidence, supply a directory and a full source commit as arguments. Keep the corresponding engine bytes in `target/engine`. The historical baseline predates the checker. Use an index and reports from the same revision. Later rows can cite checks that had not yet been written at the baseline.

The spreadsheet repair example is included in the [f7e8a18 run](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/f7e8a186b75e9efb51e39e1cfe5dc3703f938b74) with 648 screen observations. That run added the link and left the earlier count of 271 in the summary and checker. Reproduce the corrected count on this revision.

The baseline had 96 sprint cases, 547 engine comparisons, 645 screen observations, 49 additional engine comparisons and four additional screen observations. A single ID may occur in several suites. Compare native and WASM agreement separately from the reference judgment. Check the actual screen result, warning and units. Record the expected result and tolerance before expanding the set.

## Findings to keep visible

- The [professional comparisons](PROFESSIONAL_REFERENCE_CHECKS.md) matched all 126 preferred outcomes, including two expected refusals. At 38 standard deviations both legacy binary64 results miss the relative target, even at the nearest representable value. Preserve the strict comparison.
- The [statistical comparisons](STATISTICAL_REFERENCE_CHECKS.md) include 11 outcomes affected by input resolution on the legacy path. The decimal run met 45 targets and refused two invalid cases. Its 47 inputs differ from the 51 legacy cases.
- In the historical replay, 671 native and WASM responses agreed. Of 528 earlier judgments, 527 matched. The prior scalar answer for a two-component cross product changed. Of 27 earlier field assertions, 26 matched. A canonical API number with a decimal comma was refused. A localized entry field has its own conversion step. There were also 117 inputs without an individual field verdict. These archival observations are separate from the two reproducible reports above.
- The [latest engineering entries](EXECUTION_AND_CODING_LEDGER.md#e-142--preserve-unsubmitted-graph-edits) include graph drafts, domains, playback and History. Keep device acceptance, independent storage and recovery review, accessibility and numerical validation separate.

## Find a feature

[Numbers](#numbers) · [Graphs and methods](#graphs-and-methods) · [Interaction](#interaction) · [Shared causes](#shared-causes) · [Graph and Table](#graph-and-table) · [Dynamic Graph](#dynamic-graph) · [Conic](#conic) · [3D Graph](#3d-graph) · [Recursion](#recursion) · [Spreadsheet](#spreadsheet) · [Database](#database) · [Geometry](#geometry) · [Offline laboratory](#offline-laboratory) · [Programming](#programming) · [Assurance](#assurance) · [Reference groups](#reference-groups)

## Numbers

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| NUM-01 | Result tier and guarantees | Examples | `SA-EX-05`, `format-exact`, `format-decimal` | [scientific-ui-qa.mjs](../../scripts/scientific-ui-qa.mjs) | Trace one exact and one approximate result through memory and export. Check the per-result method, digits and rounding. |
| NUM-02 | Large powers of negative bases | Examples | `audit-num02-negpow` | [scientific-errors-qa.mjs](../../scripts/scientific-errors-qa.mjs) | Check negative exponents around integer limits and signed parity, including bases just above and below one. |
| NUM-03 | Exact angles and real odd roots | Examples | `audit-num03-cos`, `audit-num03-asin`, `audit-num03-oddroot`, `format-ui-exact` | [scientific-ui-qa.mjs](../../scripts/scientific-ui-qa.mjs) | Check the exact display and stored value for special angles and odd roots in real and complex modes. |
| NUM-04 | Variance around a large offset | Examples | `SA-EX-05`, `StRD-NumAcc1`, `StRD-NumAcc4`, `audit-num04-stats`, `audit-num04-t1` | [decimal-statistics-qa.mjs](../../scripts/decimal-statistics-qa.mjs) | Compare both entry routes for nearly equal large readings. Keep input resolution separate from the error of the variance method. |
| NUM-05 | Nearly parallel vectors | Examples | `audit-num05-angle` | [matrix-entry-qa.mjs](../../scripts/matrix-entry-qa.mjs) | Vary the magnitude and separation of nearly parallel vectors. Check angle units and the smallest distinguishable direction. |
| NUM-06 | Two-dimensional cross product shape | Examples | `audit-num06-cross2d`, `vec2-cross`, `vec3-cross` | [matrix-entry-qa.mjs](../../scripts/matrix-entry-qa.mjs) | Compare the vector shape with the retired scalar expectation. Round-trip Vct Ans and Mat Ans. |
| NUM-07 | Matrix actions, registers and complex entries | Examples | `audit-num07-det1`, `audit-num07-inv1`, `v3-matrix-bank`, `v3-matrix-complex-mul`, `matrix-4-inverse` | [matrix-entry-qa.mjs](../../scripts/matrix-entry-qa.mjs) | Exercise the complete matrix editing, register and error paths at supported dimensions. |
| NUM-08 | Small pivots and scaled inverses | Examples | `v3-matrix-decimal-rref`, `v3-matrix-scaled-inverse`, `singular-inverse` | [matrix-entry-qa.mjs](../../scripts/matrix-entry-qa.mjs) | Report residuals and distinguish singular input from an unresolvable small pivot. |
| NUM-09 | Polynomial and general equation solvers | Examples | `audit-num09-lin6`, `audit-num09-poly5`, `audit-num09-poly6`, `v3-solver-trajectory`, `v3-solver-no-sign` | [scientific-errors-qa.mjs](../../scripts/scientific-errors-qa.mjs) | Separate existence, multiplicity and residual accuracy. Check complex, repeated and poorly conditioned roots. |
| NUM-10 | Integer, coordinate and complex functions | Examples | `v3-catalog-int`, `v3-catalog-intg`, `v3-catalog-frac`, `v3-catalog-round`, `v3-catalog-mod`, `v3-catalog-pol`, `v3-catalog-rec`, `v3-catalog-arg-deg` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Check every available overload, including negative operands and argument order. Menu availability alone proves no value. |
| NUM-11 | F survival tail | Examples | `audit-num11-fsurv` | [normal-tail-qa.mjs](../../scripts/normal-tail-qa.mjs) | Use a direct survival reference at extreme F ratios and a relative tolerance appropriate to the small tail. |
| NUM-12 | Extreme normal and Cauchy scales | Examples | `normal-cdf`, `normal-survival`, `normal-inverse` | [normal-tail-qa.mjs](../../scripts/normal-tail-qa.mjs) | Exercise nonzero scales near overflow and both Cauchy tails, including the raw compatibility representation. |
| NUM-13 | Degrees of freedom and Poisson tails | Examples | `audit-num13-poisson`, `poisson-survival`, `stats-t1-frequency` | [distribution-data-qa.mjs](../../scripts/distribution-data-qa.mjs) | Check explicit sample limits, large degrees of freedom and very small Poisson tails. |
| NUM-14 | Central inverse normal and batch queries | Examples | `audit-num14-invtcd`, `v3-dist-center`, `v3-dist-batch-999`, `inv-normal-975` | [distribution-data-qa.mjs](../../scripts/distribution-data-qa.mjs) | Verify the probability convention of each inverse, the batch row limit and an invalid middle row. |
| NUM-15 | Modes, quartiles and frequency summaries | Examples | `summary`, `stats-box` | [stats-workbench-qa.mjs](../../scripts/stats-workbench-qa.mjs) | Compare tied modes, both quartile choices and weighted counts with hand calculations. |
| NUM-16 | Regression coefficients and R² scale | Examples | `stats-exponentialE`, `stats-exponentialBase`, `stats-logarithmic`, `fit-power`, `StRD-Pontius` | [stats-workbench-qa.mjs](../../scripts/stats-workbench-qa.mjs) | Check original and transformed scales for residuals, fitted values and R². Inspect labels on export. |
| NUM-17 | Frequency-weighted fits and charts | Examples | `v3-stats-zero-weight`, `v3-stats-high-weight`, `v3-stats-weighted-chart`, `stats-histogram` | [stats-lists-qa.mjs](../../scripts/stats-lists-qa.mjs) | Compare expanded and frequency-weighted lists. Recheck an excluded value outside a fitted domain. |
| NUM-18 | Interval methods and unequal-variance ANOVA | Examples | `v3-stats-wilson`, `v3-stats-clopperPearson`, `v3-stats-welch`, `stats-anova2-unreplicated`, `stats-anova2-unbalanced` | [stats-workbench-qa.mjs](../../scripts/stats-workbench-qa.mjs) | Inspect interval and ANOVA method names, assumptions, column order and warnings in copied results. |
| NUM-19 | Derivative under a large vertical offset | Examples | `audit-num19-deriv` | [integration-limit-qa.mjs](../../scripts/integration-limit-qa.mjs) | Challenge derivatives near a large offset. Check that cancellation produces a usable answer or an explicit limit. |
| NUM-20 | Finite quadrature and improper integrals | Examples | `v3-calc-endpoint`, `v3-calc-divergent`, `v3-calc-gaussian`, `cubic-areaBetween` | [integration-limit-qa.mjs](../../scripts/integration-limit-qa.mjs) | Repeat the narrow-peak, domain break and endpoint checks. Successful samples cannot prove that every hidden feature was found. |
| NUM-21 | Cash-flow IRR with trailing zeros | Examples | `audit-num21-irr`, `financial-cash-irr`, `financial-cash-irr-close`, `financial-cash-irr-repeated` | [financial-roots-qa.mjs](../../scripts/financial-roots-qa.mjs) | Verify rates against dated cash flows, zero padding, multiple roots and recovery after an invalid edit. |
| NUM-22 | Fixed-percent depreciation rate | Examples | `audit-num22-deprate`, `financial-depreciation-fp` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Enter fixed-percentage depreciation in both directions. Distinguish the annual rate from the cash amount. |
| NUM-23 | Seeded random functions | Examples | `v3-random-ranInt`, `v3-random-ranBin`, `v3-random-ranNorm`, `v3-random-ranList`, `v3-random-stream` | [probability-locales-qa.mjs](../../scripts/probability-locales-qa.mjs) | Check seed reset, saved stream advancement and the stated distribution. Exact hardware sequence parity remains unmeasured. |
| NUM-24 | Continuation and structured simulation columns | Examples | `v3-sim-continue`, `v3-sim-dice`, `v3-sim-cards`, `bundle-sim-spinner` | [probability-locales-qa.mjs](../../scripts/probability-locales-qa.mjs) | Split one trial sequence, reload and compare the next draw, remaining pool, counts and labels to an uninterrupted run. |
| NUM-25 | Angle context in sequences | Examples | `audit-num25-seq-deg` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Replay a nonzero start with degrees, radians and grads after reopening. |
| NUM-26 | Canonical decimal input | Examples | `audit-root01-comma`, `audit-root01-malformed`, `audit-ui-units-de-ar-malformed` | [units-locale-qa.mjs](../../scripts/units-locale-qa.mjs) | Keep localized field acceptance and canonical API rejection separate. Check mixed separators and pasted digits. |
| NUM-27 | Intentional numerical extensions | Examples | `v3-platform-profiles` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Document each intentional extension and the limits of the compatible operation. |
| NUM-28 | Wide dot-product and matrix accumulation | Examples | `v3-matrix-wide-product`, `v3-vector-wide-dot` | [matrix-entry-qa.mjs](../../scripts/matrix-entry-qa.mjs) | Repeat the exact cancellation examples at larger scales and document the accumulation limits. |
| NUM-29 | Tiny inverse hyperbolic sine | Examples | `audit-num29-asinh` | [scientific-ui-qa.mjs](../../scripts/scientific-ui-qa.mjs) | Verify sign and relative error of very small inputs above and below zero. |

## Graphs and methods

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| MG-01 | Implicit multiplication precedence across views | Examples | `audit-mg01-calc`, `audit-mg01-trace`, `audit-mg01-table`, `audit-mg01-explore`, `audit-mg01-solve`, `audit-mg01-3d`, `sheet-product-ui`, `recursion-product-ui` | [scientific-continuation-qa.mjs](../../scripts/scientific-continuation-qa.mjs) | Follow one implicit product from keypad through every supported graph, table, recurrence, worksheet and solver. |
| MG-02 | Cusps and vertical tangents | Examples | `audit-mg02-abs`, `audit-mg02-absA`, `geo-function-cusp` | [graph-trace-qa.mjs](../../scripts/graph-trace-qa.mjs) | Check labels for an undefined derivative, a cusp and a vertical tangent, including a parameter update. |
| MG-03 | Coincident curves with invalid regions | Examples | `audit-mg03-empty`, `audit-mg03-sqrt`, `audit-mg03-invx` | [graph-correction-qa.mjs](../../scripts/graph-correction-qa.mjs) | Check empty and disjoint domains before reporting a coincident interval or point. |
| MG-04 | Initial index for cumulative sums | Examples | `audit-mg04-cumsum`, `bundle-recursion` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Compare first terms and sums from a nonzero start for explicit, first-order and second-order definitions. |
| MG-05 | Angle unit in recurrence and 3D | Examples | `audit-mg05-rec-deg`, `audit-mg05-3d-deg` | [spatial-locales-qa.mjs](../../scripts/spatial-locales-qa.mjs) | Change angle units between entries, export and restore. Check both the label and the computed coordinates. |
| MG-06 | Ordering acyclic recurrence rules | Examples | `audit-mg06-acyclic` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Reverse the order of acyclic rules and reject cycles without discarding a good table. |
| MG-07 | Cell entry and formula aliases | Examples | `sheet-calculation-chain`, `sheet-circular-ui`, `sheet-original`, `sheet-edited`, `sheet-cycle`, `sheet-repair-ui` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Check that plain arithmetic freezes, formulas recalculate and a cell error leads to its source. Correct it and return to the original result. |
| MG-08 | Capacity for periodic-table transfer | Examples | `audit-mg08-sheet472`, `database-cell-transfer` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Inspect all 118 rows and four columns after transfer and after reopen. Check collisions with occupied cells. |
| MG-09 | Composite expressions and bound coefficients | Examples | `v3-graph-composite`, `v3-graph-bound`, `bundle-graph-domain`, `bundle-graph-parameter` | [function-recall-qa.mjs](../../scripts/function-recall-qa.mjs) | Retain coefficient values and domains through trace, solve, History and a graph edit. |
| MG-10 | Discontinuities in surface meshes | Examples | `audit-mg10-3dpole`, `3d-vertical-cross-pole`, `3d-no-contour-at-resolution` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Inspect triangles, wires and extracted contours near unsampled poles in both axes. |
| MG-11 | Dynamic coefficients and graph types | Examples | `v3-dyna-b`, `v3-dyna-polar`, `dyna-0`, `dyna-4` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Retain one moving coefficient and several fixed values across Cartesian, polar and parametric playback. |
| MG-12 | Mixed graph editor, styles and arbitrary rows | Examples | `v3-graph-mixed`, `bundle-modify-link-ui`, `cubic-table` | [graph-variable-qa.mjs](../../scripts/graph-variable-qa.mjs) | Check arbitrary rows, styles and sharing through the full edit, trace, solve and export sequence. |
| MG-13 | 3D templates, independent extents and profile axis | Examples | `v3-3d-grid-2`, `v3-3d-grid-50`, `v3-3d-grid-1`, `v3-3d-revolve-y`, `3d-line-plane-rational-point` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Exercise each template, independent extents and clipping with a nondefault camera and scale. |
| MG-14 | Geometric construction and display state | Examples | `geo-locked-angle-A`, `geo-transforms`, `geo-live-animation`, `geo-export-lists` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Edit a locked construction, move a parent and reopen the figure. Recheck dependants and exported data. |
| MG-15 | Spreadsheet ranges and workbooks | Examples | `v3-sheet-sort`, `v3-sheet-bindings`, `bundle-sheet` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Exercise range selection, sort, fill, formatting and named sheets through reload with external bindings. |

## Interaction

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| UX-01 | Real and complex result selection | Examples | `audit-ux01-real-sqrt`, `audit-ux01-real-pow`, `audit-ux01-complex-sqrt`, `audit-ux01-complex-pow`, `ux01-real-vs-complex-mode` | [scientific-errors-qa.mjs](../../scripts/scientific-errors-qa.mjs) | Compare Real and complex modes with powers, branch choices, saved answers and explicit domain messages. |
| UX-02 | Localized numeric entry | Examples | `audit-ui-units-de-ar-malformed` | [units-locale-qa.mjs](../../scripts/units-locale-qa.mjs) | Cross locale boundaries during editing. Exercise IME, paste and malformed grouping as well as localized display. |
| UX-03 | Visible save status and recovery | Review | — | [startup-recovery-qa.mjs](../../scripts/startup-recovery-qa.mjs) | Simulate missing storage, quota, corrupt records and future schema. Reopen and verify that the original remains recoverable. |
| UX-04 | Full scientific project backup | Review | — | [instrument-session-qa.mjs](../../scripts/instrument-session-qa.mjs) | Export a representative full project, restore into a clean profile and verify each workspace and attachment. |
| UX-05 | Matched import and export limits | Review | — | [security-v3-qa.mjs](../../scripts/security-v3-qa.mjs) | Compare each advertised export size against the import and merge limits, including the boundaries. |
| UX-06 | Rollback across project stores | Review | — | [security-v3-qa.mjs](../../scripts/security-v3-qa.mjs) | Repeat interruption at each store, protected-row and merged-cap boundaries. Independent recovery review remains open. |
| UX-07 | Protected history retention | Review | — | [security-v3-qa.mjs](../../scripts/security-v3-qa.mjs) | Verify the 2,001st protected entry cannot evict a saved result silently, including multiple windows. |
| UX-08 | Replay with scientific context | Examples | `financial-named-list` | [function-recall-qa.mjs](../../scripts/function-recall-qa.mjs) | Change the source graph, list, seed or settings. Distinguish the original answer from an intentional recalculation. |
| UX-09 | Shared function bank | Review | — | [graph-variable-qa.mjs](../../scripts/graph-variable-qa.mjs) | Check the 20 committed slots and independent drafts in both directions. Repeat conflicting updates and reload. |
| UX-10 | Inequality solve availability | Review | — | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Confirm when inequality boundaries can be solved and when the interface explains an unsupported action. |
| UX-11 | Shared memory persistence | Examples | `memory-ms`, `memory-mr`, `memory-m_plus`, `memory-m_minus`, `memory-mc` | [desktop-workflows-qa.mjs](../../scripts/desktop-workflows-qa.mjs) | Check the documented memory boundary across windows, Minis, restart and importing into a second profile. |
| UX-12 | Unbroken numeric results | Examples | `units-mi-m`, `percent-small-handoff` | [scientific-continuation-qa.mjs](../../scripts/scientific-continuation-qa.mjs) | Measure visible characters for long Units and Scientific values at the supported scales, including RTL. |
| UX-13 | Provenance through presentation | Examples | `SA-EX-01`, `SA-EX-04`, `audit-root03-km-mi` | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Follow exact, approximate and measured labels through format, transfer, saved steps, copy and export. |
| UX-14 | FIX, SCI, NORM1 and NORM2 | Examples | `v3-format-norm1`, `v3-format-norm2`, `format-ui-engineering`, `format-ui-dms` | [scientific-ui-qa.mjs](../../scripts/scientific-ui-qa.mjs) | Challenge rounding carry, negative zero, exponent boundaries and recalculation from unrounded input. |
| UX-15 | Clipboard and capture actions | Review | — | [scientific-assignment-qa.mjs](../../scripts/scientific-assignment-qa.mjs) | Check select, cut, copy, paste and fallback on denied host writes. Verify the keyboard without an external clipboard. |
| UX-16 | Accessible shifted key names | Review | — | [instrument-speech-qa.mjs](../../scripts/instrument-speech-qa.mjs) | Use real screen readers to verify modifier changes, active legends and both sides of the page rocker. |
| UX-17 | Semantic math navigation | Review | — | [natural-editor-qa.mjs](../../scripts/natural-editor-qa.mjs) | Verify nested fractions, powers, matrices and integrals with keyboard, speech and a live error correction. |
| UX-18 | Dock focus and tab semantics | Review | — | [history-restore-qa.mjs](../../scripts/history-restore-qa.mjs) | Check modal focus containment, tab names, return focus, scroll position and saved mode on narrow layouts. |
| UX-19 | Scientific workflows on phones | Examples | `audit-ui-mobile-soft-keyboard` | [phone-workspaces-qa.mjs](../../scripts/phone-workspaces-qa.mjs) | Use a real phone keyboard for a nested formula, 20-function entry, list import and regression. |
| UX-20 | Worker timeout and recovery | Review | — | [integration-limit-qa.mjs](../../scripts/integration-limit-qa.mjs) | Cancel long evaluations, then complete another one. Check drafts, worker restart and stale responses. |
| UX-21 | Coherent offline updates | Review | — | [offline-update-qa.mjs](../../scripts/offline-update-qa.mjs) | Repeat cache replacement with an old unsaved tab, failed assets and interrupted activation while offline. |
| UX-22 | Native mobile package | Future | — | — | A signed native Android build requires separate device qualification. PWA tests do not cover this. |
| UX-23 | Typed state boundaries | Examples | `v3-platform-profiles` | [instrument-session-qa.mjs](../../scripts/instrument-session-qa.mjs) | Inventory runtime schema, handlers, labels, persistence and documentation. Check unknown commands and versions. |
| UX-24 | Desktop hierarchy and context | Examples | `audit-ui-ux-and-power-qol` | [companion-mode-qa.mjs](../../scripts/companion-mode-qa.mjs) | Exercise linked and independent navigation, return, saved screen and visible source of each side panel. |
| UX-25 | Manual-linked task qualification | Review | — | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Trace each claimed operation to the current controls, expected value, error path and language coverage. |

## Shared causes

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| ROOT-01 | Canonical parser and locale boundary | Examples | `audit-root01-comma`, `audit-root01-malformed`, `audit-ui-units-de-ar-malformed` | [units-locale-qa.mjs](../../scripts/units-locale-qa.mjs) | Exercise valid local decimal input and reject noncanonical input at the API boundary. |
| ROOT-02 | Identity conversion near exponent limit | Examples | `audit-root02-1e9999` | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Check near-limit identity conversions without unnecessary intermediate scaling or misleading steps. |
| ROOT-03 | Rational factors and rounded expansions | Examples | `audit-root03-km-mi`, `units-km_h-m_s` | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Verify exact ratios and the label of a rounded expansion separately. |
| ROOT-04 | Large decimal-string percentage difference | Examples | `audit-root04-percent`, `audit-ui-root04-percent`, `percent-change`, `SA-EX-11` | [percentage-qa.mjs](../../scripts/percentage-qa.mjs) | Confirm large adjacent integers remain distinct through storage, evaluation, display and copying. |

## Graph and Table

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| G01 | 20 shared definitions in Graph and Dynamic Graph (77, 92–93) | Review | — | [graph-variable-qa.mjs](../../scripts/graph-variable-qa.mjs) | Reopen both apps after changing all 20 stored slots. Retain unsubmitted rows and choose between two competing edits without changing another row. |
| G02 | Per-function Cartesian y=, horizontal X=, and inequality relations (78,80-81) | Examples | `bundle-graph-domain`, `bundle-graph-union`, `bundle-curved-intersection-ui` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Try all ten relations. Inspect open and closed edges on the LCD, on a saved graph and in exported output. |
| G03 | Mix Cartesian, polar and parametric functions in one plot (78) | Examples | `v3-graph-mixed`, `draw-1+cos(t)` | [graph-trace-qa.mjs](../../scripts/graph-trace-qa.mjs) | Trace a line, a circle and a parametric ellipse together. Check each parameter domain and axis label. |
| G04 | Composite function references (79) | Examples | `v3-graph-composite`, `bundle-graph-composite` | [function-recall-qa.mjs](../../scripts/function-recall-qa.mjs) | Trace through five levels and a cycle, including a restricted inner domain. Compare with direct evaluation. |
| G05 | Parameter-list families and a single-value parameter suffix (79) | Examples | `v3-graph-suffix`, `bundle-graph-parameter` | [coefficient-entry-qa.mjs](../../scripts/coefficient-entry-qa.mjs) | Select, trace and solve each generated curve from both kinds of parameter entry. |
| G06 | Inline list-valued graph families (79) | Examples | `v3-graph-inline`, `v3-graph-mismatch` | [graph-correction-qa.mjs](../../scripts/graph-correction-qa.mjs) | Check an empty list and mismatched lengths. Make sure the error leaves the previous graph available. |
| G07 | Function domain restrictions (79) | Examples | `bundle-graph-domain` | [graph-rows-qa.mjs](../../scripts/graph-rows-qa.mjs) · [graph_wave_1.rs](../../crates/pcalc-api/tests/graph_wave_1.rs) | Evaluate at and just beyond both ends. Reverse the pair, try a single shared endpoint, test a narrow common interval and check nested domains. |
| G08 | Linear equation templates and vertical-line cases (79-80) | Review | — | [graph-lines-qa.mjs](../../scripts/graph-lines-qa.mjs) | Compare the plotted points with the line equations. Repeat with a full function list and the hardware keys. |
| G09 | Enable or disable stored functions without deleting them (81) | Review | — | [graph-rows-qa.mjs](../../scripts/graph-rows-qa.mjs) | Hide a row. Confirm it stays out of analysis, table and export until re-enabled with its original definition. |
| G10 | Independent line style and color (81) | Review | — | [graph-rows-qa.mjs](../../scripts/graph-rows-qa.mjs) | Give adjacent rows distinct line styles. Insert a curve, switch finishes, reload and verify the export. |
| G11 | Union/intersection inequality regions (80,271) | Examples | `bundle-curved-intersection-ui`, `bundle-graph-intersection`, `bundle-graph-union` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Use pointwise predicates inside and outside narrow intersections and unions. Check the warning below pixel resolution. |
| G12 | Viewport bounds, grid scales and parameter pitch (82-83) | Review | — | [graph-window-qa.mjs](../../scripts/graph-window-qa.mjs) | Change viewport width and parameter step independently. Inspect restored limits, pitch, labels and grid. |
| G13 | Zoom presets, previous/original view, box and auto windows (83-84) | Review | — | [graph-zoom-qa.mjs](../../scripts/graph-zoom-qa.mjs) | Exercise fit, box, presets, previous and reset. Return to the same bounds after zooming in a split view. |
| G14 | Out-of-range dialog and explicit View Window policy (77,82) | Review | — | [graph-window-qa.mjs](../../scripts/graph-window-qa.mjs) | Try a valid curve outside the view, then an invalid domain. Check that the recovery actions distinguish the two. |
| G15 | Trace keyboard movement and curve selection (87) | Examples | `audit-mg01-trace` | [graph-trace-qa.mjs](../../scripts/graph-trace-qa.mjs) | Move by key and coordinate across family members. Verify the distinction between a parameter and a plotted coordinate. |
| G16 | Derivative at trace and derivative table column (82,87,271-272) | Examples | `audit-mg02-abs`, `audit-mg02-absA` | [graph-trace-qa.mjs](../../scripts/graph-trace-qa.mjs) | Compare derivative reports at a corner, endpoint and vertical tangent on the graph and in the table. |
| G17 | Root, extrema, intercept, intersection and xCal/yCal (85-87) | Examples | `cubic-root`, `cubic-maximum`, `cubic-minimum`, `cubic-yIntercept`, `cubic-yCal`, `cubic-xCal`, `cubic-intersection` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Test excluded roots, tangencies and unsupported curve types. Verify the visible reason for unavailable operations. |
| G18 | Signed integral, absolute area and between-curve bounds (85-86) | Examples | `cubic-areaBetween`, `v3-graph-absolute` | [integration-limit-qa.mjs](../../scripts/integration-limit-qa.mjs) | Cross the axis and swap integration limits. Check signed area, absolute area and bounds chosen from different sources. |
| G19 | Numerical analysis coverage and completeness (85-87) | Examples | `audit-mg03-empty`, `audit-mg03-sqrt`, `audit-mg03-invx` | [graph-rows-qa.mjs](../../scripts/graph-rows-qa.mjs) | Compare two close roots, excluded endpoints and the search limit across display and History. Inspect residual, budget and truncation metadata. Keep the integration limit checks and never infer absence from a finite search. |
| G20 | Modify coefficients and copy a modified formula (87-88) | Examples | `bundle-modify-link-ui`, `bundle-graph-parameter` | [function-recall-qa.mjs](../../scripts/function-recall-qa.mjs) | Copy a changed five-coefficient formula to a slot and Calculate. Verify preserved values after changing the source. |
| G21 | Sketch tangent, normal, inverse, shapes and text (88-89) | Examples | `bundle-sketch-ui`, `audit-mg02-abs` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Compare tangent and normal at abs(x), a cube root and an endpoint. Check saved shapes, inverse and text separately. |
| G22 | Editable arbitrary table rows and list-driven domain (89-91) | Examples | `v3-graph-xs`, `cubic-table` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Insert, replace and delete irregular inputs. Repeat from a saved list, including a missing value. |
| G23 | Store table columns to shared lists (90-91) | Review | — | [stats-lists-qa.mjs](../../scripts/stats-lists-qa.mjs) | Store one table column over a populated list. Check cancel, blank rows and out-of-domain values. |
| G24 | Split table/graph and Graph Link (91) | Examples | `bundle-modify-link-ui` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Select an irregular row by touch and key. Verify the marker on both displays. |
| G25 | Image backgrounds and graph settings (84,269-272) | Review | — | [plot-options-qa.mjs](../../scripts/plot-options-qa.mjs) | Reload a background, opacity and axis settings. Check the legend and coordinates on each finish. |
| G26 | SVG/PNG and table CSV export (Beyond baseline) | Review | — | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Inspect labels, domain, bounds and method in graph exports and table CSV. Distinguish values from formula metadata. |

## Dynamic Graph

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| D01 | Shared definitions and one selected dynamic function (92-93) | Review | — | [dynamic-graph-qa.mjs](../../scripts/dynamic-graph-qa.mjs) | Verify which committed row animates, whether a single-row restriction is offered and how edits return to Graph. |
| D02 | Animate a chosen coefficient and retain fixed alpha values (93-94) | Examples | `v3-dyna-b`, `dyna-0`, `dyna-4` | [dynamic-graph-qa.mjs](../../scripts/dynamic-graph-qa.mjs) | Vary B in A sin(Bx) + C with A and C fixed. Reopen and check all three values. |
| D03 | Cartesian, polar and parametric animation (93) | Examples | `v3-dyna-polar`, `v3-dyna-b` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Check angle units, parameter limits and domain restrictions in Cartesian, polar and parametric frames. |
| D04 | Start/end/step and bounded frame sweeps (93-94) | Examples | `dyna-0`, `dyna-1`, `dyna-2`, `dyna-3`, `dyna-4` | [dynamic-graph-qa.mjs](../../scripts/dynamic-graph-qa.mjs) | Count frames for a descending sweep and a range that does not divide evenly. Try zero, reversed and very small steps. |
| D05 | Step, speed, ping-pong and looping controls (94-95,267) | Review | — | [dynamic-graph-qa.mjs](../../scripts/dynamic-graph-qa.mjs) | Compare step, once, ping-pong and loop at two speeds. Leave mid-sweep and check that Stop and resume work. |
| D06 | Locus trails and processing-speed policy (95,267) | Review | — | [dynamic-graph-qa.mjs](../../scripts/dynamic-graph-qa.mjs) | Inspect trail limits and clear the trail. Compare the numerical sequence at low and high rendering speeds. |

## Conic

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| C01 | Cartesian/polar/parametric template catalog (96-97) | Examples | `v3-conic-parabolaX`, `v3-conic-parabolaY`, `v3-conic-circleCenter`, `v3-conic-ellipse`, `v3-conic-hyperbolaX`, `v3-conic-hyperbolaY`, `v3-conic-polarConic`, `v3-conic-parametricConic` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Reopen each template in its original form. Check the polar and parametric mappings against the Cartesian equation. |
| C02 | Conic classification and degeneracies (96-99) | Examples | `v3-conic-general-reject`, `conic-ellipse`, `conic-hyperbola` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Rotate and rescale near-degenerate forms. Check that an invalid case has no invented focus. |
| C03 | Focus, directrix, vertex, center, eccentricity and asymptotes (98-99) | Examples | `conic-parabola`, `conic-ellipse`, `conic-hyperbola` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Compare focus, asymptote, eccentricity and directrix with the indicated point or line on the graph. |
| C04 | Symmetry axis and latus rectum (98-99) | Examples | `audit-c04-conic`, `v3-conic-parabolaX`, `v3-conic-parabolaY` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Locate the axis and latus rectum by keypad and companion view. Check endpoints and length in both orientations. |
| C05 | Radius and x/y intercepts (98-99) | Examples | `conic-circle`, `v3-conic-circleCenter` | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Move a circle through tangency. Verify the radius and the count and positions of all intercepts. |
| C06 | Modify, trace, zoom, sketch and pan inside Conic (97-99) | Review | — | [instrument-graph-qa.mjs](../../scripts/instrument-graph-qa.mjs) | Change a coefficient, trace, sketch, pan and zoom without leaving Conic. Recheck the selected feature. |

## 3D Graph

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| S01 | Three-object scenes and function/template selection (100-105) | Examples | `3d-three-object-scene` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Toggle the middle of three objects. Verify slot identity, previews and saved drafts after reopening. |
| S02 | Line and plane template variants (101-103) | Examples | `v3-3d-line-plane`, `3d-line-plane-rational-point` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Convert each line and plane template to coordinates and back. Verify the original entry form. |
| S03 | Sphere, cylinder and cone templates (101-103) | Examples | `v3-3d-expanded-sphere`, `3d-cylinder-beyond-end`, `3d-cone-behind-apex` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Compare implicit and expanded spheres. Test end caps, negative dimensions and zero axes. |
| S04 | Degenerate geometry errors (103) | Review | — | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Try collinear points, a zero direction and a tiny valid direction. Inspect the exact error and the previous scene. |
| S05 | Explicit and two-parameter surfaces (103-104) | Examples | `3d-saddle`, `3d-torus`, `3d-helix`, `audit-mg05-3d-deg` | [spatial-locales-qa.mjs](../../scripts/spatial-locales-qa.mjs) | Inspect the interior between finite corners. Repeat an explicitly parameterized surface with different angle settings. |
| S06 | Solids of revolution about X and Y (103-104) | Examples | `3d-revolve-x`, `3d-revolve-y`, `v3-3d-revolve-y` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Sample known profile points about each axis and name which coordinate convention the input uses. |
| S07 | Independent XYZ view ranges and sampling grids (105-106) | Examples | `v3-3d-grid-1`, `v3-3d-grid-2`, `v3-3d-grid-50`, `v3-3d-z-clip` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Change one axis, grid and parameter range independently. Exercise the cost limit and recovery. |
| S08 | Numeric camera angles, presets, manual rotation and spin (105-106,109) | Examples | `3d-control-drag`, `3d-control-keyboard`, `3d-control-front`, `3d-control-iso` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Check degree entry, reset and automatic spin stop. Compare world coordinates before and after rotation. |
| S09 | Line/area colors and separate axis labels (104-105,268) | Examples | `3d-control-axis`, `3d-control-grid`, `3d-control-transparent` | [spatial-locales-qa.mjs](../../scripts/spatial-locales-qa.mjs) | Restore line and face colors and independent axis labels. Identify a selected object without relying on hue. |
| S10 | Template cross sections and analytic classification (106-107) | Examples | `3d-sphere-tangent`, `3d-sphere-outside`, `3d-sphere-cross-x`, `3d-oblique-cylinder-ellipse`, `3d-closed-cone-longitudinal` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Repeat empty, tangent and coincident slices. Compare tilted cuts with the finite caps included. |
| S11 | Cross sections of arbitrary surfaces (Beyond baseline) | Examples | `3d-off-grid-paraboloid-tangency`, `3d-no-contour-at-resolution`, `3d-parametric-torus-tangent` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Check whether an unresolved contour is identified in the graph and export with method and sampling resolution. |
| S12 | Line/plane intersections, relationships, angles and distances (107-109) | Examples | `3d-lines-nearly-parallel`, `3d-line-plane-rational-point`, `3d-plane-line-reversed`, `3d-planes-parallel` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Translate and rescale a line pair, then exchange operands. Specify the parsed coordinates to which exactness applies. |
| S13 | Trace coordinate entry and object navigation (108) | Review | — | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Compare direct coordinates to keyboard and pointer traces across several objects. Label the surface parameters. |
| S14 | Surface topology at discontinuities (Scientific correctness) | Examples | `audit-mg10-3dpole`, `3d-vertical-cross-pole` | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Move a pole between sample lines. Inspect triangles, wire edges, sections and unresolved-cell warnings. |
| S15 | 3D plot-point and text sketches (109-110) | Review | — | [graph3d-controls-qa.mjs](../../scripts/graph3d-controls-qa.mjs) | Rotate a point and label, pick them, reopen and verify the export in world coordinates. |

## Recursion

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| R01 | Three explicit, first-order or second-order formulas (111-113) | Examples | `fibonacci`, `recursion-fibonacci-ui`, `bundle-recursion` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Mix explicit, first-order and second-order rules. Verify all seed fields and aliases through both displays. |
| R02 | Acyclic mixed-order dependencies (112-113) | Examples | `audit-mg06-acyclic` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Reverse the legal dependency order. Try a genuine cycle and recover without losing valid rules. |
| R03 | Cumulative sum origin by formula type (114) | Examples | `audit-mg04-cumsum` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Check sums with a late start and nonunit stride for each formula type. |
| R04 | Angle context and expression function coverage (112,267) | Examples | `audit-mg05-rec-deg`, `audit-num25-seq-deg` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Compare sin(30) at the first index before and after changing the angle mode. Inspect the available functions. |
| R05 | Table range up to 999 rows and index 1e6 (112) | Examples | `v3-recurrence-999` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Check index one million with an explicit formula. Compare the row limit with the evaluation budget for a recurrence. |
| R06 | Sequence graphs, styles, selection and list export (114-118) | Review | — | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Link selected terms and sums to the table, change line style and verify exported list precision. |
| R07 | Phase graphs for selected sequence pairs (115-116) | Review | — | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Plot two eligible columns and then remove one. Check the recovery message and saved selection. |
| R08 | Step-by-step web graphs and an independent start (116-117) | Review | — | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Trace a fixed point by hand and compare step and play. Confirm the web diagram can use an independent start. |

## Spreadsheet

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| W01 | A1:Z999 addressing and practical capacity (59) | Examples | `audit-mg08-sheet472` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Address the final cell and navigate a populated grid. Distinguish addressability from practical recalculation and storage limits. |
| W02 | Constants evaluate once. Formulas remain live (60-61) | Examples | `sheet-original`, `sheet-edited`, `sheet-calculation-chain` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Compare a committed arithmetic value with a formula after changing a referenced cell and reopening. |
| W03 | Text-entry marker and cell value types (60) | Review | — | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Import text starting with digits, the literal marker and an equals sign. Check the original type survives a round trip. |
| W04 | Cell references and relative/absolute Fill (61-64) | Review | — | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Fill across mixed absolute and relative references at a grid boundary. Verify rollback after a bad destination. |
| W05 | Global alpha/list/matrix/vector bindings (61,68-69) | Examples | `v3-sheet-bindings` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Edit a bound variable, list, matrix and vector in turn. Inspect stale, empty, text and failed cells. |
| W06 | CellIf/Min/Max/Mean/Median/Sum/Prod catalog (65-66) | Examples | `bundle-sheet` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Try each cell function with blanks and errors. Confirm median and conditional evaluation against hand values. |
| W07 | GRAB reference insertion (64-65) | Examples | `bundle-sheet` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Insert a reference at a mid-formula cursor using keys and touch. Retain the intended modifiers. |
| W08 | Range/row/column selection and copy/cut/paste (59-64) | Review | — | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Cut and paste a range twice. Inspect translated references, dependants and rollback if one destination fails. |
| W09 | Sequence-fill dialog (62) | Review | — | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Preview a sequence over occupied cells. Cancel and repeat at the stated capacity. |
| W10 | Sort, structural edits and clearing policies (66-67) | Examples | `v3-sheet-sort` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Check dependants while sorting, inserting, deleting and undoing. Verify clearing content and clearing style separately. |
| W11 | Named workbook New/Open/Save As/Delete (67) | Review | — | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Create, duplicate, reopen, rename and delete a book. Restore through a clean test profile. |
| W12 | Cell colors and formatting (68) | Review | — | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Edit a colored cell, change themes, then reopen. Verify the stored value independently of formatting. |
| W13 | Manual/automatic recalculation and variable changes (70,266) | Examples | `v3-sheet-bindings` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Switch to manual recalculation, change an input and inspect stale markers until recalculation. |
| W14 | Spreadsheet statistics and regression workflow (70-75) | Review | — | [stats-workbench-qa.mjs](../../scripts/stats-workbench-qa.mjs) | Fit a model from selected ranges. Trace weights, residuals and transferred coefficients through the sheet. |
| W15 | Multiple graph types and frequency policies (72-76) | Review | — | [stats-workbench-qa.mjs](../../scripts/stats-workbench-qa.mjs) | Check each chart with and without frequency columns. Compare labels and the accessible data table. |
| W16 | CSV import, export and range charts (296–300 and PCT extensions) | Examples | `bundle-csv-ui` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Round-trip quoted cells, decimal separators and formulas. Distinguish a literal value export from formula source. |

## Database

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| B01 | 118 elements and scientific reference edition (188-190) | Examples | `database-Au`, `database-Zr`, `database-51`, `database-Rg` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Check all 118 records against a pinned edition, including intervals and bracketed isotope masses. |
| B02 | Periodic table, grouping and search (189-191) | Examples | `database-edit-and-drawer` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Navigate all groups. Search by localized name, symbol and nearest weight, including ties. |
| B03 | Element details, illustrations and descriptions (189-190) | Review | — | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Review element descriptions, image provenance and text alternatives with the network disconnected. |
| B04 | Weight overrides, bracket status and reset (191-192) | Examples | `database-edit-and-drawer`, `database-reset` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Override one bracketed value. Reset it, then reset the table and confirm the edition remains visible. |
| B05 | Full periodic-table transfer to Spreadsheet (192) | Examples | `audit-mg08-sheet472` | [worksheet-view-qa.mjs](../../scripts/worksheet-view-qa.mjs) | Check 118 rows, four columns, types and edition after transfer. Preview and cancel an overwrite. |
| B06 | Physical constants, CODATA edition and uncertainty (192-194) | Examples | `database-speed-of-light-in-vacuum`, `database-Faraday-constant`, `database-Bohr-magneton`, `SA-EX-04` | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Keep edition, exact or measured status and uncertainty visible when moving a constant into another calculation. |
| B07 | Constant overrides, favorites and variable transfer (193-194) | Examples | `database-variable-transfer`, `database-reset` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Favorite a changed constant, transfer it and reopen. Verify how source, overrides and favorites respond to reset. |

## Geometry

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| J01 | A dependency-based Geometry document (159-162) | Examples | `geo-named-figure`, `geo-draw-on-canvas` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Reopen a construction with dependent objects and an undo history. Verify stable identifiers and angle context. |
| J02 | Points, segments, lines, rays, vectors, circles and arcs (163-164) | Examples | `geo-primitives`, `geo-lens` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Move parent points. Check incidences and the difference between a ray, a segment and an infinite line. |
| J03 | Polygons, regular polygons and function graphs (163-164) | Examples | `geo-primitives`, `geo-function-pole`, `geo-function-cusp` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Drag regular polygons with three and twelve sides. Compare function plots across angle modes. |
| J04 | Selection, move, hide, color, labels and undo/redo (164-168) | Examples | `v3-geometry-style`, `geo-drag-scrollbar` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Select overlapping objects by key and touch. Undo movement, visibility, style and label changes. |
| J05 | Perpendicular/parallel lines, bisectors, midpoint, intersection and tangent (169-171) | Examples | `geo-tangent`, `geo-curve-tangent`, `geo-euler` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Move through a tangent and a degenerate construction. Track branch identity and ambiguous intersections. |
| J06 | Reflection, translation, rotation, dilation and point reflection (171-173) | Examples | `geo-transforms` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Compose rotations and a negative dilation. Move the source and verify the resulting coordinates and angle units. |
| J07 | Measurements, equations and locked constraints (174-178) | Examples | `geo-locked-angle-A`, `geo-locked-length`, `geo-perpendicular-lock` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Drag a locked right triangle. Check inconsistent constraints and the explanation when several outcomes remain possible. |
| J08 | Live measurement expressions and annotations (177-180) | Review | — | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Change a dependency and inspect the annotation. Test a cycle, then verify the units and expression in the export. |
| J09 | Animation, loci, trace and measurement tables (181-187) | Examples | `geo-locus-circle`, `geo-locus-parabola-locked`, `geo-live-animation`, `geo-export-lists`, `geo-export-sheet` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Step along a path. Compare exported measurement rows with the construction and exercise the documented column limit. |
| J10 | Named construction files and background images (166-168) | Examples | `geo-named-figure` | [instrument-geometry-qa.mjs](../../scripts/instrument-geometry-qa.mjs) | Reopen a saved figure. Compare branch identity, background, dependencies and file version after a round trip. |

## Offline laboratory

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| E01 | physical sensor connection, discovery and live acquisition (200-221,237-245) | Future | — | — | Separate future sensor discovery and live acquisition from the offline sample workflow. A browser run cannot qualify a device. |
| E02 | Offline sample tables, trace, interval mean and changes (222-226) | Future | — | — | Retain units and missing samples across import, selection, differences and interval averages. |
| E03 | Smoothed derivatives, signed area and fitting (226-228) | Future | — | — | Qualify smoothing, endpoint treatment, derivative uncertainty and fit residuals against recorded and analytic signals. |
| E04 | Custom axes, dual y axes, derived channels and transfers (229-233) | Future | — | — | Keep source samples, axes, units and transformations when deriving and exporting new channels. |
| E05 | Offline calibration records and tare/offset (217-221) | Future | — | — | Retain raw readings, reference pairs, range and uncertainty when fitting a calibration or applying tare. |
| E06 | Ball Bounce derived-physics workflow (234-237) | Future | — | — | Compare bounce estimates to known fixtures and preserve the original data after each derivation. |

## Programming

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| P01 | Runtime profile and numerical differences (123-124) | Future | — | — | Specify the runtime, number model and claimed subset before comparing numerical behavior. |
| P02 | Editor, shell, files, encoding and limits (124-128,141-144) | Future | — | — | Verify encoding, editing, file limits, imports and restart behavior against that declared subset. |
| P03 | Builtins, math and random modules (128-131) | Future | — | — | Exercise each advertised builtin, domain error, math function and random seed contract. |
| P04 | The matplotlib.pyplot subset (131-137) | Future | — | — | Qualify rendered plots against explicit drawing and coordinate fixtures. |
| P05 | Turtle graphics and pixel drawing (138-141) | Future | — | — | Exercise key input, interruption and drawing limits for both turtle and pixel output. |
| P06 | Isolation, offline installation and addon API (Product architecture) | Future | — | — | Verify permission boundaries, offline packaging, cancellation and typed exchanges separately per supported platform. |

## Assurance

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| SA3-01 | Freeze qualified scope and method inventory | Examples | `v3-platform-profiles` | [manual-navigation-qa.mjs](../../scripts/manual-navigation-qa.mjs) | Match versioned operations and advertised profiles to the current method, precision tier, limits and warning inventory. |
| SA3-02 | Reproduce earlier findings and actual user routes | Examples | `audit-mg01-calc`, `audit-ui-root04-percent`, `audit-ui-units-de-ar-malformed` | [workspace-walkthrough-qa.mjs](../../scripts/workspace-walkthrough-qa.mjs) | Reproduce historical cases on the actual interface and the raw API. Separate reproducing an input from judging its answer. |
| SA3-03 | Predeclare domain/tolerance/algorithm and verify independently | Examples | `SA-EX-01`, `SA-EX-05`, `SA-EX-10`, `SA-EX-12` | [integration-limit-qa.mjs](../../scripts/integration-limit-qa.mjs) | Record the domain, tolerance and reference before testing each method. Compare the answer with an independent computation. |
| SA3-04 | NIST StRD statistical tests | Examples | `StRD-NumAcc1`, `StRD-NumAcc4`, `StRD-Pontius`, `StRD-SiRstv` | [decimal-statistics-qa.mjs](../../scripts/decimal-statistics-qa.mjs) | Run the full statistical comparison with the original inputs. Preserve refusals and raw precision misses alongside higher precision routes. |
| SA3-05 | Units and constants provenance | Examples | `SA-EX-01`, `SA-EX-02`, `SA-EX-03`, `SA-EX-04` | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Check catalog edition, uncertainty, units, conversion constants and provenance after transfer. |
| SA3-06 | Warnings propagate to all outputs | Review | — | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Trace warnings and precision through saved results, LCD, clipboard, export, restore and downstream calculations. |
| SA3-07 | Fault injection and bounded execution | Review | — | [security-v3-qa.mjs](../../scripts/security-v3-qa.mjs) | Record tested fault boundaries, execution budgets and recovery. Keep the independent cross-store and Ubuntu recovery decisions separate. |
| SA3-08 | Reproducible validation and independent review | Review | — | [diagnostics-qa.mjs](../../scripts/diagnostics-qa.mjs) | Record revision, binary hash, operating system, inputs, expected outputs, pass rule and differences for independent replay. |

## Reference groups

| ID | Area | Link status | Named cases | Related check | Further exercise |
| --- | --- | --- | --- | --- | --- |
| STD-01 | IEEE 754-2019 | Examples | `SA-EX-05`, `calc-cancel` | [scientific-ui-qa.mjs](../../scripts/scientific-ui-qa.mjs) | Check the relevant binary64 and decimal behaviors individually, including signed zero, subnormals, infinities and rounding. A decimal precision label cannot establish conformance. |
| STD-02 | IEEE 1788 interval arithmetic | Future | — | — | An interval claim needs proved outward rounding and a specified containment contract. A sampled graph or estimated integration error cannot establish an enclosure. |
| STD-03 | BIPM SI Brochure | Examples | `SA-EX-01`, `SA-EX-02`, `SA-EX-03` | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Verify each exact defining constant and prefix with the pinned edition. Track the separate rounding of a displayed value. |
| STD-04 | NIST CODATA 2022 | Examples | `SA-EX-04`, `database-Faraday-constant`, `database-molar-gas-constant` | [unit-transfers-qa.mjs](../../scripts/unit-transfers-qa.mjs) | Compare every claimed constant and its uncertainty with the archived edition. Inspect overrides and reused values. |
| STD-05 | GUM measurement uncertainty | Review | — | — | Specify measurands, units, uncertainty inputs and correlations. An uncertainty field alone does not propagate measurement uncertainty. |
| STD-06 | JCGM 101 and 102 | Future | — | — | Check propagation of distributions and correlated outputs independently when that workspace exists. |
| STD-07 | NIST StRD | Examples | `StRD-NumAcc1`, `StRD-NumAcc4`, `StRD-Pontius`, `StRD-SiRstv` | [decimal-statistics-qa.mjs](../../scripts/decimal-statistics-qa.mjs) | Retain published values, data hashes and per-result digit scores. Keep pre-rounded and original-decimal comparisons separate. |
| STD-08 | NIST DLMF | Examples | `SA-EX-12`, `audit-num11-fsurv`, `audit-num13-poisson` | [normal-tail-qa.mjs](../../scripts/normal-tail-qa.mjs) | Name each applicable formula, range and limiting case. Compare very small probabilities using a relative or logarithmic criterion. |
| STD-09 | ISO/IEC 25010:2023 | Review | — | [startup-recovery-qa.mjs](../../scripts/startup-recovery-qa.mjs) | Define measurable quality criteria and the supported environment matrix. Verify failure recovery, resource use and responsiveness on that matrix. |
| STD-10 | ISO/IEC/IEEE 29119-2:2021 | Review | — | [workspace-walkthrough-qa.mjs](../../scripts/workspace-walkthrough-qa.mjs) | Connect each test basis to its expected observation, environment, execution, actual output, defect disposition and retest. |
| STD-11 | ASME verification and validation | Review | — | — | Define the intended use, input uncertainty, validation data and consequence of error for each discipline. Worked examples do not establish engineering suitability. |
| STD-12 | WCAG 2.2 | Review | — | [instrument-speech-qa.mjs](../../scripts/instrument-speech-qa.mjs) | Combine keyboard tests, zoom, contrast and motion review with actual assistive technology and native-language review at task level. |

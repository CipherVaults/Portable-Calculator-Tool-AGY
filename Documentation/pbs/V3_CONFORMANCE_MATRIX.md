# PCT v3 conformance matrix

For later observations, see the [review index](V3_REVIEW_INDEX.md) and [engineering ledger](EXECUTION_AND_CODING_LEDGER.md#e-145--uncover-the-result-after-restoring-history). The entries below retain their original scope and dates.

**Wave 1 local integration qualification.** This register tracks 73 findings, 106 reference-guide capabilities, eight scientific assurance gates and twelve standards or reference mappings. The baseline columns preserve the pre-merge assessments at `14f4fe478e35f3c4fceef35eb59a00eea9c319bf` and the E-13 results at `c5953b3`. E-14 records the local runs on the integrated tree based on `ec871cf7a37bde81745b691904a2eadbd65fd80d`. [Execution ledger](EXECUTION_AND_CODING_LEDGER.md)

**Reading a row.** **V** records the stated example on its named surface. **P** means the full acceptance scenario still needs evidence. A suffix such as **API**, **browser**, **Windows** or **reader** points to observations in the lookup below. **D** identifies a later milestone and **X** an exclusion. The engine column names the operation or host under test. A mixed tier can combine exact identities, rounded scalars and sampled geometry.

**E-15 release-candidate closure (11 December 2026).** `scripts/security-v3-qa.mjs` now supplies browser, API and static evidence for **SA3-07** and the **UX-06** rollback scenario. It found and fixed a rollback-ordering partial commit, a newer-schema session overwrite and two Geometry backup omissions. **GOV-01** activated Apache-2.0 under the owner's sole-ownership authorization. Claude Duet's PR #8 (34-digit `e^x`, Student *t* and *F* at large degrees of freedom) was merged after both CI jobs passed. The candidate also adds the AI development credits, the desktop Mini opening fix and the 17-app HOME layout fix. The [ledger E-15 entry](EXECUTION_AND_CODING_LEDGER.md#e-15--v300-release-candidate-closure) holds the full gate matrix and artifact digests, and the [security dossier §7](SECURITY_HARDENING_DOSSIER.md#7-v300-sa3-07-security-crash-resilience--adversarial-boundary-audit-11-december-2026) the probe inventory and limits. Rows not named here keep their E-14 status.

**Audit section 16.3 scope.** The local finding and capability evidence applies to the tested inputs, tolerances, hosts and artifacts. The original probe IDs identify historical reproductions. M- and Q- IDs describe acceptance scenarios. Match the required actions, output, platform and persistence checks before closing an entire row. Antigravity owns the independent Security/D4 gate and the owner holds release acceptance. Certification, whole-standard conformance and domain accreditation are outside this evidence. [Methods and limits](../SCIENTIFIC_METHODS_AND_LIMITS.md)

## Post-merge evidence lookup

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| Deterministic raw-ABI WASM, two identical builds | 2,012,206 | `fd9a3daa399b32237ec7304530c51bbaf18d774c2a5fbecc36e38b85de348f67` |
| Windows release executable used for native scenes | 16,654,336 | `73f752c308ce34f8919cd5d77b51cb71f7c68ad47abadec2175302c33e12ab0a` |
| Generated multilingual manual HTML checked by the generator | 781,401 | `122d50b670f421d5070733bd12cfcdd363d95da645584239a782a494aa88015b` |

The sprint oracle records native API bridge SHA-256 `767c9c18058eebfd003b0ce95283cc44601f54c58de6bfde48a86e65b9a94a49` and independent reference-manifest SHA-256 `5515dda2d8e85eb1c0f47a39032085e25a8dd4393020cd2d48f3700f764e5c8a`. Its bridge serves API requests. The Windows executable in the table hosts the actual desktop windows. The E-14 evidence directory contains the following reports.

| Finding or capability | Observed on the integrated build | Evidence in the local receipt |
|---|---|---|
| All groups in the executable cross-reference below | 96/96 registered independent cases passed. 96/96 matched native and WASM response sequences. Each case records requests, responses, fields and comparison rules. | `math-stress/V3_SPRINT_ORACLES.json` → `cases`, `observations`, `results` by case ID |
| Numerical and UI regression corpus | 547/547 engine cases, 547/547 byte-identical responses, 645/645 browser UI observations, 49/49 additional engine regressions and 4/4 browser audit/QoL scenarios passed. 547/547 engine cases had a paired UI observation. | `math-stress/MATH_ACCURACY_REPORT.json` → `summary`, `engine`, `ui`, `auditEngine`, `auditUi` |
| ROOT-04 · Percentage change | From 9007199254740992 to 9007199254740993 the API returned the decimal percentage `1.11022302462515654042363166809082e-14`. The Chromium Percentage workspace displayed an increase. | `audit-root04-percent` and `audit-ui-root04-percent` |
| B06, SA3-05, STD-03/04 · Units and constants | SA-EX-01…03 check exact length and affine temperature semantics. SA-EX-04 checks the worksheet constant. Native/WASM lookup probes separately check exact and measured CODATA records, edition and stated uncertainty. Cross-app propagation remains a separate criterion. | Sprint report and `logs/parity.log` |
| SA3-04, STD-07 · Statistics | Four pinned StRD adapters cover two univariate datasets, one polynomial regression and one ANOVA. Inspect the field errors and required LRE for each adapter. | Sprint report → `StRD-NumAcc1`, `StRD-NumAcc4`, `StRD-Pontius`, `StRD-SiRstv` |
| MG-14, J04/07/09/10 · Geometry | Browser observations exercise named-figure reload and measurement-table transfer to Statistics and Spreadsheet. Release WebView2 exercises a dragged locked angle, Euler construction, lens, circle locus and a tangent in Scientific Mini. | Math UI IDs `geo-named-figure`, `geo-export-lists`, `geo-export-sheet` and the five `desktop-geometry/` scenes |
| UX-19 · A4-075…077 platform separation | Served web on desktop and emulated phone, and single-file HTML, redirect legacy Mini routes to the Scientific workspace. The migration test declines and then confirms an import, comparing original slot bytes, the active backup, an unsupported slot and a companion list. Windows workflow observations check independent Mini slots and restored Basic and Scientific windows. | `logs/boot.log`, `desktop-workflows/native-workflows.json` |
| UX-25, STD-12 · A4-079…081 reader | Chromium exercised 216 localized chapters, 1788 table rows, 96 worked chapter links and 9 measured layouts. Tests cover temporary contents/search, focus return, RTL, restored position, 320 CSS px reflow at 200% text, offline reading, and standalone and embedded print. The Windows workflow also opens the native reader in twelve locales. | `logs/manualqa.log`, `manual/measurements.json` and `desktop-workflows/native-workflows.json` |
| Windows desktop presentation and workflows | 15/15 standard and 5/5 Geometry scenes, 20/20 workflow captures, `SMOKE_TEST_OK` and 0 orphan processes. E-14 records the observations from the visual review. Physical mobile devices, assistive-technology user trials, Linux native windows and independent D4 approval retain separate gates. | `desktop-standard/`, `desktop-geometry/`, `desktop-workflows/` and corresponding logs |

## Findings

Sprint reconciliation of the 73 original items designates 45 baseline closures, six partial repairs, 20 open targets and two later milestones. Historical reproducers identify the original observations. E-13 fixes and the broader final acceptance gate are recorded independently.

| Finding and scope | Engine / UI route | Tier | Historical probe or proposed check | Baseline | Gate |
|---|---|---|---|---|---|
| NUM-01 · Result tier and guarantees | calc.scientific.eval / graph.sample<br>Calculate / Graph → result details | mixed | N045 | E-13 baseline | P |
| NUM-02 · Large powers of negative bases | calc.scientific.eval<br>Calculate → powers | decimal34 | N001 | E-13 baseline | P |
| NUM-03 · Exact angles and real odd roots | calc.scientific.eval / calc.complex.eval<br>Calculate → exact form | mixed | N005 | E-13 baseline | P |
| NUM-04 · Variance around a large offset | calc.stats / stats.inference<br>Statistics → summary / t test | binary64 | N045 | E-13 baseline | P · API |
| NUM-05 · Nearly parallel vectors | calc.vector<br>Vector → angle | decimal34 | N011 | E-13 baseline | P |
| NUM-06 · Two-dimensional cross product shape | calc.vector<br>Vector → cross product | decimal34 | N010 | E-13 baseline | P |
| NUM-07 · Matrix actions, registers and complex entries | calc.matrix / calc.worksheet / calc.vector<br>Matrix and Vector → bank / operations | mixed | N013 | Partial | P · API |
| NUM-08 · Small pivots and scaled inverses | calc.matrix<br>Matrix → RREF / inverse | mixed | N013 | Open | P · API |
| NUM-09 · Polynomial and general equation solvers | calc.equation / calc.worksheet<br>Equation → Solver | mixed | N028 | Partial | P · API |
| NUM-10 · Integer, coordinate and complex functions | calc.scientific.eval / calc.worksheet / calc.complex.eval<br>Calculate → Catalog | mixed | N033 | Open | P · API |
| NUM-11 · F survival tail | calc.stats<br>Distribution → upper tail | binary64 | N015 | E-13 baseline | P |
| NUM-12 · Extreme normal and Cauchy scales | calc.stats<br>Distribution → density / cumulative | binary64 | N016 | E-13 baseline | P |
| NUM-13 · Degrees of freedom and Poisson tails | calc.stats / stats.inference<br>Distribution → Poisson / test | binary64 | N019 | E-13 baseline | P |
| NUM-14 · Central inverse normal and batch queries | calc.stats<br>Distribution → central area / list | binary64 | Q-NUM-14 | Partial | P · API |
| NUM-15 · Modes, quartiles and frequency summaries | calc.stats / stats.lists<br>Statistics → summary | binary64 | N047 | E-13 baseline | P |
| NUM-16 · Regression coefficients and R² scale | stats.regression<br>Statistics → Regression | binary64 | N043 | E-13 baseline | P · API |
| NUM-17 · Frequency-weighted fits and charts | stats.regression / stats.chart<br>Statistics → frequency list | binary64 | N049 | Open | P · API |
| NUM-18 · Interval methods and unequal-variance ANOVA | stats.inference<br>Statistics → intervals / tests | binary64 | Q-NUM-18 | Open | P · API |
| NUM-19 · Derivative under a large vertical offset | calc.calculus<br>Calculate → derivative | binary64 | N056 | E-13 baseline | P |
| NUM-20 · Finite quadrature and improper integrals | calc.calculus<br>Calculus → integral | binary64 | N032 | Open | P · API |
| NUM-21 · Cash-flow IRR with trailing zeros | financial.calculate<br>Financial → cash flows | mixed | N029 | E-13 baseline | P |
| NUM-22 · Fixed-percent depreciation rate | financial.calculate<br>Financial → depreciation | decimal34 | N050 | E-13 baseline | P |
| NUM-23 · Seeded random functions | calc.worksheet<br>Calculate → random catalog | mixed | N058 | Open | P · API |
| NUM-24 · Continuation and structured simulation columns | calc.probSim<br>Probability Simulation → continue / export | mixed | Q-NUM-24 | Open | P · API |
| NUM-25 · Angle context in sequences | calc.worksheet<br>Calculate → Seq | decimal34 | N051 | E-13 baseline | P |
| NUM-26 · Canonical decimal input | units.convert<br>Units → localized input | decimal34 | N025 | E-13 baseline | P |
| NUM-27 · Intentional numerical extensions | calc.scientific.eval / calc.stats / calc.probSim<br>Manual → Shortcuts, privacy and limits | mixed | N059 | Open | P |
| NUM-28 · Wide dot-product and matrix accumulation | calc.vector / calc.matrix<br>Vector → dot / Matrix → multiply | decimal34 | N012 | Open | P · API |
| NUM-29 · Tiny inverse hyperbolic sine | calc.scientific.eval<br>Calculate → asinh | decimal34 | N060 | E-13 baseline | P |
| MG-01 · Implicit multiplication precedence across views | calc.scientific.eval / graph.trace / graph3d.trace<br>Calculate / Graph / 3D → trace | mixed | scientific_6/2(1+2) | E-13 baseline | P |
| MG-02 · Cusps and vertical tangents | graph.explore / graph.trace<br>Graph → trace / tangent | binary64 | trace_nondiff_abs | E-13 baseline | P |
| MG-03 · Coincident curves with invalid regions | graph.solve<br>Graph → intersections | binary64 | gsolve_coincident_1/x | E-13 baseline | P |
| MG-04 · Initial index for cumulative sums | calc.recurrence.table<br>Recursion → table | decimal34 | recurrence_explicit_sum | E-13 baseline | P |
| MG-05 · Angle unit in recurrence and 3D | calc.recurrence.table / graph3d.trace<br>Recursion / 3D → trace | mixed | recurrence_trig_default | E-13 baseline | P |
| MG-06 · Ordering acyclic recurrence rules | calc.recurrence.table<br>Recursion → linked rules | decimal34 | recurrence_acyclic_samegen | E-13 baseline | P |
| MG-07 · Cell entry and formula aliases | calc.sheet.recalculate<br>Spreadsheet → cell entry | decimal34 | sheet_literal_alias_10+10 | E-13 baseline | P |
| MG-08 · Capacity for periodic-table transfer | database.lookup / calc.sheet.recalculate<br>Database → Spreadsheet | mixed | sheet_257_cells | E-13 baseline | P |
| MG-09 · Composite expressions and bound coefficients | graph.solve / graph.explore<br>Graph → G-Solv | binary64 | Q-MG-09 | Partial | P · API |
| MG-10 · Discontinuities in surface meshes | graph3d.scene<br>3D Graph → mesh | binary64 | 3d_pole_mesh | E-13 baseline | P |
| MG-11 · Dynamic coefficients and graph types | graph.dynamic.frame<br>Dyna → parameter selection | binary64 | dynamic_param_B | Open | P · API |
| MG-12 · Mixed graph editor, styles and arbitrary rows | graph.sample / graph.table<br>Graph & Table → definitions / rows | binary64 | Q-MG-12 | Open | P · API |
| MG-13 · 3D templates, independent extents and profile axis | graph3d.scene / graph3d.trace<br>3D Graph → entry / view window | mixed | 3d_revolveY_x | Open | P · API |
| MG-14 · Geometric construction and display state | geometry.scene / geometry.animate<br>Geometry → construct / save / reopen | mixed | Q-MG-14 | Partial | P · browser, Windows |
| MG-15 · Spreadsheet ranges and workbooks | calc.sheet.recalculate<br>Spreadsheet → range / workbook | decimal34 | Q-MG-15 | Open | P · API |
| UX-01 · Real and complex result selection | calc.scientific.eval / calc.complex.eval<br>Calculate → number mode | mixed | Q-UX-01 | E-13 baseline | P |
| UX-02 · Localized numeric entry | units.convert<br>Units → amount | decimal34 | Q-UX-02 | E-13 baseline | P |
| UX-03 · Visible save status and recovery | host persistence<br>Settings → save status / export | — | Q-UX-03 | E-13 baseline | P |
| UX-04 · Full scientific project backup | host persistence<br>Settings → export project | — | Q-UX-04 | E-13 baseline | P |
| UX-05 · Matched import and export limits | host persistence<br>Settings → project import | — | Q-UX-05 | E-13 baseline | P |
| UX-06 · Rollback across project stores | host persistence<br>Settings → restore project | — | Q-UX-06 | E-13 baseline | V · browser (E-15 fault injection) |
| UX-07 · Protected history retention | history.validate_doc / host<br>History → pin and restore | — | Q-UX-07 | E-13 baseline | P |
| UX-08 · Replay with scientific context | history.validate_entry / UI<br>History → replay | mixed | Q-UX-08 | Open | P |
| UX-09 · Shared function bank | graph.sample / graph.dynamic.frame<br>Graph → Dyna → Graph | binary64 | Q-UX-09 | E-13 baseline | P |
| UX-10 · Inequality solve availability | graph.solve / UI<br>Graph → inequality → G-Solv | binary64 | Q-UX-10 | E-13 baseline | P |
| UX-11 · Shared memory persistence | calc.memory / host<br>Memory → close and reopen | mixed | Q-UX-11 | E-13 baseline | P |
| UX-12 · Unbroken numeric results | units.convert / UI<br>Units → result display | decimal34 | Q-UX-12 | E-13 baseline | P |
| UX-13 · Provenance through presentation | units.convert / UI<br>Units → conversion details | mixed | Q-UX-13 | E-13 baseline | P |
| UX-14 · FIX, SCI, NORM1 and NORM2 | calc.scientific.format<br>Instrument settings → display format | decimal34 | Q-UX-14 | Open | P · API |
| UX-15 · Clipboard and capture actions | host / UI<br>Instrument → secondary keys | — | Q-UX-15 | Open | P |
| UX-16 · Accessible shifted key names | UI<br>Instrument → SHIFT / ALPHA | — | Q-UX-16 | E-13 baseline | P · browser |
| UX-17 · Semantic math navigation | UI<br>Calculate → natural input / result | — | Q-UX-17 | Open | P |
| UX-18 · Dock focus and tab semantics | UI<br>History → open and close | — | Q-UX-18 | E-13 baseline | P · browser |
| UX-19 · Scientific workflows on phones | meta.versions / UI<br>Phone → edit / graph / restore | mixed | Q-UX-19 | Partial | P · API, browser, Windows / physical devices pending |
| UX-20 · Worker timeout and recovery | host transport<br>Calculate → interrupt and recover | — | Q-UX-20 | E-13 baseline | P · coordinator replay |
| UX-21 · Coherent offline updates | host service worker<br>PWA → update and reopen | — | Q-UX-21 | Open | P |
| UX-22 · Native mobile package | future host<br>Android → install / resume | — | Q-UX-22 | Later milestone | D · WP10 |
| UX-23 · Typed state boundaries | host / UI<br>Cross-workspace state → change / restore | — | Q-UX-23 | Later milestone | D · typed state |
| UX-24 · Desktop hierarchy and context | UI<br>Scientific companion → Follow / Pin | — | Q-UX-24 | Open | P |
| UX-25 · Manual-linked task qualification | manual reader / UI<br>Manual → read / search / print | — | A4-079…081 | Open | P · reader |
| ROOT-01 · Canonical parser and locale boundary | units.convert<br>Units → edit localized amount | decimal34 | U01-comma | E-13 baseline | P · API, browser |
| ROOT-02 · Identity conversion near exponent limit | units.convert<br>Units → same unit | decimal34 | U04-identity-range | E-13 baseline | P |
| ROOT-03 · Rational factors and rounded expansions | units.convert<br>Units → conversion details | mixed | U06-rounded-factor-label | E-13 baseline | P · API, browser |
| ROOT-04 · Large decimal-string percentage difference | percent.change<br>Percentage → change | decimal34 | P01-large-difference | E-13 baseline | V · API and Chromium example |

Q- identifiers below complete the acceptance definition for findings without historical probe IDs. Each is a proposed task for the indicated surface. Existing probe IDs in the table refer to the first historical probe for the finding.

| Scenario | Observation required at qualification |
|---|---|
| Q-NUM-14 | InvTCD(.25,1)=+1 through the compatibility alias. Lower-CDF inverse(.25)=-1 remains separately correct. |
| Q-NUM-18 | ANOVA method/order and unreplicated assumption are visible andexported. |
| Q-NUM-24 | Continuing N trials adds new draws and preserves the pool without replacement. Restart reproduces the seed. |
| Q-MG-09 | Coefficient, domain-restricted and composite functions plus eligible y inequalities produce results or an explicit limitation, never silent or stale success. |
| Q-MG-12 | Qualify entry→style/selection→viewport→trace/solve→table editing→list transfer→restore with keyboard and touch. |
| Q-MG-14 | Reproduce a locked 90-degree angle, dependent midpoint/reflection, locus animation and measurement-table export after dragging and save/reopen. |
| Q-MG-15 | Qualify M59–76 scenarios covering structural edits, relative formulas, frequency regression, multiple graphs, named files and CSV roundtrips. |
| Q-UX-01 | In Real mode, sqrt(-1) and (-1)^(1/2) both give the documented domain error. |
| Q-UX-02 | de/fr 1,5 km resolves to 1500 m. En malformed 1,5 is rejected or explicitly interpreted, never silently treated as 15. |
| Q-UX-03 | Fault-inject quota, disabled storage, corrupt JSON, future schema, stale generation and over-budget state. |
| Q-UX-04 | Export and reopen a project in a clean browser profile with the original live inputs, graphs, datasets, drafts and settings intact. |
| Q-UX-05 | Every export that the app labels restorable can be imported under the same product profile. |
| Q-UX-06 | Merged-cap failure leaves settings, countdowns, notes and history unchanged. |
| Q-UX-07 | The 2001st protected save never silently removes an earlier protected calculation. |
| Q-UX-08 | A random/list-dependent calculation replays identically after its source dataset changes or the application restarts. |
| Q-UX-09 | Editing a supported shared function in Graph appears in Dyna and vice versa. |
| Q-UX-10 | The tested inequality case yields documented boundary roots or an explicit supported-scope message. |
| Q-UX-11 | Reload and independent-Mini behavior match the visible description. |
| Q-UX-12 | At supported widths, scale settings and locales, no result appears as two unrelated numbers. |
| Q-UX-13 | Every result can reveal what exact, approximate, rounded and measured mean for that calculation. |
| Q-UX-14 | Exercise rounding at carry boundaries, negative zero, tiny/huge values and exact-to-decimal toggles. |
| Q-UX-15 | An expression can be selected, cut and pasted using only instrument keys. |
| Q-UX-16 | With SHIFT active, the sine key announces inverse sine. With ALPHA active it announces the corresponding letter. |
| Q-UX-17 | Read and edit a nested fraction, integral, matrix and exponent using a screen reader and keyboard only. |
| Q-UX-18 | An open drawer reports expanded=true and its close action restores focus to an appropriate visible control. |
| Q-UX-19 | Complete nested-expression editing, 20-function setup, list import, regression, matrix editing and project recovery on 320/360/390/412 CSS px portrait and landscape. |
| Q-UX-20 | Cancel a long integration, parameter sweep or 3D mesh without losing the document or freezing input. |
| Q-UX-21 | An old tab with unsaved work survives a new deployment, offline transition and reload without mixed assets or lost work. |
| Q-UX-22 | A signed test APK launches offline, survives background/foreground and process death, and restores a project. |
| Q-UX-23 | A command has one schema, capability check, handler, label and documented shortcut across shell views. |
| Q-UX-24 | Users can identify which document a companion panel represents and whether it follows the LCD. |

## Reference guide capabilities

The page numbers refer to the OS 2.20 software guide. The 42 baseline capabilities, 49 Wave 1 targets, 14 deferred capabilities and one permanent hardware exclusion are disjoint. A baseline row can still have open edge cases in the scenario column. All M- scenarios require the actual UI path where an app exists.

### Graph & Table

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| G01 · 20 stored definitions shared with Dyna (77,92-93) | graph.explore / binary64 | M-G01 · Create 20 definitions, open Dyna, edit one and return. Identity, selection and expression persist across both apps. | Baseline | P |
| G02 · Per-function Cartesian y=, horizontal X=, and inequality relations (78,80-81) | graph.sample / binary64 | M-G02 · Exercise all 10 relations, show strict boundaries distinctly and preserve relation metadata through save, restore and export. | Baseline | P |
| G03 · Mix Cartesian, polar and parametric functions in one plot (78) | graph.sample / binary64 | M-G03 · Plot y=x, r=1 and a parametric ellipse simultaneously, with independent domains and trace labels. | Open | P · API |
| G04 · Composite function references (79) | graph.explore / binary64 | M-G04 · Nested y1(y2(x)) and domains agree with direct evaluation. Cycles reject. Five-level manual examples pass every evaluator. | Open | P · API |
| G05 · Parameter-list families and a single-value parameter suffix (79) | graph.explore / binary64 | M-G05 · Both manual family syntaxes produce equivalent curves. Stable family-instance IDs let trace and solve select each member. | Open | P · API |
| G06 · Inline list-valued graph families (79) | graph.explore / binary64 | M-G06 · Plot list-valued expressions. Mismatched lengths give a dimension error, never silent truncation. | Open | P · API |
| G07 · Function domain restrictions (79) | graph.explore / binary64 | M-G07 · Trace and analysis reject points outside the domain. Endpoints and nested restricted functions match manual cases. | Baseline | P |
| G08 · Linear equation templates and vertical-line cases (79-80) | graph.sample / binary64 | M-G08 · Template coefficients including b=0 produce the correct relation. Completely degenerate equations receive an explanation. | Open | P |
| G09 · Enable or disable stored functions without deleting them (81) | UI / document state / — | M-G09 · Disable a curve, retain its expression, perform table/solve/export, then restore without retyping. | Open | P |
| G10 · Independent line style and color (81) | UI / document state / — | M-G10 · Choose settings per function and retain them through export, theme changes and insertion of another curve. | Open | P |
| G11 · Union/intersection inequality regions (80,271) | graph.explore / binary64 | M-G11 · Compare mixed x/y inequalities to pointwise predicates. Narrow feasible regions warn when below the sampling resolution. | Baseline | P |
| G12 · Viewport bounds, grid scales and parameter pitch (82-83) | graph.sample / binary64 | M-G12 · Roundtrip a complete viewport schema. Polar/parametric pitch remains independent of output pixel width. | Open | P |
| G13 · Zoom presets, previous/original view, box and auto windows (83-84) | UI / document state / — | M-G13 · Provide the manual presets and zoom modes with reversible view history. | Open | P |
| G14 · Out-of-range dialog and explicit View Window policy (77,82) | UI / document state / — | M-G14 · An offscreen valid graph explains its state and offers fit or bounds editing instead of an unexplained empty canvas. | Open | P |
| G15 · Trace keyboard movement and curve selection (87) | graph.trace / graph.explore / binary64 | M-G15 · Select every family member and enter a coordinate directly. Distinguish parameter values from Cartesian x. | Baseline | P |
| G16 · Derivative at trace and derivative table column (82,87,271-272) | graph.trace / graph.explore / binary64 | M-G16 · One derivative service handles corners, endpoints and vertical tangents. Distinguish undefined, infinite and unresolved results. | Open | P |
| G17 · Root, extrema, intercept, intersection and xCal/yCal (85-87) | graph.solve / binary64 | M-G17 · Eligible expressions solve consistently. Unsupported types visibly disable actions. Solutions include valid domains. | Baseline | P |
| G18 · Signed integral, absolute area and between-curve bounds (85-86) | graph.solve / binary64 | M-G18 · Expose absolute area. Support manual/root/intersection/mixed bounds. Distinguish signed integral from geometric area. | Open | P · API |
| G19 · Numerical analysis coverage and completeness (85-87) | graph.solve / binary64 | M-G19 · Return quality, domain, tolerance, residuals, search budget and truncation flags. Absence within a search is not proof of nonexistence. | Open | P |
| G20 · Modify coefficients and copy a modified formula (87-88) | graph.explore / binary64 | M-G20 · Modify five coefficients, type values, copy a definition into a slot and evaluate it in Calculate with preserved bindings. | Open | P |
| G21 · Sketch tangent, normal, inverse, shapes and text (88-89) | graph.trace / graph.explore / binary64 | M-G21 · Separate vertical tangents from nonexistent derivatives. Qualify abs(x), cbrt(x) and endpoints. Support the intended Conic/Recursion subsets. | Open | P |
| G22 · Editable arbitrary table rows and list-driven domain (89-91) | graph.table / UI / binary64 | M-G22 · Edit one x, insert/delete rows and choose a shared list as the domain while keeping Graph Link synchronized. | Open | P · API |
| G23 · Store table columns to shared lists (90-91) | graph.table / UI / binary64 | M-G23 · Store a selected column to a list with an overwrite choice and explicit null/domain-error policy. | Open | P |
| G24 · Split table/graph and Graph Link (91) | graph.table / UI / binary64 | M-G24 · Keyboard/pointer selection moves the same marker in LCD and companion. Extend this contract to irregular/list domains. | Baseline | P |
| G25 · Image backgrounds and graph settings (84,269-272) | UI / document state / — | M-G25 · Check basic axes, grid and labels. Background image import is deferred. | Outside core | D |
| G26 · SVG/PNG and table CSV export (Beyond baseline) | graph.table / UI / binary64 | M-G26 · Export curves, domain and axis labels consistently. Provide a sidecar with expressions, units, kernel version and quality. | Baseline | P |

### Dynamic Graph

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| D01 · Shared definitions and one selected dynamic function (92-93) | graph.dynamic.frame / binary64 | M-D01 · Compatibility mode enforces the manual selection rule. A workspace extension may intentionally animate a family. | Baseline | P |
| D02 · Animate a chosen coefficient and retain fixed alpha values (93-94) | graph.dynamic.frame / binary64 | M-D02 · Animate B in A*sin(B*x)+C with A and C fixed. Persist parameter identity and values. | Open | P · API |
| D03 · Cartesian, polar and parametric animation (93) | graph.dynamic.frame / binary64 | M-D03 · Animate a selected coefficient in all three graph types with correct units and domains. | Open | P · API |
| D04 · Start/end/step and bounded frame sweeps (93-94) | graph.dynamic.frame / binary64 | M-D04 · Test endpoint inclusion, descending steps, nondivisible ranges and invalid direction. Show the actual frame count. | Baseline | P |
| D05 · Step, speed, ping-pong and looping controls (94-95,267) | UI / document state / — | M-D05 · Separate mathematical steps from the display clock. Offer once/ping-pong/loop and reachable Stop. Pause inactive surfaces safely. | Open | P |
| D06 · Locus trails and processing-speed policy (95,267) | UI / document state / — | M-D06 · Offer optional trails with visible limits. Clearing a trail preserves the function. Rendering speed must not change the numerical sequence. | Open | P |

### Conic

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| C01 · Cartesian/polar/parametric template catalog (96-97) | graph.conic.analyze / mixed | M-C01 · Translate every manual template into a canonical conic, preserve the original entry form and support polar/parametric views. | Open | P · API |
| C02 · Conic classification and degeneracies (96-99) | graph.conic.analyze / mixed | M-C02 · Test scale/rotation invariance and near-degenerate conditioning. Never fabricate a focus for a degenerate case. | Baseline | P · API |
| C03 · Focus, directrix, vertex, center, eccentricity and asymptotes (98-99) | graph.conic.analyze / mixed | M-C03 · Expose appropriate features for each classification and identify the selected point/line on the graph. | Baseline | P |
| C04 · Symmetry axis and latus rectum (98-99) | graph.conic.analyze / mixed | M-C04 · Expose axes and lengths/segments with consistent units. Manual parabola cases must be reachable by keys and companion UI. | Baseline | P |
| C05 · Radius and x/y intercepts (98-99) | graph.conic.analyze / mixed | M-C05 · Expose circle radius and all finite intercepts, including tangency and no-intercept cases. | Baseline | P · API |
| C06 · Modify, trace, zoom, sketch and pan inside Conic (97-99) | graph.conic.analyze / mixed | M-C06 · Run coefficient Modify, conic trace and permitted sketches without switching applications. | Open | P |

### 3D Graph

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| S01 · Three-object scenes and function/template selection (100-105) | graph3d.scene / binary64 | M-S01 · Toggle visibility while retaining each draft. Mix three objects and preserve slot identity. | Open | P |
| S02 · Line and plane template variants (101-103) | graph3d.scene / binary64 | M-S02 · Every manual entry form maps to a deterministic core object and reopens in its original form. | Open | P · API |
| S03 · Sphere, cylinder and cone templates (101-103) | graph3d.scene / binary64 | M-S03 · Verify positive dimensions, zero-axis rejection, end caps and equivalent expanded sphere coefficients. | Open | P · API |
| S04 · Degenerate geometry errors (103) | graph3d.scene / binary64 | M-S04 · Every manual degenerate case fails clearly before drawing. Tiny valid directions remain distinct from zero. | Baseline | P |
| S05 · Explicit and two-parameter surfaces (103-104) | graph3d.scene / binary64 | M-S05 · Honor the declared angle profile and separate domain topology from finite corner values. | Baseline | P |
| S06 · Solids of revolution about X and Y (103-104) | graph3d.scene / binary64 | M-S06 · Support the reference system convention or explicitly expose both profile conventions. Validate coordinates against the chosen parameterization. | Open | P · API |
| S07 · Independent XYZ view ranges and sampling grids (105-106) | graph3d.scene / binary64 | M-S07 · Separate axis bounds, parameter domains and grid resolutions. Show measured resource presets rather than unexplained limits. | Open | P · API |
| S08 · Numeric camera angles, presets, manual rotation and spin (105-106,109) | UI / document state / — | M-S08 · Numeric viewpoint angles explicitly use degrees. Keyboard rotation, reset and automatic stop leave geometry unchanged. | Open | P |
| S09 · Line/area colors and separate axis labels (104-105,268) | UI / document state / — | M-S09 · Persist object line/fill colors and independent axis/label visibility. Do not rely on color alone. | Open | P |
| S10 · Template cross sections and analytic classification (106-107) | graph3d.slice / mixed | M-S10 · Qualify sphere tangency/empty/circle, plane coincidence and tilted finite cone/cylinder cap behavior. | Baseline | P · API |
| S11 · Cross sections of arbitrary surfaces (Beyond baseline) | graph3d.slice / mixed | M-S11 · A missing sampled contour never proves an empty section. Export extent, resolution and method with the result. | Baseline | P |
| S12 · Line/plane intersections, relationships, angles and distances (107-109) | graph3d.relate / mixed | M-S12 · Label exactness as exact for the parsed binary64 coordinates. Test scaling, translation and operand swapping. | Baseline | P · API |
| S13 · Trace coordinate entry and object navigation (108) | graph3d.trace / binary64 | M-S13 · Keyboard and pointer trace agree with kernel coordinates. Distinguish parameters from Cartesian coordinates. | Baseline | P |
| S14 · Surface topology at discontinuities (Scientific correctness) | graph3d.scene / binary64 | M-S14 · Adaptive edge/cell checks mark discontinuities. No face or wire crosses the pole. Unresolved cells receive diagnostics. | Baseline | P |
| S15 · 3D plot-point and text sketches (109-110) | UI / document state / — | M-S15 · Add world-coordinate points/text with projection, picking, persistence and export. | Open | P |

### Recursion

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| R01 · Three explicit, first-order or second-order formulas (111-113) | calc.recurrence.table / decimal34 | M-R01 · Expose all three rules with clear type/seed controls. Manual u/v/w aliases map to stable internal identifiers. | Open | P |
| R02 · Acyclic mixed-order dependencies (112-113) | calc.recurrence.table / decimal34 | M-R02 · Evaluate current-generation dependencies topologically. Accept legal rules in either declaration order and explain genuine cycles. | Baseline | P |
| R03 · Cumulative sum origin by formula type (114) | calc.recurrence.table / decimal34 | M-R03 · Define the sum origin from the rule-set type and test Start greater than initial index, including AGY stride extensions. | Baseline | P |
| R04 · Angle context and expression function coverage (112,267) | calc.recurrence.table / decimal34 | M-R04 · Use the shared AST/context. Sin(30) in DEG is .5. Catalog availability matches the kernel. | Baseline | P |
| R05 · Table range up to 999 rows and index 1e6 (112) | calc.recurrence.table / decimal34 | M-R05 · Provide direct access for explicit formulas. Support baseline examples and clearly report work budgets for large recursive calculations. | Open | P · API |
| R06 · Sequence graphs, styles, selection and list export (114-118) | UI / document state / — | M-R06 · Graph selected terms or sums as points/lines. Preserve precision in exports and keep graph/table linkage. | Open | P |
| R07 · Phase graphs for selected sequence pairs (115-116) | UI / document state / — | M-R07 · Choose any eligible pair, including cumulative columns, with an actionable error for a missing rule. | Open | P |
| R08 · Step-by-step web graphs and an independent start (116-117) | UI / document state / — | M-R08 · Provide an independent seed, single-step/play controls and a reproducible fixed-point/convergence view. | Open | P |

### Spreadsheet

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| W01 · A1:Z999 addressing and practical capacity (59) | calc.sheet.recalculate / decimal34 | M-W01 · Support at least the documented cross-app export. Publish resource budgets and virtualize larger grids. | Baseline | P |
| W02 · Constants evaluate once. Formulas remain live (60-61) | calc.sheet.recalculate / decimal34 | M-W02 · Commit 10+10 as frozen 20 and =A1*2 as a live formula. Make text entry explicit. | Baseline | P |
| W03 · Text-entry marker and cell value types (60) | calc.sheet.recalculate / decimal34 | M-W03 · Accept the compatibility marker. Additional workspace conventions must roundtrip unambiguously. | Baseline | P |
| W04 · Cell references and relative/absolute Fill (61-64) | calc.sheet.recalculate / decimal34 | M-W04 · Verify $A1, A$1 and $A$1 translation. Localize out-of-range errors and preserve atomic rollback. | Baseline | P |
| W05 · Global alpha/list/matrix/vector bindings (61,68-69) | calc.sheet.recalculate / decimal34 | M-W05 · A assigned in Calculate is usable in Sheet. Recalculation tracks context revisions and transfer policies for text, blanks and errors. | Open | P · API |
| W06 · CellIf/Min/Max/Mean/Median/Sum/Prod catalog (65-66) | calc.sheet.recalculate / decimal34 | M-W06 · Every catalog token executes. Aliases resolve centrally. Median and range-error cases are qualified. | Baseline | P |
| W07 · GRAB reference insertion (64-65) | calc.sheet.recalculate / decimal34 | M-W07 · Insert a reference at the caret. Retain modifiers and keyboard/touch behavior. | Baseline | P |
| W08 · Range/row/column selection and copy/cut/paste (59-64) | UI / document state / — | M-W08 · Provide keyboard/touch ranges, repeated paste with relative-reference changes, and atomic cut/move dependency updates. | Open | P |
| W09 · Sequence-fill dialog (62) | calc.sheet.recalculate / decimal34 | M-W09 · Generate sequences into a selected cell with an overwrite preview and bounded work. | Open | P |
| W10 · Sort, structural edits and clearing policies (66-67) | calc.sheet.recalculate / decimal34 | M-W10 · Structural edits update references with undo. Distinguish contents, format and all-state clearing. | Open | P · API |
| W11 · Named workbook New/Open/Save As/Delete (67) | UI / document state / — | M-W11 · Provide named versioned workbooks, duplication, recovery and safe import/export. | Open | P |
| W12 · Cell colors and formatting (68) | UI / document state / — | M-W12 · Keep formatting separate from values. Preserve it during editing and provide high-contrast alternatives. | Open | P |
| W13 · Manual/automatic recalculation and variable changes (70,266) | calc.sheet.recalculate / decimal34 | M-W13 · Manual mode retains cached values until Recalc. Stale results are visibly identified after a context change. | Open | P |
| W14 · Spreadsheet statistics and regression workflow (70-75) | calc.sheet.recalculate / stats.chart / mixed | M-W14 · Select data/frequency ranges for statistics and regression, inspect residuals and transfer model coefficients/functions. | Open | P |
| W15 · Multiple graph types and frequency policies (72-76) | calc.sheet.recalculate / stats.chart / mixed | M-W15 · Qualify a three-series chart in the sheet in a later milestone. Statistics charts remain a separate route. | Outside core | D |
| W16 · CSV import/export and range charting (Beyond baseline and296-300) | calc.sheet.recalculate / stats.chart / mixed | M-W16 · Import formulas using an explicit context. Support a declared delimiter/decimal policy and distinguish source versus value export. | Open | P |

### Database

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| B01 · 118 elements and scientific reference edition (188-190) | database.lookup / catalog | M-B01 · Validate the archived table with hashes/dates. Explain atomic-weight intervals and bracketed isotope masses. | Baseline | P |
| B02 · Periodic table, grouping and search (189-191) | database.lookup / catalog | M-B02 · Validate navigation and the closest-weight workflow across all 118 elements and localized names. | Baseline | P |
| B03 · Element details, illustrations and descriptions (189-190) | database.lookup / catalog | M-B03 · Add appropriately licensed offline educational content as an optional module, with provenance and text alternatives. | Outside core | D |
| B04 · Weight overrides, bracket status and reset (191-192) | database.lookup / catalog | M-B04 · Keep reference values immutable. Identify overrides and edition. Expose bracket meaning and individual/all reset. | Open | P |
| B05 · Full periodic-table transfer to Spreadsheet (192) | database.lookup / calc.sheet.recalculate / mixed | M-B05 · Transfer all 118 rows and four fields to the chosen sheet in one action and inspect the first and last records. | Open | P |
| B06 · Physical constants, CODATA edition and uncertainty (192-194) | database.lookup / mixed | M-B06 · Carry metadata into calculations rather than discarding it when copying a number. Distinguish an exact quantity from a rounded decimal expansion. | Baseline | P · API, browser |
| B07 · Constant overrides, favorites and variable transfer (193-194) | database.lookup / mixed | M-B07 · Persist preferences safely and identify reference versus user values in every transfer. Define reset behavior for favorites. | Baseline | P · browser |

### Geometry

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| J01 · A dependency-based Geometry document (159-162) | geometry.scene / mixed | M-J01 · Create a versioned construction DAG with stable IDs, dependencies, transactions, undo/redo and its own angle/grid context. | Baseline | P |
| J02 · Points, segments, lines, rays, vectors, circles and arcs (163-164) | geometry.scene / mixed | M-J02 · Create primitives, move parent points and preserve incidence. Distinguish finite segments, rays and infinite lines. | Baseline | P |
| J03 · Polygons, regular polygons and function graphs (163-164) | geometry.scene / mixed | M-J03 · Constraints preserve shape during dragging. Support the manual's 3–12 regular polygons and declared function angle convention. | Baseline | P |
| J04 · Selection, move, hide, color, labels and undo/redo (164-168) | geometry.scene / mixed | M-J04 · Provide keyboard/touch selection, stacking and undo. Compatibility character limits can be separate from a larger workspace mode. | Open | P · browser, Windows |
| J05 · Perpendicular/parallel lines, bisectors, midpoint, intersection and tangent (169-171) | geometry.scene / mixed | M-J05 · Recompute using robust predicates. Report degenerate/ambiguous states without arbitrary branch jumps. | Baseline | P |
| J06 · Reflection, translation, rotation, dilation and point reflection (171-173) | geometry.scene / mixed | M-J06 · Preserve parent links and parameters. Qualify compositions, negative scale and angle units. | Baseline | P |
| J07 · Measurements, equations and locked constraints (174-178) | geometry.scene / mixed | M-J07 · Reproduce the manual's locked 90-degree triangle while dragging. Diagnose under/overconstrained systems. | Baseline | P · browser, Windows |
| J08 · Live measurement expressions and annotations (177-180) | geometry.scene / mixed | M-J08 · Update labels from dependencies, detect cycles and preserve units and source expressions in export. | Baseline | P |
| J09 · Animation, loci, trace and measurement tables (181-187) | geometry.animate / binary64 | M-J09 · Animate a point on a path, inspect steps and export reproducible measurement tables with up to 26 baseline columns. | Baseline | P · browser, Windows |
| J10 · Named construction files and background images (166-168) | UI / document state / — | M-J10 · Save and reopen a named construction, preserving identity, display state and measurements. Background image imports are deferred. | Open | P · browser, Windows |

### Offline laboratory

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| E01 · physical sensor connection, discovery and live acquisition (200-221,237-245) | No v3 route / — | M-E01 · No v3 UI or engine route. Physical acquisition remains outside scope. | Outside core | X |
| E02 · Offline sample tables, trace, interval mean and changes (222-226) | No v3 route / — | M-E02 · Import CSV, trace exact rows and compute interval mean/DeltaX/DeltaY with a declared missing-data policy. | Outside core | D |
| E03 · Smoothed derivatives, signed area and fitting (226-228) | No v3 route / — | M-E03 · Expose smoothing/window choices, uncertainty, resampling and boundary policies. Provide interval fit diagnostics. | Outside core | D |
| E04 · Custom axes, dual y axes, derived channels and transfers (229-233) | No v3 route / — | M-E04 · Preserve samples/units. Export derivative and acceleration channels with transformation provenance. | Outside core | D |
| E05 · Offline calibration records and tare/offset (217-221) | No v3 route / — | M-E05 · Store pairs, coefficients, units, uncertainty, valid range and reference data. Keep raw measurements immutable. | Outside core | D |
| E06 · Ball Bounce derived-physics workflow (234-237) | No v3 route / — | M-E06 · Use recorded and analytic fixtures. Expose mass, gravity and filtering. Create named derived datasets instead of hidden list overwrites. | Outside core | D |

### Optional programming module

| Capability · guide pages | Engine / tier | Route and qualification scenario | Baseline | Gate |
|---|---|---|---|---|
| P01 · Runtime profile and numerical differences (123-124) | No v3 route / — | M-P01 · Declare reference system compatibility separately from a modern runtime. Retain kernel/version/numeric semantics in run artifacts. | Outside core | D |
| P02 · Editor, shell, files, encoding and limits (124-128,141-144) | No v3 route / — | M-P02 · Qualify compatibility imports and state behavior. Larger workspace budgets need not copy every device editing limit. | Outside core | D |
| P03 · Builtins, math and random modules (128-131) | No v3 route / — | M-P03 · Test every supported function and deterministic seeds. Unsupported names and domain failures must be clear. | Outside core | D |
| P04 · The matplotlib.pyplot subset (131-137) | No v3 route / — | M-P04 · Provide a profile adapter backed by a canonical plot document, with fixtures for every supported operation. | Outside core | D |
| P05 · Turtle graphics and pixel drawing (138-141) | No v3 route / — | M-P05 · Provide virtual keys, a canvas adapter, interruption and budgets. Keep vector plots separate from pixel buffers. | Outside core | D |
| P06 · Isolation, offline installation and addon API (Product architecture) | No v3 route / — | M-P06 · Use worker/process isolation, permissions, hard stop, typed exchange, offline bundles and an explicit platform support matrix. | Outside core | D |

## Scientific assurance and reference standards

These are reference and qualification mappings. Gate status concerns PCT evidence. It confers no institutional assessment. A4 numbers refer to the rev02 acceptance scenarios.
| Requirement / reference | Operation / route | Tier | Acceptance or test ID | 14f4fe4 evidence | Gate |
|---|---|---|---|---|---|
| SA3-01 · Freeze qualified scope and method inventory | meta.versions / results inspector | mixed | A4-056 | E-13 scoped tiers | P |
| SA3-02 · Reproduce earlier findings and actual user routes | pcalc-api / user routes above | mixed | A4-057 | E-13 regression subset | P |
| SA3-03 · Predeclare domain/tolerance/algorithm and verify independently | calc.*, graph.*, stats.* / Calculate and Statistics | mixed | A4-058 | Baseline oracle | P · API |
| SA3-04 · NIST StRD statistical tests | calc.stats, stats.regression, stats.inference / Statistics | binary64 | A4-059 · StRD fixtures | StRD gate open | P · API |
| SA3-05 · Units and constants provenance | units.convert, database.lookup / Units and Database | mixed | A4-060 · SA-EX-01…04 | Versioned constants / unit ratios | P · API |
| SA3-06 · Warnings propagate to all outputs | all result consumers / LCD, history, copy, export | mixed | A4-061 | Partial result metadata | P |
| SA3-07 · Fault injection and bounded execution | host storage and worker / import and recovery | — | A4-062 · coordinator | E-13 recovery subset | V · browser, API, static (E-15) · cross-store crash atomicity D · V4-03 |
| SA3-08 · Reproducible validation and independent review | release evidence / independent replay | mixed | A4-063 · coordinator | Local baseline ledger | P |
| STD-01 · IEEE 754-2019 | calc.scientific.eval / Calculate | mixed | A4-056, A4-058 | Scoped tiers | P |
| STD-02 · IEEE 1788-2015 (inactive-reserved) | Future interval methods / no v3 route | — | A4-067 · enclosure distinction | Outside scope | D · v4.x |
| STD-03 · BIPM SI 9th ed v4.01 (2026) | units.convert / Units | mixed | A4-060, A4-072 | Conversion oracles | P · API |
| STD-04 · NIST CODATA 2022 | database.lookup / Database | mixed | SA-EX-04, A4-073 | 2022 catalog | P · API |
| STD-05 · JCGM 100:2008 + Amd.1:2026; GUM-1/6/5 | Future quantity model / uncertainty workspace | — | SA-EX-06…09, A4-068…070 | No propagation workspace | P · uncertainty deferred |
| STD-06 · JCGM 101:2008; 102:2011 | Future propagation / uncertainty workspace | — | A4-071 | No propagation workspace | D · v4.x |
| STD-07 · NIST StRD | calc.stats, stats.regression, stats.inference / Statistics | binary64 | A4-059 · StRD fixtures | Independent baseline oracle | P · API |
| STD-08 · NIST DLMF | calc.stats / Distribution | binary64 | A4-058, SA-EX-12 | Tail and boundary tests | P |
| STD-09 · ISO/IEC 25010:2023 | quality across engine and host / workspaces | mixed | A4-056, A4-063 | Partial E-13 evidence | P |
| STD-10 · ISO/IEC/IEEE 29119-2:2021 | verification records / actual user routes | mixed | A4-057…059, A4-063 | E-13 test records | P |
| STD-11 · ASME VVUQ / V&V 10-2019 (R2025) | intended-use guidance / manual and exports | — | A4-063, A4-074 | No domain qualification | P |
| STD-12 · WCAG 2.2 | UI / reader, calculator, result navigation | — | A4-079…083, A4-095 | Prior browser checks | P · reader |

## Executable cross-reference

These IDs locate the post-merge native/WASM observations in the sprint report. They cover the mathematical or wire-contract part of each group. The M- scenarios above additionally cover UI entry, persistence, and visual behavior where applicable. The case manifest specifies the input, fields, tolerances and negative controls. Self-checking that manifest computes expected values without a candidate engine.

| Related scope | Registered case IDs |
|---|---|
| SA3-03/05 · ROOT-02/04, NUM-04/14, S10, B06 | `SA-EX-01`, `SA-EX-02`, `SA-EX-03`, `SA-EX-04`, `SA-EX-05`, `SA-EX-10`, `SA-EX-11`, `SA-EX-12` |
| SA3-04 · STD-07 · NUM-04/16/18 | `StRD-NumAcc1`, `StRD-NumAcc4`, `StRD-Pontius`, `StRD-SiRstv` |
| NUM-09 · Equation | `v3-solver-trajectory`, `v3-solver-deg`, `v3-solver-rad`, `v3-solver-unbound`, `v3-solver-no-sign` |
| NUM-07/08/28 · Matrix and vectors | `v3-matrix-scale`, `v3-matrix-pow`, `v3-matrix-abs`, `v3-matrix-identity`, `v3-matrix-bank`, `v3-matrix-row-swap`, `v3-matrix-row-scale`, `v3-matrix-row-add`, `v3-matrix-augment`, `v3-matrix-eigen`, `v3-matrix-complex-mul`, `v3-matrix-decimal-rref`, `v3-matrix-scaled-inverse`, `v3-matrix-wide-product`, `v3-vector-wide-dot` |
| NUM-10/23 · Calculate catalog | `v3-catalog-int`, `v3-catalog-intg`, `v3-catalog-frac`, `v3-catalog-round`, `v3-catalog-mod`, `v3-catalog-mod-exp`, `v3-catalog-pol`, `v3-catalog-rec`, `v3-catalog-arg-rad`, `v3-catalog-arg-deg`, `v3-random-ranInt`, `v3-random-ranBin`, `v3-random-ranNorm`, `v3-random-ranList`, `v3-random-stream` |
| MG-15 · W05/W10 | `v3-sheet-bindings`, `v3-sheet-sort` |
| R05 · Explicit recurrence | `v3-recurrence-999` |
| Programmer · UX-14 display | `v3-prog-xnor`, `v3-format-norm1`, `v3-format-norm2` |
| MG-09/12 · G03–06/G18/G22 | `v3-graph-mixed`, `v3-graph-xs`, `v3-graph-suffix`, `v3-graph-inline`, `v3-graph-mismatch`, `v3-graph-bound`, `v3-graph-composite`, `v3-graph-absolute` |
| MG-11 · D02/03 | `v3-dyna-b`, `v3-dyna-polar` |
| C01/02/05 · Conic templates | `v3-conic-parabolaX`, `v3-conic-parabolaY`, `v3-conic-circleCenter`, `v3-conic-ellipse`, `v3-conic-hyperbolaX`, `v3-conic-hyperbolaY`, `v3-conic-polarConic`, `v3-conic-parametricConic`, `v3-conic-general-reject` |
| MG-13 · S02/03/06/07/12 | `v3-3d-grid-2`, `v3-3d-grid-50`, `v3-3d-grid-1`, `v3-3d-z-clip`, `v3-3d-revolve-y`, `v3-3d-line-plane`, `v3-3d-expanded-sphere` |
| NUM-14 · central area and list batch | `v3-dist-center`, `v3-dist-batch-999` |
| NUM-17/18 · regression and inference | `v3-stats-zero-weight`, `v3-stats-high-weight`, `v3-stats-weighted-chart`, `v3-stats-wilson`, `v3-stats-clopperPearson`, `v3-stats-welch` |
| NUM-20 · integration | `v3-calc-endpoint`, `v3-calc-divergent`, `v3-calc-gaussian` |
| NUM-24 · continuation and columns | `v3-sim-continue`, `v3-sim-dice`, `v3-sim-cards`, `v3-sim-coin` |
| MG-14 · J04 | `v3-geometry-style` |
| UX-19 · A4-075/076 platform manifest | `v3-platform-profiles` |

### Pre-merge numerical observations

On the isolated baseline, 96 of 96 case sequences returned byte-identical native and WASM responses. Ten met their registered Wave 1 expectations. These were SA-EX-05, SA-EX-11, SA-EX-12, the four StRD adapters, `v3-matrix-scaled-inverse`, `v3-graph-absolute` and `v3-dist-batch-999`. The other 86 failed on the baseline. For example, the 999-query fixture evaluates every requested CDF. Its baseline pass narrows the outstanding distribution work to the unverified cases and the actual user route.

| StRD adapter | Minimum LRE required | Lowest observed LRE across checked fields |
|---|---:|---|
| NumAcc1 | 13 | Exact match to the pinned mean and sample SD |
| NumAcc4 | 8 | 8.2527 for sample SD |
| Pontius | 9 | 13.1869 across the coefficient vector |
| SiRstv | 10 | 13.0592 for the F statistic |

The reference self-check used Python 3.14.3, mpmath 1.3.0, NumPy 2.5.5 and SciPy 1.18.1. The reference-manifest SHA-256 is `5515dda2d8e85eb1c0f47a39032085e25a8dd4393020cd2d48f3700f764e5c8a`. Native bridge SHA-256 was `153f31a76c8436f5ac1d8ac9904f8e27d90a2d3669bef5d440297bd538e8e3aa`. The baseline WASM matched the E-13 SHA-256, `c5df38efa2e3018951e0cd516cd49c87c26fd746486b19310ba42557355b392a`. The post-merge evidence lookup above gives the integrated artifact identities and local observations.

## Evidence inputs and limits

The revisions below identify the specific UTF-8 CSV inputs used to prepare this register. Acceptance scenarios in those inputs are proposals. The research bundle and third-party guide remain external. The historical manual matrix and rev02 reconciliation preserve older observations. The baseline column applies the December sprint delta to them.

- `AGY_v3_to_v4_Finding_Reconciliation.csv` — SHA-256 `5cef3d5c3ef5916c2f27b76edfb99429fa6dcdbb4cc8294321c2b891c046ef72`.
- `AGY_v3_0_Manual_Capability_Matrix.csv` — SHA-256 `efadb49e7cc86256a8ffdab72626aba761ac76cee05e60cf9198a7ace97a107a`.
- `Scientific_Assurance_Traceability.csv` — SHA-256 `22890c40068a7b08a3f1da73d15e251903555c23edd56d4c1f9c538e210bf247`.
- `v4_acceptance_tests_rev02.csv` — SHA-256 `97d8229d6a7f077df3584f2dbf7eee0ce69ad9bdf7b516dcca1c68afef77463e`.

The web/phone platform profile covers the normal calculator workspace. Independent Mini windows belong to native desktop. The OS calculator-key binding uses Windows AppKey 18. The mobile reader gates are A4-079 through A4-081. The E-14 Windows checks cover the named native workflows. Other native hosts, assistive-technology user trials, physical mobile devices, D4 visual acceptance and a public reproducibility bundle retain separate evidence requirements. The Android package, optional programming runtime, offline lab, hardware acquisition and exam mode carry no Wave 1 release claim.

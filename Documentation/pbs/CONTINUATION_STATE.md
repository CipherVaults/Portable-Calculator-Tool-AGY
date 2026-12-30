# Continuation State — Portable Calculator Tool (Antigravity Edition)

**Last updated:** 2026-12-30

## Working queue · 30 December 2026

Start with the live public `dev` revision and compare it with the intended checkout. Check both jobs for each [Actions run](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/actions) before reporting hosted results. See [E-166](EXECUTION_AND_CODING_LEDGER.md#e-166--check-keypad-routing-rounding-and-calendar-recovery) for the first integrated work on 30 December.

- [E-167](EXECUTION_AND_CODING_LEDGER.md#e-167--verify-recall-recalculation-and-offline-updates) records the Matrix, Date, History and Spreadsheet changes, the Equation drawer regression and the isolated offline upgrade check. Follow the hosted jobs and repeat the user paths after bringing the numerical and storage changes together.
- [E-168](EXECUTION_AND_CODING_LEDGER.md#e-168--preserve-weighted-statistics-clipboard-values-and-large-restores) records clipboard, Statistics and [recovery checks](RECOVERY_REVIEW_2026_12_30.md). The delayed 1,999-row import now passed in WebKit on web and single HTML. Repeat on a physical device. Pre-existing notes over the import limit need a distinct recovery warning.
- Compare weighted spread, signed covariance, distribution steps, solver limits, decimal bins and angle changes with independent answers. Keep unrepresentable results explicit.
- After integration, repeat worksheet navigation and keypad scenarios, multilingual guide checks and package upgrades on the same revision. Record limitations and real device evidence before release review.

## Development checkpoint · 28 December 2026

Resume from the verified GitHub dev tip. Check [GitHub recovery and Actions](GITHUB_CHECKPOINT_2026_12_28.md) for the original and checked revision of each review branch. Compare [the keypad review](KEYPAD_REVIEW_2026_12_27.md) with the current build before reusing any earlier test totals. Compare each work-in-progress branch to its own starting revision. Review the changes individually before integration. Keep the production tag and main branch separate.

- Check Database actions with the keypad, including shifted keys when another workspace has pending input. Review unfinished matrix edits at capacity, reload and explicit discard.
- Recheck advanced Calculate commands together. Verify solver bounds and refusals, Rnd precision, exact distribution steps, complex angles, decimal histogram edges and angle changes in inactive panels.
- Repeat the large workerless WebKit import case with its original 60-second limit. The earlier run with a deliberately injected 28-second delay took just over 63 seconds. Compare the stored data separately from response time.
- Recheck the guide in each language, current screen readers, installed mobile behavior and independent desktop packaging on the same commit. Keep accuracy claims scoped to the documented tests.

## 3.0 Beta 1 and subsequent fixes · 17 December 2026

Treat the [Beta 1 release](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/tag/v3.0.0-beta.1) as the update baseline. Verify the annotated tag against the reviewed source, compare all seven files with the release checksum list and confirm the live app, guide and showcase on the deployed origin. Check each update against saved work in disposable profiles. Keep the installed identity, working presets and existing backups intact.

Carry forward the two strict probability comparisons, eleven rounded-input cases, physical phone and assistive technology checks, Windows shutdown under load, independent Linux import recovery review and owner acceptance. New fixes belong on `dev` with their own evidence and change notes. Keep the Beta 1 tag, downloads and original screenshot record unchanged.

## Active v3.0.0 work · 17 December 2026

The [graph notation checks](../../scripts/graph-notation.test.mjs) cover distinct exponents and the [area checks](../../crates/pcalc-api/tests/integration_accuracy.rs) cover both integration methods. For the archived square-root integral, retain the ordinary endpoint refusal. Reproduce the separate value of 2 through **Open Improper integral** and **EXE**. Check reversed limits, History and the divergent counterexample in the manual.

Verify complex real parts through the complex evaluator and lists of angles in **Calculate** through [the worksheet API](../SCIENTIFIC_METHODS_AND_LIMITS.md#real-lists-in-calculate). Keep the archived scalar-only requests unchanged. The [worksheet checks](../../scripts/worksheet-view-qa.mjs) include 999-entry recall, corrected assignments and a real recovery click after the autosave limit is reached.

Use the [percentage change boundary tests](../../crates/pcalc-api/tests/percentage_change.rs) with the [recorded input rules](../SCIENTIFIC_METHODS_AND_LIMITS.md#percentage-change-and-the-original-digits). Preserve the archived request body exactly. A browser can round it before a calculator sees the second value.

For Statistics, repeat the [decimal inference comparison](STATISTICAL_REFERENCE_CHECKS.md#decimal-mean-tests-and-confidence-intervals), the [browser scenarios](../../scripts/decimal-statistics-qa.mjs) with and without `--single`, and Restore versus Recalculate after editing the selected list. A stored summary uses its original fields.

Repeat the [group and count checks](STATISTICAL_REFERENCE_CHECKS.md#decimal-group-labels-and-whole-counts) using both the small and long codes. Changing an identifier must preserve group membership when the assignment is one-to-one. Check that both views clear old errors during correction.

For a saved worksheet with a mean-first draw, verify the `NormAvg#` label, the saved value and the next draw after editing an earlier row. Include the Statistics list editor. Use a fresh profile for new `RanNorm#` examples. The [reviewer guide](../REVIEWER_GUIDE.md) gives both spellings.

Compare numbered draws with the [device catalog](https://support.casio.com/global/en/calc/manual/fx-CG100_1AUGRAPHv220_en/BONDSYppplcdpd.html) for how to select, change and reset the sequence. Use the PCT values in the [reviewer guide](../REVIEWER_GUIDE.md) for arithmetic. Include copy, reload, correction, two different History actions and the independent Statistics fill.

Use the [probability comparisons](../REVIEWER_GUIDE.md) to check a decimal offset, a normal density, a cumulative probability and a binomial mass. Keep the two raw comparisons at 38σ and eleven differences in rounded inputs visible. Test launcher identity and updates from Beta 1, then verify the published packages against the selected tree. Review the complete changes from 2.3.0 and use the actual release build for the gallery.

Keep the two strict tail discrepancies and eleven legacy precision cases visible. The remaining work includes installer and Linux testing, physical device and accessibility review, independent import recovery verification and owner acceptance. Keep release decisions separate.

## Earlier v3.0.0 work · 16 December 2026

Start from [E-145](EXECUTION_AND_CODING_LEDGER.md#e-145--uncover-the-result-after-restoring-history). Review the 15-second limit while starting a fresh test browser. Distinguish a slow launch from a missing executable, an early browser exit and a fault in the calculator. Keep test setup timing separate from measurements of the first usable app frame.

Recheck the [graph draft repair](EXECUTION_AND_CODING_LEDGER.md#e-142--preserve-unsubmitted-graph-edits) in both directions. Change the same row, reload, choose between versions, verify the domain and play one selected curve. Save mid-sweep, change the coefficient and restore the original. A narrow overlay must close after a successful restore. A wide side panel should remain usable. Include the native Minis and continued keyboard entry.

Compare the time to a usable first frame against the earlier [startup observations](EXECUTION_AND_CODING_LEDGER.md#e-132--cover-the-transition-between-opening-screens). Check slow, offline and interrupted starts with a returning profile. Include older History records, a large saved workspace, an early manual request and a stalled first script. Separate a new web visit, an offline reload, standalone HTML, native launch and standby promotion. Verify the first key and the presence of the progress bar on screen.

Recheck alternate input and display modes, saved graph calls and [answer memories](EXECUTION_AND_CODING_LEDGER.md#e-117--share-compatible-matrix-and-vector-answers) on hardware. Keep both web outputs, Windows portable and installer builds and Linux in scope. Do not run a publishing workflow to perform a test.

### Accuracy and reference review

1. Compare the instrument against the fx-CG100 software guide at the operation and workflow level, including menus, input limits, corrections, output formats, saved state and exceptions. Track all 17 apps plus the Settings tile. Keep coefficient editing, cancellation, table values, named memory and numerical warnings in the comparison.
2. Use the [review index](V3_REVIEW_INDEX.md#reproduce-the-named-observations) and [reviewer guide](../REVIEWER_GUIDE.md) with fresh reports. Preserve the [historical register](V3_CONFORMANCE_MATRIX.md). The 52 rows without named math examples need direct workflow checks or other evidence. Review the 117 archived inputs without individual field judgments. Check root and intersection residuals, discontinuities, graph settings and linked spreadsheets. Keep observed interface behavior separate from mathematical accuracy and standards claims.
3. Reproduce the [statistical reference checks](STATISTICAL_REFERENCE_CHECKS.md) on both input paths. Use independent answers and tolerances selected before comparison. Include civil engineering, economics, mathematics, laboratory science and university teaching workflows. Test plausible wrong inputs, ill-conditioned cases, recovery and repeat use. Report native and WASM agreement separately from numerical and display accuracy.
4. Recheck the Windows multi-file interruption case, independent Ubuntu import and recovery work, and shutdown under load. Keep the prior findings visible until independently reviewed. Check [diagnostics](../DIAGNOSTICS.md) on the actual package using invented data and verify that opting out is respected.

Before closing v3, review entire tasks on the same build. Start with both a fresh and a returning profile. Use each daily workspace, each Scientific application, linked and independent panels, Settings, search, the reader, History and the Minis. Include rapid input and interrupted saves. Record focus and scroll return, clipping, state changes, error recovery, motion, contrast, launch time, offline startup and update behavior. Recheck all languages, all three finishes, keyboard and touch. Keep actual hardware observations separate from simulated viewports. Repeat native and WASM parity, package verification and independent checks before seeking acceptance.

### Regression scope

The [fidelity audit](EXECUTION_AND_CODING_LEDGER.md#e-16--scientific-fidelity-baseline) reopens engineering before acceptance. Review the new key profile, FORMAT lettering, ALPHA spacing and OFF alignment at actual size. Test focus, holding, pointer cancellation and reduced motion with physical devices. Keep the page rocker distinct. Keep independent storage review separate from hosted browser checks.

Keep the [worksheet recall regression](EXECUTION_AND_CODING_LEDGER.md#e-18--scientific-worksheet-recall) and [Scientific continuation checks](EXECUTION_AND_CODING_LEDGER.md#e-19--scientific-entry-and-correction) passing. The default starts from the last answer. Settings also offers formula editing. Retain the [phone navigation and Percentage Change cases](EXECUTION_AND_CODING_LEDGER.md#e-20--phone-navigation-and-percentage-change). Retain the [Units category and locale checks](EXECUTION_AND_CODING_LEDGER.md#e-30--units-on-phones-and-across-languages). Check very long values, native selection menus and virtual keyboard insets across the remaining workspaces. Retest [text selection](EXECUTION_AND_CODING_LEDGER.md#e-21--scientific-text-selection), precision, older saved work, physical keyboards, assistive technology and touch. Keep the [assignment, replay and legacy worksheet tests](EXECUTION_AND_CODING_LEDGER.md#e-23--scientific-assignment-and-replay) passing. Include the new optional session fields in compatibility review. Verify [Trace and Root](EXECUTION_AND_CODING_LEDGER.md#e-24--trace-root-and-table-coordinates) on hardware. Check signed integrals at singular endpoints independently. Retain the variable key, numerical simulation and [worksheet navigation](EXECUTION_AND_CODING_LEDGER.md#e-27--worksheet-navigation) cases. Retain the [startup and redraw checks](EXECUTION_AND_CODING_LEDGER.md#e-28--scientific-startup). Check [angle input and Arabic reading order](EXECUTION_AND_CODING_LEDGER.md#e-29--angles-and-arabic-expression-order) using a physical keyboard, touch and assistive technology. Review the manual examples in all 12 languages. Test older drafts in both the main window and Mini. Recheck Windows shutdown under load. Requalify the actual desktop build and installable web app before requesting acceptance. Keep v4 separate. No promotion or release is approved.

### Current regression checks

Preserve the [Mini launch sequence](EXECUTION_AND_CODING_LEDGER.md#e-31--queued-mini-launches) and the [overlapping close case](EXECUTION_AND_CODING_LEDGER.md#e-41--one-close-question-at-a-time). On Windows run `node scripts/desktop-tray-qa.mjs <out>` and `node scripts/desktop-workflows-qa.mjs <out> --stress` with separate empty output folders. Use isolated profiles. Retest tray restore, full exit and interrupted shutdown in the packaged builds. Record first content, first accepted key and settled pixels separately. Repeated starts in an already running app and first run on a fresh profile have different costs.

Keep `node scripts/settings-qa.mjs`, `node scripts/date-results-qa.mjs`, `node scripts/units-locale-qa.mjs` and `node scripts/browser-boot.mjs` passing. Retain the [Settings scrolling checks](EXECUTION_AND_CODING_LEDGER.md#e-43--settings-viewport). Check text scaling, native input methods and mobile keyboards in all workspaces. Include Japanese, Simplified Chinese, Korean and both Arabic digit settings alongside long Latin and Cyrillic labels. A translated label fitting on screen does not establish language quality or correct speech. Hosted success on later revisions leaves the independent storage review and the earlier Windows shutdown observation open.

## Historical v3.0.0 finish line · 12 December 2026

The candidate on `origin/dev` (tested code `f936738` plus the records commit that follows it) has passed the local matrix and hosted CI ([E-15](EXECUTION_AND_CODING_LEDGER.md#e-15--v300-release-candidate-closure)). The only remaining gate is the owner's: Ahmed Emara's hands-on acceptance of `target\release\portable-calculator-tool.exe` and the phone web app, then the owner's explicit approval to merge `dev` into `main` and create the `v3.0.0` tag. Do not start `v4.0` work on `dev` before that decision.

**Accepted into 3.0.0.** Geometry, the general solver, Wave 1 scientific and UX work, platform-specific layouts, the mobile-first manual, PR #8 (34-digit `e^x`, Student *t*/*F* at large df), the `SA3-07` suite and its four fixes, Apache-2.0 with `NOTICE`/`SECURITY.md`/`CONTRIBUTING.md`, sole-owner manifests, AI development credits, the Mini opening fix with the standby window, and the HOME layout fix.

**Deferred.**
- `pcalc-store` parent-directory sync and Windows write-through → `V4-03` (`duet/v4-storage-jobs`).
- Browser cross-store crash atomicity → `V4-03`/`V4-04`.
- Agent control, MCP/CLI adapters and file grants → `V4-05`..`V4-08`.
- Android packaging, a programming runtime, hardware connections and exam mode → out of scope.
- Enabling GitHub private vulnerability reporting → owner setting.
- HOME scrolling in languages with two-line app names (German, Spanish, French, Italian, Portuguese, Russian, Japanese) → accepted as designed; a denser HOME layout can follow later.
- Physical-device, assistive-technology and Linux desktop checks, and a live Computer Use walkthrough → the owner's acceptance pass (Computer Use was not available to this session).

**Open pull requests at closure:** only PR #8 (`duet/fix-v3-math-precision`). It is merged into this candidate as `0327836`, so GitHub marks it merged when `dev` is pushed. No other pull request is open.

**Reproduce.** From PowerShell, run the commands in [AGENTS.md §4](../../AGENTS.md) and [CONTRIBUTING.md](../../CONTRIBUTING.md). Set `PYTHONPATH` to an environment with `mpmath`, `numpy` and `scipy`, and `PCT_MATH_QA_DIR` to the report folder, before `node scripts/math-stress-qa.mjs --v3-sprint`. Run the native desktop suites one at a time.

## Wave 1 integration handoff · 10 December 2026

Antigravity’s next action is independent Security/D4 and governance review of the local `dev` candidate based on `ec871cf7a37bde81745b691904a2eadbd65fd80d`. Use the executable and engine digests in [ledger E-14](EXECUTION_AND_CODING_LEDGER.md#e-14--wave-1-integration-and-local-qualification) to match the candidate to its evidence. Publication to `origin/dev`, Wave 2 authorization, owner acceptance and release promotion remain separate decisions.

The local evidence directory is `qa_v3_rev02_wave1`. Start with `verified-artifacts.json`, then `math-stress/V3_SPRINT_ORACLES.json` and `math-stress/MATH_ACCURACY_REPORT.md`. Gate commands and exit statuses are in `logs/`. The standard (15), Geometry (5) and workflow (20) capture directories contain the desktop evidence. See the [conformance matrix](V3_CONFORMANCE_MATRIX.md) for the scope of the reference cases and outstanding review routes.

To reproduce, use PowerShell, the locked Rust and JavaScript dependencies, local Chromium/WebView2, and the Python reference library versions recorded in the sprint report. Build the manual, deterministic WASM and web assets before packaging. Set `PCT_MATH_QA_DIR` to the intended report directory and run `node scripts/math-stress-qa.mjs --v3-sprint` for both math suites. Run the standard, Geometry and workflow desktop gates sequentially with separate output directories.

## v3.0.0 Geometry + GPT-6 Pro Audit P1/P2 + AGY-100 PRO QoL handoff · 10 December 2026

Verified product tip on `dev`: `c5953b3ab7f022dffc743b03a9f4046530478a71` (commits `4a83282`, `a298587`, `2acf488`, `c5953b3` on top of Geometry baseline `fd65ff7`), plus cherry-picked `origin/main` visual `README.md` + 17 `docs/screenshots/*.png` (`30b9457`) and AI PBS v1.1 records. See [E-13](EXECUTION_AND_CODING_LEDGER.md#e-13--v300-geometry-gpt-6-pro-audit-p1p2-hardening--agy-100-pro-qol) for the full verification matrix, artifact hashes, and fixed finding IDs.

- **Local QA evidence:** Preserved outside the repo under `F:\AGY Working Scratch\qa_v3_phase3\` (`math-stress-final/MATH_ACCURACY_REPORT.{md,json}`, `desktop-standard/` 15 PNGs, `desktop-geometry/` 5 PNGs + `geometry-native.json`, `desktop-workflows/` 20 PNGs).
- **Reproducing the full suite on Windows:**
  1. `npm ci --ignore-scripts --prefix scripts`
  2. `node scripts/build-wasm.mjs --check-twice`, `node scripts/build-manual.mjs --check`, `node scripts/build-web.mjs`
  3. Static & hygiene: `check-web.mjs`, `check-i18n.mjs`, `check-unicode.mjs`, `check-unsafe.mjs`, `check-versions.mjs`
  4. Rust & parity: `cargo fmt --all -- --check`, native + `wasm32-unknown-unknown` `cargo clippy --locked -- -D warnings`, `cargo test --workspace --locked`, `cargo run --release -p date-core --example gen_golden --locked -- --check`, `node scripts/check-wasm.mjs`
  5. Oracles & safety: `python scripts/check-calc-oracle.py`, `node scripts/check-prog-units-oracle.mjs`, `node scripts/check-graph-oracle.mjs`, `node scripts/check-scientific-oracle.mjs`, `node scripts/safety-eval.mjs --ci`
  6. Browser & math stress (with `PYTHONPATH` containing `mpmath 1.3.0`, `numpy`, `scipy`): `browser-boot.mjs`, `settings-qa.mjs`, `date-results-qa.mjs`, `units-locale-qa.mjs`, `manual-qa.mjs`, `node scripts/math-stress-qa.mjs`
  7. Native Windows release `.exe`: `cargo build --release --locked -p portable-calculator-tool`, then sequential `scripts/desktop-visual-qa.ps1 -SkipBuild`, `scripts/desktop-visual-qa.ps1 -SkipBuild -Geometry`, and `node scripts/desktop-workflows-qa.mjs` into separate output folders.
- **Remaining WP4–WP11 backlog & next steps:**
  - **Notion Hub sync:** Coordinator to sync this verified `dev` state and CI receipt to Ahmed's Notion Hub.
  - **WP4–WP9:** Remaining non-P1/P2 extended numerical diagnostics (WP4), extra catalog/CAS commands (WP5), Dyna/conic edge workflows (WP6), cross-app data/simulation columns (WP7), post-v3.0.0 Geometry polish (WP8), and nonvisual graph narration / unified command layer (WP9).
  - **WP10–WP11:** Android host packaging & real-device qualification (WP10), `v3.0.0` README screenshot refresh, manual closure, owner visual review, and explicit owner authorization before promoting `dev` → `main` or cutting a `v3.0.0` release tag (WP11).

## v2.3.0 Statistics and Data Lab handoff · 3 December 2026

The [execution ledger](EXECUTION_AND_CODING_LEDGER.md#e-12--v230-statistics-and-data-lab) identifies the tested product revision and binary. Open `qa_v2_3/INDEX.md` in project scratch for the preserved Windows executable, native screenshots and oracle reports. Open `design_v2_3/Statistics and Data Lab.figcraft` for the 13 editable design frames. In the application use **Scientific Pro → HOME → Statistics**. Select a file, enter paired lists, fit a model and use Save Function or Save Residuals to review the round trip. For a visual exercise, use the two-way ANOVA example in the offline manual and compare the table and interaction plot on both displays.

For a clean rebuild, install the locked script dependencies and run the deterministic WASM build, manual source check and web build before compiling the Windows app from PowerShell. The independent math suite requires Python with SciPy, NumPy and mpmath. Run `node scripts/math-stress-qa.mjs` after building the release API bridge. Run the native visual script with `-SkipBuild`, then `-SkipBuild -Statistics`, then `-SkipBuild -Graph3D`, each with a separate output directory. Run the desktop workflow check separately. Owner review of the development build is the next acceptance step.

## v2.2.0 3D Graph handoff · 3 December 2026

Use product revision `6ecb116ff0aeb634536e836fe6bef1696a40e49f` on `dev`. Start with [ledger E-11](EXECUTION_AND_CODING_LEDGER.md#e-11--v220-3d-graph). The project scratch indexes are `design_v2_2/DESIGN_HANDOFF.md` for the editable FigCraft and six design frames, and `qa_v2_2/INDEX.md` for the Windows binary, five 3D screenshots, standard capture suite, hashes and math report.

To reproduce, install the locked tools with `npm ci --ignore-scripts --prefix scripts`, then run `node scripts/build-wasm.mjs --check-twice`, `node scripts/build-manual.mjs --check`, and `node scripts/build-web.mjs`. Build the release API bridge before the native/WASM parity and math suites. The independent stress suite requires Python with mpmath 1.3.0. Build the Windows executable from PowerShell with `cargo build --release -p portable-calculator-tool --locked`. Run `scripts/desktop-visual-qa.ps1 -SkipBuild -OutputDirectory <standard-dir>` for the 15 standard scenes. Add `-Graph3D` and choose a second directory for the five 3D scenes. Run these suites sequentially so each completes its window and process cleanup.

For visual review, open Scientific Pro → HOME → G. Compare the Cross Z sphere example (radius 5, Z = 3) against the circle of radius 4 in each display. The line–plane example returns (3, 2, 2), 45° and zero distance. Owner review and promotion from `dev` remain separate decisions.

## v2.1.0 Everyday Power handoff · 3 December 2026

Use product revision `77ac5560ffa757f21e99fc029e460e8f623ac6dc` on `dev` and [ledger E-10](EXECUTION_AND_CODING_LEDGER.md#e-10--v210-everyday-power) to reproduce this candidate. The project scratch folders are `design_v2_1` and `qa_v2_1`. Open the design handoff for the editable FigCraft and VectorCraft files. Open the `feature-proof` directory for the Windows captures and `candidate-final/MATH_ACCURACY_REPORT.md` for the result of every independent oracle and UI observation.

Install the locked JavaScript tools with `npm ci --ignore-scripts --prefix scripts`. Build the deterministic WASM, manual and web assets before the Windows release executable. On Windows, finish building the release API bridge before running checks that launch it. Run the CPU-throttled History measurement after the builds finish. The owner can review the local executable against the reference material before deciding on any promotion from `dev`.

## Stage D handoff · 3 December 2026

**Ready for Gate D.** Reproduce the tested product from `079fe953653a45d1ff083693370f3ba3eaddd416` on `dev`. The verification record for that product revision is [E-09](EXECUTION_AND_CODING_LEDGER.md#e-09--v20-stage-d-release-candidate). Use the Stage D ArtCraft and QA folders supplied in the project handoff.

1. Open the two editable FigCraft files in `design_v2_stage_d`. The hardware presenter links Graph, Tools and HOME. The workspace presenter links Length and Speed using the narrow category controls.
2. Compare the official front photograph and the Windows release in `qa_v2_stage_d/hardware/smart-card-vs-live-mini.png`. Review the six workspaces, both Minis, themes, Arabic layout and multilingual manual in `qa_v2_stage_d/proof`. Reference-specific observations and unsupported firmware apps are listed in `design_v2_stage_d/hardware/REFERENCE_COVERAGE.md`.
3. Rebuild WASM, the manual, and web before a native release build. Run the ledger's gates against those assets. Put native QA in distinct output folders. Gate D visual sign-off belongs to the coordinator and owner. Promotion, version tags and distribution require a separate decision.
4. After that decision, select the next milestone from the [versioned roadmap](../3-%20ROADMAP.md#after-the-v20-release-candidate).

**Stage C handoff.** The development branch contains the PCT rebrand, the six-section Settings dialog, the twelve-language offline manual and the mathematical accuracy suite. For reproduction use `scripts/settings-qa.mjs`, `scripts/manual-qa.mjs`, `scripts/math-stress-qa.mjs` and the release desktop visual gate. The next product decision is owner review of the captured Windows and manual screens. Promotion and release require separate owner authorization.

### Historical Stage 1 handoff

**Active handoff** · Stage 1 (Milestones M1–M7), the **ArtCraft v2.0 10/10 Visual Fidelity Elevation** (`8d5ce72`), and the **v2.0.0 Owner Feedback Fixes & Hardware Polish Pass** are complete and independently verified across all 10 automated gates + WASM parity + 15/15 native Windows `.exe` scenes + 10/10 targeted owner-feedback visual/behavioral checks (pending final `dev` commit & push). Ready for final commit/push on `dev`, owner review, and PR promotion `dev` → `main` + `v2.0.0` release tag when approved.

1. **Done (M1–M6):**
   - Preserved M8 (`v2.0.0`) accessibility baseline (`Ctrl+K`, 100–150% text scale, 7:1 AAA high contrast) as commit `7325b45`.
   - Built custom frameless window chrome (`decorations: false`, top-right `— □ ✕`, thin Rust `window_*` commands preserving `permissions: []`), 3 theme-adaptive SVG App Icons, Classic Win95/98 Retro stylesheet (`retro-win95.css`), Focus Profiles (`All-in-One`, `Casual`, `Student Focus`, `Engineer`, `Custom`), and permanently eliminated bare `1`–`6` tab shortcuts (`Alt+1`–`Alt+6` & `Ctrl+K` only) (`ed60f08`).
   - Built dynamic Right History & Memory Dock (`history-dock.js`, `Ctrl+H` drawer, discrete width steps without `.style` writes), removed `LIVE FORMULA` from Standard with tactile 3D 2px keycap depression, and wired Dual Dynamic Minis (`360×560` Basic ↔ `590×560` Basic + History, `424×756` Scientific Pro) (`5572b99`).
   - Built flagship `AGY-100 PRO` 3D sculpted Scientific Pro chassis with glossy LCD bezel, in-LCD `HOME` 8-app launcher grid, enlarged finger-friendly cross D-pad, direct physical keyboard typing with keycap depression, and scoped Obsidian/Daylight Retro hardware finish exemption (`cc95bc8`).
   - Eliminated all remaining `LIVE FORMULA` panels across Programmer, Units, Date/DCT, and Percentage/PCT (zero left app-wide); built single-active-mode zero-scroll pill strips for PCT (`8 modes` + Visual Ratio Bar + Quick `%` Chips) and DCT (`6 modes` + finger-friendly calendar), promoted All-Units Matrix & 64-Bit Toggle Matrix (`5d855a1`).
   - Built bilingual offline interactive HTML User Manual (`web/manual/index.html`, theme-synced + EN LTR / AR RTL, wired to `?`/`F1`, `Ctrl+K`, and Tauri `open_manual_window`) and generated deterministic printable PDF manual (`docs/Portable_Calculator_Tool_User_Manual.pdf`, 201 KB) (`1a357b6`).
2. **Done (M7):**
   - Verified ALL gates (`cargo test --workspace`, `build-web.mjs`, `check-web.mjs` 35 JS + 9 CSS clean, `check-i18n.mjs` 12 locales / 612 shared keys, `check-unsafe.mjs`, `check-unicode.mjs`, `check-versions.mjs`, `browser-boot.mjs`) (`2484ce3`).
   - Built real Windows release `.exe` (`target\release\portable-calculator-tool.exe`) and passed all 15 native Windows `.exe` Visual QA scenes (`desktop-visual-qa.ps1` + `SMOKE_TEST_OK`) plus 14 CDP multi-theme/multi-locale QA captures in `F:\AGY Working Scratch\qa_v2\`; visually inspected renders and fixed SVG icon token styling, Retro Scientific Pro hardware scope, `--view=graphing` Focus Profile handling, and single-row frameless titlebar wrapping.
   - Completed targeted Claude CLI read-only Security & Hygiene Audit (`F:\AGY Working Scratch\qa_v2\claude_security_audit.txt`): **5/5 PASS, zero blockers** (2 low-severity hardening notes recorded for future follow-up).
3. **Done (ArtCraft v2.0 10/10 Visual Fidelity Elevation):**
   - Elevated frameless desktop chrome & containment: seamless borderless Windows 11-style `— □ ✕` captions (physically top-right in both LTR and Arabic RTL), airy uncrowded titlebar, zero outer desktop vertical scrollbar (`100dvh` containment at `>= 1024px` preserving `130%`/`150%` AAA scale and `< 1024px` scroll), and vertical 3-dot splitter.
   - Made Dual Dynamic Minis unpinned by default (`always_on_top: false`), added seamless `— □ ✕` controls, and sized Basic Mini (`380×590 ↔ 610×590`) and Scientific Pro Mini (`436×790`) so 100% of every row and control fits cleanly with zero clipping.
   - Rebuilt flagship `AGY-100 PRO` physical handheld (ArtCraft 02A/02B/04B/07B) with plump convex 3D satin-silver capsule keycaps, teal/amber printed dual legends above every keycap, dark graphite 3-zone control deck + circular matte-black D-pad (`OK` dark pill) + vertical `« / »` rocker, pure archival white LCD (`NATURAL DISPLAY · 34-DIGIT RUST CORE`), colorful 3×4 12-app in-LCD `HOME` grid, and Retro `.sci-hw-scope` LCD transparency fix.
   - Elevated Archival White high-DPI Graph Workbench (`G-Solv ▾`, `Trace`, `View Window ▾`, floating glass legend, floating dark `G-SOLV` pill, translucent shaded integral, side-by-side `FUNCTIONS` + scrollbar-free `VALUE TABLE`) and all workspace instruments: ArtCraft 03A Standard (crisp white glyphs, full height fill, ghost memory bar), 05A PCT, 05B DCT, 06A Units, 06B 64-Bit Programmer, sleek 02B/03A/04B Right History Dock cards, and 04A Settings modal (4 tall Focus Profile cards, 2×3 emerald pill toggle switches, zero vertical scroll at `1280×800`).
   - Verified all 11 automated gates (`build-web.mjs`, `check-web.mjs` 35 JS + 9 CSS / 291 AA + 306 AAA, `check-i18n.mjs`, `check-unicode.mjs`, `check-unsafe.mjs`, `check-versions.mjs`, `cargo test --workspace`, `browser-boot.mjs`, `scientific-ui-qa.mjs`, `cargo build --release --locked`, `desktop-visual-qa.ps1` 15/15 `.exe` scenes + `SMOKE_TEST_OK`, `ORPHAN_PROCESS_COUNT=0`) + 5/5 extra visual QA scenes in `F:\AGY Working Scratch\qa_v2\` (`8d5ce72`).
4. **Done (v2.0.0 Owner Feedback Fixes & Hardware Polish Pass — verified on `dev`, pending final commit & push):**
   - **#1 Credits & Publisher (`CipherVaults`):** Removed `Mohamed Sayed` across `#appFooter`, `#aboutModal` (`Ahmed Emara` & `CipherVaults`), all 12 locale catalogs (`web/i18n/*.json`), and `web/manual/index.html`; updated publisher to `CipherVaults`.
   - **#2 Countdown Custom Start + Protected Saved Countdowns + Confirmation Modal:** Added `Now (live)` / `Custom start` date+time span mode (`CountdownItem.startDate`/`startTime` persisted & validated in `store.rs` + WASM), protected saved named/noted countdowns with theme-matched `#confirmCountdownModal` (`Update saved` / `Start new countdown` / `Cancel` + `Don't show this again`), and wired `#settingsConfirmCdCheckbox` (`SettingsDoc.confirmCountdownEdit`, default `true`).
   - **#3 Retro Scientific Pro D-Pad & Graph Curves:** Eliminated Win95 bevel light-leak around the circular D-pad in Retro mode and boosted Retro multi-curve contrast (`y₁` royal blue, `y₂` vivid crimson, `y₃` forest green, passing AA & AAA).
   - **#4 All 5 Other DCT Modes Polished:** Upgraded `Date Difference`, `Add / Subtract`, `Business Days`, `Age`, and `Date Info` to cohesive ArtCraft `05B` Hero Wells, balanced stages, rounded calendars, and dynamic `#dctHeaderTitle`/`#dctHeaderSub`.
   - **#5 Right Dock Auto-Switch & History Anti-Spam:** Auto-switches Right Dock between `Countdowns` (`countdown`) and `History` (the other 5 DCT modes), and eliminated tick/boot/restore/partial-date-typing history spam permanently (`allowAutoSave` only on complete commits + 1.5s dedup).
   - **#6 Clear Topbar Help & Manual Buttons:** Replaced vague `?` with labeled `Help` (`#shortcutsBtn`) + `Manual` (`#manualTopBtn`) across all 12 locales (`624` shared keys).
   - **#7 Removed Marketing Taglines:** Removed `"8 calculators in one solid viewport · zero scroll · 34-digit Rust decimal"`, `"34-digit · Decimal"`, and `.inst-tip-strip`.
   - **#8 Unified Single-Border Input Focus:** Removed nested double-oval inner focus rings across composite & standalone inputs while preserving all 7 `check-web.mjs` keyboard focus rules.
   - **#9 Basic Mini Persistence & Calculator-Key Multi-Spawn:** Persists Basic & Sci Pro Mini window geometry and Basic History open/closed state (`SettingsDoc` + `&hist=1` + `localStorage`), and spawns a fresh Mini window on Windows Calculator-key single-instance activation (`new_window = true`).
   - **#10 Compact Corner-Resizable Scientific Pro Mini:** Sized default to compact `354×620` (`<= 82%` monitor height) with pure-CSS container-query proportional scaling (`290×508` to `540×940`) and zero dead space below `EXE`.
   - Verified all 10 automated gates + WASM rebuild (`1,118,519 B`, `299,691+` parity) + 15/15 `.exe` scenes + 10/10 targeted owner-feedback visual/behavioral proofs in `F:\AGY Working Scratch\qa_v2_pass2\`.
5. **Planned Next Stage — Standalone In-LCD Scientific Pro (fx-CG100-Class Independent Unit):**
   - Evolve `AGY-100 PRO` so live interactive graphs, `G-Solv`, `Table of Values`, and `Equation` / `Matrix` / `Stat & Dist` / `Calculus` / `Complex` menus render directly inside the handheld color LCD canvas (backed by deterministic `graph-core` + `calc-core`), with dedicated LCD views/menus and complete physical keycap + D-pad routing so both Desktop and Mini Scientific Pro operate 100% independently like physical hardware (zero Casio trademarks).
6. **Next owner step:** Commit & push final polish on `dev`, review `dev`, open PR `dev` → `main` when ready to cut the `v2.0.0` release, or begin the Standalone In-LCD Scientific Pro stage / Stage 2 (Android/Capacitor packaging & optional LOW-1/LOW-2 hardening).

## Do Not Repeat (Inherited & Local Guardrails)

- Never push directly to `main`; promote `dev` → `main` via verified PR.
- Never fetch i18n JSON at runtime — `src-tauri/tauri.conf.json` enforces `connect-src 'none'`; always keep `web/src/i18n-catalogs.js` synced from all 12 `web/i18n/*.json` files via `scripts/build-web.mjs`.
- Never use `Intl` in `web/src/i18n.js`; keep table-driven CLDR plural rules and locale number formatting zero-dependency.
- Never use raw bidi control characters (`U+200E`, `U+200F`, `U+202A..E`, `U+2066..9`) in source or locale files (`check-unicode.mjs` blocks them); use HTML `dir="rtl"`, `<bdi>`, and CSS `.num-ltr` / `.math-ltr` / `.keypad-ltr` isolation.
- Never add raw color literals outside `web/styles/tokens.css`, physical CSS directional properties, `.style` writes, DOM sinks, or `@keyframes`.
- Always run `node scripts/build-web.mjs` before `cargo clippy --workspace` / `cargo test --workspace` / Tauri builds (`frontendDist: "../target/web"`).
- Always run Cargo/Tauri commands in PowerShell on Windows (never Git Bash).

# Handoff: V4-07 guides, help and Trust Center content

Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.

**Status:** draft content in 12 languages. No app code changed and nothing here is loaded by the app yet. The 11 translations passed the checkers and an independent review; they still need fluent human review.

## In plain words

PCT now has written content for its v4 learning and trust features:

- **7 guided tours** that teach the app with made-up sample data. A guide never touches the user's own projects, history or clipboard, and resetting a guide clears only the guide's own progress.
- **33 help pages**, one per workspace or feature. Each says what the tool does, how to use it, a worked example, the method, why it works that way (with the standard or decision it follows), its limits and how to export.
- **A Trust Center** that explains what kind of answer a result is, how PCT checks itself, which standards it follows (as references, never as certification), the owner's decisions, the known limits with their fix status, privacy, and wording rules. It answers "Can PCT approve my design?" with a plain No.
- **Accessibility requirements** for these screens: WCAG 2.2 AA where it applies, the three themes, right-to-left Arabic, Arabic-Indic digits, phones and tablets.
- **Two checkers.** One checks structure, links, wording and encoding. The other recomputes every result shown in the guides and help pages with independent maths and fails on any number it cannot explain.

## What was checked

An independent reviewer (separate agent, maximum effort) read every file against the plan, the app's real v3 behaviour and the cited standards. It found 4 blocking problems and about 40 smaller ones. All were fixed; the main ones:

- The Date help page wrongly said a result could be sent to Financial. Removed.
- The Percentage page called its results exact; they are 34-digit decimal. Corrected.
- The known-limits table understated the Student t and F errors on `dev`; it now uses the measured figures from pull request #8 and says plainly that the fix is not merged.
- The Mathematical Methods page credited the 0.05 nonlinearity threshold to the GUM. It is PCT's own choice, prompted by the GUM's note and its 2026 amendment; the page now says so.
- Guides now check, in data, that they add no history entries, write nothing to the clipboard and change no user data; every guide ends with a finish step.
- Every "Why it works this way" note names its source or says it is a PCT design choice, and lists that basis as data (`whyBasis`).

## Six-field handoff

```
Engine & Branch: Duet (Claude, cloud Linux) · duet/v4-guides-content
Base SHA: c5cb56d217a1b2089836f41472d293d62b10b6d6 (origin/dev, unchanged at commit time)
Owned Globs: Documentation/v4/** (new folder; no existing file changed)
Requirement IDs: V4-07; A4-038 (guides isolated, reset clears guide progress only); A4-039 and A4-052 (command → help map); A4-040 and A4-041 (accessibility and locale content side); A4-074 ("Can PCT approve my design?" → No); STD-01..STD-12 register; STD-12 accessibility; SA3-01 and SA3-08 (result reading and intended use, linked from Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md)
Exact Verified Commands + Counts + OS: Ubuntu 24.04.5 LTS (Linux x86_64), Python 3.13.18, mpmath 1.4.1, jsonschema 4.26.0, Node 22.23.5:
  python3 -I Documentation/v4/tools/validate_v4_docs.py --registry <rev02 proposed_command_registry.json> → ok (7 guides, 33 help pages, 102 synonyms, 46 mapped commands, 465 strings; schemas checked; registry 46 commands; translations pending in 11 locales)
  python3 -I Documentation/v4/tools/check_examples.py → ok (43 checks, 42 guide expectations, 83 displayed results, 465 strings scanned)
  node scripts/check-unicode.mjs → OK
  python3 Documentation/v4/source/build.py <empty folder> <registry> → output byte-identical to the committed JSON and CSV
  Windows, CI, a real v4 build and screen readers: not run
Open Risks / Next Owner: see the list below; next owner is the V4-07 UI implementer (AGY) once V4-01 lands, and this lane for translations
```

## Open risks and what is not covered

1. **Translations need fluent review.** All 465 strings and native search terms exist in ar, es, fr, de, pt-BR, it, ru, tr, zh-Hans, ja and ko, with matching keys, placeholders and numbers (comma decimals in de, fr, es, it, pt-BR, ru and tr). An independent reviewer fixed 4 strings and found no systemic problem. Open points for fluent reviewers: the conic example's "focal distance" wording in ru, tr, ar and ko; stray spaces around the HOME label in zh-Hans and ja and its case ending in ru; the wording around official sign-off in fr, pt-BR and it; the three trust documents are still English only, so `--release` fails on those 3 rows per locale until they are translated after review.
2. **Command ids are provisional.** They come from the rev02 proposed registry (46 commands). When Codex's V4-01 registry lands, rerun the validator with `--registry` pointing at it and update the map and recipes.
3. **Not confirmed against a real v4 build.** Guide expectations come from independent computation. Each step must be run against the real app before a guide ships; a disagreement is a finding to investigate, not text to change.
4. **v3 Copy and auto-save record history.** In v3, Copy and auto-save add history entries. The v4 guide runner must route them to the guide's scratch project so the "no history added" checks hold.
5. **Science engine and receipts not merged.** The Scientific practice guide and the quantities and uncertainty pages depend on `duet/v4-science-uncertainty` and on receipts (V4-02). They are marked `upcoming_v4` with their work packages.
6. **Pull request #8 not merged.** The known-limits rows for e^x, Student t and F say "fix written, not merged into v3 yet". Update them when it merges.
7. **No accessibility testing.** No screen reader, device, contrast, reflow or IME testing has been done; the screens do not exist yet.
8. **Licence mismatch on `dev`.** The LICENSE file says "All rights reserved" (copyright Mohamed Sayed and Ahmed Emara) and the crates say `license = "UNLICENSED"`. These new files carry the Apache-2.0 header with Ahmed Emara as instructed for v4. The repository licence is the owner's decision and was not touched.
9. **Screen design is AGY's.** This lane wrote content and data only; layout and visuals are for the UI lane.
10. **Windows and CI not run.** `duet/*` pushes do not trigger CI.

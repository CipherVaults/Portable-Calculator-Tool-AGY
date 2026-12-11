# PCT v4.0 guides, help and Trust Center: content drafts (V4-07)

Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.

**Status:** draft content, not implemented. Nothing in this folder is loaded by the app yet. It is written so the people building the v4 screens can use it directly, and so a reviewer can check every claim and every number.

## What is here

| Path | What it is |
| --- | --- |
| `guides/recipes.v1.json` | The 7 guided tours as versioned data: id, version, minimum app version, workspaces, platforms, prerequisites, sample project, steps with semantic highlight targets, provisional commands, expected results, alternative text, and the shared progress, reset, undo, theme and accessibility policy. |
| `help/help-pages.v1.json` | 33 help pages (27 for features in v3, 6 for upcoming v4 features), each with What it does, How to use, Example, Method and assumptions, Why it works this way, Result and limits, Export, and Related tools. |
| `help/synonyms.en.json` | English search terms that lead to the right page (for example "percentage points", "standard deviation", "inverse distribution", "rank", "circle section"). |
| `help/command-help-map.json` | Every command in the proposed registry mapped to its help page, so CI can catch missing or stale help (A4-039, A4-052). |
| `i18n/strings.en.json` | Every English string used above, by key. |
| `i18n/LOCALE_KEYS.csv` | The same keys with context, placeholders and a column for each of the 11 other languages. |
| `trust/TRUST_CENTER.md` | What PCT is for, how results are checked, reference standards, owner decisions, known limits, privacy, wording rules. |
| `trust/MATHEMATICAL_METHODS.md` | Index of method cards in `Documentation/SCIENTIFIC_METHODS_AND_LIMITS.md`, plus the methods v4 adds (quantities, uncertainty, sweeps, Monte Carlo). |
| `trust/STANDARDS_REGISTER.csv` | STD-01 to STD-12: what each is used for and its status in PCT. Every row is "reference, not compliance". |
| `trust/ACCESSIBILITY.md` | WCAG 2.2 AA target where applicable, target sizes, the three themes, right-to-left and digits, phones. |
| `schemas/` | JSON Schemas for the recipes and help pages. |
| `tools/validate_v4_docs.py` | Structure, links, keys, placeholders, map coverage, locale parity, honest wording, brand names, encoding. |
| `tools/check_examples.py` | Recomputes every shown result independently (fractions and mpmath at 60 digits), matches fixed facts to their source, and fails on any unexplained number in the English strings. |
| `source/` | The Python sources that generate the JSON and CSV files above. Edit these, then run `python3 Documentation/v4/source/build.py Documentation/v4 <registry JSON>`; the build keeps translated catalogs in `i18n/`. |
| `HANDOFF-V4-07.md` | What was done, how it was checked, and what is open. |

## Conventions

- **Command ids are provisional.** They come from the rev02 proposed registry. The real registry (V4-01) belongs to another lane; when it lands, rerun the validator with `--registry` and update the map.
- **Highlight targets are semantic ids** such as `percentage.change.inputs`, not CSS selectors or screen positions, so they survive layout changes, themes and right-to-left mirroring.
- **Placeholders** use `{{name}}`, as in the app's `web/i18n` catalogs. Values (numbers, maths, key labels) are stored once, in canonical form, and inserted at display time, so translators never retype numbers.
- **Platforms.** `desktopOnly: true` marks content that must not appear in the web, tablet or phone app (Minis, Agent Control).
- **Status.** `shipped_v3` describes what `dev` does today; `upcoming_v4` describes planned behaviour and depends on the work packages listed with it.
- **Wording.** "Follows" or "references" a standard; never "certified", "compliant" or "approved". Unknown is written as unknown, never zero.
- **Expected results in guides** come from independent computation. Before shipping a guide, confirm each step against the real v4 build; if the app disagrees, treat it as a finding to investigate, not a text to change.

## Checks

```
python3 -I Documentation/v4/tools/validate_v4_docs.py --registry <path to the command registry JSON>
python3 -I Documentation/v4/tools/check_examples.py
```

`check_examples.py` needs mpmath. `validate_v4_docs.py` checks the schemas when the jsonschema package is installed and says so when it is not.

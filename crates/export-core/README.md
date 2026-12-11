# export-core (V4-08 Export Center core)

Copyright 2026 Ahmed Emara. Apache-2.0.

Rust core that turns a typed table into one export file plus a hashed manifest. The core does no
I/O and uses no network, clock, locale, randomness or `unsafe`, so it builds for the web
(`wasm32`) and the desktop alike. One optional module, `fs_sink`, writes files to disk and is
compiled for the desktop only (`cfg(not(target_arch = "wasm32"))`). Not yet wired into
`pcalc-api`, the web app or the desktop shell: that waits for the V4-01/V4-02 command registry
and receipts.

Schemas: `schema/export_request.schema.json` and `schema/export_manifest.schema.json`
(0.2-draft, supersede the 0.1-draft shapes in the Track B lane notes).

## Formats

| Format | Status | Fidelity in manifest | Key rules |
|---|---|---|---|
| CSV | built | `lossless`, or `exact_text_with_marked_approximations` when anything is listed in `lossyConversions` | Numbers raw with their sign (`-5` stays a number). Spreadsheet-safe mode (default): text starting with `= + - @ TAB CR`, full-width `＝ ＋ － ＠` or U+FEFF gets one leading `'`. RFC 4180 quoting whenever a field is empty or holds `, ; TAB " CR LF`, whatever the separator, so a reader that splits on the other separator still cannot see a formula. A first header starting `sep=` or U+FEFF is quoted. In a one-column file an empty row or one of only spaces and tabs is quoted, so readers that skip blank lines keep it. CRLF, UTF-8 without BOM. `csvLocale: "locale"` switches to `;` and `,` decimal mark; text such as `1,5` then reads like a number and is reported. Approximate values are written as their digits, and `approximation_provenance_not_shown` says the label is not in the file. |
| CSV exact data | built (`csvMode: "exact_data"`) | as CSV | For software, not spreadsheets: no formula guard, canonical separator only, written to `artifacts/export-exact-data.csv`, manifest `csv.spreadsheetSafe: false` and a note saying not to open it in a spreadsheet (rev02 A4-043). |
| TSV | built | as CSV | Linear TSV escapes (`\\ \t \n \r`), LF records, same formula guard plus a leading `"` (TSV readers strip quotes), numbers raw. In a one-column file an empty row, or one of only ASCII spaces (or such a header), reads as a blank line, which many readers skip or trim, so it is reported (`empty_rows_written_as_blank_lines`). |
| JSON | built | `lossless` | One AGY canonical JSON object (RFC 8785 profile, decimals as strings). Cell kinds, approximation provenance and failure reasons kept. Written row by row so the size cap is checked while writing. Its `title`/`columns`/`rows`/`warnings` part reads back through `ExportTable::from_json` to the identical table. |
| JSONL | built | `lossless` | Header line then one canonical line per row (`cells`, `kind`, 1-based `row`). |
| Markdown | built | `presentation_only` | GitHub-Flavored Markdown table (`variant=GFM`). Escapes `` \`*_{}[]()#+-.!\|<>~&$: ``; line breaks (including U+2028, U+2029, U+0085) become spaces; controls and bidi overrides and isolates become U+FFFD, while the three direction marks Arabic and Hebrew text uses (U+061C, U+200E, U+200F) are kept. No raw HTML, no links. |
| LaTeX | built | `presentation_only` | `tabular` fragment for `\input`. TeX specials escaped, true minus signs, every row and every `\item` starts with `{}` so `[..]` or `*` text cannot become an optional argument, no blank lines inside the table. Never emits user text in a command position. Needs a T1/UTF-8 font setup for non-ASCII text. |
| XLSX | designed, refused with `format_not_built` | `exact_text_with_marked_approximations` | `presentation::plan_xlsx_cell`: numeric cell only when the decimal is 0 or within 1e-307 to 9.99999999999999e307 in size, has at most 15 significant digits, and binary64 round-trips it exactly; otherwise exact decimal text plus a labelled approximate column. No formulas, external links or macros. |
| SVG / PNG / PDF / bundle | designed, refused | see `presentation` | Same rules as the 0.1 design: SVG attribute allow-list, host-rendered PNG/PDF from the same model, bundle import validates every entry before writing. |

## Cells

`number` (validated decimal string), `exact` (symbolic value such as `1/3`, exported as text and
therefore guarded), `text`, `null`, `approx` (decimal plus provenance label) and `failed` (a value
that could not be computed, with a reason code `[a-z0-9_]{1,64}`). Failed cells keep their row:
CSV/TSV write `failed (reason)`, Markdown `⚠ failed (reason)`, LaTeX `\textit{failed (reason)}`,
JSON `{"kind":"failed","reason":...,"value":null}`, and the manifest counts them and lists where
they are (rev02 A4-051). JSON numbers are refused as cell values, so no digit is lost to binary64
before the export starts.

## Manifest (rev02 A4-061, Standards §6, SA3-06)

Records the project, source revision, scope (picked objects and the dependencies pulled in with
them), provenance (receipt ids, methods with versions, precision tier, evidence status — `unknown`
when the host gives none, never invented), the precision policy (`exact_decimal_text`), columns
with units, counts per cell kind, warnings, `lossyConversions` (everything the format could not
carry, each with a count), the artifact (path never built from user text, SHA-256, size, media
type, fidelity), notes (each `{key, params, text}`: a translation key, its values and the English
text), and for CSV the mode, separator and decimal mark. For `presentation_only` formats
`lossyConversions` names only changes to the visible text. The manifest is
canonical JSON; its digest is `SHA-256("agy.manifest.v1" || 0x00 || bytes)`, the same tagged form
`pcalc-store` uses. The artifact hash is plain SHA-256.

## Scope (rev02 A4-014)

`Scope::close` walks a host-supplied dependency graph from the picked objects: it includes every
dependency, transitively, ignores unrelated objects, survives cycles, and refuses a dependency
the graph does not contain. Producing the rows for that scope is the host's job.

## Limits (refuse, never truncate)

100,000 data rows and 128 MiB per artifact (agreed v4.0 caps). Proposed by this lane, open for
confirmation: 1,024 columns, 10,000,000 cells, 1 MiB per text cell, 4,096 bytes per number,
100 warnings of at most 480 bytes, 16 MiB request JSON, 128 MiB table JSON, 64 open file grants,
4,096 remembered used grant ids. Table JSON is read with a streaming parser, so an oversized or
malformed table is refused at the first bad element. Target devices are laptops, desktops,
phones and tablets; the caps are about bounded work, not the hardware.

## Languages and themes

Everything a person reads about an export (errors, manifest notes, what a format loses, fidelity
and CSV mode labels) has a stable key. `messages::MESSAGE_KEYS` lists all 45 keys with their
placeholders; `ExportError::message_key`/`message_params`, `SinkError::message_key`, `Note::key`/
`params`, `lossy_message_key`, `fidelity_message_key` and `csv_mode_message_key` give the key for
each thing. `i18n/<locale>.json` holds the texts for all 12 app languages (en, ar, es, fr, de,
pt-BR, it, ru, tr, zh-Hans, ja, ko) as flat keys with `{{name}}` placeholders, the same shape as
`web/i18n/*.json`, ready to merge into the app catalogs when the Export Center is wired in.
No message needs plural forms. The translations were written for this lane and still need review
by native speakers. The exported data itself stays locale-neutral (decimal points, codes, ISO
forms) except in locale CSV, which a person asks for. This crate draws nothing, so the three app
themes do not apply here; the Export Center screens will need them.

## File grants and the desktop file writer (rev02 A4-046, A4-047)

The core never sees a path. A person picks the destination in the host's own save dialog; the host
issues a single-use grant (one format, a byte budget). Declaring the grant's origin
(`GrantOrigin::PersonInHostDialog`) is the host's responsibility: the core records it but cannot
check who clicked. `grant::deliver` consumes the grant first, checks format and size, then
`verify_outcome` checks that artifact bytes, manifest entry, manifest text and digest all agree,
and only then calls the host's `ArtifactSink::write_export`. Used and revoked ids are refused if
issued again.

`fs_sink::FsSink` (desktop only) is one such sink:

- `GrantedFolder` refuses a folder that is a link or not a folder and records its real path;
  every write re-checks it, so a folder swapped for a link is refused. The path must be plain:
  a trailing `/`, `.` or `..` part is refused, since `link/` would look through a link.
- `SafeFileName` refuses separators, `..`, leading dots or spaces, trailing dots or spaces,
  Windows-illegal characters and reserved names (`CON`, `NUL`, `COM1`, `LPT¹`, `CONIN$` …),
  controls, bidi controls, invisible characters (soft hyphen, zero-width space, word joiner,
  U+FEFF, deprecated and shorthand format controls, blank fillers such as U+3164 and U+2800,
  tag characters), names over 200 bytes and a wrong extension. Zero-width non-joiner and joiner,
  variation selectors and the Mongolian vowel separator are allowed, because Persian, Indic
  scripts, emoji such as the red heart (U+2764 U+FE0F), Japanese name variants and traditional Mongolian need them. Tag
  characters stay refused, so subdivision flag emoji are refused too: tags can hide ASCII text.
- The sink checks the manifest bytes against the delivery's digest itself before writing.
- Each file is written to a new hidden temp file in the same folder, in 64 KiB pieces with a
  cancel check between them, synced, read back and hash-checked, then committed without
  overwriting (a hard link; if the file system refuses the link for any reason, such as FAT or
  exFAT on a USB stick, a check-then-rename that refuses an existing file or link). The
  folder is flushed once before anything visible changes, so a folder that cannot be flushed
  (a write-only drop box) is refused before any file appears. The artifact is committed and the
  folder flushed, then `<name>.manifest.json` and the folder again, so a manifest on disk means
  the export finished.
- Replacing (only with the person's permission) moves the old manifest and artifact aside to
  hidden `.agy-old` names first, and removes them only after the new pair is in place.
- On disk full, permission denied, cancel, a bad read-back, a failed commit or a failed flush,
  the write is undone in a fixed order: temp files are removed, then the new manifest, then the
  new artifact, then the old artifact and old manifest are put back, each without overwriting.
  A step runs only if the steps it depends on worked, so a half-finished undo never leaves a
  manifest beside the wrong artifact: either the new pair stays whole, or no manifest is
  visible. A new file that is already gone when the undo removes it counts as removed. If the
  undo itself fails the error is `cleanup_failed`, so the person is told to
  check the folder. Errors carry a reason code and never a path.

Wiring this to Tauri needs a save-dialog capability, which is AGY's decision under the Security
Hardening Dossier; this crate does not touch `src-tauri/capabilities/**`.

## Known limits

- The folder is checked by path, not held open (`openat`), so a folder renamed and replaced by a
  real folder between checks is accepted; a capability-handle crate such as `cap-std` would close
  that. Windows junctions are refused by the same link check but were not tested on Windows.
- Undo and clean-up also work by path, so they could follow a folder swapped at that moment.
  Putting an old file back never overwrites a file another program created meanwhile; that old
  file then stays in its hidden `.agy-old` copy and the error is `cleanup_failed`.
- If removing a temp or old copy fails, a hidden `.agy-partial` or `.agy-old` file stays next to
  a complete export; it is never taken for an export.
- The fallback for file systems without hard links (FAT, exFAT, some network drives) is tested
  with injected errors only; a real USB stick and Windows were not tried. On those file systems
  the check before the rename leaves a tiny window in which another program's new file could be
  replaced. On a network drive that reports a move as failed after it actually happened (a lost
  reply), the undo can treat a finished step as not done; checking the file's identity after
  such an error would close that. A real read-only-folder test needs a non-root user; it is covered by injected faults
  here.
- The manifest's `artifacts[].path` is the name inside an export bundle (`artifacts/export.csv`),
  not the name the person chose on disk.
- GFM turns bare email addresses into `mailto:` links; escaping cannot stop that.
- LaTeX text keeps `< > |` as typed; with LaTeX's old default OT1 font encoding they print as
  other glyphs, so the including document should use `\usepackage[T1]{fontenc}` (and UTF-8
  input, the default since 2018).

## Differences from the Track B reference vectors

- Markdown also escapes `&`, `$` and `:` (the vectors leave them raw); every character the vectors
  escape is escaped the same way.
- TSV applies the formula guard, and also guards a leading `"`.
- CSV quotes `;` and empty text even in comma mode.

## Tests

`cargo test -p export-core` (125 tests): reference vectors (X-CSV-01, X-ESC-01, X-XLSX-01,
canonical JSON C-01..C-04), hostile Markdown and LaTeX input, regressions for all three independent
reviews, the rev02 requirements (exact-data CSV, failed rows, provenance, scope closure),
streaming limits, the grant model and outcome tampering, the desktop file writer on real folders
and links plus injected disk-full, permission, cancel, commit, flush, late-file and failed-undo
faults (including every step of a replace), the 12 language catalogs against the code's keys,
and 1,500 seeded random CSV/TSV round trips read back by independent minimal parsers.

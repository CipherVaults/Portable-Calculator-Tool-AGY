// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Format writers. Each writer appends to a capped buffer cell by cell, so an export that would
//! pass [`MAX_OUTPUT_BYTES`] is refused while writing, before the whole file exists in memory.

use crate::canon::{write_string, Json};
use crate::decimal::Decimal;
use crate::error::{ExportError, Limit};
use crate::escape::{
    csv_quote, flatten_for_markup, formula_guard, is_separator_directive, latex_escape,
    markdown_escape, needs_tsv_formula_guard, tsv_escape, Flattened,
};
use crate::limits::{MAX_LISTED_LOCATIONS, MAX_OUTPUT_BYTES};
use crate::manifest::{CsvSettings, Fidelity, LossyConversion, ManifestParts, Note};
use crate::model::{is_code, Cell, ExportTable};
use crate::request::{CsvLocale, CsvMode, ExportRequest, Format, SCHEMA_VERSION};

/// The `format` value inside JSON and JSONL exports.
pub const TABLE_FORMAT_NAME: &str = "agy-export-table";

pub(crate) struct Written {
    pub path: String,
    pub bytes: Vec<u8>,
    pub fidelity: Fidelity,
    pub parts: ManifestParts,
}

pub(crate) fn write(req: &ExportRequest, table: &ExportTable) -> Result<Written, ExportError> {
    let mut w = Writer::new(MAX_OUTPUT_BYTES);
    let format = req.format();
    let csv = CsvSettings {
        mode: req.options().csv_mode.unwrap_or_default(),
        locale: req.options().csv_locale.unwrap_or_default(),
    };
    match format {
        Format::Csv => w.csv(table, csv)?,
        Format::Tsv => w.tsv(table)?,
        Format::Json => w.json(req, table)?,
        Format::Jsonl => w.jsonl(req, table)?,
        Format::Markdown => w.markdown(table)?,
        Format::Latex => w.latex(table)?,
        other => return Err(ExportError::FormatNotBuilt { format: other }),
    }
    let lossy = w.lossy(format, table);
    let fidelity = match format {
        Format::Markdown | Format::Latex => Fidelity::PresentationOnly,
        _ if lossy.is_empty() => Fidelity::Lossless,
        _ => Fidelity::ExactTextWithMarkedApproximations,
    };
    let path = if format == Format::Csv && csv.mode == CsvMode::ExactData {
        "artifacts/export-exact-data.csv".to_string()
    } else {
        format!("artifacts/export.{}", format.extension())
    };
    let notes = w.notes(format, csv, table);
    Ok(Written {
        path,
        bytes: w.out.into_bytes(),
        fidelity,
        parts: ManifestParts {
            columns: table.columns().to_vec(),
            cell_counts: table.kind_counts(),
            warnings: table.warnings().to_vec(),
            csv: (format == Format::Csv).then_some(csv),
            lossy_conversions: lossy,
            notes,
        },
    })
}

#[derive(Default)]
struct Stats {
    guarded: usize,
    approx: usize,
    approx_at: Vec<(usize, usize)>,
    failed: usize,
    failed_at: Vec<(usize, usize)>,
    line_breaks: usize,
    control_chars: usize,
    /// Exact expressions, and text that reads as a number, in formats with no cell kinds.
    kind_lost: usize,
    empty_text: usize,
    /// Single-column CSV rows whose null had to be written as `""` to keep the row.
    null_as_empty_text: usize,
    /// Single-column TSV rows written as an empty line, which many readers skip.
    blank_rows: usize,
}

struct Writer {
    out: String,
    cap: usize,
    stats: Stats,
    /// Numbers are written with a decimal comma (locale CSV).
    comma_mark: bool,
}

/// Text a reader could not tell apart from a number written by this writer.
fn looks_like_number(s: &str, comma_mark: bool) -> bool {
    Decimal::parse(s).is_ok() || (comma_mark && Decimal::parse(&s.replacen(',', ".", 1)).is_ok())
}

/// A field that is empty or only ASCII spaces and tabs: as a whole line it reads as blank, and readers
/// such as pandas skip it.
fn is_blank_looking(s: &str) -> bool {
    s.chars().all(|c| c == ' ' || c == '\t')
}

/// A CSV field, quoted when [`csv_quote`] requires it or when `force` is set.
fn csv_field(s: &str, force: bool) -> String {
    if force {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        csv_quote(s)
    }
}

/// Text that reads exactly like the label written for a failed cell.
fn looks_like_failed_label(s: &str) -> bool {
    s.strip_prefix("failed (")
        .and_then(|r| r.strip_suffix(')'))
        .is_some_and(is_code)
}

impl Writer {
    fn new(cap: usize) -> Writer {
        Writer {
            out: String::new(),
            cap,
            stats: Stats::default(),
            comma_mark: false,
        }
    }

    fn push(&mut self, s: &str) -> Result<(), ExportError> {
        if self.out.len().saturating_add(s.len()) > self.cap {
            return Err(ExportError::too_large(Limit::OutputBytes));
        }
        self.out.push_str(s);
        Ok(())
    }

    fn note_approx(&mut self, row: usize, col: usize) {
        self.stats.approx += 1;
        if self.stats.approx_at.len() < MAX_LISTED_LOCATIONS {
            self.stats.approx_at.push((row + 1, col + 1));
        }
    }

    fn note_failed(&mut self, row: usize, col: usize) {
        self.stats.failed += 1;
        if self.stats.failed_at.len() < MAX_LISTED_LOCATIONS {
            self.stats.failed_at.push((row + 1, col + 1));
        }
    }

    /// Record facts about a cell that every flat format shares.
    fn note_flat_cell(&mut self, cell: &Cell, r: usize, c: usize) {
        match cell {
            Cell::Approx { .. } => self.note_approx(r, c),
            Cell::Failed { .. } => self.note_failed(r, c),
            Cell::Exact(_) => self.stats.kind_lost += 1,
            Cell::Text(s) if s.is_empty() => self.stats.empty_text += 1,
            Cell::Text(s)
                if looks_like_number(s, self.comma_mark) || looks_like_failed_label(s) =>
            {
                self.stats.kind_lost += 1
            }
            _ => {}
        }
    }

    fn guard(&mut self, s: &str) -> String {
        let (g, guarded) = formula_guard(s);
        if guarded {
            self.stats.guarded += 1;
        }
        g
    }

    fn flat(&mut self, s: &str) -> String {
        let (
            f,
            Flattened {
                line_breaks,
                control_chars,
            },
        ) = flatten_for_markup(s);
        if line_breaks {
            self.stats.line_breaks += 1;
        }
        if control_chars {
            self.stats.control_chars += 1;
        }
        f
    }

    fn failed_label(reason: &str) -> String {
        format!("failed ({reason})")
    }

    // ------------------------------------------------------------------ CSV

    /// RFC 4180, CRLF, UTF-8 without BOM. Numbers raw (a negative stays a number). Text is
    /// quoted when it holds `,` `;` TAB `"` CR LF or is empty. In spreadsheet-safe mode, text
    /// that starts like a formula gets a leading `'`; in exact-data mode text is written as is.
    fn csv(&mut self, table: &ExportTable, settings: CsvSettings) -> Result<(), ExportError> {
        let (sep, mark) = match settings.locale {
            CsvLocale::Canonical => (",", '.'),
            CsvLocale::Locale => (";", ','),
        };
        self.comma_mark = mark == ',';
        let safe = settings.mode == CsvMode::SpreadsheetSafe;
        let single_column = table.columns().len() == 1;
        for (i, col) in table.columns().iter().enumerate() {
            if i > 0 {
                self.push(sep)?;
            }
            let h = col.header_text();
            let h = if safe { self.guard(&h) } else { h };
            // A first line of `sep=;` is Excel's separator directive, and a reader strips a
            // byte-order mark at the very start of the file; quoting keeps both as text.
            let force = i == 0 && (is_separator_directive(&h) || h.starts_with('\u{feff}'));
            let field = csv_field(&h, force || (single_column && is_blank_looking(&h)));
            self.push(&field)?;
        }
        self.push("\r\n")?;
        for (r, row) in table.rows().iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                if c > 0 {
                    self.push(sep)?;
                }
                self.note_flat_cell(cell, r, c);
                let field = match cell {
                    // The decimal grammar holds no quote trigger except the locale's `,` mark.
                    Cell::Number(d) | Cell::Approx { value: d, .. } => {
                        csv_quote(&d.with_decimal_mark(mark))
                    }
                    // In a one-column file a line of only spaces looks blank and readers skip it,
                    // so such text is quoted.
                    Cell::Text(s) | Cell::Exact(s) if safe => {
                        let g = self.guard(s);
                        csv_field(&g, single_column && is_blank_looking(&g))
                    }
                    Cell::Text(s) | Cell::Exact(s) => {
                        csv_field(s, single_column && is_blank_looking(s))
                    }
                    Cell::Failed { reason } => csv_quote(&Writer::failed_label(reason)),
                    // A lone empty field would be a blank line that readers skip.
                    Cell::Null if single_column => {
                        self.stats.null_as_empty_text += 1;
                        "\"\"".to_string()
                    }
                    Cell::Null => String::new(),
                };
                self.push(&field)?;
            }
            self.push("\r\n")?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------ TSV

    fn tsv_guard(&mut self, escaped: String) -> String {
        if needs_tsv_formula_guard(&escaped) {
            self.stats.guarded += 1;
            format!("'{escaped}")
        } else {
            escaped
        }
    }

    fn tsv(&mut self, table: &ExportTable) -> Result<(), ExportError> {
        let single_column = table.columns().len() == 1;
        for (i, col) in table.columns().iter().enumerate() {
            if i > 0 {
                self.push("\t")?;
            }
            let g = self.tsv_guard(tsv_escape(&col.header_text()));
            if single_column && is_blank_looking(&g) {
                self.stats.blank_rows += 1;
            }
            self.push(&g)?;
        }
        self.push("\n")?;
        for (r, row) in table.rows().iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                if c > 0 {
                    self.push("\t")?;
                }
                self.note_flat_cell(cell, r, c);
                let field = match cell {
                    Cell::Number(d) | Cell::Approx { value: d, .. } => d.as_str().to_string(),
                    Cell::Text(s) | Cell::Exact(s) => self.tsv_guard(tsv_escape(s)),
                    Cell::Failed { reason } => Writer::failed_label(reason),
                    Cell::Null => String::new(),
                };
                // TSV has no quoting, so a one-column row with nothing but spaces in it is a line
                // that readers skip as blank.
                if single_column && is_blank_looking(&field) {
                    self.stats.blank_rows += 1;
                }
                self.push(&field)?;
            }
            self.push("\n")?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------ JSON / JSONL

    fn header_fields(req: &ExportRequest, table: &ExportTable) -> Vec<(String, Json)> {
        let columns = Json::Array(
            table
                .columns()
                .iter()
                .map(|c| {
                    Json::object([
                        ("name", Json::str(c.name())),
                        ("unit", c.unit().map(Json::str).unwrap_or(Json::Null)),
                    ])
                })
                .collect(),
        );
        vec![
            ("columns".to_string(), columns),
            ("format".to_string(), Json::str(TABLE_FORMAT_NAME)),
            ("projectId".to_string(), Json::str(req.project_id())),
            ("schemaVersion".to_string(), Json::str(SCHEMA_VERSION)),
            ("sourceRevision".to_string(), Json::str(req.revision())),
            (
                "title".to_string(),
                table.title().map(Json::str).unwrap_or(Json::Null),
            ),
            (
                "warnings".to_string(),
                Json::Array(table.warnings().iter().map(|w| Json::str(w)).collect()),
            ),
        ]
    }

    fn count_labels(&mut self, table: &ExportTable) {
        for (r, row) in table.rows().iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                match cell {
                    Cell::Approx { .. } => self.note_approx(r, c),
                    Cell::Failed { .. } => self.note_failed(r, c),
                    _ => {}
                }
            }
        }
    }

    /// Write one row array cell by cell, so no whole row is built before the cap is checked.
    fn row_array(&mut self, row: &[Cell]) -> Result<(), ExportError> {
        self.push("[")?;
        for (c, cell) in row.iter().enumerate() {
            if c > 0 {
                self.push(",")?;
            }
            let s = cell.to_json().to_canonical_string()?;
            self.push(&s)?;
        }
        self.push("]")
    }

    fn key(&mut self, key: &str) -> Result<(), ExportError> {
        let mut k = String::new();
        write_string(key, &mut k);
        k.push(':');
        self.push(&k)
    }

    /// One canonical JSON object. `rows` is streamed; the other members are written around it
    /// in canonical (UTF-16 code unit) key order.
    fn json(&mut self, req: &ExportRequest, table: &ExportTable) -> Result<(), ExportError> {
        self.count_labels(table);
        let mut members = Writer::header_fields(req, table);
        members.push(("rows".to_string(), Json::Null)); // placeholder, streamed below
        members.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
        self.push("{")?;
        for (i, (key, value)) in members.iter().enumerate() {
            if i > 0 {
                self.push(",")?;
            }
            self.key(key)?;
            if key == "rows" {
                self.push("[")?;
                for (r, row) in table.rows().iter().enumerate() {
                    if r > 0 {
                        self.push(",")?;
                    }
                    self.row_array(row)?;
                }
                self.push("]")?;
            } else {
                let s = value.to_canonical_string()?;
                self.push(&s)?;
            }
        }
        self.push("}")
    }

    /// First line: the header object (`kind: "header"`). Then one `kind: "row"` object per data
    /// row with its 1-based `row` number. Every line is canonical JSON ending in LF.
    fn jsonl(&mut self, req: &ExportRequest, table: &ExportTable) -> Result<(), ExportError> {
        self.count_labels(table);
        let mut header = Writer::header_fields(req, table);
        header.push(("kind".to_string(), Json::str("header")));
        let line = Json::Object(header).to_canonical_string()?;
        self.push(&line)?;
        self.push("\n")?;
        // Canonical key order of a row line: cells, kind, row.
        for (r, row) in table.rows().iter().enumerate() {
            self.push("{")?;
            self.key("cells")?;
            self.row_array(row)?;
            self.push(",")?;
            self.key("kind")?;
            self.push("\"row\",")?;
            self.key("row")?;
            let n = Json::int(r + 1)?.to_canonical_string()?;
            self.push(&n)?;
            self.push("}\n")?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------ Markdown

    fn md_text(&mut self, s: &str) -> String {
        let f = self.flat(s);
        markdown_escape(&f)
    }

    fn markdown(&mut self, table: &ExportTable) -> Result<(), ExportError> {
        if let Some(t) = table.title() {
            let t = self.md_text(t);
            self.push("# ")?;
            self.push(&t)?;
            self.push("\n\n")?;
        }
        self.push("|")?;
        for col in table.columns() {
            let h = self.md_text(&col.header_text());
            self.push(" ")?;
            self.push(&h)?;
            self.push(" |")?;
        }
        self.push("\n|")?;
        for _ in table.columns() {
            self.push(" --- |")?;
        }
        self.push("\n")?;
        for (r, row) in table.rows().iter().enumerate() {
            self.push("|")?;
            for (c, cell) in row.iter().enumerate() {
                let field = match cell {
                    Cell::Number(d) => d.as_str().to_string(),
                    Cell::Approx { value, .. } => {
                        self.note_approx(r, c);
                        format!("\u{2248} {}", value.as_str())
                    }
                    Cell::Text(s) | Cell::Exact(s) => self.md_text(s),
                    Cell::Failed { reason } => {
                        self.note_failed(r, c);
                        format!(
                            "\u{26a0} {}",
                            markdown_escape(&Writer::failed_label(reason))
                        )
                    }
                    Cell::Null => String::new(),
                };
                if field.is_empty() {
                    self.push(" |")?;
                } else {
                    self.push(" ")?;
                    self.push(&field)?;
                    self.push(" |")?;
                }
            }
            self.push("\n")?;
        }
        if !table.warnings().is_empty() {
            self.push("\n")?;
            for w in table.warnings() {
                let w = self.md_text(w);
                self.push("- \u{26a0} ")?;
                self.push(&w)?;
                self.push("\n")?;
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------------ LaTeX

    fn tex_text(&mut self, s: &str) -> String {
        let f = self.flat(s);
        latex_escape(&f)
    }

    fn tex_number(d: &str) -> String {
        // The decimal grammar holds only digits, '.', 'e', 'E', '+' and '-'; print a true minus.
        d.replace('-', "\\textminus{}")
    }

    /// A `tabular` fragment for `\input` into the person's own document. The first cell of
    /// every row, and every `\item`, starts with `{}` so text such as `[2pt]`, `[label]` or `*`
    /// cannot be read as an optional argument of the command before it.
    fn latex(&mut self, table: &ExportTable) -> Result<(), ExportError> {
        if let Some(t) = table.title() {
            let t = self.tex_text(t);
            self.push("\\textbf{")?;
            self.push(&t)?;
            self.push("}\\par\\medskip\n")?;
        }
        self.push("\\begin{tabular}{")?;
        for _ in table.columns() {
            self.push("l")?;
        }
        self.push("}\n\\hline\n")?;
        for (i, col) in table.columns().iter().enumerate() {
            let h = self.tex_text(&col.header_text());
            self.push(if i == 0 { "{}" } else { " & " })?;
            self.push(&h)?;
        }
        self.push(" \\\\\n\\hline\n")?;
        for (r, row) in table.rows().iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                let field = match cell {
                    Cell::Number(d) => Writer::tex_number(d.as_str()),
                    Cell::Approx { value, .. } => {
                        self.note_approx(r, c);
                        format!("$\\approx$\\,{}", Writer::tex_number(value.as_str()))
                    }
                    Cell::Text(s) | Cell::Exact(s) => self.tex_text(s),
                    Cell::Failed { reason } => {
                        self.note_failed(r, c);
                        format!(
                            "\\textit{{{}}}",
                            latex_escape(&Writer::failed_label(reason))
                        )
                    }
                    Cell::Null => String::new(),
                };
                self.push(if c == 0 { "{}" } else { " & " })?;
                self.push(&field)?;
            }
            self.push(" \\\\\n")?;
        }
        self.push("\\hline\n\\end{tabular}\n")?;
        if !table.warnings().is_empty() {
            self.push("\\begin{itemize}\n")?;
            for w in table.warnings() {
                let w = self.tex_text(w);
                self.push("\\item {}")?;
                self.push(&w)?;
                self.push("\n")?;
            }
            self.push("\\end{itemize}\n")?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------ manifest parts

    /// Everything the format could not carry. Empty means the file is lossless.
    fn lossy(&self, format: Format, table: &ExportTable) -> Vec<LossyConversion> {
        let s = &self.stats;
        let flat = matches!(format, Format::Csv | Format::Tsv);
        let markup = matches!(format, Format::Markdown | Format::Latex);
        let nulls = table.kind_counts().null;
        let mut out = Vec::new();
        let mut add = |code: &'static str, count: usize| {
            if count > 0 {
                out.push(LossyConversion { code, count });
            }
        };
        if flat {
            add("formula_guard_prefix_added", s.guarded);
            add("approximation_provenance_not_shown", s.approx);
            add("failed_cells_written_as_text", s.failed);
            add("cell_kind_not_recorded", s.kind_lost);
            let merged = if nulls > 0 { s.empty_text } else { 0 };
            add(
                "null_and_empty_text_not_distinguished",
                merged + s.null_as_empty_text,
            );
            add("title_not_included", usize::from(table.title().is_some()));
            add("warnings_in_manifest_only", table.warnings().len());
            add("empty_rows_written_as_blank_lines", s.blank_rows);
        }
        if markup {
            add("line_breaks_shown_as_spaces", s.line_breaks);
            add("control_characters_replaced", s.control_chars);
            add("approximation_provenance_not_shown", s.approx);
        }
        out
    }

    /// A note listing where cells are, as `R<row>C<column>` (data rows after the header, counted
    /// from 1), at most [`MAX_LISTED_LOCATIONS`] of them plus how many more.
    fn locations(
        key: &'static str,
        key_more: &'static str,
        label: &str,
        at: &[(usize, usize)],
        total: usize,
    ) -> Note {
        let places = at
            .iter()
            .map(|(r, c)| format!("R{r}C{c}"))
            .collect::<Vec<_>>()
            .join(", ");
        let more = total.saturating_sub(at.len());
        let head = format!("{label} at (data rows after the header, counted from 1): {places}");
        if more > 0 {
            Note {
                key: key_more,
                params: vec![("places", places), ("more", more.to_string())],
                text: format!("{head}, and {more} more"),
            }
        } else {
            Note {
                key,
                params: vec![("places", places)],
                text: head,
            }
        }
    }

    fn notes(&self, format: Format, csv: CsvSettings, table: &ExportTable) -> Vec<Note> {
        let flat = matches!(format, Format::Csv | Format::Tsv);
        let markup = matches!(format, Format::Markdown | Format::Latex);
        let mut notes = Vec::new();
        if format == Format::Csv && csv.mode == CsvMode::ExactData {
            notes.push(Note::plain(
                "export.note.exactData",
                "Exact data for software. Text is written exactly as stored, including text that starts like a spreadsheet formula, so do not open this file in a spreadsheet; use the spreadsheet-safe CSV for that.",
            ));
        }
        if format == Format::Csv && csv.locale == CsvLocale::Locale {
            notes.push(Note::plain(
                "export.note.localeSeparators",
                "Fields are separated by semicolons and the decimal mark is a comma.",
            ));
        }
        if (flat || markup) && table.columns().iter().any(|c| c.unit().is_some()) {
            notes.push(Note::plain(
                "export.note.unitsInBrackets",
                "Units are shown in square brackets after each column name.",
            ));
        }
        if self.stats.approx > 0 {
            if flat {
                notes.push(Writer::locations(
                    "export.note.approxAt",
                    "export.note.approxAtMore",
                    "Approximate values",
                    &self.stats.approx_at,
                    self.stats.approx,
                ));
            } else if markup {
                let n = self.stats.approx.to_string();
                notes.push(Note {
                    key: "export.note.approxMarked",
                    text: format!("Approximate values are marked with \u{2248} ({n})."),
                    params: vec![("count", n)],
                });
            }
        }
        if self.stats.failed > 0 {
            notes.push(Writer::locations(
                "export.note.failedAt",
                "export.note.failedAtMore",
                "Failed values (row kept, value missing)",
                &self.stats.failed_at,
                self.stats.failed,
            ));
        }
        notes
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Column;
    use crate::request::ExportOptions;
    use crate::scope::Scope;

    fn table() -> ExportTable {
        ExportTable::new(
            None,
            vec![Column::new("n", None)],
            vec![vec![Cell::Text("x".repeat(100))]; 10],
            vec![],
        )
        .unwrap()
    }

    #[test]
    fn output_cap_refuses_while_writing() {
        let t = table();
        let safe = CsvSettings {
            mode: CsvMode::SpreadsheetSafe,
            locale: CsvLocale::Canonical,
        };
        let mut w = Writer::new(500);
        assert_eq!(
            w.csv(&t, safe),
            Err(ExportError::too_large(Limit::OutputBytes))
        );
        assert!(w.out.len() <= 500);
        let mut w = Writer::new(2000);
        assert!(w.csv(&t, safe).is_ok());
        let req = ExportRequest::new(
            "p",
            "sha256:2222222222222222222222222222222222222222222222222222222222222222",
            Scope::project(),
            Format::Json,
            ExportOptions::default(),
        )
        .unwrap();
        let mut w = Writer::new(300);
        assert_eq!(
            w.json(&req, &t),
            Err(ExportError::too_large(Limit::OutputBytes))
        );
        assert!(w.out.len() <= 300);
        let mut w = Writer::new(300);
        assert_eq!(
            w.jsonl(&req, &t),
            Err(ExportError::too_large(Limit::OutputBytes))
        );
    }

    #[test]
    fn one_wide_json_row_is_refused_cell_by_cell() {
        // Four 100-byte cells; a cap of 450 must stop inside the row, not after building it.
        let t = ExportTable::new(
            None,
            (0..4).map(|i| Column::new(format!("c{i}"), None)).collect(),
            vec![vec![Cell::Text("y".repeat(100)); 4]],
            vec![],
        )
        .unwrap();
        let mut w = Writer::new(10_000);
        let mut probe = Writer::new(10_000);
        probe.row_array(&t.rows()[0]).unwrap();
        w.cap = probe.out.len() - 1;
        assert_eq!(
            w.row_array(&t.rows()[0]),
            Err(ExportError::too_large(Limit::OutputBytes))
        );
        assert!(w.out.len() < probe.out.len());
    }
}

// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The typed table every writer reads.
//!
//! Wire shape (all keys required unless marked optional, unknown keys refused):
//!
//! ```json
//! {
//!   "title": "optional text",
//!   "columns": [{"name": "Speed", "unit": "m/s"}],
//!   "rows": [[{"kind": "number", "value": "-5"}]],
//!   "warnings": ["optional text"]
//! }
//! ```
//!
//! Cell kinds: `number` (exact decimal string), `exact` (an exact expression such as `1/3`,
//! exported as text), `text`, `null` (value `null`), `approx` (a decimal string for a value
//! that is only approximate, with a short `provenance` label such as `binary64`), and `failed`
//! (value `null`, with a `reason` code such as `domain_error`: a sweep point or calculation that
//! failed keeps its row and says why, A4-051).
//!
//! `value` must be a JSON string or `null`; arrays, objects, numbers and booleans are refused
//! at their first byte. Rows, columns and cells are counted while the JSON is read, so an
//! oversized table is refused before it is built in memory.

use crate::canon::Json;
use crate::decimal::Decimal;
use crate::error::{ExportError, Limit};
use crate::limits;

/// One column header.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Column {
    name: String,
    unit: Option<String>,
}

impl Column {
    /// A column; limits are checked when the table is built.
    pub fn new(name: impl Into<String>, unit: Option<String>) -> Column {
        Column {
            name: name.into(),
            unit,
        }
    }

    /// Column name as given.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// Unit label as given.
    pub fn unit(&self) -> Option<&str> {
        self.unit.as_deref()
    }

    /// Header text for flat formats: the name, then the unit in square brackets when present.
    pub fn header_text(&self) -> String {
        match &self.unit {
            Some(u) => format!("{} [{}]", self.name, u),
            None => self.name.clone(),
        }
    }
}

/// One typed cell.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Cell {
    /// An exact decimal number.
    Number(Decimal),
    /// An exact symbolic value (for example `1/3` or `sqrt(2)`); exported as text.
    Exact(String),
    /// Plain text.
    Text(String),
    /// No value.
    Null,
    /// An approximate value, kept apart from exact numbers so its label survives export.
    Approx { value: Decimal, provenance: String },
    /// No value because the calculation for this cell failed; `reason` is a short machine code
    /// (`[a-z0-9_]{1,64}`) such as `domain_error`. The row is kept and labelled, never dropped.
    Failed { reason: String },
}

/// `^[a-z0-9_]{1,64}$`, the shape of failure codes and provenance-free machine labels.
pub fn is_code(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

impl Cell {
    /// Canonical JSON form (`{"kind":...,"value":...}`, plus `provenance` for approximations).
    pub fn to_json(&self) -> Json {
        match self {
            Cell::Number(d) => Json::object([
                ("kind", Json::str("number")),
                ("value", Json::str(d.as_str())),
            ]),
            Cell::Exact(s) => Json::object([("kind", Json::str("exact")), ("value", Json::str(s))]),
            Cell::Text(s) => Json::object([("kind", Json::str("text")), ("value", Json::str(s))]),
            Cell::Null => Json::object([("kind", Json::str("null")), ("value", Json::Null)]),
            Cell::Approx { value, provenance } => Json::object([
                ("kind", Json::str("approx")),
                ("value", Json::str(value.as_str())),
                ("provenance", Json::str(provenance)),
            ]),
            Cell::Failed { reason } => Json::object([
                ("kind", Json::str("failed")),
                ("value", Json::Null),
                ("reason", Json::str(reason)),
            ]),
        }
    }
}

/// A validated table: every limit has already been checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportTable {
    title: Option<String>,
    columns: Vec<Column>,
    rows: Vec<Vec<Cell>>,
    warnings: Vec<String>,
}

impl ExportTable {
    /// Build and validate a table.
    pub fn new(
        title: Option<String>,
        columns: Vec<Column>,
        rows: Vec<Vec<Cell>>,
        warnings: Vec<String>,
    ) -> Result<ExportTable, ExportError> {
        let table = ExportTable {
            title,
            columns,
            rows,
            warnings,
        };
        table.validate()?;
        Ok(table)
    }

    /// Parse and validate the wire shape. The byte cap is checked before parsing; rows, columns
    /// and cells are counted while parsing.
    pub fn from_json(json: &str) -> Result<ExportTable, ExportError> {
        if json.len() > limits::MAX_TABLE_JSON_BYTES {
            return Err(ExportError::too_large(Limit::TableJsonBytes));
        }
        let parsed = crate::parse::table(json)?;
        ExportTable::new(parsed.title, parsed.columns, parsed.rows, parsed.warnings)
    }

    fn validate(&self) -> Result<(), ExportError> {
        if self.columns.is_empty() {
            return Err(ExportError::invalid("columns", "at_least_one_column"));
        }
        if self.columns.len() > limits::MAX_COLUMNS {
            return Err(ExportError::too_large(Limit::Columns));
        }
        if self.rows.len() > limits::MAX_ROWS {
            return Err(ExportError::too_large(Limit::Rows));
        }
        let cells = self.rows.len().saturating_mul(self.columns.len());
        if cells > limits::MAX_CELLS {
            return Err(ExportError::too_large(Limit::Cells));
        }
        if let Some(t) = &self.title {
            if t.len() > limits::MAX_TITLE_BYTES {
                return Err(ExportError::too_large(Limit::TitleBytes));
            }
        }
        for (i, col) in self.columns.iter().enumerate() {
            if col.name.len() > limits::MAX_COLUMN_NAME_BYTES {
                return Err(ExportError::too_large(Limit::ColumnNameBytes));
            }
            if let Some(u) = &col.unit {
                if u.len() > limits::MAX_UNIT_BYTES {
                    return Err(ExportError::too_large(Limit::UnitBytes));
                }
                if u.is_empty() {
                    return Err(ExportError::invalid(
                        format!("columns[{i}].unit"),
                        "empty_unit",
                    ));
                }
            }
        }
        if self.warnings.len() > limits::MAX_WARNINGS {
            return Err(ExportError::too_large(Limit::Warnings));
        }
        if self
            .warnings
            .iter()
            .any(|w| w.len() > limits::MAX_WARNING_BYTES)
        {
            return Err(ExportError::too_large(Limit::WarningBytes));
        }
        for (r, row) in self.rows.iter().enumerate() {
            if row.len() != self.columns.len() {
                return Err(ExportError::invalid(
                    format!("rows[{r}]"),
                    "row_width_differs_from_columns",
                ));
            }
            for cell in row {
                match cell {
                    Cell::Text(s) | Cell::Exact(s) if s.len() > limits::MAX_TEXT_BYTES => {
                        return Err(ExportError::too_large(Limit::TextBytes));
                    }
                    Cell::Approx { provenance, .. }
                        if provenance.is_empty()
                            || provenance.len() > limits::MAX_PROVENANCE_BYTES =>
                    {
                        return Err(if provenance.is_empty() {
                            ExportError::invalid(format!("rows[{r}]"), "empty_provenance")
                        } else {
                            ExportError::too_large(Limit::ProvenanceBytes)
                        });
                    }
                    Cell::Failed { reason } if !is_code(reason) => {
                        return Err(ExportError::invalid(
                            format!("rows[{r}]"),
                            "failure_reason_must_be_a_code",
                        ));
                    }
                    _ => {}
                }
            }
        }
        Ok(())
    }

    /// Title as given.
    pub fn title(&self) -> Option<&str> {
        self.title.as_deref()
    }

    /// Columns in order.
    pub fn columns(&self) -> &[Column] {
        &self.columns
    }

    /// Data rows in order (each the same width as `columns`).
    pub fn rows(&self) -> &[Vec<Cell>] {
        &self.rows
    }

    /// Warnings as given (already in the person's language; this crate adds none).
    pub fn warnings(&self) -> &[String] {
        &self.warnings
    }

    /// Cells of each kind, for the manifest.
    pub fn kind_counts(&self) -> KindCounts {
        let mut k = KindCounts::default();
        for cell in self.rows.iter().flatten() {
            match cell {
                Cell::Number(_) => k.number += 1,
                Cell::Exact(_) => k.exact += 1,
                Cell::Text(_) => k.text += 1,
                Cell::Null => k.null += 1,
                Cell::Approx { .. } => k.approximate += 1,
                Cell::Failed { .. } => k.failed += 1,
            }
        }
        k
    }
}

/// How many cells of each kind a table holds.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct KindCounts {
    pub number: usize,
    pub exact: usize,
    pub text: usize,
    pub null: usize,
    pub approximate: usize,
    pub failed: usize,
}

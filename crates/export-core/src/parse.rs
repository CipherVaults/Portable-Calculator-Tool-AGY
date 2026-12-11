// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Streaming reader for the table wire shape (see [`crate::model`]).
//!
//! Hand-written serde visitors instead of derived structs, so that:
//! - rows, columns, cells and warnings are counted while the JSON is read, and an oversized
//!   table is refused before it is built;
//! - a cell `value` must be a string or `null`: an array or object is refused at its first
//!   byte instead of being built and then rejected;
//! - only the documented object form is accepted (serde's derive would also accept arrays);
//! - errors carry this crate's field paths, never user text.

use std::cell::{Cell as StdCell, RefCell};
use std::fmt;

use serde::de::{self, DeserializeSeed, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};

use crate::decimal::Decimal;
use crate::error::{ExportError, Limit};
use crate::limits;
use crate::model::{is_code, Cell, Column};

pub(crate) struct ParsedTable {
    pub title: Option<String>,
    pub columns: Vec<Column>,
    pub rows: Vec<Vec<Cell>>,
    pub warnings: Vec<String>,
}

#[derive(Default)]
struct Ctx {
    err: RefCell<Option<ExportError>>,
    cells: StdCell<usize>,
}

impl Ctx {
    /// Record why the export is refused and stop the parser.
    fn fail<E: de::Error>(&self, e: ExportError) -> E {
        let mut slot = self.err.borrow_mut();
        if slot.is_none() {
            *slot = Some(e);
        }
        E::custom("export_refused")
    }
}

/// Parse a table, counting limits as it goes.
pub(crate) fn table(json: &str) -> Result<ParsedTable, ExportError> {
    let ctx = Ctx::default();
    let mut de = serde_json::Deserializer::from_str(json);
    let result = TableSeed(&ctx)
        .deserialize(&mut de)
        .and_then(|t| de.end().map(|()| t));
    match result {
        Ok(t) => Ok(t),
        Err(_) => Err(ctx
            .err
            .take()
            .unwrap_or_else(|| ExportError::invalid("table", "malformed_or_unexpected_json"))),
    }
}

// ---------------------------------------------------------------------------- table

struct TableSeed<'a>(&'a Ctx);

impl<'de> DeserializeSeed<'de> for TableSeed<'_> {
    type Value = ParsedTable;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<ParsedTable, D::Error> {
        d.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for TableSeed<'_> {
    type Value = ParsedTable;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a table object")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<ParsedTable, A::Error> {
        let ctx = self.0;
        let mut title: Option<Option<String>> = None;
        let mut columns: Option<Vec<Column>> = None;
        let mut rows: Option<Vec<Vec<Cell>>> = None;
        let mut warnings: Option<Vec<String>> = None;
        while let Some(key) = map.next_key::<String>()? {
            let dup = |present: bool| {
                if present {
                    Err(ctx.fail(ExportError::invalid("table", "duplicate_field")))
                } else {
                    Ok(())
                }
            };
            match key.as_str() {
                "title" => {
                    dup(title.is_some())?;
                    title = Some(map.next_value::<Option<String>>()?);
                }
                "columns" => {
                    dup(columns.is_some())?;
                    columns = Some(map.next_value_seed(ColumnsSeed(ctx))?);
                }
                "rows" => {
                    dup(rows.is_some())?;
                    rows = Some(map.next_value_seed(RowsSeed(ctx))?);
                }
                "warnings" => {
                    dup(warnings.is_some())?;
                    warnings = Some(map.next_value_seed(WarningsSeed(ctx))?);
                }
                _ => return Err(ctx.fail(ExportError::invalid("table", "unknown_field"))),
            }
        }
        let columns =
            columns.ok_or_else(|| ctx.fail(ExportError::invalid("columns", "missing_field")))?;
        let rows = rows.ok_or_else(|| ctx.fail(ExportError::invalid("rows", "missing_field")))?;
        Ok(ParsedTable {
            title: title.flatten(),
            columns,
            rows,
            warnings: warnings.unwrap_or_default(),
        })
    }
}

// ---------------------------------------------------------------------------- columns

struct ColumnsSeed<'a>(&'a Ctx);

impl<'de> DeserializeSeed<'de> for ColumnsSeed<'_> {
    type Value = Vec<Column>;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Vec<Column>, D::Error> {
        d.deserialize_seq(self)
    }
}

impl<'de> Visitor<'de> for ColumnsSeed<'_> {
    type Value = Vec<Column>;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an array of columns")
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Vec<Column>, A::Error> {
        let mut out = Vec::new();
        while let Some(col) = seq.next_element_seed(ColumnSeed(self.0, out.len()))? {
            out.push(col);
            if out.len() > limits::MAX_COLUMNS {
                return Err(self.0.fail(ExportError::too_large(Limit::Columns)));
            }
        }
        Ok(out)
    }
}

struct ColumnSeed<'a>(&'a Ctx, usize);

impl<'de> DeserializeSeed<'de> for ColumnSeed<'_> {
    type Value = Column;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Column, D::Error> {
        d.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for ColumnSeed<'_> {
    type Value = Column;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a column object")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Column, A::Error> {
        let (ctx, i) = (self.0, self.1);
        let at = || format!("columns[{i}]");
        let mut name: Option<String> = None;
        let mut unit: Option<Option<String>> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "name" if name.is_none() => name = Some(map.next_value()?),
                "unit" if unit.is_none() => unit = Some(map.next_value()?),
                "name" | "unit" => {
                    return Err(ctx.fail(ExportError::invalid(at(), "duplicate_field")))
                }
                _ => return Err(ctx.fail(ExportError::invalid(at(), "unknown_field"))),
            }
        }
        let name = name.ok_or_else(|| ctx.fail(ExportError::invalid(at(), "missing_field")))?;
        Ok(Column::new(name, unit.flatten()))
    }
}

// ---------------------------------------------------------------------------- rows

struct RowsSeed<'a>(&'a Ctx);

impl<'de> DeserializeSeed<'de> for RowsSeed<'_> {
    type Value = Vec<Vec<Cell>>;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Vec<Vec<Cell>>, D::Error> {
        d.deserialize_seq(self)
    }
}

impl<'de> Visitor<'de> for RowsSeed<'_> {
    type Value = Vec<Vec<Cell>>;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an array of rows")
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Vec<Vec<Cell>>, A::Error> {
        let mut out = Vec::new();
        while let Some(row) = seq.next_element_seed(RowSeed(self.0, out.len()))? {
            out.push(row);
            if out.len() > limits::MAX_ROWS {
                return Err(self.0.fail(ExportError::too_large(Limit::Rows)));
            }
        }
        Ok(out)
    }
}

struct RowSeed<'a>(&'a Ctx, usize);

impl<'de> DeserializeSeed<'de> for RowSeed<'_> {
    type Value = Vec<Cell>;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Vec<Cell>, D::Error> {
        d.deserialize_seq(self)
    }
}

impl<'de> Visitor<'de> for RowSeed<'_> {
    type Value = Vec<Cell>;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an array of cells")
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Vec<Cell>, A::Error> {
        let ctx = self.0;
        let mut out = Vec::new();
        while let Some(cell) = seq.next_element_seed(CellSeed(ctx, self.1, out.len()))? {
            out.push(cell);
            if out.len() > limits::MAX_COLUMNS {
                return Err(ctx.fail(ExportError::too_large(Limit::Columns)));
            }
            let total = ctx.cells.get().saturating_add(1);
            ctx.cells.set(total);
            if total > limits::MAX_CELLS {
                return Err(ctx.fail(ExportError::too_large(Limit::Cells)));
            }
        }
        Ok(out)
    }
}

// ---------------------------------------------------------------------------- cells

struct CellSeed<'a>(&'a Ctx, usize, usize);

impl<'de> DeserializeSeed<'de> for CellSeed<'_> {
    type Value = Cell;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Cell, D::Error> {
        d.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for CellSeed<'_> {
    type Value = Cell;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a cell object")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Cell, A::Error> {
        let (ctx, r, c) = (self.0, self.1, self.2);
        let at = || format!("rows[{r}][{c}]");
        let mut kind: Option<String> = None;
        let mut value: Option<Option<String>> = None;
        let mut provenance: Option<String> = None;
        let mut reason: Option<String> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "kind" if kind.is_none() => kind = Some(map.next_value()?),
                "value" if value.is_none() => {
                    value = Some(map.next_value_seed(ValueSeed(ctx, r, c))?)
                }
                "provenance" if provenance.is_none() => provenance = Some(map.next_value()?),
                "reason" if reason.is_none() => reason = Some(map.next_value()?),
                "kind" | "value" | "provenance" | "reason" => {
                    return Err(ctx.fail(ExportError::invalid(at(), "duplicate_field")))
                }
                _ => return Err(ctx.fail(ExportError::invalid(at(), "unknown_field"))),
            }
        }
        let kind = kind.ok_or_else(|| ctx.fail(ExportError::invalid(at(), "missing_kind")))?;
        let value = value.ok_or_else(|| ctx.fail(ExportError::invalid(at(), "missing_value")))?;
        to_cell(&kind, value, provenance, reason, r, c).map_err(|e| ctx.fail(e))
    }
}

fn to_cell(
    kind: &str,
    value: Option<String>,
    provenance: Option<String>,
    reason: Option<String>,
    r: usize,
    c: usize,
) -> Result<Cell, ExportError> {
    let at = || format!("rows[{r}][{c}]");
    if provenance.is_some() && kind != "approx" {
        return Err(ExportError::invalid(at(), "provenance_only_for_approx"));
    }
    if reason.is_some() && kind != "failed" {
        return Err(ExportError::invalid(at(), "reason_only_for_failed"));
    }
    let text =
        |v: Option<String>| v.ok_or_else(|| ExportError::invalid(at(), "value_must_be_a_string"));
    let number = |v: Option<String>| -> Result<Decimal, ExportError> {
        let s = v.ok_or_else(|| ExportError::invalid(at(), "value_must_be_a_string"))?;
        if s.len() > limits::MAX_NUMBER_BYTES {
            return Err(ExportError::too_large(Limit::NumberBytes));
        }
        Decimal::parse(&s).map_err(|e| ExportError::invalid(at(), e.reason()))
    };
    match kind {
        "number" => Ok(Cell::Number(number(value)?)),
        "exact" => Ok(Cell::Exact(text(value)?)),
        "text" => Ok(Cell::Text(text(value)?)),
        "null" => match value {
            None => Ok(Cell::Null),
            Some(_) => Err(ExportError::invalid(at(), "null_cell_value_must_be_null")),
        },
        "approx" => {
            let provenance =
                provenance.ok_or_else(|| ExportError::invalid(at(), "approx_needs_provenance"))?;
            Ok(Cell::Approx {
                value: number(value)?,
                provenance,
            })
        }
        "failed" => {
            if value.is_some() {
                return Err(ExportError::invalid(at(), "failed_cell_value_must_be_null"));
            }
            let reason = reason.ok_or_else(|| ExportError::invalid(at(), "failed_needs_reason"))?;
            if !is_code(&reason) {
                return Err(ExportError::invalid(at(), "failure_reason_must_be_a_code"));
            }
            Ok(Cell::Failed { reason })
        }
        _ => Err(ExportError::invalid(at(), "unknown_cell_kind")),
    }
}

/// A cell value: a string or `null`. Anything else is refused at its first byte.
struct ValueSeed<'a>(&'a Ctx, usize, usize);

impl ValueSeed<'_> {
    fn refuse<E: de::Error>(&self, reason: &'static str) -> E {
        self.0.fail(ExportError::invalid(
            format!("rows[{}][{}]", self.1, self.2),
            reason,
        ))
    }
}

impl<'de> DeserializeSeed<'de> for ValueSeed<'_> {
    type Value = Option<String>;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Option<String>, D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for ValueSeed<'_> {
    type Value = Option<String>;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a string or null")
    }
    fn visit_str<E: de::Error>(self, v: &str) -> Result<Option<String>, E> {
        self.visit_string(v.to_string())
    }
    fn visit_string<E: de::Error>(self, v: String) -> Result<Option<String>, E> {
        if v.len() > limits::MAX_TEXT_BYTES {
            return Err(self.0.fail(ExportError::too_large(Limit::TextBytes)));
        }
        Ok(Some(v))
    }
    fn visit_unit<E: de::Error>(self) -> Result<Option<String>, E> {
        Ok(None)
    }
    fn visit_none<E: de::Error>(self) -> Result<Option<String>, E> {
        Ok(None)
    }
    // A JSON number would already have passed through binary64; refuse it so no digit can be
    // lost before the export starts.
    fn visit_i64<E: de::Error>(self, _: i64) -> Result<Option<String>, E> {
        Err(self.refuse("numbers_must_be_decimal_strings"))
    }
    fn visit_u64<E: de::Error>(self, _: u64) -> Result<Option<String>, E> {
        Err(self.refuse("numbers_must_be_decimal_strings"))
    }
    fn visit_f64<E: de::Error>(self, _: f64) -> Result<Option<String>, E> {
        Err(self.refuse("numbers_must_be_decimal_strings"))
    }
    fn visit_bool<E: de::Error>(self, _: bool) -> Result<Option<String>, E> {
        Err(self.refuse("value_must_be_a_string_or_null"))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, _: A) -> Result<Option<String>, A::Error> {
        Err(self.refuse("value_must_be_a_string_or_null"))
    }
    fn visit_map<A: MapAccess<'de>>(self, _: A) -> Result<Option<String>, A::Error> {
        Err(self.refuse("value_must_be_a_string_or_null"))
    }
}

// ---------------------------------------------------------------------------- warnings

struct WarningsSeed<'a>(&'a Ctx);

impl<'de> DeserializeSeed<'de> for WarningsSeed<'_> {
    type Value = Vec<String>;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Vec<String>, D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for WarningsSeed<'_> {
    type Value = Vec<String>;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an array of warnings or null")
    }
    fn visit_unit<E: de::Error>(self) -> Result<Vec<String>, E> {
        Ok(Vec::new())
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Vec<String>, A::Error> {
        let mut out = Vec::new();
        while let Some(w) = seq.next_element::<String>()? {
            if w.len() > limits::MAX_WARNING_BYTES {
                return Err(self.0.fail(ExportError::too_large(Limit::WarningBytes)));
            }
            out.push(w);
            if out.len() > limits::MAX_WARNINGS {
                return Err(self.0.fail(ExportError::too_large(Limit::Warnings)));
            }
        }
        Ok(out)
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Vec<String>, A::Error> {
        // Drain nothing: refuse objects outright.
        let _ = map.next_key::<IgnoredAny>();
        Err(self
            .0
            .fail(ExportError::invalid("warnings", "must_be_an_array_of_text")))
    }
}

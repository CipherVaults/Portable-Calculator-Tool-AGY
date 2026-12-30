//! Sparse, transactional worksheet recalculation with stable row-major results.
#![forbid(unsafe_code)]

use crate::assurance::Assurance;
use crate::formula::{self, invalid, Context, Expr, Result};
use calc_num::{AngleUnit, Dec};
use core::cell::Cell as StdCell;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_CELLS: usize = 2048;
const MAX_EDGES: usize = 32_768;
const MAX_WORK_BUDGET: usize = 131_072;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Address(u16, u8);

impl Address {
    fn parse(raw: &str) -> Result<Self> {
        let s = raw.strip_prefix('$').unwrap_or(raw).as_bytes();
        let Some((&col, row)) = s.split_first() else {
            return Err(invalid("Missing cell address."));
        };
        let digits = row.strip_prefix(b"$").unwrap_or(row);
        if !col.is_ascii_alphabetic()
            || digits.is_empty()
            || digits.len() > 3
            || digits[0] == b'0'
            || !digits.iter().all(u8::is_ascii_digit)
        {
            return Err(invalid("Cell addresses must be within A1 through Z999."));
        }
        let n = digits
            .iter()
            .fold(0u16, |v, b| v * 10 + u16::from(b - b'0'));
        Ok(Self(n, col.to_ascii_uppercase() - b'A'))
    }
    fn label(self) -> String {
        format!("{}{}", char::from(b'A' + self.1), self.0)
    }
}

fn range(first: &str, last: &str) -> Result<impl Iterator<Item = Address>> {
    let (a, b) = (Address::parse(first)?, Address::parse(last)?);
    let (r0, r1) = (a.0.min(b.0), a.0.max(b.0));
    let (c0, c1) = (a.1.min(b.1), a.1.max(b.1));
    if usize::from(r1 - r0 + 1) * usize::from(c1 - c0 + 1) > MAX_EDGES {
        return Err(invalid("Range exceeds the worksheet dependency budget."));
    }
    Ok((r0..=r1).flat_map(move |r| (c0..=c1).map(move |c| Address(r, c))))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cell {
    address: String,
    source: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    address: String,
    #[serde(deserialize_with = "Option::deserialize")]
    source_or_null: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Fill {
    from: String,
    top_left: String,
    bottom_right: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SortSpec {
    // A1 notation, e.g. "A2:C9". The key column is an absolute letter inside the range.
    #[serde(default)]
    pub range: String,
    #[serde(default)]
    pub column: String,
    #[serde(default = "ascending")]
    pub ascending: bool,
}

fn ascending() -> bool {
    true
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    version: u32,
    revision: u32,
    cells: Vec<Cell>,
    #[serde(default)]
    edits: Vec<Edit>,
    fill: Option<Fill>,
    #[serde(default)]
    angle_unit: AngleUnit,
    #[serde(default)]
    pub bindings: BTreeMap<String, Dec>,
    #[serde(default)]
    pub sort: Option<SortSpec>,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(untagged)]
pub enum Value {
    Number(Dec),
    Boolean(bool),
    Text(String),
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct OutputCell {
    address: String,
    source: String,
    value: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cause: Option<FormulaCause>,
}

/// Retain the original error category for clients that only use `error`.
/// A cell address is present only when evaluating that reference failed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct FormulaCause {
    code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    address: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Output {
    revision: u32,
    changed: Vec<String>,
    cells: Vec<OutputCell>,
    cycles: Vec<String>,
    // Each destination takes the given zero-based offset within the original
    // selection. A single row moves columns, otherwise whole row slices move.
    #[serde(rename = "sortedFrom", skip_serializing_if = "Option::is_none")]
    sorted_from: Option<Vec<u16>>,
    #[serde(flatten)]
    pub assurance: Assurance,
}

#[derive(Default)]
struct Formula {
    expression: Option<Expr>,
    dependencies: BTreeSet<Address>,
    invalid: bool,
}

type Grid = BTreeMap<Address, String>;
type Results = BTreeMap<Address, OutputCell>;

struct ConstContext<'a> {
    angle: AngleUnit,
    bindings: &'a BTreeMap<String, Dec>,
}

impl Context for ConstContext<'_> {
    fn angle(&self) -> AngleUnit {
        self.angle
    }
    fn name(&self, name: &str) -> Result<Dec> {
        self.bindings
            .get(name)
            .copied()
            .ok_or_else(|| invalid("Not a bare constant expression."))
    }
    fn call(&self, _: &str, _: &[Expr]) -> Result<Dec> {
        Err(invalid("Not a bare constant function."))
    }
}

struct Cells<'a> {
    results: &'a Results,
    bindings: &'a BTreeMap<String, Dec>,
    angle: AngleUnit,
    budget: &'a StdCell<usize>,
    // The static dependency list includes unused IF branches. Record the
    // reference when it is actually read, without scanning the graph again.
    failed_read: StdCell<Option<(&'static str, Address)>>,
}

impl Cells<'_> {
    fn charge(&self, units: usize) -> Result<()> {
        let rem = self.budget.get();
        if units > rem {
            return Err(invalid("Worksheet evaluation budget exceeded."));
        }
        self.budget.set(rem - units);
        Ok(())
    }

    fn value(&self, address: Address) -> Result<Option<&Value>> {
        self.charge(1)?;
        match self.results.get(&address) {
            Some(cell) if cell.error.is_some() => {
                self.failed_read.set(Some(("dependency_error", address)));
                Err(invalid("Referenced cell contains an error."))
            }
            Some(cell) => Ok(cell.value.as_ref()),
            None => Ok(None),
        }
    }
}

impl Context for Cells<'_> {
    fn angle(&self) -> AngleUnit {
        self.angle
    }
    fn name(&self, name: &str) -> Result<Dec> {
        if let Some(&n) = self.bindings.get(name) {
            return Ok(n);
        }
        let address = Address::parse(name)?;
        match self.value(address)? {
            None => Ok(Dec::ZERO),
            Some(Value::Number(n)) => Ok(*n),
            Some(Value::Boolean(b)) => Ok(Dec::from_i64(i64::from(*b))),
            Some(Value::Text(_)) => {
                self.failed_read.set(Some(("text_operand", address)));
                Err(invalid("Arithmetic requires a numeric cell."))
            }
        }
    }
    fn call(&self, name: &str, args: &[Expr]) -> Result<Dec> {
        self.charge(1)?;
        if let ("CELLIF", [condition, yes, no]) = (name, args) {
            return if condition.evaluate(self)?.is_zero() {
                no
            } else {
                yes
            }
            .evaluate(self);
        }
        if let ("GRAB", [Expr::Name(address)]) = (name, args) {
            return self.name(address);
        }
        let mut vals = Vec::new();
        for arg in args {
            let mut add = |adr| -> Result<()> {
                if let Some(Value::Number(n)) = self.value(adr)? {
                    vals.push(*n);
                }
                Ok(())
            };
            match arg {
                Expr::Range(a, b) => {
                    for adr in range(a, b)? {
                        add(adr)?;
                    }
                }
                Expr::Name(a) if Address::parse(a).is_ok() => add(Address::parse(a)?)?,
                other => vals.push(other.evaluate(self)?),
            }
        }
        let n = Dec::from_u64(vals.len() as u64);
        if name == "COUNT" {
            return Ok(n);
        }
        if matches!(name, "CELLPROD" | "PRODUCT") {
            return vals.iter().try_fold(Dec::ONE, |acc, &val| acc.mul(val));
        }
        if matches!(name, "MEDIAN" | "CELLMEDIAN") {
            if vals.is_empty() {
                return Err(invalid("MEDIAN requires a number."));
            }
            vals.sort();
            let mid = vals.len() / 2;
            return if vals.len() % 2 == 1 {
                Ok(vals[mid])
            } else {
                vals[mid - 1].add(vals[mid])?.mul(Dec::HALF)
            };
        }
        let sum = vals.iter().try_fold(Dec::ZERO, |s, &v| s.add(v))?;
        match name {
            "SUM" | "CELLSUM" => Ok(sum),
            "MEAN" | "CELLMEAN" | "AVG" | "AVERAGE" => sum.div(n),
            "MIN" | "CELLMIN" => vals
                .into_iter()
                .min()
                .ok_or_else(|| invalid("MIN requires a number.")),
            "MAX" | "CELLMAX" => vals
                .into_iter()
                .max()
                .ok_or_else(|| invalid("MAX requires a number.")),
            "STDEV" | "STDEVP" => {
                let mean = sum.div(n)?;
                let ss = vals.iter().try_fold(Dec::ZERO, |s, &x| {
                    let d = x.sub(mean)?;
                    s.add(d.mul(d)?)
                })?;
                ss.div(if name == "STDEV" { n.sub(Dec::ONE)? } else { n })?
                    .sqrt()
            }
            _ => Err(invalid("Unknown worksheet function.")),
        }
    }
}

fn inspect(
    source: &str,
    remaining: &mut usize,
    bindings: &BTreeMap<String, Dec>,
) -> Result<Formula> {
    let Some(raw) = source.strip_prefix('=') else {
        return Ok(Formula::default());
    };
    let Ok(expression) = formula::parse_with(raw, true, &|name| {
        matches!(name, "PI" | "TRUE" | "FALSE")
            || bindings.contains_key(name)
            || (name.as_bytes().last().is_some_and(u8::is_ascii_digit)
                && Address::parse(name).is_ok())
    }) else {
        return Ok(Formula {
            invalid: true,
            ..Formula::default()
        });
    };
    let mut dependencies = BTreeSet::new();
    let mut charge = |adr: Address| -> Result<()> {
        if *remaining == 0 {
            return Err(invalid("Worksheet dependency budget exceeded."));
        }
        *remaining -= 1;
        dependencies.insert(adr);
        Ok(())
    };
    let mut bad = false;
    expression.visit(&mut |e| {
        match e {
            Expr::Name(n)
                if !matches!(n.as_str(), "TRUE" | "FALSE" | "PI") && !bindings.contains_key(n) =>
            {
                match Address::parse(n) {
                    Ok(adr) => charge(adr)?,
                    Err(_) => bad = true,
                }
            }
            Expr::Range(a, b) => {
                for adr in range(a, b)? {
                    charge(adr)?;
                }
            }
            _ => {}
        }
        Ok(())
    })?;
    Ok(Formula {
        expression: Some(expression),
        dependencies,
        invalid: bad,
    })
}

fn reaches_self(start: Address, formulas: &BTreeMap<Address, Formula>) -> bool {
    let mut seen = BTreeSet::new();
    let mut pending = vec![start];
    while let Some(adr) = pending.pop() {
        if !seen.insert(adr) {
            continue;
        }
        if let Some(f) = formulas.get(&adr) {
            for dep in &f.dependencies {
                if *dep == start {
                    return true;
                }
                if formulas.contains_key(dep) {
                    pending.push(*dep);
                }
            }
        }
    }
    false
}

/// Evaluate a non-formula entry: explicit `'` / `"` text markers, booleans, plain decimals,
/// or bare constant expressions committed as frozen numbers (e.g. `10+10` -> `20`,
/// `sin(30)` in `DEG` -> `0.5`).
fn commit_entry(
    source: &str,
    angle: AngleUnit,
    bindings: &BTreeMap<String, Dec>,
) -> (String, Value) {
    if let Some(s) = source.strip_prefix('\'') {
        return (source.to_owned(), Value::Text(s.to_owned()));
    }
    if let Some(rest) = source.strip_prefix('"') {
        let stripped = rest.strip_suffix('"').unwrap_or(rest);
        return (source.to_owned(), Value::Text(stripped.to_owned()));
    }
    let trimmed = source.trim();
    if trimmed.eq_ignore_ascii_case("true") {
        return (source.to_owned(), Value::Boolean(true));
    }
    if trimmed.eq_ignore_ascii_case("false") {
        return (source.to_owned(), Value::Boolean(false));
    }
    if let Ok(n) = Dec::parse(trimmed) {
        return (source.to_owned(), Value::Number(n));
    }
    if let Ok(expr) = formula::parse_with(trimmed, true, &|name| {
        matches!(name, "PI" | "TRUE" | "FALSE") || bindings.contains_key(name)
    }) {
        if let Ok(n) = expr.evaluate(&ConstContext { angle, bindings }) {
            return (n.to_canonical_string(), Value::Number(n));
        }
    }
    (source.to_owned(), Value::Text(source.to_owned()))
}

fn worksheet_value(expr: &Expr, cells: &Cells<'_>) -> Result<Value> {
    match expr {
        Expr::Name(s) if s == "TRUE" || s == "FALSE" => Ok(Value::Boolean(s == "TRUE")),
        Expr::Name(s) if s != "PI" && !cells.bindings.contains_key(s) => Ok(cells
            .value(Address::parse(s)?)?
            .cloned()
            .unwrap_or(Value::Number(Dec::ZERO))),
        Expr::Call(name, args) if matches!(name.as_str(), "IF" | "CELLIF") && args.len() == 3 => {
            if args[0].evaluate(cells)?.is_zero() {
                worksheet_value(&args[2], cells)
            } else {
                worksheet_value(&args[1], cells)
            }
        }
        Expr::Binary(b'=' | b'<' | b'>' | 1..=3, ..) => {
            Ok(Value::Boolean(!expr.evaluate(cells)?.is_zero()))
        }
        _ => Ok(Value::Number(expr.evaluate(cells)?)),
    }
}

fn translate(source: &str, from: Address, to: Address) -> Result<String> {
    if !source.starts_with('=') {
        return Ok(source.to_owned());
    }
    // Token boundaries prevent rewriting an exponent or a partial identifier.
    let bytes = source.as_bytes();
    let mut pos = 0;
    let mut start = 0;
    let mut out = String::new();
    while pos < bytes.len() {
        if bytes[pos].is_ascii_digit() || bytes[pos] == b'.' {
            pos = formula::number_end(bytes, pos);
            continue;
        }
        if !(bytes[pos].is_ascii_alphabetic() || matches!(bytes[pos], b'$' | b'_')) {
            pos += 1;
            continue;
        }
        let begin = pos;
        while pos < bytes.len()
            && (bytes[pos].is_ascii_alphanumeric() || matches!(bytes[pos], b'$' | b'_'))
        {
            pos += 1;
        }
        let token = &source[begin..pos];
        if let Ok(old) = Address::parse(token) {
            let fixed_col = token.starts_with('$');
            let fixed_row = token.trim_start_matches('$').contains('$');
            let row = i32::from(old.0)
                + if fixed_row {
                    0
                } else {
                    i32::from(to.0) - i32::from(from.0)
                };
            let col = i32::from(old.1)
                + if fixed_col {
                    0
                } else {
                    i32::from(to.1) - i32::from(from.1)
                };
            if !(1..=999).contains(&row) || !(0..26).contains(&col) {
                return Err(invalid("Filled formula references an out-of-bounds cell."));
            }
            out.push_str(&source[start..begin]);
            // Moving 2D2 one column to the right keeps the implied product
            // 2(E2). Writing 2E2 would silently turn it into the number 200.
            let column = char::from(b'A' + col as u8);
            let wrap = column == 'E'
                && !fixed_col
                && !fixed_row
                && matches!(out.as_bytes().last(), Some(b'0'..=b'9' | b'.'));
            if wrap {
                out.push('(');
            }
            if fixed_col {
                out.push('$');
            }
            out.push(column);
            if fixed_row {
                out.push('$');
            }
            out.push_str(&row.to_string());
            if wrap {
                out.push(')');
            }
            start = pos;
        }
    }
    out.push_str(&source[start..]);
    if out.len() > 1024 {
        return Err(invalid("Filled formula exceeds 1024 bytes."));
    }
    Ok(out)
}

fn evaluate_cell(
    adr: Address,
    source: &str,
    info: &Formula,
    out: &Results,
    angle: AngleUnit,
    budget: &StdCell<usize>,
    bindings: &BTreeMap<String, Dec>,
) -> Result<OutputCell> {
    if info.invalid {
        return Ok(OutputCell {
            address: adr.label(),
            source: source.to_owned(),
            value: None,
            error: Some("invalid_formula"),
            cause: None,
        });
    }
    if let Some(expr) = &info.expression {
        let cells = Cells {
            results: out,
            angle,
            budget,
            bindings,
            failed_read: StdCell::new(None),
        };
        let (value, error, cause) = match worksheet_value(expr, &cells) {
            Ok(v) => (Some(v), None, None),
            Err(calc_num::NumError::Domain(reason))
                if reason == "Worksheet evaluation budget exceeded." =>
            {
                return Err(invalid("Worksheet evaluation budget exceeded."));
            }
            Err(reason) => {
                let (code, address) = match cells.failed_read.get() {
                    Some((code, address)) => (code, Some(address.label())),
                    None => (reason.code(), None),
                };
                let category = if code == "dependency_error" {
                    "dependency_error"
                } else {
                    "formula_error"
                };
                (None, Some(category), Some(FormulaCause { code, address }))
            }
        };
        Ok(OutputCell {
            address: adr.label(),
            source: source.to_owned(),
            value,
            error,
            cause,
        })
    } else {
        let (committed_source, value) = commit_entry(source, angle, bindings);
        Ok(OutputCell {
            address: adr.label(),
            source: committed_source,
            value: Some(value),
            error: None,
            cause: None,
        })
    }
}

fn calculate(grid: &Grid, angle: AngleUnit, bindings: &BTreeMap<String, Dec>) -> Result<Results> {
    let mut remaining = MAX_EDGES;
    let formulas = grid
        .iter()
        .map(|(adr, s)| Ok((*adr, inspect(s, &mut remaining, bindings)?)))
        .collect::<Result<BTreeMap<_, _>>>()?;

    let mut in_degree: BTreeMap<Address, usize> = BTreeMap::new();
    let mut dependents: BTreeMap<Address, Vec<Address>> = BTreeMap::new();
    for (&adr, info) in &formulas {
        let mut count = 0usize;
        for &dep in &info.dependencies {
            if grid.contains_key(&dep) {
                count += 1;
                dependents.entry(dep).or_default().push(adr);
            }
        }
        in_degree.insert(adr, count);
    }

    let mut ready: BTreeSet<Address> = in_degree
        .iter()
        .filter_map(|(&adr, &deg)| (deg == 0).then_some(adr))
        .collect();
    let mut out = Results::new();
    let budget = StdCell::new(MAX_WORK_BUDGET);

    let drain_ready = |ready: &mut BTreeSet<Address>,
                       in_degree: &mut BTreeMap<Address, usize>,
                       out: &mut Results|
     -> Result<()> {
        while let Some(adr) = ready.pop_first() {
            if out.contains_key(&adr) {
                continue;
            }
            let Some(source) = grid.get(&adr) else {
                continue;
            };
            let Some(info) = formulas.get(&adr) else {
                continue;
            };
            let cell = evaluate_cell(adr, source, info, out, angle, &budget, bindings)?;
            out.insert(adr, cell);
            if let Some(deps) = dependents.get(&adr) {
                for &next in deps {
                    if let Some(deg) = in_degree.get_mut(&next) {
                        *deg = deg.saturating_sub(1);
                        if *deg == 0 && !out.contains_key(&next) {
                            ready.insert(next);
                        }
                    }
                }
            }
        }
        Ok(())
    };

    drain_ready(&mut ready, &mut in_degree, &mut out)?;

    if out.len() != grid.len() {
        let mut cycle_nodes = Vec::new();
        for (&adr, source) in grid {
            if !out.contains_key(&adr) && reaches_self(adr, &formulas) {
                out.insert(
                    adr,
                    OutputCell {
                        address: adr.label(),
                        source: source.clone(),
                        value: None,
                        error: Some("circular_reference"),
                        cause: None,
                    },
                );
                cycle_nodes.push(adr);
            }
        }
        for adr in cycle_nodes {
            if let Some(deps) = dependents.get(&adr) {
                for &next in deps {
                    if let Some(deg) = in_degree.get_mut(&next) {
                        *deg = deg.saturating_sub(1);
                        if *deg == 0 && !out.contains_key(&next) {
                            ready.insert(next);
                        }
                    }
                }
            }
        }
        drain_ready(&mut ready, &mut in_degree, &mut out)?;
        if out.len() != grid.len() {
            return Err(invalid("Worksheet could not be ordered."));
        }
    }

    Ok(out)
}

fn sort_grid(grid: &mut Grid, values: &Results, spec: &SortSpec) -> Result<Vec<u16>> {
    let (first, last) = spec
        .range
        .split_once(':')
        .ok_or_else(|| invalid("Use an A1:B2 sort range."))?;
    let (first, last) = (Address::parse(first)?, Address::parse(last)?);
    let (top, bottom) = (first.0.min(last.0), first.0.max(last.0));
    let (left, right) = (first.1.min(last.1), first.1.max(last.1));
    let [key] = spec.column.as_bytes() else {
        return Err(invalid("Use a key column within the sort range."));
    };
    if !(b'A' + left..=b'A' + right).contains(&key.to_ascii_uppercase()) {
        return Err(invalid("Use a key column within the sort range."));
    }
    let key_col = key.to_ascii_uppercase() - b'A';
    // A horizontal selection moves individual cells. A rectangle moves whole row slices.
    let horizontal = top == bottom;
    let mut keys: Vec<Address> = if horizontal {
        (left..=right).map(|c| Address(top, c)).collect()
    } else {
        (top..=bottom).map(|r| Address(r, key_col)).collect()
    };
    keys.sort_by(|a, b| {
        let value = |addr: &Address| values.get(addr).and_then(|c| c.value.as_ref());
        match (value(a), value(b)) {
            (Some(x), Some(y)) if spec.ascending => x.cmp(y),
            (Some(x), Some(y)) => y.cmp(x),
            (Some(_), None) => core::cmp::Ordering::Less,
            (None, Some(_)) => core::cmp::Ordering::Greater,
            (None, None) => core::cmp::Ordering::Equal,
        }
    });
    let mut moved = Grid::new();
    let mut sorted_from = Vec::with_capacity(keys.len());
    for (offset, key_cell) in keys.into_iter().enumerate() {
        // Clients use this exact order for metadata, including empty cells.
        sorted_from.push(if horizontal {
            u16::from(key_cell.1 - left)
        } else {
            key_cell.0 - top
        });
        let columns = if horizontal {
            key_cell.1..=key_cell.1
        } else {
            left..=right
        };
        for column in columns {
            let from = Address(key_cell.0, column);
            let to = if horizontal {
                Address(top, left + offset as u8)
            } else {
                Address(top + offset as u16, column)
            };
            if let Some(source) = grid.remove(&from) {
                moved.insert(to, translate(&source, from, to)?);
            }
        }
    }
    grid.append(&mut moved);
    Ok(sorted_from)
}

pub fn recalculate(req: Request) -> Result<Output> {
    if req.version != 1 || req.cells.len() > MAX_CELLS || req.edits.len() > MAX_CELLS {
        return Err(invalid("Unsupported worksheet version or size."));
    }
    let mut bindings = BTreeMap::new();
    for (name, value) in req.bindings {
        if name.len() != 1
            || !name.as_bytes()[0].is_ascii_alphabetic()
            || bindings.insert(name.to_ascii_uppercase(), value).is_some()
        {
            return Err(invalid(
                "Use distinct single-letter worksheet bindings A through Z.",
            ));
        }
    }
    let mut grid = Grid::new();
    for cell in req.cells {
        if cell.source.len() > 1024
            || grid
                .insert(Address::parse(&cell.address)?, cell.source)
                .is_some()
        {
            return Err(invalid("Duplicate or oversized worksheet cell."));
        }
    }
    let mut before = if req.edits.is_empty() && req.fill.is_none() {
        None
    } else {
        Some(calculate(&grid, req.angle_unit, &bindings)?)
    };
    let mut edits = BTreeSet::new();
    for edit in req.edits {
        let adr = Address::parse(&edit.address)?;
        if !edits.insert(adr) {
            return Err(invalid("Duplicate worksheet edit."));
        }
        if let Some(source) = edit.source_or_null.filter(|s| !s.is_empty()) {
            if source.len() > 1024 {
                return Err(invalid("Worksheet entry exceeds 1024 bytes."));
            }
            grid.insert(adr, source);
        } else {
            grid.remove(&adr);
        }
    }
    if let Some(fill) = req.fill {
        let from = Address::parse(&fill.from)?;
        let source = grid
            .get(&from)
            .cloned()
            .ok_or_else(|| invalid("Choose a populated source cell."))?;
        for (index, target) in range(&fill.top_left, &fill.bottom_right)?.enumerate() {
            if index >= MAX_CELLS {
                return Err(invalid("Fill exceeds the worksheet capacity."));
            }
            grid.insert(target, translate(&source, from, target)?);
        }
    }
    if grid.len() > MAX_CELLS {
        return Err(invalid("Too many populated cells."));
    }
    let mut result = calculate(&grid, req.angle_unit, &bindings)?;
    let mut sorted_from = None;
    if let Some(spec) = req.sort {
        sorted_from = Some(sort_grid(&mut grid, &result, &spec)?);
        before.get_or_insert(result);
        result = calculate(&grid, req.angle_unit, &bindings)?;
    }
    let mut changed = BTreeSet::new();
    if let Some(old) = before {
        for key in old.keys().chain(result.keys()) {
            if old.get(key) != result.get(key) {
                changed.insert(*key);
            }
        }
    }
    let cycles = result
        .values()
        .filter(|c| c.error == Some("circular_reference"))
        .map(|c| c.address.clone())
        .collect();
    Ok(Output {
        revision: req.revision,
        changed: changed.into_iter().map(Address::label).collect(),
        cells: result.into_values().collect(),
        cycles,
        sorted_from,
        assurance: Assurance::decimal(
            "worksheet_dependency_order",
            "Bounded cell references and real decimal formulas.",
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }

    fn cell(address: &str, source: &str) -> Cell {
        Cell {
            address: address.to_string(),
            source: source.to_string(),
        }
    }

    fn request(cells: Vec<Cell>) -> Request {
        Request {
            version: 1,
            revision: 1,
            cells,
            edits: vec![],
            fill: None,
            angle_unit: AngleUnit::Rad,
            sort: None,
            bindings: BTreeMap::new(),
        }
    }

    #[test]
    fn fill_and_sort_keep_implicit_products_when_a_reference_moves_into_column_e() {
        for fill in [false, true] {
            let mut req = request(vec![
                cell("A1", "=2D2"),
                cell("B1", "1"),
                cell("D2", "7"),
                cell("E2", "5"),
            ]);
            if fill {
                req.fill = Some(Fill {
                    from: "A1".into(),
                    top_left: "B1".into(),
                    bottom_right: "B1".into(),
                });
            } else {
                req.sort = sort("A1:B1", "A", true);
            }
            let out = recalculate(req).unwrap();
            let moved = out.cells.iter().find(|cell| cell.address == "B1").unwrap();
            assert_eq!(moved.source, "=2(E2)");
            assert_eq!(moved.value, Some(Value::Number(d("10"))));
        }
        let from = Address::parse("A1").unwrap();
        let to = Address::parse("B1").unwrap();
        assert_eq!(
            translate("=1/2D2^2+$D2+2D$2+2.5D2+1E-3D2", from, to).unwrap(),
            "=1/2(E2)^2+$D2+2E$2+2.5(E2)+1E-3(E2)"
        );
    }

    #[test]
    fn moving_back_from_e_preserves_powers_explicit_products_and_fixed_references() {
        for (source, expected, value) in [
            ("=2(E2)", "=2(D2)", "14"),
            ("=2E2", "=2E2", "200"),
            ("=2e+2+1E−3", "=2e+2+1E−3", "200.001"),
            (
                "=1e−3+2*E2+2E$2+2$E2+2$E$2",
                "=1e−3+2*D2+2D$2+2$E2+2$E$2",
                "48.001",
            ),
        ] {
            let mut req = request(vec![cell("B1", source), cell("D2", "7"), cell("E2", "5")]);
            req.fill = Some(Fill {
                from: "B1".into(),
                top_left: "A1".into(),
                bottom_right: "A1".into(),
            });
            let out = recalculate(req).unwrap();
            assert_eq!(out.cells[0].source, expected);
            assert_eq!(out.cells[0].value, Some(Value::Number(d(value))));
        }
    }

    #[test]
    fn exponent_signs_survive_fill_and_relative_references() {
        let source = "=1E−3A1";
        let from = Address::parse("B1").unwrap();
        let to = Address::parse("B2").unwrap();
        let filled = translate(source, from, to).unwrap();
        assert_eq!(filled, "=1E−3A2");
        let out = recalculate(request(vec![
            cell("A1", "5"),
            cell("A2", "7"),
            cell("B1", source),
            cell("B2", &filled),
        ]))
        .unwrap();
        for (address, value) in [("B1", "0.005"), ("B2", "0.007")] {
            let c = out.cells.iter().find(|c| c.address == address).unwrap();
            assert_eq!(c.value, Some(Value::Number(d(value))));
        }
    }

    #[test]
    fn alpha_bindings_resolve_in_references_and_expressions() {
        let mut req = request(vec![
            cell("A1", "=a"),
            cell("A2", "=A+A1"),
            cell("A3", "a+1"),
            cell("A4", "=W"),
        ]);
        req.bindings.insert("a".into(), d("21"));
        let out = recalculate(req).unwrap();
        assert_eq!(out.cells[0].value, Some(Value::Number(d("21"))));
        assert_eq!(out.cells[1].value, Some(Value::Number(d("42"))));
        assert_eq!(out.cells[2].source, "22");
        assert_eq!(out.cells[3].error, Some("invalid_formula"));
        assert!(out.assurance.rigorous_bound.is_none());

        for names in [vec!["A", "a"], vec!["A1"], vec!["ZZ"]] {
            let mut req = request(vec![]);
            req.bindings = names.into_iter().map(|s| (s.into(), Dec::ONE)).collect();
            assert!(recalculate(req).is_err());
        }
    }

    fn sort(range: &str, column: &str, ascending: bool) -> Option<SortSpec> {
        Some(SortSpec {
            range: range.into(),
            column: column.into(),
            ascending,
        })
    }

    #[test]
    fn reversed_sort_range_reports_exact_offsets_for_ties_and_missing_keys() {
        for (ascending, order) in [(true, [3, 0, 2, 1, 4]), (false, [0, 2, 3, 1, 4])] {
            let mut req = request(vec![
                cell("D3", "9007199254740993"),
                cell("C4", "4"),
                cell("D5", "9007199254740993"),
                cell("D6", "9007199254740992"),
                cell("C7", "7"),
            ]);
            req.sort = sort("$E$7:C3", "D", ascending);
            let out = recalculate(req).unwrap();
            assert_eq!(out.sorted_from, Some(order.to_vec()));
        }
        let plain = recalculate(request(vec![])).unwrap();
        assert!(plain.sorted_from.is_none());
    }

    #[test]
    fn sort_is_stable_moves_relative_formulas_and_recalculates_external_cells() {
        let mut req = request(vec![
            cell("A1", "10"),
            cell("B1", "=A1+$D$1"),
            cell("A2", "2"),
            cell("B2", "7"),
            cell("A3", "2"),
            cell("B3", "8"),
            cell("D1", "4"),
            cell("D2", "=B1"),
        ]);
        req.sort = sort("A1:B4", "A", true);
        let out = recalculate(req).unwrap();
        let by: BTreeMap<_, _> = out.cells.iter().map(|c| (c.address.as_str(), c)).collect();
        assert_eq!(out.sorted_from, Some(vec![1, 2, 0, 3]));
        assert_eq!(by["B1"].source, "7");
        assert_eq!(by["B2"].source, "8");
        assert_eq!(by["B3"].source, "=A3+$D$1");
        assert_eq!(by["B3"].value, Some(Value::Number(d("14"))));
        assert_eq!(by["D2"].value, Some(Value::Number(d("7"))));
        assert!(out.changed.contains(&"D2".to_string()));
        assert!(!by.contains_key("A4"));
    }

    #[test]
    fn sort_descending_horizontal_range_keeps_blanks_last_and_rejects_bad_keys() {
        let mut req = request(vec![cell("B1", "-2"), cell("D1", "12"), cell("E1", "2")]);
        req.sort = sort("B1:E1", "B", false);
        let out = recalculate(req).unwrap();
        let coords: Vec<_> = out
            .cells
            .iter()
            .map(|c| (c.address.as_str(), c.source.as_str()))
            .collect();
        assert_eq!(coords, [("B1", "12"), ("C1", "2"), ("D1", "-2")]);
        assert_eq!(out.sorted_from, Some(vec![2, 3, 0, 1]));
        for (range, col) in [("A0:A2", "A"), ("A1", "A"), ("A1:B2", "C"), ("A1:B2", "xx")] {
            let mut req = request(vec![]);
            req.sort = sort(range, col, true);
            assert!(recalculate(req).is_err());
        }
    }

    #[test]
    fn mg07_bare_constant_expressions_text_markers_and_catalog_aliases() {
        let out = recalculate(Request {
            version: 1,
            revision: 1,
            cells: vec![
                cell("A1", "10+10"),
                cell("A2", "sin(30)"),
                cell("A3", "\"10+10\""),
                cell("A4", "'sin(30)"),
                cell("A5", "Hydrogen"),
                cell("B1", "1"),
                cell("B2", "3"),
                cell("B3", "10"),
                cell("B4", "2"),
                cell("C1", "=CellSum(B1:B2)"),
                cell("C2", "=CellMin(B1:B4)"),
                cell("C3", "=CellMax(B1:B4)"),
                cell("C4", "=CellMean(B1:B4)"),
                cell("C5", "=CellMedian(B1:B2)"),
                cell("C6", "=CellMedian(B1:B3)"),
                cell("C7", "=CellMedian(B1:B4)"),
                cell("C8", "=CellMedian(A3:A5)"),
            ],
            edits: vec![],
            fill: None,
            sort: None,
            bindings: BTreeMap::new(),
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();

        let by_addr: BTreeMap<&str, &OutputCell> =
            out.cells.iter().map(|c| (c.address.as_str(), c)).collect();

        // Bare constant expressions commit as frozen numbers
        assert_eq!(by_addr["A1"].value, Some(Value::Number(d("20"))));
        assert_eq!(by_addr["A1"].source, "20");
        assert_eq!(by_addr["A2"].value, Some(Value::Number(d("0.5"))));
        assert_eq!(by_addr["A2"].source, "0.5");

        // Explicit text markers and plain labels stay text
        assert_eq!(by_addr["A3"].value, Some(Value::Text("10+10".to_string())));
        assert_eq!(
            by_addr["A4"].value,
            Some(Value::Text("sin(30)".to_string()))
        );
        assert_eq!(
            by_addr["A5"].value,
            Some(Value::Text("Hydrogen".to_string()))
        );

        // Catalog aliases: CellSum, CellMin, CellMax, CellMean, CellMedian (even & odd)
        assert_eq!(by_addr["C1"].value, Some(Value::Number(d("4"))));
        assert_eq!(by_addr["C2"].value, Some(Value::Number(d("1"))));
        assert_eq!(by_addr["C3"].value, Some(Value::Number(d("10"))));
        assert_eq!(by_addr["C4"].value, Some(Value::Number(d("4"))));
        assert_eq!(by_addr["C5"].value, Some(Value::Number(d("2")))); // median(1, 3) = 2
        assert_eq!(by_addr["C6"].value, Some(Value::Number(d("3")))); // median(1, 3, 10) = 3
        assert_eq!(by_addr["C7"].value, Some(Value::Number(d("2.5")))); // median(1, 2, 3, 10) = 2.5
        assert_eq!(by_addr["C8"].error, Some("formula_error")); // text-only median errors
    }

    #[test]
    fn mg08_472_periodic_table_and_2048_cell_budget() {
        // 118 elements x 4 columns = 472 populated cells + summary row
        let mut cells = Vec::with_capacity(476);
        for row in 1..=118u16 {
            cells.push(cell(&format!("A{row}"), &row.to_string()));
            cells.push(cell(&format!("B{row}"), &format!("El{row}")));
            cells.push(cell(&format!("C{row}"), &format!("{}.5", row * 2)));
            cells.push(cell(&format!("D{row}"), &format!("=C{row}*2")));
        }
        cells.push(cell("E1", "=CellSum(A1:A118)"));
        let out = recalculate(Request {
            version: 1,
            revision: 1,
            cells,
            edits: vec![],
            fill: None,
            sort: None,
            bindings: BTreeMap::new(),
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(out.cells.len(), 473);
        let e1 = out.cells.iter().find(|c| c.address == "E1").unwrap();
        assert_eq!(e1.value, Some(Value::Number(d("7021"))));

        // Exactly 2048 cells succeeds; 2049 cells is rejected
        let mut max_cells = Vec::with_capacity(MAX_CELLS);
        for i in 0..MAX_CELLS {
            let col = char::from(b'A' + (i / 512) as u8);
            let row = (i % 512) + 1;
            max_cells.push(cell(&format!("{col}{row}"), &i.to_string()));
        }
        assert!(recalculate(Request {
            version: 1,
            revision: 2,
            cells: max_cells,
            edits: vec![],
            fill: None,
            sort: None,
            bindings: BTreeMap::new(),
            angle_unit: AngleUnit::Deg,
        })
        .is_ok());

        let mut over = Vec::with_capacity(MAX_CELLS + 1);
        for i in 0..=MAX_CELLS {
            let col = char::from(b'A' + (i / 512) as u8);
            let row = (i % 512) + 1;
            over.push(cell(&format!("{col}{row}"), "1"));
        }
        assert!(recalculate(Request {
            version: 1,
            revision: 3,
            cells: over,
            edits: vec![],
            fill: None,
            sort: None,
            bindings: BTreeMap::new(),
            angle_unit: AngleUnit::Deg,
        })
        .is_err());

        // Circular reference + downstream dependency_error preserved
        let cyc = recalculate(Request {
            version: 1,
            revision: 4,
            cells: vec![
                cell("A1", "=A2+1"),
                cell("A2", "=A1+1"),
                cell("B1", "=A1+5"),
            ],
            edits: vec![],
            fill: None,
            sort: None,
            bindings: BTreeMap::new(),
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(cyc.cycles, vec!["A1", "A2"]);
        let b1 = cyc.cells.iter().find(|c| c.address == "B1").unwrap();
        assert_eq!(b1.error, Some("dependency_error"));
    }
}

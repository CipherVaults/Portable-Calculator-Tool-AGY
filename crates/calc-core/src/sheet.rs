//! Sparse, transactional worksheet recalculation with stable row-major results.
use crate::formula::{self, invalid, Context, Expr, Result};
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_CELLS: usize = 256;
const MAX_EDGES: usize = 4096;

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
}

#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum Value {
    Number(Dec),
    Boolean(bool),
    Text(String),
}
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct OutputCell {
    address: String,
    source: String,
    value: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
}
#[derive(Serialize)]
pub struct Output {
    revision: u32,
    changed: Vec<String>,
    cells: Vec<OutputCell>,
    cycles: Vec<String>,
}

#[derive(Default)]
struct Formula {
    expression: Option<Expr>,
    dependencies: BTreeSet<Address>,
    invalid: bool,
}

type Grid = BTreeMap<Address, String>;
type Results = BTreeMap<Address, OutputCell>;

struct Cells<'a> {
    results: &'a Results,
    angle: AngleUnit,
}

impl Cells<'_> {
    fn value(&self, address: Address) -> Result<Option<&Value>> {
        match self.results.get(&address) {
            Some(cell) if cell.error.is_some() => {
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
        match self.value(Address::parse(name)?)? {
            None => Ok(Dec::ZERO),
            Some(Value::Number(n)) => Ok(*n),
            Some(Value::Boolean(b)) => Ok(Dec::from_i64(i64::from(*b))),
            _ => Err(invalid("Arithmetic requires a numeric cell.")),
        }
    }
    fn call(&self, name: &str, args: &[Expr]) -> Result<Dec> {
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
        let sum = vals.iter().try_fold(Dec::ZERO, |s, &v| s.add(v))?;
        match name {
            "SUM" => Ok(sum),
            "MEAN" | "AVG" | "AVERAGE" => sum.div(n),
            "MIN" => vals
                .into_iter()
                .min()
                .ok_or_else(|| invalid("MIN requires a number.")),
            "MAX" => vals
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

fn inspect(source: &str, remaining: &mut usize) -> Result<Formula> {
    let Some(raw) = source.strip_prefix('=') else {
        return Ok(Formula::default());
    };
    let Ok(expression) = formula::parse(raw) else {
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
            Expr::Name(n) if !matches!(n.as_str(), "TRUE" | "FALSE" | "PI") => {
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

fn literal(source: &str) -> Value {
    if let Some(s) = source.strip_prefix('\'') {
        Value::Text(s.to_owned())
    } else if source.eq_ignore_ascii_case("true") {
        Value::Boolean(true)
    } else if source.eq_ignore_ascii_case("false") {
        Value::Boolean(false)
    } else if let Ok(n) = Dec::parse(source.trim()) {
        Value::Number(n)
    } else {
        Value::Text(source.to_owned())
    }
}

fn worksheet_value(expr: &Expr, cells: &Cells<'_>) -> Result<Value> {
    match expr {
        Expr::Name(s) if s == "TRUE" || s == "FALSE" => Ok(Value::Boolean(s == "TRUE")),
        Expr::Name(s) if s != "PI" => Ok(cells
            .value(Address::parse(s)?)?
            .cloned()
            .unwrap_or(Value::Number(Dec::ZERO))),
        Expr::Call(name, args) if name == "IF" && args.len() == 3 => {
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
        if !(bytes[pos].is_ascii_alphanumeric() || matches!(bytes[pos], b'$' | b'_')) {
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
            if fixed_col {
                out.push('$');
            }
            out.push(char::from(b'A' + col as u8));
            if fixed_row {
                out.push('$');
            }
            out.push_str(&row.to_string());
            start = pos;
        }
    }
    out.push_str(&source[start..]);
    if out.len() > 1024 {
        return Err(invalid("Filled formula exceeds 1024 bytes."));
    }
    Ok(out)
}

fn calculate(grid: &Grid, angle: AngleUnit) -> Result<Results> {
    let mut remaining = MAX_EDGES;
    let formulas = grid
        .iter()
        .map(|(adr, s)| Ok((*adr, inspect(s, &mut remaining)?)))
        .collect::<Result<BTreeMap<_, _>>>()?;
    let mut out = Results::new();
    for (adr, source) in grid {
        if reaches_self(*adr, &formulas) {
            out.insert(
                *adr,
                OutputCell {
                    address: adr.label(),
                    source: source.clone(),
                    value: None,
                    error: Some("circular_reference"),
                },
            );
        }
    }
    while out.len() != grid.len() {
        let old = out.len();
        for (adr, info) in &formulas {
            if out.contains_key(adr)
                || info
                    .dependencies
                    .iter()
                    .any(|d| grid.contains_key(d) && !out.contains_key(d))
            {
                continue;
            }
            let source = &grid[adr];
            let (value, error) = if info.invalid {
                (None, Some("invalid_formula"))
            } else if let Some(expr) = &info.expression {
                match worksheet_value(
                    expr,
                    &Cells {
                        results: &out,
                        angle,
                    },
                ) {
                    Ok(v) => (Some(v), None),
                    Err(calc_num::NumError::Domain(reason))
                        if reason == "Referenced cell contains an error." =>
                    {
                        (None, Some("dependency_error"))
                    }
                    Err(_) => (None, Some("formula_error")),
                }
            } else {
                (Some(literal(source)), None)
            };
            out.insert(
                *adr,
                OutputCell {
                    address: adr.label(),
                    source: source.clone(),
                    value,
                    error,
                },
            );
        }
        if old == out.len() {
            return Err(invalid("Worksheet could not be ordered."));
        }
    }
    Ok(out)
}

pub fn recalculate(req: Request) -> Result<Output> {
    if req.version != 1 || req.cells.len() > MAX_CELLS || req.edits.len() > MAX_CELLS {
        return Err(invalid("Unsupported worksheet version or size."));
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
    let before = if req.edits.is_empty() && req.fill.is_none() {
        None
    } else {
        Some(calculate(&grid, req.angle_unit)?)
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
    let result = calculate(&grid, req.angle_unit)?;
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
    })
}

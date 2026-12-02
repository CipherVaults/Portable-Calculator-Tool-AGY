//! Simultaneous bounded recurrence tables. Each generation reads earlier rows only.
use crate::formula::{self, invalid, Context, Expr, Result};
use calc_num::Dec;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    id: String,
    order: u8,
    rhs: String,
    seeds: Vec<Dec>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    rules: Vec<Rule>,
    initial_index: i32,
    start: i32,
    count: u16,
    step: i32,
    #[serde(default)]
    with_cumulative: bool,
}
#[derive(Serialize)]
pub struct Row {
    n: i32,
    values: BTreeMap<String, Dec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sums: Option<BTreeMap<String, Dec>>,
}
#[derive(Serialize)]
pub struct Output {
    rows: Vec<Row>,
    completed: usize,
    work: usize,
}

fn offset(args: &[Expr]) -> Result<i32> {
    match args {
        [Expr::Name(n)] if n == "N" => Ok(0),
        [Expr::Binary(b'+', n, k)]
            if matches!(n.as_ref(),Expr::Name(n) if n=="N")
                && matches!(k.as_ref(),Expr::Literal(k) if *k==Dec::ONE) =>
        {
            Ok(1)
        }
        _ => Err(invalid("Use a prior term at n or n+1.")),
    }
}

struct Terms<'a> {
    n: i32,
    order: i32,
    names: &'a BTreeMap<String, usize>,
    older: &'a [Dec],
    previous: &'a [Dec],
}
impl Context for Terms<'_> {
    fn name(&self, name: &str) -> Result<Dec> {
        if name == "N" {
            Ok(Dec::from_i64(i64::from(self.n)))
        } else {
            Err(invalid("Unknown recurrence variable."))
        }
    }
    fn call(&self, name: &str, args: &[Expr]) -> Result<Dec> {
        let index = self
            .names
            .get(name)
            .ok_or_else(|| invalid("Unknown sequence."))?;
        match self.order - offset(args)? {
            1 => Ok(self.previous[*index]),
            2 => Ok(self.older[*index]),
            _ => Err(invalid("A rule cannot reference a future term.")),
        }
    }
}

pub fn table(req: Request) -> Result<Output> {
    if req.rules.is_empty()
        || req.rules.len() > 3
        || req.count == 0
        || req.count > 200
        || req.step == 0
    {
        return Err(invalid("Invalid table size, stride or rule count."));
    }
    let last = req
        .step
        .checked_mul(i32::from(req.count - 1))
        .and_then(|d| req.start.checked_add(d))
        .ok_or_else(|| invalid("Sequence index overflow."))?;
    if last.min(req.start) < req.initial_index {
        return Err(invalid("Requested row precedes the initial index."));
    }
    let generations = i64::from(last.max(req.start)) - i64::from(req.initial_index) + 1;
    if generations * req.rules.len() as i64 > 100_000 {
        return Err(invalid("Sequence exceeds its transition budget."));
    }
    let mut names = BTreeMap::new();
    let mut expressions = Vec::new();
    let mut nodes = 0;
    for (i, r) in req.rules.iter().enumerate() {
        if r.id.len() != 1
            || !matches!(r.id.as_bytes()[0].to_ascii_lowercase(), b'a'..=b'h')
            || names.insert(r.id.to_ascii_uppercase(), i).is_some()
            || r.order > 2
            || r.seeds.len() != usize::from(r.order)
        {
            return Err(invalid("Invalid sequence name, order or seeds."));
        }
        expressions.push(formula::parse(&r.rhs)?);
    }
    for (r, expr) in req.rules.iter().zip(&expressions) {
        expr.visit(&mut |node| {
            nodes += 1;
            match node {
                Expr::Name(n) if !matches!(n.as_str(), "N" | "PI" | "TRUE" | "FALSE") => {
                    Err(invalid("Unknown recurrence variable."))
                }
                Expr::Range(..) => Err(invalid("Ranges are unavailable in a sequence.")),
                Expr::Call(n, args) if names.contains_key(n) => {
                    if offset(args)? >= i32::from(r.order) {
                        Err(invalid(
                            "A rule cannot reference the current or a future generation.",
                        ))
                    } else {
                        Ok(())
                    }
                }
                Expr::Call(n, _)
                    if !matches!(
                        n.as_str(),
                        "IF" | "ABS" | "SQRT" | "SIN" | "COS" | "TAN" | "EXP" | "LN"
                    ) =>
                {
                    Err(invalid("Unknown sequence or function."))
                }
                _ => Ok(()),
            }
        })?;
    }
    if generations * nodes > 2_000_000 {
        return Err(invalid("Sequence expression work limit exceeded."));
    }
    let mut rows = Vec::new();
    let mut previous = vec![Dec::ZERO; req.rules.len()];
    let mut older = previous.clone();
    let mut sums = previous.clone();
    for j in 0..generations {
        let index = (i64::from(req.initial_index) + j) as i32;
        let mut current = Vec::with_capacity(previous.len());
        for (r, expr) in req.rules.iter().zip(&expressions) {
            let value = if let Some(seed) = r.seeds.get(j as usize) {
                *seed
            } else {
                expr.evaluate(&Terms {
                    n: index - i32::from(r.order),
                    order: i32::from(r.order),
                    names: &names,
                    older: &older,
                    previous: &previous,
                })?
            };
            current.push(value);
        }
        if req.with_cumulative {
            for (total, value) in sums.iter_mut().zip(&current) {
                *total = total.add(*value)?;
            }
        }
        if index >= req.start.min(last)
            && (i64::from(index) - i64::from(req.start)) % i64::from(req.step) == 0
        {
            let named = |terms: &[Dec]| {
                req.rules
                    .iter()
                    .zip(terms)
                    .map(|(r, v)| (r.id.clone(), *v))
                    .collect()
            };
            rows.push(Row {
                n: index,
                values: named(&current),
                sums: req.with_cumulative.then(|| named(&sums)),
            });
        }
        older = previous;
        previous = current;
    }
    if req.step < 0 {
        rows.reverse();
    }
    Ok(Output {
        completed: rows.len(),
        rows,
        work: generations as usize * req.rules.len(),
    })
}

//! Simultaneous bounded recurrence tables with topological same-generation DAG evaluation.
#![forbid(unsafe_code)]

use crate::assurance::Assurance;
use crate::formula::{self, invalid, Context, Expr, Result};
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};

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
    #[serde(default)]
    angle_unit: AngleUnit,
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
    #[serde(flatten)]
    pub assurance: Assurance,
}

fn offset(args: &[Expr]) -> Result<i32> {
    match args {
        [Expr::Name(n)] if n == "N" => Ok(0),
        [Expr::Binary(b'+', lhs, rhs)] => {
            let lit = match (lhs.as_ref(), rhs.as_ref()) {
                (Expr::Name(n), Expr::Literal(k)) if n == "N" => Some(*k),
                (Expr::Literal(k), Expr::Name(n)) if n == "N" => Some(*k),
                _ => None,
            };
            match lit {
                Some(k) if k == Dec::ONE => Ok(1),
                Some(k) if k == Dec::TWO => Ok(2),
                _ => Err(invalid("Use a term at n, n+1, or n+2.")),
            }
        }
        _ => Err(invalid("Use a term at n, n+1, or n+2.")),
    }
}

struct Terms<'a> {
    n: i32,
    order: i32,
    names: &'a BTreeMap<String, usize>,
    older: &'a [Dec],
    previous: &'a [Dec],
    current: &'a [Option<Dec>],
    angle: AngleUnit,
}

impl Context for Terms<'_> {
    fn angle(&self) -> AngleUnit {
        self.angle
    }
    fn name(&self, name: &str) -> Result<Dec> {
        if name == "N" {
            Ok(Dec::from_i64(i64::from(self.n)))
        } else {
            Err(invalid("Unknown recurrence variable."))
        }
    }
    fn call(&self, name: &str, args: &[Expr]) -> Result<Dec> {
        let index = *self
            .names
            .get(name)
            .ok_or_else(|| invalid("Unknown sequence."))?;
        match self.order - offset(args)? {
            0 => self
                .current
                .get(index)
                .and_then(|v| *v)
                .ok_or_else(|| invalid("Current-generation dependency is unavailable.")),
            1 => Ok(self.previous[index]),
            2 => Ok(self.older[index]),
            _ => Err(invalid("A rule cannot reference a future term.")),
        }
    }
}

fn topo_order(rule_count: usize, deps: &[BTreeSet<usize>]) -> Result<Vec<usize>> {
    let mut in_degree = vec![0usize; rule_count];
    let mut dependents = vec![Vec::new(); rule_count];
    for (rule_idx, rule_deps) in deps.iter().enumerate() {
        for &dep in rule_deps {
            if dep == rule_idx {
                return Err(invalid(
                    "Circular current-generation dependency in recurrence rule.",
                ));
            }
            in_degree[rule_idx] += 1;
            dependents[dep].push(rule_idx);
        }
    }
    let mut queue = VecDeque::new();
    for (idx, &deg) in in_degree.iter().enumerate() {
        if deg == 0 {
            queue.push_back(idx);
        }
    }
    let mut order = Vec::with_capacity(rule_count);
    while let Some(u) = queue.pop_front() {
        order.push(u);
        for &v in &dependents[u] {
            in_degree[v] -= 1;
            if in_degree[v] == 0 {
                queue.push_back(v);
            }
        }
    }
    if order.len() != rule_count {
        return Err(invalid(
            "Circular current-generation dependency between recurrence rules.",
        ));
    }
    Ok(order)
}

pub fn table(req: Request) -> Result<Output> {
    if req.rules.is_empty()
        || req.rules.len() > 3
        || req.count == 0
        || req.count > 999
        || req.step == 0
    {
        return Err(invalid("Invalid table size, stride or rule count."));
    }
    let last = i32::try_from(i64::from(req.start) + i64::from(req.step) * i64::from(req.count - 1))
        .map_err(|_| invalid("Sequence index overflow."))?;
    let first_requested = last.min(req.start);
    let last_requested = last.max(req.start);
    if first_requested < req.initial_index {
        return Err(invalid("Requested row precedes the initial index."));
    }

    let mut names = BTreeMap::new();
    let mut expressions = Vec::with_capacity(req.rules.len());
    let mut nodes = 0i64;
    for (i, r) in req.rules.iter().enumerate() {
        if r.id.len() != 1
            || !matches!(r.id.as_bytes()[0].to_ascii_lowercase(), b'a'..=b'h')
            || names.insert(r.id.to_ascii_uppercase(), i).is_some()
            || r.order > 2
            || r.seeds.len() != usize::from(r.order)
        {
            return Err(invalid("Invalid sequence name, order or seeds."));
        }
        expressions.push(formula::parse_with(&r.rhs, true, &|name| {
            matches!(name, "N" | "PI" | "TRUE" | "FALSE")
        })?);
    }

    let mut same_gen_deps = vec![BTreeSet::new(); req.rules.len()];
    for (i, (r, expr)) in req.rules.iter().zip(&expressions).enumerate() {
        let rule_order = i32::from(r.order);
        expr.visit(&mut |node| {
            nodes += 1;
            match node {
                Expr::Name(n) if !matches!(n.as_str(), "N" | "PI" | "TRUE" | "FALSE") => {
                    Err(invalid("Unknown recurrence variable."))
                }
                Expr::Range(..) => Err(invalid("Ranges are unavailable in a sequence.")),
                Expr::Call(n, args) if names.contains_key(n) => {
                    let delta = rule_order - offset(args)?;
                    if delta < 0 {
                        Err(invalid("A rule cannot reference a future generation."))
                    } else {
                        if delta == 0 {
                            if let Some(&dep_idx) = names.get(n) {
                                same_gen_deps[i].insert(dep_idx);
                            }
                        }
                        Ok(())
                    }
                }
                Expr::Call(n, _)
                    if !matches!(
                        n.as_str(),
                        "IF" | "ABS"
                            | "SQRT"
                            | "CBRT"
                            | "SIN"
                            | "COS"
                            | "TAN"
                            | "ASIN"
                            | "ARCSIN"
                            | "ACOS"
                            | "ARCCOS"
                            | "ATAN"
                            | "ARCTAN"
                            | "EXP"
                            | "LN"
                            | "LOG"
                            | "LOG10"
                    ) =>
                {
                    Err(invalid("Unknown sequence or function."))
                }
                _ => Ok(()),
            }
        })?;
    }

    let eval_order = topo_order(req.rules.len(), &same_gen_deps)?;

    // Manual p. 114: pure-explicit rule sets accumulate sums starting at table Start;
    // recursive or mixed rule sets evaluate and accumulate from initial_index.
    let pure_explicit = req.rules.iter().all(|r| r.order == 0);
    let (eval_origin, stride) = if pure_explicit && !req.with_cumulative {
        (req.start, req.step)
    } else if pure_explicit {
        // Prefix sums include every integer term between start and each output index.
        (req.start, req.step.signum())
    } else {
        (req.initial_index, 1)
    };
    let generations = if pure_explicit && !req.with_cumulative {
        i64::from(req.count)
    } else if pure_explicit {
        (i64::from(last) - i64::from(req.start)).abs() + 1
    } else {
        i64::from(last_requested) - i64::from(eval_origin) + 1
    };
    if generations * req.rules.len() as i64 > 100_000 {
        return Err(invalid("Sequence exceeds its transition budget."));
    }
    if generations * nodes > 2_000_000 {
        return Err(invalid("Sequence expression work limit exceeded."));
    }

    let mut rows = Vec::new();
    let mut previous = vec![Dec::ZERO; req.rules.len()];
    let mut older = previous.clone();
    let mut sums = previous.clone();

    for j in 0..generations {
        let index = (i64::from(eval_origin) + j * i64::from(stride)) as i32;
        let mut current_opt = vec![None; req.rules.len()];
        for &idx in &eval_order {
            let r = &req.rules[idx];
            let expr = &expressions[idx];
            let value = if let Some(seed) = r.seeds.get(j as usize) {
                *seed
            } else {
                expr.evaluate(&Terms {
                    n: index - i32::from(r.order),
                    order: i32::from(r.order),
                    names: &names,
                    older: &older,
                    previous: &previous,
                    current: &current_opt,
                    angle: req.angle_unit,
                })?
            };
            current_opt[idx] = Some(value);
        }
        let mut current = Vec::with_capacity(req.rules.len());
        for slot in current_opt {
            current.push(slot.ok_or_else(|| invalid("Recurrence evaluation failed."))?);
        }
        if req.with_cumulative {
            for (total, value) in sums.iter_mut().zip(&current) {
                *total = total.add(*value)?;
            }
        }
        if index >= first_requested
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
    if !pure_explicit && req.step < 0 {
        rows.reverse();
    }
    Ok(Output {
        completed: rows.len(),
        rows,
        work: generations as usize * req.rules.len(),
        assurance: Assurance::decimal(
            if pure_explicit && !req.with_cumulative {
                "explicit_direct"
            } else {
                "ordered_recurrence"
            },
            "Integer indices within the bounded table and transition budgets.",
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }

    fn explicit_table(start: i32, count: u16, step: i32, sums: bool) -> Result<Output> {
        table(Request {
            rules: vec![Rule {
                id: "a".into(),
                order: 0,
                rhs: "n".into(),
                seeds: vec![],
            }],
            initial_index: i32::MIN,
            start,
            count,
            step,
            with_cumulative: sums,
            angle_unit: AngleUnit::Rad,
        })
    }

    #[test]
    fn explicit_rows_skip_unrequested_indices_and_respect_both_bounds() {
        for step in [1_000_000, -1_000_000] {
            let out = explicit_table(11, 999, step, false).unwrap();
            assert_eq!(out.work, 999);
            assert_eq!(out.completed, 999);
            for (idx, row) in out.rows.iter().enumerate() {
                assert_eq!(row.n, 11 + step * idx as i32);
                assert_eq!(row.values["a"], Dec::from_i64(i64::from(row.n)));
            }
            assert!(out.assurance.residual.is_none());
        }
        assert!(explicit_table(0, 1000, 1, false).is_err());
        assert!(explicit_table(i32::MAX, 2, 1, false).is_err());
        assert!(explicit_table(i32::MIN, 2, -1, false).is_err());
    }

    #[test]
    fn cumulative_explicit_tables_include_skipped_terms_in_both_directions() {
        for (step, expected) in [(2, 12), (-2, 6)] {
            let out = explicit_table(3, 2, step, true).unwrap();
            assert_eq!(out.work, 3);
            assert_eq!(out.rows[0].sums.as_ref().unwrap()["a"], d("3"));
            assert_eq!(
                out.rows[1].sums.as_ref().unwrap()["a"],
                Dec::from_i64(expected)
            );
        }
    }

    #[test]
    fn mg04_pure_explicit_cumulative_starts_at_table_start() {
        // Pure explicit a(n) = n, initialIndex = 0, Start = 3, Count = 2 -> sums 3, 7 (NOT 6, 10!)
        let out = table(Request {
            rules: vec![Rule {
                id: "a".to_string(),
                order: 0,
                rhs: "n".to_string(),
                seeds: vec![],
            }],
            initial_index: 0,
            start: 3,
            count: 2,
            step: 1,
            with_cumulative: true,
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(out.rows.len(), 2);
        assert_eq!(out.rows[0].n, 3);
        assert_eq!(out.rows[0].values["a"], d("3"));
        assert_eq!(out.rows[0].sums.as_ref().unwrap()["a"], d("3"));
        assert_eq!(out.rows[1].n, 4);
        assert_eq!(out.rows[1].values["a"], d("4"));
        assert_eq!(out.rows[1].sums.as_ref().unwrap()["a"], d("7"));

        // Recursive rule keeps summing from initialIndex (0+1+2+3=6, +4=10)
        let rec = table(Request {
            rules: vec![Rule {
                id: "a".to_string(),
                order: 1,
                rhs: "a(n)+1".to_string(),
                seeds: vec![d("0")],
            }],
            initial_index: 0,
            start: 3,
            count: 2,
            step: 1,
            with_cumulative: true,
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(rec.rows[0].sums.as_ref().unwrap()["a"], d("6"));
        assert_eq!(rec.rows[1].sums.as_ref().unwrap()["a"], d("10"));
    }

    #[test]
    fn mg05_recurrence_respects_angle_unit() {
        let deg = table(Request {
            rules: vec![Rule {
                id: "a".to_string(),
                order: 0,
                rhs: "sin(30)".to_string(),
                seeds: vec![],
            }],
            initial_index: 0,
            start: 0,
            count: 1,
            step: 1,
            with_cumulative: false,
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(deg.rows[0].values["a"], d("0.5"));

        let rad = table(Request {
            rules: vec![Rule {
                id: "a".to_string(),
                order: 0,
                rhs: "sin(30)".to_string(),
                seeds: vec![],
            }],
            initial_index: 0,
            start: 0,
            count: 1,
            step: 1,
            with_cumulative: false,
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        assert_eq!(
            rad.rows[0].values["a"],
            d("30").sin(AngleUnit::Rad).unwrap()
        );
    }

    #[test]
    fn mg06_acyclic_same_generation_dependencies_both_orders_and_cycle_rejection() {
        // Declaration order [a, b]
        let ab = table(Request {
            rules: vec![
                Rule {
                    id: "a".to_string(),
                    order: 0,
                    rhs: "n".to_string(),
                    seeds: vec![],
                },
                Rule {
                    id: "b".to_string(),
                    order: 0,
                    rhs: "2*a(n)".to_string(),
                    seeds: vec![],
                },
            ],
            initial_index: 0,
            start: 1,
            count: 3,
            step: 1,
            with_cumulative: false,
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(ab.rows[2].values["a"], d("3"));
        assert_eq!(ab.rows[2].values["b"], d("6"));

        // Reversed declaration order [b, a] works identically via topological DAG
        let ba = table(Request {
            rules: vec![
                Rule {
                    id: "b".to_string(),
                    order: 0,
                    rhs: "2*a(n)".to_string(),
                    seeds: vec![],
                },
                Rule {
                    id: "a".to_string(),
                    order: 0,
                    rhs: "n".to_string(),
                    seeds: vec![],
                },
            ],
            initial_index: 0,
            start: 1,
            count: 3,
            step: 1,
            with_cumulative: false,
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(ba.rows[2].values["a"], d("3"));
        assert_eq!(ba.rows[2].values["b"], d("6"));

        // Mixed recursive + current-gen explicit dependency (manual p. 113)
        let mixed = table(Request {
            rules: vec![
                Rule {
                    id: "b".to_string(),
                    order: 0,
                    rhs: "2*a(n)".to_string(),
                    seeds: vec![],
                },
                Rule {
                    id: "a".to_string(),
                    order: 1,
                    rhs: "a(n)+2".to_string(),
                    seeds: vec![d("1")],
                },
            ],
            initial_index: 0,
            start: 0,
            count: 3,
            step: 1,
            with_cumulative: false,
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        assert_eq!(mixed.rows[0].values["a"], d("1"));
        assert_eq!(mixed.rows[0].values["b"], d("2"));
        assert_eq!(mixed.rows[2].values["a"], d("5"));
        assert_eq!(mixed.rows[2].values["b"], d("10"));

        // Genuine cycle a(n)=b(n), b(n)=a(n) is rejected with clear cycle error
        let cyc = table(Request {
            rules: vec![
                Rule {
                    id: "a".to_string(),
                    order: 0,
                    rhs: "b(n)+1".to_string(),
                    seeds: vec![],
                },
                Rule {
                    id: "b".to_string(),
                    order: 0,
                    rhs: "a(n)+1".to_string(),
                    seeds: vec![],
                },
            ],
            initial_index: 0,
            start: 0,
            count: 2,
            step: 1,
            with_cumulative: false,
            angle_unit: AngleUnit::Deg,
        });
        assert!(cyc.is_err());

        // Self-cycle a(n)=a(n)+1 is rejected
        let self_cyc = table(Request {
            rules: vec![Rule {
                id: "a".to_string(),
                order: 0,
                rhs: "a(n)+1".to_string(),
                seeds: vec![],
            }],
            initial_index: 0,
            start: 0,
            count: 2,
            step: 1,
            with_cumulative: false,
            angle_unit: AngleUnit::Deg,
        });
        assert!(self_cyc.is_err());
    }
}

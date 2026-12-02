//! Finite-window sign chart for continuous user-entered expressions.
use super::{domain, finite, AngleUnit, Result};
use crate::compile;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Relation {
    Lt,
    Le,
    Gt,
    Ge,
}
impl Relation {
    fn holds(self, x: f64) -> bool {
        match self {
            Self::Lt => x < 0.0,
            Self::Le => x <= 0.0,
            Self::Gt => x > 0.0,
            Self::Ge => x >= 0.0,
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    expression: String,
    x_min: f64,
    x_max: f64,
    relation: Relation,
    #[serde(default)]
    angle_unit: AngleUnit,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Interval {
    lo: f64,
    hi: f64,
    lo_closed: bool,
    hi_closed: bool,
}
#[derive(Serialize)]
pub struct Solution {
    intervals: Vec<Interval>,
    points: Vec<f64>,
    coverage: &'static str,
    work: u32,
}

pub fn solve(req: Request) -> Result<Solution> {
    const COUNT: u32 = 1024;
    let span = finite(req.x_max - req.x_min)?;
    if span <= 0.0 {
        return Err(domain("Choose an increasing finite interval."));
    }
    let p = compile(&req.expression, req.angle_unit)?;
    let mut work = 0;
    let mut eval = |x| {
        work += 1;
        finite(p.eval(x))
    };
    let mut a = req.x_min;
    let mut fa = eval(a)?;
    let left_value = fa;
    let mut cuts = vec![a];
    for i in 1..=COUNT {
        let b = if i == COUNT {
            req.x_max
        } else {
            req.x_min + span * (f64::from(i) / f64::from(COUNT))
        };
        let fb = eval(b)?;
        let root = if fa != 0.0 && fb != 0.0 && fa.is_sign_negative() != fb.is_sign_negative() {
            let (mut lo, mut hi) = (a, b);
            let mut best = if fa.abs() < fb.abs() {
                (a, fa)
            } else {
                (b, fb)
            };
            for _ in 0..64 {
                let m = lo + (hi - lo) * 0.5;
                if m == lo || m == hi {
                    break;
                }
                let fm = eval(m)?;
                if fm.abs() < best.1.abs() {
                    best = (m, fm);
                }
                if fm == 0.0 {
                    break;
                }
                if fm.is_sign_negative() == fa.is_sign_negative() {
                    lo = m;
                } else {
                    hi = m;
                }
            }
            if best.1.abs() > fa.abs().min(fb.abs()) * 1e-7 {
                return Err(domain(
                    "A discontinuity or unresolved crossing lies in the interval.",
                ));
            }
            Some(best.0)
        } else if fb == 0.0 || fa == 0.0 {
            Some(if fb == 0.0 { b } else { a })
        } else {
            None
        };
        if let Some(x) = root {
            if cuts.last() != Some(&x) {
                cuts.push(x);
            }
        }
        a = b;
        fa = fb;
    }
    if cuts.last() != Some(&req.x_max) {
        cuts.push(req.x_max);
    }
    let zero = req.relation.holds(0.0);
    let left = req.relation.holds(left_value);
    let right = req.relation.holds(fa);
    let mut selected = Vec::new();
    let mut intervals: Vec<Interval> = Vec::new();
    let mut points = Vec::new();
    for pair in cuts.windows(2) {
        let (lo, hi) = (pair[0], pair[1]);
        let midpoint = lo + (hi - lo) * 0.5;
        let yes = req.relation.holds(eval(midpoint)?);
        selected.push(yes);
        if !yes {
            continue;
        }
        let lo_closed = if lo == req.x_min { left } else { zero };
        let hi_closed = if hi == req.x_max { right } else { zero };
        if let Some(last) = intervals.last_mut() {
            if last.hi == lo && lo_closed {
                last.hi = hi;
                last.hi_closed = hi_closed;
                continue;
            }
        }
        intervals.push(Interval {
            lo,
            hi,
            lo_closed,
            hi_closed,
        });
    }
    for (i, &c) in cuts.iter().enumerate() {
        let holds = if i == 0 {
            left
        } else if i + 1 == cuts.len() {
            right
        } else {
            zero
        };
        if holds
            && !i
                .checked_sub(1)
                .and_then(|j| selected.get(j))
                .copied()
                .unwrap_or(false)
            && !selected.get(i).copied().unwrap_or(false)
        {
            points.push(c);
        }
    }
    Ok(Solution {
        intervals,
        points,
        coverage: "sampledSignChangesInWindow",
        work,
    })
}

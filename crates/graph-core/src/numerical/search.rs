//! Single-root and closed-interval searches for Calculate. Graph searches
//! instead return multiple interior points in a window. No screen bounds
//! or plotted samples participate in these results.
use super::{domain, finite, rounding_steps, spurious_zero, Number, Result};
use crate::{compiler::compile_variables, AngleUnit, CompiledProgram, GraphError, OpCode};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Solve {
    expression: String,
    x0: f64,
    lower: Option<f64>,
    upper: Option<f64>,
    #[serde(default)]
    angle_unit: AngleUnit,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Extremum {
    expression: String,
    a: f64,
    b: f64,
    n: Option<u8>,
    #[serde(default)]
    angle_unit: AngleUnit,
}

fn program(source: &str, unit: AngleUnit) -> Result<CompiledProgram> {
    // Only x is independent here. Unbound graph parameters must not
    // silently become aliases of x or the left side of an assignment.
    compile_variables(source, unit, &[], Some(["x", ""]))
}

fn no_root() -> GraphError {
    GraphError::new(
        "no_convergence",
        Some("x0".into()),
        "No root was resolved. Check the expression, initial estimate and bounds.",
        None,
    )
}

fn guarded_zero(p: &CompiledProgram, x: f64) -> bool {
    !spurious_zero(p, x, rounding_steps(x))
}

fn solved(x: f64, y: f64) -> Result<Number> {
    let mut answer = Number::binary64(finite(x)?, "newton_single_root");
    answer.assurance.convergence = "converged";
    answer.assurance.residual = Some(finite(y)?);
    answer.assurance.limitations =
        &["One numerical solution selected by the starting estimate. Other roots may exist."];
    Ok(answer)
}

pub(super) fn solve(req: Solve) -> Result<Number> {
    let (lo, hi) = match (req.lower, req.upper) {
        (None, None) => (f64::NEG_INFINITY, f64::INFINITY),
        (Some(a), Some(b)) if a < b && a <= req.x0 && req.x0 <= b && (b - a).is_finite() => (a, b),
        _ => {
            return Err(domain(
                "Use ordered limits containing the starting estimate.",
            ))
        }
    };
    let source = match req.expression.split_once('=') {
        Some((left, right)) if !right.contains('=') => format!("({left})-({right})"),
        Some(_) => return Err(domain("Use a single equality or an expression in x.")),
        None => req.expression,
    };
    let p = program(&source, req.angle_unit)?;
    if !p.ops().contains(&OpCode::PushX) {
        return Err(domain("The equation must contain the unknown."));
    }
    let mut x = finite(req.x0)?;
    let mut y = finite(p.eval(x))?;
    for _ in 0..112 {
        if y == 0.0 {
            return if guarded_zero(&p, x) {
                solved(x, y)
            } else {
                Err(no_root())
            };
        }
        let slope = p
            .classify_derivative(x)
            .value
            .filter(|v| v.is_finite() && *v != 0.0)
            .ok_or_else(no_root)?;
        let step = y / slope;
        let mut next = x - step;
        // A step outside the interval is shortened towards that side,
        // rather than switching to a global bracket unrelated to x0.
        if next < lo {
            next = x + 0.5 * (lo - x);
        } else if next > hi {
            next = x + 0.5 * (hi - x);
        }
        if !next.is_finite() || next < lo || next > hi {
            return Err(no_root());
        }
        let mut value = p.eval(next);
        for _ in 0..8 {
            if value.is_finite() {
                break;
            }
            next = x + 0.5 * (next - x);
            value = p.eval(next);
        }
        finite(value)?;
        if value == 0.0 {
            return if guarded_zero(&p, next) {
                solved(next, value)
            } else {
                Err(no_root())
            };
        }
        // A small residual by itself can be a scaled positive minimum.
        // Accept rounding at a simple root only with a local sign witness,
        // and only when the residual is consistent with a single short step.
        let radius = 16.0 * f64::EPSILON * x.abs().max(1.0);
        if step.abs() <= radius {
            // At a repeated root Newton can round back to the adjacent
            // floating-point number. Check nearby points for an actual
            // zero instead of accepting a small positive minimum.
            for h in rounding_steps(x) {
                for near in [x - h, x + h] {
                    if near.is_finite()
                        && lo <= near
                        && near <= hi
                        && p.eval(near) == 0.0
                        && guarded_zero(&p, near)
                    {
                        return solved(near, 0.0);
                    }
                }
            }
            if x.abs() <= radius
                && lo <= 0.0
                && hi >= 0.0
                && p.eval(0.0) == 0.0
                && guarded_zero(&p, 0.0)
            {
                return solved(0.0, 0.0);
            }
            let left = (x - radius).max(lo);
            let right = (x + radius).min(hi);
            let a = p.eval(left);
            let b = p.eval(right);
            if a.is_finite()
                && b.is_finite()
                && a.is_sign_negative() != b.is_sign_negative()
                && y.abs() <= a.abs().max(b.abs())
                && !p
                    .for_integration([left, right], &mut Vec::new())
                    .possible_pole
            {
                return if value.abs() < y.abs() {
                    solved(next, value)
                } else {
                    solved(x, y)
                };
            }
        }
        if next == x {
            return Err(no_root());
        }
        (x, y) = (next, value);
    }
    Err(no_root())
}

#[derive(Clone, Copy)]
struct Point {
    x: f64,
    // Minimize this value. Negation turns a maximum into a minimum.
    score: f64,
}

fn better(a: Point, b: Point) -> Point {
    if a.score < b.score || (a.score == b.score && a.x < b.x) {
        a
    } else {
        b
    }
}

fn unresolved() -> GraphError {
    domain("The interval may contain a discontinuity or too many extrema. Use a shorter interval.")
}

fn point(p: &CompiledProgram, x: f64, sign: f64) -> Result<Point> {
    let score = sign * p.eval(x);
    if !score.is_finite() || (score == 0.0 && !guarded_zero(p, x)) {
        return Err(unresolved());
    }
    Ok(Point { x, score })
}

fn refine(
    p: &CompiledProgram,
    sign: f64,
    mut a: Point,
    middle: Point,
    mut b: Point,
    n: u8,
) -> Result<Point> {
    let slope = |x| p.classify_derivative(x).value.map(|v| sign * v);
    if let (Some(mut left), Some(mut right)) = (slope(a.x), slope(b.x)) {
        // A feature and a grid point can be adjacent representable
        // coordinates. Prefer the stationary point when their heights
        // round to the same value instead of searching the flat rounding
        // interval for its leftmost member.
        if left == 0.0 && a.score == middle.score {
            return Ok(a);
        }
        if right == 0.0 && b.score == middle.score {
            return Ok(b);
        }
        if left < 0.0 && right > 0.0 {
            // Solving for a zero slope avoids losing half the significant
            // digits of x when nearby function values round to the same y.
            for _ in 0..(38 + 2 * n) {
                let mid = a.x + 0.5 * (b.x - a.x);
                if mid == a.x || mid == b.x {
                    break;
                }
                let c = point(p, mid, sign)?;
                match slope(mid) {
                    Some(v) if v < 0.0 => {
                        a = c;
                        left = v;
                    }
                    Some(v) if v > 0.0 => {
                        b = c;
                        right = v;
                    }
                    _ => return Ok(if c.score <= middle.score { c } else { middle }),
                }
            }
            let x = a.x + (b.x - a.x) * (-left / (right - left));
            let candidate = point(p, x, sign)?;
            if candidate.score <= middle.score {
                return Ok(candidate);
            }
        } else if (left < 0.0 && right < 0.0) || (left > 0.0 && right > 0.0) {
            if left < 0.0 && b.score == middle.score {
                return Ok(b);
            }
            if left > 0.0 && a.score == middle.score {
                return Ok(a);
            }
            // A jump through a vertical asymptote can look like a sampled
            // trough despite having the same slope direction on both sides.
            return Err(unresolved());
        }
    }
    // Nondifferentiable points and flat shoulders still admit a
    // value-based search within the sampled local bracket.
    let mut best = middle;
    for _ in 0..(62 + 3 * n) {
        let width = (b.x - a.x) / 3.0;
        if a.x + width == a.x || b.x - width == b.x {
            break;
        }
        let l = point(p, a.x + width, sign)?;
        let r = point(p, b.x - width, sign)?;
        best = better(best, better(l, r));
        if l.score <= r.score {
            b = r;
        }
        if r.score <= l.score {
            a = l;
        }
    }
    Ok(best)
}

pub(super) fn extreme(req: Extremum, maximum: bool) -> Result<Number> {
    let n = req.n.unwrap_or(6);
    let width = req.b - req.a;
    if !(1..=9).contains(&n) || width <= 0.0 || !width.is_finite() || req.expression.contains('=') {
        return Err(domain(
            "Use increasing finite endpoints and an accuracy from 1 to 9.",
        ));
    }
    let p = program(&req.expression, req.angle_unit)?;
    let mut xs = Vec::new();
    let features = p.for_integration([req.a, req.b], &mut xs);
    if features.possible_pole || xs.len() > 512 {
        return Err(unresolved());
    }
    xs.retain(|x| req.a < *x && *x < req.b);
    let steps = 128 + 128 * u32::from(n);
    xs.extend((1..steps).map(|i| req.a + width * (f64::from(i) / f64::from(steps))));
    xs.extend([req.a, req.b]);
    if req.a < 0.0 && req.b > 0.0 {
        xs.push(0.0);
    }
    xs.sort_by(f64::total_cmp);
    xs.dedup();
    let sign = if maximum { -1.0 } else { 1.0 };
    let mut best = point(&p, req.a, sign)?;
    let mut prev = best;
    let mut current = best;
    let mut candidates = 0;
    for x in xs.into_iter().skip(1) {
        let next = point(&p, x, sign)?;
        if prev.x < current.x
            && current.score <= prev.score
            && current.score <= next.score
            && (current.score < prev.score || current.score < next.score)
        {
            candidates += 1;
            if candidates > 64 {
                return Err(unresolved());
            }
            best = better(best, refine(&p, sign, prev, current, next, n)?);
        }
        (prev, current) = (current, next);
    }
    best = better(best, current);
    let mut result = Number::binary64(
        finite(sign * best.score)?,
        if maximum {
            "closed_interval_maximum"
        } else {
            "closed_interval_minimum"
        },
    );
    result.x = Some(finite(best.x)?);
    result.assurance.convergence = "sampled";
    result.assurance.limitations = &[
        "Closed interval with endpoint checks and local refinement. Sampling may miss narrow features or domain breaks.",
    ];
    Ok(result)
}

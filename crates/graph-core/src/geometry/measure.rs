use super::*;
use std::f64::consts::TAU;

fn expression(input: &str, values: &[Option<f64>]) -> G<Option<f64>> {
    // Substitute parenthesized, round-trippable literals only. The existing
    // bounded arithmetic compiler handles precedence, functions and all errors.
    if input.len() > crate::MAX_EXPR_BYTES {
        return Err(invalid("expression", "Expression is too long."));
    }
    let mut chars = input.chars().peekable();
    let mut out = String::new();
    while let Some(c) = chars.next() {
        if c != '@' {
            out.push(c);
            continue;
        }
        let mut index = 0usize;
        while let Some(n) = chars.peek().and_then(|ch| ch.to_digit(10)) {
            chars.next();
            index = index.saturating_mul(10).saturating_add(n as usize);
        }
        let item = index
            .checked_sub(1)
            .and_then(|i| values.get(i))
            .ok_or_else(|| {
                invalid(
                    "expression",
                    "Use @1 and subsequent earlier measurement numbers.",
                )
            })?;
        let Some(v) = item else {
            return Ok(None);
        };
        out.push('(');
        out.push_str(&v.to_string());
        out.push(')');
    }
    let v = crate::compile(&out, AngleUnit::Deg)?.eval(f64::NAN);
    Ok(v.is_finite().then_some(v))
}
fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-10 * a.abs().max(b.abs()).max(1e-10)
}
fn congruent(a: &Shape, b: &Shape) -> G<bool> {
    if let (Ok((_, u)), Ok((_, v))) = (a.axis(), b.axis()) {
        if !matches!(a.kind, "segment" | "vector") || !matches!(b.kind, "segment" | "vector") {
            return Err(wrong());
        }
        return Ok(close(norm(u), norm(v)));
    }
    if a.kind != b.kind {
        return Ok(false);
    }
    if a.kind == "circle" {
        return Ok(close(a.circle()?.2, b.circle()?.2));
    }
    if a.kind == "arc" {
        return Ok(close(a.circle()?.2, b.circle()?.2) && close(length(a)?, length(b)?));
    }
    if a.kind != "polygon" {
        return Err(wrong());
    }
    let n = a.points.len();
    if n != b.points.len() {
        return Ok(false);
    }
    for start in 0..n {
        for reverse in [false, true] {
            let index = |i: usize| {
                if reverse {
                    (start + n - i) % n
                } else {
                    (start + i) % n
                }
            };
            let same = (0..n).all(|i| {
                (0..i).all(|j| {
                    close(
                        norm(sub(a.points[i], a.points[j])),
                        norm(sub(b.points[index(i)], b.points[index(j)])),
                    )
                })
            });
            if same {
                return Ok(true);
            }
        }
    }
    Ok(false)
}
fn length(s: &Shape) -> G<f64> {
    match s.kind {
        "segment" | "vector" => Ok(norm(s.axis()?.1)),
        "polygon" => Ok(overlap::edges(&s.points)
            .map(|(a, b)| norm(sub(b, a)))
            .sum()),
        "circle" | "arc" => {
            let (o, d, r) = s.circle()?;
            Ok(r * if s.kind == "arc" {
                ccw(d, sub(s.points[2], o))
            } else {
                TAU
            })
        }
        _ => Err(wrong()),
    }
}
pub(super) fn evaluate(m: &Measure, r: &[&Shape], prev: &[Option<f64>]) -> G<Option<f64>> {
    let value = match (m.kind.as_str(), r) {
        ("expression", []) => return expression(m.expression.as_deref().ok_or_else(wrong)?, prev),
        ("x" | "y", [s]) => {
            let p = if s.kind == "vector" {
                s.axis()?.1
            } else {
                s.location()?
            };
            p[usize::from(m.kind == "y")]
        }
        ("distance" | "length", [a, b]) => norm(sub(a.location()?, b.location()?)),
        ("length", [s]) => length(s)?,
        ("perimeter", [s]) if matches!(s.kind, "circle" | "polygon") => length(s)?,
        ("circumference", [s]) if s.radius.is_some() => length(s)?,
        ("radius", [s]) => s.circle()?.2,
        ("slope", [s]) => {
            let d = s.axis()?.1;
            if d[0] == 0. {
                return Ok(None);
            }
            d[1] / d[0]
        }
        ("angle", [s]) if s.kind == "angle" => return Ok(s.value),
        ("angle" | "supplement", [a, b, c]) => {
            let origin = b.location()?;
            let u = sub(a.location()?, origin);
            let v = sub(c.location()?, origin);
            if norm(u) == 0. || norm(v) == 0. {
                return Ok(None);
            }
            let theta = angle(u, v).abs().to_degrees();
            if m.kind == "angle" {
                theta
            } else {
                180. - theta
            }
        }
        ("angle" | "supplement", [a, b]) => {
            let theta = angle(a.axis()?.1, b.axis()?.1).abs().to_degrees();
            if m.kind == "angle" {
                theta
            } else {
                180. - theta
            }
        }
        ("area", [s]) if s.kind == "polygon" => overlap::signed_area(&s.points).abs(),
        ("area", [s]) if s.radius.is_some() => length(s)? * s.circle()?.2 * 0.5,
        ("area", [a, b, c]) => {
            overlap::signed_area(&[a.location()?, b.location()?, c.location()?]).abs()
        }
        ("intersectionArea", [a, b]) => overlap::area(a, b)?,
        ("collinear", [a, b, c]) => {
            let u = sub(b.location()?, a.location()?);
            let v = sub(c.location()?, a.location()?);
            f64::from(cross(u, v).abs() <= EPS * norm(u) * norm(v))
        }
        ("congruent", [a, b]) => f64::from(congruent(a, b)?),
        _ => {
            return Err(invalid(
                "measures",
                "Unknown measurement or incompatible selection.",
            ))
        }
    };
    Ok(value.is_finite().then_some(value))
}

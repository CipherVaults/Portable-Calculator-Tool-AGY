use super::{domain, finite, CompiledProgram, Number, Result, SumAccumulator, QUADRATURE};

const BUDGET: usize = 16_384;
const LIMITS: &[&str] = &[
    "The error estimate is heuristic. Finite samples can miss narrow peaks or interior singularities.",
];

fn tolerance(requested: Option<f64>) -> Result<f64> {
    let t = requested.unwrap_or(1e-11);
    if !t.is_finite() || t <= 0.0 {
        return Err(domain("Integration tolerance must be finite and positive."));
    }
    Ok(t)
}

fn result(
    value: f64,
    method: &'static str,
    error: Option<f64>,
    evals: usize,
    status: &'static str,
) -> Result<Number> {
    let mut out = Number::binary64(finite(value)?, method);
    out.assurance.limitations = LIMITS;
    out.assurance.error_estimate = error;
    out.assurance.convergence = if status == "converged" {
        "converged"
    } else {
        "not_converged"
    };
    if status != "converged" {
        out.assurance.exactness = "inconclusive";
    }
    out.status = Some(status);
    out.evaluations = Some(evals);
    Ok(out)
}

struct Panel {
    left: f64,
    right: f64,
    value: f64,
    error: f64,
    peak: f64,
    constant: Option<f64>,
}

// The rounded abscissa alone can lose most of a tiny distance x-c.
// Carry the addition and multiplication remainders to a shifted integrand.
fn add_parts(a: f64, b: f64) -> (f64, f64) {
    let sum = a + b;
    let part = sum - a;
    (sum, (a - (sum - part)) + (b - part))
}

fn panel(eval: &impl Fn(f64, f64) -> f64, left: f64, right: f64) -> Result<Panel> {
    let (length, err) = add_parts(right, -left);
    let half = 0.5 * length;
    let (mid, low) = add_parts(left, half);
    let center = finite(eval(mid, low + 0.5 * err))?;
    let sample = |t: f64| {
        let offset = half * t;
        let (hi, residual) = add_parts(mid, offset);
        let lo = low + residual + libm::fma(half, t, -offset) + 0.5 * err * (1.0 + t);
        finite(eval(hi, lo))
    };
    let mut gauss = 0.417_959_183_673_469_4 * center;
    let mut kronrod = 0.209_482_141_084_727_82 * center;
    let (mut min, mut max) = (center, center);
    for (node, kw, gw) in QUADRATURE {
        let l = sample(-node)?;
        let r = sample(node)?;
        min = min.min(l).min(r);
        max = max.max(l).max(r);
        kronrod += kw * (l + r);
        gauss += gw * (l + r);
    }
    let value = finite(kronrod * half)?;
    // A spike or a dip at either endpoint can sit on a large baseline.
    // Compare the edge excursion with the spread, not the absolute level.
    let first = finite(eval(left, 0.0))?;
    let last = finite(eval(right, 0.0))?;
    let excursion = (first.max(last) - max).max(min - first.min(last));
    let peak = min.abs().max(max.abs()).max(first.abs()).max(last.abs());
    let edge_error = if excursion > 0.5 * (max - min) {
        half * excursion
    } else {
        0.0
    };
    let error = finite(((kronrod - gauss) * half).abs().max(edge_error))?;
    Ok(Panel {
        left,
        right,
        value,
        error,
        peak,
        constant: (min == max && first == min && last == min).then_some(min),
    })
}

pub(super) fn compiled(
    p: &CompiledProgram,
    a: f64,
    b: f64,
    target: Option<f64>,
    breaks: Vec<f64>,
) -> Result<Number> {
    let mut points = Vec::new();
    let integrand = p.for_integration([a.min(b), a.max(b)], &mut points);
    let out = adaptive(
        &|x, low| integrand.eval_pair(x, low),
        a,
        b,
        target,
        breaks,
        &points,
        p.may_have_flat_tail(),
    )?;
    if a != b && integrand.missed_term() {
        return result(
            out.value,
            "gaussKronrod15",
            None,
            out.evaluations.unwrap_or_default(),
            "unresolved_narrow_feature",
        );
    }
    // A constant expression or a structural cancellation can establish
    // zero when a page of identical samples alone cannot.
    if out.status == Some("unresolved_narrow_feature") && out.value == 0.0 {
        use crate::OpCode::*;
        if p.constant() == Some(0.0)
            || matches!(
                p.ops(),
                [PushX, PushX, Sub] | [PushConst(0.0), PushX, Mul] | [PushX, PushConst(0.0), Mul]
            )
        {
            return result(
                0.0,
                "gaussKronrod15",
                Some(0.0),
                out.evaluations.unwrap_or_default(),
                "converged",
            );
        }
    }
    Ok(out)
}

pub(super) fn adaptive(
    eval: &impl Fn(f64, f64) -> f64,
    a: f64,
    b: f64,
    target: Option<f64>,
    mut breaks: Vec<f64>,
    points: &[f64],
    check_flat_tail: bool,
) -> Result<Number> {
    let target = tolerance(target)?;
    let (lo, hi) = (a.min(b), a.max(b));
    let width = finite(hi - lo)?;
    if breaks.len() > 200 || breaks.iter().any(|&x| !x.is_finite() || x <= lo || x >= hi) {
        return Err(domain(
            "Supply at most 200 breakpoints strictly inside the integration interval.",
        ));
    }
    if a == b {
        return result(0.0, "gaussKronrod15", Some(0.0), 0, "converged");
    }
    // Automatic knots are separate from the 200 explicit breakpoints.
    // A finite budget bounds both the initial panels and later refinements.
    let mut candidates: Vec<_> = points
        .iter()
        .copied()
        .filter(|&x| lo < x && x < hi)
        .collect();
    candidates.sort_by(f64::total_cmp);
    candidates.dedup();
    breaks.extend(candidates.into_iter().take(32));
    breaks.extend((1..16).map(|i| lo + (f64::from(i) / 16.0) * width));
    breaks.push(lo);
    breaks.push(hi);
    breaks.sort_by(f64::total_cmp);
    breaks.dedup();
    let mut panels = breaks
        .windows(2)
        .map(|w| panel(eval, w[0], w[1]))
        .collect::<Result<Vec<_>>>()?;
    // An exponential can underflow at every probe. A constant offset
    // must not turn that absence of information into a convergence claim.
    let no_variation = check_flat_tail
        && panels
            .first()
            .and_then(|p| p.constant)
            .is_some_and(|v| panels.iter().all(|p| p.constant == Some(v)));
    let mut evaluations = panels.len() * 17;
    loop {
        let mut sum = SumAccumulator::default();
        let mut error = SumAccumulator::default();
        let mut peak: f64 = 0.0;
        for p in &panels {
            sum.add(p.value);
            error.add(p.error);
            peak = peak.max(p.peak);
        }
        let value = finite(if a > b { -sum.value() } else { sum.value() })?;
        let error = finite(error.value())?;
        let status = if peak == 0.0 || no_variation {
            Some("unresolved_narrow_feature")
        } else if error <= target * (1.0 + value.abs()) {
            Some("converged")
        } else if evaluations + 34 > BUDGET {
            Some("budget_exhausted")
        } else {
            None
        };
        if let Some(status) = status {
            return result(
                value,
                "gaussKronrod15",
                (peak > 0.0 && !no_variation).then_some(error),
                evaluations,
                status,
            );
        }
        let Some((index, worst)) = panels
            .iter()
            .enumerate()
            .max_by(|(_, a), (_, b)| a.error.total_cmp(&b.error))
        else {
            return Err(domain("Integration requires a nonempty interval."));
        };
        let (left, right) = (worst.left, worst.right);
        let mid = left + 0.5 * (right - left);
        if mid == left || mid == right {
            return result(
                value,
                "gaussKronrod15",
                Some(error),
                evaluations,
                "unresolved_narrow_feature",
            );
        }
        panels[index] = panel(eval, left, mid)?;
        panels.push(panel(eval, mid, right)?);
        evaluations += 34;
    }
}

/// Double exponential change of variables on a bounded open interval. Compute
/// the distance from the nearer endpoint directly to avoid 1 - tanh cancellation.
pub(super) fn improper(p: &CompiledProgram, a: f64, b: f64, target: Option<f64>) -> Result<Number> {
    let target = tolerance(target)?;
    if a == b {
        return Err(domain(
            "An improper integral requires distinct finite endpoints.",
        ));
    }
    let (lo, hi) = (a.min(b), a.max(b));
    let width = finite(hi - lo)?;
    // Check the original bytecode here. Tanh-sinh uses open endpoints
    // and makes no interior cuts or changes of representation.
    let original = p.clone().observed_integrand();
    let center = finite(original.eval_pair(lo + width * 0.5, 0.0))?;
    let mut previous: Option<f64> = None;
    let mut stable = 0;
    let mut evaluations = 1;
    for level in 0..=8 {
        let divisions = 1 << level;
        let h = 1.0 / f64::from(divisions);
        let mut total = SumAccumulator::default();
        total.add((center * (core::f64::consts::FRAC_PI_4 * h)) * width);
        let mut tails = [f64::INFINITY; 2];
        let mut checkpoint = [0.0; 2];
        let mut prior = [0.0; 2];
        for i in 1..=6 * divisions {
            let t = f64::from(i) * h;
            let q = libm::exp(-core::f64::consts::PI * libm::sinh(t));
            let offset = width * (q / (1.0 + q));
            let weight =
                width * (core::f64::consts::PI * libm::cosh(t) * q / ((1.0 + q) * (1.0 + q)));
            for (side, x) in [lo + offset, hi - offset].into_iter().enumerate() {
                if x <= lo || x >= hi {
                    continue;
                }
                let term = finite(original.eval_pair(x, 0.0) * weight)?;
                total.add(term * h);
                tails[side] = term.abs();
                if i % divisions == 0 {
                    prior[side] = checkpoint[side];
                    checkpoint[side] = term.abs();
                }
                evaluations += 1;
            }
        }
        let value = finite(total.value())?;
        if let Some(old) = previous {
            let error = (value - old).abs().max(tails[0]).max(tails[1]);
            // Small amplitude alone cannot establish convergence: even a tiny
            // 1/x pole has a growing transformed tail. Check each end separately.
            let decaying = (0..2).all(|s| tails[s] == 0.0 || tails[s] < 0.5 * prior[s]);
            if decaying && error <= target * (1.0 + value.abs()) {
                stable += 1;
                if stable >= 2 && !original.missed_term() {
                    return result(
                        if a > b { -value } else { value },
                        "tanhSinh",
                        Some(error),
                        evaluations,
                        "converged",
                    );
                }
            } else {
                stable = 0;
            }
        }
        previous = Some(value);
    }
    Err(domain(
        "Improper integral diverges or its transformed tails did not converge within tolerance.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn unresolved_oscillation_returns_the_estimate_used_and_exact_work_count() {
        let count = Cell::new(0);
        let r = adaptive(
            &|x, _| {
                count.set(count.get() + 1);
                libm::sin(12_345.0 * x)
            },
            0.0,
            1.0,
            Some(1e-16),
            vec![],
            &[],
            false,
        )
        .unwrap();
        assert_eq!(r.evaluations, Some(count.get()));
        assert!(count.get() <= BUDGET);
        assert_eq!(r.status, Some("budget_exhausted"));
        assert!(r.assurance.error_estimate.is_some_and(|e| e > 1e-16));
        assert_eq!(r.assurance.rigorous_bound, None);
    }
}

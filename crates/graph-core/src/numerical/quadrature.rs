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
}

fn panel(eval: &impl Fn(f64) -> f64, left: f64, right: f64) -> Result<Panel> {
    let half = (right - left) * 0.5;
    let mid = left + half;
    let center = finite(eval(mid))?;
    let mut gauss = 0.417_959_183_673_469_4 * center;
    let mut kronrod = 0.209_482_141_084_727_82 * center;
    let mut interior_peak = center.abs();
    for (node, kw, gw) in QUADRATURE {
        let l = finite(eval(mid - half * node))?;
        let r = finite(eval(mid + half * node))?;
        interior_peak = interior_peak.max(l.abs()).max(r.abs());
        kronrod += kw * (l + r);
        gauss += gw * (l + r);
    }
    let value = finite(kronrod * half)?;
    // A breakpoint may mark a narrow spike missed by both open formulas.
    let edge_peak = finite(eval(left))?.abs().max(finite(eval(right))?.abs());
    let edge_error = if edge_peak > 2.0 * interior_peak {
        half * edge_peak
    } else {
        0.0
    };
    let error = finite(((kronrod - gauss) * half).abs().max(edge_error))?;
    Ok(Panel {
        left,
        right,
        value,
        error,
        peak: interior_peak.max(edge_peak),
    })
}

pub(super) fn ordinary(
    eval: &impl Fn(f64) -> f64,
    a: f64,
    b: f64,
    target: Option<f64>,
    mut breaks: Vec<f64>,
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
    breaks.extend((1..16).map(|i| lo + (f64::from(i) / 16.0) * width));
    breaks.push(lo);
    breaks.push(hi);
    breaks.sort_by(f64::total_cmp);
    breaks.dedup();
    let mut panels = breaks
        .windows(2)
        .map(|w| panel(eval, w[0], w[1]))
        .collect::<Result<Vec<_>>>()?;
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
        let status = if peak == 0.0 {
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
                (peak > 0.0).then_some(error),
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
    let center = finite(p.eval(lo + width * 0.5))?;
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
                let term = finite(p.eval(x) * weight)?;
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
                if stable >= 2 {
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
        let r = ordinary(
            &|x| {
                count.set(count.get() + 1);
                libm::sin(12_345.0 * x)
            },
            0.0,
            1.0,
            Some(1e-16),
            vec![],
        )
        .unwrap();
        assert_eq!(r.evaluations, Some(count.get()));
        assert!(count.get() <= BUDGET);
        assert_eq!(r.status, Some("budget_exhausted"));
        assert!(r.assurance.error_estimate.is_some_and(|e| e > 1e-16));
        assert_eq!(r.assurance.rigorous_bound, None);
    }
}

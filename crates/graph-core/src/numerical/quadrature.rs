use super::{domain, finite, CompiledProgram, Number, Result, SumAccumulator, QUADRATURE};

const BUDGET: usize = 16_384;
const POLE: &str = "The interval contains a possible pole.";
const SAMPLED: &str =
    "The error estimate is heuristic. Finite samples can miss narrow peaks or interior singularities.";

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
    out.assurance.limitations = &[SAMPLED];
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

/// Removable points of `p` among `candidates`: no value there, but a limit
/// (see `CompiledProgram::removable_at`).
fn removable_points(p: &CompiledProgram, candidates: impl IntoIterator<Item = f64>) -> Vec<f64> {
    candidates
        .into_iter()
        .filter(|&x| !p.eval(x).is_finite() && p.removable_at(x))
        .collect()
}

/// At or next to a removable point the 0/0 form can round to a non-finite
/// value. Use the value 2^-24 away on the same side instead; anywhere else
/// a non-finite value is returned unchanged and refused as before.
fn near_removable(p: &CompiledProgram, removable: &[f64], x: f64, v: f64) -> f64 {
    if v.is_finite() {
        return v;
    }
    removable
        .iter()
        .find(|&&r| (x - r).abs() <= 1e-6 * r.abs().max(1.0))
        .map_or(v, |&r| {
            let side = if x < r { -1.0 } else { 1.0 };
            p.eval(r + side * libm::scalbn(r.abs().max(1.0), -24))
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
    // Only offer a change of method on an endpoint failure. Keep the
    // ordinary integral strict, including breakpoint and tolerance errors.
    let review = breaks.is_empty()
        && a != b
        && (b - a).is_finite()
        && target.is_none_or(|t| t.is_finite() && t > 0.0);
    let removable = removable_points(p, points.iter().chain(&breaks).copied().chain([a, b]));
    let out = adaptive(
        &|x, low| near_removable(p, &removable, x, integrand.eval_pair(x, low)),
        a,
        b,
        target,
        breaks,
        &points,
        p.may_have_flat_tail(),
    )
    .map_err(|mut error| {
        if review && error.code == "domain_error" {
            let end = [("a", a), ("b", b)]
                .into_iter()
                .find(|(_, x)| !p.eval(*x).is_finite());
            if let Some((field, _)) = end {
                if integrand.possible_pole {
                    return domain(POLE);
                }
                if (1..8).all(|i| p.eval(a + (b - a) * (f64::from(i) / 8.0)).is_finite()) {
                    error.field = Some(field.to_owned());
                    error.message = "No finite value at an integration endpoint.".to_owned();
                }
            }
        }
        error
    })?;
    if a != b && integrand.unresolved() {
        let mut uncertain = result(
            out.value,
            "gaussKronrod15",
            None,
            out.evaluations.unwrap_or_default(),
            "unresolved_narrow_feature",
        )?;
        if integrand.possible_pole {
            uncertain.assurance.limitations = &[POLE, SAMPLED];
        }
        return Ok(uncertain);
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

// The trapezoid grids are nested. At double resolution the even nodes
// already contributed half their old weight. Only sample the odd nodes.
struct OpenPiece {
    left: f64,
    right: f64,
    value: f64,
    tail: f64,
    extent: u32,
}

impl OpenPiece {
    fn new(left: f64, right: f64, eval: &impl Fn(f64, f64) -> f64) -> Result<Self> {
        let (width, rem) = add_parts(right, -left);
        let (x, low) = add_parts(left, 0.5 * width);
        let center = finite(eval(x, low + 0.5 * rem))?;
        let value = finite((center * core::f64::consts::FRAC_PI_4) * width)?;
        // Use the furthest whole step whose distance is still a normal
        // number. Underflow is not evidence that the tail has decayed.
        let extent = (3..=6u32)
            .rev()
            .find(|&k| {
                let q = libm::exp(-core::f64::consts::PI * libm::sinh(f64::from(k)));
                (width * (q / (1.0 + q))).is_normal()
            })
            .ok_or_else(|| domain("Insufficient resolution near an integration endpoint."))?;
        Ok(Self {
            left,
            right,
            extent,
            value,
            tail: 0.0,
        })
    }

    fn refine(&mut self, divisions: u32, eval: &impl Fn(f64, f64) -> f64) -> Result<f64> {
        let width = self.right - self.left;
        let first = divisions == 1;
        let h = 1.0 / f64::from(divisions);
        let mut sum = SumAccumulator::default();
        sum.add(if first { self.value } else { self.value * 0.5 });
        let mut prior = [0.0; 2];
        for i in (1..=self.extent * divisions).step_by(if first { 1 } else { 2 }) {
            let t = f64::from(i) * h;
            let q = libm::exp(-core::f64::consts::PI * libm::sinh(t));
            let offset = width * (q / (1.0 + q));
            let weight =
                width * (core::f64::consts::PI * libm::cosh(t) * q / ((1.0 + q) * (1.0 + q)));
            let nodes = [add_parts(self.left, offset), add_parts(self.right, -offset)];
            for (side, (x, low)) in nodes.into_iter().enumerate() {
                let term = finite(eval(x, low) * weight)?;
                sum.add(term * h);
                // The same terminal nodes occur on every grid. Require
                // decay separately on each side even for tiny numerators.
                if first && i == self.extent - 1 {
                    prior[side] = term.abs();
                }
                if first && i == self.extent {
                    if term != 0.0 && term.abs() >= 0.5 * prior[side] {
                        return Err(domain(
                            "The transformed integrand does not decay at an endpoint.",
                        ));
                    }
                    self.tail = self.tail.max(term.abs());
                }
            }
        }
        let next = finite(sum.value())?;
        let error = (next - self.value).abs().max(self.tail);
        self.value = next;
        Ok(error)
    }
}

/// Double exponential change of variables on a bounded open interval.
/// Keep each distance from its own endpoint. Even when the rounded
/// coordinate equals that endpoint its low part is still significant.
pub(super) fn improper(p: &CompiledProgram, a: f64, b: f64, target: Option<f64>) -> Result<Number> {
    let target = tolerance(target)?;
    if a == b {
        return Err(domain(
            "An improper integral requires distinct finite endpoints.",
        ));
    }
    let (lo, hi) = (a.min(b), a.max(b));
    finite(hi - lo)?;
    let mut points = Vec::new();
    let integrand = p.for_integration([lo, hi], &mut points);
    if integrand.possible_pole {
        return Err(domain(POLE));
    }
    points.retain(|&x| lo < x && x < hi);
    points.sort_by(f64::total_cmp);
    points.dedup();
    if points.len() > 32 {
        return Err(domain("Too many interior features. Use shorter intervals."));
    }
    // A break introduced by the rule must be finite. Never erase a
    // singularity by treating it as two independent open endpoints.
    // The pole check examined both endpoints of the original program.
    let mut evaluations = 2usize;
    let removable = removable_points(p, points.iter().copied());
    for &x in &points {
        // A removable point (sin(x)/x at 0) may split the interval; any
        // other non-finite break is a singularity and stays refused.
        if !removable.contains(&x) {
            finite(p.eval(x))?;
        }
        evaluations += 1;
    }
    let integrand_eval =
        |x: f64, low: f64| near_removable(p, &removable, x, integrand.eval_pair(x, low));
    points.insert(0, lo);
    points.push(hi);
    let mut pieces = Vec::new();
    for pair in points.windows(2) {
        pieces.push(OpenPiece::new(pair[0], pair[1], &integrand_eval)?);
        evaluations += 1;
    }
    let mut stable = 0;
    for level in 0..=10 {
        let divisions = 1u32 << level;
        let increment =
            divisions.max(2) as usize * pieces.iter().map(|p| p.extent as usize).sum::<usize>();
        if evaluations + increment > BUDGET {
            break;
        }
        let mut total = SumAccumulator::default();
        let mut error = 0.0;
        for piece in &mut pieces {
            // Compare refinements before summing. Cancellation between
            // neighbouring pieces must not conceal their separate errors.
            error += piece.refine(divisions, &integrand_eval)?;
            total.add(piece.value);
        }
        evaluations += increment;
        let value = finite(total.value())?;
        if level > 0 && error <= target * (1.0 + value.abs()) {
            stable += 1;
            if stable >= 2 && !integrand.unresolved() {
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

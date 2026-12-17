//! Separable harmonic fit and damped nonlinear least squares for a logistic
//! curve. Both optimize the squared residuals in the original response units.
use super::{domain, finite, least_squares, sum, Fitted, Polynomial, Result};
use core::f64::consts::{PI, TAU};

struct Scaled {
    t: Vec<f64>,
    y: Vec<f64>,
    lo: f64,
    span: f64,
    scale: f64,
}

fn standardized(x: &[f64], y: &[f64]) -> Result<Scaled> {
    let lo = x.iter().copied().fold(f64::INFINITY, f64::min);
    let hi = x.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let span = finite(hi - lo)?;
    let amplitude = y.iter().map(|v| v.abs()).fold(0., f64::max);
    if span == 0. || amplitude == 0. || y.iter().all(|&v| v == y[0]) {
        return Err(domain("A nonlinear fit requires variation in x and y."));
    }
    Ok(Scaled {
        t: x.iter().map(|v| (v - lo) / span).collect(),
        y: y.iter().map(|v| v / amplitude).collect(),
        lo,
        span,
        scale: amplitude,
    })
}

fn harmonic(cycles: f64, t: &[f64], y: &[f64], weights: &[f64]) -> Result<([f64; 3], f64)> {
    let angular_frequency = cycles * TAU;
    let (sin, cos): (Vec<_>, Vec<_>) = t
        .iter()
        .map(|x| libm::sincos(angular_frequency * x))
        .unzip();
    let cols = vec![sin, cos, vec![1.; t.len()]];
    let c = least_squares(cols, y, weights)?;
    let error = sum(t.iter().zip(y).zip(weights).map(|((v, obs), w)| {
        let (s, h) = libm::sincos(angular_frequency * v);
        let residual = obs - (c[0] * s + c[1] * h + c[2]);
        residual * residual * w
    }));
    Ok(([c[0], c[1], c[2]], finite(error)?))
}

fn refine_frequency(mut left: f64, mut right: f64, t: &[f64], y: &[f64], weights: &[f64]) -> f64 {
    let objective = |f| harmonic(f, t, y, weights).map_or(f64::INFINITY, |r| r.1);
    let g = 0.6180339887498949;
    let mut low = right - g * (right - left);
    let mut high = left + g * (right - left);
    let mut a = objective(low);
    let mut b = objective(high);
    for _ in 0..64 {
        if a <= b {
            right = high;
            high = low;
            b = a;
            low = right - g * (right - left);
            a = objective(low);
        } else {
            left = low;
            low = high;
            a = b;
            high = left + g * (right - left);
            b = objective(high);
        }
    }
    if a <= b {
        low
    } else {
        high
    }
}

pub(super) fn sinusoidal(x: &[f64], y: &[f64], weights: &[f64]) -> Result<Fitted> {
    let Scaled {
        t,
        y,
        lo,
        span,
        scale,
    } = standardized(x, y)?;
    let mut order: Vec<_> = (0..t.len()).collect();
    order.sort_by(|&i, &j| t[i].total_cmp(&t[j]));
    let distinct = 1 + order
        .windows(2)
        .filter(|pair| t[pair[0]] != t[pair[1]])
        .count();
    if distinct < 4 {
        return Err(domain("A sinusoidal fit needs four distinct abscissae."));
    }
    let count = order.len().min(192);
    let indices = (0..count).map(|i| order[i * (order.len() - 1) / (count - 1)]);
    let (small_t, small_y): (Vec<_>, Vec<_>) = indices.clone().map(|i| (t[i], y[i])).unzip();
    let small_weights: Vec<_> = indices.map(|i| weights[i]).collect();
    // Search up to the mean-sampling Nyquist frequency or 64 cycles per
    // observed span. At each frequency amplitude, phase and offset are linear.
    let upper = ((distinct - 1) as f64 * 0.5).min(64.);
    let step = 0.125;
    let mut candidates = Vec::new();
    let mut prev_prev = f64::INFINITY;
    let mut prev = f64::INFINITY;
    let mut f = 0.0625;
    while f <= upper + step {
        let error = if f <= upper {
            harmonic(f, &small_t, &small_y, &small_weights).map_or(f64::INFINITY, |r| r.1)
        } else {
            f64::INFINITY
        };
        if prev.is_finite() && prev <= prev_prev && prev <= error {
            candidates.push((prev, f - step));
        }
        prev_prev = prev;
        prev = error;
        f += step;
    }
    candidates.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut best = None;
    let mut error = f64::INFINITY;
    for &(_, f) in candidates.iter().take(4) {
        let freq = refine_frequency(
            (f - step).max(0.015625),
            (f + step).min(upper),
            &t,
            &y,
            weights,
        );
        if let Ok((c, sse)) = harmonic(freq, &t, &y, weights) {
            if sse < error {
                error = sse;
                best = Some((freq, c));
            }
        }
    }
    let (frequency, c) =
        best.ok_or_else(|| domain("Could not identify a sinusoidal oscillation."))?;
    let a = finite(libm::hypot(c[0], c[1]) * scale)?;
    let b = finite(TAU * frequency / span)?;
    let phase = libm::atan2(c[1], c[0]);
    let raw = finite(phase - b * lo)?;
    let angle = (raw + PI).rem_euclid(TAU) - PI;
    let d = finite(c[2] * scale)?;
    let expression = format!("({a:e})*sin(({b:e})*(x-({lo:e}))+({phase:e}))+({d:e})");
    Ok(Fitted {
        // Golden-section iterations in the selected frequency bracket.
        iterations: Some(64),
        coefficients: vec![a, b, angle, d],
        expression,
        evaluator: Box::new(move |x| a * libm::sin(b * (x - lo) + phase) + d),
        r: None,
        summary_points: Vec::new(),
    })
}

fn sigmoid(z: f64) -> f64 {
    if z >= 0. {
        1. / (1. + libm::exp(-z))
    } else {
        let e = libm::exp(z);
        e / (1. + e)
    }
}

fn logistic_error(p: &[f64; 3], t: &[f64], y: &[f64], weights: &[f64]) -> f64 {
    sum(t.iter().zip(y).zip(weights).map(|((v, obs), w)| {
        let r = obs - p[2] * sigmoid(p[0] + p[1] * v);
        r * r * w
    }))
}

// The matrix includes LM diagonal damping and is only 3 x 3.
fn solve(mut a: [[f64; 4]; 3]) -> Option<[f64; 3]> {
    for i in 0..3 {
        let pivot = (i..3).max_by(|&j, &k| a[j][i].abs().total_cmp(&a[k][i].abs()))?;
        a.swap(i, pivot);
        let v = a[i][i];
        if v.abs() <= f64::MIN_POSITIVE {
            return None;
        }
        for n in &mut a[i][i..] {
            *n /= v;
        }
        let row = a[i];
        for (j, other) in a.iter_mut().enumerate() {
            if j != i {
                let factor = other[i];
                for k in i..4 {
                    other[k] -= factor * row[k];
                }
            }
        }
    }
    Some([a[0][3], a[1][3], a[2][3]])
}

fn optimize(
    mut p: [f64; 3],
    t: &[f64],
    y: &[f64],
    weights: &[f64],
) -> Option<([f64; 3], f64, u32)> {
    let mut loss = logistic_error(&p, t, y, weights);
    let mut damping = 0.001;
    let total = sum(weights.iter().copied());
    for iteration in 1..=160 {
        let mut matrix = [[0.; 4]; 3];
        for ((&x, &obs), &w) in t.iter().zip(y).zip(weights) {
            let s = sigmoid(p[0] + p[1] * x);
            let slope = p[2] * s * (1. - s);
            let j = [slope, slope * x, s];
            let residual = obs - p[2] * s;
            for k in 0..3 {
                matrix[k][3] += residual * j[k] * w;
                for h in 0..3 {
                    matrix[k][h] += j[k] * j[h] * w;
                }
            }
        }
        let gradient = matrix.iter().map(|r| r[3].abs()).fold(0., f64::max);
        if gradient < 2e-14 * (1. + libm::sqrt(loss / total)) * total {
            return Some((p, loss, iteration));
        }
        for (i, row) in matrix.iter_mut().enumerate() {
            row[i] += damping * row[i].max(1e-15);
        }
        let d = solve(matrix)?;
        let next = [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
        let actual = logistic_error(&next, t, y, weights);
        if actual < loss {
            let converged = (loss - actual) <= 1e-14 * loss
                || d.iter()
                    .zip(p)
                    .all(|(v, old)| v.abs() <= 2e-14 * (1. + old.abs()));
            p = next;
            loss = actual;
            damping = (damping / 4.).max(1e-15);
            if converged {
                return Some((p, loss, iteration));
            }
        } else {
            damping *= 8.;
            if damping > 1e16 {
                break;
            }
        }
    }
    None
}

// For 1/y = u + v*exp(k*t), the ratio of successive differences at three
// ordered abscissae depends only on k. This identifies the carrying capacity
// even when only the initial growth or upper shoulder has been observed.
fn reciprocal_seed(t: &[f64], y: &[f64]) -> Option<[f64; 3]> {
    let first = t.iter().position(|&x| x == 0.)?;
    let last = t.iter().position(|&x| x == 1.)?;
    let middle = (0..t.len())
        .filter(|&i| t[i] > 0. && t[i] < 1.)
        .min_by(|&i, &j| (t[i] - 0.5).abs().total_cmp(&(t[j] - 0.5).abs()))?;
    let u = [1. / y[first], 1. / y[middle], 1. / y[last]];
    let ratio = (u[2] - u[1]) / (u[1] - u[0]);
    if !ratio.is_finite() || ratio <= 0. {
        return None;
    }
    let gap = t[middle];
    let observed = libm::log(ratio);
    let log_abs_expm1 = |z: f64| {
        if z > 40. {
            z + libm::log1p(-libm::exp(-z))
        } else {
            libm::log(libm::expm1(z).abs())
        }
    };
    let log_ratio = |k: f64| {
        if k == 0. {
            libm::log((1. - gap) / gap)
        } else {
            log_abs_expm1(k * (1. - gap)) - log_abs_expm1(-k * gap)
        }
    };
    let (mut low, mut high) = (-1024., 1024.);
    if observed <= log_ratio(low) || observed >= log_ratio(high) {
        return None;
    }
    for _ in 0..72 {
        let k = (low + high) * 0.5;
        if log_ratio(k) < observed {
            low = k;
        } else {
            high = k;
        }
    }
    let k = (low + high) * 0.5;
    let intercept = u[0] - (u[1] - u[0]) / libm::expm1(k * gap);
    let p = [
        -libm::log((u[0] - intercept) / intercept),
        -k,
        1. / intercept,
    ];
    p.iter().all(|v| v.is_finite()).then_some(p)
}

pub(super) fn logistic(x: &[f64], y: &[f64], weights: &[f64]) -> Result<Fitted> {
    let Scaled {
        t,
        y,
        lo,
        span,
        scale,
    } = standardized(x, y)?;
    let sign = if sum(y.iter().zip(weights).map(|(v, w)| v * w)) >= 0. {
        1.
    } else {
        -1.
    };
    let peak = y.iter().map(|obs| sign * obs).fold(0., f64::max);
    let initial = reciprocal_seed(&t, &y).and_then(|p| optimize(p, &t, &y, weights));
    let mut best = initial.map(|(p, _, iterations)| (p, iterations));
    let mut best_loss = initial.map_or(f64::INFINITY, |(_, loss, _)| loss);
    for factor in [1.01, 1.25, 2., 5., 20.] {
        let c = sign * peak * factor;
        let logits: Vec<_> = y
            .iter()
            .map(|obs| {
                let p = (obs / c).clamp(1e-5, 1. - 1e-5);
                libm::log(p / (1. - p))
            })
            .collect();
        let start = Polynomial::fit(&t, &logits, weights, 1)?.expanded()?;
        if let Some((p, loss, iterations)) = optimize([start[0], start[1], c], &t, &y, weights) {
            if loss < best_loss {
                best = Some((p, iterations));
                best_loss = loss;
            }
        }
    }
    let (p, iterations) = best.ok_or_else(|| domain("A finite logistic fit did not converge."))?;
    // Check identifiability at the attained solution as damping can hide a
    // singular Jacobian (duplicate x or an unobserved asymptote).
    let mut jac = vec![Vec::new(); 3];
    for &v in &t {
        let s = sigmoid(p[0] + p[1] * v);
        let d = p[2] * s * (1. - s);
        jac[0].push(d);
        jac[1].push(d * v);
        jac[2].push(s);
    }
    least_squares(jac, &y, weights)?;
    let b = finite(p[1] / span)?;
    let a = finite(libm::exp(b * lo - p[0]))?;
    if a <= 0. {
        return Err(domain(
            "The logistic coefficient is outside the finite range.",
        ));
    }
    let c = finite(p[2] * scale)?;
    let expression = format!("({c:e})/(1+exp(-(({:e})+({b:e})*(x-({lo:e})))))", p[0]);
    Ok(Fitted {
        iterations: Some(iterations),
        coefficients: vec![a, b, c],
        expression,
        evaluator: Box::new(move |v| c * sigmoid(p[0] + b * (v - lo))),
        r: None,
        summary_points: Vec::new(),
    })
}

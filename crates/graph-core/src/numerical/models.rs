//! Two-variable fits in the coefficient order printed in the Statistics lab.
//! Predictions and saved polynomials use the centered fit even when expanding
//! coefficients in the original coordinate system would lose precision.
use super::{domain, finite, median, Result, ShiftedMoments, SumAccumulator};
use crate::assurance::Assurance;
use serde::{Deserialize, Serialize};

mod nonlinear;

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Model {
    LinearAxB,
    LinearABx,
    MedMed,
    Quadratic,
    Cubic,
    Quartic,
    Logarithmic,
    ExponentialE,
    ExponentialBase,
    Power,
    Sinusoidal,
    Logistic,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub model: Model,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
    pub forecast_at: Option<f64>,
    #[serde(default, alias = "freq")]
    pub frequency: Option<Vec<u64>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fit {
    coefficients: Vec<f64>,
    r: Option<f64>,
    r_squared: Option<f64>,
    r_squared_original: Option<f64>,
    transformed_r: Option<f64>,
    transformed_r_squared: Option<f64>,
    raw_correlation: Option<f64>,
    r_squared_scale: &'static str,
    mse: Option<f64>,
    predictions: Vec<Option<f64>>,
    residuals: Vec<Option<f64>>,
    excluded_rows: Vec<usize>,
    converged: Option<bool>,
    iterations: Option<u32>,
    residual_rms: f64,
    forecast: Option<f64>,
    expression: String,
    curve: Vec<[f64; 2]>,
    summary_points: Vec<[f64; 2]>,
    #[serde(flatten)]
    assurance: Assurance,
}

/// Validate replication counts without allocating per replicated observation.
pub(super) fn frequencies(n: usize, weights: Option<&[u64]>) -> Result<Vec<f64>> {
    if n == 0 || n > 4096 {
        return Err(domain("Supply 1 to 4096 observations."));
    }
    let Some(weights) = weights else {
        return Ok(vec![1.; n]);
    };
    if weights.len() != n {
        return Err(domain("Frequency and data lists must have equal length."));
    }
    let total = weights
        .iter()
        .try_fold(0u64, |s, &w| s.checked_add(w))
        .filter(|&sum| (1..=1_000_000_000).contains(&sum))
        .ok_or_else(|| domain("Total frequency must be between 1 and 1000000000."))?;
    // Preserve v1 inputs that could previously be expanded in 4096 slots.
    if n > 999 && total > 4096 {
        return Err(domain("Large frequencies support at most 999 input rows."));
    }
    Ok(weights.iter().map(|&w| w as f64).collect())
}

fn sum(values: impl IntoIterator<Item = f64>) -> f64 {
    let mut acc = SumAccumulator::default();
    for value in values {
        acc.add(value);
    }
    acc.value()
}
// Twice-reorthogonalized modified Gram-Schmidt in the frequency-weighted inner product.
fn least_squares(mut cols: Vec<Vec<f64>>, y: &[f64], weights: &[f64]) -> Result<Vec<f64>> {
    let dot =
        |a: &[f64], b: &[f64]| sum(a.iter().zip(b).zip(weights).map(|((&x, &y), &w)| x * y * w));
    let rank_tolerance = 1e-13 * libm::sqrt(sum(weights.iter().copied()));
    let size = cols.len();
    let mut r = [[0.0; 5]; 5];
    let mut c = vec![0.0; size];
    for j in 0..size {
        let (previous, next) = cols.split_at_mut(j);
        let col = &mut next[0];
        for _ in 0..2 {
            for (i, unit) in previous.iter().enumerate() {
                let projection = dot(col, unit);
                r[i][j] += projection;
                for (v, u) in col.iter_mut().zip(unit) {
                    *v -= projection * u;
                }
            }
        }
        let norm = finite(libm::sqrt(dot(col, col)))?;
        if norm <= rank_tolerance {
            return Err(domain("The regression design is rank deficient."));
        }
        r[j][j] = norm;
        for v in col.iter_mut() {
            *v /= norm;
        }
        c[j] = dot(col, y);
    }
    for j in (0..size).rev() {
        c[j] = finite((c[j] - sum((j + 1..size).map(|i| r[j][i] * c[i]))) / r[j][j])?;
    }
    Ok(c)
}

// A transformed positive result cannot be exactly zero. The same holds
// for a nonzero leading coefficient after a change of units.
pub(super) fn model_value(value: f64, nonzero: bool) -> Result<f64> {
    if nonzero && value == 0. {
        return Err(crate::GraphError::new(
            "precision_loss",
            None,
            "A nonzero model value is below the available resolution. Change units.",
            None,
        ));
    }
    finite(value)
}

pub(super) struct Polynomial {
    origin: f64,
    offset: f64,
    y_origin: f64,
    scale: f64,
    ascending: Vec<f64>,
}
impl Polynomial {
    pub(super) fn fit(x: &[f64], y: &[f64], weights: &[f64], degree: usize) -> Result<Self> {
        let moments = ShiftedMoments::compute(x, Some(weights))?;
        let scale = finite(
            x.iter()
                .map(|&v| moments.centered(v).abs())
                .fold(0.0, f64::max),
        )?;
        if scale == 0.0 {
            return Err(domain("Regression requires variation in x."));
        }
        let normalized: Vec<_> = x.iter().map(|&v| moments.centered(v) / scale).collect();
        let mut cols = vec![vec![1.0; x.len()]];
        for j in 0..degree {
            cols.push(
                cols[j]
                    .iter()
                    .zip(&normalized)
                    .map(|(a, t)| a * t)
                    .collect(),
            );
        }
        let y_origin = y[0];
        let dy: Vec<_> = y.iter().map(|&v| v - y_origin).collect();
        Ok(Self {
            origin: moments.origin,
            offset: moments.mean_offset,
            y_origin,
            scale,
            ascending: least_squares(cols, &dy, weights)?,
        })
    }
    // A local response coordinate keeps sub-ULP residuals available before
    // adding a large baseline. Exponentiation restores the original units,
    // so only the untransformed response has an additive baseline.
    pub(super) fn response_origin(&self, log_y: bool) -> f64 {
        if log_y {
            0.0
        } else {
            self.y_origin
        }
    }
    pub(super) fn response_delta(&self, x: f64, log_y: bool) -> f64 {
        let t = ((x - self.origin) - self.offset) / self.scale;
        let delta = self.ascending.iter().rev().fold(0., |s, a| s * t + a);
        if log_y {
            libm::exp(self.y_origin + delta)
        } else {
            delta
        }
    }
    pub(super) fn expanded(&self) -> Result<Vec<f64>> {
        let mut c = Vec::<f64>::new();
        for &v in self.ascending.iter().rev() {
            let mut next = vec![0.0; c.len() + 1];
            next[0] = v;
            for (i, &a) in c.iter().enumerate() {
                next[i] -= (a / self.scale) * self.offset;
                next[i] -= (a / self.scale) * self.origin;
                next[i + 1] += a / self.scale;
            }
            c = next;
        }
        c[0] += self.y_origin;
        if let (Some(&lead), Some(&expanded)) = (self.ascending.last(), c.last()) {
            model_value(expanded, lead != 0.)?;
        }
        c.into_iter().map(finite).collect()
    }
    fn expression(&self, x: &str) -> String {
        let t = format!(
            "((({x}-({:e}))-({:e}))/({:e}))",
            self.origin, self.offset, self.scale
        );
        let mut terms = self.ascending.iter().rev();
        let mut expr = format!("({:e})", terms.next().copied().unwrap_or_default());
        for a in terms {
            expr = format!("({expr}*{t}+({a:e}))");
        }
        format!("(({:e})+{expr})", self.y_origin)
    }
}

struct Fitted {
    iterations: Option<u32>,
    coefficients: Vec<f64>,
    expression: String,
    evaluator: Box<dyn Fn(f64) -> f64>,
    r: Option<f64>,
    summary_points: Vec<[f64; 2]>,
}

fn positive_log(x: f64) -> Result<f64> {
    if x > 0.0 {
        finite(libm::log(x))
    } else {
        Err(domain("Log-transformed values must be positive."))
    }
}
fn transformed(values: &[f64], log: bool) -> Result<Vec<f64>> {
    if log {
        values.iter().copied().map(positive_log).collect()
    } else {
        Ok(values.to_vec())
    }
}

fn least_squares_fit(model: Model, x: &[f64], y: &[f64], weights: &[f64]) -> Result<(Fitted, f64)> {
    use Model::*;
    let degree = match model {
        Quadratic => 2,
        Cubic => 3,
        Quartic => 4,
        _ => 1,
    };
    let log_x = matches!(model, Logarithmic | Power);
    let log_y = matches!(model, ExponentialE | ExponentialBase | Power);
    let tx = transformed(x, log_x)?;
    let ty = transformed(y, log_y)?;
    let p = Polynomial::fit(&tx, &ty, weights, degree)?;
    let mut coefficients = p.expanded()?;
    if log_y {
        coefficients[0] = model_value(libm::exp(coefficients[0]), true)?;
    }
    if model == ExponentialBase {
        coefficients[1] = model_value(libm::exp(coefficients[1]), true)?;
    }
    if matches!(model, Quadratic | Cubic | Quartic) {
        coefficients.reverse();
    }
    let mut expression = p.expression(if log_x { "ln(x)" } else { "x" });
    if log_y {
        expression = format!("exp({expression})");
    }
    let origin = p.response_origin(log_y);
    let evaluator =
        Box::new(move |v| p.response_delta(if log_x { libm::log(v) } else { v }, log_y));
    Ok((
        Fitted {
            iterations: None,
            coefficients,
            evaluator,
            expression,
            r: if degree == 1 {
                super::regression::shifted_correlation(&tx, &ty, Some(weights))?
            } else {
                None
            },
            summary_points: Vec::new(),
        },
        origin,
    ))
}

fn weighted_median(mut group: Vec<(f64, usize)>, count: usize) -> Result<f64> {
    group.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (mut left, mut end) = (None, 0);
    for (v, w) in group {
        end += w;
        if end > (count - 1) / 2 && left.is_none() {
            left = Some(v);
        }
        if end > count / 2 {
            return Ok(median(&[left.unwrap_or(v), v]));
        }
    }
    Err(domain("The median group is empty."))
}

fn med_med(x: &[f64], y: &[f64], weights: &[f64], n: usize) -> Result<Fitted> {
    let mut pairs: Vec<_> = x
        .iter()
        .zip(y)
        .zip(weights)
        .map(|((&x, &y), &w)| (x, y, w as usize))
        .collect();
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)));
    let side = (n + 1) / 3;
    let mut points = Vec::with_capacity(3);
    for (start, stop) in [(0, side), (side, n - side), (n - side, n)] {
        let (mut xs, mut ys) = (Vec::new(), Vec::new());
        let mut begin = 0;
        for &(x, y, w) in &pairs {
            let end = begin + w;
            let overlap = end.min(stop).saturating_sub(begin.max(start));
            if overlap > 0 {
                xs.push((x, overlap));
                ys.push((y, overlap));
            }
            begin = end;
        }
        points.push([
            weighted_median(xs, stop - start)?,
            weighted_median(ys, stop - start)?,
        ]);
    }
    let a = finite((points[2][1] - points[0][1]) / (points[2][0] - points[0][0]))?;
    let b = finite(sum(points.iter().map(|p| p[1] - a * p[0])) / 3.0)?;
    Ok(Fitted {
        iterations: None,
        coefficients: vec![a, b],
        expression: format!("({a:e})*x+({b:e})"),
        evaluator: Box::new(move |v| a * v + b),
        r: None,
        summary_points: points,
    })
}

pub fn fit(req: Request) -> Result<Fit> {
    use Model::*;
    if req.x.len() != req.y.len() {
        return Err(domain("Use matching lists of x and y observations."));
    }
    let frequencies = frequencies(req.x.len(), req.frequency.as_deref())?;
    let mut excluded_rows = Vec::new();
    let (mut x, mut y, mut weights) = (Vec::new(), Vec::new(), Vec::new());
    for (i, &w) in frequencies.iter().enumerate() {
        if w == 0. {
            excluded_rows.push(i);
        } else {
            x.push(finite(req.x[i])?);
            y.push(finite(req.y[i])?);
            weights.push(w);
        }
    }
    let total = sum(weights.iter().copied()) as usize;
    let size = match req.model {
        MedMed | Quadratic | Logistic => 3,
        Cubic | Sinusoidal => 4,
        Quartic => 5,
        _ => 2,
    };
    if total < size {
        return Err(domain("Insufficient observations for this regression."));
    }
    let line = if matches!(req.model, LinearAxB | LinearABx) {
        Some(super::regression::Line::fit(&x, &y, Some(&weights))?)
    } else {
        None
    };
    let (fitted, response_origin) = if let Some(line) = line.clone() {
        let coefficients = if req.model == LinearAxB {
            vec![line.slope, line.intercept]
        } else {
            vec![line.intercept, line.slope]
        };
        (
            Fitted {
                coefficients,
                expression: line.expression(),
                r: line.correlation,
                evaluator: Box::new(move |v| line.predict(v)),
                summary_points: Vec::new(),
                iterations: None,
            },
            0.,
        )
    } else {
        match req.model {
            MedMed => (med_med(&x, &y, &weights, total)?, 0.),
            Sinusoidal => (nonlinear::sinusoidal(&x, &y, &weights)?, 0.),
            Logistic => (nonlinear::logistic(&x, &y, &weights)?, 0.),
            m => least_squares_fit(m, &x, &y, &weights)?,
        }
    };
    let positive = matches!(req.model, ExponentialE | ExponentialBase | Power);
    let restore = |delta: f64| model_value(response_origin + delta, positive);
    let predict = |v: f64| restore((fitted.evaluator)(v));
    let mut predictions = vec![None; req.x.len()];
    let mut residuals = vec![None; req.x.len()];
    for (i, _) in frequencies.iter().enumerate().filter(|(_, w)| **w > 0.) {
        let delta = (fitted.evaluator)(req.x[i]);
        let prediction = restore(delta)?;
        let r = finite(match line.as_ref() {
            Some(line) => line.residual(req.x[i], req.y[i]),
            None => (req.y[i] - response_origin) - delta,
        })?;
        predictions[i] = Some(prediction);
        residuals[i] = Some(r);
    }
    let has_mse = total > size && req.model != MedMed;
    let (residual_rms, mse) = {
        // Scale before squaring, including when the unit of measurement
        // makes the mean square too large or too small to represent.
        let scale = residuals
            .iter()
            .flatten()
            .map(|v| v.abs())
            .fold(0., f64::max);
        if scale == 0. {
            (0., has_mse.then_some(0.))
        } else {
            let relative = sum(residuals.iter().zip(&frequencies).filter_map(|(v, &w)| {
                let d = v.as_ref()? / scale;
                Some(d * d * w)
            }));
            let rms = finite(scale * libm::sqrt(relative / total as f64))?;
            let mse = has_mse
                .then(|| scale * (scale * (relative / (total - size) as f64)))
                .filter(|v| v.is_finite() && *v > 0.);
            (rms, mse)
        }
    };
    let transformed_r = fitted.r;
    let transformed_r_squared = fitted.r.map(|r| r * r);
    let (r_squared_original, raw_correlation) = if line.is_some() {
        (transformed_r_squared, fitted.r)
    } else {
        let squared = super::regression::determination(
            &y,
            residuals.iter().flatten().copied(),
            Some(&weights),
        )?;
        let raw = super::regression::shifted_correlation(&x, &y, Some(&weights))?;
        (squared, raw)
    };
    let (r_squared, r_squared_scale) = match req.model {
        MedMed | Sinusoidal | Logistic => (None, "none"),
        Quadratic | Cubic | Quartic => (r_squared_original, "original"),
        LinearAxB | LinearABx => (transformed_r_squared, "original"),
        _ => (transformed_r_squared, "transformed"),
    };
    let lo = x.iter().copied().fold(f64::INFINITY, f64::min);
    let hi = x.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let curve = (0..=128)
        .map(|i| {
            let t = i as f64 / 128.;
            let v = lo * (1. - t) + hi * t;
            Ok([v, predict(v)?])
        })
        .collect::<Result<_>>()?;
    let method = match req.model {
        Sinusoidal => "weighted_profile_frequency_search",
        Logistic => "weighted_levenberg_marquardt",
        MedMed => "weighted_median_median",
        LinearAxB | LinearABx => "centered_scaled_weighted_line",
        _ => "centered_scaled_weighted_qr",
    };
    let limitations: &[&str] = match req.model {
        Sinusoidal => &["Frequency refinement is local within selected brackets; other oscillations may fit."],
        Logistic => &["Damped least squares refines local solutions; weakly observed asymptotes may be uncertain."],
        _ => super::regression::fit_notes(matches!(req.model, Logarithmic | Power), positive),
    };
    let mut assurance = Assurance::new(method, limitations);
    assurance.convergence = if fitted.iterations.is_some() {
        "converged"
    } else {
        "not_applicable"
    };
    Ok(Fit {
        excluded_rows,
        iterations: fitted.iterations,
        converged: fitted.iterations.map(|_| true),
        residual_rms,
        assurance,
        coefficients: fitted.coefficients,
        r: fitted.r,
        r_squared,
        r_squared_original,
        transformed_r,
        transformed_r_squared,
        raw_correlation,
        r_squared_scale,
        mse,
        predictions,
        residuals,
        forecast: req.forecast_at.map(predict).transpose()?,
        expression: fitted.expression,
        curve,
        summary_points: fitted.summary_points,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{compile, AngleUnit};

    fn run(model: Model, x: Vec<f64>, y: Vec<f64>, at: f64) -> Result<Fit> {
        fit(Request {
            model,
            x,
            y,
            forecast_at: Some(at),
            frequency: None,
        })
    }
    fn near(actual: f64, wanted: f64, eps: f64) {
        assert!(
            (actual - wanted).abs() < eps * (1. + wanted.abs()),
            "{actual} vs {wanted}"
        );
    }

    #[test]
    fn all_coefficients_and_saved_functions() {
        use Model::*;
        let x: Vec<_> = (1..=24).map(|i| i as f64 / 2.).collect();
        type Example = (Model, Vec<f64>, fn(f64) -> f64);
        let examples: Vec<Example> = vec![
            (LinearAxB, vec![-2., 3.], |v| 3. - 2. * v),
            (LinearABx, vec![3., -2.], |v| 3. - 2. * v),
            (MedMed, vec![-2., 3.], |v| 3. - 2. * v),
            (Quadratic, vec![1., -3., 2.], |v| v * v - 3. * v + 2.),
            (Cubic, vec![1., 0., -3., 2.], |v| v * v * v - 3. * v + 2.),
            (Quartic, vec![1., -1., 0., -3., 2.], |v| {
                v * v * v * v - v * v * v - 3. * v + 2.
            }),
            (Logarithmic, vec![3., -2.], |v| 3. - 2. * libm::log(v)),
            (ExponentialE, vec![3., -0.2], |v| 3. * libm::exp(-0.2 * v)),
            (ExponentialBase, vec![3., 0.8], |v| 3. * libm::pow(0.8, v)),
            (Power, vec![3., -0.2], |v| 3. * libm::pow(v, -0.2)),
            (Sinusoidal, vec![2., 1.7, -0.34, 5.], |v| {
                2. * libm::sin(1.7 * v - 0.34) + 5.
            }),
            (Logistic, vec![3., 0.62, 18.], |v| {
                18. / (1. + 3. * libm::exp(-0.62 * v))
            }),
        ];
        for (model, c, f) in examples {
            let result = run(model, x.clone(), x.iter().copied().map(f).collect(), 5.25).unwrap();
            assert_eq!(c.len(), result.coefficients.len());
            for (a, b) in result.coefficients.iter().zip(c) {
                near(*a, b, 2e-10);
            }
            let saved = compile(&result.expression, AngleUnit::Rad).unwrap();
            for &v in &x {
                near(saved.eval(v), f(v), 2e-10);
            }
            near(result.forecast.unwrap(), f(5.25), 2e-10);
        }
    }
    #[test]
    fn frequency_fit_equals_replicated_fit_and_residuals_follow_input_order() {
        let req = Request {
            model: Model::LinearAxB,
            x: vec![4., 1., 3., 2.],
            y: vec![7., 3., 7., 2.],
            forecast_at: None,
            frequency: Some(vec![2, 1, 0, 3]),
        };
        let actual = fit(req).unwrap();
        let expanded = run(
            Model::LinearAxB,
            vec![4., 4., 1., 2., 2., 2.],
            vec![7., 7., 3., 2., 2., 2.],
            2.,
        )
        .unwrap();
        assert_eq!(actual.coefficients, expanded.coefficients);
        assert_eq!(actual.mse, expanded.mse);
        assert_eq!(actual.residuals.len(), 4);
        assert_eq!(actual.residuals[1], expanded.residuals[2]);
    }
    #[test]
    fn singular_design_and_invalid_forecast_are_errors() {
        assert!(run(Model::Quartic, vec![0., 1., 2., 3., 3.], vec![1.; 5], 1.).is_err());
        assert!(run(
            Model::Sinusoidal,
            vec![0., 0., 1., 2.],
            vec![1., 2., 3., 4.],
            1.
        )
        .is_err());
        assert!(run(Model::Power, vec![1., 2., 3.], vec![1., 2., 3.], -1.).is_err());
        assert!(run(
            Model::Logistic,
            vec![0., 0., 1., 1.],
            vec![1., 2., 3., 4.],
            1.
        )
        .is_err());
        let two = run(Model::LinearAxB, vec![0., 1.], vec![2., 4.], 1.).unwrap();
        assert_eq!(two.mse, None);
    }
    #[test]
    fn one_sided_logistic_windows_identify_the_asymptote() {
        let x: Vec<_> = (0..=32).map(|i| f64::from(i) / 32.).collect();
        for (a, b, c) in [(0.001, 0.7, 10.), (1000., 1.1, 50.)] {
            let y = x.iter().map(|v| c / (1. + a * libm::exp(-b * v))).collect();
            let r = run(Model::Logistic, x.clone(), y, 2.).unwrap();
            for (&fitted, expected) in r.coefficients.iter().zip([a, b, c]) {
                near(fitted, expected, 1e-8);
            }
            near(
                r.forecast.unwrap(),
                c / (1. + a * libm::exp(-2. * b)),
                2e-10,
            );
        }
    }

    #[test]
    fn weighted_nonlinear_fits_match_replicated_noisy_observations() {
        for model in [Model::Sinusoidal, Model::Logistic] {
            let x: Vec<_> = (0..24).map(|i| f64::from(i) / 4.).collect();
            let y: Vec<_> = x
                .iter()
                .enumerate()
                .map(|(i, v)| {
                    let signal = if model == Model::Logistic {
                        7. / (1. + 3. * libm::exp(-0.8 * v))
                    } else {
                        3. + 2. * libm::sin(1.7 * v - 0.3)
                    };
                    signal + 0.004 * ((i % 5) as f64 - 2.)
                })
                .collect();
            let frequency: Vec<u64> = (0..x.len()).map(|i| (1 + i % 3) as u64).collect();
            let repeat = |values: &[f64]| {
                values
                    .iter()
                    .zip(&frequency)
                    .flat_map(|(&v, &w)| std::iter::repeat_n(v, w as usize))
                    .collect::<Vec<_>>()
            };
            let replicated = run(model, repeat(&x), repeat(&y), 1.25).unwrap();
            let weighted = fit(Request {
                model,
                x,
                y,
                frequency: Some(frequency),
                forecast_at: Some(1.25),
            })
            .unwrap();
            assert_eq!(weighted.converged, Some(true));
            assert!(weighted.iterations.is_some_and(|n| n > 0));
            near(weighted.residual_rms, replicated.residual_rms, 1e-10);
            for (&a, &b) in weighted.coefficients.iter().zip(&replicated.coefficients) {
                near(a, b, 1e-8);
            }
        }
    }

    #[test]
    fn weighted_medians_split_rows_at_group_boundaries() {
        let req = Request {
            model: Model::MedMed,
            x: vec![0., 1., 2., 3.],
            y: vec![1., 2., 5., 8.],
            frequency: Some(vec![250_000_000; 4]),
            forecast_at: None,
        };
        let r = fit(req).unwrap();
        assert_eq!(r.summary_points, [[0., 1.], [1.5, 3.5], [3., 8.]]);
    }

    #[test]
    fn unrepresentable_mean_keeps_shifted_coordinates_in_forecasts_and_saved_expression() {
        let x = vec![1e16, 1e16 + 2.];
        let fit = run(Model::LinearAxB, x.clone(), vec![7., 11.], x[1]).unwrap();
        let saved = compile(&fit.expression, AngleUnit::Rad).unwrap();
        for (&x, &y) in x.iter().zip(&[7., 11.]) {
            near(saved.eval(x), y, 1e-13);
        }
        near(fit.forecast.unwrap(), 11., 1e-13);
    }

    #[test]
    fn saved_polynomial_preserves_large_offset_and_tiny_range() {
        let x: Vec<_> = (0..12).map(|v| 1e10 + f64::from(v)).collect();
        let y: Vec<_> = (0..12).map(|v| f64::from(v * v * v - 2 * v + 3)).collect();
        let fit = run(Model::Cubic, x.clone(), y.clone(), 1e10 + 3.5).unwrap();
        let saved = compile(&fit.expression, AngleUnit::Rad).unwrap();
        for (x, y) in x.into_iter().zip(y) {
            near(saved.eval(x), y, 1e-10);
        }
    }
}

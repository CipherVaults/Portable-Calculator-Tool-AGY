//! Two-variable fits in the coefficient order printed in the Statistics lab.
//! Predictions and saved polynomials use the centered fit even when expanding
//! coefficients in the original coordinate system would lose precision.
use super::{domain, finite, median, Result, ShiftedMoments, SumAccumulator};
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
    pub frequency: Option<Vec<usize>>,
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
    predictions: Vec<f64>,
    residuals: Vec<f64>,
    forecast: Option<f64>,
    expression: String,
    curve: Vec<[f64; 2]>,
    summary_points: Vec<[f64; 2]>,
    arithmetic_tier: &'static str,
}

pub(super) fn indices(n: usize, frequencies: Option<&[usize]>) -> Result<Vec<usize>> {
    if n == 0 || n > 4096 {
        return Err(domain("Supply 1 to 4096 observations."));
    }
    let Some(f) = frequencies else {
        return Ok((0..n).collect());
    };
    if f.len() != n {
        return Err(domain("Frequency and data lists must have equal length."));
    }
    let mut rows = Vec::new();
    for (i, &count) in f.iter().enumerate() {
        if count > 4096 - rows.len() {
            return Err(domain("The total frequency must be at most 4096."));
        }
        rows.extend(std::iter::repeat_n(i, count));
    }
    if rows.is_empty() {
        return Err(domain("The total frequency must be positive."));
    }
    Ok(rows)
}

fn sum(values: impl IntoIterator<Item = f64>) -> f64 {
    let mut acc = SumAccumulator::default();
    for value in values {
        acc.add(value);
    }
    acc.value()
}
fn mean(x: &[f64]) -> f64 {
    sum(x.iter().copied()) / x.len() as f64
}
fn dot(a: &[f64], b: &[f64]) -> f64 {
    sum(a.iter().zip(b).map(|(x, y)| x * y))
}

// Twice-reorthogonalized modified Gram-Schmidt. Only two to five columns.
fn least_squares(mut cols: Vec<Vec<f64>>, y: &[f64]) -> Result<Vec<f64>> {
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
        if norm <= 1e-13 * libm::sqrt(y.len() as f64) {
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

struct Polynomial {
    center: f64,
    scale: f64,
    ascending: Vec<f64>,
}
impl Polynomial {
    fn fit(x: &[f64], y: &[f64], degree: usize) -> Result<Self> {
        let moments = ShiftedMoments::compute(x, None)?;
        let center = moments.display_mean()?;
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
        Ok(Self {
            center,
            scale,
            ascending: least_squares(cols, y)?,
        })
    }
    fn predict(&self, x: f64) -> f64 {
        let t = (x - self.center) / self.scale;
        self.ascending.iter().rev().fold(0., |s, a| s * t + a)
    }
    fn expanded(&self) -> Result<Vec<f64>> {
        let mut c = Vec::<f64>::new();
        for &v in self.ascending.iter().rev() {
            let mut next = vec![0.0; c.len() + 1];
            next[0] = v;
            for (i, &a) in c.iter().enumerate() {
                next[i] -= (a / self.scale) * self.center;
                next[i + 1] += a / self.scale;
            }
            c = next;
        }
        c.into_iter().map(finite).collect()
    }
    fn expression(&self, x: &str) -> String {
        let t = format!("(({x}-({:e}))/({:e}))", self.center, self.scale);
        let mut terms = self.ascending.iter().rev();
        let mut expr = format!("({:e})", terms.next().copied().unwrap_or_default());
        for a in terms {
            expr = format!("({expr}*{t}+({a:e}))");
        }
        expr
    }
}

struct Fitted {
    coefficients: Vec<f64>,
    expression: String,
    evaluator: Box<dyn Fn(f64) -> f64>,
    r: Option<f64>,
    summary_points: Vec<[f64; 2]>,
}

fn correlation(x: &[f64], y: &[f64]) -> Option<f64> {
    let mx = ShiftedMoments::compute(x, None).ok()?;
    let my = ShiftedMoments::compute(y, None).ok()?;
    if mx.m2 <= 0.0 || my.m2 <= 0.0 {
        return None;
    }
    let cross = sum(x
        .iter()
        .zip(y)
        .map(|(&xi, &yi)| mx.centered(xi) * my.centered(yi)));
    let r = cross / libm::sqrt(mx.m2) / libm::sqrt(my.m2);
    r.is_finite().then(|| r.clamp(-1., 1.))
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

fn least_squares_fit(model: Model, x: &[f64], y: &[f64]) -> Result<Fitted> {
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
    let p = Polynomial::fit(&tx, &ty, degree)?;
    let mut coefficients = p.expanded()?;
    if log_y {
        coefficients[0] = finite(libm::exp(coefficients[0]))?;
    }
    if model == ExponentialBase {
        coefficients[1] = finite(libm::exp(coefficients[1]))?;
    }
    if matches!(model, LinearAxB | Quadratic | Cubic | Quartic) {
        coefficients.reverse();
    }
    let mut expression = p.expression(if log_x { "ln(x)" } else { "x" });
    if log_y {
        expression = format!("exp({expression})");
    }
    let evaluator = Box::new(move |v| {
        let predicted = p.predict(if log_x { libm::log(v) } else { v });
        if log_y {
            libm::exp(predicted)
        } else {
            predicted
        }
    });
    Ok(Fitted {
        coefficients,
        evaluator,
        expression,
        r: (degree == 1).then(|| correlation(&tx, &ty)).flatten(),
        summary_points: Vec::new(),
    })
}

fn med_med(x: &[f64], y: &[f64]) -> Result<Fitted> {
    let mut pairs: Vec<_> = x.iter().copied().zip(y.iter().copied()).collect();
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)));
    let side = (x.len() + 1) / 3;
    let mut points = Vec::with_capacity(3);
    for group in [
        &pairs[..side],
        &pairs[side..x.len() - side],
        &pairs[x.len() - side..],
    ] {
        let xs: Vec<_> = group.iter().map(|p| p.0).collect();
        let mut ys: Vec<_> = group.iter().map(|p| p.1).collect();
        ys.sort_by(f64::total_cmp);
        points.push([median(&xs), median(&ys)]);
    }
    let a = finite((points[2][1] - points[0][1]) / (points[2][0] - points[0][0]))?;
    let b = finite(sum(points.iter().map(|p| p[1] - a * p[0])) / 3.0)?;
    Ok(Fitted {
        coefficients: vec![a, b],
        expression: format!("({a:e})*x+({b:e})"),
        evaluator: Box::new(move |v| a * v + b),
        r: None,
        summary_points: points,
    })
}

pub fn fit(req: Request) -> Result<Fit> {
    use Model::*;
    if req.x.len() != req.y.len() || req.x.iter().chain(&req.y).any(|v| !v.is_finite()) {
        return Err(domain("Use matching lists of finite x and y observations."));
    }
    if req.frequency.is_some() && matches!(req.model, Sinusoidal | Logistic) {
        return Err(domain("Use individual observations for a nonlinear fit."));
    }
    let rows = indices(req.x.len(), req.frequency.as_deref())?;
    let x: Vec<_> = rows.iter().map(|&i| req.x[i]).collect();
    let y: Vec<_> = rows.iter().map(|&i| req.y[i]).collect();
    let size = match req.model {
        MedMed | Quadratic | Logistic => 3,
        Cubic | Sinusoidal => 4,
        Quartic => 5,
        _ => 2,
    };
    if x.len() < size {
        return Err(domain("Insufficient observations for this regression."));
    }
    let fitted = match req.model {
        MedMed => med_med(&x, &y)?,
        Sinusoidal => nonlinear::sinusoidal(&x, &y)?,
        Logistic => nonlinear::logistic(&x, &y)?,
        m => least_squares_fit(m, &x, &y)?,
    };
    let predict = |v: f64| finite((fitted.evaluator)(v));
    let predictions: Vec<_> = req.x.iter().copied().map(predict).collect::<Result<_>>()?;
    let residuals: Vec<_> = req
        .y
        .iter()
        .zip(&predictions)
        .map(|(v, p)| finite(v - p))
        .collect::<Result<_>>()?;
    let sse = finite(sum(rows.iter().map(|&i| residuals[i] * residuals[i])))?;
    let mse = if x.len() > size && req.model != MedMed {
        Some(finite(sse / (x.len() - size) as f64)?)
    } else {
        None
    };
    let y_moments = ShiftedMoments::compute(&y, None)?;
    let r_squared_original = if y_moments.m2 > 0.0 {
        Some(finite(1.0 - sse / y_moments.m2)?)
    } else {
        None
    };
    let transformed_r = fitted.r;
    let transformed_r_squared = fitted.r.map(|r| r * r);
    let raw_correlation = correlation(&x, &y);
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
    Ok(Fit {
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
        arithmetic_tier: "binary64",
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

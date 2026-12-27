//! Paired summaries and least-squares fits. Fit on centered/scaled abscissae
//! by direct projection for a line and reorthogonalized QR for other models.
use super::{
    domain, finite, summary_weighted, QuartileMode, Result, ShiftedMoments, SumAccumulator, Summary,
};
use serde::{Deserialize, Serialize};

// Keep the compact calculator and the weighted workbench consistent. A
// logarithmic predictor does not change the units of the response.
pub(super) fn fit_notes(log_x: bool, log_y: bool) -> &'static [&'static str] {
    const RANGE: &str = "Predictions outside the observed range extrapolate.";
    const LOG_X: &str = "The predictor is ln(x).";
    const LOG_Y: &str = "Least squares minimizes squared errors in ln(y). Predictions and residuals use the original units of y.";
    match (log_x, log_y) {
        (false, false) => &[RANGE],
        (true, false) => &[RANGE, LOG_X],
        (false, true) => &[RANGE, LOG_Y],
        (true, true) => &[RANGE, LOG_X, LOG_Y],
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Model {
    Linear,
    Quadratic,
    Exponential,
    Logarithmic,
    Power,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fit {
    coefficients: Vec<f64>,
    predictions: Vec<f64>,
    residuals: Vec<f64>,
    r_squared: Option<f64>,
    r_squared_original: Option<f64>,
    transformed_r: Option<f64>,
    transformed_r_squared: Option<f64>,
    r_squared_scale: &'static str,
    correlation: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    forecast: Option<f64>,
    #[serde(flatten)]
    assurance: crate::assurance::Assurance,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Paired {
    x: Summary,
    y: Summary,
    #[serde(rename = "sumXY")]
    sum_xy: f64,
    covariance: f64,
    sample_covariance: Option<f64>,
    correlation: Option<f64>,
    #[serde(flatten)]
    assurance: crate::assurance::Assurance,
}
fn valid(x: &[f64], y: &[f64]) -> Result<()> {
    if x.is_empty() || x.len() != y.len() || x.len() > 4096 {
        return Err(domain(
            "Use matching nonempty data lists of at most 4096 observations.",
        ));
    }
    Ok(())
}
// Normalize by an exact power of two before forming sums of squares.
// This preserves nearby binary64 points even at large common offsets.
fn normalized(values: &[f64]) -> (Vec<f64>, f64) {
    let high = values.iter().map(|v| v.abs()).fold(0., f64::max);
    let scale = if high > 0. {
        libm::scalbn(1., libm::frexp(high).1 - 1)
    } else {
        1.
    };
    (values.iter().map(|&v| v / scale).collect(), scale)
}

pub(super) fn determination(
    y: &[f64],
    residuals: impl Iterator<Item = f64>,
    weights: Option<&[f64]>,
) -> Result<Option<f64>> {
    let (response, scale) = normalized(y);
    let total = ShiftedMoments::compute(&response, weights)?.m2;
    if total == 0. {
        return Ok(None);
    }
    let mut sse = SumAccumulator::default();
    for (i, r) in residuals.enumerate() {
        let d = r / scale;
        let w = weights.map_or(1., |ws| ws[i]);
        let squared = d * d;
        let weighted = squared * w;
        sse.add(weighted);
        sse.add(libm::fma(squared, w, -weighted));
    }
    Ok(Some(finite(1. - sse.value() / total)?))
}

pub(super) fn shifted_correlation(
    x: &[f64],
    y: &[f64],
    weights: Option<&[f64]>,
) -> Result<Option<f64>> {
    let (x, _) = normalized(x);
    let (y, _) = normalized(y);
    let mx = ShiftedMoments::compute(&x, weights)?;
    let my = ShiftedMoments::compute(&y, weights)?;
    if mx.m2 <= 0.0 || my.m2 <= 0.0 {
        return Ok(None);
    }
    let mut cross = SumAccumulator::default();
    for (i, (&xi, &yi)) in x.iter().zip(&y).enumerate() {
        let w = weights.map_or(1., |ws| ws[i]);
        cross.add(mx.centered(xi) * my.centered(yi) * w);
    }
    let r = finite(cross.value() / libm::sqrt(mx.m2) / libm::sqrt(my.m2))?.clamp(-1.0, 1.0);
    Ok(Some(r))
}
pub fn paired(x: Vec<f64>, y: Vec<f64>) -> Result<Paired> {
    paired_weighted(x, y, None, QuartileMode::Standard)
}
pub fn paired_weighted(
    x: Vec<f64>,
    y: Vec<f64>,
    frequency: Option<Vec<f64>>,
    quartile_mode: QuartileMode,
) -> Result<Paired> {
    valid(&x, &y)?;
    let (xs, mx) = summary_weighted(&x, frequency.as_deref(), quartile_mode)?;
    let (ys, my) = summary_weighted(&y, frequency.as_deref(), quartile_mode)?;
    let mut cross = SumAccumulator::default();
    let mut sum_xy = SumAccumulator::default();
    for (i, (&xi, &yi)) in x.iter().zip(&y).enumerate() {
        let w = frequency.as_deref().map_or(1.0, |f| f[i]);
        if w == 0.0 {
            continue;
        }
        cross.add(mx.centered(xi) * my.centered(yi) * w);
        sum_xy.add(xi * yi * w);
    }
    let product = finite(cross.value())?;
    let w_total = mx.total_weight;
    let covariance = finite(product / w_total)?;
    let corr = if xs.population_std > 0.0 && ys.population_std > 0.0 {
        Some(finite(covariance / xs.population_std / ys.population_std)?.clamp(-1.0, 1.0))
    } else {
        None
    };
    Ok(Paired {
        x: xs,
        y: ys,
        sum_xy: finite(sum_xy.value())?,
        covariance,
        sample_covariance: (w_total > 1.0).then(|| product / (w_total - 1.0)),
        correlation: corr,
        assurance: crate::assurance::Assurance::new("centeredWeightedCovariance", &["Covariance uses frequency weights. Sample covariance uses the total frequency minus one."]),
    })
}

/// Weighted projection onto a line. Both public Statistics paths use this
/// representation so a displayed mean rounded to the nearest float cannot
/// silently move the origin of a forecast.
#[derive(Clone, Copy)]
pub(super) struct Line {
    pub(super) slope: f64,
    pub(super) intercept: f64,
    pub(super) correlation: Option<f64>,
    origin: f64,
    baseline: f64,
    offset: f64,
    slope_tail: f64,
    use_local: bool,
}

impl Line {
    pub(super) fn fit(x: &[f64], y: &[f64], weights: Option<&[f64]>) -> Result<Self> {
        let weighted = |f: &dyn Fn(usize) -> f64| -> Result<f64> {
            let mut sum = SumAccumulator::default();
            for i in 0..x.len() {
                let w = weights.map_or(1., |ws| ws[i]);
                let v = f(i);
                if w == 1. {
                    sum.add(v);
                    continue;
                }
                let p = v * w;
                sum.add(p);
                sum.add(libm::fma(v, w, -p));
            }
            finite(sum.value())
        };
        // The public callers already removed zero-frequency observations.
        // Do not form unscaled squared deviations just to get the mean.
        let total = weights.map_or(x.len() as f64, |w| w.iter().sum());
        let origin = x[0];
        let mean_x = weighted(&|i| x[i] - origin)? / total;
        let centered = |u: f64| (u - origin) - mean_x;
        let scale = x.iter().map(|&u| centered(u).abs()).fold(0., f64::max);
        if scale == 0. {
            return Err(domain("Regression requires variation in x."));
        }
        let t: Vec<_> = x.iter().map(|&v| centered(v) / scale).collect();
        // Two-column QR. Project the constant out first and cancel the
        // column norms algebraically instead of dividing by sqrt(n) twice.
        let xx = weighted(&|i| t[i] * t[i])?;
        let project = |v: &[f64], primary: bool| -> Result<(f64, f64, Option<f64>)> {
            let mean = weighted(&|i| v[i])? / total;
            let size = v.iter().map(|&a| (a - mean).abs()).fold(0., f64::max);
            if size == 0.0 {
                return Ok((0., mean, None));
            }
            let z = |i: usize| (v[i] - mean) / size;
            let xy = weighted(&|i| t[i] * z(i))?;
            // Rescale the projection in powers of two so only the final
            // coefficient, not a temporary product, can under/overflow.
            let (sy, ey) = libm::frexp(size);
            let (sx, ex) = libm::frexp(scale);
            let normalized = (xy / xx) * (sy / sx);
            let slope = libm::scalbn(normalized, ey - ex);
            if primary
                && (!slope.is_finite()
                    || (slope.abs() < f64::MIN_POSITIVE
                        && libm::scalbn(slope, ex - ey) != normalized))
            {
                return Err(crate::GraphError::new(
                    "precision_loss",
                    None,
                    "The regression slope is outside the available resolution. Change units.",
                    None,
                ));
            }
            let intercept = finite(libm::fma(-slope, mean_x, mean))?;
            let r = if primary {
                let yy = weighted(&|i| z(i) * z(i))?;
                Some(finite(xy / libm::sqrt(xx * yy))?.clamp(-1., 1.))
            } else {
                None
            };
            Ok((slope, intercept, r))
        };
        // Work with y - y0, even when the common offset is very large.
        // Reproject the residual once to refine the slope. Retain its
        // rounding tail for extrapolating the intercept in original units.
        let baseline = y[0];
        let residuals = |m: f64| -> Vec<f64> {
            x.iter()
                .zip(y)
                .map(|(&xi, &yi)| shifted_residual(m, xi, yi, origin, baseline))
                .collect()
        };
        let (initial, _, correlation) = project(&residuals(0.), true)?;
        let slope = finite(initial + project(&residuals(initial), false)?.0)?;
        let (slope_tail, offset, _) = project(&residuals(slope), false)?;
        let mut intercept = SumAccumulator::default();
        intercept.add(libm::fma(-slope, origin, baseline));
        intercept.add(offset);
        intercept.add(-slope_tail * origin);
        let intercept = finite(intercept.value())?;
        Ok(Self {
            slope,
            intercept,
            use_local: intercept.abs() > scale * slope.abs(),
            correlation,
            origin,
            baseline,
            offset,
            slope_tail,
        })
    }

    pub(super) fn predict(&self, x: f64) -> f64 {
        let dx = x - self.origin;
        if !self.use_local || x == 0. {
            return libm::fma(self.slope, x, self.intercept) + self.slope_tail * x;
        }
        self.baseline + libm::fma(self.slope, dx, libm::fma(self.slope_tail, dx, self.offset))
    }

    // Subtract before undoing the shift. At y=1e16 a genuine 1/3
    // residual disappears if the prediction is rounded to binary64 first.
    pub(super) fn residual(&self, x: f64, y: f64) -> f64 {
        let difference = shifted_residual(self.slope, x, y, self.origin, self.baseline);
        libm::fma(-self.slope_tail, x - self.origin, difference - self.offset)
    }

    pub(super) fn expression(&self) -> String {
        // Expanding a fit at x=1e16 can lose whole units from a small y.
        // Prefer the local representation when the intercept dominates.
        if !self.use_local {
            format!("(({:e})*x+({:e}))", self.slope, self.intercept)
        } else {
            format!(
                "(({:e})+((x-({:e}))*({:e})+({:e})))",
                self.baseline, self.origin, self.slope, self.offset
            )
        }
    }
}

fn shifted_residual(slope: f64, x: f64, y: f64, origin: f64, baseline: f64) -> f64 {
    let (dx, ex) = difference(x, origin);
    let (dy, ey) = difference(y, baseline);
    libm::fma(-slope, dx, dy) + libm::fma(-slope, ex, ey)
}

// Recover the rounding remainder when subtracting two observations.
fn difference(a: f64, b: f64) -> (f64, f64) {
    let d = a - b;
    let z = d - a;
    (d, (a - (d - z)) - (b + z))
}

pub fn fit(model: Model, x: Vec<f64>, y: Vec<f64>, forecast_at: Option<f64>) -> Result<Fit> {
    valid(&x, &y)?;
    if matches!(model, Model::Linear) {
        let line = Line::fit(&x, &y, None)?;
        let predictions = x
            .iter()
            .map(|&xi| finite(line.predict(xi)))
            .collect::<Result<Vec<_>>>()?;
        let residuals = x
            .iter()
            .zip(&y)
            .map(|(&xi, &yi)| finite(line.residual(xi, yi)))
            .collect::<Result<Vec<_>>>()?;
        // With an intercept R² = r². The scaled projections still work
        // when squaring all responses directly would underflow to zero.
        let squared = line.correlation.map(|r| r * r);
        return Ok(Fit {
            coefficients: vec![line.intercept, line.slope],
            predictions,
            residuals,
            correlation: line.correlation,
            forecast: forecast_at.map(|v| finite(line.predict(v))).transpose()?,
            r_squared: squared,
            r_squared_original: squared,
            transformed_r: line.correlation,
            transformed_r_squared: squared,
            r_squared_scale: "original",
            assurance: crate::assurance::Assurance::new(
                "centeredScaledLeastSquares",
                fit_notes(false, false),
            ),
        });
    }
    let size = if matches!(model, Model::Quadratic) {
        3
    } else {
        2
    };
    if x.len() < size {
        return Err(domain("Insufficient data for the selected regression."));
    }
    let transform = |values: &[f64], log: bool| -> Result<Vec<f64>> {
        values
            .iter()
            .map(|&v| {
                if !log {
                    Ok(v)
                } else if v > 0.0 {
                    finite(libm::log(v))
                } else {
                    Err(domain("Log-transformed observations must be positive."))
                }
            })
            .collect()
    };
    let log_x = matches!(model, Model::Power | Model::Logarithmic);
    let log_y = matches!(model, Model::Power | Model::Exponential);
    let tx = transform(&x, log_x)?;
    let ty = transform(&y, log_y)?;
    // Use the same shifted QR and coordinate system as stats.regression.
    // A displayed mean can round to a neighboring input at large offsets.
    let p = super::models::Polynomial::fit(&tx, &ty, &vec![1.0; x.len()], size - 1)?;
    let mut coefficients = p.expanded()?;
    if log_y {
        coefficients[0] = super::models::model_value(libm::exp(coefficients[0]), true)?;
    }
    let origin = p.response_origin(log_y);
    let mut predictions = Vec::with_capacity(x.len());
    let mut residuals = Vec::with_capacity(x.len());
    for (&v, &observed) in tx.iter().zip(&y) {
        let delta = p.response_delta(v, log_y);
        predictions.push(super::models::model_value(origin + delta, log_y)?);
        residuals.push(finite((observed - origin) - delta)?);
    }
    let forecast = forecast_at
        .map(|value| {
            if log_x && value <= 0.0 {
                return Err(domain("Forecast x must be positive for this model."));
            }
            let transformed = if log_x { libm::log(value) } else { value };
            super::models::model_value(origin + p.response_delta(transformed, log_y), log_y)
        })
        .transpose()?;
    let r_squared_original = determination(&y, residuals.iter().copied(), None)?;
    let transformed_r = if size == 2 {
        shifted_correlation(&tx, &ty, None)?
    } else {
        None
    };
    let transformed_r_squared = transformed_r.map(|r| r * r);
    Ok(Fit {
        coefficients,
        predictions,
        residuals,
        correlation: shifted_correlation(&x, &y, None)?,
        forecast,
        r_squared: r_squared_original,
        r_squared_original,
        transformed_r,
        transformed_r_squared,
        r_squared_scale: "original",
        assurance: crate::assurance::Assurance::new(
            "centeredScaledLeastSquares",
            fit_notes(log_x, log_y),
        ),
    })
}

//! Paired summaries and least-squares fits. Fit on centered/scaled abscissae
//! by direct projection for a line and reorthogonalized QR for other models.
use super::weighted_product::Projection;
use super::{
    domain, finite, summary_weighted, QuartileMode, Result, ShiftedMoments, Summary,
    WeightedProducts,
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
    let mut sse = WeightedProducts::default();
    for (i, r) in residuals.enumerate() {
        let d = r / scale;
        let w = weights.map_or(1., |ws| ws[i]);
        sse.add(d, d, w);
    }
    sse.residual_fraction(total)?
        .map(|ratio| finite(1. - ratio))
        .transpose()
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
    let (_, cross) = super::weighted_product::paired_products(&x, &y, weights, mx.total_weight);
    cross.correlation(mx.m2, my.m2)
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
    let w_total = mx.total_weight;
    let (sum_xy, cross) =
        super::weighted_product::paired_products(&x, &y, frequency.as_deref(), w_total);
    Ok(Paired {
        x: xs,
        y: ys,
        sum_xy: sum_xy.divided_by(1.0)?,
        covariance: cross.divided_by(w_total)?,
        sample_covariance: (w_total > 1.0).then(|| cross.divided_by(w_total - 1.0)).transpose()?,
        correlation: cross.correlation(mx.m2, my.m2)?,
        assurance: crate::assurance::Assurance::new("centeredWeightedCovariance", &["Covariance uses frequency weights. Sample covariance uses the total frequency minus one."]),
    })
}

/// Both public Statistics paths retain the same projection, including
/// the part of each coefficient lost when it is displayed as binary64.
#[derive(Clone)]
pub(super) struct Line {
    pub(super) slope: f64,
    pub(super) intercept: f64,
    pub(super) correlation: Option<f64>,
    projection: Projection,
    origin: Option<f64>,
}

impl Line {
    pub(super) fn fit(x: &[f64], y: &[f64], weights: Option<&[f64]>) -> Result<Self> {
        if x.iter().chain(y).any(|v| !v.is_finite()) {
            return Err(domain("Observations must be finite."));
        }
        let (projection, correlation) = Projection::fit(x, y, weights)?;
        let (slope, intercept) = projection.coefficients()?;
        // When an offset dwarfs the observed range, use a local coordinate
        // in the saved graph. Do not use an unrepresentable rounded mean.
        let first = x[0];
        let span = x.iter().map(|&u| (u - first).abs()).fold(0., f64::max);
        let origin = (slope != 0. && intercept.abs() > span * slope.abs()).then_some(first);
        Ok(Self {
            slope,
            intercept,
            correlation,
            projection,
            origin,
        })
    }

    pub(super) fn predict(&self, x: f64) -> f64 {
        self.projection.difference(x, 0.)
    }

    pub(super) fn residual(&self, x: f64, y: f64) -> f64 {
        -self.projection.difference(x, y)
    }

    pub(super) fn expression(&self) -> String {
        let Some(origin) = self.origin else {
            return format!("(({:e})*x+({:e}))", self.slope, self.intercept);
        };
        let baseline = self.predict(origin);
        let offset = self.projection.difference(origin, baseline);
        format!(
            "(({baseline:e})+((x-({origin:e}))*({:e})+({offset:e})))",
            self.slope
        )
    }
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

//! Paired summaries and least-squares fits. Fit on centered/scaled abscissae
//! with reorthogonalized QR, then transform coefficients back to input units.
use super::{
    domain, finite, summary_weighted, QuartileMode, Result, ShiftedMoments, SumAccumulator, Summary,
};
use serde::{Deserialize, Serialize};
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
fn dot(a: &[f64], b: &[f64]) -> Result<f64> {
    let mut s = SumAccumulator::default();
    for (x, y) in a.iter().zip(b) {
        s.add(x * y);
    }
    finite(s.value())
}
fn shifted_correlation(x: &[f64], y: &[f64]) -> Result<Option<f64>> {
    let mx = ShiftedMoments::compute(x, None)?;
    let my = ShiftedMoments::compute(y, None)?;
    if mx.m2 <= 0.0 || my.m2 <= 0.0 {
        return Ok(None);
    }
    let mut cross = SumAccumulator::default();
    for (&xi, &yi) in x.iter().zip(y) {
        cross.add(mx.centered(xi) * my.centered(yi));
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
pub fn fit(model: Model, x: Vec<f64>, y: Vec<f64>, forecast_at: Option<f64>) -> Result<Fit> {
    valid(&x, &y)?;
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
    let tx = transform(&x, matches!(model, Model::Power | Model::Logarithmic))?;
    let ty = transform(&y, matches!(model, Model::Power | Model::Exponential))?;
    let mx_t = ShiftedMoments::compute(&tx, None)?;
    let center = mx_t.display_mean()?;
    let scale = tx
        .iter()
        .map(|&v| mx_t.centered(v).abs())
        .fold(0.0, f64::max);
    if scale == 0.0 {
        return Err(domain("Regression has no independent x variation."));
    }
    let t: Vec<_> = tx.iter().map(|&v| mx_t.centered(v) / scale).collect();
    let mut columns = vec![vec![1.0; x.len()], t.clone()];
    if size == 3 {
        columns.push(t.iter().map(|a| a * a).collect());
    }
    let mut r = [[0.0; 3]; 3];
    let mut c = [0.0; 3];
    let mut q: Vec<Vec<f64>> = Vec::new();
    for (j, mut col) in columns.into_iter().enumerate() {
        for _ in 0..2 {
            for (i, unit) in q.iter().enumerate() {
                let proj = dot(&col, unit)?;
                r[i][j] += proj;
                for (a, b) in col.iter_mut().zip(unit) {
                    *a -= proj * b;
                }
            }
        }
        let norm = libm::sqrt(dot(&col, &col)?);
        if norm <= 1e-13 * libm::sqrt(x.len() as f64) {
            return Err(domain("The regression design is rank deficient."));
        }
        r[j][j] = norm;
        for v in &mut col {
            *v /= norm;
        }
        c[j] = dot(&col, &ty)?;
        q.push(col);
    }
    for j in (0..size).rev() {
        for k in j + 1..size {
            c[j] -= r[j][k] * c[k];
        }
        c[j] /= r[j][j];
    }
    let quadratic = c[2] / scale / scale;
    let linear = c[1] / scale - 2.0 * quadratic * center;
    let intercept = c[0] - center * (c[1] / scale - quadratic * center);
    let exp = matches!(model, Model::Exponential | Model::Power);
    let mut coefficients = vec![
        finite(if exp { libm::exp(intercept) } else { intercept })?,
        finite(linear)?,
    ];
    if size == 3 {
        coefficients.push(finite(quadratic)?);
    }
    let predict = |v: f64| {
        let a = (c[2] * v + c[1]) * v + c[0];
        finite(if exp { libm::exp(a) } else { a })
    };
    let predictions = t.iter().copied().map(predict).collect::<Result<Vec<_>>>()?;
    let forecast = forecast_at
        .map(|value| {
            let log_x = matches!(model, Model::Power | Model::Logarithmic);
            if log_x && value <= 0.0 {
                return Err(domain("Forecast x must be positive for this model."));
            }
            let transformed = if log_x { libm::log(value) } else { value };
            predict((transformed - center) / scale)
        })
        .transpose()?;
    let residuals: Vec<_> = y.iter().zip(&predictions).map(|(v, p)| v - p).collect();
    let my = ShiftedMoments::compute(&y, None)?;
    let sst = my.m2;
    let sse = dot(&residuals, &residuals)?;
    let r_squared_original = if sst > 0.0 {
        Some(finite(1.0 - sse / sst)?)
    } else {
        None
    };
    let transformed_r = if size == 2 {
        shifted_correlation(&tx, &ty)?
    } else {
        None
    };
    let transformed_r_squared = transformed_r.map(|r| r * r);
    Ok(Fit {
        coefficients,
        predictions,
        residuals,
        correlation: paired(x, y)?.correlation,
        forecast,
        r_squared: r_squared_original,
        r_squared_original,
        transformed_r,
        transformed_r_squared,
        r_squared_scale: "original",
        assurance: crate::assurance::Assurance::new(
            "centeredScaledLeastSquares",
            &["Transformed fits minimize errors on the transformed scale."],
        ),
    })
}

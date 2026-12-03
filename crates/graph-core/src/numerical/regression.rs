//! Paired summaries and least-squares fits. Fit on centered/scaled abscissae
//! with reorthogonalized QR, then transform coefficients back to input units.
use super::{domain, finite, summary, Result, SumAccumulator, Summary};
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
    correlation: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    forecast: Option<f64>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Paired {
    x: Summary,
    y: Summary,
    covariance: f64,
    sample_covariance: Option<f64>,
    correlation: Option<f64>,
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
pub fn paired(x: Vec<f64>, y: Vec<f64>) -> Result<Paired> {
    valid(&x, &y)?;
    let xs = summary(x.clone())?;
    let ys = summary(y.clone())?;
    let dx: Vec<_> = x.iter().map(|v| v - xs.mean).collect();
    let dy: Vec<_> = y.iter().map(|v| v - ys.mean).collect();
    let product = dot(&dx, &dy)?;
    let covariance = product / x.len() as f64;
    let corr = if xs.population_std > 0.0 && ys.population_std > 0.0 {
        Some(finite(covariance / xs.population_std / ys.population_std)?.clamp(-1.0, 1.0))
    } else {
        None
    };
    Ok(Paired {
        x: xs,
        y: ys,
        covariance,
        sample_covariance: (x.len() > 1).then(|| product / (x.len() - 1) as f64),
        correlation: corr,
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
    let center = summary(tx.clone())?.mean;
    let scale = tx.iter().map(|v| (v - center).abs()).fold(0.0, f64::max);
    if scale == 0.0 {
        return Err(domain("Regression has no independent x variation."));
    }
    let t: Vec<_> = tx.iter().map(|v| (v - center) / scale).collect();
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
    let mean = summary(y.clone())?.mean;
    let dy: Vec<_> = y.iter().map(|v| v - mean).collect();
    let sst = dot(&dy, &dy)?;
    let sse = dot(&residuals, &residuals)?;
    Ok(Fit {
        coefficients,
        predictions,
        residuals,
        correlation: paired(x, y)?.correlation,
        forecast,
        r_squared: if sst > 0.0 {
            Some(finite(1.0 - sse / sst)?)
        } else {
            None
        },
    })
}

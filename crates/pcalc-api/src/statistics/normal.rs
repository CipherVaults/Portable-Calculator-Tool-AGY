//! Preserve a small displacement from a large decimal mean in forward
//! Normal queries. Both Calculate and Distribution use this same input path.
//! Numeric clients and the inverse quantiles retain their binary64 contract.
use super::{parse_observation, project, resolution_error, ApiError, Centered, Dec};
use graph_core::numerical::{
    self,
    distribution::{Family, Query},
    StatsRequest,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Parameters {
    Normal { mean: String, sigma: String },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Point {
    Density { x: String },
    Cdf { x: String },
    Survival { x: String },
    Interval { lo: String, hi: String },
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Forward {
    Distribution {
        family: Parameters,
        query: Point,
    },
    DistributionBatch {
        family: Parameters,
        queries: Vec<Point>,
    },
}

fn number(text: &str, field: &str) -> Result<Dec, ApiError> {
    parse_observation(text).map_err(|e| {
        ApiError::new(
            e.code,
            Some(field.into()),
            "Use finite decimal inputs with at most 34 significant digits.",
        )
    })
}

impl Point {
    fn translate(&self, mean: Dec, shift: bool) -> Result<Query, ApiError> {
        let project_point = |x: Dec| {
            let delta = x.sub(mean).map_err(|_| resolution_error())?;
            if shift {
                return project(delta);
            }
            // A batch can include opposite extremes whose difference exceeds
            // binary64. The kernel handles that case by dividing first. Only
            // fall back to absolute coordinates when subtraction is still safe.
            let v = project(x)?;
            let d = v - project(mean)?;
            if d.is_finite() {
                let expected = project(delta)?;
                if (d - expected).abs() > 2.0 * f64::EPSILON * expected.abs() {
                    return Err(resolution_error());
                }
            }
            Ok(v)
        };
        let point = |token: &str| project_point(number(token, "x")?);
        Ok(match self {
            Self::Density { x } => Query::Density { x: point(x)? },
            Self::Cdf { x } => Query::Cdf { x: point(x)? },
            Self::Survival { x } => Query::Survival { x: point(x)? },
            Self::Interval { lo, hi } => {
                let a = number(lo, "lo")?;
                let b = number(hi, "hi")?;
                let lo = project_point(a)?;
                let hi = project_point(b)?;
                if a != b && lo == hi {
                    return Err(resolution_error());
                }
                Query::Interval { lo, hi }
            }
        })
    }
}

pub(super) fn evaluate(input: Forward) -> Result<Centered<numerical::Stats>, ApiError> {
    let (Parameters::Normal { mean, sigma }, points, batch) = match input {
        Forward::Distribution { family, query } => (family, vec![query], false),
        Forward::DistributionBatch { family, queries } => (family, queries, true),
    };
    if points.is_empty() || points.len() > 999 {
        return Err(ApiError::new(
            "domain_error",
            Some("queries".into()),
            "Provide 1 to 999 probability queries.",
        ));
    }
    let mean = number(&mean, "mean")?;
    let sigma = project(number(&sigma, "sigma")?)?;
    let translate = |shift| {
        points
            .iter()
            .map(|p| p.translate(mean, shift))
            .collect::<Result<Vec<_>, _>>()
    };
    let (origin, mut queries) = match translate(true) {
        Ok(queries) => (0.0, queries),
        Err(e) if e.code == "precision_loss" => (project(mean)?, translate(false)?),
        Err(e) => return Err(e),
    };
    let family = Family::Normal {
        mean: origin,
        sigma,
    };
    let req = if batch {
        StatsRequest::DistributionBatch { family, queries }
    } else {
        StatsRequest::Distribution {
            family,
            query: queries.pop().ok_or_else(resolution_error)?,
        }
    };
    Ok(Centered::new(numerical::stats(req)?))
}

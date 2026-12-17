//! Keep the measured and hypothesized locations in decimal until they have
//! been subtracted. The distribution and uncertainty remain approximate.
use super::{parse_observation, project, resolution_error, ApiError};
use calc_num::{Dec, SampleMoments};
use graph_core::numerical::inference::{self, Alternative, MomentKind, MomentTest, Moments};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase", deny_unknown_fields)]
enum Input {
    List {
        decimal_values: Vec<String>,
        freq: Option<Vec<u32>>,
    },
    Summary {
        n: u32,
        decimal_mean: String,
        sd: Option<f64>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Request {
    kind: MomentKind,
    sample: Input,
    sample2: Option<Input>,
    #[serde(default)]
    interval: bool,
    level: Option<f64>,
    alternative: Option<Alternative>,
    decimal_null: Option<String>,
    sigma: Option<f64>,
    sigma2: Option<f64>,
    #[serde(default)]
    pooled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Evaluation {
    input_treatment: &'static str,
    sample_means: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    location: Option<Location>,
    #[serde(flatten)]
    result: inference::Output,
}

#[derive(Serialize)]
struct Location {
    estimate: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    difference: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lower: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    upper: Option<String>,
}

fn domain(message: &'static str) -> ApiError {
    ApiError::new("domain_error", None, message)
}

fn moments(input: Input) -> Result<SampleMoments, ApiError> {
    let invalid_count = || domain("The sample count must be between 1 and 100000.");
    let valid = |n: u32| (1..=100_000).contains(&n);
    match input {
        Input::List {
            decimal_values,
            freq,
        } => {
            if decimal_values.is_empty() || decimal_values.len() > 100_000 {
                return Err(invalid_count());
            }
            if let Some(w) = &freq {
                if w.len() != decimal_values.len() {
                    return Err(domain("Supply one frequency per observation."));
                }
                w.iter()
                    .copied()
                    .try_fold(0_u32, u32::checked_add)
                    .filter(|&n| valid(n))
                    .ok_or_else(invalid_count)?;
            }
            let data = decimal_values
                .iter()
                .map(|s| parse_observation(s))
                .collect::<Result<Vec<_>, _>>()?;
            SampleMoments::from_values(&data, freq.as_deref()).map_err(|_| resolution_error())
        }
        Input::Summary {
            n,
            decimal_mean,
            sd,
        } => {
            if !valid(n) {
                return Err(invalid_count());
            }
            let scale = sd
                .map(|s| Dec::parse(&s.to_string()).map_err(|_| resolution_error()))
                .transpose()?;
            SampleMoments::from_summary(n, parse_observation(&decimal_mean)?, scale)
                .map_err(|_| domain("A sample deviation must be nonnegative."))
        }
    }
}

fn summary(s: &SampleMoments, means: &mut Vec<String>) -> Result<Moments, ApiError> {
    let mean = s
        .difference(None, Dec::ZERO)
        .map_err(|_| resolution_error())?;
    means.push(mean.to_canonical_string());
    Ok(Moments {
        n: s.count(),
        mean: project(mean)?,
        sd: s.sample_sd().map(project).transpose()?,
    })
}

pub(super) fn evaluate(req: Request) -> Result<Evaluation, ApiError> {
    let ratio = req.kind == MomentKind::F2;
    if (ratio || req.interval) && req.decimal_null.is_some()
        || req.interval && req.alternative.is_some()
    {
        return Err(domain("Mean hypotheses apply only to tests of means."));
    }
    let a = moments(req.sample)?;
    let b = req.sample2.map(moments).transpose()?;
    let location_at = |reference| {
        a.difference(b.as_ref(), reference)
            .map_err(|_| resolution_error())
    };
    let difference = if req.interval || ratio {
        None
    } else {
        let null = req
            .decimal_null
            .as_deref()
            .map(parse_observation)
            .transpose()?
            .unwrap_or(Dec::ZERO);
        Some(location_at(null)?)
    };
    let mut sample_means = Vec::with_capacity(2);
    let params = MomentTest {
        kind: req.kind,
        first: summary(&a, &mut sample_means)?,
        second: b
            .as_ref()
            .map(|s| summary(s, &mut sample_means))
            .transpose()?,
        sigma: req.sigma,
        sigma2: req.sigma2,
        pooled: req.pooled,
        interval: req.interval,
        level: req.level,
        alternative: req.alternative.unwrap_or_default(),
    };
    let relative =
        inference::centered_moments(params, difference.map(project).transpose()?.unwrap_or(0.0))?;
    let mut bounds = None;
    let estimate = if ratio {
        None
    } else {
        Some(location_at(Dec::ZERO)?)
    };
    let mut location = estimate.map(|x| Location {
        estimate: x.to_canonical_string(),
        difference: difference.map(Dec::to_canonical_string),
        lower: None,
        upper: None,
    });
    if let (Some(radius), Some(point), Some(loc)) = (relative.radius(), estimate, &mut location) {
        let r = Dec::parse(&radius.to_string()).map_err(|_| resolution_error())?;
        let lo = location_at(r)?;
        let hi = location_at(r.neg())?;
        if !(lo < point && point < hi) {
            return Err(resolution_error());
        }
        loc.lower = Some(lo.to_canonical_string());
        loc.upper = Some(hi.to_canonical_string());
        bounds = Some((project(lo)?, project(hi)?));
    }
    let result = relative.restore(estimate.map(project).transpose()?, bounds)?;
    Ok(Evaluation {
        input_treatment: "decimal34_moments",
        sample_means,
        location,
        result,
    })
}

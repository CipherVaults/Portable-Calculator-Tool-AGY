//! Preserve decimal response differences until after removal of a common
//! offset. Numeric requests retain the established binary64 contract.
use crate::{parse_strict_json, scientific::apply, serialize_ok, ApiError};
use calc_num::Dec;
use graph_core::numerical::{self, inference};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

mod means;

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum SummaryRequest {
    Summary {
        decimal_values: Vec<String>,
        #[serde(default, alias = "freq")]
        frequency: Option<Vec<f64>>,
        #[serde(default, alias = "q1q3")]
        quartile_mode: numerical::QuartileMode,
    },
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum AnovaRequest {
    Anova1 {
        decimal_values: Vec<String>,
        factor_a: Vec<f64>,
        #[serde(default)]
        welch: bool,
    },
    Anova2 {
        decimal_values: Vec<String>,
        factor_a: Vec<f64>,
        factor_b: Vec<f64>,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Centered<T> {
    input_treatment: &'static str,
    #[serde(flatten)]
    result: T,
}

impl<T> Centered<T> {
    fn new(result: T) -> Self {
        Self {
            input_treatment: "decimal34_centered",
            result,
        }
    }
}

fn value_error(code: &'static str, message: &'static str) -> ApiError {
    ApiError::new(code, Some("decimalValues".into()), message)
}

fn resolution_error() -> ApiError {
    value_error(
        "precision_loss",
        "These measurements exceed the available resolution. Subtract a common baseline or change units.",
    )
}

fn parse_observation(token: &str) -> Result<Dec, ApiError> {
    let value = Dec::parse(token)
        .map_err(|_| value_error("invalid_number", "Enter finite decimal measurements."))?;
    // Dec normally rounds longer inputs. That is inappropriate for a
    // measurement where the last digit can determine the entire dispersion.
    let mut significant = 0;
    let mut zeros = 0;
    for b in token.bytes().take_while(|&c| c != b'e' && c != b'E') {
        match b {
            b'0' if significant > 0 => zeros += 1,
            b'1'..=b'9' => {
                significant += zeros + 1;
                zeros = 0;
            }
            _ => {}
        }
    }
    if significant > 34 {
        return Err(resolution_error());
    }
    Ok(value)
}

fn project(value: Dec) -> Result<f64, ApiError> {
    let v = value
        .to_canonical_string()
        .parse::<f64>()
        .map_err(|_| resolution_error())?;
    if !v.is_finite() || (v == 0.0 && !value.is_zero()) {
        return Err(resolution_error());
    }
    Ok(v)
}

// Undo a translation before rounding the absolute location. Binary addition
// of two individually rounded values can put a plotted mean one ULP away
// from its only observation.
fn restore(origin: Dec, offset: f64) -> Option<f64> {
    if origin.is_zero() {
        return Some(offset);
    }
    let delta = Dec::parse(&offset.to_string()).ok()?;
    project(origin.add(delta).ok()?).ok()
}

struct Series {
    values: Vec<f64>,
    offsets: Vec<f64>,
    origin: Dec,
}

fn series(
    tokens: Vec<String>,
    weights: Option<&[f64]>,
    absolute: bool,
) -> Result<Series, ApiError> {
    if weights.is_some_and(|w| w.len() != tokens.len()) {
        return Err(value_error(
            "domain_error",
            "Frequency and data lists must have equal length.",
        ));
    }
    let mut decimals = Vec::with_capacity(tokens.len());
    let mut limits: Option<(Dec, Dec)> = None;
    for (i, token) in tokens.into_iter().enumerate() {
        let value = parse_observation(&token)?;
        // Omitted rows cannot change the baseline or create false collisions.
        if weights.is_some_and(|w| w[i] == 0.0) {
            decimals.push(None);
            continue;
        }
        limits = Some(match limits {
            None => (value, value),
            Some((low, high)) => (low.min(value), high.max(value)),
        });
        decimals.push(Some(value));
    }
    // Use the end nearest zero for same-sign samples. Crossing zero needs
    // no shift. The choice is independent of order and frequency compression.
    let origin = match limits {
        Some((low, _)) if low.is_positive() => low,
        Some((_, high)) if high.is_negative() => high,
        _ => Dec::ZERO,
    };
    let mut series = Series {
        values: Vec::with_capacity(decimals.len()),
        offsets: Vec::with_capacity(decimals.len()),
        origin,
    };
    // Never silently merge distinct values in the binary64 domain. One-way
    // ANOVA only displays differences. Summary modes and two-way interaction
    // plots also require distinguishable absolute observations.
    let mut projected = BTreeMap::new();
    let mut shifted = BTreeMap::new();
    for entry in decimals {
        if let Some(value) = entry {
            let offset = project(value.sub(origin).map_err(|_| resolution_error())?)?;
            if shifted
                .insert(offset.to_bits(), value)
                .is_some_and(|v| v != value)
            {
                return Err(resolution_error());
            }
            series.offsets.push(offset);
            if absolute {
                let v = project(value)?;
                if projected
                    .insert(v.to_bits(), value)
                    .is_some_and(|old| old != value)
                {
                    return Err(resolution_error());
                }
                series.values.push(v);
            }
        } else {
            series.values.push(0.0);
            series.offsets.push(0.0);
        }
    }
    Ok(series)
}

fn summary(request: SummaryRequest) -> Result<Centered<numerical::Summary>, ApiError> {
    let SummaryRequest::Summary {
        decimal_values,
        frequency,
        quartile_mode,
    } = request;
    if decimal_values.is_empty() || decimal_values.len() > 4096 {
        return Err(value_error(
            "domain_error",
            "Supply between 1 and 4096 observations.",
        ));
    }
    let data = series(decimal_values, frequency.as_deref(), true)?;
    Ok(Centered::new(numerical::centered_summary(
        &data.values,
        &data.offsets,
        |offset| restore(data.origin, offset),
        frequency.as_deref(),
        quartile_mode,
    )?))
}

fn anova(request: AnovaRequest) -> Result<Centered<inference::Output>, ApiError> {
    let (values, a, b, welch) = match request {
        AnovaRequest::Anova1 {
            decimal_values,
            factor_a,
            welch,
        } => (decimal_values, factor_a, None, welch),
        AnovaRequest::Anova2 {
            decimal_values,
            factor_a,
            factor_b,
        } => (decimal_values, factor_a, Some(factor_b), false),
    };
    let data = series(values, None, b.is_some())?;
    Ok(Centered::new(inference::centered_anova(
        data.offsets,
        |offset| restore(data.origin, offset),
        a,
        b,
        welch,
    )?))
}

// Decode ordinary numeric requests directly, without an untagged serde
// intermediate on every chart or distribution call. Each alternative has a
// closed schema. Both pass through exactly the same per-operation byte cap.
pub(crate) fn stats(req: &str) -> String {
    match parse_strict_json::<numerical::StatsRequest>(req) {
        Ok(input) => match numerical::stats(input) {
            Ok(result) => serialize_ok(&result),
            Err(e) => ApiError::from(e).to_json(),
        },
        Err(_) => apply(req, summary),
    }
}

pub(crate) fn inference(req: &str) -> String {
    match parse_strict_json::<inference::Request>(req) {
        Ok(input) => match inference::run(input) {
            Ok(result) => serialize_ok(&result),
            Err(e) => ApiError::from(e).to_json(),
        },
        Err(_) => match parse_strict_json::<AnovaRequest>(req) {
            Ok(input) => match anova(input) {
                Ok(result) => serialize_ok(&result),
                Err(error) => error.to_json(),
            },
            Err(_) => apply(req, means::evaluate),
        },
    }
}

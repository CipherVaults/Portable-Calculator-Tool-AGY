//! Preserve decimal response differences until after removal of a common
//! offset. Numeric requests retain the established binary64 contract.
use crate::{parse_strict_json, scientific::apply, serialize_ok, ApiError};
use calc_num::Dec;
use graph_core::numerical::{
    self, charts, inference,
    typed_decimal::{TypedDecimal, TypedValues},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

mod means;
mod normal;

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

// Numeric clients keep the original contract. Decimal list clients avoid
// losing a category before the inference engine even receives the data.
#[derive(Deserialize)]
#[serde(untagged)]
enum FactorColumn {
    Numeric(Vec<f64>),
    Decimal(Vec<String>),
}

struct CodedFactor {
    values: Vec<f64>,
    labels: Option<Vec<String>>,
}

impl FactorColumn {
    fn encode(self, field: &'static str) -> Result<CodedFactor, ApiError> {
        match self {
            Self::Numeric(values) => Ok(CodedFactor {
                values,
                labels: None,
            }),
            Self::Decimal(tokens) => {
                let mut order = BTreeMap::new();
                let mut keys = Vec::with_capacity(tokens.len());
                for token in tokens {
                    let value =
                        parse_observation(&token).map_err(|err| {
                            ApiError::new(err.code, Some(field.into()),
                            "Use finite decimal factor labels with at most 34 significant digits.")
                        })?;
                    order.insert(value, 0.0);
                    keys.push(value);
                }
                // The request byte limit keeps every rank exactly representable.
                let mut labels = Vec::with_capacity(order.len());
                for (i, (key, rank)) in order.iter_mut().enumerate() {
                    *rank = i as f64;
                    labels.push(key.to_canonical_string());
                }
                let values = keys
                    .into_iter()
                    .map(|key| {
                        order.get(&key).copied().ok_or_else(|| {
                            ApiError::new(
                                "domain_error",
                                Some(field.into()),
                                "Unknown factor level.",
                            )
                        })
                    })
                    .collect::<Result<_, _>>()?;
                Ok(CodedFactor {
                    values,
                    labels: Some(labels),
                })
            }
        }
    }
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
        factor_a: FactorColumn,
        #[serde(default)]
        welch: bool,
    },
    Anova2 {
        decimal_values: Vec<String>,
        factor_a: FactorColumn,
        factor_b: FactorColumn,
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
    typed: TypedValues,
}

fn typed_decimal(x: Dec) -> Result<TypedDecimal, ApiError> {
    TypedDecimal::parse(&x.to_canonical_string()).ok_or_else(resolution_error)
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
        typed: TypedValues::default(),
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
    for (bits, x) in projected {
        series.typed.insert(f64::from_bits(bits), typed_decimal(x)?);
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
        &data.typed,
    )?))
}

/// A chart that ranks or counts observations. Its quartiles, outliers and bar
/// edges follow the digits as written. Other charts keep their numeric request.
#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum TypedChart {
    Box {
        decimal_values: Vec<String>,
        #[serde(default, alias = "freq")]
        frequency: Option<Vec<u64>>,
        #[serde(default)]
        outliers: Option<bool>,
        #[serde(default, alias = "q1q3")]
        quartile_mode: numerical::QuartileMode,
    },
    Histogram(TypedBars),
    BrokenLine(TypedBars),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TypedBars {
    decimal_values: Vec<String>,
    #[serde(default, alias = "freq")]
    frequency: Option<Vec<u64>>,
    #[serde(default)]
    decimal_start: Option<String>,
    #[serde(default)]
    decimal_width: Option<String>,
    #[serde(default)]
    overlay: bool,
}

/// A typed setting such as the first edge. One that binary64 can't show is
/// refused.
fn setting(field: &'static str, token: Option<String>) -> Result<Option<TypedDecimal>, ApiError> {
    let read = |token: String| {
        let x = parse_observation(&token)?;
        project(x)?;
        typed_decimal(x)
    };
    token.map(read).transpose().map_err(|mut error| {
        error.field = Some(field.into());
        error
    })
}

fn typed_chart(request: TypedChart) -> Result<charts::Chart, ApiError> {
    let mut chart = charts::Request {
        kind: charts::Kind::Box,
        values: Vec::new(),
        frequency: None,
        outliers: None,
        quartile_mode: numerical::QuartileMode::default(),
        start: None,
        width: None,
        overlay: false,
        series: Vec::new(),
    };
    let mut digits = charts::Digits::default();
    let mut bars = |kind, request: TypedBars| -> Result<_, ApiError> {
        chart.kind = kind;
        chart.overlay = request.overlay;
        digits.start = setting("decimalStart", request.decimal_start)?;
        digits.width = setting("decimalWidth", request.decimal_width)?;
        Ok((request.decimal_values, request.frequency))
    };
    let (tokens, frequency) = match request {
        TypedChart::Histogram(request) => bars(charts::Kind::Histogram, request)?,
        TypedChart::BrokenLine(request) => bars(charts::Kind::BrokenLine, request)?,
        TypedChart::Box {
            decimal_values,
            frequency,
            outliers,
            quartile_mode,
        } => {
            chart.outliers = outliers;
            chart.quartile_mode = quartile_mode;
            (decimal_values, frequency)
        }
    };
    for (i, token) in tokens.iter().enumerate() {
        let x = parse_observation(token)?;
        // A row that is left out needs no place on the axis.
        let left_out = frequency.as_ref().is_some_and(|f| f.get(i) == Some(&0));
        let x = if left_out { Dec::ZERO } else { x };
        chart.values.push(project(x)?);
        digits.values.push(typed_decimal(x)?);
    }
    chart.frequency = frequency;
    Ok(charts::chart_typed(chart, &digits)?)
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
    let a = a.encode("factorA")?;
    let (b_values, b_labels) = match b {
        Some(column) => {
            let b = column.encode("factorB")?;
            (Some(b.values), b.labels)
        }
        None => (None, None),
    };
    let output = inference::centered_anova(
        data.offsets,
        |offset| restore(data.origin, offset),
        a.values,
        b_values,
        welch,
    )?
    .with_factor_labels(a.labels, b_labels)?;
    Ok(Centered::new(output))
}

// Decode ordinary numeric requests directly, without an untagged serde
// intermediate on every chart or distribution call. Each alternative has a
// closed schema. All pass through the same per-operation byte cap.
pub(crate) fn stats(req: &str) -> String {
    match parse_strict_json::<numerical::StatsRequest>(req) {
        Ok(input) => match numerical::stats(input) {
            Ok(result) => serialize_ok(&result),
            Err(e) => ApiError::from(e).to_json(),
        },
        Err(_) => match parse_strict_json::<normal::Forward>(req) {
            Ok(input) => match normal::evaluate(input) {
                Ok(result) => serialize_ok(&result),
                Err(error) => error.to_json(),
            },
            Err(_) => apply(req, summary),
        },
    }
}

pub(crate) fn chart(req: &str) -> String {
    let result = match parse_strict_json::<charts::Request>(req) {
        Ok(input) => charts::chart(input).map_err(ApiError::from),
        Err(error) => match parse_strict_json(req) {
            Ok(input) => typed_chart(input),
            Err(_) => Err(error),
        },
    };
    match result {
        Ok(result) => serialize_ok(&result),
        Err(error) => error.to_json(),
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

//! Closed, size-capped Scientific operations shared by desktop and WASM.
use crate::{parse_strict_json, serialize_ok, ApiError};
use calc_core::algebra::{self, Complex};
use calc_num::{Dec, NumError};
use graph_core::{numerical, AngleUnit, GraphError};
use serde::{Deserialize, Serialize};

impl From<NumError> for ApiError {
    fn from(e: NumError) -> Self {
        ApiError::new(e.code(), None, e.message())
    }
}
impl From<calc_core::format::DocumentError> for ApiError {
    fn from(e: calc_core::format::DocumentError) -> Self {
        let mut error = ApiError::from(e.cause);
        error.span = e.span;
        error
    }
}

impl From<calc_core::worksheet::WorksheetError> for ApiError {
    fn from(e: calc_core::worksheet::WorksheetError) -> Self {
        let mut error = ApiError::from(e.cause);
        error.field = e.index.map(|i| format!("values[{i}]"));
        error
    }
}

impl From<GraphError> for ApiError {
    fn from(e: GraphError) -> Self {
        let mut error = ApiError::new(e.code, e.field, e.message);
        error.span = e.span.map(|s| calc_core::CalcSpan {
            start: s.start,
            end: s.end,
        });
        error
    }
}

pub(crate) fn apply<R, T, E>(req: &str, run: impl FnOnce(R) -> Result<T, E>) -> String
where
    R: for<'de> Deserialize<'de>,
    T: Serialize,
    E: Into<ApiError>,
{
    match parse_strict_json(req).and_then(|r| run(r).map_err(Into::into)) {
        Ok(result) => serialize_ok(&result),
        Err(error) => error.to_json(),
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum Inequality {
    Polynomial(algebra::inequality::Request),
    Window(numerical::inequality::Request),
}
#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum SignChart {
    Polynomial(algebra::inequality::Output),
    Window(numerical::inequality::Solution),
}
pub(crate) fn inequality(req: Inequality) -> Result<SignChart, ApiError> {
    match req {
        Inequality::Polynomial(p) => Ok(SignChart::Polynomial(algebra::inequality::solve(p)?)),
        Inequality::Window(w) => Ok(SignChart::Window(numerical::inequality::solve(w)?)),
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Equation {
    Polynomial {
        coefficients: Vec<Dec>,
    },
    ClassifiedLinear {
        matrix: Vec<Vec<Dec>>,
        rhs: Vec<Dec>,
    },
    Linear {
        matrix: Vec<Vec<Dec>>,
        rhs: Vec<Dec>,
    },
    SolveN {
        expression: String,
        a: Option<f64>,
        b: Option<f64>,
        #[serde(default)]
        angle_unit: AngleUnit,
    },
    Root {
        expression: String,
        x0: f64,
        #[serde(default)]
        angle_unit: AngleUnit,
    },
}

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum Solution {
    Polynomial {
        roots: Vec<Complex>,
        #[serde(rename = "arithmeticTier")]
        arithmetic_tier: &'static str,
    },
    Linear {
        values: Vec<Dec>,
        #[serde(rename = "arithmeticTier")]
        arithmetic_tier: &'static str,
    },
    Classified(algebra::LinearFamily),
    Window(numerical::RootList),
    Certified {
        values: Vec<Dec>,
        coverage: &'static str,
        #[serde(rename = "arithmeticTier")]
        arithmetic_tier: &'static str,
    },
    Root(numerical::Number),
}

pub(crate) fn equation(req: Equation) -> Result<Solution, ApiError> {
    match req {
        Equation::Polynomial { coefficients } => Ok(Solution::Polynomial {
            roots: algebra::polynomial(&coefficients)?,
            arithmetic_tier: "decimal34",
        }),
        Equation::ClassifiedLinear { matrix, rhs } => {
            Ok(Solution::Classified(algebra::classify_linear(matrix, rhs)?))
        }
        Equation::Linear { matrix, rhs } => Ok(Solution::Linear {
            values: algebra::linear(matrix, rhs)?,
            arithmetic_tier: "decimal34",
        }),
        Equation::SolveN {
            expression,
            a,
            b,
            angle_unit,
        } => {
            let bounds = match (a, b) {
                (Some(lo), Some(hi)) => {
                    Some((Dec::parse(&lo.to_string())?, Dec::parse(&hi.to_string())?))
                }
                (None, None) => None,
                _ => {
                    return Err(ApiError::new(
                        "invalid_request",
                        None,
                        "Supply both domain endpoints.",
                    ))
                }
            };
            match algebra::inequality::real_roots_in_window(&expression, bounds)? {
                Some(values) => Ok(Solution::Certified {
                    values,
                    coverage: "certifiedRealRootCount",
                    arithmetic_tier: "decimal34",
                }),
                None => {
                    let (lo, hi) = a.zip(b).ok_or_else(|| {
                        ApiError::new(
                            "domain_error",
                            None,
                            "Supply a finite domain for a numerical root search.",
                        )
                    })?;
                    Ok(Solution::Window(numerical::roots_in_window(
                        &expression,
                        lo,
                        hi,
                        angle_unit,
                    )?))
                }
            }
        }
        Equation::Root {
            expression,
            x0,
            angle_unit,
        } => Ok(Solution::Root(numerical::root(
            &expression,
            x0,
            angle_unit,
        )?)),
    }
}

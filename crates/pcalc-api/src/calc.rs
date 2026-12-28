//! Unified `calc.*` operations wrapping `calc-core` and `calc-num` in `ApiOutcome<T>`.
#![forbid(unsafe_code)]

use calc_core::memory::{MemoryAction, MemoryBank};
use calc_core::scientific::{
    scientific_eval_reusing, scientific_press, ExactClaim, SciKey, SciState,
};
use calc_core::standard::{standard_eval, standard_press, StandardKey, StandardState};
use calc_core::CalcError;
use calc_num::AngleUnit;
use serde::Deserialize;

use crate::{parse_strict_json, serialize_ok, ApiError};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StandardPressReq {
    #[serde(default)]
    state: Option<StandardState>,
    key: StandardKey,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StandardEvalReq {
    #[serde(default)]
    state: Option<StandardState>,
    keys: Vec<StandardKey>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScientificEvalReq {
    expression: String,
    #[serde(default)]
    angle_unit: AngleUnit,
    #[serde(default)]
    ans: Option<String>,
    #[serde(default)]
    ans_exact: ExactClaim,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScientificPressReq {
    #[serde(default)]
    state: Option<SciState>,
    key: SciKey,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum MemoryOpKind {
    Mc,
    Mr,
    Ms,
    MPlus,
    MMinus,
    List,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemoryReq {
    #[serde(default)]
    memory: MemoryBank,
    action: MemoryOpKind,
    #[serde(default)]
    value: Option<String>,
    #[serde(default)]
    slot: Option<usize>,
    #[serde(default)]
    label: Option<String>,
}

fn map_calc_code(code: &str) -> &'static str {
    match code {
        "divide_by_zero" => "divide_by_zero",
        "overflow" => "overflow",
        "underflow" => "underflow",
        "domain_error" => "domain_error",
        "invalid_number" => "invalid_number",
        "syntax_error" => "syntax_error",
        "empty_expression" => "empty_expression",
        "expression_too_long" => "expression_too_long",
        "expression_too_complex" => "expression_too_complex",
        "expression_too_deep" => "expression_too_deep",
        "unknown_identifier" => "unknown_identifier",
        "unknown_function" => "unknown_function",
        "too_many_keys" => "too_many_keys",
        _ => "invalid_request",
    }
}

fn calc_error_to_api(err: CalcError) -> ApiError {
    ApiError {
        code: map_calc_code(&err.code),
        field: err.field,
        message: err.message,
        span: err.span,
    }
}

pub(crate) fn call_standard_press(req: &str) -> String {
    let r: StandardPressReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match standard_press(r.state.unwrap_or_default(), &r.key) {
        Ok(next) => serialize_ok(&next),
        Err(e) => calc_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_standard_eval(req: &str) -> String {
    let r: StandardEvalReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match standard_eval(r.state, &r.keys) {
        Ok(next) => serialize_ok(&next),
        Err(e) => calc_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_scientific_eval(req: &str) -> String {
    let r: ScientificEvalReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match scientific_eval_reusing(&r.expression, r.angle_unit, r.ans.as_deref(), &r.ans_exact) {
        Ok(res) => serialize_ok(&res),
        Err(e) => calc_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_scientific_press(req: &str) -> String {
    let r: ScientificPressReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match scientific_press(r.state.unwrap_or_default(), &r.key) {
        Ok(next) => serialize_ok(&next),
        Err(e) => calc_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_memory(req: &str) -> String {
    let mut r: MemoryReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    let action = match r.action {
        MemoryOpKind::Mc => MemoryAction::Mc { slot: r.slot },
        MemoryOpKind::Mr => MemoryAction::Mr { slot: r.slot },
        MemoryOpKind::List => MemoryAction::List,
        MemoryOpKind::Ms => {
            let Some(value) = r.value else {
                return ApiError::new(
                    "invalid_request",
                    Some("value".to_string()),
                    "Memory store (ms) requires a value.",
                )
                .to_json();
            };
            MemoryAction::Ms {
                value,
                slot: r.slot,
                label: r.label,
            }
        }
        MemoryOpKind::MPlus => {
            let Some(value) = r.value else {
                return ApiError::new(
                    "invalid_request",
                    Some("value".to_string()),
                    "Memory add (m_plus) requires a value.",
                )
                .to_json();
            };
            MemoryAction::MPlus {
                value,
                slot: r.slot,
            }
        }
        MemoryOpKind::MMinus => {
            let Some(value) = r.value else {
                return ApiError::new(
                    "invalid_request",
                    Some("value".to_string()),
                    "Memory subtract (m_minus) requires a value.",
                )
                .to_json();
            };
            MemoryAction::MMinus {
                value,
                slot: r.slot,
            }
        }
    };
    match r.memory.apply(&action) {
        Ok(res) => serialize_ok(&res),
        Err((field, err)) => {
            calc_error_to_api(CalcError::from_num(err, field.map(str::to_string), None)).to_json()
        }
    }
}

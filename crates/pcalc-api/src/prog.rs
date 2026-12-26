//! Unified `prog.*` operations wrapping `calc_core::prog` in `ApiOutcome<T>`.
#![forbid(unsafe_code)]

use calc_core::prog::{
    prog_eval, prog_eval_signed, prog_press, prog_toggle_bit, ProgKey, ProgState,
};
use calc_core::CalcError;
use serde::Deserialize;

use crate::{parse_strict_json, serialize_ok, ApiError};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProgPressReq {
    #[serde(default)]
    state: Option<ProgState>,
    key: ProgKey,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProgEvalReq {
    #[serde(default)]
    state: Option<ProgState>,
    keys: Vec<ProgKey>,
    #[serde(default)]
    checked_signed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProgToggleBitReq {
    #[serde(default)]
    state: Option<ProgState>,
    index: u8,
}

fn map_prog_code(code: &str) -> &'static str {
    match code {
        "divide_by_zero" => "divide_by_zero",
        "overflow" => "overflow",
        "domain_error" => "domain_error",
        "invalid_number" => "invalid_number",
        "too_many_keys" => "too_many_keys",
        _ => "invalid_request",
    }
}

fn prog_error_to_api(err: CalcError) -> ApiError {
    ApiError {
        code: map_prog_code(&err.code),
        field: err.field,
        message: err.message,
        span: err.span,
    }
}

pub(crate) fn call_press(req: &str) -> String {
    let r: ProgPressReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match prog_press(r.state.unwrap_or_default(), &r.key) {
        Ok(next) => serialize_ok(&next),
        Err(e) => prog_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_eval(req: &str) -> String {
    let r: ProgEvalReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    let eval = if r.checked_signed {
        prog_eval_signed
    } else {
        prog_eval
    };
    match eval(r.state, &r.keys) {
        Ok(next) => serialize_ok(&next),
        Err(e) => prog_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_toggle_bit(req: &str) -> String {
    let r: ProgToggleBitReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match prog_toggle_bit(r.state.unwrap_or_default(), r.index) {
        Ok(next) => serialize_ok(&next),
        Err(e) => prog_error_to_api(e).to_json(),
    }
}

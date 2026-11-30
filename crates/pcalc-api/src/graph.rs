//! Unified `graph.*` operations wrapping `graph-core` in `ApiOutcome<T>`.
#![forbid(unsafe_code)]

use calc_core::CalcSpan;
use graph_core::{sample, table, trace, GraphError, SampleRequest, TableRequest, TraceRequest};

use crate::{parse_strict_json, serialize_ok, ApiError};

fn graph_error_to_api(err: GraphError) -> ApiError {
    let mut api_err = ApiError::new(err.code, err.field, err.message);
    api_err.span = err.span.map(|s| CalcSpan {
        start: s.start,
        end: s.end,
    });
    api_err
}

pub(crate) fn call_sample(req: &str) -> String {
    let r: SampleRequest = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match sample(&r) {
        Ok(res) => serialize_ok(&res),
        Err(e) => graph_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_trace(req: &str) -> String {
    let r: TraceRequest = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match trace(&r) {
        Ok(res) => serialize_ok(&res),
        Err(e) => graph_error_to_api(e).to_json(),
    }
}

pub(crate) fn call_table(req: &str) -> String {
    let r: TableRequest = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match table(&r) {
        Ok(res) => serialize_ok(&res),
        Err(e) => graph_error_to_api(e).to_json(),
    }
}

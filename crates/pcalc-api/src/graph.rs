//! Unified `graph.*` operations wrapping `graph-core` in `ApiOutcome<T>`.
#![forbid(unsafe_code)]

use graph_core::{sample, table, trace, SampleRequest, TableRequest, TraceRequest};

use crate::{parse_strict_json, serialize_ok, ApiError};

pub(crate) fn call_sample(req: &str) -> String {
    let r: SampleRequest = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match sample(&r) {
        Ok(res) => serialize_ok(&res),
        Err(e) => ApiError::from(e).to_json(),
    }
}

pub(crate) fn call_trace(req: &str) -> String {
    let r: TraceRequest = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match trace(&r) {
        Ok(res) => serialize_ok(&res),
        Err(e) => ApiError::from(e).to_json(),
    }
}

pub(crate) fn call_table(req: &str) -> String {
    let r: TableRequest = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match table(&r) {
        Ok(res) => serialize_ok(&res),
        Err(e) => ApiError::from(e).to_json(),
    }
}

//! Unified `units.*` operations wrapping `units-core` in `ApiOutcome<T>`.
#![forbid(unsafe_code)]

use serde::Deserialize;
use units_core::{catalog, convert, UnitError};

use crate::{parse_strict_json, serialize_ok, ApiError};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyCatalogReq {}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UnitsConvertReq {
    category: String,
    from: String,
    to: String,
    value: String,
    #[serde(default)]
    include_all: bool,
}

fn unit_error_to_api(err: UnitError) -> ApiError {
    ApiError::new(err.code, err.field, err.message)
}

pub(crate) fn call_catalog(req: &str) -> String {
    let trimmed = req.trim();
    if !trimmed.is_empty() {
        if let Err(err) = parse_strict_json::<EmptyCatalogReq>(trimmed) {
            return err.to_json();
        }
    }
    serialize_ok(&catalog())
}

pub(crate) fn call_convert(req: &str) -> String {
    let r: UnitsConvertReq = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    match convert(&r.category, &r.from, &r.to, &r.value, r.include_all) {
        Ok(res) => serialize_ok(&res),
        Err(e) => unit_error_to_api(e).to_json(),
    }
}

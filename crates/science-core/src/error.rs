// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Structured, machine-readable errors for the science engine.

use calc_num::NumError;
use serde::Serialize;

/// A refusal with a stable `code`, the request `field` it concerns (when known),
/// an optional machine-readable `detail` and a plain-language `message`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScienceError {
    pub code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// The limit that was exceeded, for `grid_too_large` and other budget refusals.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u64>,
    pub message: String,
}

impl ScienceError {
    pub fn new(code: &'static str, field: &str, message: impl Into<String>) -> Self {
        Self {
            code,
            field: if field.is_empty() {
                None
            } else {
                Some(field.to_string())
            },
            detail: None,
            limit: None,
            message: message.into(),
        }
    }

    pub fn with_detail(mut self, detail: &str) -> Self {
        self.detail = Some(detail.to_string());
        self
    }

    pub fn with_limit(mut self, limit: u64) -> Self {
        self.limit = Some(limit);
        self
    }

    pub fn with_field(mut self, field: impl Into<String>) -> Self {
        self.field = Some(field.into());
        self
    }

    pub fn from_num(e: &NumError, field: &str) -> Self {
        Self::new(e.code(), field, e.message())
    }
}

/// Every failure and warning code this crate can produce (documentation and tests).
pub const FAILURE_CODES: &[&str] = &[
    "incompatible_dimensions",
    "dimension_exponent_not_integral",
    "dimensioned_function_argument",
    "affine_absolute_addition",
    "affine_scaling",
    "temperature_kind_mismatch",
    "temperature_kind_unknown",
    "unknown_unit",
    "invalid_number",
    "missing_uncertainty",
    "invalid_uncertainty",
    "missing_correlation",
    "invalid_covariance",
    "invalid_input",
    "invalid_coverage_factor",
    "invalid_threshold",
    "not_differentiable_at_point",
    "unsupported_model",
    "domain_error",
    "divide_by_zero",
    "overflow",
    "underflow",
    "invalid_grid",
    "grid_too_large",
    "cancelled",
];

pub const WARNING_CODES: &[&str] = &[
    "linearization_inadequate",
    "first_order_degenerate_zero_sensitivity",
    "second_order_estimate_not_positive",
    "coverage_probability_not_established",
    "not_assessed_correlated",
];

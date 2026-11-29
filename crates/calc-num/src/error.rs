//! Explicit error types for `calc-num`.
//!
//! `calc-num` never silently returns `NaN` or `Infinity` and never panics.
#![forbid(unsafe_code)]

use core::fmt;
use serde::{Deserialize, Serialize};

/// Errors produced by `calc-num` parsing, arithmetic, or transcendental operations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NumError {
    /// Division or remainder by zero.
    DivideByZero,
    /// Magnitude exceeded the supported exponent ceiling (`10^9999`).
    Overflow,
    /// Non-zero magnitude fell below the supported exponent floor (`10^-9999`).
    Underflow,
    /// Operation input is outside the real mathematical domain (e.g. `sqrt(-1)`, `ln(0)`, `tan(90°)`).
    Domain(String),
    /// String could not be parsed as a valid finite decimal number.
    Parse(String),
}

impl NumError {
    /// Stable machine-readable error code for API envelopes.
    pub const fn code(&self) -> &'static str {
        match self {
            NumError::DivideByZero => "divide_by_zero",
            NumError::Overflow => "overflow",
            NumError::Underflow => "underflow",
            NumError::Domain(_) => "domain_error",
            NumError::Parse(_) => "invalid_number",
        }
    }

    /// Human-readable error message.
    pub fn message(&self) -> String {
        match self {
            NumError::DivideByZero => "Cannot divide by zero.".to_string(),
            NumError::Overflow => "Result overflows the supported range (1e9999).".to_string(),
            NumError::Underflow => "Result underflows the supported range (1e-9999).".to_string(),
            NumError::Domain(msg) => msg.clone(),
            NumError::Parse(msg) => msg.clone(),
        }
    }
}

impl fmt::Display for NumError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message())
    }
}

impl std::error::Error for NumError {}

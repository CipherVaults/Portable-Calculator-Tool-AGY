// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Science engine for PCT (lane V4-09): unit-aware quantities, first-order
//! uncertainty propagation with sensitivities and a nonlinearity check, and
//! parameter sweeps.
//!
//! Rounding, stated plainly (this is numerical rounding, separate from the
//! measurement uncertainty the engine reports):
//! - models built only from numbers, + - * / and whole-number powers are exact
//!   rationals, rounded once to a 34-digit decimal at the end (`exact: true`);
//! - pi and e enter with 60 digits; elementary functions (exp, ln, sin, ...) and
//!   non-integer powers are evaluated by the 34-digit `calc-num` library on the
//!   argument rounded to 34 digits, so such results (`exact: false`) are typically
//!   within a few units of the 34th digit, but can lose more when the model
//!   cancels (ln(x*y) with x*y = 1 - 1e-66) or for very large trigonometric
//!   arguments. This is the same rounding the calculator itself uses.
//!
//! This crate contains no binary floating point. Seeded Monte Carlo (binary64,
//! a statistical estimate, never exact) lives in the separate `science-mc` crate.

#![forbid(unsafe_code)]

pub mod bigint;
pub mod error;
pub mod jet;
pub mod model;
pub mod quantity;
pub mod rational;
pub mod sweep;
pub mod uncertainty;
pub mod units;

pub use error::ScienceError;
pub use quantity::Quantity;
pub use rational::Rat;

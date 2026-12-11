// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Science engine for PCT (lane V4-09): unit-aware quantities, first-order
//! uncertainty propagation with sensitivities and a nonlinearity check, and
//! parameter sweeps.
//!
//! Everything here is exact rational arithmetic with one final rounding to a
//! 34-digit decimal; this crate contains no binary floating point. Seeded
//! Monte Carlo lives in the separate `science-mc` crate.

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

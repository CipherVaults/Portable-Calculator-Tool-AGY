//! `Wide`: a public handle on the 63-digit working precision, for callers
//! that must keep digits through a short cancelling formula and round once.
//! Each operation rounds to 63 significant digits (about 1e-62 relative).
#![forbid(unsafe_code)]

use core::cmp::Ordering;

use crate::dec::Dec;
use crate::error::NumError;
use crate::transcendental::{work_expm1, work_log1p};
use crate::work::WorkDec;

/// A 63-significant-digit decimal intermediate. Convert back with [`Wide::to_dec`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Wide(WorkDec);

impl Wide {
    pub const ZERO: Wide = Wide(WorkDec::ZERO);
    pub const ONE: Wide = Wide(WorkDec::ONE);

    /// The exact value of a 34-digit decimal.
    pub fn from_dec(d: Dec) -> Self {
        Wide(WorkDec::from_dec(d))
    }
    pub fn from_i64(v: i64) -> Self {
        Wide(WorkDec::from_i64(v))
    }
    /// Round once to 34 significant digits.
    pub fn to_dec(self) -> Result<Dec, NumError> {
        self.0.to_dec()
    }
    #[allow(clippy::should_implement_trait)] // fallible, like Dec's
    pub fn add(self, o: Self) -> Result<Self, NumError> {
        self.0.add(o.0).map(Wide)
    }
    #[allow(clippy::should_implement_trait)] // fallible, like Dec's
    pub fn sub(self, o: Self) -> Result<Self, NumError> {
        self.0.sub(o.0).map(Wide)
    }
    #[allow(clippy::should_implement_trait)] // fallible, like Dec's
    pub fn mul(self, o: Self) -> Result<Self, NumError> {
        self.0.mul(o.0).map(Wide)
    }
    #[allow(clippy::should_implement_trait)] // fallible, like Dec's
    pub fn div(self, o: Self) -> Result<Self, NumError> {
        if o.0.is_zero() {
            return Err(NumError::DivideByZero);
        }
        self.0.div(o.0).map(Wide)
    }
    #[allow(clippy::should_implement_trait)] // fallible, like Dec's
    pub fn neg(self) -> Self {
        Wide(self.0.neg())
    }
    pub fn abs(self) -> Self {
        Wide(self.0.abs())
    }
    pub fn is_zero(self) -> bool {
        self.0.is_zero()
    }
    pub fn cmp_val(self, o: Self) -> Ordering {
        self.0.cmp_val(o.0)
    }
    /// Decimal exponent of the leading digit (`d.ddd x 10^e`); 0 for zero.
    pub fn sci_exp(self) -> i32 {
        self.0.sci_exp()
    }
    /// `ln(1 + self)` for `self > -1`.
    pub fn ln_1p(self) -> Result<Self, NumError> {
        if self.0.cmp_val(WorkDec::ONE.neg()) != Ordering::Greater {
            return Err(NumError::Domain(
                "ln(1 + x) is only defined for x greater than -1.".to_string(),
            ));
        }
        work_log1p(self.0).map(Wide)
    }
    /// `e^self - 1`, with the range limits of [`Dec::exp`].
    pub fn exp_m1(self) -> Result<Self, NumError> {
        let lim = WorkDec::from_i64(23026);
        if self.0.cmp_val(lim) == Ordering::Greater {
            return Err(NumError::Overflow);
        }
        if self.0.cmp_val(lim.neg()) == Ordering::Less {
            return Ok(Wide(WorkDec::ONE.neg()));
        }
        work_expm1(self.0).map(Wide)
    }
}

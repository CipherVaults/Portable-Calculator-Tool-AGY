//! A small positive probability may round to zero as a binary64 number.
//! Keep the exponent separate until the value reaches the worksheet.
use core::f64::consts::{LN_10, LN_2};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum ScaledProbability {
    Decimal(String),
    UpperBound(&'static str),
}

pub(super) const LIMIT: ScaledProbability = ScaledProbability::UpperBound("1e-9999");

// The high part is an exact multiple of 2^-16. An exponent up to 9999
// times HI is exact, and LO restores the low part of ln(10).
pub(super) const HI: f64 = 2.302_581_787_109_375;
pub(super) const LO: f64 = 0.000_003_305_884_670_684_018;

pub(super) fn from_log(ln: f64) -> ScaledProbability {
    if ln < -24_000.0 {
        return LIMIT;
    }
    let exponent = libm::floor(ln * core::f64::consts::LOG10_E) as i32;
    let e = f64::from(exponent);
    from_decade(exponent, (ln - e * HI) - e * LO)
}

pub(super) fn from_decade(mut exponent: i32, mut remainder: f64) -> ScaledProbability {
    if remainder < 0.0 {
        exponent -= 1;
        remainder += core::f64::consts::LN_10;
    } else if remainder >= core::f64::consts::LN_10 {
        exponent += 1;
        remainder -= core::f64::consts::LN_10;
    }
    if exponent < -9999 {
        return LIMIT;
    }
    let fraction = libm::exp(remainder);
    let mut digits = format!("{fraction:.12}");
    if digits.starts_with("10.") {
        digits = "1".to_owned();
        exponent += 1;
    }
    let coefficient = digits.trim_end_matches('0').trim_end_matches('.');
    ScaledProbability::Decimal(format!("{coefficient}e{exponent}"))
}

// Two-limb logarithms for probabilities near the worksheet cutoff.
// Shared by the Student-t cutoff and the rare discrete events.
#[derive(Clone, Copy)]
pub(super) struct Pair(pub(super) f64, pub(super) f64);

pub(super) const LOG_TWO: Pair = Pair(LN_2, 2.319_046_813_846_299_6e-17);
pub(super) const LOG_TEN: Pair = Pair(LN_10, -2.170_756_223_382_249_4e-16);

impl Pair {
    pub(super) fn sum(x: f64, y: f64) -> Self {
        let s = x + y;
        let v = s - x;
        Self(s, (x - (s - v)) + (y - v))
    }

    pub(super) fn add(self, y: Self) -> Self {
        let Self(s, t) = Self::sum(self.0, y.0);
        Self::sum(s, t + (self.1 + y.1))
    }

    pub(super) fn times(self, y: Self) -> Self {
        let p = self.0 * y.0;
        let rest = libm::fma(self.0, y.0, -p) + (self.0 * y.1 + self.1 * y.0);
        Self::sum(p, rest)
    }

    pub(super) fn scale(self, y: f64) -> Self {
        self.times(Self(y, 0.0))
    }

    pub(super) fn over(self, y: Self) -> Self {
        let q = self.0 / y.0;
        let residual = libm::fma(-q, y.0, self.0) + (self.1 - q * y.1);
        Self::sum(q, residual / y.0)
    }

    // Reduce the mantissa so |s| < 0.172 in DLMF 4.6.4.
    pub(super) fn log_pair(self) -> Self {
        let (mut m, mut e) = libm::frexp(self.0);
        if m < core::f64::consts::FRAC_1_SQRT_2 {
            m *= 2.0;
            e -= 1;
        }
        let y = Self(m, libm::scalbn(self.1, -e));
        let s = y.add(Self(-1.0, 0.0)).over(y.add(Self(1.0, 0.0)));
        let step = s.times(s);
        let mut term = s;
        let mut total = term;
        for k in 1..=16 {
            term = term.times(step);
            total = total.add(term.over(Self(f64::from(2 * k + 1), 0.0)));
        }
        LOG_TWO.scale(f64::from(e)).add(total.scale(2.0))
    }

    // Keep both limbs until after removing the power of ten. In particular,
    // compare to the last writable decade before rounding the coefficient.
    pub(super) fn scaled(self) -> ScaledProbability {
        if self.0 < -24_000.0 {
            return LIMIT;
        }
        let e = (libm::floor(self.0 * core::f64::consts::LOG10_E) as i32).max(-9999);
        let remainder = self.add(LOG_TEN.scale(-f64::from(e))).0;
        from_decade(e, remainder)
    }
}

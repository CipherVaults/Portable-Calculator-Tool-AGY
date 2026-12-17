//! A small positive probability may round to zero as a binary64 number.
//! Keep the exponent separate until the value reaches the worksheet.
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

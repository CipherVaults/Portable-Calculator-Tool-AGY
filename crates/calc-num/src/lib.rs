//! Pure, deterministic 34-digit IEEE-754 decimal128-class numeric engine
//! with 63-digit internal working precision for transcendentals.
//!
//! Invariants:
//! - `#![forbid(unsafe_code)]`
//! - Zero panicking calls in non-test source
//! - Zero system I/O, clock, time zone, or locale access
//! - Zero floating-point (`f32`/`f64`) instructions — 100% deterministic native & WASM parity
#![forbid(unsafe_code)]

mod dec;
mod error;
mod transcendental;
mod u256;
mod work;

pub use dec::{group_decimal_str, Dec, FormatOptions, PRECISION, SCI_EXP_MAX, SCI_EXP_MIN};
pub use error::NumError;
pub use transcendental::AngleUnit;

/// Decoupled engine crate version reported by `meta.versions`.
pub const ENGINE_VERSION: &str = "1.0.0";

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }

    #[test]
    fn exact_decimal_arithmetic_and_half_even_rounding() {
        assert_eq!(d("0.1").add(d("0.2")).unwrap().to_canonical_string(), "0.3");
        assert_eq!(
            d("1").div(d("3")).unwrap().to_canonical_string(),
            "0.3333333333333333333333333333333333"
        );
        assert_eq!(
            d("2").div(d("3")).unwrap().to_canonical_string(),
            "0.6666666666666666666666666666666667"
        );
        // Half-even tie tests at 34th digit
        assert_eq!(
            d("10000000000000000000000000000000005").to_canonical_string(),
            "1e+34"
        );
        assert_eq!(
            d("10000000000000000000000000000000015").to_canonical_string(),
            "1.000000000000000000000000000000002e+34"
        );
        assert_eq!(d("2.5").round().unwrap(), d("2"));
        assert_eq!(d("3.5").round().unwrap(), d("4"));
        assert_eq!(d("-2.5").round().unwrap(), d("-2"));
        assert_eq!(d("-3.5").round().unwrap(), d("-4"));
        assert_eq!(d("2.1").floor().unwrap(), d("2"));
        assert_eq!(d("-2.1").floor().unwrap(), d("-3"));
        assert_eq!(d("2.1").ceil().unwrap(), d("3"));
        assert_eq!(d("-2.1").ceil().unwrap(), d("-2"));
    }

    #[test]
    fn exact_overflow_underflow_and_domain_errors() {
        assert_eq!(d("1").div(d("0")), Err(NumError::DivideByZero));
        assert_eq!(d("1e9999").mul(d("10")), Err(NumError::Overflow));
        assert_eq!(d("1e-9999").div(d("10")), Err(NumError::Underflow));
        assert!(matches!(d("-1").sqrt(), Err(NumError::Domain(_))));
        assert!(matches!(d("0").ln(), Err(NumError::Domain(_))));
        assert!(matches!(d("-2").ln(), Err(NumError::Domain(_))));
        assert!(matches!(
            d("90").tan(AngleUnit::Deg),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(
            d("270").tan(AngleUnit::Deg),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(
            d("100").tan(AngleUnit::Grad),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(
            d("1.1").asin(AngleUnit::Deg),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(
            d("-1.1").acos(AngleUnit::Rad),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(d("0.5").acosh(), Err(NumError::Domain(_))));
        assert!(matches!(d("1").atanh(), Err(NumError::Domain(_))));
        assert!(matches!(d("-1").factorial(), Err(NumError::Domain(_))));
    }

    #[test]
    fn exact_trig_special_angles_deg_grad_rad() {
        assert_eq!(d("0").sin(AngleUnit::Deg).unwrap(), d("0"));
        assert_eq!(d("30").sin(AngleUnit::Deg).unwrap(), d("0.5"));
        assert_eq!(d("90").sin(AngleUnit::Deg).unwrap(), d("1"));
        assert_eq!(d("90").cos(AngleUnit::Deg).unwrap(), d("0"));
        assert_eq!(d("180").sin(AngleUnit::Deg).unwrap(), d("0"));
        assert_eq!(d("180").cos(AngleUnit::Deg).unwrap(), d("-1"));
        assert_eq!(d("270").sin(AngleUnit::Deg).unwrap(), d("-1"));
        assert_eq!(d("270").cos(AngleUnit::Deg).unwrap(), d("0"));
        assert_eq!(d("45").tan(AngleUnit::Deg).unwrap(), d("1"));
        assert_eq!(d("-45").tan(AngleUnit::Deg).unwrap(), d("-1"));
        assert_eq!(d("60").cos(AngleUnit::Deg).unwrap(), d("0.5"));
        // Huge degree angles reduce exactly!
        assert_eq!(d("36000000030").sin(AngleUnit::Deg).unwrap(), d("0.5"));
        assert!(!d("1e1000").sin(AngleUnit::Deg).unwrap().is_zero());
        // Gradians
        assert_eq!(d("100").cos(AngleUnit::Grad).unwrap(), d("0"));
        assert_eq!(d("100").sin(AngleUnit::Grad).unwrap(), d("1"));
        assert_eq!(d("50").tan(AngleUnit::Grad).unwrap(), d("1"));
        assert_eq!(d("200").sin(AngleUnit::Grad).unwrap(), d("0"));
        assert_eq!(d("200").cos(AngleUnit::Grad).unwrap(), d("-1"));
        // Inverse trig exact values
        assert_eq!(d("0.5").asin(AngleUnit::Deg).unwrap(), d("30"));
        assert_eq!(d("0.5").acos(AngleUnit::Deg).unwrap(), d("60"));
        assert_eq!(d("1").atan(AngleUnit::Deg).unwrap(), d("45"));
        assert_eq!(d("1").atan(AngleUnit::Grad).unwrap(), d("50"));
    }

    #[test]
    fn high_precision_transcendentals_and_combinatorics() {
        // sqrt(2) to 34 digits
        assert_eq!(
            d("2").sqrt().unwrap().to_canonical_string(),
            "1.414213562373095048801688724209698"
        );
        // cbrt(-8) = -2, cbrt(27) = 3
        assert_eq!(d("-8").cbrt().unwrap(), d("-2"));
        assert_eq!(d("27").cbrt().unwrap(), d("3"));
        // exp(1) == E
        assert_eq!(d("1").exp().unwrap(), Dec::E);
        // ln(Dec::E) equals exact ln(2.718281828459045235360287471352662) to 34 digits!
        assert_eq!(
            Dec::E.ln().unwrap().to_canonical_string(),
            "0.9999999999999999999999999999999998"
        );
        // 63-digit WorkDec::E satisfies ln(E) == 1 to all 34 digits
        assert_eq!(
            transcendental::work_ln(work::WorkDec::E)
                .unwrap()
                .to_dec()
                .unwrap(),
            Dec::ONE
        );
        assert_eq!(work::WorkDec::E.to_dec().unwrap(), Dec::E);
        assert_eq!(work::WorkDec::PI.to_dec().unwrap(), Dec::PI);
        // log10(1000) == 3, log2(1024) == 10
        assert_eq!(d("1000").log10().unwrap(), d("3"));
        assert_eq!(d("1024").log2().unwrap(), d("10"));
        // Hyperbolic round-trips
        assert_eq!(d("0").sinh().unwrap(), d("0"));
        assert_eq!(d("0").cosh().unwrap(), d("1"));
        assert_eq!(d("0").tanh().unwrap(), d("0"));
        assert_eq!(d("1000").tanh().unwrap(), d("1"));
        assert_eq!(d("-1000").tanh().unwrap(), d("-1"));
        assert_eq!(d("2").sinh().unwrap().asinh().unwrap(), d("2"));
        assert_eq!(d("3").cosh().unwrap().acosh().unwrap(), d("3"));
        let atanh_rt = d("0.5").tanh().unwrap().atanh().unwrap();
        assert!(atanh_rt.sub(d("0.5")).unwrap().abs() <= d("1e-33"));
        // Exact integer and negative powers
        assert_eq!(d("-2").pow(d("3")).unwrap(), d("-8"));
        assert_eq!(d("-2").pow(d("-2")).unwrap(), d("0.25"));
        assert_eq!(d("9").pow(d("0.5")).unwrap(), d("3"));
        assert_eq!(d("0").pow(d("0")).unwrap(), d("1"));
        // Factorial & Gamma: (-0.5)! = Gamma(0.5) = sqrt(pi), (0.5)! = sqrt(pi)/2
        assert_eq!(d("0").factorial().unwrap(), d("1"));
        assert_eq!(d("10").factorial().unwrap(), d("3628800"));
        assert_eq!(
            d("20").factorial().unwrap().to_canonical_string(),
            "2432902008176640000"
        );
        let half_fact = d("0.5").factorial().unwrap();
        assert_eq!(
            half_fact.to_canonical_string(),
            "0.8862269254527580136490837416705726"
        );
        assert_eq!(
            d("-0.5").factorial().unwrap().to_canonical_string(),
            "1.772453850905516027298167483341145"
        );
        // nPr & nCr
        assert_eq!(Dec::npr(d("10"), d("3")).unwrap(), d("720"));
        assert_eq!(Dec::ncr(d("10"), d("3")).unwrap(), d("120"));
        assert_eq!(Dec::ncr(d("52"), d("5")).unwrap(), d("2598960"));
        // Remainder (truncated & Euclidean)
        assert_eq!(d("7").rem(d("3")).unwrap(), d("1"));
        assert_eq!(d("-7").rem(d("3")).unwrap(), d("-1"));
        assert_eq!(d("-7").rem_euclid(d("3")).unwrap(), d("2"));
        // Grouping helper
        assert_eq!(group_decimal_str("1234567.8901", ','), "1,234,567.8901");
        assert_eq!(group_decimal_str("-1234567", ','), "-1,234,567");
        assert_eq!(group_decimal_str("1.2345e+20", ','), "1.2345e+20");
    }
}

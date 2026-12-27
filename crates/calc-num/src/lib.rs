//! Pure, deterministic 34-significant-digit decimal arithmetic engine
//! with 63-digit internal working precision for transcendentals.
//!
//! Invariants:
//! - `#![forbid(unsafe_code)]`
//! - Zero panicking calls in non-test source
//! - Zero system I/O, clock, time zone, or locale access
//! - Zero floating-point (`f32`/`f64`) instructions — 100% deterministic native & WASM parity
#![forbid(unsafe_code)]

pub mod assurance;
mod dec;
mod error;
pub mod positive;
mod sample;
mod transcendental;
mod u256;
mod wide;
mod work;

pub use dec::{group_decimal_str, Dec, FormatOptions, PRECISION, SCI_EXP_MAX, SCI_EXP_MIN};
pub use error::NumError;
pub use sample::SampleMoments;
pub use transcendental::AngleUnit;
pub use u256::pow_mod_u128;
pub use wide::Wide;

/// Decoupled engine crate version reported by `meta.versions`.
pub const ENGINE_VERSION: &str = "1.0.0";

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }

    // Reference values from mpmath 1.4.1 at 140 decimal digits on the
    // original input strings, rounded once to 34 significant digits.
    #[test]
    fn factorial_reflection_retains_offsets_on_both_sides_of_poles() {
        for (x, expected) in [
            (
                "-1.000000000000000000000000000000001",
                "-1000000000000000000000000000000001",
            ),
            (
                "-0.9999999999999999999999999999999999",
                "9999999999999999999999999999999999",
            ),
            ("-1.999999999999999999999999999999999", "-1e33"),
            (
                "-2.000000000000000000000000000000001",
                "999999999999999999999999999999999.6",
            ),
            ("-0.875", "7.533941598797611904699229841215134"),
        ] {
            assert_eq!(d(x).factorial(), Ok(d(expected)), "{x}!");
        }
    }

    #[test]
    fn factorial_checks_the_reflected_result_at_the_exponent_floor() {
        let pole = d("-3258");
        let step = d("1e-30");
        assert_eq!(
            pole.sub(step).unwrap().factorial(),
            Ok(d("1.242161280842377413805576468514717e-9999"))
        );
        assert_eq!(
            pole.add(step).unwrap().factorial(),
            Ok(d("-1.242161280842377413805576468534812e-9999"))
        );
        assert_eq!(
            pole.sub(d("2e-30")).unwrap().factorial(),
            Err(NumError::Underflow)
        );
        assert!(matches!(pole.factorial(), Err(NumError::Domain(_))));
        assert_eq!(d("-3260.5").factorial(), Err(NumError::Underflow));
    }

    #[test]
    fn factorial_shifts_the_argument_at_working_precision() {
        assert_eq!(
            d("9.000000000000000000000000000000001").factorial(),
            Ok(d("362880.0000000000000000000000000008"))
        );
        assert_eq!(
            d("9.999999999999999999999999999999999").factorial(),
            Ok(d("3628799.999999999999999999999999991"))
        );
        assert!(d("3248").factorial().is_ok());
        assert_eq!(d("3249").factorial(), Err(NumError::Overflow));
    }

    #[test]
    fn dot_product_cancellation_outlives_a_working_precision_window() {
        let huge = d("1e9999");
        let tiny = d("1e-9999");
        for (u, v) in [(Dec::ONE, Dec::ONE), (tiny, Dec::ONE), (huge, Dec::ONE)] {
            assert_eq!(
                Dec::dot_product(&[huge, u, huge.neg()], &[huge, v, huge]),
                Ok(u)
            );
        }
        assert_eq!(
            Dec::dot_product(&[huge, tiny, huge.neg()], &[huge, tiny, huge]),
            Err(NumError::Underflow)
        );
        // n(n-2) - (n-1)^2 = -1. Both products have 68 digits.
        let n = d("9999999999999999999999999999999999");
        let m = n.sub(Dec::ONE).unwrap();
        let k = m.sub(Dec::ONE).unwrap();
        assert_eq!(Dec::dot_product(&[n, m.neg()], &[k, m]), Ok(Dec::ONE.neg()));
        // An arbitrarily small positive correction breaks an exact tie.
        let midpoint = d("2000000000000000000000000000000001");
        let expected = d("1000000000000000000000000000000001");
        assert_eq!(
            Dec::difference_of_products(midpoint, Dec::HALF, tiny.neg(), tiny),
            Ok(expected)
        );
        assert_eq!(
            Dec::difference_of_products(midpoint, Dec::HALF, tiny, tiny),
            Ok(d("1e33"))
        );
    }

    #[test]
    fn log1p_and_compound_growth_keep_small_inputs() {
        // mpmath at 60 digits, rounded to 34 significant digits.
        assert_eq!(
            d("1e-30").ln_1p(),
            Ok(d("9.999999999999999999999999999995e-31"))
        );
        assert_eq!(
            d("0.5").ln_1p(),
            Ok(d("0.4054651081081643819780131154643491"))
        );
        assert_eq!(
            d("1e-20").compound_growth_minus_one(d("365"), d("12")),
            Ok(d("3.041666666666666667114045138888889e-19"))
        );
        assert_eq!(
            d("1e-12").growth_and_annuity(d("360")),
            Ok((
                d("1.000000000360000000064620000007711"),
                d("360.0000000646200000077113200006882")
            ))
        );
        assert_eq!(Dec::ZERO.growth_and_annuity(d("7")), Ok((Dec::ONE, d("7"))));
        assert!(d("-1").ln_1p().is_err());
    }

    #[test]
    fn dot_product_uses_wide_accumulation_and_decimal34_range() {
        assert_eq!(
            Dec::dot_product(&[d("1e34"), Dec::ONE, d("-1e34")], &[Dec::ONE; 3]),
            Ok(Dec::ONE)
        );
        assert_eq!(
            Dec::dot_product(&[d("1e9999"), d("-1e9999")], &[Dec::TWO; 2]),
            Ok(Dec::ZERO)
        );
        assert_eq!(
            Dec::dot_product(&[d("1e-4999")], &[d("1e-5000")]),
            Ok(d("1e-9999"))
        );
        assert_eq!(
            Dec::dot_product(&[d("1e-5000")], &[d("1e-5000")]),
            Err(NumError::Underflow)
        );
        assert_eq!(
            Dec::dot_product(&[d("1e5000")], &[d("1e5000")]),
            Err(NumError::Overflow)
        );
        assert!(Dec::dot_product(&[Dec::ONE], &[]).is_err());
        // Last retained digit is respectively even and odd before the halfway increment.
        for (x, result) in [("2", "2"), ("3", "4")] {
            let integer = d("1e33").add(d(x)).unwrap();
            assert_eq!(
                Dec::dot_product(&[integer, Dec::HALF], &[Dec::ONE; 2]),
                Ok(d("1e33").add(d(result)).unwrap())
            );
        }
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
    fn signed_turn_reduction_preserves_tiny_angles() {
        for (unit, expected) in [
            (AngleUnit::Deg, "-1.745329251994329576923690768488613e-52"),
            (AngleUnit::Grad, "-1.570796326794896619231321691639751e-52"),
        ] {
            let tiny = d("-1e-50");
            assert_eq!(tiny.sin(unit).unwrap(), d(expected));
            assert_eq!(tiny.tan(unit).unwrap(), d(expected));
            assert_eq!(tiny.cos(unit).unwrap(), Dec::ONE);
        }
    }

    #[test]
    fn signed_turn_reduction_preserves_neighbors_of_poles() {
        for (unit, text) in [
            (AngleUnit::Deg, "89.99999999999999999999999999999999"),
            (AngleUnit::Deg, "90.00000000000000000000000000000001"),
            (AngleUnit::Grad, "99.99999999999999999999999999999999"),
            (AngleUnit::Grad, "100.0000000000000000000000000000001"),
            (AngleUnit::Deg, "45.00000000000000000000000000000002"),
            (AngleUnit::Grad, "49.99999999999999999999999999999999"),
        ] {
            let x = d(text);
            let y = x.neg();
            let t = x.tan(unit).unwrap();
            assert_ne!(t.abs(), Dec::ONE, "{text}");
            assert!(!x.cos(unit).unwrap().is_zero());
            assert_eq!(y.tan(unit).unwrap(), t.neg(), "{text}");
            assert_eq!(y.cos(unit).unwrap(), x.cos(unit).unwrap(), "{text}");
            assert_eq!(y.sin(unit).unwrap(), x.sin(unit).unwrap().neg(), "{text}");
        }
    }

    #[test]
    fn quarter_turn_offsets_check_the_domain_before_evaluation() {
        assert_eq!(
            Dec::sin_quarter_offset(0, 1, 0),
            Err(NumError::DivideByZero)
        );
        assert!(matches!(
            Dec::cos_quarter_offset(1, 2, 3),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(
            Dec::tan_quarter_offset(3, 0, 1),
            Err(NumError::Domain(_))
        ));
        assert_eq!(Dec::sin_quarter_offset(5, 0, 1), Ok(Dec::ONE));
        assert_eq!(
            Dec::cos_quarter_offset(3, 1, -2),
            Dec::sin_quarter_offset(0, -1, 2)
        );
    }

    #[test]
    fn rational_pi_reduction_covers_the_signed_integer_boundaries() {
        assert_eq!(Dec::sin_pi_rational(1, 0), Err(NumError::DivideByZero));
        assert_eq!(Dec::cos_pi_rational(i128::MIN, i128::MIN), Ok(Dec::NEG_ONE));
        assert_eq!(
            Dec::sin_pi_rational(i128::MIN, i128::MAX),
            Dec::sin_pi_rational(1, i128::MAX)
        );
        assert_eq!(Dec::sin_pi_rational(i128::MIN / 2, i128::MIN), Ok(Dec::ONE));
        assert_eq!(Dec::tan_pi_rational(1, -4), Ok(Dec::NEG_ONE));
        assert_eq!(Dec::cos_pi_rational(-3, 2), Ok(Dec::ZERO));
        assert!(matches!(
            Dec::tan_pi_rational(-3, 2),
            Err(NumError::Domain(_))
        ));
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

    #[test]
    fn num02_large_integer_powers_of_negative_bases() {
        // Odd/even parity outside i64::MAX (both positive and negative exponents)
        assert_eq!(d("-1").pow(d("9223372036854775809")).unwrap(), d("-1"));
        assert_eq!(d("-1").pow(d("-9223372036854775809")).unwrap(), d("-1"));
        assert_eq!(d("-1").pow(d("9223372036854775808")).unwrap(), d("1"));
        assert_eq!(d("-1").pow(d("-9223372036854775808")).unwrap(), d("1"));
        assert_eq!(d("-1").pow(d("1e20")).unwrap(), d("1"));
        assert_eq!(d("-1").pow(d("-1e20")).unwrap(), d("1"));
        assert_eq!(
            d("-1")
                .pow(d("1234567890123456789012345678901235"))
                .unwrap(),
            d("-1")
        );
        assert_eq!(
            d("-1")
                .pow(d("1234567890123456789012345678901234"))
                .unwrap(),
            d("1")
        );

        // Magnitude near 1 raised to 1e20 must match positive-base magnitude instead of false overflow
        let pos = d("1.000000000000000000000000000000001")
            .pow(d("1e20"))
            .unwrap();
        let neg_even = d("-1.000000000000000000000000000000001")
            .pow(d("1e20"))
            .unwrap();
        assert_eq!(neg_even, pos);
        assert!(neg_even.is_positive());
        assert_eq!(
            neg_even.to_canonical_string(),
            "1.000000000000100000000000005"
        );

        // Odd large exponent just above i64::MAX preserves negative sign and magnitude
        let pos_odd = d("1.000000000000000000000000000000001")
            .pow(d("9223372036854775809"))
            .unwrap();
        let neg_odd = d("-1.000000000000000000000000000000001")
            .pow(d("9223372036854775809"))
            .unwrap();
        assert_eq!(neg_odd, pos_odd.neg());
        assert!(neg_odd.is_negative());

        // Base just below magnitude 1 raised to 1e20 (even -> positive, no false underflow)
        let pos_below = d("0.999999999999999999999999999999999")
            .pow(d("1e20"))
            .unwrap();
        let neg_below = d("-0.999999999999999999999999999999999")
            .pow(d("1e20"))
            .unwrap();
        assert_eq!(neg_below, pos_below);
        assert!(neg_below.is_positive());

        // Genuine overflow / underflow for non-unit bases still trigger cleanly
        assert_eq!(d("-2").pow(d("1e20")), Err(NumError::Overflow));
        assert_eq!(d("-2").pow(d("-1e20")), Err(NumError::Underflow));
        assert_eq!(d("-0.5").pow(d("1e20")), Err(NumError::Underflow));
        assert_eq!(d("-0.5").pow(d("-1e20")), Err(NumError::Overflow));
    }

    #[test]
    fn num29_asinh_tiny_argument_precision() {
        // Must never collapse to 0 or lose significant digits
        assert_eq!(d("1e-80").asinh().unwrap(), d("1e-80"));
        assert_eq!(d("-1e-80").asinh().unwrap(), d("-1e-80"));
        let tiny_34 = d("1.234567890123456789012345678901234e-50");
        assert_eq!(tiny_34.asinh().unwrap(), tiny_34);
        assert_eq!(tiny_34.neg().asinh().unwrap(), tiny_34.neg());

        // Regime transitions & cubic correction accuracy: asinh(1e-10) = 1e-10 - (1/6)e-30 + ...
        assert_eq!(
            d("1e-10").asinh().unwrap().to_canonical_string(),
            "9.999999999999999999983333333333333e-11"
        );
        // Continuity across 0.1 boundary (series vs ln(x + sqrt(x^2 + 1)))
        for s in [
            "0.05",
            "0.0999999999999999999999999999999999",
            "0.1",
            "0.2",
            "1",
            "1e20",
            "1e50",
        ] {
            let x = d(s);
            let y = x.asinh().unwrap();
            assert_eq!(x.neg().asinh().unwrap(), y.neg());
            if x.sci_exp() < 3 {
                let back = y.sinh().unwrap();
                let rel = back.sub(x).unwrap().abs().div(x).unwrap();
                assert!(
                    rel <= d("1e-33"),
                    "asinh roundtrip failed for {s}: rel={rel}"
                );
            }
        }
    }

    #[test]
    fn num03_rational_powers_and_odd_roots() {
        assert_eq!(d("-8").pow_rational(1, 3).unwrap(), d("-2"));
        assert_eq!(d("-8").pow_rational(2, 3).unwrap(), d("4"));
        assert_eq!(d("-8").pow_rational(-1, 3).unwrap(), d("-0.5"));
        assert_eq!(d("-32").pow_rational(1, 5).unwrap(), d("-2"));
        assert_eq!(d("-32").pow(d("0.2")).unwrap(), d("-2"));
        assert_eq!(d("-32").pow(d("0.4")).unwrap(), d("4"));
        assert!(matches!(
            d("-1").pow_rational(1, 2),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(
            d("-8").pow_rational(1, 4),
            Err(NumError::Domain(_))
        ));
        assert!(matches!(d("-1").pow(d("0.5")), Err(NumError::Domain(_))));
        assert_eq!(
            Dec::pi_rational(1, 6).unwrap(),
            d("0.5235987755982988730771072305465838")
        );
    }

    #[test]
    fn num26_strict_canonical_decimal_parsing() {
        for bad in [
            "1,5", "1,2,3", "1,000", "1_000", "1 000", "١٫٥", "١", "1.2.3",
        ] {
            assert!(
                matches!(Dec::parse(bad), Err(NumError::Parse(_))),
                "expected Dec::parse({bad:?}) to fail"
            );
        }
        assert_eq!(Dec::parse("  -1.5e+2  ").unwrap(), d("-150"));
    }
}

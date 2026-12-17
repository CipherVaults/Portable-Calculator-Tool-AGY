//! Verify the rendered conversion against the input decimal and unit definitions.
use super::{mul_rat_u128, parse_pos_rat_str, reduce_u128, FactorSpec, TempScale, UnitDef};

type Ratio = (u128, u128);

fn factor(spec: FactorSpec) -> Option<Ratio> {
    let FactorSpec::Rational { num, den } = spec else {
        return None;
    };
    let (n, d) = parse_pos_rat_str(den)?;
    mul_rat_u128(parse_pos_rat_str(num)?, (d, n))
}

fn signed(s: &str) -> Option<(bool, Ratio)> {
    let value = parse_pos_rat_str(s.trim_start_matches(['+', '-']))?;
    Some((s.starts_with('-') && value.0 != 0, value))
}

// Affine scales all have integer parameters in units of 1/900 kelvin.
fn absolute(s: &str, scale: TempScale) -> Option<(bool, Ratio)> {
    let (multiple, offset) = match scale {
        TempScale::Celsius => (900, 245835u128),
        TempScale::Kelvin => (900, 0),
        TempScale::Fahrenheit => (500, 229835),
        TempScale::Rankine => (500, 0),
    };
    let (negative, (n, d)) = signed(s)?;
    let value = n.checked_mul(multiple)?;
    let delta = offset.checked_mul(d)?;
    let numerator = if negative {
        delta.abs_diff(value)
    } else {
        delta.checked_add(value)?
    };
    Some((negative && value > delta, reduce_u128(numerator, d)?))
}

// A normalized decimal tuple also works at exponents outside the rational verifier's range.
fn decimal_key(s: &str) -> Option<(bool, String, i32)> {
    let (base, exponent) = match s.split_once(['e', 'E']) {
        Some((b, e)) => (b, e.parse::<i32>().ok()?),
        None => (s, 0),
    };
    let unsigned = base.trim_start_matches(['+', '-']);
    let places = unsigned.split_once('.').map_or(0, |(_, f)| f.len());
    let digits = unsigned.replace('.', "");
    let digits = digits.trim_start_matches('0');
    if digits.is_empty() {
        return Some((false, String::new(), 0));
    }
    let significant = digits.trim_end_matches('0');
    let exponent = exponent
        .checked_sub(i32::try_from(places).ok()?)?
        .checked_add(i32::try_from(digits.len() - significant.len()).ok()?)?;
    Some((base.starts_with('-'), significant.to_owned(), exponent))
}

pub(super) fn verify(input: &str, output: &str, from: &UnitDef, to: &UnitDef) -> Option<bool> {
    if from.id == to.id {
        return Some(decimal_key(input)? == decimal_key(output)?);
    }
    match (from.spec, to.spec) {
        (FactorSpec::Temp(a), FactorSpec::Temp(b)) => {
            Some(absolute(input, a)? == absolute(output, b)?)
        }
        (FactorSpec::RadianInTurns, _) | (_, FactorSpec::RadianInTurns) => {
            // A nonzero rational multiple of pi (or 1/pi) cannot be a finite decimal.
            Some(decimal_key(input)?.1.is_empty())
        }
        (a, b) => {
            let (a, b) = (factor(a)?, factor(b)?);
            if a == b {
                return Some(decimal_key(input)? == decimal_key(output)?);
            }
            let (in_neg, x) = signed(input)?;
            let (out_neg, y) = signed(output)?;
            Some(in_neg == out_neg && mul_rat_u128(x, a)? == mul_rat_u128(y, b)?)
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::convert;

    #[test]
    fn sa_ex_01_through_03_and_rounded_factors() {
        for (category, from, to, input, expected, kind, exact) in [
            ("length", "km", "m", "1", "1000", "linear", true),
            (
                "temperature",
                "degC_absolute",
                "K_absolute",
                "0",
                "273.15",
                "absolute_temperature",
                true,
            ),
            (
                "temperature",
                "degC_difference",
                "K_difference",
                "1",
                "1",
                "temperature_difference",
                true,
            ),
            (
                "temperature_difference",
                "degF_difference",
                "K_difference",
                "9",
                "5",
                "temperature_difference",
                true,
            ),
            (
                "temperature",
                "F",
                "C",
                "-40",
                "-40",
                "absolute_temperature",
                true,
            ),
            (
                "length",
                "km",
                "mi",
                "1",
                "0.6213711922373339696174341843633182",
                "linear",
                false,
            ),
        ] {
            let r = convert(category, from, to, input, false).unwrap();
            assert_eq!(r.value, expected);
            assert_eq!(r.exact_conversion, Some(exact));
            assert_eq!(r.affine_kind, kind);
            assert_eq!(r.catalog_edition, "BIPM-SI-9th-v4.01-2026");
            assert!(r.assurance.rigorous_bound.is_none());
        }
        assert!(convert("temperature", "degC_difference", "K", "1", false).is_err());
        assert!(convert("temperature", "C", "K_difference", "1", false).is_err());
        assert_eq!(
            convert("length", "km", "km", "1e9999", false)
                .unwrap()
                .exact_conversion,
            Some(true)
        );
    }
}

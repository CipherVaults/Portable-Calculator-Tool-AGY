//! Exact decimals behind the binary64 observations of a list.
//!
//! A quartile can be the average of two observations, and a box-plot limit
//! adds 1.5 times the distance between the quartiles. With binary64 sums,
//! 1.6 and 2.2 average to 1.9000000000000001, and a value that lies exactly
//! on the limit can fall outside it. These sums use whole numbers instead.
//! Only a finished average is rounded, once, to the nearest binary64 value.
use core::cmp::Ordering;
use std::collections::BTreeMap;

const STEP: i32 = 9;
const BASE: i128 = 1_000_000_000;

/// `coefficient * 10^exponent`, with the sign apart. No rounding.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TypedDecimal {
    negative: bool,
    coefficient: u128,
    exponent: i32,
}

impl TypedDecimal {
    pub(crate) const ZERO: Self = Self {
        negative: false,
        coefficient: 0,
        exponent: 0,
    };
    pub(crate) const ONE: Self = Self {
        negative: false,
        coefficient: 1,
        exponent: 0,
    };

    /// Reads plain or scientific notation. Refuses more than 38 significant
    /// digits and magnitudes far outside binary64 rather than rounding them.
    pub fn parse(text: &str) -> Option<Self> {
        let (negative, text) = match text.as_bytes().first()? {
            b'-' => (true, &text[1..]),
            b'+' => (false, &text[1..]),
            _ => (false, text),
        };
        let (digits, exponent) = match text.split_once(['e', 'E']) {
            Some((digits, exponent)) => (digits, exponent.parse::<i32>().ok()?),
            None => (text, 0),
        };
        let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
        if whole.is_empty() && fraction.is_empty() {
            return None;
        }
        let mut coefficient = 0u128;
        let (mut kept, mut zeros) = (0u32, 0u32);
        for byte in whole.bytes().chain(fraction.bytes()) {
            match byte {
                // Trailing zeros only move the exponent.
                b'0' if kept == 0 => {}
                b'0' => zeros += 1,
                b'1'..=b'9' => {
                    kept += zeros + 1;
                    if kept > 38 {
                        return None;
                    }
                    coefficient = coefficient * 10u128.pow(zeros + 1) + u128::from(byte - b'0');
                    zeros = 0;
                }
                _ => return None,
            }
        }
        if coefficient == 0 {
            return Some(Self::ZERO);
        }
        let places = i32::try_from(fraction.len()).ok()?;
        let exponent = exponent
            .checked_sub(places)?
            .checked_add(i32::try_from(zeros).ok()?)?;
        (-1000..=1000).contains(&exponent).then_some(Self {
            negative,
            coefficient,
            exponent,
        })
    }

    /// The shortest decimal that names this binary64 value. That is the
    /// number a person typed whenever it had at most 15 significant digits.
    /// Two such decimals can be equally near. Take the even one, as the
    /// number is shown on screen, where `{:e}` alone would round up.
    pub(crate) fn shortest(value: f64) -> Self {
        let short = format!("{value:e}");
        let digits = short.bytes().take_while(|&b| b != b'e');
        let places = digits.filter(u8::is_ascii_digit).count().saturating_sub(1);
        let even = format!("{value:.places$e}");
        let text = if even.parse() == Ok(value) {
            even
        } else {
            short
        };
        Self::parse(&text).unwrap_or(Self::ZERO)
    }

    pub(crate) fn cmp_exact(self, other: Self) -> Ordering {
        let difference = Total::new(&[(1, self), (-1, other)]);
        if difference.negative {
            Ordering::Less
        } else if difference.is_positive() {
            Ordering::Greater
        } else {
            Ordering::Equal
        }
    }
}

/// `sum(factor * decimal)`, exact. Factors stay below 10,000.
pub(crate) struct Total {
    negative: bool,
    /// Magnitude in base 10^9, lowest column first.
    columns: Vec<i128>,
    exponent: i32,
}

impl Total {
    pub(crate) fn new(terms: &[(i128, TypedDecimal)]) -> Self {
        let used = || terms.iter().filter(|(_, x)| x.coefficient != 0);
        let low = used().map(|(_, x)| x.exponent).min().unwrap_or(0);
        let high = used().map(|(_, x)| x.exponent).max().unwrap_or(0);
        // A coefficient below 10^39 spans five columns after the shift, and
        // two more hold the carries.
        let mut columns = vec![0i128; ((high - low) / STEP) as usize + 7];
        for (factor, x) in used() {
            let offset = x.exponent - low;
            let shift = 10i128.pow((offset % STEP) as u32);
            let factor = if x.negative { -factor } else { *factor };
            let mut rest = x.coefficient;
            for column in columns.iter_mut().skip((offset / STEP) as usize) {
                if rest == 0 {
                    break;
                }
                *column += (rest % BASE as u128) as i128 * shift * factor;
                rest /= BASE as u128;
            }
        }
        let negative = carry(&mut columns) < 0;
        if negative {
            // The digits are a complement here. Negate them to a magnitude.
            for column in &mut columns {
                *column = -*column;
            }
            carry(&mut columns);
        }
        Self {
            negative,
            columns,
            exponent: low,
        }
    }

    pub(crate) fn is_positive(&self) -> bool {
        !self.negative && self.columns.iter().any(|&c| c != 0)
    }

    /// The total divided by `parts`, rounded once. The quotient keeps at least
    /// 40 digits. A remainder leaves a last 1, so that the parser never takes
    /// a cut quotient for an exact one.
    pub(crate) fn nearest_part(mut self, parts: u16) -> f64 {
        if parts > 1 {
            let more = 5;
            self.columns.splice(0..0, vec![0; more + 1]);
            self.exponent -= STEP * (more as i32 + 1);
            let mut rest = 0;
            for column in self.columns.iter_mut().skip(1).rev() {
                let v = rest * BASE + *column;
                *column = v / i128::from(parts);
                rest = v % i128::from(parts);
            }
            self.columns[0] = i128::from(rest != 0);
        }
        self.nearest()
    }

    /// Correctly rounded, because the parser reads every digit.
    fn nearest(&self) -> f64 {
        let mut text = String::with_capacity(self.columns.len() * 9 + 8);
        if self.negative {
            text.push('-');
        }
        for column in self.columns.iter().rev() {
            text.push_str(&format!("{column:09}"));
        }
        text.push_str(&format!("e{}", self.exponent));
        let value = text.parse().unwrap_or(f64::NAN);
        // A negative total can round to zero, which has no sign here.
        if value == 0.0 {
            0.0
        } else {
            value
        }
    }
}

/// Brings every column into `0..BASE` and returns what leaves at the top:
/// -1 for a negative total and 0 otherwise.
fn carry(columns: &mut [i128]) -> i128 {
    let mut over = 0;
    for column in columns {
        let v = *column + over;
        over = v.div_euclid(BASE);
        *column = v.rem_euclid(BASE);
    }
    over
}

/// The two observations that a median or quartile averages. Both are the
/// same when one observation is the answer.
pub(crate) type Middle = (f64, f64);

/// Finds the decimal of an observation. Without typed text, a binary64 value
/// stands for its shortest decimal.
#[derive(Default)]
pub struct TypedValues(BTreeMap<u64, TypedDecimal>);

impl TypedValues {
    /// Different decimals need different binary64 values here.
    pub fn insert(&mut self, value: f64, decimal: TypedDecimal) {
        self.0.insert(Self::key(value), decimal);
    }

    fn key(value: f64) -> u64 {
        // Both signs of zero are one observation.
        if value == 0.0 { 0.0f64 } else { value }.to_bits()
    }

    fn of(&self, value: f64) -> TypedDecimal {
        self.0
            .get(&Self::key(value))
            .copied()
            .unwrap_or_else(|| TypedDecimal::shortest(value))
    }

    pub(crate) fn average(&self, (a, b): Middle) -> f64 {
        // (a + b) / 2 = 5(a + b) / 10
        let mut total = Total::new(&[(5, self.of(a)), (5, self.of(b))]);
        total.exponent -= 1;
        total.nearest()
    }

    /// Whether a value lies within 1.5 interquartile ranges of the box. The
    /// limits belong to the inside. With Q1 = (a + b)/2 and Q3 = (c + d)/2,
    /// four times a limit is 5(a + b) - 3(c + d) or 5(c + d) - 3(a + b).
    pub(crate) fn within_fences(&self, q1: Middle, q3: Middle) -> impl Fn(f64) -> bool + '_ {
        let [a, b, c, d] = [q1.0, q1.1, q3.0, q3.1].map(|v| self.of(v));
        move |value| {
            let v = self.of(value);
            let below = Total::new(&[(5, a), (5, b), (-3, c), (-3, d), (-4, v)]);
            let above = Total::new(&[(4, v), (-5, c), (-5, d), (3, a), (3, b)]);
            !below.is_positive() && !above.is_positive()
        }
    }
}

/// Observations replaced by their place in exact order. Two decimals can
/// share one binary64 value and still have different places, and no size of
/// observation overflows a sum.
pub(crate) struct Ranked {
    /// The place of each observation, in the order given.
    pub places: Vec<f64>,
    /// The decimals behind the places.
    pub typed: TypedValues,
    /// The binary64 value to draw for each place.
    drawn: Vec<f64>,
}

impl Ranked {
    pub fn new(values: &[f64], decimals: &[TypedDecimal]) -> Self {
        let mut order: Vec<_> = values.iter().copied().zip(decimals).enumerate().collect();
        order.sort_by(|(_, (v, x)), (_, (w, y))| {
            // Rounding keeps the order, so only equal values need the digits.
            v.partial_cmp(w)
                .filter(|o| o.is_ne())
                .unwrap_or_else(|| x.cmp_exact(**y))
        });
        let mut ranked = Self {
            places: vec![0.0; order.len()],
            typed: TypedValues::default(),
            drawn: Vec::with_capacity(order.len()),
        };
        let mut last = None;
        for (row, (value, &decimal)) in order {
            if last != Some(decimal) {
                last = Some(decimal);
                let place = ranked.drawn.len() as f64;
                ranked.typed.insert(place, decimal);
                ranked.drawn.push(if value == 0.0 { 0.0 } else { value });
            }
            ranked.places[row] = ranked.drawn.len().saturating_sub(1) as f64;
        }
        ranked
    }

    pub fn drawn(&self, place: f64) -> f64 {
        self.drawn.get(place as usize).copied().unwrap_or(f64::NAN)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> TypedDecimal {
        TypedDecimal::parse(text).unwrap()
    }

    #[test]
    fn different_spellings_are_one_decimal() {
        for text in ["1.5", "+1.50", "15e-1", "0.0015E3", "00001.500000"] {
            assert_eq!(d(text), d("1.5"), "{text}");
        }
        assert_eq!(d("-0.000e999"), TypedDecimal::ZERO);
        assert_eq!(d(".5"), d("5.e-1"));
        for text in ["", "-", ".", "1e", "1,5", "NaN", "inf", "1e2000", "1.2.3"] {
            assert_eq!(TypedDecimal::parse(text), None, "{text}");
        }
        let digits = "12345678901234567890123456789012345678";
        assert_eq!(d(digits).coefficient.to_string(), digits);
        assert_eq!(TypedDecimal::parse(&format!("{digits}9")), None);
        assert_eq!(d(&format!("{digits}000")).exponent, 3);
    }

    #[test]
    fn totals_cancel_exactly_and_keep_their_sign() {
        let sign = |terms: &[(i128, &str)]| {
            let t = Total::new(&terms.iter().map(|&(k, x)| (k, d(x))).collect::<Vec<_>>());
            let zero = t.columns.iter().all(|&c| c == 0);
            (t.is_positive(), t.negative, zero)
        };
        assert_eq!(sign(&[(5, "0.2"), (-1, "1")]), (false, false, true));
        assert_eq!(sign(&[(1, "1e300"), (-1, "1e-300")]), (true, false, false));
        assert_eq!(sign(&[(-1, "1e300"), (1, "1e-300")]), (false, true, false));
        assert_eq!(
            sign(&[(1, "1e300"), (1, "1e-300"), (-1, "1e300")]),
            (true, false, false)
        );
        assert_eq!(
            sign(&[(-1, "1e300"), (-1, "1e-300"), (1, "1e300")]),
            (false, true, false)
        );
    }

    #[test]
    fn averages_round_once() {
        let typed = TypedValues::default();
        for (a, b, want) in [
            (1.6, 2.2, 1.9),
            (-1_000_000., 1_000_000.1, 0.05),
            (-63.061, 70.133, 3.536),
            (-0.1, 0.1, 0.0),
            (1.7e308, 1.75e308, 1.725e308),
            (-1.7e308, 1.7e308, 0.0),
            (1e-320, 3e-320, 2e-320),
            (5e-324, 1.5e-323, 1e-323),
            (-5e-324, 0.0, -5e-324),
        ] {
            assert_eq!(
                typed.average((a, b)).to_bits(),
                f64::to_bits(want),
                "{a} {b}"
            );
        }
    }

    #[test]
    fn the_decimal_of_a_number_is_the_one_on_screen() {
        // 800000000000000.25 lies halfway between two 16-digit decimals.
        for (value, text) in [
            (3_200_000_000_000_001. / 4., "800000000000000.2"),
            (3_200_000_000_000_003. / 4., "800000000000000.8"),
            (22.8, "22.8"),
            (-0.1, "-0.1"),
            (5e-324, "5e-324"),
            (f64::MAX, "1.7976931348623157e308"),
            (0.0, "0"),
        ] {
            assert_eq!(TypedDecimal::shortest(value), d(text), "{text}");
        }
    }

    #[test]
    fn places_follow_the_exact_order() {
        let texts = ["2", "1.00000000000000000001", "-0", "1", "1.0", "0", "-3"];
        let decimals = texts.map(d);
        let values = texts.map(|x| x.parse().unwrap());
        let ranked = Ranked::new(&values, &decimals);
        assert_eq!(ranked.places, [4., 3., 1., 2., 2., 1., 0.]);
        assert_eq!(ranked.drawn, [-3., 0., 1., 1., 2.]);
    }
}

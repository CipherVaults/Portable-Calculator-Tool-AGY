//! A list reduction rounds only the final answer. In particular, an
//! intermediate product, partial sum or undivided mean need not fit Dec.
use super::{Total, BASE, LOW, STEP};
use crate::{Dec, NumError, PRECISION};

fn bounded(values: &[Dec]) -> Result<(), NumError> {
    if !(1..=999).contains(&values.len()) {
        return Err(NumError::Domain("A list holds 1 to 999 entries.".into()));
    }
    Ok(())
}

// The input is little-endian in base 10^9. Retain a guard digit and
// collapse the rest, including any division remainder, to a sticky bit.
// A 36-digit coefficient fits u128. Dec::from_parts performs half-even.
fn rounded(
    words: &[u64],
    negative: bool,
    exp: i32,
    mut sticky: bool,
) -> Result<(Dec, bool), NumError> {
    let mut digits = 0;
    let mut coefficient = 0u128;
    for (index, &word) in words.iter().enumerate().rev() {
        if digits == 0 && word == 0 {
            continue;
        }
        let width = if digits == 0 {
            word.ilog10() + 1
        } else {
            STEP as u32
        };
        let keep = width.min(PRECISION + 1 - digits);
        let divisor = 10u64.pow(width - keep);
        coefficient = coefficient * 10u128.pow(keep) + u128::from(word / divisor);
        digits += keep;
        if digits == PRECISION + 1 {
            sticky |= word % divisor != 0 || words[..index].iter().any(|&x| x != 0);
            let exact = !sticky && coefficient.is_multiple_of(10);
            let power = exp + index as i32 * STEP + (width - keep) as i32;
            let value =
                Dec::from_parts(negative, coefficient * 10 + u128::from(sticky), power - 1)?;
            return Ok((value, exact));
        }
    }
    Ok((Dec::from_parts(negative, coefficient, exp)?, true))
}

impl Dec {
    // Work at the exponent of each product. A fixed working precision
    // can lose a small term between two cancelling terms, or round away
    // the low digits of a product before its subtraction.
    pub(crate) fn sum_products(a: &[Self], b: &[Self]) -> Result<Self, NumError> {
        let terms = || {
            a.iter()
                .zip(b)
                .filter(|(x, y)| !x.is_zero() && !y.is_zero())
        };
        let mut low = i32::MAX;
        let mut high = i32::MIN;
        for (x, y) in terms() {
            let column = (x.exp_raw() + y.exp_raw()).div_euclid(STEP);
            low = low.min(column);
            high = high.max(column);
        }
        if high < low {
            return Ok(Self::ZERO);
        }
        // At most 68 coefficient digits, 8 shift digits and 20 count
        // digits. The span is bounded by the two Decimal34 exponent ranges.
        let mut total = Total(vec![0; (high - low) as usize + 12]);
        let radix = i128::from(BASE);
        for (x, y) in terms() {
            let exp = x.exp_raw() + y.exp_raw();
            let mut offset = (exp.div_euclid(STEP) - low) as usize;
            let scale = 10_i128.pow(exp.rem_euclid(STEP) as u32);
            let scale = if x.is_negative() == y.is_negative() {
                scale
            } else {
                -scale
            };
            let mut u = x.coeff_raw() as i128;
            while u != 0 {
                let shifted = (u % radix) * scale;
                let mut v = y.coeff_raw() as i128;
                let mut j = offset;
                while v != 0 {
                    // Split before adding. Each term contributes at most
                    // four quotients below 10^17 and four remainders below
                    // 10^9 per column, safe in i128 even for a u64 count.
                    let product = shifted * (v % radix);
                    total.0[j] += product % radix;
                    total.0[j + 1] += product / radix;
                    v /= radix;
                    j += 1;
                }
                u /= radix;
                offset += 1;
            }
        }
        let sign = total.normalize()?;
        let words: Vec<_> = total.0.into_iter().map(|x| x as u64).collect();
        rounded(&words, sign < 0, low * STEP, false).map(|(value, _)| value)
    }

    /// The sum or arithmetic mean of a bounded list and whether the exact
    /// answer fits Decimal34 without rounding.
    pub fn list_total(values: &[Self], mean: bool) -> Result<(Self, bool), NumError> {
        bounded(values)?;
        let mut total = Total::zero();
        for &x in values {
            total.add(x, 1);
        }
        let sign = total.normalize()?;
        if sign == 0 {
            return Ok((Self::ZERO, true));
        }
        let divisor = if mean { values.len() as u64 } else { 1 };
        // Even one unit in the lowest column divided by 999 now has at
        // least 42 significant digits before the final remainder.
        const EXTRA: usize = 5;
        let mut words = vec![0; EXTRA];
        words.extend(total.0.into_iter().map(|x| x as u64));
        let mut remainder = 0;
        if divisor > 1 {
            for word in words.iter_mut().rev() {
                let next = remainder * BASE + *word;
                *word = next / divisor;
                remainder = next % divisor;
            }
        }
        rounded(
            &words,
            sign < 0,
            (LOW - EXTRA as i32) * STEP,
            remainder != 0,
        )
    }

    /// Multiply at most 999 Decimal34 coefficients before rounding once.
    /// A factor has at most four limbs. Each output column accumulates
    /// less than 4 × 10^18 plus carry and fits u64.
    pub fn list_product(values: &[Self]) -> Result<(Self, bool), NumError> {
        bounded(values)?;
        if values.iter().any(|x| x.is_zero()) {
            return Ok((Self::ZERO, true));
        }
        let mut words = vec![1u64];
        let mut scratch = Vec::new();
        let mut exponent = 0;
        let mut negative = false;
        for &x in values {
            exponent += x.exp_raw();
            negative ^= x.is_negative();
            let mut factor = x.coeff_raw();
            if factor == 1 {
                continue;
            }
            scratch.clear();
            scratch.resize(words.len() + 4, 0u64);
            let mut offset = 0;
            while factor != 0 {
                let limb = (factor % u128::from(BASE)) as u64;
                factor /= u128::from(BASE);
                for (out, &word) in scratch[offset..].iter_mut().zip(&words) {
                    *out += word * limb;
                }
                offset += 1;
            }
            let mut carry = 0;
            for word in &mut scratch {
                let n = *word + carry;
                *word = n % BASE;
                carry = n / BASE;
            }
            while scratch.last() == Some(&0) {
                scratch.pop();
            }
            std::mem::swap(&mut words, &mut scratch);
        }
        rounded(&words, negative, exponent, false)
    }
}

//! Decimal sample moments for tests of means. A common offset can be much
//! larger than both the variation and the difference from a specified mean.
//! Keep weighted totals until the final contrast has been formed.
mod reduction;
use crate::work::{WorkDec, BASE};
use crate::{Dec, NumError, PRECISION, SCI_EXP_MAX, SCI_EXP_MIN};

// Base 10^9 columns, including the least digit of the smallest Dec and
// space for multiplication by two u32 counts and a final sign column.
const STEP: i32 = 9;
const LOW: i32 = (SCI_EXP_MIN - PRECISION as i32).div_euclid(STEP);
const HIGH: i32 = (SCI_EXP_MAX + 24).div_euclid(STEP) + 1;
const RADIX: i128 = BASE as i128;

#[derive(Clone)]
struct Total(Vec<i128>);

impl Total {
    fn zero() -> Self {
        Self(vec![0; (HIGH - LOW + 1) as usize])
    }

    // Each coefficient chunk is < 10^9, the remainder shift <= 10^8.
    // Even after multiplying by two u32 counts, each of three totals
    // contributes < 1.85e36 to a column. Signed i128 has room for carries.
    fn add(&mut self, x: Dec, weight: i128) {
        if x.is_zero() || weight == 0 {
            return;
        }
        let start = x.exp_raw().div_euclid(STEP) - LOW;
        let shift = 10_i128.pow(x.exp_raw().rem_euclid(STEP) as u32);
        let signed = if x.is_negative() { -weight } else { weight };
        let mut coeff = x.coeff_raw() as i128;
        for slot in self.0.iter_mut().skip(start as usize) {
            *slot += (coeff % RADIX) * shift * signed;
            coeff /= RADIX;
            if coeff == 0 {
                break;
            }
        }
    }

    // Resolve cancellation in integers across the whole exponent range
    // before retaining the leading digits for the guarded division.
    fn normalize(&mut self) -> Result<i128, NumError> {
        let mut carry = 0;
        for part in &mut self.0 {
            let v = *part + carry;
            carry = v / RADIX;
            *part = v % RADIX;
        }
        if carry != 0 {
            return Err(NumError::Overflow);
        }
        let Some(&head) = self.0.iter().rev().find(|&&x| x != 0) else {
            return Ok(0);
        };
        let sign = head.signum();
        for part in &mut self.0 {
            let v = sign * *part + carry;
            carry = v.div_euclid(RADIX);
            *part = v.rem_euclid(RADIX);
        }
        if carry != 0 {
            return Err(NumError::Overflow);
        }
        Ok(sign)
    }

    fn value(mut self) -> Result<WorkDec, NumError> {
        let sign = self.normalize()?;
        let mut sum = WorkDec::ZERO;
        for (index, &limb) in self.0.iter().enumerate().rev() {
            if limb == 0 {
                continue;
            }
            let power = (LOW + index as i32) * STEP;
            if !sum.is_zero() && power + STEP < sum.exp {
                break;
            }
            sum = sum.add(WorkDec::from_i128(limb).mul_pow10(power)?)?;
        }
        Ok(if sign < 0 { sum.neg() } else { sum })
    }
}

/// Replication counts are integral. Zero-count rows do not affect moments.
/// Sample deviation uses the n-1 divisor when n is at least two.
pub struct SampleMoments {
    total: Total,
    count: u32,
    sd: Option<Dec>,
}

impl SampleMoments {
    pub fn from_values(values: &[Dec], counts: Option<&[u32]>) -> Result<Self, NumError> {
        if counts.is_some_and(|w| w.len() != values.len()) {
            return Err(NumError::Domain("Supply one count per observation.".into()));
        }
        let rows = || {
            values
                .iter()
                .enumerate()
                .map(|(i, &x)| (x, counts.map_or(1, |w| w[i])))
                .filter(|&(_, w)| w > 0)
        };
        let mut total = Total::zero();
        let mut count = 0u32;
        for (x, w) in rows() {
            count = count.checked_add(w).ok_or(NumError::Overflow)?;
            total.add(x, i128::from(w));
        }
        if count == 0 {
            return Err(NumError::Domain(
                "At least one observed value is required.".into(),
            ));
        }
        let sd = if count == 1 {
            None
        } else {
            let mean = total.clone().value()?.div_u32(count)?;
            let mut ss = WorkDec::ZERO;
            for (x, w) in rows() {
                let residual = WorkDec::from_dec(x).sub(mean)?;
                ss = ss.add(residual.mul(residual)?.mul_u32(w)?)?;
            }
            Some(ss.div_u32(count - 1)?.sqrt()?.to_dec()?)
        };
        Ok(Self { total, count, sd })
    }

    pub fn from_summary(count: u32, mean: Dec, sd: Option<Dec>) -> Result<Self, NumError> {
        if count == 0 || sd.is_some_and(Dec::is_negative) {
            return Err(NumError::Domain(
                "A positive count and nonnegative deviation are required.".into(),
            ));
        }
        let mut total = Total::zero();
        total.add(mean, i128::from(count));
        Ok(Self { total, count, sd })
    }

    pub fn count(&self) -> u32 {
        self.count
    }
    pub fn sample_sd(&self) -> Option<Dec> {
        self.sd
    }

    /// Return mean(self) - mean(second) - reference. Omitting the second
    /// sample gives a one-sample contrast. Form a single integer-weighted
    /// numerator before division, even for non-terminating means.
    pub fn difference(&self, second: Option<&Self>, reference: Dec) -> Result<Dec, NumError> {
        let n = i128::from(self.count);
        let m = second.map_or(1, |r| i128::from(r.count));
        let mut numerator = self.total.clone();
        if let Some(other) = second {
            for (x, y) in numerator.0.iter_mut().zip(&other.total.0) {
                *x = *x * m - *y * n;
            }
        }
        numerator.add(reference, -n * m);
        let scaled = numerator.value()?.div_u32(self.count)?;
        if let Some(other) = second {
            scaled.div_u32(other.count)?.to_dec()
        } else {
            scaled.to_dec()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }

    #[test]
    fn weighted_contrasts_retain_low_digits_over_the_decimal_exponent_range() {
        for sign in [Dec::ONE, Dec::ONE.neg()] {
            let hi = d("1e9999");
            let lo = sign.mul(d("3e-9999")).unwrap();
            let mut rows = [hi, lo, hi.neg()];
            for _ in 0..3 {
                let sample = SampleMoments::from_values(&rows, None).unwrap();
                assert_eq!(
                    sample.difference(None, Dec::ZERO),
                    Ok(sign.mul(d("1e-9999")).unwrap())
                );
                assert_eq!(sample.sample_sd(), Some(hi));
                rows.rotate_left(1);
            }
        }
    }
    #[test]
    fn both_means_may_round_to_the_same_value_while_the_difference_is_nonzero() {
        let a = d("9999999999999999999999999999999998");
        let b = d("9999999999999999999999999999999999");
        let x = SampleMoments::from_values(&[a, b], Some(&[2, 1])).unwrap();
        let y = SampleMoments::from_values(&[a, b], Some(&[4, 1])).unwrap();
        assert_eq!(
            x.difference(None, a).unwrap(),
            Dec::ONE.div(d("3")).unwrap()
        );
        assert_eq!(x.difference(Some(&y), Dec::ZERO), d("2").div(d("15")));
        assert_eq!(y.difference(Some(&x), Dec::ZERO), d("-2").div(d("15")));
    }
    #[test]
    fn counts_and_decimal_carries_are_checked() {
        let huge = d("9.999999999999999999999999999999999e9999");
        let x = SampleMoments::from_values(&[huge], Some(&[u32::MAX])).unwrap();
        assert_eq!(x.sample_sd(), Some(Dec::ZERO));
        assert_eq!(x.difference(Some(&x), huge), Ok(huge.neg()));
        assert_eq!(x.difference(None, Dec::ZERO), Ok(huge));
        assert!(SampleMoments::from_values(&[], None).is_err());
        assert!(SampleMoments::from_values(&[huge], Some(&[0])).is_err());
        assert!(SampleMoments::from_values(&[huge], Some(&[])).is_err());
        assert!(SampleMoments::from_values(&[huge, huge], Some(&[u32::MAX, 1])).is_err());
    }
}

//! Self-contained 34-digit decimal arithmetic for `percent-core` (`ROOT-04`).
//!
//! Zero external dependencies, `#![forbid(unsafe_code)]`, zero panics, zero floating-point
//! instructions during computation — preserves large-integer differences beyond `2^53`
//! (e.g. `9007199254740992` -> `9007199254740993`).
#![forbid(unsafe_code)]

use core::cmp::Ordering;

const PRECISION: u32 = 34;
const TEN_POW_34: u128 = 10_000_000_000_000_000_000_000_000_000_000_000;
const SCI_EXP_MIN: i32 = -9999;
const SCI_EXP_MAX: i32 = 9999;

const POW10_U128: [u128; 39] = [
    1,
    10,
    100,
    1_000,
    10_000,
    100_000,
    1_000_000,
    10_000_000,
    100_000_000,
    1_000_000_000,
    10_000_000_000,
    100_000_000_000,
    1_000_000_000_000,
    10_000_000_000_000,
    100_000_000_000_000,
    1_000_000_000_000_000,
    10_000_000_000_000_000,
    100_000_000_000_000_000,
    1_000_000_000_000_000_000,
    10_000_000_000_000_000_000,
    100_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000_000_000,
    1_000_000_000_000_000_000_000_000_000_000_000_000,
    10_000_000_000_000_000_000_000_000_000_000_000_000,
    100_000_000_000_000_000_000_000_000_000_000_000_000,
];

const POW10_U64: [u64; 20] = [
    1,
    10,
    100,
    1_000,
    10_000,
    100_000,
    1_000_000,
    10_000_000,
    100_000_000,
    1_000_000_000,
    10_000_000_000,
    100_000_000_000,
    1_000_000_000_000,
    10_000_000_000_000,
    100_000_000_000_000,
    1_000_000_000_000_000,
    10_000_000_000_000_000,
    100_000_000_000_000_000,
    1_000_000_000_000_000_000,
    10_000_000_000_000_000_000,
];

#[derive(Clone, Copy, PartialEq, Eq)]
struct U256([u64; 4]);

impl U256 {
    const ZERO: Self = Self([0, 0, 0, 0]);
    const ONE: Self = Self([1, 0, 0, 0]);

    const fn from_u128(v: u128) -> Self {
        Self([v as u64, (v >> 64) as u64, 0, 0])
    }

    const fn is_zero(self) -> bool {
        (self.0[0] | self.0[1] | self.0[2] | self.0[3]) == 0
    }

    const fn to_u128(self) -> Option<u128> {
        if self.0[2] == 0 && self.0[3] == 0 {
            Some((self.0[0] as u128) | ((self.0[1] as u128) << 64))
        } else {
            None
        }
    }

    fn cmp_val(self, other: Self) -> Ordering {
        let mut i = 4;
        while i > 0 {
            i -= 1;
            if self.0[i] != other.0[i] {
                return self.0[i].cmp(&other.0[i]);
            }
        }
        Ordering::Equal
    }

    fn add(self, other: Self) -> (Self, bool) {
        let mut out = [0u64; 4];
        let mut carry = 0u128;
        for (i, slot) in out.iter_mut().enumerate() {
            let s = (self.0[i] as u128) + (other.0[i] as u128) + carry;
            *slot = s as u64;
            carry = s >> 64;
        }
        (Self(out), carry != 0)
    }

    fn sub(self, other: Self) -> (Self, bool) {
        let mut out = [0u64; 4];
        let mut borrow = 0u128;
        for (i, slot) in out.iter_mut().enumerate() {
            let a = self.0[i] as u128;
            let b = (other.0[i] as u128) + borrow;
            if a >= b {
                *slot = (a - b) as u64;
                borrow = 0;
            } else {
                *slot = ((1u128 << 64) + a - b) as u64;
                borrow = 1;
            }
        }
        (Self(out), borrow != 0)
    }

    fn mul_u64(self, rhs: u64) -> Option<Self> {
        let mut out = [0u64; 4];
        let mut carry = 0u128;
        let r = rhs as u128;
        for (i, slot) in out.iter_mut().enumerate() {
            let p = (self.0[i] as u128) * r + carry;
            *slot = p as u64;
            carry = p >> 64;
        }
        if carry != 0 {
            None
        } else {
            Some(Self(out))
        }
    }

    fn mul_pow10(mut self, mut n: u32) -> Option<Self> {
        while n >= 19 {
            self = self.mul_u64(POW10_U64[19])?;
            n -= 19;
        }
        if n > 0 {
            self = self.mul_u64(POW10_U64[n as usize])?;
        }
        Some(self)
    }

    fn mul_u128(a: u128, b: u128) -> Self {
        let a0 = a as u64 as u128;
        let a1 = (a >> 64) as u64 as u128;
        let b0 = b as u64 as u128;
        let b1 = (b >> 64) as u64 as u128;

        let p00 = a0 * b0;
        let p01 = a0 * b1;
        let p10 = a1 * b0;
        let p11 = a1 * b1;

        let l0 = p00 as u64;
        let mid1 = (p00 >> 64) + (p01 as u64 as u128) + (p10 as u64 as u128);
        let l1 = mid1 as u64;
        let mid2 = (mid1 >> 64) + (p01 >> 64) + (p10 >> 64) + (p11 as u64 as u128);
        let l2 = mid2 as u64;
        let l3 = ((mid2 >> 64) + (p11 >> 64)) as u64;
        Self([l0, l1, l2, l3])
    }

    fn div_rem_u64(self, rhs: u64) -> (Self, u64) {
        if rhs == 0 {
            return (Self::ZERO, 0);
        }
        let mut q = [0u64; 4];
        let mut rem = 0u128;
        let d = rhs as u128;
        let mut i = 4;
        while i > 0 {
            i -= 1;
            let cur = (rem << 64) | (self.0[i] as u128);
            q[i] = (cur / d) as u64;
            rem = cur % d;
        }
        (Self(q), rem as u64)
    }

    fn bit_len(self) -> u32 {
        let mut i = 4;
        while i > 0 {
            i -= 1;
            if self.0[i] != 0 {
                return (i as u32) * 64 + (64 - self.0[i].leading_zeros());
            }
        }
        0
    }

    fn bit(self, idx: u32) -> bool {
        let limb = (idx / 64) as usize;
        if limb >= 4 {
            return false;
        }
        ((self.0[limb] >> (idx % 64)) & 1) != 0
    }

    fn set_bit(&mut self, idx: u32) {
        let limb = (idx / 64) as usize;
        if limb < 4 {
            self.0[limb] |= 1u64 << (idx % 64);
        }
    }

    fn shl1(self) -> Self {
        let mut out = [0u64; 4];
        let mut carry = 0u64;
        for (i, slot) in out.iter_mut().enumerate() {
            *slot = (self.0[i] << 1) | carry;
            carry = self.0[i] >> 63;
        }
        Self(out)
    }

    fn div_rem(self, divisor: Self) -> (Self, Self) {
        if divisor.is_zero() || self.cmp_val(divisor) == Ordering::Less {
            return (Self::ZERO, self);
        }
        if let Some(d64) = divisor.to_u128().and_then(|v| u64::try_from(v).ok()) {
            let (q, r) = self.div_rem_u64(d64);
            return (q, Self::from_u128(r as u128));
        }
        let mut q = Self::ZERO;
        let mut r = Self::ZERO;
        let mut bit = self.bit_len();
        while bit > 0 {
            bit -= 1;
            r = r.shl1();
            if self.bit(bit) {
                r.0[0] |= 1;
            }
            if r.cmp_val(divisor) != Ordering::Less {
                let (nr, _) = r.sub(divisor);
                r = nr;
                q.set_bit(bit);
            }
        }
        (q, r)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DecErr {
    Parse,
    DivideByZero,
    OutOfRange,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct PctDec {
    neg: bool,
    coeff: u128,
    exp: i32,
}

fn digits_u128(v: u128) -> u32 {
    if v == 0 {
        return 1;
    }
    let mut lo = 1usize;
    let mut hi = POW10_U128.len();
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if v >= POW10_U128[mid] {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    lo as u32
}

fn digits_u256(mut v: U256) -> u32 {
    if v.is_zero() {
        return 1;
    }
    let mut d = 0u32;
    while v.to_u128().is_none() {
        let (q, _) = v.div_rem_u64(1_000_000_000_000_000_000);
        v = q;
        d += 18;
    }
    if let Some(rem128) = v.to_u128() {
        d += digits_u128(rem128);
    }
    d
}

fn canonicalize_u128(neg: bool, mut coeff: u128, mut exp: i32) -> Result<PctDec, DecErr> {
    if coeff == 0 {
        return Ok(PctDec::ZERO);
    }
    while coeff.is_multiple_of(1_000_000_000) {
        coeff /= 1_000_000_000;
        exp = exp.checked_add(9).ok_or(DecErr::OutOfRange)?;
    }
    while coeff.is_multiple_of(10) {
        coeff /= 10;
        exp = exp.checked_add(1).ok_or(DecErr::OutOfRange)?;
    }
    let d = digits_u128(coeff) as i32;
    let sci = exp.checked_add(d - 1).ok_or(DecErr::OutOfRange)?;
    if !(SCI_EXP_MIN..=SCI_EXP_MAX).contains(&sci) {
        return Err(DecErr::OutOfRange);
    }
    Ok(PctDec { neg, coeff, exp })
}

fn from_u256_round(neg: bool, val: U256, exp: i32) -> Result<PctDec, DecErr> {
    if val.is_zero() {
        return Ok(PctDec::ZERO);
    }
    if let Some(v128) = val.to_u128() {
        if v128 < TEN_POW_34 {
            return canonicalize_u128(neg, v128, exp);
        }
    }
    let d = digits_u256(val);
    let drop = d.saturating_sub(PRECISION);
    let divisor = U256::ONE.mul_pow10(drop).ok_or(DecErr::OutOfRange)?;
    let (q256, rem) = val.div_rem(divisor);
    let mut q = q256.to_u128().ok_or(DecErr::OutOfRange)?;
    let half = U256::from_u128(5)
        .mul_pow10(drop.saturating_sub(1))
        .ok_or(DecErr::OutOfRange)?;
    let round_up = match rem.cmp_val(half) {
        Ordering::Greater => true,
        Ordering::Equal => (q & 1) == 1,
        Ordering::Less => false,
    };
    let mut out_exp = exp.checked_add(drop as i32).ok_or(DecErr::OutOfRange)?;
    if round_up {
        q += 1;
        if q == TEN_POW_34 {
            q /= 10;
            out_exp = out_exp.checked_add(1).ok_or(DecErr::OutOfRange)?;
        }
    }
    canonicalize_u128(neg, q, out_exp)
}

impl PctDec {
    pub(crate) const ZERO: Self = Self {
        neg: false,
        coeff: 0,
        exp: 0,
    };
    pub(crate) const ONE: Self = Self {
        neg: false,
        coeff: 1,
        exp: 0,
    };
    pub(crate) const HUNDRED: Self = Self {
        neg: false,
        coeff: 1,
        exp: 2,
    };

    #[inline]
    pub(crate) const fn is_zero(self) -> bool {
        self.coeff == 0
    }

    #[inline]
    pub(crate) const fn is_negative(self) -> bool {
        self.neg && self.coeff != 0
    }

    #[inline]
    pub(crate) const fn is_positive(self) -> bool {
        !self.neg && self.coeff != 0
    }

    #[inline]
    pub(crate) const fn is_integer(self) -> bool {
        self.coeff == 0 || self.exp >= 0
    }

    #[inline]
    pub(crate) fn as_count(self) -> Option<u128> {
        if !self.is_positive() || !self.is_integer() {
            return None;
        }
        let scale = 10u128.checked_pow(u32::try_from(self.exp).ok()?)?;
        self.coeff.checked_mul(scale)
    }

    #[inline]
    pub(crate) const fn neg(self) -> Self {
        if self.coeff == 0 {
            Self::ZERO
        } else {
            Self {
                neg: !self.neg,
                coeff: self.coeff,
                exp: self.exp,
            }
        }
    }

    #[inline]
    pub(crate) const fn abs(self) -> Self {
        Self {
            neg: false,
            coeff: self.coeff,
            exp: self.exp,
        }
    }

    pub(crate) fn sci_exp(self) -> i32 {
        if self.coeff == 0 {
            0
        } else {
            self.exp.saturating_add(digits_u128(self.coeff) as i32 - 1)
        }
    }

    pub(crate) fn cmp_abs(self, other: Self) -> Ordering {
        if self.coeff == 0 && other.coeff == 0 {
            return Ordering::Equal;
        }
        if self.coeff == 0 {
            return Ordering::Less;
        }
        if other.coeff == 0 {
            return Ordering::Greater;
        }
        let sa = self.sci_exp();
        let sb = other.sci_exp();
        if sa != sb {
            return sa.cmp(&sb);
        }
        let da = digits_u128(self.coeff);
        let db = digits_u128(other.coeff);
        let a_norm = self.coeff * POW10_U128[(PRECISION - da) as usize];
        let b_norm = other.coeff * POW10_U128[(PRECISION - db) as usize];
        a_norm.cmp(&b_norm)
    }

    pub(crate) fn parse(input: &str) -> Result<Self, DecErr> {
        let s = input.trim();
        if s.is_empty() {
            return Err(DecErr::Parse);
        }
        let bytes = s.as_bytes();
        let mut idx = 0usize;
        let mut neg = false;
        if let Some(&b) = bytes.get(idx) {
            if b == b'-' {
                neg = true;
                idx += 1;
            } else if b == b'+' {
                idx += 1;
            }
        }
        let mut exp_pos = None;
        for (i, &b) in bytes.iter().enumerate().skip(idx) {
            if b == b'e' || b == b'E' {
                exp_pos = Some(i);
                break;
            }
        }
        let mant_end = exp_pos.unwrap_or(bytes.len());
        let mut exp_from_str = 0i64;
        if let Some(ep) = exp_pos {
            let mut ei = ep + 1;
            if ei >= bytes.len() {
                return Err(DecErr::Parse);
            }
            let mut exp_neg = false;
            if bytes[ei] == b'-' {
                exp_neg = true;
                ei += 1;
            } else if bytes[ei] == b'+' {
                ei += 1;
            }
            if ei >= bytes.len() {
                return Err(DecErr::Parse);
            }
            let mut mag = 0i64;
            while ei < bytes.len() {
                let b = bytes[ei];
                if !b.is_ascii_digit() {
                    return Err(DecErr::Parse);
                }
                if mag < 1_000_000 {
                    mag = mag * 10 + i64::from(b - b'0');
                }
                ei += 1;
            }
            exp_from_str = if exp_neg { -mag } else { mag };
        }

        let mut seen_dot = false;
        let mut seen_digit = false;
        let mut frac_digits = 0i64;
        let mut coeff = 0u128;
        let mut sig_count = 0u32;
        let mut guard = 0u8;
        let mut sticky = false;
        let mut extra_digits = 0i64;

        for &b in &bytes[idx..mant_end] {
            if b == b'.' {
                if seen_dot {
                    return Err(DecErr::Parse);
                }
                seen_dot = true;
                continue;
            }
            if !b.is_ascii_digit() {
                return Err(DecErr::Parse);
            }
            seen_digit = true;
            if seen_dot {
                frac_digits += 1;
            }
            let d = b - b'0';
            if sig_count == 0 && d == 0 {
                continue;
            }
            if sig_count < PRECISION {
                coeff = coeff * 10 + u128::from(d);
                sig_count += 1;
            } else if extra_digits == 0 {
                guard = d;
                extra_digits = 1;
            } else {
                if d != 0 {
                    sticky = true;
                }
                extra_digits += 1;
            }
        }
        if !seen_digit {
            return Err(DecErr::Parse);
        }
        if coeff == 0 {
            return Ok(Self::ZERO);
        }
        let mut total_exp = exp_from_str - frac_digits + extra_digits;
        if extra_digits > 0 {
            let round_up = guard > 5 || (guard == 5 && (sticky || (coeff & 1) == 1));
            if round_up {
                coeff += 1;
                if coeff == TEN_POW_34 {
                    coeff /= 10;
                    total_exp += 1;
                }
            }
        }
        let sci = total_exp + i64::from(digits_u128(coeff)) - 1;
        if !(i64::from(SCI_EXP_MIN)..=i64::from(SCI_EXP_MAX)).contains(&sci) {
            return Err(DecErr::OutOfRange);
        }
        canonicalize_u128(neg, coeff, total_exp as i32)
    }

    pub(crate) fn add(self, other: Self) -> Result<Self, DecErr> {
        if self.is_zero() {
            return Ok(other);
        }
        if other.is_zero() {
            return Ok(self);
        }
        let (hi, lo) = match self.cmp_abs(other) {
            Ordering::Less => (other, self),
            _ => (self, other),
        };
        let same_sign = hi.neg == lo.neg;
        if !same_sign && hi.cmp_abs(lo) == Ordering::Equal {
            return Ok(Self::ZERO);
        }
        let sci_diff = hi.sci_exp().saturating_sub(lo.sci_exp());
        if sci_diff >= 37 {
            return Ok(hi);
        }
        let min_exp = hi.exp.min(lo.exp);
        let hi_scaled = U256::from_u128(hi.coeff)
            .mul_pow10((hi.exp - min_exp) as u32)
            .ok_or(DecErr::OutOfRange)?;
        let lo_scaled = U256::from_u128(lo.coeff)
            .mul_pow10((lo.exp - min_exp) as u32)
            .ok_or(DecErr::OutOfRange)?;
        let mag = if same_sign {
            let (sum, ovf) = hi_scaled.add(lo_scaled);
            if ovf {
                return Err(DecErr::OutOfRange);
            }
            sum
        } else {
            let (diff, _) = hi_scaled.sub(lo_scaled);
            diff
        };
        from_u256_round(hi.neg, mag, min_exp)
    }

    pub(crate) fn sub(self, other: Self) -> Result<Self, DecErr> {
        self.add(other.neg())
    }

    pub(crate) fn mul(self, other: Self) -> Result<Self, DecErr> {
        if self.is_zero() || other.is_zero() {
            return Ok(Self::ZERO);
        }
        let neg = self.neg ^ other.neg;
        let prod = U256::mul_u128(self.coeff, other.coeff);
        let exp = self.exp.checked_add(other.exp).ok_or(DecErr::OutOfRange)?;
        from_u256_round(neg, prod, exp)
    }

    pub(crate) fn div(self, other: Self) -> Result<Self, DecErr> {
        if other.is_zero() {
            return Err(DecErr::DivideByZero);
        }
        if self.is_zero() {
            return Ok(Self::ZERO);
        }
        let neg = self.neg ^ other.neg;
        let da = digits_u128(self.coeff);
        let db = digits_u128(other.coeff);
        let a_norm = self.coeff * POW10_U128[(PRECISION - da) as usize];
        let b_norm = other.coeff * POW10_U128[(PRECISION - db) as usize];
        let shift = if a_norm >= b_norm {
            (PRECISION - 1) + db - da
        } else {
            PRECISION + db - da
        };
        let a_scaled = U256::from_u128(self.coeff)
            .mul_pow10(shift)
            .ok_or(DecErr::OutOfRange)?;
        let (q256, r256) = a_scaled.div_rem(U256::from_u128(other.coeff));
        let mut q = q256.to_u128().ok_or(DecErr::OutOfRange)?;
        let rem = r256.to_u128().ok_or(DecErr::OutOfRange)?;
        let twice_rem = rem.saturating_mul(2);
        let round_up = match twice_rem.cmp(&other.coeff) {
            Ordering::Greater => true,
            Ordering::Equal => (q & 1) == 1,
            Ordering::Less => false,
        };
        let mut exp = self
            .exp
            .checked_sub(other.exp)
            .and_then(|e| e.checked_sub(shift as i32))
            .ok_or(DecErr::OutOfRange)?;
        if round_up {
            q += 1;
            if q == TEN_POW_34 {
                q /= 10;
                exp = exp.checked_add(1).ok_or(DecErr::OutOfRange)?;
            }
        }
        canonicalize_u128(neg, q, exp)
    }

    pub(crate) fn to_canonical_string(self) -> String {
        if self.is_zero() {
            return "0".to_string();
        }
        let raw_digits = self.coeff.to_string();
        let num_digits = raw_digits.len() as i32;
        let sci = self.exp + num_digits - 1;
        if !(-6..34).contains(&sci) {
            let mut out = String::with_capacity(raw_digits.len() + 10);
            if self.neg {
                out.push('-');
            }
            if let Some(first) = raw_digits.chars().next() {
                out.push(first);
            }
            let rest = raw_digits.get(1..).unwrap_or("");
            if !rest.is_empty() {
                out.push('.');
                out.push_str(rest);
            }
            out.push('e');
            if sci >= 0 {
                out.push('+');
            }
            out.push_str(&sci.to_string());
            out
        } else if self.exp >= 0 {
            let mut out = String::with_capacity(raw_digits.len() + self.exp as usize + 1);
            if self.neg {
                out.push('-');
            }
            out.push_str(&raw_digits);
            for _ in 0..self.exp {
                out.push('0');
            }
            out
        } else {
            let frac_len = (-self.exp) as usize;
            let mut out = String::with_capacity(raw_digits.len() + frac_len + 4);
            if self.neg {
                out.push('-');
            }
            if raw_digits.len() > frac_len {
                let split = raw_digits.len() - frac_len;
                out.push_str(raw_digits.get(..split).unwrap_or(""));
                out.push('.');
                out.push_str(raw_digits.get(split..).unwrap_or(""));
            } else {
                out.push_str("0.");
                for _ in 0..(frac_len - raw_digits.len()) {
                    out.push('0');
                }
                out.push_str(&raw_digits);
            }
            out
        }
    }

    /// Convert to finite `f64` for backward-compatible numeric API fields.
    pub(crate) fn to_f64_checked(self) -> Result<f64, DecErr> {
        let v = self
            .to_canonical_string()
            .parse::<f64>()
            .map_err(|_| DecErr::OutOfRange)?;
        if v.is_finite() {
            Ok(v)
        } else {
            Err(DecErr::OutOfRange)
        }
    }

    /// Format to 2 fractional digits using JS-compatible tie-toward-`+∞` rounding,
    /// without passing through `f64` (switching to scientific notation at `|x| >= 1e21`).
    pub(crate) fn format_two_places(self) -> String {
        if self.is_zero() {
            return "0.00".to_string();
        }
        if self.sci_exp() >= 21 {
            let s = self.to_canonical_string();
            if s.contains('e') {
                return s;
            }
            // Emit normalized scientific notation for 1e21 <= |x| < 1e34
            let raw_digits = self.coeff.to_string();
            let sci = self.sci_exp();
            let mut out = String::new();
            if self.neg {
                out.push('-');
            }
            if let Some(first) = raw_digits.chars().next() {
                out.push(first);
            }
            let rest = raw_digits.get(1..).unwrap_or("");
            if !rest.is_empty() {
                out.push('.');
                out.push_str(rest);
            }
            out.push_str(&format!("e+{sci}"));
            return out;
        }
        // Compute cents = js_round(self * 100) exactly in u128.
        let shifted_exp = self.exp + 2;
        let (cents_neg, cents_mag) = if shifted_exp >= 0 {
            let Some(scale) = POW10_U128.get(shifted_exp as usize).copied() else {
                return self.to_canonical_string();
            };
            match self.coeff.checked_mul(scale) {
                Some(v) => (self.neg, v),
                None => return self.to_canonical_string(),
            }
        } else {
            let drop = (-shifted_exp) as u32;
            let d = digits_u128(self.coeff);
            if drop > d {
                // |self * 100| < 0.1 -> rounds to 0
                (false, 0)
            } else {
                let scale = POW10_U128[drop as usize];
                let q = self.coeff / scale;
                let rem = self.coeff % scale;
                let half = scale / 2;
                let inc = if self.neg {
                    // For negative numbers, ties (.5) round toward +∞ (i.e. toward zero),
                    // so increment magnitude ONLY when rem > half!
                    rem > half
                } else {
                    // For positive numbers, ties (.5) round toward +∞ (away from zero).
                    rem >= half
                };
                let mag = if inc { q + 1 } else { q };
                (self.neg && mag != 0, mag)
            }
        };
        if cents_mag == 0 {
            return "0.00".to_string();
        }
        let sign = if cents_neg { "-" } else { "" };
        format!("{sign}{}.{:02}", cents_mag / 100, cents_mag % 100)
    }
}

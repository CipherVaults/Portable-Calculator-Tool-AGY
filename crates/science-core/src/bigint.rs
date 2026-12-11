// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Minimal arbitrary-precision unsigned integer used by the exact rational layer.
//!
//! Little-endian base-2^32 limbs, no trailing zero limbs (zero is the empty vector).
//! Only the operations the rational layer needs are implemented. Division is
//! Knuth's Algorithm D (TAOCP vol. 2, 4.3.1). No `unsafe`, no floating point,
//! no panicking calls.

use core::cmp::Ordering;

const BASE: u64 = 1 << 32;

#[derive(Clone, Debug, PartialEq, Eq, Hash, Default)]
pub struct BigUint {
    limbs: Vec<u32>,
}

impl BigUint {
    pub fn zero() -> Self {
        Self { limbs: Vec::new() }
    }

    pub fn one() -> Self {
        Self { limbs: vec![1] }
    }

    pub fn from_u64(v: u64) -> Self {
        let mut out = Self {
            limbs: vec![v as u32, (v >> 32) as u32],
        };
        out.trim();
        out
    }

    pub fn from_u128(v: u128) -> Self {
        let mut out = Self {
            limbs: vec![
                v as u32,
                (v >> 32) as u32,
                (v >> 64) as u32,
                (v >> 96) as u32,
            ],
        };
        out.trim();
        out
    }

    fn from_limbs(limbs: Vec<u32>) -> Self {
        let mut out = Self { limbs };
        out.trim();
        out
    }

    fn trim(&mut self) {
        while self.limbs.last() == Some(&0) {
            self.limbs.pop();
        }
    }

    pub fn is_zero(&self) -> bool {
        self.limbs.is_empty()
    }

    pub fn is_one(&self) -> bool {
        self.limbs.len() == 1 && self.limbs.first() == Some(&1)
    }

    pub fn is_even(&self) -> bool {
        self.limbs.first().is_none_or(|l| l & 1 == 0)
    }

    /// Number of significant bits (0 for zero).
    pub fn bits(&self) -> u64 {
        match self.limbs.last() {
            None => 0,
            Some(top) => (self.limbs.len() as u64 - 1) * 32 + (32 - u64::from(top.leading_zeros())),
        }
    }

    pub fn to_u128(&self) -> Option<u128> {
        if self.limbs.len() > 4 {
            return None;
        }
        let mut v: u128 = 0;
        for (i, l) in self.limbs.iter().enumerate() {
            v |= u128::from(*l) << (32 * i);
        }
        Some(v)
    }

    pub fn add(&self, other: &Self) -> Self {
        let (a, b) = if self.limbs.len() >= other.limbs.len() {
            (self, other)
        } else {
            (other, self)
        };
        let mut out = Vec::with_capacity(a.limbs.len() + 1);
        let mut carry = 0u64;
        for (i, x) in a.limbs.iter().enumerate() {
            let y = b.limbs.get(i).copied().unwrap_or(0);
            let s = u64::from(*x) + u64::from(y) + carry;
            out.push(s as u32);
            carry = s >> 32;
        }
        if carry > 0 {
            out.push(carry as u32);
        }
        Self::from_limbs(out)
    }

    /// `self - other`, or `None` when `other > self`.
    pub fn checked_sub(&self, other: &Self) -> Option<Self> {
        if self.cmp(other) == Ordering::Less {
            return None;
        }
        let mut out = Vec::with_capacity(self.limbs.len());
        let mut borrow = 0i64;
        for (i, x) in self.limbs.iter().enumerate() {
            let y = other.limbs.get(i).copied().unwrap_or(0);
            let mut d = i64::from(*x) - i64::from(y) - borrow;
            if d < 0 {
                d += BASE as i64;
                borrow = 1;
            } else {
                borrow = 0;
            }
            out.push(d as u32);
        }
        Some(Self::from_limbs(out))
    }

    pub fn mul(&self, other: &Self) -> Self {
        if self.is_zero() || other.is_zero() {
            return Self::zero();
        }
        let mut out = vec![0u32; self.limbs.len() + other.limbs.len()];
        for (i, x) in self.limbs.iter().enumerate() {
            let mut carry = 0u64;
            let x = u64::from(*x);
            for (j, y) in other.limbs.iter().enumerate() {
                let k = i + j;
                let cur = out.get(k).copied().unwrap_or(0);
                let t = x * u64::from(*y) + u64::from(cur) + carry;
                if let Some(slot) = out.get_mut(k) {
                    *slot = t as u32;
                }
                carry = t >> 32;
            }
            let mut k = i + other.limbs.len();
            while carry > 0 {
                let cur = out.get(k).copied().unwrap_or(0);
                let t = u64::from(cur) + carry;
                if let Some(slot) = out.get_mut(k) {
                    *slot = t as u32;
                } else {
                    out.push(t as u32);
                }
                carry = t >> 32;
                k += 1;
            }
        }
        Self::from_limbs(out)
    }

    pub fn mul_small(&self, m: u32) -> Self {
        let mut out = Vec::with_capacity(self.limbs.len() + 1);
        let mut carry = 0u64;
        for x in &self.limbs {
            let t = u64::from(*x) * u64::from(m) + carry;
            out.push(t as u32);
            carry = t >> 32;
        }
        if carry > 0 {
            out.push(carry as u32);
        }
        Self::from_limbs(out)
    }

    pub fn add_small(&self, a: u32) -> Self {
        self.add(&Self::from_u64(u64::from(a)))
    }

    /// Division by a single non-zero limb. Returns `None` for division by zero.
    pub fn divrem_small(&self, d: u32) -> Option<(Self, u32)> {
        if d == 0 {
            return None;
        }
        let mut q = vec![0u32; self.limbs.len()];
        let mut rem = 0u64;
        for i in (0..self.limbs.len()).rev() {
            let cur = (rem << 32) | u64::from(self.limbs.get(i).copied().unwrap_or(0));
            if let Some(slot) = q.get_mut(i) {
                *slot = (cur / u64::from(d)) as u32;
            }
            rem = cur % u64::from(d);
        }
        Some((Self::from_limbs(q), rem as u32))
    }

    pub fn shl(&self, bits: u64) -> Self {
        if self.is_zero() {
            return Self::zero();
        }
        let limb_shift = (bits / 32) as usize;
        let bit_shift = (bits % 32) as u32;
        let mut out = vec![0u32; limb_shift];
        if bit_shift == 0 {
            out.extend_from_slice(&self.limbs);
        } else {
            let mut carry = 0u32;
            for x in &self.limbs {
                out.push((x << bit_shift) | carry);
                carry = x >> (32 - bit_shift);
            }
            if carry > 0 {
                out.push(carry);
            }
        }
        Self::from_limbs(out)
    }

    pub fn shr(&self, bits: u64) -> Self {
        let limb_shift = (bits / 32) as usize;
        if limb_shift >= self.limbs.len() {
            return Self::zero();
        }
        let bit_shift = (bits % 32) as u32;
        let src = self.limbs.get(limb_shift..).unwrap_or(&[]);
        if bit_shift == 0 {
            return Self::from_limbs(src.to_vec());
        }
        let mut out = Vec::with_capacity(src.len());
        for i in 0..src.len() {
            let lo = src.get(i).copied().unwrap_or(0) >> bit_shift;
            let hi = src.get(i + 1).copied().unwrap_or(0) << (32 - bit_shift);
            out.push(lo | hi);
        }
        Self::from_limbs(out)
    }

    /// Quotient and remainder. Returns `None` for division by zero.
    pub fn divrem(&self, v: &Self) -> Option<(Self, Self)> {
        if v.is_zero() {
            return None;
        }
        if self.cmp(v) == Ordering::Less {
            return Some((Self::zero(), self.clone()));
        }
        if v.limbs.len() == 1 {
            let d = v.limbs.first().copied().unwrap_or(1);
            let (q, r) = self.divrem_small(d)?;
            return Some((q, Self::from_u64(u64::from(r))));
        }
        // Knuth Algorithm D. Normalise so the top limb of the divisor has its high bit set.
        let n = v.limbs.len();
        let m = self.limbs.len() - n;
        let s = u64::from(v.limbs.last().copied().unwrap_or(1).leading_zeros());
        let vn = v.shl(s).limbs;
        let mut un = self.shl(s).limbs;
        un.resize(self.limbs.len() + 1, 0);
        let mut q = vec![0u32; m + 1];
        let v_top = u64::from(vn.get(n - 1).copied().unwrap_or(1));
        let v_next = u64::from(vn.get(n - 2).copied().unwrap_or(0));
        for j in (0..=m).rev() {
            let u_top = u64::from(un.get(j + n).copied().unwrap_or(0));
            let u_mid = u64::from(un.get(j + n - 1).copied().unwrap_or(0));
            let u_low = u64::from(un.get(j + n - 2).copied().unwrap_or(0));
            let num = (u_top << 32) | u_mid;
            let mut qhat = num / v_top;
            let mut rhat = num % v_top;
            while qhat >= BASE
                || u128::from(qhat) * u128::from(v_next)
                    > ((u128::from(rhat) << 32) | u128::from(u_low))
            {
                qhat -= 1;
                rhat += v_top;
                if rhat >= BASE {
                    break;
                }
            }
            // Multiply and subtract.
            let mut k: i64 = 0;
            for i in 0..n {
                let p = qhat * u64::from(vn.get(i).copied().unwrap_or(0));
                let cur = i64::from(un.get(i + j).copied().unwrap_or(0));
                let t = cur - k - (p & 0xffff_ffff) as i64;
                if let Some(slot) = un.get_mut(i + j) {
                    *slot = t as u32;
                }
                k = (p >> 32) as i64 - (t >> 32);
            }
            let cur = i64::from(un.get(j + n).copied().unwrap_or(0));
            let t = cur - k;
            if let Some(slot) = un.get_mut(j + n) {
                *slot = t as u32;
            }
            if t < 0 {
                // qhat was one too large: add the divisor back.
                qhat -= 1;
                let mut carry = 0u64;
                for i in 0..n {
                    let s2 = u64::from(un.get(i + j).copied().unwrap_or(0))
                        + u64::from(vn.get(i).copied().unwrap_or(0))
                        + carry;
                    if let Some(slot) = un.get_mut(i + j) {
                        *slot = s2 as u32;
                    }
                    carry = s2 >> 32;
                }
                if let Some(slot) = un.get_mut(j + n) {
                    *slot = slot.wrapping_add(carry as u32);
                }
            }
            if let Some(slot) = q.get_mut(j) {
                *slot = qhat as u32;
            }
        }
        un.truncate(n);
        let r = Self::from_limbs(un).shr(s);
        Some((Self::from_limbs(q), r))
    }

    pub fn trailing_zeros(&self) -> u64 {
        let mut count = 0u64;
        for l in &self.limbs {
            if *l == 0 {
                count += 32;
            } else {
                return count + u64::from(l.trailing_zeros());
            }
        }
        count
    }

    /// Greatest common divisor (binary GCD).
    pub fn gcd(a: &Self, b: &Self) -> Self {
        if a.is_zero() {
            return b.clone();
        }
        if b.is_zero() {
            return a.clone();
        }
        let za = a.trailing_zeros();
        let zb = b.trailing_zeros();
        let shift = za.min(zb);
        let mut x = a.shr(za);
        let mut y = b.shr(zb);
        loop {
            // x and y are odd here.
            match x.cmp(&y) {
                Ordering::Equal => return x.shl(shift),
                Ordering::Greater => core::mem::swap(&mut x, &mut y),
                Ordering::Less => {}
            }
            // y > x: y - x is even and non-zero.
            let d = match y.checked_sub(&x) {
                Some(d) => d,
                None => return x.shl(shift),
            };
            let tz = d.trailing_zeros();
            y = d.shr(tz);
        }
    }

    pub fn pow10(n: u32) -> Self {
        let mut out = Self::one();
        let mut left = n;
        while left >= 9 {
            out = out.mul_small(1_000_000_000);
            left -= 9;
        }
        let mut small = 1u32;
        for _ in 0..left {
            small *= 10;
        }
        out.mul_small(small)
    }

    pub fn pow(&self, mut e: u64) -> Self {
        let mut base = self.clone();
        let mut acc = Self::one();
        while e > 0 {
            if e & 1 == 1 {
                acc = acc.mul(&base);
            }
            e >>= 1;
            if e > 0 {
                base = base.mul(&base);
            }
        }
        acc
    }

    /// Exact decimal digits (no sign, no leading zeros, "0" for zero).
    pub fn to_decimal_string(&self) -> String {
        if self.is_zero() {
            return "0".to_string();
        }
        let mut chunks = Vec::new();
        let mut cur = self.clone();
        while !cur.is_zero() {
            match cur.divrem_small(1_000_000_000) {
                Some((q, r)) => {
                    chunks.push(r);
                    cur = q;
                }
                None => break,
            }
        }
        let mut out = String::new();
        for (i, c) in chunks.iter().rev().enumerate() {
            if i == 0 {
                out.push_str(&c.to_string());
            } else {
                out.push_str(&format!("{c:09}"));
            }
        }
        out
    }

    /// Parse plain ASCII decimal digits.
    pub fn from_decimal_str(s: &str) -> Option<Self> {
        if s.is_empty() {
            return None;
        }
        let mut out = Self::zero();
        for b in s.bytes() {
            if !b.is_ascii_digit() {
                return None;
            }
            out = out.mul_small(10).add_small(u32::from(b - b'0'));
        }
        Some(out)
    }

    /// Floor square root (Newton iteration from an over-estimate).
    /// Exact `r`-th root when `self` is a perfect `r`-th power (`r >= 1`).
    pub fn exact_root(&self, r: u64) -> Option<Self> {
        if r == 0 {
            return None;
        }
        if r == 1 || self.is_zero() || self.is_one() {
            return Some(self.clone());
        }
        let bits = self.bits();
        if r >= bits {
            return None; // 1 < self < 2^r has no integer r-th root
        }
        // Binary search on [2^((bits-1)/r), 2^(bits/r + 1)).
        let mut lo = Self::one().shl((bits - 1) / r);
        let mut hi = Self::one().shl(bits / r + 1);
        while lo < hi {
            let mid = lo.add(&hi).add_small(1).shr(1);
            if mid.pow(r) <= *self {
                lo = mid;
            } else {
                hi = mid.checked_sub(&Self::one())?;
            }
        }
        if lo.pow(r) == *self {
            Some(lo)
        } else {
            None
        }
    }

    pub fn isqrt(&self) -> Self {
        if self.is_zero() {
            return Self::zero();
        }
        let mut x = Self::one().shl(self.bits().div_ceil(2));
        loop {
            let q = match self.divrem(&x) {
                Some((q, _)) => q,
                None => return x,
            };
            let y = x.add(&q).shr(1);
            if y.cmp(&x) != Ordering::Less {
                return x;
            }
            x = y;
        }
    }
}

impl Ord for BigUint {
    fn cmp(&self, other: &Self) -> Ordering {
        match self.limbs.len().cmp(&other.limbs.len()) {
            Ordering::Equal => {
                for i in (0..self.limbs.len()).rev() {
                    let a = self.limbs.get(i).copied().unwrap_or(0);
                    let b = other.limbs.get(i).copied().unwrap_or(0);
                    match a.cmp(&b) {
                        Ordering::Equal => continue,
                        o => return o,
                    }
                }
                Ordering::Equal
            }
            o => o,
        }
    }
}

impl PartialOrd for BigUint {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Deterministic test generator (SplitMix64), independent of the code under test.
    struct Gen(u64);
    impl Gen {
        fn next(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^ (z >> 31)
        }
        fn big(&mut self, max_limbs: u64) -> BigUint {
            let n = (self.next() % max_limbs) as usize + 1;
            let mut limbs = Vec::new();
            for _ in 0..n {
                let mut l = self.next() as u32;
                // Bias towards edge limbs to exercise Algorithm D's correction steps.
                match self.next() % 5 {
                    0 => l = u32::MAX,
                    1 => l = 0,
                    _ => {}
                }
                limbs.push(l);
            }
            BigUint::from_limbs(limbs)
        }
    }

    #[test]
    fn matches_u128_arithmetic() {
        let mut g = Gen(7);
        for _ in 0..20_000 {
            let a = (u128::from(g.next()) << 64 | u128::from(g.next())) >> (g.next() % 128);
            let b = (u128::from(g.next()) << 64 | u128::from(g.next())) >> (g.next() % 128);
            let (ba, bb) = (BigUint::from_u128(a), BigUint::from_u128(b));
            assert_eq!(ba.cmp(&bb), a.cmp(&b));
            if let Some(s) = a.checked_add(b) {
                assert_eq!(ba.add(&bb).to_u128(), Some(s));
            }
            assert_eq!(
                ba.checked_sub(&bb).map(|x| x.to_u128()),
                a.checked_sub(b).map(Some)
            );
            if let Some(qq) = a.checked_div(b) {
                let (q, r) = ba.divrem(&bb).unwrap();
                assert_eq!(q.to_u128(), Some(qq));
                assert_eq!(r.to_u128(), Some(a % b));
            }
            let lo_a = a as u64 as u128;
            let lo_b = b as u64 as u128;
            assert_eq!(
                BigUint::from_u128(lo_a)
                    .mul(&BigUint::from_u128(lo_b))
                    .to_u128(),
                Some(lo_a * lo_b)
            );
            assert_eq!(ba.to_decimal_string(), a.to_string());
            assert_eq!(BigUint::from_decimal_str(&a.to_string()), Some(ba.clone()));
            let root = ba.isqrt().to_u128().unwrap();
            assert!(root * root <= a && (root + 1).checked_mul(root + 1).is_none_or(|s| s > a));
        }
    }

    #[test]
    fn multi_limb_division_reconstructs() {
        let mut g = Gen(99);
        for _ in 0..5_000 {
            let a = g.big(12);
            let b = g.big(7);
            if b.is_zero() {
                continue;
            }
            let (q, r) = a.divrem(&b).unwrap();
            assert!(r < b);
            assert_eq!(q.mul(&b).add(&r), a);
            let gg = BigUint::gcd(&a, &b);
            if !gg.is_zero() {
                assert!(a.divrem(&gg).unwrap().1.is_zero());
                assert!(b.divrem(&gg).unwrap().1.is_zero());
            }
            let s = a.isqrt();
            assert!(s.mul(&s) <= a);
            let s1 = s.add_small(1);
            assert!(s1.mul(&s1) > a);
        }
    }

    #[test]
    fn powers_and_shifts() {
        assert_eq!(
            BigUint::pow10(40).to_decimal_string(),
            format!("1{}", "0".repeat(40))
        );
        assert_eq!(BigUint::from_u64(3).pow(5).to_u128(), Some(243));
        let x = BigUint::from_u128(0xDEAD_BEEF_0123_4567_89AB_CDEF);
        assert_eq!(x.shl(77).shr(77), x);
        assert_eq!(
            BigUint::gcd(&BigUint::from_u64(84), &BigUint::from_u64(36)).to_u128(),
            Some(12)
        );
    }
}

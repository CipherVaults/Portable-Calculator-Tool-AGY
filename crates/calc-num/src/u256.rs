//! Fixed-width 256-bit unsigned integer helpers for exact 34-digit decimal arithmetic.
#![forbid(unsafe_code)]

/// Little-endian 256-bit unsigned integer `[w0, w1, w2, w3]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) struct U256(pub [u64; 4]);

impl U256 {
    pub const ZERO: U256 = U256([0, 0, 0, 0]);
    pub const ONE: U256 = U256([1, 0, 0, 0]);

    #[inline]
    pub const fn from_u128(v: u128) -> Self {
        U256([v as u64, (v >> 64) as u64, 0, 0])
    }

    #[inline]
    pub const fn is_zero(self) -> bool {
        (self.0[0] | self.0[1] | self.0[2] | self.0[3]) == 0
    }

    #[inline]
    pub const fn to_u128(self) -> Option<u128> {
        if self.0[2] == 0 && self.0[3] == 0 {
            Some((self.0[0] as u128) | ((self.0[1] as u128) << 64))
        } else {
            None
        }
    }

    pub fn cmp_val(self, other: Self) -> core::cmp::Ordering {
        let mut i = 4usize;
        while i > 0 {
            i -= 1;
            if self.0[i] != other.0[i] {
                return self.0[i].cmp(&other.0[i]);
            }
        }
        core::cmp::Ordering::Equal
    }

    pub fn add(self, other: Self) -> (Self, bool) {
        let mut out = [0u64; 4];
        let mut carry = 0u128;
        let mut i = 0;
        while i < 4 {
            let s = (self.0[i] as u128) + (other.0[i] as u128) + carry;
            out[i] = s as u64;
            carry = s >> 64;
            i += 1;
        }
        (U256(out), carry != 0)
    }

    pub fn sub(self, other: Self) -> (Self, bool) {
        let mut out = [0u64; 4];
        let mut borrow = 0u128;
        let mut i = 0;
        while i < 4 {
            let a = self.0[i] as u128;
            let b = (other.0[i] as u128) + borrow;
            if a >= b {
                out[i] = (a - b) as u64;
                borrow = 0;
            } else {
                out[i] = ((1u128 << 64) + a - b) as u64;
                borrow = 1;
            }
            i += 1;
        }
        (U256(out), borrow != 0)
    }

    /// Exact product of two `u128` values.
    pub fn mul_u128(a: u128, b: u128) -> Self {
        let a0 = a as u64 as u128;
        let a1 = (a >> 64) as u64 as u128;
        let b0 = b as u64 as u128;
        let b1 = (b >> 64) as u64 as u128;

        let p00 = a0 * b0;
        let p01 = a0 * b1;
        let p10 = a1 * b0;
        let p11 = a1 * b1;

        let w0 = p00 as u64;
        let mid1 = (p00 >> 64) + (p01 as u64 as u128) + (p10 as u64 as u128);
        let w1 = mid1 as u64;
        let mid2 = (mid1 >> 64) + (p01 >> 64) + (p10 >> 64) + (p11 as u64 as u128);
        let w2 = mid2 as u64;
        let w3 = ((mid2 >> 64) + (p11 >> 64)) as u64;
        U256([w0, w1, w2, w3])
    }

    /// Multiply by a `u64` scalar (returns `(product, carry)`).
    pub fn mul_u64(self, rhs: u64) -> (Self, u64) {
        let mut out = [0u64; 4];
        let mut carry = 0u128;
        let r = rhs as u128;
        let mut i = 0;
        while i < 4 {
            let prod = (self.0[i] as u128) * r + carry;
            out[i] = prod as u64;
            carry = prod >> 64;
            i += 1;
        }
        (U256(out), carry as u64)
    }

    /// Multiply by `10^k` (`k <= 76`).
    pub fn mul_pow10(mut self, mut k: u32) -> Option<Self> {
        while k > 0 {
            let step = k.min(19);
            let factor = POW10_U64[step as usize];
            let (next, carry) = self.mul_u64(factor);
            if carry != 0 {
                return None;
            }
            self = next;
            k -= step;
        }
        Some(self)
    }

    /// Divide by a `u64` scalar (requires `rhs > 0`).
    pub fn div_rem_u64(self, rhs: u64) -> (Self, u64) {
        if rhs == 0 {
            return (U256::ZERO, 0);
        }
        let mut q = [0u64; 4];
        let mut rem = 0u128;
        let d = rhs as u128;
        let mut i = 4usize;
        while i > 0 {
            i -= 1;
            let cur = (rem << 64) | (self.0[i] as u128);
            q[i] = (cur / d) as u64;
            rem = cur % d;
        }
        (U256(q), rem as u64)
    }

    #[inline]
    pub fn bit(self, idx: u32) -> u64 {
        let word = (idx / 64) as usize;
        let off = idx % 64;
        if word < 4 {
            (self.0[word] >> off) & 1
        } else {
            0
        }
    }

    #[inline]
    pub fn set_bit(&mut self, idx: u32) {
        let word = (idx / 64) as usize;
        let off = idx % 64;
        if word < 4 {
            self.0[word] |= 1u64 << off;
        }
    }

    pub fn shl1(self) -> (Self, bool) {
        let c0 = self.0[0] >> 63;
        let c1 = self.0[1] >> 63;
        let c2 = self.0[2] >> 63;
        let c3 = self.0[3] >> 63;
        (
            U256([
                self.0[0] << 1,
                (self.0[1] << 1) | c0,
                (self.0[2] << 1) | c1,
                (self.0[3] << 1) | c2,
            ]),
            c3 != 0,
        )
    }

    pub fn shr1(self) -> Self {
        let b1 = self.0[1] << 63;
        let b2 = self.0[2] << 63;
        let b3 = self.0[3] << 63;
        U256([
            (self.0[0] >> 1) | b1,
            (self.0[1] >> 1) | b2,
            (self.0[2] >> 1) | b3,
            self.0[3] >> 1,
        ])
    }

    pub fn bit_len(self) -> u32 {
        let mut i = 4usize;
        while i > 0 {
            i -= 1;
            if self.0[i] != 0 {
                return (i as u32) * 64 + (64 - self.0[i].leading_zeros());
            }
        }
        0
    }

    /// Exact binary restoring division of `self` by `divisor` (`divisor > 0`).
    pub fn div_rem(self, divisor: Self) -> (Self, Self) {
        if divisor.is_zero() {
            return (U256::ZERO, U256::ZERO);
        }
        if self.cmp_val(divisor) == core::cmp::Ordering::Less {
            return (U256::ZERO, self);
        }
        let mut q = U256::ZERO;
        let mut r = U256::ZERO;
        let bits = self.bit_len();
        let mut i = bits;
        while i > 0 {
            i -= 1;
            let (mut next_r, carry) = r.shl1();
            if self.bit(i) != 0 {
                next_r.0[0] |= 1;
            }
            if carry || next_r.cmp_val(divisor) != core::cmp::Ordering::Less {
                let (sub_r, _) = next_r.sub(divisor);
                r = sub_r;
                q.set_bit(i);
            } else {
                r = next_r;
            }
        }
        (q, r)
    }

    /// Exact integer square root `floor(sqrt(self))` and exact remainder `self - root^2`.
    pub fn isqrt_rem(self) -> (u128, U256) {
        if self.is_zero() {
            return (0, U256::ZERO);
        }
        let mut rem = self;
        let mut root = U256::ZERO;
        // Start with highest even bit <= 254
        let mut bit = U256::ZERO;
        let top = self.bit_len().saturating_sub(1) & !1;
        bit.set_bit(top);

        while !bit.is_zero() {
            let (trial, overflow) = root.add(bit);
            if !overflow && rem.cmp_val(trial) != core::cmp::Ordering::Less {
                let (next_rem, _) = rem.sub(trial);
                rem = next_rem;
                let (next_root, _) = root.shr1().add(bit);
                root = next_root;
            } else {
                root = root.shr1();
            }
            bit = bit.shr1().shr1();
        }
        let r128 = root.to_u128().unwrap_or(u128::MAX);
        (r128, rem)
    }
}

/// Exact `(a * b) % m` for `a, b < m` and `m > 0` in `u128` without overflow.
pub(crate) fn mul_mod_u128(a: u128, b: u128, m: u128) -> u128 {
    if m == 0 {
        return 0;
    }
    let prod = U256::mul_u128(a % m, b % m);
    let (_, rem) = prod.div_rem(U256::from_u128(m));
    rem.to_u128().unwrap_or(0)
}

/// Exact `(base^exp) % m` for `m > 0` in `u128`.
pub fn pow_mod_u128(mut base: u128, mut exp: u128, m: u128) -> Result<u128, crate::NumError> {
    if m == 0 {
        return Err(crate::NumError::DivideByZero);
    }
    if m == 1 {
        return Ok(0);
    }
    let mut acc = 1u128;
    base %= m;
    while exp > 0 {
        if (exp & 1) != 0 {
            acc = mul_mod_u128(acc, base, m);
        }
        exp >>= 1;
        if exp > 0 {
            base = mul_mod_u128(base, base, m);
        }
    }
    Ok(acc)
}

pub(crate) const POW10_U64: [u64; 20] = [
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

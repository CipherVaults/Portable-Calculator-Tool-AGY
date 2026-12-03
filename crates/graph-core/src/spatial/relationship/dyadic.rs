//! Exact dyadic arithmetic for the fixed-degree incidence determinants. Each binary64
//! coordinate is an integer times a power of two; adding and multiplying these values
//! requires no rounding. The input count and maximum exponent spread bound limb storage.
use core::cmp::Ordering;
mod fraction;
#[derive(Clone, Default)]
pub(super) struct Number {
    limbs: Vec<u32>,
    exponent: i32,
    negative: bool,
}
impl Number {
    pub fn new(x: f64) -> Self {
        if x == 0.0 {
            return Self::default();
        }
        let bits = x.to_bits();
        let biased = ((bits >> 52) & 2047) as i32;
        let mantissa = (bits & ((1u64 << 52) - 1)) | if biased == 0 { 0 } else { 1u64 << 52 };
        let shift = biased.max(1) - 1023 - 52;
        let integer = (mantissa as u128) << shift.rem_euclid(32);
        Self::normalized(
            vec![
                integer as u32,
                (integer >> 32) as u32,
                (integer >> 64) as u32,
            ],
            shift.div_euclid(32),
            x.is_sign_negative(),
        )
    }
    fn normalized(mut limbs: Vec<u32>, exponent: i32, negative: bool) -> Self {
        while limbs.last() == Some(&0) {
            limbs.pop();
        }
        if limbs.is_empty() {
            return Self::default();
        }
        let first = limbs.iter().position(|&x| x != 0).unwrap_or(0);
        limbs.drain(..first);
        Self {
            limbs,
            exponent: exponent + first as i32,
            negative,
        }
    }
    pub fn zero(&self) -> bool {
        self.limbs.is_empty()
    }
    pub fn negative(&self) -> bool {
        self.negative
    }
    fn top(&self) -> i32 {
        self.exponent + self.limbs.len() as i32
    }
    fn at(&self, i: i32) -> u32 {
        self.limbs
            .get(i.wrapping_sub(self.exponent) as usize)
            .copied()
            .unwrap_or(0)
    }
    fn combine(&self, b: &Self, subtract: bool) -> Self {
        let low = self.exponent.min(b.exponent);
        let high = self.top().max(b.top());
        let positive_sum = self.negative == (b.negative ^ subtract);
        let smaller = !positive_sum
            && (low..high)
                .rev()
                .map(|i| self.at(i).cmp(&b.at(i)))
                .find(|o| *o != Ordering::Equal)
                == Some(Ordering::Less);
        let mut carry: i64 = 0;
        let mut limbs = Vec::new();
        for i in low..high {
            let a = i64::from(self.at(i));
            let b = i64::from(b.at(i));
            let n = carry
                + if positive_sum {
                    a + b
                } else if smaller {
                    b - a
                } else {
                    a - b
                };
            limbs.push(n as u32);
            carry = n >> 32;
        }
        if carry > 0 {
            limbs.push(carry as u32);
        }
        Self::normalized(limbs, low, self.negative ^ smaller)
    }
    pub fn add(&self, b: &Self) -> Self {
        self.combine(b, false)
    }
    pub fn sub(&self, b: &Self) -> Self {
        self.combine(b, true)
    }
    pub fn mul(&self, b: &Self) -> Self {
        if self.zero() || b.zero() {
            return Self::default();
        }
        let mut limbs = vec![0u32; self.limbs.len() + b.limbs.len()];
        for (i, &x) in self.limbs.iter().enumerate() {
            let mut carry = 0u64;
            for (j, &y) in b.limbs.iter().enumerate() {
                let n = u64::from(x) * u64::from(y) + u64::from(limbs[i + j]) + carry;
                limbs[i + j] = n as u32;
                carry = n >> 32;
            }
            limbs[i + b.limbs.len()] = carry as u32;
        }
        Self::normalized(
            limbs,
            self.exponent + b.exponent,
            self.negative ^ b.negative,
        )
    }
    fn mantissa(&self) -> f64 {
        let i = self.top() - 1;
        let m = f64::from(self.at(i))
            + libm::scalbn(f64::from(self.at(i - 1)), -32)
            + libm::scalbn(f64::from(self.at(i - 2)), -64);
        if self.negative {
            -m
        } else {
            m
        }
    }
    pub fn ratio(&self, b: &Self) -> f64 {
        if self.zero() {
            return 0.0;
        }
        libm::scalbn(self.mantissa() / b.mantissa(), 32 * (self.top() - b.top()))
    }
    pub fn root_ratio(&self, b: &Self) -> f64 {
        if self.zero() {
            return 0.0;
        }
        libm::scalbn(
            libm::sqrt(self.mantissa() / b.mantissa()),
            16 * (self.top() - b.top()),
        )
    }
}
pub(super) type Vector = [Number; 3];
pub(super) fn vector(p: [f64; 3]) -> Vector {
    p.map(Number::new)
}
pub(super) fn sub(a: &Vector, b: &Vector) -> Vector {
    std::array::from_fn(|i| a[i].sub(&b[i]))
}
pub(super) fn cross(a: &Vector, b: &Vector) -> Vector {
    std::array::from_fn(|i| {
        let j = (i + 1) % 3;
        let k = (i + 2) % 3;
        a[j].mul(&b[k]).sub(&a[k].mul(&b[j]))
    })
}
pub(super) fn dot(a: &Vector, b: &Vector) -> Number {
    a[0].mul(&b[0]).add(&a[1].mul(&b[1])).add(&a[2].mul(&b[2]))
}

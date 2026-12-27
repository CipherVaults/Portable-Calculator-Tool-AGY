//! Real numbers with as many digits as a question needs, each with a proven error bound.
//!
//! The 34-digit evaluator asks here when it can't tell a part of a complex number from
//! zero. A [`Ball`] is a binary number and a radius: the true value is never outside.
//! Every operation rounds the radius up. Kernels that iterate check their own result, so
//! a poor start can only widen a ball, never move it off the value.
//!
//! Only integers are used, so native and web builds agree on every digit.
#![forbid(unsafe_code)]
use core::cell::{Cell, RefCell};
use core::cmp::Ordering;
use std::rc::Rc;

use calc_num::{AngleUnit, Dec, NumError};

/// A natural number, lowest limb first, without a zero limb on top.
type Nat = Vec<u32>;

fn trim(a: &mut Nat) {
    while a.last() == Some(&0) {
        a.pop();
    }
}
fn cmp_nat(a: &[u32], b: &[u32]) -> Ordering {
    a.len()
        .cmp(&b.len())
        .then_with(|| a.iter().rev().cmp(b.iter().rev()))
}
/// a += b · 2^(32·shift)
fn add_at(a: &mut Nat, b: &[u32], shift: usize) {
    if a.len() < b.len() + shift {
        a.resize(b.len() + shift, 0);
    }
    let mut carry = 0u64;
    for (i, limb) in a.iter_mut().skip(shift).enumerate() {
        if i >= b.len() && carry == 0 {
            return;
        }
        let sum = u64::from(*limb) + u64::from(b.get(i).copied().unwrap_or(0)) + carry;
        *limb = sum as u32;
        carry = sum >> 32;
    }
    if carry != 0 {
        a.push(carry as u32);
    }
}
/// a −= b, for a ≥ b.
fn sub_from(a: &mut Nat, b: &[u32]) {
    let mut borrow = 0i64;
    for (i, limb) in a.iter_mut().enumerate() {
        if i >= b.len() && borrow == 0 {
            break;
        }
        let mut left = i64::from(*limb) - i64::from(b.get(i).copied().unwrap_or(0)) - borrow;
        borrow = i64::from(left < 0);
        left += borrow << 32;
        *limb = left as u32;
    }
    trim(a);
}
/// Below this length the schoolbook product is the faster one.
const SHORT: usize = 40;
fn mul_nat(a: &[u32], b: &[u32]) -> Nat {
    let (a, b) = if a.len() < b.len() { (b, a) } else { (a, b) };
    let mut out = vec![0u32; a.len() + b.len()];
    if b.len() < SHORT {
        for (i, &x) in b.iter().enumerate() {
            let mut carry = 0u64;
            for (limb, &y) in out.iter_mut().skip(i).zip(a) {
                let sum = u64::from(*limb) + u64::from(x) * u64::from(y) + carry;
                *limb = sum as u32;
                carry = sum >> 32;
            }
            if let Some(limb) = out.get_mut(i + a.len()) {
                *limb = carry as u32;
            }
        }
    } else if a.len() >= 2 * b.len() {
        for (i, part) in a.chunks(b.len()).enumerate() {
            add_at(&mut out, &mul_nat(part, b), i * b.len());
        }
    } else {
        // Karatsuba: three products of half the length instead of four.
        let half = a.len().div_ceil(2);
        let ((a0, a1), (b0, b1)) = (a.split_at(half), b.split_at(half));
        let (low, high) = (mul_nat(a0, b0), mul_nat(a1, b1));
        let (mut left, mut right) = (a0.to_vec(), b0.to_vec());
        add_at(&mut left, a1, 0);
        add_at(&mut right, b1, 0);
        let mut middle = mul_nat(&left, &right);
        sub_from(&mut middle, &low);
        sub_from(&mut middle, &high);
        add_at(&mut out, &low, 0);
        add_at(&mut out, &middle, half);
        add_at(&mut out, &high, 2 * half);
    }
    trim(&mut out);
    out
}
/// The products of limbs that [`mul_nat`] takes for numbers of these lengths.
fn cost(a: usize, b: usize) -> u64 {
    let (a, b) = (a.max(b), a.min(b));
    if b < SHORT {
        (a * b) as u64
    } else if a >= 2 * b {
        a.div_ceil(b) as u64 * cost(b, b)
    } else {
        3 * cost(a.div_ceil(2), a.div_ceil(2))
    }
}
fn mul_small(a: &mut Nat, by: u32, plus: u32) {
    let mut carry = u64::from(plus);
    for limb in a.iter_mut() {
        let sum = u64::from(*limb) * u64::from(by) + carry;
        *limb = sum as u32;
        carry = sum >> 32;
    }
    if carry != 0 {
        a.push(carry as u32);
    }
}
fn div_small(a: &mut Nat, by: u32) {
    let mut rest = 0u64;
    for limb in a.iter_mut().rev() {
        let part = rest << 32 | u64::from(*limb);
        *limb = (part / u64::from(by)) as u32;
        rest = part % u64::from(by);
    }
    trim(a);
}
/// Drop the lowest limbs.
fn shift_down(a: &mut Nat, limbs: usize) {
    a.drain(..limbs.min(a.len()));
}

/// The largest exponent of a number, as a power of 2^32.
const MOST: u64 = 1 << 58;
/// A number below 2^(32·OUTSIDE) is far outside the range of the decimals.
const OUTSIDE: i64 = -10_000;

/// An upper or a lower bound: m · 2^(32·exp), with m = 0 or 2^32 ≤ m < 2^64.
#[derive(Clone, Copy)]
struct Bound {
    m: u64,
    exp: i64,
}
const NONE: Bound = Bound { m: 0, exp: 0 };

impl Bound {
    fn new(mut m: u128, mut exp: i64, up: bool) -> Self {
        if m == 0 {
            return NONE;
        }
        while m >> 64 != 0 {
            m = (m >> 32) + u128::from(up);
            exp += 1;
        }
        while m >> 32 == 0 {
            m <<= 32;
            exp -= 1;
        }
        Self { m: m as u64, exp }
    }
    fn plus(self, b: Self) -> Self {
        let (a, b) = if self.m == 0 || (b.m != 0 && b.exp > self.exp) {
            (b, self)
        } else {
            (self, b)
        };
        if b.m == 0 {
            return a;
        }
        let small = match a.exp - b.exp {
            0 => u128::from(b.m),
            1 => u128::from(b.m >> 32) + 1,
            _ => 1,
        };
        Self::new(u128::from(a.m) + small, a.exp, true)
    }
    fn times(self, b: Self) -> Self {
        let room = MOST as i64;
        let exp = (self.exp + b.exp).clamp(-room, 2 * room);
        Self::new(u128::from(self.m) * u128::from(b.m), exp, true)
    }
    /// Upper bound of a quotient, for a positive divisor.
    fn over(self, b: Self) -> Self {
        let q = (u128::from(self.m) << 64) / u128::from(b.m.max(1));
        Self::new(q + u128::from(self.m != 0), self.exp - b.exp - 2, true)
    }
    /// Lower bound of a difference, 0 when it may be negative.
    fn less(self, b: Self) -> Self {
        if b.m == 0 || self.m == 0 {
            return self;
        }
        match self.exp - b.exp {
            0 => Self::new(u128::from(self.m.saturating_sub(b.m)), self.exp, false),
            1 => Self::new((u128::from(self.m) << 32) - u128::from(b.m), b.exp, false),
            gap if gap > 1 => Self::new(u128::from(self.m - 1), self.exp, false),
            _ => NONE,
        }
    }
    /// self · 2^bits
    fn scaled(self, bits: i64) -> Self {
        let (limbs, bits) = (bits.div_euclid(32), bits.rem_euclid(32));
        Self::new(u128::from(self.m) << bits, self.exp + limbs, true)
    }
    fn sqrt(self) -> Self {
        let odd = self.exp.rem_euclid(2);
        let m = u128::from(self.m) << (32 * odd);
        Self::new(m.isqrt() + 1, (self.exp - odd) / 2, true)
    }
    fn below(self, b: Self) -> bool {
        self.m == 0 && b.m != 0 || b.m != 0 && (self.exp, self.m) < (b.exp, b.m)
    }
    /// The limb above the value, as [`Float::top`].
    fn top(self) -> i64 {
        if self.m == 0 {
            i64::MIN / 2
        } else {
            self.exp + 2
        }
    }
    /// The value is below 2^bits, as [`Float::bits`].
    fn bits(self) -> i64 {
        match self.m {
            0 => i64::MIN / 2,
            m => {
                let bits = self
                    .exp
                    .saturating_mul(32)
                    .clamp(i64::MIN / 2, i64::MAX / 2);
                bits + 64 - i64::from(m.leading_zeros())
            }
        }
    }
}

/// mag · 2^(32·exp)
#[derive(Clone)]
struct Float {
    neg: bool,
    mag: Nat,
    exp: i64,
}
impl Float {
    fn new(neg: bool, mut mag: Nat, exp: i64) -> Self {
        trim(&mut mag);
        let exp = if mag.is_empty() { 0 } else { exp };
        Self { neg, mag, exp }
    }
    fn small(value: u32) -> Self {
        Self::new(false, vec![value], 0)
    }
    fn wide(value: u128, exp: i64) -> Self {
        let mag = (0..4).map(|i| (value >> (32 * i)) as u32).collect();
        Self::new(false, mag, exp)
    }
    fn is_zero(&self) -> bool {
        self.mag.is_empty()
    }
    /// The value is below 2^(32·top) and not below 2^(32·(top − 1)).
    fn top(&self) -> i64 {
        match self.mag.len() {
            0 => i64::MIN / 2,
            len => self.exp + len as i64,
        }
    }
    /// The value is below 2^bits and not below 2^(bits − 1).
    fn bits(&self) -> i64 {
        let spare = self.mag.last().map_or(0, |lead| lead.leading_zeros());
        self.top().saturating_mul(32).max(i64::MIN / 2) - i64::from(spare)
    }
    fn bound(&self, up: bool) -> Bound {
        let mut limbs = self.mag.iter().rev().map(|&limb| u128::from(limb));
        let Some(first) = limbs.next() else {
            return NONE;
        };
        let lead = first << 64 | limbs.next().unwrap_or(0) << 32 | limbs.next().unwrap_or(0);
        Bound::new(lead + u128::from(up), self.top() - 3, up)
    }
    fn neg(mut self) -> Self {
        self.neg = !self.neg;
        self
    }
    /// The exact sum. Callers keep the exponents close.
    fn sum(&self, b: &Self) -> Self {
        let exp = self.exp.min(b.exp);
        let align = |x: &Self| {
            let mut mag = vec![0; (x.exp - exp) as usize];
            mag.extend_from_slice(&x.mag);
            trim(&mut mag);
            mag
        };
        let (mut x, mut y) = (align(self), align(b));
        if self.neg == b.neg {
            add_at(&mut x, &y, 0);
            Self::new(self.neg, x, exp)
        } else if cmp_nat(&x, &y).is_lt() {
            sub_from(&mut y, &x);
            Self::new(b.neg, y, exp)
        } else {
            sub_from(&mut x, &y);
            Self::new(self.neg, x, exp)
        }
    }
    /// The nearest integer, with exponent 0.
    fn nearest(&self) -> Self {
        let half = Self::new(self.neg, vec![1 << 31], -1);
        let mut sum = self.sum(&half);
        shift_down(&mut sum.mag, sum.exp.unsigned_abs() as usize);
        Self::new(self.neg, sum.mag, 0)
    }
    /// The nearest 34-digit decimal, to within a thousandth of its last digit.
    fn to_dec(&self) -> Result<Dec, NumError> {
        if self.is_zero() {
            return Ok(Dec::ZERO);
        }
        let bits = self.bits();
        // 10^9999 has 33,216 bits.
        if bits.unsigned_abs() > 40_000 {
            return Err(match bits < 0 {
                true => NumError::Underflow,
                false => NumError::Overflow,
            });
        }
        let digits = 37 - (bits * 30103).div_euclid(100_000);
        let wide = Wide::new(8);
        let mut mid = self.clone();
        let spare = mid.mag.len().saturating_sub(8);
        shift_down(&mut mid.mag, spare);
        mid.exp += spare as i64;
        let scaled = Ball::from(mid);
        let scaled = match wide.ten_to(digits) {
            Some(power) => wide.mul(&scaled, &power).mid,
            None => return Err(NumError::Underflow),
        };
        let coefficient = scaled
            .nearest()
            .mag
            .iter()
            .rev()
            .fold(0u128, |n, &limb| n << 32 | u128::from(limb));
        let exp = i32::try_from(-digits).map_err(|_| NumError::Overflow)?;
        Dec::from_parts(self.neg, coefficient, exp)
    }
}

/// A real number known to lie within `rad` of `mid`.
#[derive(Clone)]
pub(super) struct Ball {
    mid: Float,
    rad: Bound,
}
impl From<Float> for Ball {
    fn from(mid: Float) -> Self {
        Self { mid, rad: NONE }
    }
}
impl Ball {
    pub(super) fn zero() -> Self {
        Float::new(false, Nat::new(), 0).into()
    }
    pub(super) fn one() -> Self {
        Float::small(1).into()
    }
    pub(super) fn is_zero(&self) -> bool {
        self.mid.is_zero() && self.rad.m == 0
    }
    fn high(&self) -> Bound {
        self.mid.bound(true).plus(self.rad)
    }
    fn low(&self) -> Bound {
        self.mid.bound(false).less(self.rad)
    }
    /// 0 itself, or known to be on one side of it.
    pub(super) fn settled(&self) -> bool {
        self.is_zero() || self.low().m != 0
    }
    /// 0 itself, or known to about three digits.
    pub(super) fn clear(&self) -> bool {
        self.is_zero()
            || self
                .rad
                .below(self.low().times(Bound::new(1 << 22, -1, true)))
    }
    pub(super) fn is_negative(&self) -> bool {
        self.mid.neg && self.low().m != 0
    }
    pub(super) fn neg(mut self) -> Self {
        self.mid = self.mid.neg();
        self
    }
    fn abs(mut self) -> Self {
        self.mid.neg = false;
        self
    }
    fn wider(mut self, by: Bound) -> Self {
        self.rad = self.rad.plus(by);
        self
    }
    /// Has at least 36 correct digits.
    pub(super) fn sharp(&self) -> bool {
        self.rad.m == 0
            || self
                .rad
                .below(self.low().times(Bound::new(1 << 8, -4, true)))
    }
    pub(super) fn to_dec(&self) -> Result<Dec, NumError> {
        self.mid.to_dec()
    }
    /// An upper bound of the radius. One outside the decimal range takes its nearest end.
    pub(super) fn error(&self) -> Dec {
        let ends = |exp| Dec::from_parts(false, 1, exp).unwrap_or(Dec::ONE);
        if self.rad.m == 0 {
            return Dec::ZERO;
        }
        match Float::wide(u128::from(self.rad.m), self.rad.exp).to_dec() {
            Ok(value) => value.mul(Dec::TWO).unwrap_or(ends(9999)),
            Err(NumError::Underflow) => ends(-9999),
            Err(_) => ends(9999),
        }
    }
}

/// The sizes of the terms that a part is the sum of: below 2^high, and not below 2^low. A
/// product scales the terms of its factors, so only what was added up counts, and not every
/// number in a line.
#[derive(Clone, Copy)]
pub(super) struct Span {
    high: i64,
    low: i64,
}
/// How the terms of a result come from those of its operands.
#[derive(Clone, Copy)]
pub(super) enum Mix {
    /// A number that stands for itself.
    Leaf,
    Sum,
    Product,
    Quotient,
    WholePower(i64),
    /// A root or a size: small terms count up to this order.
    Root(i64),
    /// ln and Arg, where only the ratio of the terms counts.
    Log,
    Exp,
    /// Sine and cosine.
    Wave,
    /// The tangent, which comes as close to ±i as e^(−2|y|).
    Tangent,
    Polar,
    /// z^w with any w.
    Power,
}
impl Span {
    /// Of 0, which has no terms.
    pub(super) const NONE: Self = Self {
        high: -(1 << 60),
        low: 1 << 60,
    };
    fn new(high: i64, low: i64) -> Self {
        let room = 1 << 58;
        Self {
            high: high.clamp(-room, room),
            low: low.clamp(-room, room),
        }
    }
    fn is_none(self) -> bool {
        self.high < self.low
    }
    fn join(self, b: Self) -> Self {
        Self {
            high: self.high.max(b.high),
            low: self.low.min(b.low),
        }
    }
    pub(super) fn with(self, x: &Ball) -> Self {
        let bits = x.mid.bits();
        if x.low().m == 0 {
            self
        } else {
            self.join(Self::new(bits, bits - 1))
        }
    }
    fn times(self, b: Self) -> Self {
        match self.is_none() || b.is_none() {
            true => Self::NONE,
            false => Self::new(self.high + b.high, self.low + b.low),
        }
    }
    fn product(a: [Self; 2], b: [Self; 2]) -> [Self; 2] {
        [
            a[0].times(b[0]).join(a[1].times(b[1])),
            a[0].times(b[1]).join(a[1].times(b[0])),
        ]
    }
    /// Those of 1/z, which is conj(z)/|z|², for a z of this size.
    fn inverse(z: [Self; 2], size: i64) -> [Self; 2] {
        let by = size.saturating_mul(-2);
        z.map(|part| part.times(Self::new(by, by)))
    }
    fn power(z: [Self; 2], size: i64, n: i64) -> [Self; 2] {
        let mut base = if n < 0 { Self::inverse(z, size) } else { z };
        let (mut left, mut out) = (n.unsigned_abs(), [Self::new(1, 1), Self::NONE]);
        while left > 0 {
            if left & 1 != 0 {
                out = Self::product(out, base);
            }
            left >>= 1;
            if left > 0 {
                base = Self::product(base, base);
            }
        }
        out
    }
    /// Those of e^z or of a wave of the size `out`, by its series: 1, z, z² …
    fn series(z: Self, out: i64) -> Self {
        match z.is_none() {
            true => Self::new(out, out),
            false => Self::new(
                out.saturating_add(z.high.max(0)),
                out.saturating_add(z.low.saturating_mul(2).min(0)),
            ),
        }
    }
    /// The terms of both parts of a result, from operands with these terms.
    pub(super) fn mix(how: Mix, out: &Point, from: &[([Self; 2], &Point)]) -> [Self; 2] {
        let size = out.bits();
        let operand = |i: usize| match from.get(i) {
            Some((spans, z)) => (*spans, z.bits()),
            None => ([Self::NONE; 2], 0),
        };
        let ((a, a_size), (b, b_size)) = (operand(0), operand(1));
        let (any_a, any_b) = (a[0].join(a[1]), b[0].join(b[1]));
        // Beside 1, what the terms of a are beside a.
        let ratio = any_a.times(Self::new(-a_size, -a_size));
        let same = |span: Self| [span; 2];
        match how {
            Mix::Leaf => same(Self::NONE),
            Mix::Sum => [a[0].join(b[0]), a[1].join(b[1])],
            Mix::Product => Self::product(a, b),
            Mix::Quotient => Self::product(a, Self::inverse(b, b_size)),
            Mix::WholePower(n) => Self::power(a, a_size, n),
            Mix::Exp => same(Self::series(any_a, size)),
            Mix::Wave => same(Self::series(any_a, size.max(1))),
            Mix::Tangent => {
                let y = from.first().map_or(i64::MIN, |(_, z)| z.im.mid.bits());
                let near = if y < 0 { 0 } else { -3i64 << y.min(56) };
                let near = Self::new(near, near);
                same(Self::series(any_a, size.max(1)).join(near))
            }
            Mix::Polar => same(a[0].times(Self::series(any_b, 1))),
            // 0 to a power, or its root.
            _ if ratio.is_none() => same(Self::NONE),
            Mix::Root(n) => same(Self::new(
                size.saturating_add(ratio.high.max(0).saturating_mul(n)),
                size.saturating_add(ratio.low.min(0).saturating_mul(n)),
            )),
            Mix::Log => same(ratio.join(Self::new(size.max(ratio.low), ratio.low))),
            Mix::Power => same(Self::series(ratio.times(any_b), size)),
        }
    }
}

/// One attempt at a calculation: its precision, and what it shares with the shorter and
/// longer steps inside it.
pub(super) struct Wide {
    limbs: usize,
    shared: Rc<Shared>,
}
struct Shared {
    /// π with the most digits asked for so far.
    pi: RefCell<Ball>,
    /// Products of limbs left before giving up.
    work: Cell<u64>,
    /// What this run could not settle, a longer one can't settle either.
    hopeless: Cell<bool>,
}

/// The products of limbs that one attempt may spend, about a second in a native build. It
/// bounds a line that is made to be slow. An ordinary line needs far less.
const WORK: u64 = 1_000_000_000;

impl Wide {
    pub(super) fn new(limbs: usize) -> Self {
        let shared = Shared {
            pi: RefCell::new(Ball::zero()),
            work: Cell::new(WORK),
            hopeless: Cell::new(false),
        };
        Self {
            limbs,
            shared: Rc::new(shared),
        }
    }
    /// The same attempt with another precision.
    fn with(&self, limbs: usize) -> Self {
        Self {
            limbs,
            shared: Rc::clone(&self.shared),
        }
    }
    fn spend(&self, products: u64) {
        let left = &self.shared.work;
        left.set(left.get().saturating_sub(products));
    }
    /// Is the sign of this number, 0 included, known well enough to build on?
    pub(super) fn is_known(&self, x: &Ball, inexact: bool) -> bool {
        x.clear() || (x.settled() && (inexact || self.limbs >= DEEP))
    }
    /// No longer run can bring more.
    pub(super) fn give_up(&self) {
        self.shared.hopeless.set(true);
    }
    pub(super) fn is_hopeless(&self) -> bool {
        self.shared.hopeless.get()
    }
    /// Is there work left to spend?
    pub(super) fn may_go_on(&self) -> bool {
        self.shared.work.get() > 0
    }
    /// May a number that can't be told from zero count as zero?
    ///
    /// This is a rule and not a proof. The number may, when nine tenths of the digits in use
    /// agree on zero, and they are ten times as many as lie between the sizes of the terms
    /// that it was summed up from. With 129 limbs, about 1,240 digits, those sizes may be 103
    /// digits apart, and with [`DEEP`] 930. A number that is only known to 34 digits can't do
    /// better than that. It may count as zero beside terms that its own rounding doesn't hide.
    pub(super) fn is_nothing(&self, x: &Ball, span: Span, inexact: bool) -> bool {
        let (bits, top) = (32 * self.limbs as i64, x.rad.bits());
        let near = span.high - span.low <= bits / 12;
        let nothing = self.limbs > FIRST && near && top <= span.high - bits * 9 / 10;
        let hidden = inexact && span.low >= top && top > span.high - bits / 2;
        (nothing || hidden) && top > 32 * OUTSIDE
    }
    /// Did a letter lose the digits of this number when it was stored? That is far more than
    /// this run's own rounding, and they don't come back in a longer run.
    pub(super) fn is_lost(&self, x: &Ball, span: Span, inexact: bool) -> bool {
        inexact && x.rad.bits() > span.high - 16 * self.limbs as i64
    }
    /// Is this number short of 34 good digits that a longer run may bring?
    pub(super) fn is_vague(&self, x: &Ball, span: Span, inexact: bool) -> bool {
        x.settled() && !x.sharp() && !self.is_lost(x, span, inexact)
    }
    /// Is this decimal the number itself?
    pub(super) fn is_exactly(&self, x: &Ball, value: Dec) -> bool {
        let same = |value: Ball| self.sub(&value, x).is_zero();
        x.rad.m == 0 && self.decimal(&value.to_canonical_string()).is_some_and(same)
    }

    fn round(&self, mut mid: Float, mut rad: Bound) -> Ball {
        if let Some(extra) = mid.mag.len().checked_sub(self.limbs).filter(|&n| n > 0) {
            shift_down(&mut mid.mag, extra);
            mid.exp += extra as i64;
            rad = rad.plus(Bound::new(1, mid.exp, true));
        }
        Ball { mid, rad }
    }
    pub(super) fn add(&self, a: &Ball, b: &Ball) -> Ball {
        let rad = a.rad.plus(b.rad);
        let (big, small) = if b.mid.is_zero() || (!a.mid.is_zero() && a.mid.top() >= b.mid.top()) {
            (&a.mid, &b.mid)
        } else {
            (&b.mid, &a.mid)
        };
        if small.is_zero() || small.top() < big.top() - self.limbs as i64 - 1 {
            return self.round(big.clone(), rad.plus(small.bound(true)));
        }
        self.round(big.sum(small), rad)
    }
    pub(super) fn sub(&self, a: &Ball, b: &Ball) -> Ball {
        self.add(a, &b.clone().neg())
    }
    fn product(&self, a: &Float, b: &Float) -> Float {
        self.spend(cost(a.mag.len(), b.mag.len()));
        let mut exp = a.exp + b.exp;
        if exp.unsigned_abs() > MOST {
            // Far outside anything a decimal can come from, so stop before exponents run out.
            self.shared.work.set(0);
            exp = 0;
        }
        Float::new(a.neg != b.neg, mul_nat(&a.mag, &b.mag), exp)
    }
    pub(super) fn mul(&self, a: &Ball, b: &Ball) -> Ball {
        let rad = a.rad.times(b.high()).plus(a.mid.bound(true).times(b.rad));
        self.round(self.product(&a.mid, &b.mid), rad)
    }
    /// a · 2^by
    fn shift(&self, a: &Ball, by: i64) -> Ball {
        let (limbs, bits) = (by.div_euclid(32), by.rem_euclid(32));
        let mut mid = a.mid.clone();
        mul_small(&mut mid.mag, 1 << bits, 0);
        mid.exp += limbs;
        self.round(
            mid,
            Bound::new(u128::from(a.rad.m) << bits, a.rad.exp + limbs, true),
        )
    }
    fn shorter(&self, limbs: usize) -> Self {
        self.with(limbs.min(self.limbs))
    }
    /// The exact number that this rounds to with a few digits.
    fn start(&self, x: &Ball) -> Ball {
        self.round(x.mid.clone(), NONE).mid.into()
    }
    /// 1/b, or `None` when b may be zero.
    fn recip(&self, b: &Ball) -> Option<Ball> {
        let low = Some(b.low()).filter(|low| low.m != 0)?;
        let lead = b.mid.bound(false);
        let mut x = Float::wide((1u128 << 96) / u128::from(lead.m), -3 - lead.exp);
        x.neg = b.mid.neg;
        let (mut x, mut limbs) = (Ball::from(x), 1);
        while limbs < self.limbs {
            limbs *= 2;
            let wide = self.shorter(limbs + 1);
            let left = wide.sub(&Ball::one(), &wide.mul(&wide.start(b), &x));
            x = wide.start(&wide.add(&x, &wide.mul(&x, &left)));
        }
        // What 1 − b·x leaves is the whole error of x.
        let left = self.sub(&Ball::one(), &self.mul(&b.mid.clone().into(), &x));
        Some(
            x.wider(left.high().over(b.mid.bound(false)))
                .wider(b.rad.over(b.mid.bound(false)).over(low)),
        )
    }
    pub(super) fn div(&self, a: &Ball, b: &Ball) -> Option<Ball> {
        Some(self.mul(a, &self.recip(b)?))
    }
    /// The root of a number that is known not to be negative.
    fn sqrt(&self, a: &Ball) -> Option<Ball> {
        if a.is_zero() {
            return Some(Ball::zero());
        }
        if a.low().m == 0 || a.mid.neg {
            return Some(Ball::zero().wider(a.high().sqrt()));
        }
        let lead = a.mid.bound(true).sqrt();
        let y = Float::wide((1u128 << 96) / u128::from(lead.m), -3 - lead.exp);
        let (mut y, mut bits) = (Ball::from(y), 14);
        while bits < 32 * self.limbs {
            bits = bits * 2 - 2;
            let wide = self.shorter(bits / 32 + 2);
            let left = wide.mul(&wide.start(a), &wide.mul(&y, &y));
            let left = wide.shift(&wide.sub(&Ball::one(), &left), -1);
            y = wide.start(&wide.add(&y, &wide.mul(&y, &left)));
        }
        let mid = Ball::from(a.mid.clone());
        let s = self.start(&self.mul(&mid, &y));
        // |√a − s| = |a − s²| / (√a + s)
        let left = self.sub(&mid, &self.mul(&s, &s)).high();
        let low = s.mid.bound(false);
        (low.m != 0).then(|| s.wider(left.plus(a.rad).plus(a.rad).over(low)))
    }
    fn ten_to(&self, power: i64) -> Option<Ball> {
        let (mut left, mut base) = (power.unsigned_abs(), Ball::from(Float::small(10)));
        let mut out = Ball::one();
        while left > 0 {
            if left & 1 == 1 {
                out = self.mul(&out, &base);
            }
            left >>= 1;
            if left > 0 {
                base = self.mul(&base, &base);
            }
        }
        if power < 0 {
            self.recip(&out)
        } else {
            Some(out)
        }
    }
    /// Every digit of a typed decimal such as 12.5e-30.
    pub(super) fn decimal(&self, text: &str) -> Option<Ball> {
        let (mantissa, power) = match text.split_once(['e', 'E']) {
            Some((mantissa, power)) => (mantissa, power.parse::<i64>().ok()?),
            None => (text, 0),
        };
        let mantissa = mantissa.strip_prefix('-').unwrap_or(mantissa);
        let (whole, part) = mantissa.split_once('.').unwrap_or((mantissa, ""));
        let digits: Vec<u8> = whole.bytes().chain(part.bytes()).collect();
        let mut mag = Nat::new();
        for some in digits.chunks(9) {
            let mut value = 0;
            for digit in some {
                value = value * 10 + u32::from(char::from(*digit).to_digit(10)? as u8);
            }
            self.spend(mag.len() as u64);
            mul_small(&mut mag, 10u32.pow(some.len() as u32), value);
        }
        let places = part.len() as i64;
        let digits = Ball::from(Float::new(text.starts_with('-'), mag, 0));
        Some(match power - places {
            0 => self.round(digits.mid, NONE),
            scale => self.mul(&digits, &self.ten_to(scale)?),
        })
    }
    pub(super) fn pi(&self) -> Ball {
        let mut pi = self.shared.pi.borrow_mut();
        if pi.mid.mag.len() <= self.limbs {
            // A few more, for the longer steps to come.
            *pi = self.with(self.limbs + 3).machin();
        }
        self.round(pi.mid.clone(), pi.rad)
    }
    /// π = 16·atan(1/5) − 4·atan(1/239), in units of 2^(−32·limbs).
    fn machin(&self) -> Ball {
        let limbs = self.limbs + 1;
        // It takes about seven terms for each limb, and three short divisions for each term.
        self.spend((21 * limbs * limbs) as u64);
        let mut terms = 0u32;
        let mut atan = |by: u32, times: u32| {
            let mut power = vec![0; limbs];
            power.push(times);
            div_small(&mut power, by);
            let (mut sums, mut k) = ([Nat::new(), Nat::new()], 0u32);
            while !power.is_empty() {
                let mut term = power.clone();
                div_small(&mut term, 2 * k + 1);
                if let Some(sum) = sums.get_mut((k % 2) as usize) {
                    add_at(sum, &term, 0);
                }
                div_small(&mut power, by * by);
                k += 1;
            }
            terms += k + 1;
            let [mut plus, minus] = sums;
            sub_from(&mut plus, &minus);
            plus
        };
        let (mut sum, part) = (atan(5, 16), atan(239, 4));
        sub_from(&mut sum, &part);
        let exp = -(limbs as i64);
        // Each term lost less than two units in its two divisions.
        let lost = Bound::new(u128::from(terms) * 3, exp, true);
        self.round(Float::new(false, sum, exp), lost)
    }

    /// Σ (±1)^t · y^t / t!, or over (2t+1)! for `odd` terms, for a fixed-point y < 1/4.
    /// All truncations together stay below 64 units of 2^(−32·limbs).
    fn series(&self, y: &Nat, limbs: usize, odd: bool) -> Nat {
        let divisor = |t: u32| if odd { (2 * t) * (2 * t + 1) } else { t };
        let bits = |n: usize, top: u32| (32 * n) as u32 - top.leading_zeros();
        let small = 32 * limbs as u32 - y.last().map_or(0, |&top| bits(y.len(), top));
        let (mut terms, mut reach) = (1u32, 0u32);
        while reach < 32 * limbs as u32 + 2 {
            reach += small + 31 - divisor(terms).leading_zeros();
            terms += 1;
        }
        // Powers up to y^step, so that only one product in `step` terms is a long one.
        let step = terms.isqrt().max(1);
        let times = |a: &Nat, b: &Nat| {
            self.spend(cost(a.len(), b.len()));
            let mut out = mul_nat(a, b);
            shift_down(&mut out, limbs);
            out
        };
        let mut one = vec![0; limbs];
        one.push(1);
        let mut powers = vec![one];
        for _ in 0..step {
            let next = powers.last().map(|last| times(last, y)).unwrap_or_default();
            powers.push(next);
        }
        let power = |j: u32| powers.get(j as usize).cloned().unwrap_or_default();
        let mut sum = Nat::new();
        for t in (0..terms).rev() {
            let j = t % step;
            if j == step - 1 && !sum.is_empty() {
                sum = times(&sum, &power(step));
            }
            div_small(&mut sum, divisor(t + 1));
            let mut next = power(j);
            if odd {
                sub_from(&mut next, &sum);
            } else {
                add_at(&mut next, &sum, 0);
            }
            sum = next;
        }
        sum
    }
    /// How often to halve x before a series, and x halved in fixed point, truncated.
    fn halved(&self, x: &Float, lost: i64) -> (i64, usize, Nat) {
        let halvings = (x.bits() + ((32 * self.limbs) as u64).isqrt() as i64 / 3 + 2).max(0);
        let limbs = self.limbs + (lost * halvings / 32) as usize + 2;
        let small = Self::new(usize::MAX / 64)
            .shift(&x.clone().into(), -halvings)
            .mid;
        let below = small.exp + limbs as i64;
        let mut fixed = small.mag;
        if below < 0 {
            shift_down(&mut fixed, below.unsigned_abs() as usize);
        } else {
            fixed.splice(..0, core::iter::repeat_n(0, below as usize));
            trim(&mut fixed);
        }
        (halvings, limbs, fixed)
    }
    pub(super) fn exp(&self, x: &Ball) -> Option<Ball> {
        if x.is_zero() {
            return Some(Ball::one());
        }
        // e^r − 1 ≤ 2r for r ≤ 1. Keep x below 2^56, so that exponents have room.
        let large = Bound::new(1 << 56, 0, true);
        if x.rad.top() > 0 || large.below(x.mid.bound(true)) {
            return None;
        }
        let (halvings, limbs, y) = self.halved(&x.mid, 1);
        let sum = self.series(&y, limbs, false);
        let wide = self.with(limbs);
        let units = Bound::new(80, -(limbs as i64), true);
        let mut out = Ball::from(Float::new(false, sum, -(limbs as i64))).wider(units);
        for _ in 0..halvings {
            out = wide.mul(&out, &out);
        }
        if x.mid.neg {
            out = self.recip(&out)?;
        }
        let spread = out.high().times(x.rad).times(Bound::new(2, 0, true));
        Some(self.round(out.mid, out.rad.plus(spread)))
    }
    /// Sine and cosine of an angle in radians.
    pub(super) fn sin_cos(&self, x: &Ball) -> Option<(Ball, Ball)> {
        if x.is_zero() {
            return Some((Ball::zero(), Ball::one()));
        }
        if x.rad.top() > 0 || x.mid.top() > DEEP as i64 {
            return None;
        }
        // Take off the nearest quarter turns. Any whole number of them would be right.
        let extra = x.mid.top().max(0) as usize + 1;
        let long = self.with(self.limbs + extra);
        let (mut quarter, mut rest) = (0, Ball::from(x.mid.clone()));
        if x.mid.top() > 0 {
            let half_pi = long.shift(&long.pi(), -1);
            let turns = long.div(&rest, &half_pi)?.mid.nearest();
            quarter = turns.mag.first().copied().unwrap_or(0) % 4;
            if turns.neg {
                quarter = (4 - quarter) % 4;
            }
            rest = long.sub(&rest, &long.mul(&turns.into(), &half_pi));
        }
        let (halvings, limbs, y) = self.halved(&rest.mid, 2);
        self.spend(cost(y.len(), y.len()));
        let mut square = mul_nat(&y, &y);
        shift_down(&mut square, limbs);
        let sum = self.series(&square, limbs, true);
        let wide = long.with(limbs);
        let units = Bound::new(80, -(limbs as i64), true);
        let sum = Ball::from(Float::new(false, sum, -(limbs as i64))).wider(units);
        // sin(a) = a · series, then cos(a) from it, then double the angle back.
        let mut s = wide.mul(&wide.shift(&rest.mid.clone().into(), -halvings), &sum);
        let mut c = wide.sqrt(&wide.sub(&Ball::one(), &wide.mul(&s, &s)))?;
        for _ in 0..halvings {
            s = wide.shift(&wide.mul(&s, &c), 1);
            c = wide.sub(&wide.shift(&wide.mul(&c, &c), 1), &Ball::one());
        }
        let (s, c) = match quarter {
            0 => (s, c),
            1 => (c, s.neg()),
            2 => (s.neg(), c.neg()),
            _ => (c.neg(), s),
        };
        let done = |v: Ball| self.round(v.mid, v.rad.plus(rest.rad).plus(x.rad));
        Some((done(s), done(c)))
    }
    /// The precisions for refining a start of 34 digits, which triples at each step.
    fn steps(&self) -> impl Iterator<Item = usize> {
        let mut steps = vec![self.limbs];
        while let Some(&last) = steps.last().filter(|&&n| n > 9) {
            steps.push(last / 3 + 2);
        }
        steps.into_iter().rev()
    }
    /// The logarithm of a positive number.
    pub(super) fn ln(&self, x: &Ball) -> Option<Ball> {
        let low = Some(x.low()).filter(|low| low.m != 0 && !x.mid.neg)?;
        let mid = Ball::from(x.mid.clone());
        let mut y = Ball::from(Float::new(false, Nat::new(), 0));
        let start = x.mid.to_dec().and_then(Dec::ln).ok()?;
        y = self.add(&y, &self.decimal(&start.to_canonical_string())?);
        for limbs in self.steps() {
            let wide = self.shorter(limbs);
            y = wide.start(&y);
            let e = wide.exp(&y)?;
            let part = wide.div(&wide.sub(&mid, &e), &wide.add(&mid, &e))?;
            // ln(x) − y = 2·atanh(part), and that is 2·part to within |part|³.
            let gap = part.high();
            if gap.top() >= 0 {
                return None;
            }
            y = wide
                .add(&y, &wide.shift(&part, 1))
                .wider(gap.times(gap).times(gap));
        }
        Some(y.wider(x.rad.over(low)))
    }
    /// The angle of a point with a known positive x, in radians.
    fn right_angle(&self, x: &Ball, y: &Ball) -> Option<Ball> {
        let (a, b) = (Ball::from(x.mid.clone()), Ball::from(y.mid.clone()));
        let slope = match y.mid.top() > x.mid.top() {
            true => self.shorter(8).div(&a, &b)?,
            false => self.shorter(8).div(&b, &a)?,
        };
        let slope = slope.mid.to_dec().unwrap_or(Dec::ZERO);
        let mut start = slope.atan(AngleUnit::Rad).ok()?;
        if y.mid.top() > x.mid.top() {
            let quarter = if y.mid.neg { Dec::PI.neg() } else { Dec::PI };
            start = quarter.mul(Dec::HALF).and_then(|q| q.sub(start)).ok()?;
        }
        let mut angle = self.decimal(&start.to_canonical_string())?;
        for limbs in self.steps() {
            let wide = self.shorter(limbs);
            angle = wide.start(&angle);
            let (s, c) = wide.sin_cos(&angle)?;
            let along = wide.add(&wide.mul(&a, &c), &wide.mul(&b, &s));
            let across = wide.sub(&wide.mul(&b, &c), &wide.mul(&a, &s));
            // What is left is atan(part), and that is part to within |part|³.
            let part = wide.div(&across, &along)?;
            let gap = part.high();
            if along.mid.neg || gap.top() >= 0 {
                return None;
            }
            angle = wide.add(&angle, &part).wider(gap.times(gap).times(gap));
        }
        // Moving (x, y) by (dx, dy), at most half the way to 0, turns it by no more than
        // 2·|x·dy − y·dx| over the square of its distance.
        let (wide, tall) = (x.mid.bound(false), y.mid.bound(false));
        let far = if wide.below(tall) { tall } else { wide };
        let moved = x.rad.plus(y.rad).times(Bound::new(2, 0, true));
        if !moved.below(far) {
            return None;
        }
        let across = x.mid.bound(true).times(y.rad);
        let across = across.plus(y.mid.bound(true).times(x.rad));
        let twice = across.times(Bound::new(2, 0, true));
        Some(angle.wider(twice.over(far).over(far)))
    }
    fn length(&self, x: &Ball, y: &Ball) -> Option<Ball> {
        if y.is_zero() {
            return Some(x.clone().abs());
        }
        if x.is_zero() {
            return Some(y.clone().abs());
        }
        self.sqrt(&self.add(&self.mul(x, x), &self.mul(y, y)))
    }
}

/// The three precisions, in limbs of 9.6 digits.
const FIRST: usize = 10;
const DEEP: usize = 1160;
pub(super) const PRECISIONS: [usize; 3] = [FIRST, 129, DEEP];

/// A complex number. The functions below want a point whose side of the cut is known.
#[derive(Clone)]
pub(super) struct Point {
    pub(super) re: Ball,
    pub(super) im: Ball,
}
impl Point {
    /// Both parts are below 2^bits.
    fn bits(&self) -> i64 {
        self.re.high().bits().max(self.im.high().bits())
    }
    pub(super) fn is_zero(&self) -> bool {
        self.re.is_zero() && self.im.is_zero()
    }
    /// The same number as an earlier line gave it, in decimals of 34 digits.
    pub(super) fn rounded(self) -> Self {
        // 2^20 / 2^128 is 3.1e−33, a few units in the 34th digit, since such an answer went
        // through several rounded steps. They mixed the errors of both parts, so each is as
        // uncertain as the larger one, unless it is far too small to be made of such errors.
        let (size, share) = (self.bits(), Bound::new(1 << 20, -4, true));
        let [re, im] = [self.re, self.im].map(|x| {
            let mixed = x.mid.bits() > size - 100;
            let of = if mixed {
                Bound::new(1, 0, true).scaled(size)
            } else {
                x.mid.bound(true)
            };
            x.wider(share.times(of))
        });
        Self { re, im }
    }
    pub(super) fn real(re: Ball) -> Self {
        Self {
            re,
            im: Ball::zero(),
        }
    }
    pub(super) fn neg(self) -> Self {
        Self {
            re: self.re.neg(),
            im: self.im.neg(),
        }
    }
    pub(super) fn conj(self) -> Self {
        Self {
            re: self.re,
            im: self.im.neg(),
        }
    }
}
impl Wide {
    pub(super) fn plus(&self, a: &Point, b: &Point) -> Point {
        Point {
            re: self.add(&a.re, &b.re),
            im: self.add(&a.im, &b.im),
        }
    }
    pub(super) fn times(&self, a: &Point, b: &Point) -> Point {
        Point {
            re: self.sub(&self.mul(&a.re, &b.re), &self.mul(&a.im, &b.im)),
            im: self.add(&self.mul(&a.re, &b.im), &self.mul(&a.im, &b.re)),
        }
    }
    fn scaled(&self, a: &Point, by: &Ball) -> Point {
        Point {
            re: self.mul(&a.re, by),
            im: self.mul(&a.im, by),
        }
    }
    pub(super) fn ratio(&self, a: &Point, b: &Point) -> Option<Point> {
        if b.im.is_zero() {
            return Some(self.scaled(a, &self.recip(&b.re)?));
        }
        let square = self.add(&self.mul(&b.re, &b.re), &self.mul(&b.im, &b.im));
        Some(self.scaled(&self.times(a, &b.clone().conj()), &self.recip(&square)?))
    }
    pub(super) fn size(&self, z: &Point) -> Option<Ball> {
        self.length(&z.re, &z.im)
    }
    /// The angle in this unit, above −half a turn and up to half a turn.
    pub(super) fn direction(&self, z: &Point, unit: AngleUnit) -> Option<Ball> {
        let half = match unit {
            AngleUnit::Deg => 180,
            AngleUnit::Grad => 200,
            AngleUnit::Rad => return self.angle(z),
        };
        let half = Ball::from(Float::small(half));
        if z.im.is_zero() && z.re.is_negative() {
            return Some(half);
        }
        self.div(&self.mul(&self.angle(z)?, &half), &self.pi())
    }
    fn angle(&self, z: &Point) -> Option<Ball> {
        if z.im.is_zero() {
            return match (z.re.is_negative(), z.re.settled()) {
                (true, _) => Some(self.pi()),
                (false, true) => Some(Ball::zero()),
                _ => None,
            };
        }
        let down = z.im.mid.neg;
        let half_pi = self.shift(&self.pi(), -1);
        if z.re.low().m == 0 {
            // x may be on either side of 0, so turn the point by a quarter first.
            z.im.settled().then_some(())?;
            let (x, y) = if down {
                (z.im.clone().neg(), z.re.clone())
            } else {
                (z.im.clone(), z.re.clone().neg())
            };
            let turn = if down { half_pi.neg() } else { half_pi };
            return Some(self.add(&turn, &self.right_angle(&x, &y)?));
        }
        if !z.re.mid.neg {
            return self.right_angle(&z.re, &z.im);
        }
        z.im.settled().then_some(())?;
        let back = self.right_angle(&z.re.clone().neg(), &z.im.clone().neg())?;
        let turn = self.pi();
        Some(self.add(&if down { turn.neg() } else { turn }, &back))
    }
    pub(super) fn root(&self, z: &Point) -> Option<Point> {
        if z.im.is_zero() {
            z.re.settled().then_some(())?;
            let root = self.sqrt(&z.re.clone().abs())?;
            return Some(match z.re.is_negative() {
                true => Point {
                    re: Ball::zero(),
                    im: root,
                },
                false => Point::real(root),
            });
        }
        let left = z.re.is_negative();
        let part = if left {
            z.re.clone().neg()
        } else {
            z.re.clone()
        };
        let large = self.shift(&self.add(&self.size(z)?, &part), -1);
        let large = self.sqrt(&large)?;
        let small = self.shift(&self.div(&z.im, &large)?, -1);
        if !left {
            return Some(Point {
                re: large,
                im: small,
            });
        }
        z.im.settled().then_some(())?;
        let down = z.im.mid.neg;
        Some(Point {
            re: if down { small.neg() } else { small },
            im: if down { large.neg() } else { large },
        })
    }
    pub(super) fn log(&self, z: &Point) -> Option<Point> {
        Some(Point {
            re: self.ln(&self.size(z)?)?,
            im: self.angle(z)?,
        })
    }
    pub(super) fn power_of_e(&self, z: &Point) -> Option<Point> {
        let (s, c) = self.sin_cos(&z.im)?;
        Some(self.scaled(&Point { re: c, im: s }, &self.exp(&z.re)?))
    }
    pub(super) fn whole_power(&self, z: &Point, n: i64) -> Option<Point> {
        let one = Point::real(Ball::one());
        let mut base = if n < 0 {
            self.ratio(&one, z)?
        } else {
            z.clone()
        };
        let (mut power, mut out) = (n.unsigned_abs(), one);
        while power > 0 {
            if power & 1 != 0 {
                out = self.times(&out, &base);
            }
            power >>= 1;
            if power > 0 {
                base = self.times(&base, &base);
            }
            self.may_go_on().then_some(())?;
        }
        Some(out)
    }
    /// The angle in radians of an angle in this unit.
    pub(super) fn radians(&self, angle: &Ball, unit: AngleUnit) -> Option<Ball> {
        let half = match unit {
            AngleUnit::Rad => return Some(angle.clone()),
            AngleUnit::Deg => 180,
            AngleUnit::Grad => 200,
        };
        self.div(&self.mul(angle, &self.pi()), &Float::small(half).into())
    }
    /// Sine, cosine or tangent of an angle in radians.
    pub(super) fn wave(&self, name: &str, z: &Point) -> Option<Point> {
        let (s, c) = self.sin_cos(&z.re)?;
        if z.im.is_zero() {
            return Some(Point::real(match name {
                "SIN" => s,
                "COS" => c,
                _ => self.div(&s, &c)?,
            }));
        }
        // tan(x ± iy) is ±i to within 4·e^(−2y).
        let end = Bound::new(1 << 40, 0, true);
        if name == "TAN" && end.below(z.im.low()) {
            let least = Bound::new(1, 2 * OUTSIDE, true);
            let i = if z.im.mid.neg {
                Ball::one().neg()
            } else {
                Ball::one()
            };
            return Some(Point {
                re: Ball::zero().wider(least),
                im: i.wider(least),
            });
        }
        let up = self.exp(&z.im)?;
        let down = self.recip(&up)?;
        let ch = self.shift(&self.add(&up, &down), -1);
        let sh = self.shift(&self.sub(&up, &down), -1);
        Some(match name {
            "SIN" => Point {
                re: self.mul(&s, &ch),
                im: self.mul(&c, &sh),
            },
            "COS" => Point {
                re: self.mul(&c, &ch),
                im: self.mul(&s, &sh).neg(),
            },
            // tan(x + iy) = (sin x · cos x + i · sinh y · cosh y) / (cos²x + sinh²y)
            _ => {
                let size = self.add(&self.mul(&c, &c), &self.mul(&sh, &sh));
                let top = Point {
                    re: self.mul(&s, &c),
                    im: self.mul(&sh, &ch),
                };
                self.scaled(&top, &self.recip(&size)?)
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Worked out with mpmath 1.4 at 420 digits and cut after 320.
    const KNOWN: [(&str, &str); 7] = [
        ("pi", "3.1415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679821480865132823066470938446095505822317253594081284811174502841027019385211055596446229489549303819644288109756659334461284756482337867831652712019091456485669234603486104543266482133936072602491412737245870066063155882"),
        ("exp", "0.0000043732680098504336637832054821456250701384867730441193578809237051570420186716265810139460035679950009359803428176187847516446917686398483423932847179814079630204179523969045551623161291881371945145432394676627361739078394880188116729039946431685312419754950426885033609044502633070936401827941513176350435474036729125498"),
        ("ln", "-6.6974943534989409806931449280378178528166738807735194013738813145919875134785638655974166722424725226526030336683783046577630758246224891693733783723296961478077797171039481404529982489727244025787420390767180600713512560996970303646786393442981330980596922185677305970317594170396064009815384227895925032047542324007578"),
        ("sqrt", "314.26968052931864079255398820134860138151157325741529973783862043296965968858278566651607134378989887023311480207822240108791142869142136396498098494136630636361032609170039786589654112844883158421154984940064221404500081801370939531199879489774224449973458122513978703964038651585134135735628709593898632373919196805256"),
        ("sin", "0.33578249337833909995322598475016675429143189097693724697812833410471332540418939149393268068941562844119651016181604588997552544014611656689840457862510491151722045667722336477773489766963934980784944662601730057020562626405376930200357189134736316501425388494733962678276643689557654714556405591780360183042236731823629"),
        ("cos", "0.94193955068285866010574816964718342114618623961405736456448062025481242779767799677913924536763644255278704008687096670165422339495974767522703016168677073464476763971762704356945952170380639871472384688359288508598813014712783381451638659994865833039909842285604573634040606781839118556617892130836966017988684918926931"),
        ("angle", "2.2073045425828476782604521458037598821573512029621929682146666091445848561661398163751557701371865916164098025163512209401199347245911158315654866288796649275916562900363170643010052457253634563583599465328711311008605080705381261618032982125360139980159453913096113744592629461520990923498459820951951720745517023973145"),
    ];
    fn kernel(wide: &Wide, name: &str) -> Ball {
        let number = |text| wide.decimal(text).unwrap();
        match name {
            "pi" => wide.pi(),
            "exp" => wide.exp(&number("-12.34")).unwrap(),
            "ln" => wide.ln(&number("0.001234")).unwrap(),
            "sqrt" => wide.sqrt(&number("98765.4321")).unwrap(),
            "sin" => wide.sin_cos(&number("1000000.7")).unwrap().0,
            "cos" => wide.sin_cos(&number("1000000.7")).unwrap().1,
            _ => {
                let (re, im) = (number("-1.7"), number("2.3"));
                wide.angle(&Point { re, im }).unwrap()
            }
        }
    }
    #[test]
    fn every_kernel_holds_the_true_value_at_every_precision() {
        let judge = Wide::new(60);
        for (name, digits) in KNOWN {
            let known = judge.decimal(digits).unwrap();
            for limbs in [4, 5, 10, 21, 32] {
                let ball = kernel(&Wide::new(limbs), name);
                let gap = judge.sub(&ball.mid.clone().into(), &known).high();
                assert!(gap.below(ball.rad), "{name} with {limbs} limbs");
                // At most two limbs lost, about 19 digits.
                let size = known.mid.top() - ball.rad.top();
                assert!(size >= limbs as i64 - 2, "{name}: {size} of {limbs} limbs");
            }
        }
    }
    /// The two longest precisions agree with each other and with an identity.
    #[test]
    fn long_steps_undo_each_other() {
        for limbs in [129, DEEP] {
            let wide = Wide::new(limbs);
            let x = wide.decimal("1234.5678").unwrap();
            let back = wide.exp(&wide.ln(&x).unwrap()).unwrap();
            let (s, c) = wide.sin_cos(&x).unwrap();
            let one = wide.add(&wide.mul(&s, &s), &wide.mul(&c, &c));
            for left in [wide.sub(&back, &x), wide.sub(&one, &Ball::one())] {
                assert!(!left.settled() && left.high().top() < 6 - limbs as i64);
            }
        }
    }
    /// 1E-400 is not 0 for a run with 129 limbs, but it can't be told from 0 beside
    /// 1E9000. Only sizes that are close enough let such a number count as 0.
    #[test]
    fn a_number_counts_as_zero_only_beside_near_sizes() {
        let wide = Wide::new(129);
        let ball = |text: &str| wide.decimal(text).unwrap();
        let nothing = |large: &str, small: &str| {
            let (large, small) = (ball(large), ball(small));
            let left = wide.sub(&wide.mul(&large, &wide.pi()), &wide.mul(&wide.pi(), &large));
            let left = left.wider(small.high().times(Bound::new(1, -129, true)));
            assert!(!left.settled());
            wide.is_nothing(&left, Span::NONE.with(&large).with(&small), false)
        };
        assert!(nothing("1", "1"));
        assert!(nothing("1E40", "1E-40"));
        assert!(!nothing("1", "1E-300"));
        assert!(!nothing("1E300", "1"));
    }
    #[test]
    fn a_line_can_only_spend_so_much() {
        let wide = Wide::new(129);
        wide.shared.work.set(WORK / 100);
        let mut x = wide.decimal("1.1").unwrap();
        let mut steps = 0;
        while wide.may_go_on() && steps < 10_000 {
            // The steps inside a function draw on the same amount.
            x = wide.exp(&wide.ln(&x).unwrap()).unwrap();
            steps += 1;
        }
        assert!((2..1000).contains(&steps), "{steps}");
    }
}

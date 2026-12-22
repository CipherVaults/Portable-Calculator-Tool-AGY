//! Re-decide a discrete quantile at the jump next to a bisection result.
//!
//! The bisection in `distribution.rs` compares `p` with binary64 tails that
//! carry a few units of rounding, so it can land one step away from the
//! quantile when `p` sits on (or within rounding of) a CDF jump. Here the
//! defining inequality is decided again for the candidate and its neighbour.
//!
//! Each binary64 input is read as the shortest decimal that rounds to it, the
//! number a person typed (`0.4` is 4/10, not the nearest binary fraction).
//! Binomial, geometric and hypergeometric jumps are decided with exact integer
//! arithmetic inside a work budget. Otherwise a double-double evaluation
//! (about 31 significant digits) decides, and a difference within its error
//! bound counts as equality, which keeps the lower, left-continuous answer.
//! When neither route applies the bisection result is returned unchanged.
use super::distribution::Family;
use core::cmp::Ordering;

/// Exact work allowed per tail evaluation, measured as terms × digits.
const EXACT_BUDGET: f64 = 2.0e8;

// ------------------------------------------------------------------ decimal input

/// `v = digits / 10^scale`: the shortest round-trip decimal of `v`, or, when
/// `v` lies exactly halfway between two shortest decimals, `v` itself (one
/// digit longer). Rust rounds such ties up and JavaScript and Python to even,
/// so the typed number is ambiguous there; the exact value is not.
pub(super) fn decimal_of(v: f64) -> Option<(u64, u32)> {
    let (digits, scale) = shortest_of(v)?;
    if !equals_decimal(v, digits, scale) {
        for tie in [
            digits.checked_mul(10)?.checked_sub(5)?,
            digits.checked_mul(10)?.checked_add(5)?,
        ] {
            if scale < 400 && equals_decimal(v, tie, scale + 1) {
                return Some((tie, scale + 1));
            }
        }
    }
    Some((digits, scale))
}

/// `v = digits / 10^scale` for the shortest round-trip decimal Rust prints.
fn shortest_of(v: f64) -> Option<(u64, u32)> {
    if !(v.is_finite() && v > 0.0) {
        return None;
    }
    let text = format!("{v:e}");
    let (mantissa, exponent) = text.split_once('e')?;
    let exponent: i64 = exponent.parse().ok()?;
    let (int, frac) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let digits: u64 = format!("{int}{frac}").parse().ok()?;
    let scale = frac.len() as i64 - exponent;
    if !(0..=400).contains(&scale) {
        return None;
    }
    Some((digits, scale as u32))
}

/// True when the shortest decimal of `v` is exactly its binary64 value, as
/// for 0.5 or 0.375 (but not 0.1). Then the decimal and binary readings agree.
pub(super) fn decimal_is_exact(v: f64) -> bool {
    let Some((digits, scale)) = shortest_of(v) else {
        return v == 0.0 || v == 1.0;
    };
    equals_decimal(v, digits, scale)
}

/// `v == digits / 10^scale` exactly (`v` finite and positive).
fn equals_decimal(v: f64, digits: u64, scale: u32) -> bool {
    // v = m * 2^e exactly; compare digits * 2^-e with m * 10^scale.
    let bits = v.to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i64;
    let mantissa = if exponent == 0 {
        (bits & ((1 << 52) - 1)) << 1
    } else {
        (bits & ((1 << 52) - 1)) | (1 << 52)
    };
    let e = exponent.max(1) - 1075; // v = mantissa * 2^e
    let mut lhs = Big::from_u64(digits);
    let mut rhs = Big::from_u64(mantissa);
    rhs = rhs.mul(&Big::pow10(scale));
    if e < 0 {
        for _ in 0..(-e) {
            lhs.mul_u32(2);
        }
    } else {
        for _ in 0..e {
            rhs.mul_u32(2);
        }
    }
    lhs == rhs
}

// ------------------------------------------------------------------ big integers

/// Unsigned integer, little-endian base 2^32 limbs, no leading zero limbs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Big(Vec<u32>);

impl Big {
    pub(super) fn from_u64(v: u64) -> Self {
        let mut b = Big(vec![v as u32, (v >> 32) as u32]);
        b.trim();
        b
    }
    fn one() -> Self {
        Big(vec![1])
    }
    fn trim(&mut self) {
        while self.0.last() == Some(&0) {
            self.0.pop();
        }
    }
    fn mul_u64(&mut self, m: u64) {
        let (lo, hi) = (m & 0xffff_ffff, m >> 32);
        if hi == 0 {
            self.mul_u32(lo as u32);
        } else {
            let mut high = self.clone();
            high.mul_u32(hi as u32);
            self.mul_u32(lo as u32);
            high.0.insert(0, 0);
            *self = self.add(&high);
        }
    }
    pub(super) fn mul_u32(&mut self, m: u32) {
        let mut carry: u64 = 0;
        for limb in &mut self.0 {
            let t = u64::from(*limb) * u64::from(m) + carry;
            *limb = t as u32;
            carry = t >> 32;
        }
        if carry > 0 {
            self.0.push(carry as u32);
        }
        self.trim();
    }
    /// Exact division by `d`; `None` if a remainder is left.
    fn div_exact(&mut self, d: u64) -> Option<()> {
        if d == 0 {
            return None;
        }
        let mut rem: u128 = 0;
        for limb in self.0.iter_mut().rev() {
            let cur = (rem << 32) | u128::from(*limb);
            *limb = (cur / u128::from(d)) as u32;
            rem = cur % u128::from(d);
        }
        self.trim();
        (rem == 0).then_some(())
    }
    pub(super) fn add(&self, other: &Big) -> Big {
        let n = self.0.len().max(other.0.len());
        let mut out = Vec::with_capacity(n + 1);
        let mut carry = 0u64;
        for i in 0..n {
            let a = u64::from(self.0.get(i).copied().unwrap_or(0));
            let b = u64::from(other.0.get(i).copied().unwrap_or(0));
            let t = a + b + carry;
            out.push(t as u32);
            carry = t >> 32;
        }
        if carry > 0 {
            out.push(carry as u32);
        }
        let mut r = Big(out);
        r.trim();
        r
    }
    /// `self - other`, `None` if negative.
    fn sub(&self, other: &Big) -> Option<Big> {
        if self.cmp_big(other) == Ordering::Less {
            return None;
        }
        let mut out = Vec::with_capacity(self.0.len());
        let mut borrow = 0i64;
        for i in 0..self.0.len() {
            let a = i64::from(self.0[i]);
            let b = i64::from(other.0.get(i).copied().unwrap_or(0));
            let mut t = a - b - borrow;
            borrow = 0;
            if t < 0 {
                t += 1 << 32;
                borrow = 1;
            }
            out.push(t as u32);
        }
        let mut r = Big(out);
        r.trim();
        Some(r)
    }
    pub(super) fn mul(&self, other: &Big) -> Big {
        if self.0.is_empty() || other.0.is_empty() {
            return Big(Vec::new());
        }
        let mut out = vec![0u32; self.0.len() + other.0.len()];
        for (i, &a) in self.0.iter().enumerate() {
            let mut carry = 0u64;
            for (j, &b) in other.0.iter().enumerate() {
                let t = u64::from(out[i + j]) + u64::from(a) * u64::from(b) + carry;
                out[i + j] = t as u32;
                carry = t >> 32;
            }
            let mut k = i + other.0.len();
            while carry > 0 {
                let t = u64::from(out[k]) + carry;
                out[k] = t as u32;
                carry = t >> 32;
                k += 1;
            }
        }
        let mut r = Big(out);
        r.trim();
        r
    }
    pub(super) fn pow10(k: u32) -> Big {
        let mut b = Big::one();
        let mut left = k;
        while left >= 9 {
            b.mul_u32(1_000_000_000);
            left -= 9;
        }
        for _ in 0..left {
            b.mul_u32(10);
        }
        b
    }
    fn pow_u64(base: u64, e: u32) -> Big {
        let mut b = Big::one();
        for _ in 0..e {
            b.mul_u64(base);
        }
        b
    }
    pub(super) fn cmp_big(&self, other: &Big) -> Ordering {
        if self.0.len() != other.0.len() {
            return self.0.len().cmp(&other.0.len());
        }
        for i in (0..self.0.len()).rev() {
            match self.0[i].cmp(&other.0[i]) {
                Ordering::Equal => {}
                o => return o,
            }
        }
        Ordering::Equal
    }
}

/// A probability target `num / 10^scale`.
#[derive(Clone)]
struct Target {
    num: Big,
    scale: u32,
}

impl Target {
    fn of(p: f64) -> Option<Self> {
        let (digits, scale) = decimal_of(p)?;
        Some(Target {
            num: Big::from_u64(digits),
            scale,
        })
    }
    /// `1 - self` (requires `self <= 1`).
    fn complement(&self) -> Option<Self> {
        Some(Target {
            num: Big::pow10(self.scale).sub(&self.num)?,
            scale: self.scale,
        })
    }
    fn to_dd(&self) -> Dd {
        // Digits of a binary64 decimal fit in u64; the complement may not, so
        // convert through the leading limbs.
        let mut v = Dd::ZERO;
        for &limb in self.num.0.iter().rev() {
            v = v.mul_f64(4_294_967_296.0).add(Dd::from(f64::from(limb)));
        }
        v.div(Dd::pow10(self.scale))
    }
}

/// Compare `count / total` with `t`.
fn compare_ratio(count: &Big, total: &Big, t: &Target) -> Ordering {
    let mut lhs = count.clone();
    lhs = lhs.mul(&Big::pow10(t.scale));
    let rhs = t.num.mul(total);
    lhs.cmp_big(&rhs)
}

// ------------------------------------------------------------------ exact lower tails

/// `(P[X <= k] * total, total)` as exact integers, or `None` outside the budget.
fn exact_lower(f: Family, k: i64) -> Option<(Big, Big)> {
    match f {
        Family::Binomial { n, p } => {
            let (a, scale) = decimal_of(p)?;
            if scale > 18 || k < 0 {
                return None;
            }
            let n64 = u64::from(n);
            let d = 10u64.checked_pow(scale)?;
            let c = d.checked_sub(a)?;
            if c == 0 || a == 0 {
                return None;
            }
            let nf = f64::from(n);
            if nf * nf * f64::from(scale.max(1)) > EXACT_BUDGET {
                return None;
            }
            let total = Big::pow_u64(d, n);
            let k = (k as u64).min(n64);
            if k == n64 {
                return Some((total.clone(), total));
            }
            if k < n64 - k {
                let mut term = Big::pow_u64(c, n);
                let mut sum = term.clone();
                for j in 0..k {
                    term.mul_u64(a);
                    term.mul_u64(n64 - j);
                    term.div_exact(c)?;
                    term.div_exact(j + 1)?;
                    sum = sum.add(&term);
                }
                Some((sum, total))
            } else {
                let mut term = Big::pow_u64(a, n);
                let mut upper = term.clone();
                let mut j = n64;
                while j > k + 1 {
                    term.mul_u64(c);
                    term.mul_u64(j);
                    term.div_exact(a)?;
                    term.div_exact(n64 - j + 1)?;
                    upper = upper.add(&term);
                    j -= 1;
                }
                Some((total.sub(&upper)?, total))
            }
        }
        Family::Geometric { p } => {
            let (a, scale) = decimal_of(p)?;
            if scale > 18 {
                return None;
            }
            let d = 10u64.checked_pow(scale)?;
            let c = d.checked_sub(a)?;
            if k < 1 {
                return Some((Big(Vec::new()), Big::one()));
            }
            let kf = k as f64;
            if kf * kf * f64::from(scale.max(1)) > EXACT_BUDGET || k > u32::MAX as i64 {
                return None;
            }
            let total = Big::pow_u64(d, k as u32);
            let failures = Big::pow_u64(c, k as u32);
            Some((total.sub(&failures)?, total))
        }
        Family::Hypergeometric {
            population,
            successes,
            draws,
        } => {
            let (big_n, big_k, n) = (
                u64::from(population),
                u64::from(successes),
                u64::from(draws),
            );
            let lo = n.saturating_sub(big_n - big_k) as i64;
            let hi = n.min(big_k) as i64;
            let choose = |m: u64, r: u64| -> Option<Big> {
                let mut c = Big::one();
                for i in 0..r {
                    c.mul_u64(m - i);
                    c.div_exact(i + 1)?;
                }
                Some(c)
            };
            let total = choose(big_n, n)?;
            if k < lo {
                return Some((Big(Vec::new()), total));
            }
            if k >= hi {
                return Some((total.clone(), total));
            }
            let mut sum = Big(Vec::new());
            for j in lo..=k {
                let j = j as u64;
                sum = sum.add(&choose(big_k, j)?.mul(&choose(big_n - big_k, n - j)?));
            }
            Some((sum, total))
        }
        _ => None,
    }
}

// ------------------------------------------------------------------ double-double

#[derive(Clone, Copy, Debug)]
struct Dd {
    hi: f64,
    lo: f64,
}

fn two_sum(a: f64, b: f64) -> (f64, f64) {
    let s = a + b;
    let bb = s - a;
    (s, (a - (s - bb)) + (b - bb))
}

impl Dd {
    const ZERO: Dd = Dd { hi: 0.0, lo: 0.0 };
    fn from(v: f64) -> Dd {
        Dd { hi: v, lo: 0.0 }
    }
    fn add(self, o: Dd) -> Dd {
        let (s, e) = two_sum(self.hi, o.hi);
        let (t, f) = two_sum(self.lo, o.lo);
        let (s, e) = two_sum(s, e + t);
        let (hi, lo) = two_sum(s, e + f);
        Dd { hi, lo }
    }
    fn neg(self) -> Dd {
        Dd {
            hi: -self.hi,
            lo: -self.lo,
        }
    }
    fn sub(self, o: Dd) -> Dd {
        self.add(o.neg())
    }
    fn mul(self, o: Dd) -> Dd {
        let p = self.hi * o.hi;
        let e = libm::fma(self.hi, o.hi, -p) + (self.hi * o.lo + self.lo * o.hi);
        let (hi, lo) = two_sum(p, e);
        Dd { hi, lo }
    }
    fn mul_f64(self, m: f64) -> Dd {
        self.mul(Dd::from(m))
    }
    fn div(self, o: Dd) -> Dd {
        let q1 = self.hi / o.hi;
        let r = self.sub(o.mul_f64(q1));
        let q2 = r.hi / o.hi;
        let r = r.sub(o.mul_f64(q2));
        let q3 = r.hi / o.hi;
        let (hi, lo) = two_sum(q1, q2);
        Dd { hi, lo }.add(Dd::from(q3))
    }
    fn pow10(k: u32) -> Dd {
        let mut v = Dd::from(1.0);
        for _ in 0..k {
            v = v.mul_f64(10.0);
        }
        v
    }
    fn of_decimal(v: f64) -> Option<Dd> {
        let (digits, scale) = decimal_of(v)?;
        let hi = (digits >> 32) as f64 * 4_294_967_296.0;
        let lo = (digits & 0xffff_ffff) as f64;
        Some(Dd::from(hi).add(Dd::from(lo)).div(Dd::pow10(scale)))
    }
}

/// `m * 2^e` with `|m.hi|` in `[0.5, 1)`, so long products neither overflow nor underflow.
#[derive(Clone, Copy, Debug)]
struct Xd {
    m: Dd,
    e: i64,
}

impl Xd {
    const ZERO: Xd = Xd { m: Dd::ZERO, e: 0 };
    fn norm(m: Dd, e: i64) -> Xd {
        if m.hi == 0.0 {
            return Xd::ZERO;
        }
        let (_, ex) = libm::frexp(m.hi);
        Xd {
            m: Dd {
                hi: libm::scalbn(m.hi, -ex),
                lo: libm::scalbn(m.lo, -ex),
            },
            e: e + i64::from(ex),
        }
    }
    fn of(d: Dd) -> Xd {
        Xd::norm(d, 0)
    }
    fn mul(self, o: Xd) -> Xd {
        Xd::norm(self.m.mul(o.m), self.e + o.e)
    }
    fn mul_dd(self, o: Dd) -> Xd {
        self.mul(Xd::of(o))
    }
    fn div_dd(self, o: Dd) -> Xd {
        let d = Xd::of(o);
        Xd::norm(self.m.div(d.m), self.e - d.e)
    }
    fn add(self, o: Xd) -> Xd {
        if self.m.hi == 0.0 {
            return o;
        }
        if o.m.hi == 0.0 {
            return self;
        }
        let (big, small) = if self.e >= o.e { (self, o) } else { (o, self) };
        let shift = big.e - small.e;
        if shift > 140 {
            return big;
        }
        let s = Dd {
            hi: libm::scalbn(small.m.hi, -(shift as i32)),
            lo: libm::scalbn(small.m.lo, -(shift as i32)),
        };
        Xd::norm(big.m.add(s), big.e)
    }
    fn pow(self, mut n: u64) -> Xd {
        let mut base = self;
        let mut acc = Xd::of(Dd::from(1.0));
        while n > 0 {
            if n & 1 == 1 {
                acc = acc.mul(base);
            }
            base = base.mul(base);
            n >>= 1;
        }
        acc
    }
    /// Compare with a plain double-double value; `None` when they agree within `rel`.
    fn cmp_dd(self, o: Dd, rel: f64) -> Option<Ordering> {
        let ov = Xd::of(o);
        let diff = self.add(Xd {
            m: ov.m.neg(),
            e: ov.e,
        });
        let scale = self.e.max(ov.e);
        if diff.m.hi == 0.0 {
            return Some(Ordering::Equal);
        }
        // |diff| relative to the larger operand.
        let rel_diff = libm::scalbn(diff.m.hi.abs(), (diff.e - scale).clamp(-1100, 0) as i32);
        if rel_diff <= rel {
            None
        } else if diff.m.hi > 0.0 {
            Some(Ordering::Greater)
        } else {
            Some(Ordering::Less)
        }
    }
}

/// `exp(-x)` for `x >= 0` in extended double-double.
fn exp_neg(x: Dd) -> Xd {
    const LN2: Dd = Dd {
        hi: core::f64::consts::LN_2,
        lo: 2.319_046_813_846_299_6e-17,
    };
    let m = libm::round(x.hi / LN2.hi);
    let r = x.sub(LN2.mul_f64(m)); // exp(-x) = 2^-m exp(-r), |r| <= 0.35
    let mut term = Dd::from(1.0);
    let mut sum = Dd::from(1.0);
    for i in 1..60 {
        term = term.mul(r.neg()).div(Dd::from(f64::from(i)));
        sum = sum.add(term);
        if term.hi.abs() < 1e-36 {
            break;
        }
    }
    Xd::norm(sum, -(m as i64))
}

/// `(P[X <= k], P[X > k], relative error bound)` in extended double-double.
fn dd_tails(f: Family, k: i64) -> Option<(Xd, Xd, f64)> {
    const U: f64 = 1.3e-32; // a few units of the double-double rounding
    match f {
        Family::Binomial { n, p } => {
            let pd = Dd::of_decimal(p)?;
            let qd = Dd::from(1.0).sub(pd);
            if k < 0 {
                return Some((Xd::ZERO, Xd::of(Dd::from(1.0)), 0.0));
            }
            if k >= i64::from(n) {
                return Some((Xd::of(Dd::from(1.0)), Xd::ZERO, 0.0));
            }
            let ratio = pd.div(qd);
            let mut term = Xd::of(qd).pow(u64::from(n));
            let (mut lower, mut upper) = (Xd::ZERO, Xd::ZERO);
            for j in 0..=n {
                if i64::from(j) <= k {
                    lower = lower.add(term);
                } else {
                    upper = upper.add(term);
                }
                if j < n {
                    term = term
                        .mul_dd(ratio)
                        .mul_dd(Dd::from(f64::from(n - j)))
                        .div_dd(Dd::from(f64::from(j + 1)));
                }
            }
            Some((lower, upper, (f64::from(n) + 80.0) * 8.0 * U))
        }
        Family::Poisson { lambda } => {
            if k < 0 {
                return Some((Xd::ZERO, Xd::of(Dd::from(1.0)), 0.0));
            }
            let ld = if lambda == 0.0 {
                return Some((Xd::of(Dd::from(1.0)), Xd::ZERO, 0.0));
            } else {
                Dd::of_decimal(lambda)?
            };
            let mut term = exp_neg(ld);
            let (mut lower, mut upper) = (Xd::ZERO, Xd::ZERO);
            let stop = lambda + 60.0 * libm::sqrt(lambda) + 200.0;
            let mut j: i64 = 0;
            let mut steps = 0.0;
            loop {
                if j <= k {
                    lower = lower.add(term);
                } else {
                    upper = upper.add(term);
                    if (j as f64) > stop {
                        break;
                    }
                }
                term = term.mul_dd(ld).div_dd(Dd::from(j as f64 + 1.0));
                j += 1;
                steps += 1.0;
                if steps > 400_000.0 {
                    return None;
                }
            }
            Some((
                lower,
                upper,
                (steps + 120.0) * 8.0 * U + (lambda + 1.0) * 4.0 * U,
            ))
        }
        Family::Geometric { p } => {
            let pd = Dd::of_decimal(p)?;
            let qd = Dd::from(1.0).sub(pd);
            if k < 1 {
                return Some((Xd::ZERO, Xd::of(Dd::from(1.0)), 0.0));
            }
            let upper = Xd::of(qd).pow(k as u64);
            let lower = Xd::of(Dd::from(1.0)).add(Xd {
                m: upper.m.neg(),
                e: upper.e,
            });
            Some((lower, upper, (128.0 + 64.0) * 8.0 * U))
        }
        _ => None,
    }
}

// ------------------------------------------------------------------ decisions

/// Decide `P[X <= k]` against the target `t` (Less / Equal / Greater).
/// A double-double tie within its error bound counts as Equal.
fn lower_cmp(f: Family, k: i64, t: &Target) -> Option<Ordering> {
    if let Some((count, total)) = exact_lower(f, k) {
        return Some(compare_ratio(&count, &total, t));
    }
    let (lower, upper, rel) = dd_tails(f, k)?;
    let td = t.to_dd();
    // Compare through the smaller tail so a tiny probability keeps its digits.
    let ord = if td.hi <= 0.5 {
        lower.cmp_dd(td, rel)
    } else {
        let tc = Dd::from(1.0).sub(td);
        upper.cmp_dd(tc, rel).map(Ordering::reverse)
    };
    Some(ord.unwrap_or(Ordering::Equal))
}

fn support(f: Family) -> Option<(i64, i64)> {
    match f {
        Family::Binomial { n, .. } => Some((0, i64::from(n))),
        Family::Poisson { .. } => Some((0, i64::MAX / 4)),
        Family::Geometric { .. } => Some((1, i64::MAX / 4)),
        Family::Hypergeometric {
            population,
            successes,
            draws,
        } => Some((
            i64::from(draws.saturating_sub(population - successes)),
            i64::from(draws.min(successes)),
        )),
        _ => None,
    }
}

/// Smallest support `k` with `P[X <= k] >= p`, starting from the bisection result.
pub(super) fn refine_lower(f: Family, candidate: f64, p: f64) -> f64 {
    let (Some(t), Some((lo, hi))) = (Target::of(p), support(f)) else {
        return candidate;
    };
    if !(candidate.is_finite() && candidate >= lo as f64 && candidate <= hi as f64) {
        return candidate;
    }
    let mut k = candidate as i64;
    for _ in 0..64 {
        match lower_cmp(f, k, &t) {
            None => return candidate,
            Some(Ordering::Less) => {
                if k >= hi {
                    break;
                }
                k += 1;
            }
            Some(_) => {
                if k > lo
                    && matches!(
                        lower_cmp(f, k - 1, &t),
                        Some(Ordering::Greater | Ordering::Equal)
                    )
                {
                    k -= 1;
                } else {
                    return k as f64;
                }
            }
        }
    }
    candidate
}

/// Largest support `k` with `P[X >= k] >= p`, starting from the bisection result.
pub(super) fn refine_upper(f: Family, candidate: f64, p: f64) -> f64 {
    let (Some(t), Some((lo, hi))) = (Target::of(p), support(f)) else {
        return candidate;
    };
    let Some(tc) = t.complement() else {
        return candidate;
    };
    if !(candidate.is_finite() && candidate >= lo as f64 && candidate <= hi as f64) {
        return candidate;
    }
    // P[X >= k] >= p  <=>  P[X <= k - 1] <= 1 - p.
    let holds = |k: i64| -> Option<bool> {
        if k <= lo {
            return Some(true);
        }
        lower_cmp(f, k - 1, &tc).map(|o| o != Ordering::Greater)
    };
    let mut k = candidate as i64;
    for _ in 0..64 {
        match holds(k) {
            None => return candidate,
            Some(false) => {
                if k <= lo {
                    break;
                }
                k -= 1;
            }
            Some(true) => {
                if k < hi && holds(k + 1) == Some(true) {
                    k += 1;
                } else {
                    return k as f64;
                }
            }
        }
    }
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortest_decimal_reading_recovers_typed_values() {
        assert_eq!(decimal_of(0.4), Some((4, 1)));
        assert_eq!(decimal_of(0.68256), Some((68256, 5)));
        assert_eq!(decimal_of(1e-300), Some((1, 300)));
        assert_eq!(decimal_of(0.1 + 0.2), Some((30000000000000004, 17)));
        assert!(decimal_is_exact(0.5) && decimal_is_exact(0.375) && decimal_is_exact(0.65625));
        assert!(!decimal_is_exact(0.1) && !decimal_is_exact(0.9));
        // 58753/262144 = 0.224124908447265625 sits halfway between the two
        // shortest decimals ...62 and ...63: read the exact value.
        assert_eq!(
            decimal_of(0.224_124_908_447_265_62),
            Some((224_124_908_447_265_625, 18))
        );
        assert_eq!(
            decimal_of(2.0_f64.powi(-25)),
            Some((298_023_223_876_953_125, 25))
        );
    }

    use crate::numerical::distribution::{evaluate, Probability, Query};

    fn quantile(f: Family, q: Query) -> f64 {
        match evaluate(f, q) {
            Ok(Probability::Finite { value }) => value,
            _ => f64::NAN,
        }
    }

    /// Expected answers: exact Fractions on the shortest decimals of the
    /// inputs (Python), and mpmath at 50 digits for exp(-1). Independent of PCT.
    #[test]
    fn discrete_quantiles_decide_jumps_on_the_typed_decimals() {
        let binomial = |n, p| Family::Binomial { n, p };
        let inv = |p| Query::Inverse { p };
        let up = |p| Query::InverseSurvival { p };
        // A binomial table value is the jump itself; its binary neighbours are not.
        assert_eq!(quantile(binomial(5, 0.4), inv(0.68256)), 2.0); // was 3
        assert_eq!(
            quantile(binomial(5, 0.4), inv(0.682_560_000_000_000_1)),
            3.0
        );
        assert_eq!(
            quantile(binomial(5, 0.4), inv(0.682_559_999_999_999_8)),
            2.0
        );
        assert_eq!(quantile(binomial(10, 0.3), inv(0.952_651_012_6)), 5.0); // was 6
        assert_eq!(
            quantile(binomial(100, 0.01), inv(0.735_761_978_922_956_4)),
            2.0
        );
        assert_eq!(quantile(binomial(1, 0.1), inv(0.9)), 0.0); // n = 1 used the binary table
        assert_eq!(quantile(binomial(5, 0.05), up(0.226_219_062_5)), 1.0);
        assert_eq!(quantile(binomial(5, 0.2), up(0.00672)), 4.0);
        // Codex's Windows review (22 Dec): the same answer under the decimal
        // and the exact-binary reading, checked with Python Fractions.
        assert_eq!(quantile(binomial(3, 0.7), inv(0.216)), 1.0); // was 2
        assert_eq!(
            quantile(binomial(3, 0.1), up(0.001_000_000_000_000_000_2)),
            2.0
        ); // was 3
        assert_eq!(quantile(binomial(10, 0.1), inv(0.736_098_929_1)), 1.0); // was 2
        assert_eq!(
            quantile(binomial(128, 0.1), inv(0.000_160_649_150_950_92)),
            3.0
        ); // was 2
           // Tie values (exactly between two shortest decimals) are read exactly,
           // so a dyadic jump typed at full precision is the jump itself.
        let tie = 0.224_124_908_447_265_62; // 58753/262144 = F(6) for n = 10, p = 3/4
        assert_eq!(quantile(binomial(10, 0.75), inv(tie)), 6.0);
        assert_eq!(quantile(binomial(10, 0.25), up(tie)), 4.0);
        assert_eq!(quantile(binomial(25, 0.5), inv(2.0_f64.powi(-25))), 0.0);
        assert_eq!(quantile(binomial(25, 0.5), up(2.0_f64.powi(-25))), 25.0);
        // Geometric jumps at (1-p)^k (S-04).
        let geometric = |p| Family::Geometric { p };
        assert_eq!(quantile(geometric(0.5), inv(0.875)), 3.0); // was 4
        assert_eq!(quantile(geometric(0.25), inv(0.578125)), 3.0);
        assert_eq!(quantile(geometric(0.25), inv(0.578_125_000_000_000_1)), 4.0);
        // 0.3678794411714423 is below exp(-1) = 0.36787944117144232..., so F(0) >= p.
        assert_eq!(
            quantile(
                Family::Poisson { lambda: 1.0 },
                inv(0.367_879_441_171_442_3)
            ),
            0.0
        );
        let cards = Family::Hypergeometric {
            population: 16,
            successes: 8,
            draws: 4,
        };
        // 0.03846153846153846 is below F(0) = 1/26.
        assert_eq!(quantile(cards, inv(0.038_461_538_461_538_46)), 0.0); // was 1
    }

    #[test]
    fn big_integer_arithmetic_is_exact() {
        let mut a = Big::pow_u64(6, 5); // 7776
        a.mul_u64(10_000_000_000_000_000_000u64);
        assert_eq!(a.div_exact(10_000_000_000_000_000_000u64), Some(()));
        assert_eq!(a, Big::from_u64(7776));
        assert_eq!(
            Big::pow10(20).sub(&Big::from_u64(1)).map(|b| b.0.len()),
            Some(3)
        );
    }
}

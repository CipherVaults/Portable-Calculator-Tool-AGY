// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Truncated multivariate Taylor polynomials ("jets") over exact rationals.
//!
//! A jet of order `p` in `n` variables stores the Taylor coefficients
//! `f_alpha / alpha!` for every multi-index `alpha` with `|alpha| <= p`.
//! Order 0 is plain evaluation, order 1 gives the gradient (sensitivities),
//! order 3 gives the second and third derivatives needed by the GUM
//! second-order (nonlinearity) term.
//!
//! Rational operations (`+ - * /`, integer powers) are exact. Transcendental
//! functions are evaluated with `calc_num` (34 significant digits, 63-digit
//! working precision) at the point and their derivatives are formed exactly
//! from those values; the jet is then marked inexact.

use crate::rational::Rat;
use calc_num::{AngleUnit, Dec, NumError};
use std::collections::HashMap;

/// Evaluation failures, mapped to stable codes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EvalError {
    Num(NumError),
    /// The derivative needed for propagation does not exist at this point.
    NotDifferentiable(&'static str),
}

impl EvalError {
    pub fn code(&self) -> &'static str {
        match self {
            EvalError::Num(e) => e.code(),
            EvalError::NotDifferentiable(_) => "not_differentiable_at_point",
        }
    }

    pub fn message(&self) -> String {
        match self {
            EvalError::Num(e) => e.message(),
            EvalError::NotDifferentiable(f) => {
                format!("{f} has no finite derivative at this point, so no sensitivity can be reported.")
            }
        }
    }
}

impl From<NumError> for EvalError {
    fn from(e: NumError) -> Self {
        EvalError::Num(e)
    }
}

/// Elementary functions understood by the model language (angles in radians).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Func {
    Sqrt,
    Exp,
    Ln,
    Log10,
    Sin,
    Cos,
    Tan,
    Asin,
    Acos,
    Atan,
    Sinh,
    Cosh,
    Tanh,
    Abs,
}

impl Func {
    pub fn from_name(name: &str) -> Option<Func> {
        Some(match name {
            "sqrt" => Func::Sqrt,
            "exp" => Func::Exp,
            "ln" => Func::Ln,
            "log10" => Func::Log10,
            "sin" => Func::Sin,
            "cos" => Func::Cos,
            "tan" => Func::Tan,
            "asin" => Func::Asin,
            "acos" => Func::Acos,
            "atan" => Func::Atan,
            "sinh" => Func::Sinh,
            "cosh" => Func::Cosh,
            "tanh" => Func::Tanh,
            "abs" => Func::Abs,
            _ => return None,
        })
    }

    pub fn name(self) -> &'static str {
        match self {
            Func::Sqrt => "sqrt",
            Func::Exp => "exp",
            Func::Ln => "ln",
            Func::Log10 => "log10",
            Func::Sin => "sin",
            Func::Cos => "cos",
            Func::Tan => "tan",
            Func::Asin => "asin",
            Func::Acos => "acos",
            Func::Atan => "atan",
            Func::Sinh => "sinh",
            Func::Cosh => "cosh",
            Func::Tanh => "tanh",
            Func::Abs => "abs",
        }
    }
}

fn dec_to_rat(d: Result<Dec, NumError>) -> Result<Rat, EvalError> {
    Ok(Rat::from_dec(d?))
}

fn int(v: i64) -> Rat {
    Rat::from_i64(v)
}

fn div(a: &Rat, b: &Rat) -> Result<Rat, EvalError> {
    a.div(b).ok_or(EvalError::Num(NumError::DivideByZero))
}

/// Value and derivatives `[g(v), g'(v), ..., g^(order)(v)]` (order <= 3), and whether they are exact.
pub fn derivatives(f: Func, v: &Rat, order: u8) -> Result<(Vec<Rat>, bool), EvalError> {
    let vd = v.to_dec()?;
    let need = order > 0;
    let zero = v.is_zero();
    let out: (Vec<Rat>, bool) = match f {
        Func::Sqrt => {
            if v.is_negative() {
                return Err(NumError::Domain(
                    "Square root is undefined for negative numbers.".to_string(),
                )
                .into());
            }
            if zero {
                if need {
                    return Err(EvalError::NotDifferentiable("sqrt"));
                }
                return Ok((vec![Rat::zero()], true));
            }
            let s = Rat::from_dec(v.sqrt_to_dec()?);
            let exact = s.mul(&s) == *v;
            let s3 = s.mul(&s).mul(&s);
            let s5 = s3.mul(&s).mul(&s);
            (
                vec![
                    s.clone(),
                    div(&int(1), &s.mul(&int(2)))?,
                    div(&int(-1), &s3.mul(&int(4)))?,
                    div(&int(3), &s5.mul(&int(8)))?,
                ],
                exact,
            )
        }
        Func::Exp => {
            let e = dec_to_rat(vd.exp())?;
            (vec![e.clone(), e.clone(), e.clone(), e], zero)
        }
        Func::Ln | Func::Log10 => {
            if !v.is_negative() && !zero {
                let (val, scale) = if f == Func::Ln {
                    (dec_to_rat(vd.ln())?, Rat::one())
                } else {
                    (dec_to_rat(vd.log10())?, Rat::from_dec(Dec::TEN.ln()?))
                };
                let d1 = div(&int(1), &v.mul(&scale))?;
                let d2 = div(&int(-1), &v.mul(v).mul(&scale))?;
                let d3 = div(&int(2), &v.mul(v).mul(v).mul(&scale))?;
                let at_one = *v == Rat::one();
                // ln has exact rational derivatives; log10's carry ln(10).
                let exact = if f == Func::Ln {
                    at_one
                } else {
                    at_one && !need
                };
                (vec![val, d1, d2, d3], exact)
            } else {
                // calc-num produces the domain error with its standard message.
                let _ = if f == Func::Ln { vd.ln()? } else { vd.log10()? };
                return Err(NumError::Domain(
                    "Logarithm is undefined for non-positive numbers.".to_string(),
                )
                .into());
            }
        }
        Func::Sin | Func::Cos => {
            let s = dec_to_rat(vd.sin(AngleUnit::Rad))?;
            let c = dec_to_rat(vd.cos(AngleUnit::Rad))?;
            let v4 = if f == Func::Sin {
                vec![s.clone(), c.clone(), s.neg(), c.neg()]
            } else {
                vec![c.clone(), s.neg(), c.neg(), s]
            };
            (v4, zero)
        }
        Func::Tan => {
            let t = dec_to_rat(vd.tan(AngleUnit::Rad))?;
            let s = Rat::one().add(&t.mul(&t));
            let d2 = int(2).mul(&t).mul(&s);
            let d3 = int(2).mul(&s).mul(&s).add(&int(4).mul(&t).mul(&t).mul(&s));
            (vec![t, s, d2, d3], zero)
        }
        Func::Asin | Func::Acos => {
            // Check the exact argument: rounding 1 + 1e-40 to 34 digits must not make it valid.
            if v.abs() > Rat::one() {
                return Err(NumError::Domain(format!(
                    "{}() is defined only from -1 to 1.",
                    f.name()
                ))
                .into());
            }
            let val = if f == Func::Asin {
                vd.asin(AngleUnit::Rad)
            } else {
                vd.acos(AngleUnit::Rad)
            };
            let val = dec_to_rat(val)?;
            let w = Rat::one().sub(&v.mul(v));
            if need && w.is_zero() {
                return Err(EvalError::NotDifferentiable(f.name()));
            }
            let mut ds = vec![val];
            if need {
                let rs = Rat::from_dec(w.sqrt_to_dec()?);
                let d1 = div(&int(1), &rs)?;
                let d2 = div(v, &w.mul(&rs))?;
                let d3 = div(&Rat::one().add(&int(2).mul(v).mul(v)), &w.mul(&w).mul(&rs))?;
                let sign = if f == Func::Asin { Rat::one() } else { int(-1) };
                ds.extend([d1.mul(&sign), d2.mul(&sign), d3.mul(&sign)]);
            }
            (
                ds,
                if f == Func::Asin {
                    zero
                } else {
                    *v == Rat::one() && !need
                },
            )
        }
        Func::Atan => {
            let val = dec_to_rat(vd.atan(AngleUnit::Rad))?;
            let q = Rat::one().add(&v.mul(v));
            let d1 = div(&int(1), &q)?;
            let d2 = div(&int(-2).mul(v), &q.mul(&q))?;
            let d3 = div(&int(6).mul(v).mul(v).sub(&int(2)), &q.mul(&q).mul(&q))?;
            (vec![val, d1, d2, d3], zero)
        }
        Func::Sinh | Func::Cosh => {
            let sh = dec_to_rat(vd.sinh())?;
            let ch = dec_to_rat(vd.cosh())?;
            let v4 = if f == Func::Sinh {
                vec![sh.clone(), ch.clone(), sh, ch]
            } else {
                vec![ch.clone(), sh.clone(), ch, sh]
            };
            (v4, zero)
        }
        Func::Tanh => {
            let t = dec_to_rat(vd.tanh())?;
            let s = Rat::one().sub(&t.mul(&t));
            let d2 = int(-2).mul(&t).mul(&s);
            let d3 = int(-2).mul(&s).mul(&s).add(&int(4).mul(&t).mul(&t).mul(&s));
            (vec![t, s, d2, d3], zero)
        }
        Func::Abs => {
            if zero && need {
                return Err(EvalError::NotDifferentiable("abs"));
            }
            let sign = int(i64::from(v.signum()));
            (vec![v.abs(), sign, Rat::zero(), Rat::zero()], true)
        }
    };
    let (mut ds, exact) = out;
    ds.truncate(usize::from(order) + 1);
    Ok((ds, exact))
}

/// Shared layout of the jets of one evaluation: `n` variables, total order `order`.
#[derive(Debug)]
pub struct JetSpace {
    n: usize,
    order: u8,
    monos: Vec<Vec<u8>>,
    unit_index: Vec<usize>,
    mul_table: Vec<(usize, usize, usize)>,
    index: HashMap<Vec<u8>, usize>,
}

impl JetSpace {
    /// `order` must be 0, 1, 2 or 3.
    pub fn new(n: usize, order: u8) -> Self {
        let order = order.min(3);
        let mut monos: Vec<Vec<u8>> = vec![vec![0; n]];
        // Enumerate by total degree so index 0 is the constant and 1..=n the unit vectors.
        let mut frontier = vec![vec![0u8; n]];
        for _deg in 1..=order {
            let mut next = Vec::new();
            for m in &frontier {
                // Non-decreasing first-changed index avoids duplicates.
                let start = m.iter().rposition(|&e| e > 0).unwrap_or(0);
                for i in start..n {
                    let mut c = m.clone();
                    if let Some(slot) = c.get_mut(i) {
                        *slot += 1;
                    }
                    next.push(c);
                }
            }
            monos.extend(next.iter().cloned());
            frontier = next;
        }
        let index: HashMap<Vec<u8>, usize> = monos
            .iter()
            .enumerate()
            .map(|(i, m)| (m.clone(), i))
            .collect();
        let mut mul_table = Vec::new();
        for (a, ma) in monos.iter().enumerate() {
            let da: u32 = ma.iter().map(|&e| u32::from(e)).sum();
            for (b, mb) in monos.iter().enumerate() {
                let db: u32 = mb.iter().map(|&e| u32::from(e)).sum();
                if da + db > u32::from(order) {
                    continue;
                }
                let sum: Vec<u8> = ma.iter().zip(mb).map(|(x, y)| x + y).collect();
                if let Some(&c) = index.get(&sum) {
                    mul_table.push((a, b, c));
                }
            }
        }
        let unit_index = (0..n)
            .map(|i| {
                let mut m = vec![0u8; n];
                if let Some(slot) = m.get_mut(i) {
                    *slot = 1;
                }
                index.get(&m).copied().unwrap_or(0)
            })
            .collect();
        Self {
            n,
            order,
            monos,
            unit_index,
            mul_table,
            index,
        }
    }

    pub fn order(&self) -> u8 {
        self.order
    }

    pub fn vars(&self) -> usize {
        self.n
    }

    pub fn len(&self) -> usize {
        self.monos.len()
    }

    pub fn is_empty(&self) -> bool {
        self.monos.is_empty()
    }

    /// Index of the coefficient for multi-index `alpha`.
    pub fn index_of(&self, alpha: &[u8]) -> Option<usize> {
        self.index.get(alpha).copied()
    }

    pub fn constant(&self, v: Rat, exact: bool) -> Jet {
        let mut c = vec![Rat::zero(); self.len()];
        if let Some(slot) = c.first_mut() {
            *slot = v;
        }
        Jet { c, exact }
    }

    /// The variable `x_i` at value `v`.
    pub fn var(&self, i: usize, v: Rat) -> Jet {
        let mut j = self.constant(v, true);
        if self.order > 0 {
            if let Some(&k) = self.unit_index.get(i) {
                if let Some(slot) = j.c.get_mut(k) {
                    *slot = Rat::one();
                }
            }
        }
        j
    }
}

/// Bits beyond which a value is certainly outside the Decimal34 range (about 10^10000).
const RANGE_BITS: i64 = 33_300;

fn check_range(r: &Rat) -> Result<(), EvalError> {
    if r.is_zero() {
        return Ok(());
    }
    let b = r.numerator().bits() as i64 - r.denominator().bits() as i64;
    if b > RANGE_BITS {
        return Err(NumError::Overflow.into());
    }
    if b < -RANGE_BITS {
        return Err(NumError::Underflow.into());
    }
    Ok(())
}

/// A truncated Taylor polynomial with exact rational coefficients.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Jet {
    c: Vec<Rat>,
    /// False once any rounding (transcendental value or compaction) entered the value.
    pub exact: bool,
}

impl Jet {
    pub fn value(&self) -> &Rat {
        static_zero(self.c.first())
    }

    pub fn coeff(&self, k: usize) -> &Rat {
        static_zero(self.c.get(k))
    }

    /// True when every non-constant coefficient is zero.
    pub fn is_constant(&self) -> bool {
        self.c.iter().skip(1).all(Rat::is_zero)
    }

    fn finish(mut self) -> Result<Self, EvalError> {
        for x in &mut self.c {
            let (v, changed) = x.compact();
            if changed {
                self.exact = false;
            }
            check_range(&v)?;
            *x = v;
        }
        Ok(self)
    }

    pub fn add(&self, o: &Jet) -> Result<Jet, EvalError> {
        let c = self.c.iter().zip(&o.c).map(|(a, b)| a.add(b)).collect();
        Jet {
            c,
            exact: self.exact && o.exact,
        }
        .finish()
    }

    pub fn sub(&self, o: &Jet) -> Result<Jet, EvalError> {
        let c = self.c.iter().zip(&o.c).map(|(a, b)| a.sub(b)).collect();
        Jet {
            c,
            exact: self.exact && o.exact,
        }
        .finish()
    }

    pub fn neg(&self) -> Jet {
        Jet {
            c: self.c.iter().map(Rat::neg).collect(),
            exact: self.exact,
        }
    }

    pub fn scale(&self, k: &Rat) -> Result<Jet, EvalError> {
        Jet {
            c: self.c.iter().map(|a| a.mul(k)).collect(),
            exact: self.exact,
        }
        .finish()
    }

    pub fn mul(&self, o: &Jet, sp: &JetSpace) -> Result<Jet, EvalError> {
        let mut c = vec![Rat::zero(); sp.len()];
        for &(a, b, k) in &sp.mul_table {
            let (x, y) = (self.coeff(a), o.coeff(b));
            if x.is_zero() || y.is_zero() {
                continue;
            }
            if let Some(slot) = c.get_mut(k) {
                *slot = slot.add(&x.mul(y));
            }
        }
        Jet {
            c,
            exact: self.exact && o.exact,
        }
        .finish()
    }

    /// `g(self)` from the values `[g(v), g'(v), ...]` at `v = self.value()`.
    pub fn compose(&self, ds: &[Rat], ds_exact: bool, sp: &JetSpace) -> Result<Jet, EvalError> {
        let g0 = ds.first().cloned().unwrap_or_else(Rat::zero);
        let mut out = sp.constant(g0, self.exact && ds_exact);
        if self.is_constant() {
            return Ok(out);
        }
        let mut h = self.clone();
        if let Some(slot) = h.c.first_mut() {
            *slot = Rat::zero();
        }
        let mut hk = sp.constant(Rat::one(), true);
        let mut fact = Rat::one();
        for k in 1..=usize::from(sp.order) {
            hk = hk.mul(&h, sp)?;
            fact = fact.mul(&Rat::from_i64(k as i64));
            let g = ds.get(k).cloned().unwrap_or_else(Rat::zero);
            let coef = g.div(&fact).unwrap_or_else(Rat::zero);
            out = out.add(&hk.scale(&coef)?)?;
        }
        // `&=`: keep a `false` set when a coefficient was compacted on the way.
        out.exact &= self.exact && ds_exact;
        out.finish()
    }

    pub fn func(&self, f: Func, sp: &JetSpace) -> Result<Jet, EvalError> {
        let need = if self.is_constant() { 0 } else { sp.order };
        let (ds, exact) = derivatives(f, self.value(), need)?;
        self.compose(&ds, exact, sp)
    }

    pub fn recip(&self, sp: &JetSpace) -> Result<Jet, EvalError> {
        let v = self.value();
        let r = v.recip().ok_or(EvalError::Num(NumError::DivideByZero))?;
        // d^k/dv^k (1/v) = (-1)^k k! / v^(k+1): exact.
        let mut ds = vec![r.clone()];
        let mut cur = r.clone();
        let mut fact = 1i64;
        for k in 1..=i64::from(sp.order) {
            cur = cur.mul(&r);
            fact *= k;
            let sign = if k % 2 == 1 { -1 } else { 1 };
            ds.push(cur.mul(&Rat::from_i64(sign * fact)));
        }
        self.compose(&ds, true, sp)
    }

    pub fn div(&self, o: &Jet, sp: &JetSpace) -> Result<Jet, EvalError> {
        if o.is_constant() {
            let r = o
                .value()
                .recip()
                .ok_or(EvalError::Num(NumError::DivideByZero))?;
            let mut out = self.scale(&r)?;
            out.exact &= self.exact && o.exact;
            return Ok(out);
        }
        self.mul(&o.recip(sp)?, sp)
    }

    pub fn pow_int(&self, n: i64, sp: &JetSpace) -> Result<Jet, EvalError> {
        if n == 0 {
            // 0^0 is refused, as in calc-num.
            if self.value().is_zero() {
                return Err(NumError::Domain("0^0 is undefined.".to_string()).into());
            }
            return Ok(sp.constant(Rat::one(), self.exact));
        }
        let base = if n < 0 { self.recip(sp)? } else { self.clone() };
        let mut e = n.unsigned_abs();
        let mut acc = sp.constant(Rat::one(), true);
        let mut b = base;
        while e > 0 {
            if e & 1 == 1 {
                acc = acc.mul(&b, sp)?;
            }
            e >>= 1;
            if e > 0 {
                b = b.mul(&b, sp)?;
            }
        }
        Ok(acc)
    }

    /// `self^r` for a non-integer rational exponent (`self > 0`).
    pub fn pow_real(&self, r: &Rat, sp: &JetSpace) -> Result<Jet, EvalError> {
        let v = self.value();
        if v.is_negative() {
            return Err(NumError::Domain(
                "A negative base needs a whole-number exponent.".to_string(),
            )
            .into());
        }
        if v.is_zero() {
            if !self.is_constant() {
                return Err(EvalError::NotDifferentiable("power"));
            }
            if r.is_negative() {
                return Err(NumError::DivideByZero.into());
            }
            return Ok(sp.constant(Rat::zero(), self.exact));
        }
        let p = Rat::from_dec(v.to_dec()?.pow(r.to_dec()?)?);
        let mut ds = vec![p.clone()];
        // d^k/dv^k v^r = r (r-1) ... (r-k+1) v^(r-k), formed exactly from p = v^r.
        let mut coef = Rat::one();
        let mut vk = Rat::one();
        for k in 0..i64::from(sp.order) {
            coef = coef.mul(&r.sub(&Rat::from_i64(k)));
            vk = vk.mul(v);
            ds.push(coef.mul(&p).div(&vk).unwrap_or_else(Rat::zero));
        }
        self.compose(&ds, false, sp)
    }
}

fn static_zero(r: Option<&Rat>) -> &Rat {
    use std::sync::OnceLock;
    static ZERO: OnceLock<Rat> = OnceLock::new();
    match r {
        Some(x) => x,
        None => ZERO.get_or_init(Rat::zero),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(s: &str) -> Rat {
        Rat::parse_decimal(s).unwrap()
    }

    #[test]
    fn product_rule_and_second_order_terms() {
        let sp = JetSpace::new(2, 3);
        let x = sp.var(0, q("0.1"));
        let y = sp.var(1, q("0.1"));
        let p = x.mul(&y, &sp).unwrap();
        assert_eq!(p.value(), &q("0.01"));
        assert_eq!(p.coeff(sp.index_of(&[1, 0]).unwrap()), &q("0.1"));
        assert_eq!(p.coeff(sp.index_of(&[1, 1]).unwrap()), &q("1"));
        assert!(p.exact);
    }

    #[test]
    fn reciprocal_and_powers_are_exact() {
        let sp = JetSpace::new(1, 3);
        let x = sp.var(0, q("2"));
        let r = x.pow_int(-2, &sp).unwrap();
        // 1/x^2 at 2: 1/4, -2/x^3 = -1/4, 6/x^4/2 = 3/16, -24/x^5/6 = -1/8
        assert_eq!(r.value(), &q("0.25"));
        assert_eq!(r.coeff(1), &q("-0.25"));
        assert_eq!(r.coeff(2), &q("0.1875"));
        assert_eq!(r.coeff(3), &q("-0.125"));
        assert!(r.exact);
    }

    #[test]
    fn exp_at_zero_and_sqrt_at_zero() {
        let sp = JetSpace::new(1, 3);
        let e = sp.var(0, Rat::zero()).func(Func::Exp, &sp).unwrap();
        assert_eq!(e.value(), &Rat::one());
        assert_eq!(e.coeff(2), &q("0.5"));
        assert_eq!(
            sp.var(0, Rat::zero())
                .func(Func::Sqrt, &sp)
                .unwrap_err()
                .code(),
            "not_differentiable_at_point"
        );
        // A constant sqrt(0) is fine.
        assert_eq!(
            sp.constant(Rat::zero(), true)
                .func(Func::Sqrt, &sp)
                .unwrap()
                .value(),
            &Rat::zero()
        );
    }
}

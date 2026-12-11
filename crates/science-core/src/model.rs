// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! A small, closed model language for uncertainty propagation and sweeps.
//!
//! Grammar (ASCII only, whitespace ignored):
//!
//! ```text
//! expr   := term (('+' | '-') term)*
//! term   := unary (('*' | '/') unary)*
//! unary  := '-' unary | '+' unary | power
//! power  := atom ('^' unary)?            right-associative; -x^2 = -(x^2)
//! atom   := number | name | name '(' expr ')' | '(' expr ')'
//! ```
//!
//! Names are the declared input names first, then the constants `pi` and `e`.
//! Functions: sqrt exp ln log10 sin cos tan asin acos atan sinh cosh tanh abs
//! (angles in radians). There is no implicit multiplication.

use crate::error::ScienceError;
use crate::jet::{EvalError, Func, Jet, JetSpace};
use crate::quantity::{ty_add, ty_func, ty_mul, ty_pow_int, ty_pow_rat, ty_sub, Ty};
use crate::rational::Rat;
use calc_num::Dec;

/// Longest accepted model text, in bytes.
/// pi and e to 60 digits, so the constants add no error at the 34-digit output.
const PI_60: &str = "3.14159265358979323846264338327950288419716939937510582097494459";
const E_60: &str = "2.71828182845904523536028747135266249775724709369995957496696763";

pub const MAX_MODEL_LEN: usize = 4096;
/// Deepest accepted nesting of sub-expressions.
pub const MAX_DEPTH: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Expr {
    Num(Rat),
    Pi,
    E,
    Var(usize),
    Neg(Box<Expr>),
    Add(Box<Expr>, Box<Expr>),
    Sub(Box<Expr>, Box<Expr>),
    Mul(Box<Expr>, Box<Expr>),
    Div(Box<Expr>, Box<Expr>),
    Pow(Box<Expr>, Box<Expr>),
    Call(Func, Box<Expr>),
}

impl Expr {
    fn has_var(&self) -> bool {
        match self {
            Expr::Num(_) | Expr::Pi | Expr::E => false,
            Expr::Var(_) => true,
            Expr::Neg(a) | Expr::Call(_, a) => a.has_var(),
            Expr::Add(a, b)
            | Expr::Sub(a, b)
            | Expr::Mul(a, b)
            | Expr::Div(a, b)
            | Expr::Pow(a, b) => a.has_var() || b.has_var(),
        }
    }
}

/// A parsed model over a fixed, ordered list of input names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Model {
    expr: Expr,
    names: Vec<String>,
}

fn unsupported(msg: impl Into<String>) -> ScienceError {
    ScienceError::new("unsupported_model", "model", msg)
}

struct Parser<'a> {
    src: &'a [u8],
    pos: usize,
    names: &'a [String],
    depth: usize,
}

impl Parser<'_> {
    fn skip_ws(&mut self) {
        while self
            .src
            .get(self.pos)
            .is_some_and(|c| c.is_ascii_whitespace())
        {
            self.pos += 1;
        }
    }

    fn peek(&mut self) -> Option<u8> {
        self.skip_ws();
        self.src.get(self.pos).copied()
    }

    fn eat(&mut self, c: u8) -> bool {
        if self.peek() == Some(c) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn enter(&mut self) -> Result<(), ScienceError> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err(unsupported(format!(
                "The model nests deeper than {MAX_DEPTH} levels."
            )));
        }
        Ok(())
    }

    fn expr(&mut self) -> Result<Expr, ScienceError> {
        self.enter()?;
        let mut lhs = self.term()?;
        loop {
            if self.eat(b'+') {
                lhs = Expr::Add(Box::new(lhs), Box::new(self.term()?));
            } else if self.eat(b'-') {
                lhs = Expr::Sub(Box::new(lhs), Box::new(self.term()?));
            } else {
                break;
            }
        }
        self.depth -= 1;
        Ok(lhs)
    }

    fn term(&mut self) -> Result<Expr, ScienceError> {
        let mut lhs = self.unary()?;
        loop {
            if self.eat(b'*') {
                lhs = Expr::Mul(Box::new(lhs), Box::new(self.unary()?));
            } else if self.eat(b'/') {
                lhs = Expr::Div(Box::new(lhs), Box::new(self.unary()?));
            } else {
                break;
            }
        }
        Ok(lhs)
    }

    fn unary(&mut self) -> Result<Expr, ScienceError> {
        self.enter()?;
        let out = if self.eat(b'-') {
            Expr::Neg(Box::new(self.unary()?))
        } else if self.eat(b'+') {
            self.unary()?
        } else {
            self.power()?
        };
        self.depth -= 1;
        Ok(out)
    }

    fn power(&mut self) -> Result<Expr, ScienceError> {
        let base = self.atom()?;
        if self.eat(b'^') {
            let exp = self.unary()?;
            return Ok(Expr::Pow(Box::new(base), Box::new(exp)));
        }
        Ok(base)
    }

    fn number(&mut self) -> Result<Expr, ScienceError> {
        let start = self.pos;
        let digits = |p: &mut Self| {
            let s = p.pos;
            while p.src.get(p.pos).is_some_and(u8::is_ascii_digit) {
                p.pos += 1;
            }
            p.pos > s
        };
        let int = digits(self);
        let mut frac = false;
        if self.src.get(self.pos) == Some(&b'.') {
            self.pos += 1;
            frac = digits(self);
        }
        if !int && !frac {
            return Err(unsupported("A number is malformed."));
        }
        // An exponent only when followed by digits, so `2e` stays an error and `e` stays a constant.
        if matches!(self.src.get(self.pos), Some(b'e' | b'E')) {
            let save = self.pos;
            self.pos += 1;
            if matches!(self.src.get(self.pos), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !digits(self) {
                self.pos = save;
            }
        }
        let text = std::str::from_utf8(self.src.get(start..self.pos).unwrap_or_default())
            .unwrap_or_default();
        let r = Rat::parse_decimal(text)
            .ok_or_else(|| unsupported(format!("The number {text} is out of range.")))?;
        Ok(Expr::Num(r))
    }

    fn atom(&mut self) -> Result<Expr, ScienceError> {
        match self.peek() {
            Some(b'(') => {
                self.pos += 1;
                let e = self.expr()?;
                if !self.eat(b')') {
                    return Err(unsupported("A closing parenthesis is missing."));
                }
                Ok(e)
            }
            Some(c) if c.is_ascii_digit() || c == b'.' => self.number(),
            Some(c) if c.is_ascii_alphabetic() || c == b'_' => {
                let start = self.pos;
                while self
                    .src
                    .get(self.pos)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_')
                {
                    self.pos += 1;
                }
                let name = std::str::from_utf8(self.src.get(start..self.pos).unwrap_or_default())
                    .unwrap_or_default();
                if self.peek() == Some(b'(') {
                    let f = Func::from_name(name).ok_or_else(|| {
                        unsupported(format!("{name}() is not a supported function."))
                    })?;
                    self.pos += 1;
                    let arg = self.expr()?;
                    if !self.eat(b')') {
                        return Err(unsupported("A closing parenthesis is missing."));
                    }
                    return Ok(Expr::Call(f, Box::new(arg)));
                }
                if let Some(i) = self.names.iter().position(|n| n == name) {
                    return Ok(Expr::Var(i));
                }
                match name {
                    "pi" => Ok(Expr::Pi),
                    "e" => Ok(Expr::E),
                    _ => Err(unsupported(format!(
                        "{name} is not an input of this model."
                    ))),
                }
            }
            Some(c) => Err(unsupported(format!(
                "The character '{}' is not supported here.",
                char::from(c)
            ))),
            None => Err(unsupported("The model ends too early.")),
        }
    }
}

fn eval_err(e: EvalError) -> ScienceError {
    ScienceError::new(e.code(), "model", e.message())
}

/// One postfix step of a compiled model, for evaluators outside this crate
/// (the binary64 Monte Carlo check). Operands are pushed before their operator.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Step {
    Num(Rat),
    Pi,
    E,
    Var(usize),
    Neg,
    Add,
    Sub,
    Mul,
    Div,
    /// `base^n` for an exact whole-number exponent.
    PowInt(i64),
    /// `base^r` for a constant, non-whole exponent (base must be positive, or zero with r > 0).
    PowConst(Rat),
    /// `base^exponent` with an input in the exponent (base must be positive).
    Pow,
    Call(Func),
}

impl Model {
    /// Parse `src` over the input names, in order.
    pub fn parse(src: &str, names: &[String]) -> Result<Self, ScienceError> {
        if src.len() > MAX_MODEL_LEN {
            return Err(unsupported(format!(
                "The model is longer than {MAX_MODEL_LEN} characters."
            )));
        }
        if !src.is_ascii() {
            return Err(unsupported(
                "The model may use only plain ASCII characters.",
            ));
        }
        let mut p = Parser {
            src: src.as_bytes(),
            pos: 0,
            names,
            depth: 0,
        };
        let expr = p.expr()?;
        if p.peek().is_some() {
            return Err(unsupported(format!(
                "Unexpected text at position {}.",
                p.pos + 1
            )));
        }
        Ok(Self {
            expr,
            names: names.to_vec(),
        })
    }

    pub fn input_names(&self) -> &[String] {
        &self.names
    }

    /// Exact value of an input-free sub-expression, with its exactness.
    fn constant(e: &Expr) -> Result<(Rat, bool), ScienceError> {
        let sp = JetSpace::new(0, 0);
        let j = Self::jet(e, &sp, &[]).map_err(eval_err)?;
        Ok((j.value().clone(), j.exact))
    }

    /// Check dimensions and temperature rules; returns the type of the result.
    pub fn type_of(&self, inputs: &[Ty]) -> Result<Ty, ScienceError> {
        Self::ty(&self.expr, inputs)
    }

    fn ty(e: &Expr, inputs: &[Ty]) -> Result<Ty, ScienceError> {
        Ok(match e {
            Expr::Num(_) | Expr::Pi | Expr::E => Ty::dimensionless(),
            Expr::Var(i) => inputs
                .get(*i)
                .cloned()
                .ok_or_else(|| unsupported("An input has no unit."))?,
            Expr::Neg(a) => {
                let t = Self::ty(a, inputs)?;
                // -T for an absolute temperature is scaling by -1.
                ty_mul(&Ty::dimensionless(), &t, false)?
            }
            Expr::Add(a, b) => ty_add(&Self::ty(a, inputs)?, &Self::ty(b, inputs)?)?,
            Expr::Sub(a, b) => ty_sub(&Self::ty(a, inputs)?, &Self::ty(b, inputs)?)?,
            Expr::Mul(a, b) => ty_mul(&Self::ty(a, inputs)?, &Self::ty(b, inputs)?, false)?,
            Expr::Div(a, b) => ty_mul(&Self::ty(a, inputs)?, &Self::ty(b, inputs)?, true)?,
            Expr::Call(f, a) => ty_func(*f, &Self::ty(a, inputs)?)?,
            Expr::Pow(a, b) => {
                let base = Self::ty(a, inputs)?;
                let ex = Self::ty(b, inputs)?;
                if !ex.dim.is_dimensionless() {
                    return Err(ScienceError::new(
                        "dimensioned_function_argument",
                        "model",
                        "An exponent must be dimensionless.",
                    ));
                }
                if b.has_var() {
                    // x^y with an input in the exponent: only for a dimensionless base.
                    return ty_func(Func::Exp, &base);
                }
                let (r, exact) = Self::constant(b)?;
                match r.to_i64() {
                    Some(n) if exact => ty_pow_int(&base, n)?,
                    _ => ty_pow_rat(&base, &r)?,
                }
            }
        })
    }

    /// The model as postfix steps, same meaning as [`Model::eval_jet`].
    pub fn program(&self) -> Result<Vec<Step>, ScienceError> {
        let mut out = Vec::new();
        Self::emit(&self.expr, &mut out)?;
        Ok(out)
    }

    fn emit(e: &Expr, out: &mut Vec<Step>) -> Result<(), ScienceError> {
        match e {
            Expr::Num(r) => out.push(Step::Num(r.clone())),
            Expr::Pi => out.push(Step::Pi),
            Expr::E => out.push(Step::E),
            Expr::Var(i) => out.push(Step::Var(*i)),
            Expr::Neg(a) => {
                Self::emit(a, out)?;
                out.push(Step::Neg);
            }
            Expr::Call(f, a) => {
                Self::emit(a, out)?;
                out.push(Step::Call(*f));
            }
            Expr::Add(a, b) | Expr::Sub(a, b) | Expr::Mul(a, b) | Expr::Div(a, b) => {
                Self::emit(a, out)?;
                Self::emit(b, out)?;
                out.push(match e {
                    Expr::Add(..) => Step::Add,
                    Expr::Sub(..) => Step::Sub,
                    Expr::Mul(..) => Step::Mul,
                    _ => Step::Div,
                });
            }
            Expr::Pow(a, b) => {
                Self::emit(a, out)?;
                if b.has_var() {
                    Self::emit(b, out)?;
                    out.push(Step::Pow);
                } else {
                    let (r, exact) = Self::constant(b)?;
                    out.push(match r.to_i64() {
                        Some(n) if exact => Step::PowInt(n),
                        _ => Step::PowConst(r),
                    });
                }
            }
        }
        Ok(())
    }

    /// Evaluate as a truncated Taylor jet around `point` (one value per input).
    pub fn eval_jet(&self, sp: &JetSpace, point: &[Rat]) -> Result<Jet, EvalError> {
        Self::jet(&self.expr, sp, point)
    }

    /// Evaluate at a point; returns the value and whether it is exact. A value that went
    /// through pi, e or an elementary function is rounded (see the crate docs for the bound).
    pub fn eval(&self, point: &[Rat]) -> Result<(Rat, bool), EvalError> {
        let sp = JetSpace::new(point.len(), 0);
        let j = self.eval_jet(&sp, point)?;
        Ok((j.value().clone(), j.exact))
    }

    fn jet(e: &Expr, sp: &JetSpace, point: &[Rat]) -> Result<Jet, EvalError> {
        Ok(match e {
            Expr::Num(r) => sp.constant(r.clone(), true),
            Expr::Pi => sp.constant(
                Rat::parse_decimal(PI_60).unwrap_or_else(|| Rat::from_dec(Dec::PI)),
                false,
            ),
            Expr::E => sp.constant(
                Rat::parse_decimal(E_60).unwrap_or_else(|| Rat::from_dec(Dec::E)),
                false,
            ),
            Expr::Var(i) => sp.var(*i, point.get(*i).cloned().unwrap_or_else(Rat::zero)),
            Expr::Neg(a) => Self::jet(a, sp, point)?.neg(),
            Expr::Add(a, b) => Self::jet(a, sp, point)?.add(&Self::jet(b, sp, point)?)?,
            Expr::Sub(a, b) => Self::jet(a, sp, point)?.sub(&Self::jet(b, sp, point)?)?,
            Expr::Mul(a, b) => Self::jet(a, sp, point)?.mul(&Self::jet(b, sp, point)?, sp)?,
            Expr::Div(a, b) => Self::jet(a, sp, point)?.div(&Self::jet(b, sp, point)?, sp)?,
            Expr::Call(f, a) => Self::jet(a, sp, point)?.func(*f, sp)?,
            Expr::Pow(a, b) => {
                let base = Self::jet(a, sp, point)?;
                if b.has_var() {
                    // x^y = exp(y ln x)
                    let y = Self::jet(b, sp, point)?;
                    let l = base.func(Func::Ln, sp)?;
                    return y.mul(&l, sp)?.func(Func::Exp, sp);
                }
                let cs = JetSpace::new(0, 0);
                let ej = Self::jet(b, &cs, &[])?;
                let (r, exact) = (ej.value().clone(), ej.exact);
                let mut out = match r.to_i64() {
                    Some(n) if exact => base.pow_int(n, sp)?,
                    _ => base.pow_real(&r, sp)?,
                };
                out.exact = out.exact && exact;
                out
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| (*s).to_string()).collect()
    }

    fn q(s: &str) -> Rat {
        Rat::parse_decimal(s).unwrap()
    }

    #[test]
    fn precedence_and_unary_minus() {
        let m = Model::parse("-x^2 + 2*x - 3/y", &names(&["x", "y"])).unwrap();
        let (v, exact) = m.eval(&[q("3"), q("4")]).unwrap();
        assert!(exact);
        assert_eq!(v, q("-3.75"));
        let m = Model::parse("2^3^2", &[]).unwrap();
        assert_eq!(m.eval(&[]).unwrap().0, q("512"));
        let m = Model::parse("x^-2", &names(&["x"])).unwrap();
        assert_eq!(m.eval(&[q("2")]).unwrap().0, q("0.25"));
        let m = Model::parse("1.5e2 + .5", &[]).unwrap();
        assert_eq!(m.eval(&[]).unwrap().0, q("150.5"));
    }

    #[test]
    fn rejects_bad_text() {
        for bad in [
            "",
            "x +",
            "(x",
            "x y",
            "foo(x)",
            "z",
            "2x",
            "x \u{00d7} 2",
            "1..2",
        ] {
            let e = Model::parse(bad, &names(&["x"])).unwrap_err();
            assert_eq!(e.code, "unsupported_model", "{bad}");
        }
        let deep = format!("{}x{}", "(".repeat(100), ")".repeat(100));
        assert_eq!(
            Model::parse(&deep, &names(&["x"])).unwrap_err().code,
            "unsupported_model"
        );
    }

    #[test]
    fn input_names_shadow_constants() {
        let m = Model::parse("e*2", &names(&["e"])).unwrap();
        assert_eq!(m.eval(&[q("5")]).unwrap(), (q("10"), true));
        let m = Model::parse("e", &[]).unwrap();
        assert!(!m.eval(&[]).unwrap().1);
    }
}

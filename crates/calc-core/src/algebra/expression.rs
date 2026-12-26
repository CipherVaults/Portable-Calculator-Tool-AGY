//! Principal-branch complex expressions for the Calculate worksheet.
//!
//! Every value carries an exact form where one is proven, and a bound on the rounding
//! error of each part. A part no larger than its own error cannot be told from zero, so
//! it is zero. Without that, 2∠π would lie just below the negative real axis.
use std::collections::BTreeMap;

use super::{domain, norm, Complex, Result};
use crate::assurance::Assurance;
use crate::formula::{invalid, number_end, parse_polar, Expr};
use crate::scientific::complex::ExactComplex;
use crate::scientific::ExactClaim;
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub(super) expression: String,
    pub(super) ans: Option<String>,
    /// Values of Ans and of the letters: decimals, or a rectangular pair such as 1-2i.
    #[serde(default)]
    pub(super) bindings: BTreeMap<String, String>,
    /// As in `calc.scientific.document`: the `exact` text that came with a value.
    pub(super) exact: Option<BTreeMap<String, ExactClaim>>,
    #[serde(default = "radians", rename = "angleUnit")]
    pub angle_unit: AngleUnit,
}

fn radians() -> AngleUnit {
    AngleUnit::Rad
}

#[derive(Serialize)]
pub struct Output {
    #[serde(flatten)]
    pub(super) z: Complex,
    pub(super) value: String,
    exact: Option<String>,
    /// Absent for zero, which has no direction.
    polar: Option<Polar>,
    #[serde(rename = "methodMetadata")]
    pub assurance: Assurance,
}

/// The same answer as r∠θ in the requested unit, −half turn < θ ≤ half turn.
#[derive(Serialize)]
struct Polar {
    r: Dec,
    theta: Dec,
    value: String,
    exact: Option<String>,
}

/// The relative error of one rounded operation or kernel, with a margin.
const ROUNDING: &str = "2e-33";
/// Digits kept in a polar decimal. It is worked out from rounded parts, so the
/// last few digits of r and θ are not certain.
const POLAR_DIGITS: u32 = 30;
const MAX_BINDINGS: usize = 64;

fn rounding() -> Dec {
    Dec::parse(ROUNDING).unwrap_or(Dec::ZERO)
}
/// Error terms never fail a calculation. One below the decimal range is nothing.
fn times(a: Dec, b: Dec) -> Dec {
    a.abs().mul(b.abs()).unwrap_or(Dec::ZERO)
}
fn over(a: Dec, b: Dec) -> Dec {
    a.abs().div(b.abs()).unwrap_or(Dec::ZERO)
}
fn plus(a: Dec, b: Dec) -> Dec {
    a.add(b).unwrap_or(a)
}

#[derive(Clone)]
struct Val {
    z: Complex,
    /// Bounds on the absolute error of the real and the imaginary part.
    err: [Dec; 2],
    exact: Option<ExactComplex>,
}

impl Val {
    /// A number that stands for itself, such as a typed one.
    fn given(z: Complex, exact: Option<ExactComplex>) -> Self {
        Self {
            z,
            err: [Dec::ZERO; 2],
            exact,
        }
    }
    /// The result of an operation. `carried` is the error that its operands bring in.
    fn result(z: Complex, carried: [Dec; 2], exact: Option<ExactComplex>) -> Self {
        let known = exact.map(|exact| (exact.decimals(z.re, z.im), exact));
        // Terms that cancel down to the last digit leave a decimal 0 for a value that is
        // not zero. That proof can't stand beside its decimal, so go on without it.
        if let Some(([re, im], exact)) =
            known.filter(|([re, im], exact)| exact.zeros() == [re.0.is_zero(), im.0.is_zero()])
        {
            let error = |(part, whole): (Dec, bool)| match whole {
                true => Dec::ZERO,
                false => times(part, rounding()),
            };
            return Self {
                z: Complex { re: re.0, im: im.0 },
                err: [error(re), error(im)],
                exact: Some(exact),
            };
        }
        let (mut parts, mut err) = ([z.re, z.im], carried);
        for (part, err) in parts.iter_mut().zip(&mut err) {
            *err = plus(*err, times(*part, rounding()));
            if part.cmp_abs(*err).is_le() {
                *err = plus(*err, part.abs());
                *part = Dec::ZERO;
            }
        }
        let [re, im] = parts;
        Self {
            z: Complex { re, im },
            err,
            exact: None,
        }
    }
    fn real(value: Dec, carried: Dec, exact: Option<ExactComplex>) -> Self {
        Self::result(Complex::real(value), [carried, Dec::ZERO], exact)
    }
    fn exact(
        &self,
        run: impl FnOnce(&ExactComplex) -> Option<ExactComplex>,
    ) -> Option<ExactComplex> {
        self.exact.as_ref().and_then(run)
    }
    fn exact_with(
        &self,
        other: &Self,
        run: impl FnOnce(&ExactComplex, &ExactComplex) -> Option<ExactComplex>,
    ) -> Option<ExactComplex> {
        run(self.exact.as_ref()?, other.exact.as_ref()?)
    }
    /// Error after a function with this derivative.
    fn through(&self, derivative: Complex) -> [Dec; 2] {
        let [a, b] = self.err;
        let Complex { re, im } = derivative;
        [
            plus(times(re, a), times(im, b)),
            plus(times(re, b), times(im, a)),
        ]
    }

    fn neg(self) -> Self {
        Self {
            z: Complex {
                re: self.z.re.neg(),
                im: self.z.im.neg(),
            },
            exact: self.exact(ExactComplex::neg),
            ..self
        }
    }
    fn conj(self) -> Self {
        Self {
            z: Complex {
                re: self.z.re,
                im: self.z.im.neg(),
            },
            exact: self.exact(ExactComplex::conj),
            ..self
        }
    }
    fn add(&self, b: &Self) -> Result<Self> {
        let z = Complex {
            re: self.z.re.add(b.z.re)?,
            im: self.z.im.add(b.z.im)?,
        };
        let carried = [plus(self.err[0], b.err[0]), plus(self.err[1], b.err[1])];
        Ok(Self::result(
            z,
            carried,
            self.exact_with(b, |a, b| a.add(b, 1)),
        ))
    }
    fn mul(&self, b: &Self) -> Result<Self> {
        let ([ar, ai], [br, bi]) = (self.through(b.z), b.through(self.z));
        Ok(Self::result(
            self.z.mul(b.z)?,
            [plus(ar, br), plus(ai, bi)],
            self.exact_with(b, ExactComplex::mul),
        ))
    }
    fn div(&self, b: &Self) -> Result<Self> {
        let z = self.z.div(b.z)?;
        let length = norm(&[b.z.re, b.z.im])?;
        // Each part is a sum of two products over |b|², so it can cancel.
        let share = |x: Dec, y: Dec| times(over(x, length), over(y, length));
        let (n, d) = (self.z, b.z);
        let own = [
            plus(share(n.re, d.re), share(n.im, d.im)),
            plus(share(n.im, d.re), share(n.re, d.im)),
        ];
        // d(a/b) = da/b − (a/b)·db/b.
        let none = Complex::real(Dec::ZERO);
        let inverse = Complex::real(Dec::ONE).div(b.z).unwrap_or(none);
        let ([ar, ai], [br, bi]) = (
            self.through(inverse),
            b.through(z.mul(inverse).unwrap_or(none)),
        );
        let carried = [
            plus(plus(ar, br), times(own[0], rounding())),
            plus(plus(ai, bi), times(own[1], rounding())),
        ];
        Ok(Self::result(
            z,
            carried,
            self.exact_with(b, ExactComplex::div),
        ))
    }
    fn abs(&self) -> Result<Self> {
        let length = norm(&[self.z.re, self.z.im])?;
        let carried = plus(
            times(over(self.z.re, length), self.err[0]),
            times(over(self.z.im, length), self.err[1]),
        );
        Ok(Self::real(length, carried, self.exact(ExactComplex::abs)))
    }
    fn arg(&self, unit: AngleUnit) -> Result<Self> {
        let angle = self.z.arg(unit)?;
        let length = norm(&[self.z.re, self.z.im])?;
        let turned = plus(
            times(over(self.z.im, length), over(self.err[0], length)),
            times(over(self.z.re, length), over(self.err[1], length)),
        );
        let carried = over(turned, per_radian(unit)?);
        Ok(Self::real(angle, carried, self.exact(|z| z.arg(unit))))
    }
    fn sqrt(&self) -> Result<Self> {
        let z = self.z.sqrt()?;
        let length = norm(&[z.re, z.im])?;
        let carried = if length.is_zero() {
            [plus(self.err[0], self.err[1]).sqrt()?; 2]
        } else {
            // The derivative 1/(2√z), as its conjugate over 2|√z|².
            let half = |x: Dec| over(over(x, length), length.mul(Dec::TWO).unwrap_or(length));
            self.through(Complex {
                re: half(z.re),
                im: half(z.im),
            })
        };
        Ok(Self::result(z, carried, self.exact(ExactComplex::sqrt)))
    }
    fn ln(&self) -> Result<Self> {
        let (length, angle) = (self.abs()?, self.arg(AngleUnit::Rad)?);
        // Near |z| = 1 the logarithm is as small as the rounding of |z|.
        let carried = over(length.err[0], length.z.re);
        Ok(Self::result(
            Complex {
                re: length.z.re.ln()?,
                im: angle.z.re,
            },
            [carried, angle.err[0]],
            None,
        ))
    }
    fn exp(&self) -> Result<Self> {
        let z = Complex::polar(self.z.re.exp()?, self.z.im, AngleUnit::Rad)?;
        Ok(Self::result(z, self.through(z), None))
    }
    fn pow_int(&self, n: i64) -> Result<Self> {
        let one = Self::given(Complex::real(Dec::ONE), ExactComplex::literal("1"));
        let mut base = if n < 0 { one.div(self)? } else { self.clone() };
        let (mut power, mut out) = (n.unsigned_abs(), one);
        while power > 0 {
            if power & 1 != 0 {
                out = out.mul(&base)?;
            }
            power >>= 1;
            if power > 0 {
                base = base.mul(&base)?;
            }
        }
        Ok(out)
    }
    fn pow(&self, exponent: &Self) -> Result<Self> {
        if self.z == Complex::real(Dec::E) {
            return exponent.exp();
        }
        let exact = self.exact_with(exponent, ExactComplex::pow);
        let power = exponent.z.re;
        let real = exponent.z.im.is_zero();
        let out = if let Some(n) = power.to_i64_exact().filter(|_| real) {
            self.pow_int(n)?
        } else if let Some(twice) = power
            .mul(Dec::TWO)
            .ok()
            .and_then(Dec::to_i64_exact)
            .filter(|n| real && n.unsigned_abs() <= 1024)
        {
            self.sqrt()?.pow_int(twice)?
        } else if self.z == Complex::real(Dec::ZERO) && real && power.is_positive() {
            return Ok(Self::given(
                Complex::real(Dec::ZERO),
                ExactComplex::literal("0"),
            ));
        } else {
            self.ln()?.mul(exponent)?.exp()?
        };
        Ok(Self::result(out.z, out.err, exact))
    }
    /// r∠θ. A negative r points the other way, so −2∠30 has one meaning.
    fn polar(&self, angle: &Self, unit: AngleUnit) -> Result<Self> {
        if !(self.z.im.is_zero() && angle.z.im.is_zero()) {
            return Err(domain("The angle form needs a real number on each side."));
        }
        let (r, theta) = (self.z.re, angle.z.re);
        let (c, s) = (theta.cos(unit)?, theta.sin(unit)?);
        let turned = times(times(angle.err[0], per_radian(unit)?), r);
        Ok(Self::result(
            Complex {
                re: r.mul(c)?,
                im: r.mul(s)?,
            },
            [
                plus(times(c, self.err[0]), times(s, turned)),
                plus(times(s, self.err[0]), times(c, turned)),
            ],
            self.exact_with(angle, |r, theta| ExactComplex::polar(r, theta, unit)),
        ))
    }
    // Euler's exponential identities factor into circular functions of the real
    // part and hyperbolic functions of the imaginary part (in radians).
    fn trig(&self, name: &str, unit: AngleUnit) -> Result<Self> {
        let label = name.to_ascii_lowercase();
        let exact = match &self.exact {
            Some(exact) => exact.trig(&label, unit).map_err(domain)?,
            None => None,
        };
        let scale = per_radian(unit)?;
        let (re, imag) = (self.z.re, self.z.im.mul(scale)?);
        if name == "TAN" && imag.is_zero() {
            let t = re.tan(unit)?;
            let slope = times(plus(Dec::ONE, times(t, t)), scale);
            return Ok(Self::real(t, times(slope, self.err[0]), exact));
        }
        let (s, c) = (re.sin(unit)?, re.cos(unit)?);
        let (z, slope) = if name == "TAN" {
            // Divide both sine and cosine by cosh(imag) before dividing them.
            let t = imag.tanh()?;
            let z = Complex {
                re: s,
                im: c.mul(t)?,
            }
            .div(Complex {
                re: c,
                im: s.mul(t)?.neg(),
            })?;
            let square = z.mul(z)?;
            (
                z,
                Complex {
                    re: square.re.add(Dec::ONE)?,
                    im: square.im,
                },
            )
        } else {
            let (sh, ch) = (imag.sinh()?, imag.cosh()?);
            let sine = Complex {
                re: s.mul(ch)?,
                im: c.mul(sh)?,
            };
            let cosine = Complex {
                re: c.mul(ch)?,
                im: s.mul(sh)?.neg(),
            };
            if name == "SIN" {
                (sine, cosine)
            } else {
                (cosine, sine)
            }
        };
        let slope = Complex {
            re: times(slope.re, scale),
            im: times(slope.im, scale),
        };
        Ok(Self::result(z, self.through(slope), exact))
    }

    fn polar_form(&self, unit: AngleUnit) -> Result<Option<Polar>> {
        if self.z == Complex::real(Dec::ZERO) {
            return Ok(None);
        }
        let (r, theta) = (self.abs()?, self.arg(unit)?);
        let exact = r.exact.as_ref().zip(theta.exact.as_ref());
        let exact = exact.and_then(|(r, theta)| ExactComplex::polar_text(r, theta, unit));
        let (r, theta) = if exact.is_some() {
            (r.z.re, theta.z.re)
        } else {
            let half = Complex::real(Dec::NEG_ONE).arg(unit)?;
            let half = half.round_significant(POLAR_DIGITS)?;
            let theta = theta.z.re.round_significant(POLAR_DIGITS)?;
            (
                r.z.re.round_significant(POLAR_DIGITS)?,
                if theta == half.neg() { half } else { theta },
            )
        };
        Ok(Some(Polar {
            r,
            theta,
            value: format!(
                "{}∠{}",
                r.to_canonical_string(),
                theta.to_canonical_string()
            ),
            exact,
        }))
    }
}

fn per_radian(unit: AngleUnit) -> Result<Dec> {
    match unit {
        AngleUnit::Rad => Ok(Dec::ONE),
        AngleUnit::Deg => Dec::PI.div(Dec::from_i64(180)),
        AngleUnit::Grad => Dec::PI.div(Dec::from_i64(200)),
    }
}

struct Env<'a> {
    ans: Val,
    operands: &'a [Val],
    unit: AngleUnit,
}

fn eval(expr: &Expr, env: &Env) -> Result<Val> {
    match expr {
        Expr::Literal(n) => Ok(Val::given(
            Complex::real(*n),
            ExactComplex::literal(&n.to_canonical_string()),
        )),
        Expr::Name(n) => match n.as_str() {
            "I" => Ok(Val::given(
                Complex {
                    re: Dec::ZERO,
                    im: Dec::ONE,
                },
                Some(ExactComplex::i()),
            )),
            "PI" => Ok(Val::real(Dec::PI, Dec::ZERO, Some(ExactComplex::pi()))),
            "E" => Ok(Val::real(Dec::E, Dec::ZERO, None)),
            "ANS" => Ok(env.ans.clone()),
            _ => n
                .strip_prefix('_')
                .and_then(|n| env.operands.get(n.parse::<usize>().ok()?))
                .cloned()
                .ok_or_else(|| domain("Unknown complex expression symbol.")),
        },
        Expr::Unary(a) => Ok(eval(a, env)?.neg()),
        Expr::Binary(op, a, b) => {
            let (a, b) = (eval(a, env)?, eval(b, env)?);
            match op {
                b'+' => a.add(&b),
                b'-' => a.add(&b.neg()),
                b'*' => a.mul(&b),
                b'/' => a.div(&b),
                b'^' => a.pow(&b),
                b'@' => a.polar(&b, env.unit),
                b'~' if b.z.im.is_zero() && b.z.re.is_integer() => {
                    let ten = Val::given(Complex::real(Dec::TEN), ExactComplex::literal("10"));
                    a.mul(&ten.pow(&b)?)
                }
                b'~' => Err(domain("Scientific notation requires an integer exponent.")),
                _ => Err(domain("Unsupported complex operator.")),
            }
        }
        Expr::Call(name, args) if args.len() == 1 => {
            let v = eval(&args[0], env)?;
            match name.as_str() {
                "SQRT" => v.sqrt(),
                "EXP" => v.exp(),
                "ABS" => v.abs(),
                "ARG" => v.arg(env.unit),
                "REP" | "IMP" => {
                    let (part, err, exact) = if name == "REP" {
                        (v.z.re, v.err[0], v.exact.as_ref().map(ExactComplex::re))
                    } else {
                        (v.z.im, v.err[1], v.exact.as_ref().map(ExactComplex::im))
                    };
                    Ok(Val {
                        z: Complex::real(part),
                        err: [err, Dec::ZERO],
                        exact,
                    })
                }
                "SIN" | "COS" | "TAN" => v.trig(name, env.unit),
                "LN" => v.ln(),
                "CONJ" | "CONJG" => Ok(v.conj()),
                _ => Err(domain("Unsupported complex function.")),
            }
        }
        _ => Err(domain("Invalid complex expression.")),
    }
}

/// Rewrite a source in the characters of the grammar. π, bound letters, and numbers with
/// more digits than a decimal holds, become `(_0)`, `(_1)` and so on. Their values never
/// return to the text, so they cannot change its structure.
fn prepare(source: &str, bindings: &BTreeMap<String, Val>) -> Result<(String, Vec<Val>)> {
    let source = source
        .replace('√', "sqrt")
        .replace('−', "-")
        .replace(['×', '·'], "*")
        .replace('÷', "/");
    let bytes = source.as_bytes();
    let (mut text, mut operands) = (String::with_capacity(source.len()), Vec::new());
    let mut hold = |text: &mut String, value: Val| {
        text.push_str(&format!("(_{})", operands.len()));
        operands.push(value);
    };
    let mut at = 0;
    while let Some(ch) = source.get(at..).and_then(|rest| rest.chars().next()) {
        let start = at;
        if ch.is_ascii_digit() || ch == '.' {
            at = number_end(bytes, at);
            let raw = &source[start..at];
            let mantissa = raw.split(['e', 'E']).next().unwrap_or(raw);
            let digits = mantissa.bytes().filter(u8::is_ascii_digit);
            if digits.skip_while(|d| *d == b'0').count() > 34 {
                let value = Dec::parse(raw)?;
                hold(
                    &mut text,
                    Val::real(value, Dec::ZERO, ExactComplex::literal(raw)),
                );
            } else {
                text.push_str(raw);
            }
        } else if ch.is_ascii_alphabetic() {
            while bytes
                .get(at)
                .is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_')
            {
                at += 1;
            }
            match bindings.get(&source[start..at]) {
                Some(value) => hold(&mut text, value.clone()),
                None => text.push_str(&source[start..at]),
            }
        } else {
            at += ch.len_utf8();
            match ch {
                'π' => {
                    let pi = Some(ExactComplex::pi());
                    hold(&mut text, Val::real(Dec::PI, Dec::ZERO, pi));
                }
                '∠' => text.push('@'),
                'ᴇ' => text.push('~'),
                '@' | '~' | '_' => return Err(invalid("Unexpected token in formula.")),
                _ => text.push(ch),
            }
        }
    }
    Ok((text, operands))
}

fn parse(source: &str, bindings: &BTreeMap<String, Val>, ans: Val, unit: AngleUnit) -> Result<Val> {
    let (text, operands) = prepare(source, bindings)?;
    let expr = parse_polar(&text, &|name| matches!(name, "I" | "PI" | "E" | "ANS"))?;
    let env = Env {
        ans,
        operands: &operands,
        unit,
    };
    eval(&expr, &env)
}

/// Read back an exact complex text that [`ExactComplex::text`] wrote, next to its value.
/// Only the engine's own spelling of a value that agrees with the decimals counts.
fn reuse(text: &str, z: Complex) -> Option<ExactComplex> {
    let plain = |b: u8| b.is_ascii_digit() || b"+-*/()sqrtpi".contains(&b);
    if text.len() > 256 || !text.bytes().all(plain) {
        return None;
    }
    let zero = Val::given(Complex::real(Dec::ZERO), None);
    let value = parse(text, &BTreeMap::new(), zero, AngleUnit::Rad).ok()?;
    value
        .exact
        .filter(|e| e.text() == text && e.agrees_with(z.re, z.im))
}

/// Ans or a letter, with the same meaning of `exact` as in `calc.scientific.document`.
fn answer(value: &str, claim: &ExactClaim) -> Result<Val> {
    let zero = Val::given(Complex::real(Dec::ZERO), None);
    let typed = parse(value, &BTreeMap::new(), zero, AngleUnit::Rad)?;
    let exact = match claim {
        ExactClaim::Unstated => return Ok(typed),
        ExactClaim::Text(text) if typed.z.im.is_zero() => ExactComplex::answer(text, typed.z.re),
        ExactClaim::Text(text) => reuse(text, typed.z),
        ExactClaim::Unproven(_) => None,
    };
    Ok(Val::result(typed.z, [Dec::ZERO; 2], exact))
}

pub fn evaluate(req: Request) -> Result<Output> {
    if req.bindings.len() > MAX_BINDINGS {
        return Err(invalid("Invalid document version or bindings."));
    }
    let claim = |name: &str| match &req.exact {
        None => &ExactClaim::Unstated,
        Some(claims) => claims
            .get(name)
            .unwrap_or(&ExactClaim::Unproven(serde::de::IgnoredAny)),
    };
    let mut bindings = BTreeMap::new();
    for (name, value) in &req.bindings {
        bindings.insert(name.clone(), answer(value, claim(name))?);
    }
    let ans = match (&req.ans, bindings.get("Ans")) {
        (_, Some(value)) => value.clone(),
        (Some(value), None) => answer(value, claim("Ans"))?,
        (None, None) => Val::given(Complex::real(Dec::ZERO), ExactComplex::literal("0")),
    };
    let result = parse(&req.expression, &bindings, ans, req.angle_unit)?;
    let z = result.z;
    let value = if z.im.is_zero() {
        z.re.to_canonical_string()
    } else {
        let mut s = if z.re.is_zero() {
            String::new()
        } else {
            z.re.to_canonical_string()
        };
        if z.im.is_negative() {
            s.push('-')
        } else if !s.is_empty() {
            s.push('+')
        }
        if z.im.abs() != Dec::ONE {
            s.push_str(&z.im.abs().to_canonical_string())
        }
        s.push('i');
        s
    };
    let domain = "Complex decimal arithmetic with principal arguments, roots and logarithms.";
    Ok(Output {
        z,
        value,
        polar: result.polar_form(req.angle_unit)?,
        assurance: if result.exact.is_some() {
            Assurance::exact("principal_complex_expression", domain)
        } else {
            Assurance::decimal("principal_complex_expression", domain)
        },
        exact: result.exact.as_ref().map(ExactComplex::text),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn principal_argument_projections_and_trigonometry() {
        for (expr, unit, expected) in [
            ("Arg(i)", AngleUnit::Deg, "90"),
            ("arg(-1-i)", AngleUnit::Grad, "-150"),
            ("ReP(2+3i)", AngleUnit::Rad, "2"),
            ("ImP(2+3i)", AngleUnit::Rad, "3"),
            ("ConJg(2+3i)", AngleUnit::Deg, "2-3i"),
            ("conj(2+3i)", AngleUnit::Rad, "2-3i"),
            ("sin(30)", AngleUnit::Deg, "0.5"),
            ("Cos(100)", AngleUnit::Grad, "0"),
            ("Tan(45)", AngleUnit::Deg, "1"),
        ] {
            let out = evaluate(Request {
                expression: expr.into(),
                ans: None,
                bindings: BTreeMap::new(),
                exact: None,
                angle_unit: unit,
            })
            .unwrap();
            assert_eq!(out.value, expected, "{expr}");
        }
        let parse = |source: &str, unit| {
            let zero = Val::given(Complex::real(Dec::ZERO), None);
            super::parse(source, &BTreeMap::new(), zero, unit).map(|v| v.z)
        };
        for (expr, expected) in [
            ("sin(i)", Dec::ONE.sinh().unwrap()),
            ("tan(i)", Dec::ONE.tanh().unwrap()),
        ] {
            let z = parse(expr, AngleUnit::Rad).unwrap();
            assert_eq!((z.re, z.im), (Dec::ZERO, expected));
        }
        let z = parse("cos(i)", AngleUnit::Rad).unwrap();
        assert_eq!((z.re, z.im), (Dec::ONE.cosh().unwrap(), Dec::ZERO));
        assert!(parse("tan(90)", AngleUnit::Deg).is_err());
        assert!(parse("arg(0)", AngleUnit::Rad).is_err());
        assert!(parse("rep(i,i)", AngleUnit::Rad).is_err());
    }
}

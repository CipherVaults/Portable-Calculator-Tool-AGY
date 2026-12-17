//! Principal-branch complex expressions for the Calculate worksheet.
use super::{domain, norm, Complex, Result};
use crate::assurance::Assurance;
use crate::formula::{parse_mode, Expr};
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub(super) expression: String,
    pub(super) ans: Option<String>,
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
    #[serde(rename = "methodMetadata")]
    pub assurance: Assurance,
}

fn exp(z: Complex) -> Result<Complex> {
    let r = z.re.exp()?;
    // Exact cardinal phases are common as the decimal PI constant is part of the grammar.
    if z.im.abs() == Dec::PI {
        return Ok(Complex::real(r.neg()));
    }
    Complex::polar(r, z.im, AngleUnit::Rad)
}

// Euler's exponential identities factor into circular functions of the real
// part and hyperbolic functions of the imaginary part (in radians).
fn trig(name: &str, z: Complex, unit: AngleUnit) -> Result<Complex> {
    if name == "TAN" && z.im.is_zero() {
        return Ok(Complex::real(z.re.tan(unit)?));
    }
    let imag = match unit {
        AngleUnit::Rad => z.im,
        AngleUnit::Deg => z.im.mul(Dec::PI.div(Dec::from_i64(180))?)?,
        AngleUnit::Grad => z.im.mul(Dec::PI.div(Dec::from_i64(200))?)?,
    };
    let (s, c) = (z.re.sin(unit)?, z.re.cos(unit)?);
    if name == "TAN" {
        // Divide both sine and cosine by cosh(imag) before dividing them.
        let t = imag.tanh()?;
        return Complex {
            re: s,
            im: c.mul(t)?,
        }
        .div(Complex {
            re: c,
            im: s.mul(t)?.neg(),
        });
    }
    let (sh, ch) = (imag.sinh()?, imag.cosh()?);
    if name == "SIN" {
        Ok(Complex {
            re: s.mul(ch)?,
            im: c.mul(sh)?,
        })
    } else {
        Ok(Complex {
            re: c.mul(ch)?,
            im: s.mul(sh)?.neg(),
        })
    }
}

fn eval(expr: &Expr, ans: Complex, unit: AngleUnit) -> Result<Complex> {
    match expr {
        Expr::Literal(n) => Ok(Complex::real(*n)),
        Expr::Name(n) => match n.as_str() {
            "I" => Ok(Complex {
                re: Dec::ZERO,
                im: Dec::ONE,
            }),
            "PI" => Ok(Complex::real(Dec::PI)),
            "E" => Ok(Complex::real(Dec::E)),
            "ANS" => Ok(ans),
            _ => Err(domain("Unknown complex expression symbol.")),
        },
        Expr::Unary(a) => {
            let z = eval(a, ans, unit)?;
            Ok(Complex {
                re: z.re.neg(),
                im: z.im.neg(),
            })
        }
        Expr::Binary(op, a, b) => {
            let (a, b) = (eval(a, ans, unit)?, eval(b, ans, unit)?);
            match op {
                b'+' => Ok(Complex {
                    re: a.re.add(b.re)?,
                    im: a.im.add(b.im)?,
                }),
                b'-' => Ok(Complex {
                    re: a.re.sub(b.re)?,
                    im: a.im.sub(b.im)?,
                }),
                b'*' => a.mul(b),
                b'/' => a.div(b),
                b'^' if a.re == Dec::E && a.im.is_zero() => exp(b),
                b'^' => a.pow(b),
                _ => Err(domain("Unsupported complex operator.")),
            }
        }
        Expr::Call(name, args) if args.len() == 1 => {
            let z = eval(&args[0], ans, unit)?;
            match name.as_str() {
                "SQRT" => z.sqrt(),
                "EXP" => exp(z),
                "ABS" => Ok(Complex::real(norm(&[z.re, z.im])?)),
                "ARG" => Ok(Complex::real(z.arg(unit)?)),
                "REP" => Ok(Complex::real(z.re)),
                "IMP" => Ok(Complex::real(z.im)),
                "SIN" | "COS" | "TAN" => trig(name, z, unit),
                "LN" => Ok(Complex {
                    re: norm(&[z.re, z.im])?.ln()?,
                    im: z.arg(AngleUnit::Rad)?,
                }),
                "CONJ" | "CONJG" => Ok(Complex {
                    re: z.re,
                    im: z.im.neg(),
                }),
                _ => Err(domain("Unsupported complex function.")),
            }
        }
        _ => Err(domain("Invalid complex expression.")),
    }
}

fn parse(source: &str, ans: Complex, unit: AngleUnit) -> Result<Complex> {
    let normalized = source
        .replace('π', "pi")
        .replace('√', "sqrt")
        .replace('−', "-")
        .replace(['×', '·'], "*")
        .replace('÷', "/");
    eval(&parse_mode(&normalized, true)?, ans, unit)
}

pub fn evaluate(req: Request) -> Result<Output> {
    let zero = Complex::real(Dec::ZERO);
    let ans = match req.ans {
        Some(v) => parse(&v, zero, req.angle_unit)?,
        None => zero,
    };
    let z = parse(&req.expression, ans, req.angle_unit)?;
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
    Ok(Output {
        z,
        value,
        assurance: Assurance::decimal(
            "principal_complex_expression",
            "Complex decimal arithmetic with principal arguments, roots and logarithms.",
        ),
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
                angle_unit: unit,
            })
            .unwrap();
            assert_eq!(out.value, expected, "{expr}");
        }
        let i = Complex::real(Dec::ZERO);
        for (expr, expected) in [
            ("sin(i)", Dec::ONE.sinh().unwrap()),
            ("tan(i)", Dec::ONE.tanh().unwrap()),
        ] {
            let z = parse(expr, i, AngleUnit::Rad).unwrap();
            assert_eq!((z.re, z.im), (Dec::ZERO, expected));
        }
        let z = parse("cos(i)", i, AngleUnit::Rad).unwrap();
        assert_eq!((z.re, z.im), (Dec::ONE.cosh().unwrap(), Dec::ZERO));
        assert!(parse("tan(90)", i, AngleUnit::Deg).is_err());
        assert!(parse("arg(0)", i, AngleUnit::Rad).is_err());
        assert!(parse("rep(i,i)", i, AngleUnit::Rad).is_err());
    }
}

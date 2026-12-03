//! Principal-branch complex expressions for the Calculate worksheet.
use super::{domain, norm, Complex, Result};
use crate::formula::{parse_mode, Expr};
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    expression: String,
    ans: Option<String>,
}

#[derive(Serialize)]
pub struct Output {
    #[serde(flatten)]
    z: Complex,
    value: String,
}

fn exp(z: Complex) -> Result<Complex> {
    let r = z.re.exp()?;
    // Exact cardinal phases are common as the decimal PI constant is part of the grammar.
    if z.im.abs() == Dec::PI {
        return Ok(Complex::real(r.neg()));
    }
    Complex::polar(r, z.im, AngleUnit::Rad)
}

fn root(z: Complex) -> Result<Complex> {
    if z.im.is_zero() {
        let magnitude = z.re.abs().sqrt()?;
        return Ok(if z.re.is_negative() {
            Complex {
                re: Dec::ZERO,
                im: magnitude,
            }
        } else {
            Complex::real(magnitude)
        });
    }
    // Compute the larger component first to avoid cancellation near the negative real axis.
    let r = norm(&[z.re, z.im])?;
    let large = r.mul(Dec::HALF)?.add(z.re.abs().mul(Dec::HALF)?)?.sqrt()?;
    let small = z.im.abs().div(large)?.mul(Dec::HALF)?;
    let (re, im) = if z.re.is_negative() {
        (small, large)
    } else {
        (large, small)
    };
    Ok(Complex {
        re,
        im: if z.im.is_negative() { im.neg() } else { im },
    })
}

fn eval(expr: &Expr, ans: Complex) -> Result<Complex> {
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
            let z = eval(a, ans)?;
            Ok(Complex {
                re: z.re.neg(),
                im: z.im.neg(),
            })
        }
        Expr::Binary(op, a, b) => {
            let (a, b) = (eval(a, ans)?, eval(b, ans)?);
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
            let z = eval(&args[0], ans)?;
            match name.as_str() {
                "SQRT" => root(z),
                "EXP" => exp(z),
                "ABS" => Ok(Complex::real(norm(&[z.re, z.im])?)),
                "LN" => Ok(Complex {
                    re: norm(&[z.re, z.im])?.ln()?,
                    im: z.arg(AngleUnit::Rad)?,
                }),
                "CONJ" => Ok(Complex {
                    re: z.re,
                    im: z.im.neg(),
                }),
                _ => Err(domain("Unsupported complex function.")),
            }
        }
        _ => Err(domain("Invalid complex expression.")),
    }
}

fn parse(source: &str, ans: Complex) -> Result<Complex> {
    let normalized = source
        .replace('π', "pi")
        .replace('√', "sqrt")
        .replace('−', "-")
        .replace(['×', '·'], "*")
        .replace('÷', "/");
    eval(&parse_mode(&normalized, true)?, ans)
}

pub fn evaluate(req: Request) -> Result<Output> {
    let zero = Complex::real(Dec::ZERO);
    let ans = match req.ans {
        Some(v) => parse(&v, zero)?,
        None => zero,
    };
    let z = parse(&req.expression, ans)?;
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
    Ok(Output { z, value })
}

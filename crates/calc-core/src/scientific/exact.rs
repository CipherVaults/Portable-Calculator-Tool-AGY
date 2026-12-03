//! Bounded exact arithmetic for the S⇔D display. A missing representation
//! leaves the 34-digit evaluator in control. Never infer fractions from rounded digits.
use super::{can_start_implicit_factor, AngleUnit, Token, TokenKind, MAX_PAREN_DEPTH};
use std::collections::BTreeMap;

use crate::fraction::{gcd, Fraction};

// One coefficient per square-free radicand. The rational term has radicand 1.
#[derive(Clone, Default)]
struct Sum(BTreeMap<i128, Fraction>);

impl Sum {
    fn term(rad: i128, f: Fraction) -> Self {
        if f.num == 0 {
            Self::default()
        } else {
            Self(BTreeMap::from([(rad, f)]))
        }
    }
    fn constant(n: i128) -> Self {
        Self::term(1, Fraction { num: n, den: 1 })
    }
    fn rational(&self) -> Option<Fraction> {
        if self.0.is_empty() {
            return Some(Fraction { num: 0, den: 1 });
        }
        if self.0.len() != 1 {
            return None;
        }
        self.0.get(&1).copied()
    }
    fn add_term(&mut self, rad: i128, f: Fraction) -> Option<()> {
        let val = match self.0.get(&rad) {
            Some(old) => old.add(f)?,
            None => f,
        };
        if val.num == 0 {
            self.0.remove(&rad);
        } else {
            self.0.insert(rad, val);
        }
        (self.0.len() <= 12).then_some(())
    }
    fn add(mut self, b: Self, sign: i128) -> Option<Self> {
        for (r, c) in b.0 {
            self.add_term(
                r,
                Fraction {
                    num: c.num * sign,
                    ..c
                },
            )?;
        }
        Some(self)
    }
    fn mul(&self, b: &Self) -> Option<Self> {
        let mut out = Self::default();
        for (&r, &a) in &self.0 {
            for (&t, &c) in &b.0 {
                let g = gcd(r, t);
                out.add_term(
                    (r / g).checked_mul(t / g)?,
                    a.mul(c)?.mul(Fraction { num: g, den: 1 })?,
                )?;
            }
        }
        Some(out)
    }
    fn reciprocal(&self) -> Option<Self> {
        let (&rad, &f) = self.0.last_key_value()?;
        if self.0.len() == 1 {
            return Some(Self::term(
                rad,
                Fraction::new(f.den, rad.checked_mul(f.num)?)?,
            ));
        }
        // (a + b√r)⁻¹ = (a − b√r)/(a² − b²r).
        if self.0.len() == 2 && self.0.contains_key(&1) {
            let mut conj = self.clone();
            conj.0.insert(rad, Fraction { num: -f.num, ..f });
            let denom = self.mul(&conj)?.rational()?;
            return conj.mul(&Self::term(1, Fraction::new(denom.den, denom.num)?));
        }
        None
    }
    fn sqrt(&self) -> Option<Self> {
        let f = self.rational()?;
        if f.num < 0 {
            return None;
        }
        if f.num == 0 {
            return Some(Self::default());
        }
        let mut remaining = f.num.checked_mul(f.den)?;
        // Fast path for arbitrarily large exact squares within the i128 envelope.
        let whole = remaining.isqrt();
        if whole * whole == remaining {
            return Some(Self::term(1, Fraction::new(whole, f.den)?));
        }
        if remaining > 100_000_000 {
            return None;
        }
        let mut factor = 1;
        let mut i = 2;
        while i * i <= remaining {
            let square = i * i;
            while remaining % square == 0 {
                remaining /= square;
                factor *= i;
            }
            i += if i == 2 { 1 } else { 2 };
        }
        Some(Self::term(remaining, Fraction::new(factor, f.den)?))
    }
    fn pow(mut self, n: i128) -> Option<Self> {
        if !(-128..=128).contains(&n) {
            return None;
        }
        if n < 0 {
            self = self.reciprocal()?;
        }
        let mut power = n.unsigned_abs();
        let mut out = Self::constant(1);
        while power > 0 {
            if power % 2 == 1 {
                out = out.mul(&self)?
            }
            power /= 2;
            if power > 0 {
                self = self.mul(&self)?;
            }
        }
        Some(out)
    }
    fn render(self) -> String {
        let mut text = String::new();
        for (rad, c) in self.0 {
            if !text.is_empty() {
                text.push(if c.num < 0 { '-' } else { '+' });
            } else if c.num < 0 {
                text.push('-');
            }
            let n = c.num.unsigned_abs();
            if rad == 1 {
                text.push_str(&n.to_string());
            } else {
                if n != 1 {
                    text.push_str(&format!("{n}*"));
                }
                text.push_str(&format!("sqrt({rad})"));
            }
            if c.den != 1 {
                text.push_str(&format!("/{}", c.den));
            }
        }
        if text.is_empty() {
            "0".to_owned()
        } else {
            text
        }
    }
}

struct Reader<'a> {
    tokens: &'a [Token],
    pos: usize,
    ans: Option<&'a str>,
    angle: AngleUnit,
}
impl Reader<'_> {
    fn peek(&self) -> Option<&TokenKind> {
        self.tokens.get(self.pos).map(|t| &t.kind)
    }
    fn expr(&mut self, precedence: u8, depth: usize) -> Option<Sum> {
        use TokenKind::*;
        if depth > MAX_PAREN_DEPTH {
            return None;
        }
        let tok = &self.tokens.get(self.pos)?.kind;
        self.pos += 1;
        let mut lhs = match tok {
            Number(s) => Sum::term(1, Fraction::literal(s)?),
            Bound(value) => Sum::term(1, Fraction::literal(&value.to_canonical_string())?),
            Ident(s) if s == "ans" => Sum::term(1, Fraction::literal(self.ans.unwrap_or("0"))?),
            Minus => self.expr(9, depth + 1)?.mul(&Sum::constant(-1))?,
            Plus => self.expr(9, depth + 1)?,
            Sqrt => self.expr(9, depth + 1)?.sqrt()?,
            LParen => self.parenthesized(depth)?,
            Ident(name) if matches!(self.peek(), Some(LParen)) => {
                self.pos += 1;
                let arg = self.parenthesized(depth)?;
                match name.as_str() {
                    "sqrt" => arg.sqrt()?,
                    "abs" => {
                        let f = arg.rational()?;
                        Sum::term(
                            1,
                            Fraction {
                                num: f.num.abs(),
                                ..f
                            },
                        )
                    }
                    "sin" | "cos" | "tan" => self.special_angle(name, arg.rational()?)?,
                    _ => return None,
                }
            }
            _ => return None,
        };
        while let Some(tok) = self.peek() {
            match tok {
                Bang | Percent | Pow2 | Pow3 => {
                    if 13 < precedence {
                        break;
                    }
                    lhs = match tok {
                        Percent => lhs.mul(&Sum::term(1, Fraction::new(1, 100)?))?,
                        Pow2 => lhs.pow(2)?,
                        Pow3 => lhs.pow(3)?,
                        _ => {
                            let f = lhs.rational()?;
                            if f.den != 1 || !(0..=33).contains(&f.num) {
                                return None;
                            }
                            Sum::constant((1..=f.num).product())
                        }
                    };
                    self.pos += 1;
                    continue;
                }
                _ => {}
            }
            let (power, implicit) = match tok {
                Plus | Minus => (1, false),
                Star | Slash => (2, false),
                Caret => (12, false),
                DecimalExponent => (13, false),
                FractionBar => (11, false),
                _ if self
                    .tokens
                    .get(self.pos)
                    .is_some_and(can_start_implicit_factor) =>
                {
                    (
                        if matches!(tok, Bound(_)) || matches!(tok, Ident(name) if name == "ans") {
                            10
                        } else {
                            8
                        },
                        true,
                    )
                }
                _ => break,
            };
            if power < precedence {
                break;
            }
            let op = tok.clone();
            if !implicit {
                self.pos += 1;
            }
            let rhs = self.expr(if matches!(op, Caret) { 12 } else { power + 1 }, depth + 1)?;
            lhs = match op {
                Plus => lhs.add(rhs, 1)?,
                Minus => lhs.add(rhs, -1)?,
                Slash | FractionBar => lhs.mul(&rhs.reciprocal()?)?,
                DecimalExponent => {
                    let exponent = rhs.rational()?;
                    if exponent.den != 1 {
                        return None;
                    }
                    lhs.mul(&Sum::constant(10).pow(exponent.num)?)?
                }
                Caret => {
                    let f = rhs.rational()?;
                    if f.den != 1 {
                        return None;
                    }
                    lhs.pow(f.num)?
                }
                _ => lhs.mul(&rhs)?,
            };
        }
        Some(lhs)
    }
    fn parenthesized(&mut self, depth: usize) -> Option<Sum> {
        let value = self.expr(0, depth + 1)?;
        if !matches!(self.peek(), Some(TokenKind::RParen)) {
            return None;
        }
        self.pos += 1;
        Some(value)
    }
    fn special_angle(&self, name: &str, arg: Fraction) -> Option<Sum> {
        let deg = match self.angle {
            AngleUnit::Deg => arg,
            AngleUnit::Grad => arg.mul(Fraction::new(9, 10)?)?,
            AngleUnit::Rad if arg.num == 0 => arg,
            _ => return None,
        };
        if deg.den != 1 {
            return None;
        }
        let angle = deg.num.rem_euclid(360);
        let sin = |angle: i128| {
            let reflected = angle % 180;
            let acute = reflected.min(180 - reflected);
            let f = if angle >= 180 { -1 } else { 1 };
            let (r, d) = match acute {
                0 => return Some(Sum::default()),
                30 => (1, 2),
                45 => (2, 2),
                60 => (3, 2),
                90 => (1, 1),
                _ => return None,
            };
            Some(Sum::term(r, Fraction::new(f, d)?))
        };
        match name {
            "sin" => sin(angle),
            "cos" => sin((angle + 90) % 360),
            _ => sin(angle)?.mul(&sin((angle + 90) % 360)?.reciprocal()?),
        }
    }
}

pub(super) fn evaluate(tokens: &[Token], ans: Option<&str>, angle: AngleUnit) -> Option<String> {
    let mut r = Reader {
        tokens,
        pos: 0,
        ans,
        angle,
    };
    let value = r.expr(0, 0)?;
    (r.pos == tokens.len()).then(|| value.render())
}

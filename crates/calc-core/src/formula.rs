//! Bounded expression grammar shared by sheet formulas and recurrence rules.
//! Identifiers are resolved by each caller, never by substituting source text.
use crate::fraction::Fraction;
use calc_num::{AngleUnit, Dec, NumError};

pub(crate) type Result<T> = core::result::Result<T, NumError>;
pub(crate) fn invalid(message: &str) -> NumError {
    NumError::Domain(message.to_owned())
}

#[derive(Clone, Debug)]
pub(crate) enum Expr {
    Literal(Dec),
    Name(String),
    Call(String, Vec<Expr>),
    Unary(Box<Expr>),
    Binary(u8, Box<Expr>, Box<Expr>),
    Range(String, String),
}

pub(crate) trait Context {
    fn name(&self, name: &str) -> Result<Dec>;
    fn call(&self, name: &str, args: &[Expr]) -> Result<Dec>;
    fn angle(&self) -> AngleUnit;
}

impl Expr {
    // An explicit 1/3 must not become a rounded decimal before we decide
    // whether a negative base has a real power. Visit each operand just
    // once, including cell references and the selected branch of IF.
    fn exponent(&self, ctx: &impl Context) -> Result<(Dec, Option<Fraction>)> {
        match self {
            Self::Unary(arg) => {
                let (value, exact) = arg.exponent(ctx)?;
                Ok((
                    value.neg(),
                    exact.and_then(|v| Fraction::new(v.num.checked_neg()?, v.den)),
                ))
            }
            Self::Call(name, args) if name == "IF" => {
                let [condition, yes, no] = args.as_slice() else {
                    return Err(invalid("IF requires a condition and two choices."));
                };
                if condition.evaluate(ctx)?.is_zero() {
                    no.exponent(ctx)
                } else {
                    yes.exponent(ctx)
                }
            }
            Self::Binary(op @ (b'+' | b'-' | b'*' | b'/'), lhs, rhs) => {
                let (a, l) = lhs.exponent(ctx)?;
                let (b, r) = rhs.exponent(ctx)?;
                let value = arithmetic(*op, a, b)?;
                let exact = l.zip(r).and_then(|(x, y)| match op {
                    b'+' => x.add(y),
                    b'-' => x.add(Fraction::new(y.num.checked_neg()?, y.den)?),
                    b'*' => x.mul(y),
                    b'/' => x.mul(Fraction::new(y.den, y.num)?),
                    _ => None,
                });
                Ok((value, exact))
            }
            _ => {
                let value = self.evaluate(ctx)?;
                // Only a written decimal or an integer can introduce a ratio.
                // In particular never approximate a decimal by a nearby 1/3.
                let exact = if let Some(n) = value.to_i64_exact() {
                    Fraction::new(i128::from(n), 1)
                } else if matches!(self, Self::Literal(_)) {
                    Fraction::literal(&value.to_canonical_string())
                } else {
                    None
                };
                Ok((value, exact))
            }
        }
    }
    pub(crate) fn evaluate(&self, ctx: &impl Context) -> Result<Dec> {
        match self {
            Self::Literal(n) => Ok(*n),
            Self::Name(name) => match name.as_str() {
                "PI" => Ok(Dec::PI),
                "TRUE" => Ok(Dec::ONE),
                "FALSE" => Ok(Dec::ZERO),
                _ => ctx.name(name),
            },
            Self::Unary(e) => Ok(e.evaluate(ctx)?.neg()),
            Self::Binary(op, lhs, rhs) => {
                let a = lhs.evaluate(ctx)?;
                if *op == b'^' {
                    // Do not amplify the rounding of Euler's constant.
                    if a == Dec::E && matches!(lhs.as_ref(), Self::Name(n) if n == "E") {
                        return rhs.evaluate(ctx)?.exp();
                    }
                    let (power, ratio) = rhs.exponent(ctx)?;
                    return match ratio {
                        // A product such as (1/3)*3 can be an integer even
                        // when its decimal intermediates round away from it.
                        Some(q) if q.den > 1 || i64::try_from(q.num).is_ok() => {
                            a.pow_rational(q.num, q.den)
                        }
                        _ => a.pow(power),
                    };
                }
                let b = rhs.evaluate(ctx)?;
                match op {
                    b'+' | b'-' | b'*' | b'/' => arithmetic(*op, a, b),

                    b'=' => Ok(Dec::from_i64((a == b) as i64)),
                    b'<' => Ok(Dec::from_i64((a < b) as i64)),
                    b'>' => Ok(Dec::from_i64((a > b) as i64)),
                    1 => Ok(Dec::from_i64((a <= b) as i64)),
                    2 => Ok(Dec::from_i64((a >= b) as i64)),
                    3 => Ok(Dec::from_i64((a != b) as i64)),
                    _ => Err(invalid("Unsupported operator.")),
                }
            }
            Self::Call(name, args) => match (name.as_str(), args.as_slice()) {
                ("IF", [condition, yes, no]) => {
                    if condition.evaluate(ctx)?.is_zero() {
                        no.evaluate(ctx)
                    } else {
                        yes.evaluate(ctx)
                    }
                }
                ("ABS", [a]) => Ok(a.evaluate(ctx)?.abs()),
                ("SQRT", [a]) => a.evaluate(ctx)?.sqrt(),
                ("CBRT", [a]) => a.evaluate(ctx)?.cbrt(),
                ("SIN", [a]) => a.evaluate(ctx)?.sin(ctx.angle()),
                ("COS", [a]) => a.evaluate(ctx)?.cos(ctx.angle()),
                ("TAN", [a]) => a.evaluate(ctx)?.tan(ctx.angle()),
                ("ASIN" | "ARCSIN", [a]) => a.evaluate(ctx)?.asin(ctx.angle()),
                ("ACOS" | "ARCCOS", [a]) => a.evaluate(ctx)?.acos(ctx.angle()),
                ("ATAN" | "ARCTAN", [a]) => a.evaluate(ctx)?.atan(ctx.angle()),
                ("EXP", [a]) => a.evaluate(ctx)?.exp(),
                ("LN", [a]) => a.evaluate(ctx)?.ln(),
                ("LOG" | "LOG10", [a]) => a.evaluate(ctx)?.log10(),
                _ => ctx.call(name, args),
            },
            Self::Range(..) => Err(invalid("A range requires an aggregate function.")),
        }
    }
    pub(crate) fn visit(&self, visit: &mut impl FnMut(&Expr) -> Result<()>) -> Result<()> {
        visit(self)?;
        match self {
            Self::Unary(a) => a.visit(visit)?,
            Self::Binary(_, a, b) => {
                a.visit(visit)?;
                b.visit(visit)?;
            }
            Self::Call(_, args) => {
                for arg in args {
                    arg.visit(visit)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
}

fn arithmetic(op: u8, a: Dec, b: Dec) -> Result<Dec> {
    match op {
        b'+' => a.add(b),
        b'-' => a.sub(b),
        b'*' => a.mul(b),
        b'/' => a.div(b),
        _ => Err(invalid("Unsupported operator.")),
    }
}

// Preserve byte offsets in the original expression. A bare e, or one
// separated from the sign or digits by a space, remains Euler's constant.
pub(crate) fn exponent_end(src: &[u8], pos: usize) -> usize {
    if !matches!(src.get(pos), Some(b'e' | b'E')) {
        return pos;
    }
    let tail = &src[pos + 1..];
    let sign = if tail.starts_with("−".as_bytes()) {
        '−'.len_utf8()
    } else {
        usize::from(matches!(tail.first(), Some(b'+' | b'-')))
    };
    let count = tail[sign..]
        .iter()
        .take_while(|b| b.is_ascii_digit())
        .count();
    if count == 0 {
        pos
    } else {
        pos + 1 + sign + count
    }
}

// Sheet fill must skip exactly the same numeric prefix as the evaluator.
// In 1e2A1 the E2 belongs to the number, but A1 is a relative reference.
pub(crate) fn number_end(src: &[u8], mut pos: usize) -> usize {
    while src
        .get(pos)
        .is_some_and(|b| b.is_ascii_digit() || *b == b'.')
    {
        pos += 1;
    }
    exponent_end(src, pos)
}

struct Parser<'a> {
    src: &'a [u8],
    pos: usize,
    nodes: usize,
    implicit: bool,
    /// Accept `@` for ∠ and `~` for ᴇ, which only complex expressions use.
    polar: bool,
    is_variable: &'a dyn Fn(&str) -> bool,
}

impl Parser<'_> {
    fn peek(&mut self) -> Option<u8> {
        while self.src.get(self.pos).is_some_and(u8::is_ascii_whitespace) {
            self.pos += 1;
        }
        self.src.get(self.pos).copied()
    }
    fn take(&mut self, byte: u8) -> bool {
        if self.peek() == Some(byte) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn identifier(&mut self) -> Result<String> {
        self.peek();
        let start = self.pos;
        while self
            .src
            .get(self.pos)
            .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'$' || *c == b'_')
        {
            self.pos += 1;
        }
        if self.pos == start {
            return Err(invalid("Expected an identifier."));
        }
        Ok(String::from_utf8_lossy(&self.src[start..self.pos]).to_ascii_uppercase())
    }
    fn expr(&mut self, min: u8, depth: usize) -> Result<Expr> {
        if depth > 32 || self.nodes >= 96 {
            return Err(invalid("Formula complexity limit exceeded."));
        }
        self.nodes += 1;
        let mut left = match self.peek() {
            Some(b'-' | b'+') => {
                let minus = self.take(b'-');
                if !minus {
                    self.pos += 1;
                }
                // The operand of ᴇ is one number, signed or not: 2ᴇ-3i is (2ᴇ-3)×i.
                let a = self.expr(if min > 9 { min } else { 7 }, depth + 1)?;
                if minus {
                    Expr::Unary(Box::new(a))
                } else {
                    a
                }
            }
            Some(b'(') => {
                self.pos += 1;
                let a = self.expr(0, depth + 1)?;
                if !self.take(b')') {
                    return Err(invalid("Missing closing parenthesis."));
                }
                a
            }
            Some(b'0'..=b'9' | b'.') => {
                let start = self.pos;
                self.pos = number_end(self.src, start);
                Expr::Literal(Dec::parse(&String::from_utf8_lossy(
                    &self.src[start..self.pos],
                ))?)
            }
            Some(b'A'..=b'Z' | b'a'..=b'z' | b'$' | b'_') => {
                let name = self.identifier()?;
                if !(self.implicit && (self.is_variable)(&name)) && self.take(b'(') {
                    let mut args = Vec::new();
                    if !self.take(b')') {
                        loop {
                            args.push(self.expr(0, depth + 1)?);
                            if self.take(b')') {
                                break;
                            }
                            if !self.take(b',') {
                                return Err(invalid("Expected comma or closing parenthesis."));
                            }
                        }
                    }
                    Expr::Call(name, args)
                } else if self.take(b':') {
                    Expr::Range(name, self.identifier()?)
                } else {
                    Expr::Name(name)
                }
            }
            _ => return Err(invalid("Missing formula operand.")),
        };
        while let Some(op) = self.peek() {
            let implied =
                self.implicit && matches!(op, b'(' | b'A'..=b'Z' | b'a'..=b'z' | b'_' | b'$');
            let op = if implied { b'*' } else { op };
            let precedence = if implied {
                7
            } else {
                match op {
                    b'=' | b'<' | b'>' => 1,
                    b'+' | b'-' => 3,
                    b'*' | b'/' => 5,
                    b'@' if self.polar => 6,
                    b'^' => 8,
                    b'~' if self.polar => 9,
                    _ => break,
                }
            };
            if precedence < min {
                break;
            }
            if !implied {
                self.pos += 1;
            }
            let op = match op {
                b'<' if self.take(b'=') => 1,
                b'>' if self.take(b'=') => 2,
                b'<' if self.take(b'>') => 3,
                _ => op,
            };
            let rhs = self.expr(
                if matches!(op, b'^' | b'@') {
                    precedence
                } else {
                    precedence + 1
                },
                depth + 1,
            )?;
            left = Expr::Binary(op, Box::new(left), Box::new(rhs));
        }
        Ok(left)
    }
}

pub(crate) fn parse(source: &str) -> Result<Expr> {
    parse_mode(source, false)
}

pub(crate) fn parse_mode(source: &str, implicit: bool) -> Result<Expr> {
    parse_bound(source, implicit, &[])
}

pub(crate) fn parse_bound(source: &str, implicit: bool, bound_names: &[&str]) -> Result<Expr> {
    parse_with(source, implicit, &|name| {
        bound_names.contains(&name) || matches!(name, "I" | "PI" | "E" | "ANS")
    })
}

// Callers distinguish a value followed by a group (A1, n) from a
// function or sequence call (CellSum, e). Names stay in the syntax tree.
pub(crate) fn parse_with(
    source: &str,
    implicit: bool,
    is_variable: &dyn Fn(&str) -> bool,
) -> Result<Expr> {
    parse_grammar(source, implicit, false, is_variable)
}

/// Implicit products and the two operators of [`Parser::polar`].
pub(crate) fn parse_polar(source: &str, is_variable: &dyn Fn(&str) -> bool) -> Result<Expr> {
    parse_grammar(source, true, true, is_variable)
}

fn parse_grammar(
    source: &str,
    implicit: bool,
    polar: bool,
    is_variable: &dyn Fn(&str) -> bool,
) -> Result<Expr> {
    if source.len() > 1024 {
        return Err(invalid("Formula exceeds 1024 bytes."));
    }
    let normalized;
    let source = if source.contains('−') {
        normalized = source.replace('−', "-");
        normalized.as_str()
    } else {
        source
    };
    let mut parser = Parser {
        src: source.as_bytes(),
        pos: 0,
        nodes: 0,
        implicit,
        polar,
        is_variable,
    };
    let ast = parser.expr(0, 0)?;
    if parser.peek().is_some() {
        return Err(invalid("Unexpected token in formula."));
    }
    Ok(ast)
}

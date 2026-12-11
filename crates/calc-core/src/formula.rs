//! Bounded expression grammar shared by sheet formulas and recurrence rules.
//! Identifiers are resolved by each caller, never by substituting source text.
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
                let (a, b) = (lhs.evaluate(ctx)?, rhs.evaluate(ctx)?);
                match op {
                    b'+' => a.add(b),
                    b'-' => a.sub(b),
                    b'*' => a.mul(b),
                    b'/' => a.div(b),
                    // `E^x` bound to the constant e is exp(x); raising the rounded constant
                    // multiplies its rounding error by |x|.
                    b'^' if a == Dec::E && matches!(lhs.as_ref(), Self::Name(n) if n == "E") => {
                        b.exp()
                    }
                    b'^' => a.pow(b),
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

struct Parser<'a> {
    src: &'a [u8],
    pos: usize,
    nodes: usize,
    implicit: bool,
    bound_names: &'a [&'a str],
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
                let a = self.expr(6, depth + 1)?;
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
                while self
                    .src
                    .get(self.pos)
                    .is_some_and(|b| b.is_ascii_digit() || *b == b'.')
                {
                    self.pos += 1;
                }
                let exp_start = self.pos + 1;
                let digits_start =
                    exp_start + usize::from(matches!(self.src.get(exp_start), Some(b'+' | b'-')));
                if matches!(self.src.get(self.pos), Some(b'e' | b'E'))
                    && self.src.get(digits_start).is_some_and(u8::is_ascii_digit)
                {
                    self.pos += 1;
                    if matches!(self.src.get(self.pos), Some(b'+' | b'-')) {
                        self.pos += 1;
                    }
                    while self.src.get(self.pos).is_some_and(u8::is_ascii_digit) {
                        self.pos += 1;
                    }
                }
                Expr::Literal(Dec::parse(&String::from_utf8_lossy(
                    &self.src[start..self.pos],
                ))?)
            }
            Some(b'A'..=b'Z' | b'a'..=b'z' | b'$' | b'_') => {
                let name = self.identifier()?;
                let variable = self.bound_names.contains(&name.as_str());
                if !(self.implicit
                    && (variable || matches!(name.as_str(), "I" | "PI" | "E" | "ANS")))
                    && self.take(b'(')
                {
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
            let implied = self.implicit && matches!(op, b'(' | b'A'..=b'Z' | b'a'..=b'z' | b'_');
            let op = if implied { b'*' } else { op };
            let precedence = if implied {
                6
            } else {
                match op {
                    b'=' | b'<' | b'>' => 1,
                    b'+' | b'-' => 3,
                    b'*' | b'/' => 5,
                    b'^' => 7,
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
                if op == b'^' {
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
    if source.len() > 1024 {
        return Err(invalid("Formula exceeds 1024 bytes."));
    }
    let mut parser = Parser {
        src: source.as_bytes(),
        pos: 0,
        nodes: 0,
        implicit,
        bound_names,
    };
    let ast = parser.expr(0, 0)?;
    if parser.peek().is_some() {
        return Err(invalid("Unexpected token in formula."));
    }
    Ok(ast)
}

//! A negative base has a real branch when the *written* exponent reduces
//! to a fraction with odd denominator. Never guess a fraction from a float.
use super::{GraphSpan, OpCode};

#[derive(Clone, Copy)]
struct Ratio {
    num: i32,
    den: i32,
}

impl Ratio {
    fn new(n: i64, d: i64) -> Option<Self> {
        if d == 0 {
            return None;
        }
        let (mut a, mut b) = (n.checked_abs()?, d.checked_abs()?);
        while b != 0 {
            (a, b) = (b, a % b);
        }
        Some(Self {
            num: i32::try_from(n / a * d.signum()).ok()?,
            den: i32::try_from(d.abs() / a).ok()?,
        })
    }

    fn literal(text: &str) -> Option<Self> {
        let (mantissa, power) = match text.split_once(['E', 'e']) {
            Some((m, e)) => (m, e.parse::<i32>().ok()?),
            None => (text, 0),
        };
        let mut n = 0_i64;
        let mut scale = power;
        let mut decimal = false;
        for c in mantissa.bytes() {
            if c == b'.' && !decimal {
                decimal = true;
            } else if c.is_ascii_digit() {
                n = n.checked_mul(10)?.checked_add(i64::from(c - b'0'))?;
                scale = scale.checked_sub(i32::from(decimal))?;
            } else {
                // Named constants, bound parameters and variables have no
                // literal numerator and denominator in the formula.
                return None;
            }
        }
        let factor = 10_i64.checked_pow(scale.unsigned_abs())?;
        if scale < 0 {
            Self::new(n, factor)
        } else {
            Self::new(n.checked_mul(factor)?, 1)
        }
    }

    fn value(self) -> f64 {
        f64::from(self.num) / f64::from(self.den)
    }

    fn combine(self, op: OpCode, rhs: Self) -> Option<Self> {
        let (a, b, c, d) = (
            i64::from(self.num),
            i64::from(self.den),
            i64::from(rhs.num),
            i64::from(rhs.den),
        );
        let (x, y) = (self.value(), rhs.value());
        let (n, den, computed) = match op {
            OpCode::Add => ((a * d).checked_add(b * c)?, b * d, x + y),
            OpCode::Sub => ((a * d).checked_sub(b * c)?, b * d, x - y),
            OpCode::Mul => (a * c, b * d, x * y),
            OpCode::Div => (a * d, b * c, x / y),
            _ => return None,
        };
        let exact = Self::new(n, den)?;
        // Do not mark a rounded or cancelled result with a sign that
        // disagrees with the expression the graph VM actually evaluates.
        (exact.value() == computed).then_some(exact)
    }
}

// Only active while compiling a formula with a power. Preserve the original
// bytecode size, stack limits and binary64 evaluation at every sample.
pub(super) struct Exponents<'a> {
    source: &'a str,
    stack: Vec<Option<Ratio>>,
}

impl<'a> Exponents<'a> {
    pub(super) fn new(source: &'a str) -> Self {
        Self {
            source,
            stack: Vec::new(),
        }
    }

    pub(super) fn track(&mut self, mut op: OpCode, span: GraphSpan) -> OpCode {
        use OpCode::*;
        let exact = match op {
            PushConst(v) => self
                .source
                .get(span.start..span.end)
                .and_then(|s| Ratio::literal(&super::ascii_literal(s)))
                .filter(|r| r.value() == v),
            PushX | PushY => None,
            Add | Sub | Mul | Div | Mod | Min | Max | Pow | OddPower { .. } => {
                let right = self.stack.pop().flatten();
                let left = self.stack.pop().flatten();
                if op == Pow {
                    if let Some(r) = right.filter(|r| r.den > 1 && r.den % 2 == 1) {
                        op = OddPower {
                            odd_numerator: r.num % 2 != 0,
                        };
                    }
                }
                left.zip(right).and_then(|(a, b)| a.combine(op, b))
            }
            Neg => self
                .stack
                .pop()
                .flatten()
                .and_then(|r| Ratio::new(-i64::from(r.num), i64::from(r.den))),
            _ => {
                self.stack.pop();
                None
            }
        };
        self.stack.push(exact);
        op
    }
}

impl OpCode {
    pub(super) fn power(self, a: f64, b: f64) -> f64 {
        match self {
            Self::OddPower { odd_numerator } if a < 0.0 => {
                let v = libm::pow(-a, b);
                if odd_numerator {
                    -v
                } else {
                    v
                }
            }
            _ => libm::pow(a, b),
        }
    }

    pub(super) fn power_slope(self, a: f64, b: f64) -> f64 {
        match self {
            Self::OddPower { odd_numerator } if a < 0.0 => {
                let v = b * libm::pow(-a, b - 1.);
                if odd_numerator {
                    v
                } else {
                    -v
                }
            }
            _ => b * libm::pow(a, b - 1.),
        }
    }
}

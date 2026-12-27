//! Expression lexer, recursive-descent parser, and stack-based bytecode compiler
//! for deterministic `libm`-only `y = f(x)` evaluation.
#![forbid(unsafe_code)]
mod exponent;
mod integration;
pub(crate) use integration::Landmarks;
mod levels;
mod offset;
mod poles;
mod quadratic;
mod tangent;
mod wave;
pub use tangent::DerivativeStatus;
pub(crate) use tangent::{angle_scale, DerivativeEvaluation, DerivativeMethod};
pub use wave::WaveBand;

use serde::{Deserialize, Serialize};

/// Maximum UTF-8 byte length of a single graphing expression.
pub const MAX_EXPR_BYTES: usize = 2048;

/// Maximum lexer token count permitted in a single expression.
pub const MAX_TOKENS: usize = 512;

/// Maximum nesting/recursion depth (parentheses, unary/power chains, function calls).
pub const MAX_DEPTH: usize = 64;

/// Maximum bytecode instruction count emitted for a single expression.
pub const MAX_OPS: usize = 512;

/// Maximum VM operand stack depth.
pub const MAX_STACK: usize = 128;

/// Mathematical constant pi (`f64`).
const PI: f64 = core::f64::consts::PI;

/// Mathematical constant tau = 2*pi (`f64`).
const TAU: f64 = core::f64::consts::TAU;

/// Mathematical constant e (`f64`).
const E: f64 = core::f64::consts::E;

/// Angle unit for trigonometric functions in graphing mode.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AngleUnit {
    #[default]
    Rad,
    Deg,
    Grad,
}

/// Byte offset span within the input expression string.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct GraphSpan {
    pub start: usize,
    pub end: usize,
}

/// Structured error returned by `graph-core`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GraphError {
    pub code: &'static str,
    pub field: Option<String>,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<GraphSpan>,
}

impl GraphError {
    pub fn new(
        code: &'static str,
        field: Option<String>,
        message: impl Into<String>,
        span: Option<GraphSpan>,
    ) -> Self {
        Self {
            code,
            field,
            message: message.into(),
            span,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum TokenKind {
    Number(f64),
    Bound(f64),
    Ident(String),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    Sqrt,
    Cbrt,
    Pow2,
    Pow3,
    LParen,
    RParen,
    Comma,
    Equals,
}

#[derive(Debug, Clone, PartialEq)]
struct Token {
    kind: TokenKind,
    span: GraphSpan,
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

fn ascii_literal(s: &str) -> std::borrow::Cow<'_, str> {
    if s.contains('−') {
        std::borrow::Cow::Owned(s.replace('−', "-"))
    } else {
        std::borrow::Cow::Borrowed(s)
    }
}

fn tokenize(input: &str) -> Result<Vec<Token>, GraphError> {
    if input.len() > MAX_EXPR_BYTES {
        return Err(GraphError::new(
            "expression_too_long",
            Some("expression".to_string()),
            format!("Expression exceeds maximum length of {MAX_EXPR_BYTES} bytes."),
            Some(GraphSpan {
                start: MAX_EXPR_BYTES,
                end: input.len(),
            }),
        ));
    }

    let mut tokens = Vec::new();
    let bytes = input.as_bytes();
    let mut i = 0usize;

    while i < input.len() {
        let rest = input.get(i..).unwrap_or("");
        let Some(ch) = rest.chars().next() else {
            break;
        };
        let ch_len = ch.len_utf8();

        if ch.is_whitespace() {
            i += ch_len;
            continue;
        }

        if tokens.len() >= MAX_TOKENS {
            return Err(GraphError::new(
                "expression_too_complex",
                Some("expression".to_string()),
                format!("Expression exceeds maximum of {MAX_TOKENS} tokens."),
                Some(GraphSpan {
                    start: i,
                    end: input.len(),
                }),
            ));
        }

        let next_byte = bytes.get(i + 1).copied();
        if ch.is_ascii_digit() || (ch == '.' && next_byte.is_some_and(|b| b.is_ascii_digit())) {
            let start = i;
            let mut seen_dot = false;
            while i < bytes.len() {
                let b = bytes[i];
                if b.is_ascii_digit() {
                    i += 1;
                } else if b == b'.' && !seen_dot {
                    seen_dot = true;
                    i += 1;
                } else {
                    break;
                }
            }
            i = exponent_end(bytes, i);
            // Implicit multiplication accepts 2π and (2)3. Two bare literals
            // are ambiguous, especially repeated decimals and pasted digit groups.
            if let Some(Token {
                kind: TokenKind::Number(_),
                span,
            }) = tokens.last()
            {
                let message = if start == span.end {
                    "Remove the extra decimal point or insert an operator."
                } else {
                    "Use an operator between numbers."
                };
                return Err(GraphError::new(
                    "syntax_error",
                    Some("expression".to_string()),
                    message.to_string(),
                    Some(GraphSpan { start, end: i }),
                ));
            }
            let slice = input.get(start..i).unwrap_or("");
            let span = GraphSpan { start, end: i };
            let val: f64 = ascii_literal(slice).parse().map_err(|_| {
                GraphError::new(
                    "syntax_error",
                    Some("expression".to_string()),
                    format!("Invalid number literal '{slice}'."),
                    Some(span),
                )
            })?;
            if !val.is_finite() {
                return Err(GraphError::new(
                    "overflow",
                    Some("expression".to_string()),
                    format!("Number literal '{slice}' overflows IEEE-754 f64."),
                    Some(span),
                ));
            }
            tokens.push(Token {
                kind: TokenKind::Number(val),
                span,
            });
            continue;
        }

        if ch == 'π' || ch == 'θ' {
            tokens.push(Token {
                kind: TokenKind::Ident(if ch == 'θ' { "theta" } else { "pi" }.to_string()),
                span: GraphSpan {
                    start: i,
                    end: i + ch_len,
                },
            });
            i += ch_len;
            continue;
        }

        if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            i += ch_len;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let raw = input.get(start..i).unwrap_or("");
            tokens.push(Token {
                kind: TokenKind::Ident(raw.to_ascii_lowercase()),
                span: GraphSpan { start, end: i },
            });
            continue;
        }

        let span = GraphSpan {
            start: i,
            end: i + ch_len,
        };
        let kind = match ch {
            '+' => TokenKind::Plus,
            '-' | '−' => TokenKind::Minus,
            '*' | '×' | '·' => TokenKind::Star,
            '/' | '÷' => TokenKind::Slash,
            '^' => TokenKind::Caret,
            '√' => TokenKind::Sqrt,
            '∛' => TokenKind::Cbrt,
            '²' => TokenKind::Pow2,
            '³' => TokenKind::Pow3,
            '(' => TokenKind::LParen,
            ')' => TokenKind::RParen,
            ',' => TokenKind::Comma,
            '=' => TokenKind::Equals,
            _ => {
                return Err(GraphError::new(
                    "syntax_error",
                    Some("expression".to_string()),
                    format!("Unexpected character '{ch}'."),
                    Some(span),
                ));
            }
        };
        tokens.push(Token { kind, span });
        i += ch_len;
    }

    Ok(tokens)
}

/// Stack-machine bytecode opcode executed using exclusively `libm` transcendentals.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum OpCode {
    PushConst(f64),
    PushX,
    PushY,
    Add,
    Sub,
    Mul,
    Div,
    Pow,
    /// A non-integer constant power proven to have an odd denominator.
    OddPower {
        odd_numerator: bool,
    },
    Mod,
    Min,
    Max,
    Neg,
    Sq,
    Cube,
    Sin,
    Cos,
    Tan,
    Asin,
    Acos,
    Atan,
    Sinh,
    Cosh,
    Tanh,
    Asinh,
    Acosh,
    Atanh,
    Ln,
    Log10,
    Log2,
    Exp,
    Sqrt,
    Cbrt,
    Abs,
    Floor,
    Ceil,
    Round,
    Sign,
}

/// Compiled stack-based bytecode program for a single `y = f(x)` expression.
#[derive(Debug, Clone)]
pub struct CompiledProgram {
    ops: Vec<OpCode>,
    angle_unit: AngleUnit,
}

impl CompiledProgram {
    /// Returns the number of bytecode instructions in this program.
    pub fn op_count(&self) -> usize {
        self.ops.len()
    }

    pub(crate) fn ops(&self) -> &[OpCode] {
        &self.ops
    }

    pub(crate) fn angle_unit(&self) -> AngleUnit {
        self.angle_unit
    }

    /// Evaluates the compiled bytecode at `x` with zero heap allocation and
    /// 100% deterministic `libm`-only math (bit-identical across native & wasm32).
    pub fn eval(&self, x: f64) -> f64 {
        self.eval_pair(x, 0.0)
    }

    pub(crate) fn eval_pair(&self, x: f64, y: f64) -> f64 {
        self.eval_observed(x, y, |_| {})
    }

    /// Whether a 0 that the function returns at `x` depends on a product,
    /// quotient, exponential or power that rounded a nonzero result to 0
    /// there (exp(-1000), 2^-2000, 1e-300^2, -exp(-745)/(1+x^2), or a
    /// nonzero divided by an overflowed denominator): evaluating
    /// again with each such result replaced by the smallest number of the
    /// same sign no longer gives 0. A product like
    /// (x-30)*(1+exp(-x^2)) at 30 is a true zero; exp(x) at -750 is not.
    pub(crate) fn zero_depends_on_underflow(&self, x: f64) -> bool {
        self.eval_nudged(x) != 0.0
    }

    /// The value with every underflowed product, quotient, exponential or
    /// power replaced by the smallest number of its sign: it carries the sign
    /// that rounding to 0 hid (x^3*(x-1) just right of 0 is negative).
    pub(crate) fn eval_nudged(&self, x: f64) -> f64 {
        self.eval_core(x, 0.0, |_| {}, true)
    }

    // Only quadrature records which powers and exponentials survive
    // rounding. Other users keep the ordinary allocation-free evaluator.
    fn eval_observed(&self, x: f64, y: f64, observed: impl Fn(usize)) -> f64 {
        self.eval_core(x, y, observed, false)
    }

    /// With `nudge`, a product, quotient, exponential or power whose nonzero
    /// result rounded to 0 yields the smallest subnormal of that zero's sign.
    fn eval_core(&self, x: f64, y: f64, observed: impl Fn(usize), nudge: bool) -> f64 {
        let mut stack = [0.0_f64; MAX_STACK];
        let mut sp = 0usize;
        let unit = self.angle_unit;

        for (index, &op) in self.ops.iter().enumerate() {
            match op {
                OpCode::PushConst(v) => {
                    if sp >= MAX_STACK {
                        return f64::NAN;
                    }
                    stack[sp] = v;
                    sp += 1;
                }
                OpCode::PushX | OpCode::PushY => {
                    if sp >= MAX_STACK {
                        return f64::NAN;
                    }
                    stack[sp] = if op == OpCode::PushX { x } else { y };
                    sp += 1;
                }
                OpCode::Add => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] += stack[sp];
                }
                OpCode::Sub => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] -= stack[sp];
                }
                OpCode::Mul => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    let (a, b) = (stack[sp - 1], stack[sp]);
                    stack[sp - 1] *= b;
                    if nudge && stack[sp - 1] == 0.0 && a != 0.0 && b != 0.0 && b.is_finite() {
                        stack[sp - 1] = libm::copysign(f64::from_bits(1), stack[sp - 1]);
                    }
                }
                OpCode::Div => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    let (a, b) = (stack[sp - 1], stack[sp]);
                    stack[sp - 1] /= b;
                    // A quotient of a nonzero by an overflowed (infinite)
                    // denominator is a tiny number, not 0: 1/(1+exp(-x)).
                    if nudge && stack[sp - 1] == 0.0 && a != 0.0 && b != 0.0 && !a.is_nan() {
                        stack[sp - 1] = libm::copysign(f64::from_bits(1), stack[sp - 1]);
                    }
                }
                OpCode::Pow | OpCode::OddPower { .. } => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    let base = stack[sp - 1];
                    stack[sp - 1] = op.power(base, stack[sp]);
                    if base == 0.0 || stack[sp - 1] != 0.0 {
                        observed(index);
                    } else if nudge {
                        stack[sp - 1] = libm::copysign(f64::from_bits(1), stack[sp - 1]);
                    }
                }
                OpCode::Mod => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] = libm::fmod(stack[sp - 1], stack[sp]);
                }
                OpCode::Min => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] = libm::fmin(stack[sp - 1], stack[sp]);
                }
                OpCode::Max => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] = libm::fmax(stack[sp - 1], stack[sp]);
                }
                OpCode::Neg => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = -stack[sp - 1];
                }
                OpCode::Sq => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    let v = stack[sp - 1];
                    stack[sp - 1] = v * v;
                }
                OpCode::Cube => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    let v = stack[sp - 1];
                    stack[sp - 1] = v * v * v;
                }
                OpCode::Sin => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = eval_sin(stack[sp - 1], unit);
                }
                OpCode::Cos => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = eval_cos(stack[sp - 1], unit);
                }
                OpCode::Tan => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = eval_tan(stack[sp - 1], unit);
                }
                OpCode::Asin => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = from_rad(libm::asin(stack[sp - 1]), unit);
                }
                OpCode::Acos => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = from_rad(libm::acos(stack[sp - 1]), unit);
                }
                OpCode::Atan => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = from_rad(libm::atan(stack[sp - 1]), unit);
                }
                OpCode::Sinh => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::sinh(stack[sp - 1]);
                }
                OpCode::Cosh => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::cosh(stack[sp - 1]);
                }
                OpCode::Tanh => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::tanh(stack[sp - 1]);
                }
                OpCode::Asinh => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::asinh(stack[sp - 1]);
                }
                OpCode::Acosh => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::acosh(stack[sp - 1]);
                }
                OpCode::Atanh => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::atanh(stack[sp - 1]);
                }
                OpCode::Ln => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    let v = stack[sp - 1];
                    stack[sp - 1] = if v <= 0.0 { f64::NAN } else { libm::log(v) };
                }
                OpCode::Log10 => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    let v = stack[sp - 1];
                    stack[sp - 1] = if v <= 0.0 { f64::NAN } else { libm::log10(v) };
                }
                OpCode::Log2 => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    let v = stack[sp - 1];
                    stack[sp - 1] = if v <= 0.0 { f64::NAN } else { libm::log2(v) };
                }
                OpCode::Exp => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::exp(stack[sp - 1]);
                    if stack[sp - 1] != 0.0 {
                        observed(index);
                    } else if nudge {
                        stack[sp - 1] = f64::from_bits(1);
                    }
                }
                OpCode::Sqrt => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    let v = stack[sp - 1];
                    stack[sp - 1] = if v < 0.0 { f64::NAN } else { libm::sqrt(v) };
                }
                OpCode::Cbrt => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::cbrt(stack[sp - 1]);
                }
                OpCode::Abs => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::fabs(stack[sp - 1]);
                }
                OpCode::Floor => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::floor(stack[sp - 1]);
                }
                OpCode::Ceil => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::ceil(stack[sp - 1]);
                }
                OpCode::Round => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = libm::round(stack[sp - 1]);
                }
                OpCode::Sign => {
                    if sp < 1 {
                        return f64::NAN;
                    }
                    let v = stack[sp - 1];
                    stack[sp - 1] = if v.is_nan() {
                        f64::NAN
                    } else if v > 0.0 {
                        1.0
                    } else if v < 0.0 {
                        -1.0
                    } else {
                        0.0
                    };
                }
            }
        }

        if sp == 1 {
            let out = stack[0];
            if out == 0.0 {
                0.0
            } else {
                out
            }
        } else {
            f64::NAN
        }
    }
}

pub(crate) fn eval_sin(v: f64, unit: AngleUnit) -> f64 {
    match unit {
        AngleUnit::Rad => libm::sin(v),
        AngleUnit::Deg => {
            let r = libm::fmod(v, 360.0);
            if r == 0.0 || libm::fabs(r) == 180.0 {
                0.0
            } else {
                libm::sin(r * (PI / 180.0))
            }
        }
        AngleUnit::Grad => {
            let r = libm::fmod(v, 400.0);
            if r == 0.0 || libm::fabs(r) == 200.0 {
                0.0
            } else {
                libm::sin(r * (PI / 200.0))
            }
        }
    }
}

pub(crate) fn eval_cos(v: f64, unit: AngleUnit) -> f64 {
    match unit {
        AngleUnit::Rad => libm::cos(v),
        AngleUnit::Deg => {
            let r = libm::fmod(v, 360.0);
            let a = libm::fabs(r);
            if a == 90.0 || a == 270.0 {
                0.0
            } else {
                libm::cos(r * (PI / 180.0))
            }
        }
        AngleUnit::Grad => {
            let r = libm::fmod(v, 400.0);
            let a = libm::fabs(r);
            if a == 100.0 || a == 300.0 {
                0.0
            } else {
                libm::cos(r * (PI / 200.0))
            }
        }
    }
}

fn eval_tan(v: f64, unit: AngleUnit) -> f64 {
    match unit {
        AngleUnit::Rad => libm::tan(v),
        AngleUnit::Deg => {
            let r = libm::fmod(v, 180.0);
            if libm::fabs(r) == 90.0 {
                f64::NAN
            } else if r == 0.0 {
                0.0
            } else {
                libm::tan(r * (PI / 180.0))
            }
        }
        AngleUnit::Grad => {
            let r = libm::fmod(v, 200.0);
            if libm::fabs(r) == 100.0 {
                f64::NAN
            } else if r == 0.0 {
                0.0
            } else {
                libm::tan(r * (PI / 200.0))
            }
        }
    }
}

fn from_rad(v: f64, unit: AngleUnit) -> f64 {
    match unit {
        AngleUnit::Rad => v,
        AngleUnit::Deg => v * (180.0 / PI),
        AngleUnit::Grad => v * (200.0 / PI),
    }
}

fn is_infix_ident(name: &str) -> bool {
    name == "mod"
}

fn can_start_implicit_factor(tok: &Token) -> bool {
    match &tok.kind {
        TokenKind::Number(_)
        | TokenKind::Bound(_)
        | TokenKind::LParen
        | TokenKind::Sqrt
        | TokenKind::Cbrt => true,
        TokenKind::Ident(name) => !is_infix_ident(name),
        _ => false,
    }
}

fn is_tight_implicit_factor(tok: &Token) -> bool {
    match &tok.kind {
        TokenKind::Bound(_) => true,
        TokenKind::Ident(name) => !is_infix_ident(name) && function_arity(name).is_none(),
        _ => false,
    }
}

fn function_arity(name: &str) -> Option<(usize, OpCode)> {
    match name {
        "sin" => Some((1, OpCode::Sin)),
        "cos" => Some((1, OpCode::Cos)),
        "tan" => Some((1, OpCode::Tan)),
        "asin" | "arcsin" => Some((1, OpCode::Asin)),
        "acos" | "arccos" => Some((1, OpCode::Acos)),
        "atan" | "arctan" => Some((1, OpCode::Atan)),
        "sinh" => Some((1, OpCode::Sinh)),
        "cosh" => Some((1, OpCode::Cosh)),
        "tanh" => Some((1, OpCode::Tanh)),
        "asinh" => Some((1, OpCode::Asinh)),
        "acosh" => Some((1, OpCode::Acosh)),
        "atanh" => Some((1, OpCode::Atanh)),
        "ln" => Some((1, OpCode::Ln)),
        "log" | "log10" => Some((1, OpCode::Log10)),
        "log2" => Some((1, OpCode::Log2)),
        "exp" => Some((1, OpCode::Exp)),
        "sqrt" => Some((1, OpCode::Sqrt)),
        "cbrt" => Some((1, OpCode::Cbrt)),
        "abs" => Some((1, OpCode::Abs)),
        "floor" => Some((1, OpCode::Floor)),
        "ceil" => Some((1, OpCode::Ceil)),
        "round" => Some((1, OpCode::Round)),
        "sign" | "sgn" => Some((1, OpCode::Sign)),
        "min" => Some((2, OpCode::Min)),
        "max" => Some((2, OpCode::Max)),
        "pow" => Some((2, OpCode::Pow)),
        "mod" => Some((2, OpCode::Mod)),
        _ => None,
    }
}

struct Compiler<'a> {
    exponents: Option<exponent::Exponents<'a>>,
    tokens: &'a [Token],
    variables: Option<[&'a str; 2]>,
    pos: usize,
    ops: Vec<OpCode>,
    stack_depth: usize,
    max_stack_seen: usize,
}

impl<'a> Compiler<'a> {
    fn peek(&self) -> Option<&'a Token> {
        self.tokens.get(self.pos)
    }

    fn next_token(&mut self) -> Option<&'a Token> {
        let tok = self.tokens.get(self.pos)?;
        self.pos += 1;
        Some(tok)
    }

    fn check_depth(&self, depth: usize, span: GraphSpan) -> Result<(), GraphError> {
        if depth > MAX_DEPTH {
            return Err(GraphError::new(
                "expression_too_deep",
                Some("expression".to_string()),
                format!("Expression nesting exceeds maximum depth of {MAX_DEPTH}."),
                Some(span),
            ));
        }
        Ok(())
    }

    fn emit(&mut self, op: OpCode, span: GraphSpan) -> Result<(), GraphError> {
        if self.ops.len() >= MAX_OPS {
            return Err(GraphError::new(
                "expression_too_complex",
                Some("expression".to_string()),
                format!("Compiled expression exceeds maximum of {MAX_OPS} operations."),
                Some(span),
            ));
        }
        match op {
            OpCode::PushConst(_) | OpCode::PushX | OpCode::PushY => {
                self.stack_depth += 1;
                if self.stack_depth > self.max_stack_seen {
                    self.max_stack_seen = self.stack_depth;
                }
                if self.max_stack_seen > MAX_STACK {
                    return Err(GraphError::new(
                        "expression_too_deep",
                        Some("expression".to_string()),
                        format!(
                            "Expression evaluation stack exceeds maximum depth of {MAX_STACK}."
                        ),
                        Some(span),
                    ));
                }
            }
            OpCode::Add
            | OpCode::Sub
            | OpCode::Mul
            | OpCode::Div
            | OpCode::Pow
            | OpCode::OddPower { .. }
            | OpCode::Mod
            | OpCode::Min
            | OpCode::Max => {
                self.stack_depth = self.stack_depth.saturating_sub(1);
            }
            _ => {}
        }
        let op = if let Some(checker) = &mut self.exponents {
            checker.track(op, span)
        } else {
            op
        };
        self.ops.push(op);
        Ok(())
    }

    /// Skip an optional leading `y =` or `f(x) =` / `f1(x) =` prefix while preserving exact spans.
    fn skip_optional_lhs(&mut self) {
        let Some(first) = self.tokens.first() else {
            return;
        };
        if let TokenKind::Ident(name) = &first.kind {
            if name == "y"
                && self
                    .tokens
                    .get(1)
                    .is_some_and(|t| t.kind == TokenKind::Equals)
            {
                self.pos = 2;
                return;
            }
            if (name == "f" || (name.starts_with('f') && name.len() == 2))
                && self
                    .tokens
                    .get(1)
                    .is_some_and(|t| t.kind == TokenKind::LParen)
                && self
                    .tokens
                    .get(2)
                    .is_some_and(|t| matches!(&t.kind, TokenKind::Ident(v) if v == "x"))
                && self
                    .tokens
                    .get(3)
                    .is_some_and(|t| t.kind == TokenKind::RParen)
                && self
                    .tokens
                    .get(4)
                    .is_some_and(|t| t.kind == TokenKind::Equals)
            {
                self.pos = 5;
            }
        }
    }

    fn parse_add_sub(&mut self, depth: usize) -> Result<GraphSpan, GraphError> {
        self.parse_expr(0, depth)
    }

    /// Pratt parser matching scientific Calculate precedence (OS 2.20 p. 299):
    /// - 4: `+`, `-` (left-associative)
    /// - 5: `*`, `/`, `mod` (left-associative)
    /// - 8: implicit multiplication before `(`, function call, `√`, `∛`, literal
    /// - 9: unary prefix `+`, `-`, `√`, `∛`
    /// - 10: tight implicit multiplication before variable, constant, or bound parameter
    /// - 12: `^` (right-associative)
    fn parse_expr(&mut self, min_prec: u8, depth: usize) -> Result<GraphSpan, GraphError> {
        let Some(tok) = self.peek() else {
            return Err(GraphError::new(
                "syntax_error",
                Some("expression".to_string()),
                "Unexpected end of expression.",
                None,
            ));
        };
        let mut span = match tok.kind {
            TokenKind::Plus => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let rspan = self.parse_expr(9, depth + 1)?;
                GraphSpan {
                    start,
                    end: rspan.end,
                }
            }
            TokenKind::Minus => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let rspan = self.parse_expr(9, depth + 1)?;
                let full = GraphSpan {
                    start,
                    end: rspan.end,
                };
                self.emit(OpCode::Neg, full)?;
                full
            }
            TokenKind::Sqrt => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let rspan = self.parse_expr(9, depth + 1)?;
                let full = GraphSpan {
                    start,
                    end: rspan.end,
                };
                self.emit(OpCode::Sqrt, full)?;
                full
            }
            TokenKind::Cbrt => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let rspan = self.parse_expr(9, depth + 1)?;
                let full = GraphSpan {
                    start,
                    end: rspan.end,
                };
                self.emit(OpCode::Cbrt, full)?;
                full
            }
            _ => self.parse_postfix(depth)?,
        };

        while let Some(tok) = self.peek() {
            let (priority, op, implied, right_assoc) = match &tok.kind {
                TokenKind::Plus => (4, OpCode::Add, false, false),
                TokenKind::Minus => (4, OpCode::Sub, false, false),
                TokenKind::Star => (5, OpCode::Mul, false, false),
                TokenKind::Slash => (5, OpCode::Div, false, false),
                TokenKind::Ident(name) if name == "mod" => (5, OpCode::Mod, false, false),
                TokenKind::Caret => (12, OpCode::Pow, false, true),
                _ if can_start_implicit_factor(tok) => (
                    if is_tight_implicit_factor(tok) { 10 } else { 8 },
                    OpCode::Mul,
                    true,
                    false,
                ),
                _ => break,
            };
            if priority < min_prec {
                break;
            }
            let op_span = tok.span;
            if !implied {
                self.pos += 1;
            }
            let next_depth = if right_assoc {
                self.check_depth(depth + 1, op_span)?;
                depth + 1
            } else {
                depth
            };
            let next_min = if right_assoc { priority } else { priority + 1 };
            let rspan = self.parse_expr(next_min, next_depth)?;
            span = GraphSpan {
                start: span.start,
                end: rspan.end,
            };
            self.emit(op, span)?;
        }
        Ok(span)
    }

    fn parse_postfix(&mut self, depth: usize) -> Result<GraphSpan, GraphError> {
        let mut span = self.parse_primary(depth)?;
        while let Some(tok) = self.peek() {
            match tok.kind {
                TokenKind::Pow2 => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = GraphSpan {
                        start: span.start,
                        end,
                    };
                    self.emit(OpCode::Sq, span)?;
                }
                TokenKind::Pow3 => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = GraphSpan {
                        start: span.start,
                        end,
                    };
                    self.emit(OpCode::Cube, span)?;
                }
                _ => break,
            }
        }
        Ok(span)
    }

    fn parse_primary(&mut self, depth: usize) -> Result<GraphSpan, GraphError> {
        let Some(tok) = self.next_token() else {
            return Err(GraphError::new(
                "syntax_error",
                Some("expression".to_string()),
                "Expected a number, variable 'x', constant, function, or '('.",
                None,
            ));
        };

        match &tok.kind {
            TokenKind::Number(val) | TokenKind::Bound(val) => {
                self.emit(OpCode::PushConst(*val), tok.span)?;
                Ok(tok.span)
            }
            TokenKind::LParen => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                let _ = self.parse_add_sub(depth + 1)?;
                match self.next_token() {
                    Some(close) if close.kind == TokenKind::RParen => Ok(GraphSpan {
                        start,
                        end: close.span.end,
                    }),
                    Some(other) => Err(GraphError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        "Expected closing parenthesis ')'.",
                        Some(other.span),
                    )),
                    None => Err(GraphError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        "Unclosed parenthesis '('.",
                        Some(tok.span),
                    )),
                }
            }
            TokenKind::Ident(name) => {
                if self.variables.map_or_else(
                    || matches!(name.as_str(), "x" | "theta" | "t" | "k"),
                    |vars| name == vars[0] || (vars == ["s", ""] && name == "t"),
                ) {
                    self.emit(OpCode::PushX, tok.span)?;
                    return Ok(tok.span);
                }
                if self.variables.is_some_and(|vars| name == vars[1]) {
                    self.emit(OpCode::PushY, tok.span)?;
                    return Ok(tok.span);
                }
                if name == "pi" {
                    self.emit(OpCode::PushConst(PI), tok.span)?;
                    return Ok(tok.span);
                }
                if name == "tau" {
                    self.emit(OpCode::PushConst(TAU), tok.span)?;
                    return Ok(tok.span);
                }
                if name == "e" {
                    self.emit(OpCode::PushConst(E), tok.span)?;
                    return Ok(tok.span);
                }

                let Some((arity, fn_op)) = function_arity(name) else {
                    return Err(GraphError::new(
                        "unknown_identifier",
                        Some("expression".to_string()),
                        format!("Unknown identifier '{name}'. Use 'x', 'pi', 'e', or a supported function."),
                        Some(tok.span),
                    ));
                };

                let Some(lp) = self.peek() else {
                    return Err(GraphError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        format!("Expected '(' after function '{name}'."),
                        Some(tok.span),
                    ));
                };
                if lp.kind != TokenKind::LParen {
                    return Err(GraphError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        format!("Expected '(' after function '{name}'."),
                        Some(tok.span),
                    ));
                }
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1; // consume '('

                if let Some(next) = self.peek() {
                    if next.kind == TokenKind::RParen {
                        return Err(GraphError::new(
                            "syntax_error",
                            Some("expression".to_string()),
                            format!("Function '{name}' requires {arity} argument(s)."),
                            Some(tok.span),
                        ));
                    }
                }

                let mut arg_count = 1usize;
                let _ = self.parse_add_sub(depth + 1)?;
                while let Some(next) = self.peek() {
                    if next.kind == TokenKind::Comma {
                        self.pos += 1;
                        arg_count += 1;
                        if arg_count > arity {
                            return Err(GraphError::new(
                                "syntax_error",
                                Some("expression".to_string()),
                                format!("Function '{name}' accepts at most {arity} argument(s)."),
                                Some(next.span),
                            ));
                        }
                        let _ = self.parse_add_sub(depth + 1)?;
                    } else {
                        break;
                    }
                }

                if arg_count != arity {
                    return Err(GraphError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        format!("Function '{name}' requires exactly {arity} argument(s)."),
                        Some(tok.span),
                    ));
                }

                let end = match self.next_token() {
                    Some(close) if close.kind == TokenKind::RParen => close.span.end,
                    Some(other) => {
                        return Err(GraphError::new(
                            "syntax_error",
                            Some("expression".to_string()),
                            format!("Expected ')' closing function '{name}'."),
                            Some(other.span),
                        ));
                    }
                    None => {
                        return Err(GraphError::new(
                            "syntax_error",
                            Some("expression".to_string()),
                            format!("Unclosed '(' in call to '{name}'."),
                            Some(tok.span),
                        ));
                    }
                };
                let full_span = GraphSpan {
                    start: tok.span.start,
                    end,
                };
                self.emit(fn_op, full_span)?;
                Ok(full_span)
            }
            _ => Err(GraphError::new(
                "syntax_error",
                Some("expression".to_string()),
                "Unexpected token in expression.",
                Some(tok.span),
            )),
        }
    }
}

/// Compiles a `y = f(x)` expression string into a bounded deterministic bytecode program.
pub fn compile(expression: &str, angle_unit: AngleUnit) -> Result<CompiledProgram, GraphError> {
    compile_bound(expression, angle_unit, &[])
}

/// Bind whole identifier tokens before compilation, preserving source spans and precedence.
pub fn compile_bound(
    expression: &str,
    angle_unit: AngleUnit,
    bindings: &[(&str, f64)],
) -> Result<CompiledProgram, GraphError> {
    compile_variables(expression, angle_unit, bindings, None)
}

pub(crate) fn compile_variables(
    expression: &str,
    angle_unit: AngleUnit,
    bindings: &[(&str, f64)],
    variables: Option<[&str; 2]>,
) -> Result<CompiledProgram, GraphError> {
    let mut tokens = tokenize(expression)?;
    for token in &mut tokens {
        if let TokenKind::Ident(name) = &token.kind {
            if let Some((_, value)) = bindings.iter().find(|(id, _)| {
                // Uppercase coordinate/constant names are valid coefficients.
                // Preserve the lowercase independent variables and Euler constant.
                if matches!(*id, "X" | "T" | "Y" | "E") {
                    expression.get(token.span.start..token.span.end) == Some(*id)
                } else {
                    name.eq_ignore_ascii_case(id)
                }
            }) {
                if !value.is_finite() {
                    return Err(GraphError::new(
                        "invalid_binding",
                        None,
                        "Bindings must be finite.",
                        Some(token.span),
                    ));
                }
                token.kind = TokenKind::Bound(*value);
            }
        }
    }
    if tokens.is_empty() {
        return Err(GraphError::new(
            "empty_expression",
            Some("expression".to_string()),
            "Expression cannot be empty.",
            None,
        ));
    }
    let mut compiler = Compiler {
        exponents: tokens
            .iter()
            .any(|tok| {
                matches!(&tok.kind, TokenKind::Caret)
                    || matches!(&tok.kind, TokenKind::Ident(name) if name=="pow")
            })
            .then(|| exponent::Exponents::new(expression)),
        tokens: &tokens,
        variables,
        pos: 0,
        ops: Vec::with_capacity(tokens.len().min(MAX_OPS)),
        stack_depth: 0,
        max_stack_seen: 0,
    };
    if variables.is_none() {
        compiler.skip_optional_lhs();
    }
    if compiler.peek().is_none() {
        return Err(GraphError::new(
            "empty_expression",
            Some("expression".to_string()),
            "Expression cannot be empty.",
            None,
        ));
    }
    let _ = compiler.parse_add_sub(0)?;
    if let Some(extra) = compiler.peek() {
        return Err(GraphError::new(
            "syntax_error",
            Some("expression".to_string()),
            "Unexpected trailing token in expression.",
            Some(extra.span),
        ));
    }
    offset::cancel_offsets(&mut compiler.ops);
    Ok(CompiledProgram {
        ops: compiler.ops,
        angle_unit,
    })
}

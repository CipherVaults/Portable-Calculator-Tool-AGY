//! Scientific expression evaluator and interactive keypad reducer.
//!
//! Features:
//! - Full operator precedence, right-associative `^`, implicit multiplication (`2pi`, `3(4+5)`).
//! - Bounded depth (`MAX_PAREN_DEPTH = 64`), byte cap (`MAX_EXPR_BYTES = 4096`), token cap (`MAX_TOKENS = 1024`).
//! - `Deg` / `Rad` / `Grad` angle modes with exact special-angle reduction via `calc-num`.
//! - Structured step-by-step trace (`steps`) and byte-span errors (`CalcSpan`).
//! - 20-slot memory integration and interactive keypad reducer (`scientific_press`).
#![forbid(unsafe_code)]

pub(crate) mod complex;
mod exact;

use calc_num::{AngleUnit, Dec, NumError};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::assurance::Assurance;
use crate::fraction::Fraction;
use crate::memory::MemoryBank;
use crate::{CalcError, CalcSpan, StepKind, TraceStep};
use exact::{ExactVal, TrigOutcome};

/// Maximum UTF-8 byte length of a scientific expression.
pub const MAX_EXPR_BYTES: usize = 4096;

/// Maximum number of lexer tokens permitted in a single expression.
pub const MAX_TOKENS: usize = 1024;

/// Maximum recursion / nesting depth (parentheses, unary/power chains, function calls).
pub const MAX_PAREN_DEPTH: usize = 64;

// The exponent of a mantissa is one signed operand. It may contain
// an expression in parentheses, but a following operator acts on aᴇn.
const DECIMAL_EXPONENT_PRIORITY: u8 = 13;

/// Ans or a stored letter. `exact` is present only when the value is proven,
/// never because its rounded digits look like a fraction.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Operand {
    dec: Dec,
    exact: Option<ExactVal>,
}

impl Operand {
    /// A decimal that stands for itself, such as a typed one.
    pub(crate) fn typed(dec: Dec) -> Self {
        Self {
            exact: ExactVal::from_literal(&dec.to_canonical_string()),
            dec,
        }
    }

    /// An earlier answer with the exact text the engine returned for it, if any.
    pub(crate) fn answer(dec: Dec, claim: &ExactClaim) -> Self {
        let exact = match claim {
            ExactClaim::Unstated => return Self::typed(dec),
            ExactClaim::Text(text) => ExactVal::reuse(text, dec),
            ExactClaim::Unproven(_) => None,
        };
        Self { dec, exact }
    }
}

/// What a request says about the exact value of an earlier answer.
#[derive(Debug, Default, Deserialize)]
#[serde(untagged)]
pub enum ExactClaim {
    Text(String),
    /// `null`, or anything a damaged file may hold. Only the decimal is known.
    Unproven(serde::de::IgnoredAny),
    /// The field is absent, so the decimal is read as typed.
    #[default]
    #[serde(skip)]
    Unstated,
}

/// Maximum number of trace steps emitted per evaluation.
const MAX_STEPS: usize = 64;

/// The display setting that `Rnd(x)` and `RndFix(x)` round to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase", deny_unknown_fields)]
pub enum Rounding {
    /// A number of decimal places, 0 to 9.
    Fix { digits: u8 },
    /// A number of significant digits, 1 to 10.
    Sci { digits: u8 },
    /// Ten significant digits.
    Norm {},
}

impl Rounding {
    pub(crate) fn is_valid(self) -> bool {
        match self {
            Self::Fix { digits } => digits <= 9,
            Self::Sci { digits } => (1..=10).contains(&digits),
            Self::Norm {} => true,
        }
    }

    /// Ties go to the even digit, as in the FIX and SCI displays.
    fn apply(self, x: Dec) -> Result<Dec, NumError> {
        match self {
            Self::Fix { digits } => x.round_places(u32::from(digits)),
            Self::Sci { digits } => x.round_significant(u32::from(digits)),
            Self::Norm {} => x.round_significant(10),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum TokenKind {
    Number(String),
    Bound(Operand),
    Ident(String),
    Relation(String),
    Conversion(String, String),
    FractionBar,
    DecimalExponent,
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    Bang,
    Percent,
    Sqrt,
    Cbrt,
    Pow2,
    Pow3,
    LParen,
    RParen,
    Comma,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Token {
    kind: TokenKind,
    span: CalcSpan,
}

fn tokenize(input: &str, bindings: &BTreeMap<String, Operand>) -> Result<Vec<Token>, CalcError> {
    if input.len() > MAX_EXPR_BYTES {
        return Err(CalcError::new(
            "expression_too_long",
            Some("expression".to_string()),
            format!("Expression exceeds maximum length of {MAX_EXPR_BYTES} bytes."),
            Some(CalcSpan {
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
            return Err(CalcError::new(
                "expression_too_complex",
                Some("expression".to_string()),
                format!("Expression exceeds maximum of {MAX_TOKENS} tokens."),
                Some(CalcSpan {
                    start: i,
                    end: input.len(),
                }),
            ));
        }

        // Number literal: digits or `.` followed by digit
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
            i = crate::formula::exponent_end(bytes, i);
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
                return Err(CalcError::new(
                    "syntax_error",
                    Some("expression".to_string()),
                    message.to_string(),
                    Some(CalcSpan { start, end: i }),
                ));
            }
            let slice = input.get(start..i).unwrap_or("");
            tokens.push(Token {
                kind: TokenKind::Number(slice.replace('−', "-")),
                span: CalcSpan { start, end: i },
            });
            continue;
        }

        // Unicode pi constant
        if ch == 'π' {
            tokens.push(Token {
                kind: TokenKind::Ident("pi".to_string()),
                span: CalcSpan {
                    start: i,
                    end: i + ch_len,
                },
            });
            i += ch_len;
            continue;
        }

        // θ is a single register, including in 2θ or θ(1+X). Keep its
        // original UTF-8 extent so error spans still point to the right key.
        if ch == 'θ' {
            if let Some(value) = bindings.get("θ") {
                tokens.push(Token {
                    kind: TokenKind::Bound(value.clone()),
                    span: CalcSpan {
                        start: i,
                        end: i + ch_len,
                    },
                });
                i += ch_len;
                continue;
            }
        }

        // ASCII identifier (function, constant, or infix keyword like mod/nPr/nCr)
        if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            i += ch_len;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let raw = input.get(start..i).unwrap_or("");
            if let Some(value) = bindings.get(raw) {
                tokens.push(Token {
                    kind: TokenKind::Bound(value.clone()),
                    span: CalcSpan { start, end: i },
                });
                continue;
            }
            tokens.push(Token {
                kind: TokenKind::Ident(match raw {
                    "and" | "or" | "xor" | "xnor" => format!("bit{raw}"),
                    _ => raw.to_ascii_lowercase(),
                }),
                span: CalcSpan { start, end: i },
            });
            continue;
        }

        if ch == '[' {
            if let Some((from, tail)) = rest[1..].split_once(']') {
                let tail = tail.trim_start();
                if let Some(pair) = tail
                    .strip_prefix('→')
                    .or_else(|| tail.strip_prefix("->"))
                    .or_else(|| tail.strip_prefix('▶'))
                {
                    if let Some((to, end)) = pair
                        .trim_start()
                        .strip_prefix('[')
                        .and_then(|s| s.split_once(']'))
                    {
                        let length = rest.len() - end.len();
                        tokens.push(Token {
                            kind: TokenKind::Conversion(from.into(), to.into()),
                            span: CalcSpan {
                                start: i,
                                end: i + length,
                            },
                        });
                        i += length;
                        continue;
                    }
                }
            }
        }
        if matches!(ch, '<' | '>' | '=' | '≤' | '≥' | '≠') || rest.starts_with("!=") {
            let op = ["<=", ">=", "<>", "!="]
                .into_iter()
                .find(|op| rest.starts_with(op))
                .unwrap_or(&rest[..ch_len]);
            tokens.push(Token {
                kind: TokenKind::Relation(op.into()),
                span: CalcSpan {
                    start: i,
                    end: i + op.len(),
                },
            });
            i += op.len();
            continue;
        }
        let span = CalcSpan {
            start: i,
            end: i + ch_len,
        };
        let kind = match ch {
            '+' => TokenKind::Plus,
            '-' | '−' => TokenKind::Minus,
            '*' | '×' | '·' => TokenKind::Star,
            '/' | '÷' => TokenKind::Slash,
            '^' => TokenKind::Caret,
            '⁄' => TokenKind::FractionBar,
            'ᴇ' => TokenKind::DecimalExponent,
            '!' => TokenKind::Bang,
            '%' => TokenKind::Percent,
            '√' => TokenKind::Sqrt,
            '∛' => TokenKind::Cbrt,
            '²' => TokenKind::Pow2,
            '³' => TokenKind::Pow3,
            '(' => TokenKind::LParen,
            ')' => TokenKind::RParen,
            ',' => TokenKind::Comma,
            _ => {
                return Err(CalcError::new(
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

fn is_infix_ident(name: &str) -> bool {
    matches!(
        name,
        "mod"
            | "rmdr"
            | "intdiv"
            | "npr"
            | "ncr"
            | "and"
            | "or"
            | "xor"
            | "bitand"
            | "bitor"
            | "bitxor"
            | "bitxnor"
    )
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

#[derive(Clone)]
struct EvalVal {
    dec: Dec,
    exact: Option<ExactVal>,
    /// Set only for the bare constant `e` (a parenthesized `(e)` keeps it). Any operation
    /// builds a new value without it, so `e^x` can be routed to the `exp` kernel instead
    /// of raising the rounded 34-digit constant to a power.
    is_euler: bool,
    // A decimal residual is useful for trig reduction, never an S⇔D exact value.
    shift: Option<Box<PiShift>>,
}

/// A decimal such as 1e-39 cannot fit the i128 fraction denominator.
/// Preserve it separately from the explicit k*pi + n/d part. Keeping n/d
/// in the existing exact kernel lets a later +1/3 and -1/3 cancel even
/// when the shift is thousands of decimal places smaller.
#[derive(Clone)]
struct PiShift {
    base: ExactVal,
    // None marks a range loss when scaling an existing offset.
    delta: Option<Dec>,
    // When the small addend is multiplied by k*pi, do not round pi yet.
    pi_scale: Option<Fraction>,
    // Retain a power of ten too large for Fraction only until it cancels.
    pending_exp: i32,
}

impl PiShift {
    fn new(base: ExactVal, delta: Option<Dec>, pi_scale: Option<Fraction>) -> Self {
        Self {
            base,
            delta,
            pi_scale,
            pending_exp: 0,
        }
    }

    fn operand(x: &EvalVal) -> Self {
        if let Some(shift) = x.shift.as_deref() {
            shift.clone()
        } else if let Some(base) = &x.exact {
            Self::new(base.clone(), Some(Dec::ZERO), None)
        } else {
            Self::new(ExactVal::default(), Some(x.dec), None)
        }
    }

    fn neg(self) -> Option<Self> {
        Some(Self {
            base: self.base.neg()?,
            delta: self.delta.map(Dec::neg),
            ..self
        })
    }

    // Preserve a swallowed coefficient only when one operand is a known
    // rational and the other changes no digits at all. Never infer pi
    // from decimal digits, even if they are very close to a multiple of pi.
    fn absorbed(a: &EvalVal, sub: bool, b: &EvalVal, sum: Dec) -> Option<Self> {
        if a.dec.is_zero() || b.dec.is_zero() || a.shift.is_some() || b.shift.is_some() {
            return None;
        }
        let rhs = if sub { b.dec.neg() } else { b.dec };
        let (base, delta) = if sum == a.dec {
            (a.exact.clone()?, rhs)
        } else if sum == rhs {
            let base = b.exact.clone()?;
            (if sub { base.neg()? } else { base }, a.dec)
        } else {
            return None;
        };
        base.rational()?;
        Some(Self::new(base, Some(delta), None))
    }

    fn times_pi(&self, by: &EvalVal) -> Option<Self> {
        self.base.rational()?;
        let factor = by.exact.as_ref()?;
        let k = factor.pi_multiple()?;
        if k.num == 0 || self.pi_scale.is_some() {
            return None;
        }
        Some(Self::new(self.base.mul(factor)?, self.delta, Some(k)))
    }

    fn scaled(&self, by: &EvalVal, divide: bool) -> Option<Self> {
        if self.pending_exp != 0 || by.exact.is_none() {
            self.base.pi_terms()?;
            let exp = by.dec.sci_exp();
            if by.dec.abs() != Dec::from_parts(false, 1, exp).ok()? {
                return None;
            }
            let mut out = self.clone();
            if by.dec.is_negative() {
                out = out.neg()?;
            }
            out.pending_exp = self
                .pending_exp
                .checked_add(if divide { -exp } else { exp })?;
            return Some(out);
        }
        let scale = by.exact.as_ref()?;
        if !divide && scale.pi_multiple().is_some() {
            return self.times_pi(by);
        }
        let f = scale.rational()?;
        let base = if divide {
            self.base.div(scale)?
        } else {
            self.base.mul(scale)?
        };
        if let Some(k) = self.pi_scale {
            let factor = if divide {
                Fraction::new(f.den, f.num)?
            } else {
                f
            };
            return Some(Self::new(base, self.delta, Some(k.mul(factor)?)));
        }
        let delta = self
            .delta
            .and_then(|d| if divide { d.div(by.dec) } else { d.mul(by.dec) }.ok());
        Some(Self::new(base, delta, None))
    }

    fn combine(a: &EvalVal, op: &str, b: &EvalVal, rounded: Dec) -> Option<Self> {
        match op {
            "+" | "−" => {
                let has_pi = |x: &EvalVal| {
                    x.shift.is_some() || x.exact.as_ref().and_then(ExactVal::pi_terms).is_some()
                };
                if !has_pi(a) && !has_pi(b) {
                    return Self::absorbed(a, op == "−", b, rounded);
                }
                let left = Self::operand(a);
                let right = Self::operand(b);
                if left.pending_exp != 0 || right.pending_exp != 0 {
                    return None;
                }
                let right = if op == "−" { right.neg()? } else { right };
                // Although both multiples may fit individually, their sum
                // can overflow the bounded rational representation.
                if let (Some(x), Some(y)) = (
                    a.exact.as_ref().and_then(ExactVal::pi_multiple),
                    b.exact.as_ref().and_then(ExactVal::pi_multiple),
                ) {
                    if rounded == a.dec && y.num != 0 {
                        return Some(Self::new(
                            left.base,
                            Some(Dec::ONE),
                            right.base.pi_multiple(),
                        ));
                    }
                    if rounded == (if op == "−" { b.dec.neg() } else { b.dec }) && x.num != 0 {
                        return Some(Self::new(right.base, Some(Dec::ONE), Some(x)));
                    }
                }
                let base = left.base.add(right.base, 1)?;
                let pi_scale = if left.delta == Some(Dec::ZERO) {
                    right.pi_scale
                } else {
                    left.pi_scale
                };
                let delta = left.delta.zip(right.delta).and_then(|(x, y)| {
                    if !x.is_zero() && !y.is_zero() && left.pi_scale != right.pi_scale {
                        return None;
                    }
                    x.add(y).ok()
                });
                if delta.is_some_and(|d| d.cmp_abs(Dec::HALF).is_gt()) {
                    return None;
                }
                Some(Self::new(base, delta, pi_scale))
            }
            "×" if b.shift.is_some() => b.shift.as_deref()?.scaled(a, false),
            "×" if a.shift.is_none() && !rounded.cmp_abs(Dec::HALF).is_gt() => {
                if a.exact.is_none() {
                    Self::operand(a).times_pi(b)
                } else {
                    Self::operand(b).times_pi(a)
                }
            }
            "×" | "÷" => a.shift.as_deref()?.scaled(b, op == "÷"),
            "^" if b.exact.as_ref()?.rational()? == (Fraction { num: 1, den: 1 }) => {
                a.shift.as_deref().cloned()
            }
            _ => None,
        }
    }

    fn render(&self) -> Option<String> {
        if self.pending_exp != 0 {
            return None;
        }
        self.base.pi_terms()?;
        let mut r = self.delta?;
        let term = if let Some(k) = self.pi_scale {
            if k.num < 0 {
                r = r.neg();
            }
            let factor = ExactVal::pi()
                .div_const(k.den)?
                .mul(&ExactVal::constant(k.num.checked_abs()?))?
                .render();
            if r.abs() == Dec::ONE {
                factor
            } else {
                format!("{}*{factor}", r.abs().to_canonical_string())
            }
        } else {
            r.abs().to_canonical_string()
        };
        let sign = if r.is_negative() { "-" } else { "+" };
        Some(format!("{}{sign}{term}", self.base.clone().render()))
    }
}

impl EvalVal {
    fn approx(dec: Dec) -> Self {
        Self {
            dec,
            exact: None,
            is_euler: false,
            shift: None,
        }
    }

    fn euler() -> Self {
        Self {
            dec: Dec::E,
            exact: None,
            is_euler: true,
            shift: None,
        }
    }

    /// An integer function on exact operands has an exact result. Its decimal
    /// stays as computed: a proof that disagrees with it is not used.
    fn with_integer_proof(mut self, name: &str, x: &Self, y: Option<&Self>) -> Self {
        if self.exact.is_none() {
            let exact = match (&x.exact, y.map(|y| &y.exact)) {
                (Some(x), None) => ExactVal::integer_function(name, x, None),
                (Some(x), Some(Some(y))) => ExactVal::integer_function(name, x, Some(y)),
                _ => None,
            };
            self.exact = exact.filter(|e| e.agrees_with(self.dec));
        }
        self
    }

    /// Operand text for the step trace: the constant `e` is shown by name, because its
    /// powers are computed by the `exp` kernel rather than from the rounded digits.
    fn trace_text(&self) -> String {
        if self.is_euler {
            "e".to_string()
        } else {
            self.dec.to_canonical_string()
        }
    }

    fn with_exact(dec: Dec, exact: Option<ExactVal>) -> Self {
        let dec = match exact
            .as_ref()
            .and_then(|e| e.to_dec_exact_single().ok().flatten())
        {
            Some(d) => d,
            None => dec,
        };
        Self {
            dec,
            exact,
            is_euler: false,
            shift: None,
        }
    }
}

// The worksheet keeps decimal list entries. Reconstruct exact literal
// metadata only from that decimal, never by guessing a nearby angle.
fn list_literal(dec: Dec) -> EvalVal {
    EvalVal {
        dec,
        exact: ExactVal::from_literal(&dec.to_canonical_string()),
        is_euler: false,
        shift: None,
    }
}

fn trig(name: &str, x: &EvalVal, unit: AngleUnit) -> Result<EvalVal, NumError> {
    if let (AngleUnit::Rad, Some(shift)) = (unit, x.shift.as_deref()) {
        if let (0, Some((q, base))) = (shift.pending_exp, shift.base.quarter_radians()) {
            let delta = shift.delta.ok_or_else(|| {
                NumError::Domain("Radian offset is outside the supported precision range.".into())
            })?;
            let delta = if let Some(k) = shift.pi_scale {
                // The estimate only chooses the supported reduction range.
                // Inside it, multiply by pi at working precision before trig.
                let estimate = Dec::pi_rational(k.num, k.den)?.mul(delta);
                if base.is_zero() && !matches!(estimate, Ok(r) if r.cmp_abs(Dec::HALF).is_gt()) {
                    return match name {
                        "sin" => delta.sin_quarter_pi_delta(q, k.num, k.den),
                        "cos" => delta.cos_quarter_pi_delta(q, k.num, k.den),
                        _ => delta.tan_quarter_pi_delta(q, k.num, k.den),
                    }
                    .map(EvalVal::approx);
                }
                estimate?
            } else {
                delta
            };
            let r = base.add(delta)?;
            if !r.cmp_abs(Dec::HALF).is_gt() {
                return match name {
                    "sin" => r.sin_cos_quarter_radians(q).map(|(s, _)| s),
                    "cos" => r.sin_cos_quarter_radians(q).map(|(_, c)| c),
                    _ => r.tan_quarter_radians(q),
                }
                .map(EvalVal::approx);
            }
        }
    }
    if let (AngleUnit::Rad, Some((q, r))) = (
        unit,
        x.exact.as_ref().and_then(ExactVal::quarter_turn_offset),
    ) {
        return match name {
            "sin" => Dec::sin_quarter_offset(q, r.num, r.den),
            "cos" => Dec::cos_quarter_offset(q, r.num, r.den),
            _ => Dec::tan_quarter_offset(q, r.num, r.den),
        }
        .map(EvalVal::approx);
    }
    match exact::special_trig(name, x.exact.as_ref(), unit) {
        TrigOutcome::Exact { exact, dec } => Ok(EvalVal {
            dec,
            exact: Some(exact),
            is_euler: false,
            shift: None,
        }),
        TrigOutcome::Pole(msg) => Err(NumError::Domain(msg.to_owned())),
        TrigOutcome::Approx => match (unit, x.exact.as_ref().and_then(ExactVal::pi_multiple)) {
            (AngleUnit::Rad, Some(k)) => match name {
                "sin" => Dec::sin_pi_rational(k.num, k.den),
                "cos" => Dec::cos_pi_rational(k.num, k.den),
                _ => Dec::tan_pi_rational(k.num, k.den),
            },
            _ => match name {
                "sin" => x.dec.sin(unit),
                "cos" => x.dec.cos(unit),
                _ => x.dec.tan(unit),
            },
        }
        .map(EvalVal::approx),
    }
}

fn inverse_trig(name: &str, x: &EvalVal, unit: AngleUnit) -> Result<EvalVal, NumError> {
    if let Some((exact, dec)) = exact::special_inv_trig(name, x.exact.as_ref(), unit) {
        return Ok(EvalVal {
            dec,
            exact: Some(exact),
            is_euler: false,
            shift: None,
        });
    }
    match name {
        "asin" | "arcsin" => x.dec.asin(unit),
        "acos" | "arccos" => x.dec.acos(unit),
        _ => x.dec.atan(unit),
    }
    .map(EvalVal::approx)
}

/// Closed set of real, single-argument functions for list calculations.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ListFunction {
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
    Abs,
    Sqrt,
    Cbrt,
    Exp,
    Ln,
    Log,
    Log2,
    Exp2,
    Exp10,
    Floor,
    Ceil,
    Round,
    Trunc,
    Frac,
}

impl ListFunction {
    pub(crate) fn apply(self, x: Dec, unit: AngleUnit) -> Result<Dec, NumError> {
        use ListFunction::*;
        match self {
            Sin => trig("sin", &list_literal(x), unit).map(|v| v.dec),
            Cos => trig("cos", &list_literal(x), unit).map(|v| v.dec),
            Tan => trig("tan", &list_literal(x), unit).map(|v| v.dec),
            Asin => inverse_trig("asin", &list_literal(x), unit).map(|v| v.dec),
            Acos => inverse_trig("acos", &list_literal(x), unit).map(|v| v.dec),
            Atan => inverse_trig("atan", &list_literal(x), unit).map(|v| v.dec),
            Sinh => x.sinh(),
            Cosh => x.cosh(),
            Tanh => x.tanh(),
            Asinh => x.asinh(),
            Acosh => x.acosh(),
            Atanh => x.atanh(),
            Abs => Ok(x.abs()),
            Sqrt => x.sqrt(),
            Cbrt => x.cbrt(),
            Exp => x.exp(),
            Ln => x.ln(),
            Log => x.log10(),
            Log2 => x.log2(),
            Exp2 => Dec::TWO.pow(x),
            Exp10 => Dec::TEN.pow(x),
            Floor => x.floor(),
            Ceil => x.ceil(),
            Round => x.round(),
            Trunc => Ok(x.trunc()),
            Frac => x.sub(x.trunc()),
        }
    }
}

pub(crate) fn list_power(x: Dec, exponent: Dec) -> Result<Dec, NumError> {
    eval_pow(&list_literal(x), &list_literal(exponent)).map(|v| v.dec)
}

fn eval_pow(left: &EvalVal, rhs: &EvalVal) -> Result<EvalVal, NumError> {
    if left.is_euler {
        // `e^x` is exp(x). Raising the rounded constant would multiply its ~1e-34 relative
        // rounding error by |x| (1.8e-31 at x = 1000).
        return Ok(EvalVal::approx(rhs.dec.exp()?));
    }
    if let Some(exp_f) = rhs.exact.as_ref().and_then(ExactVal::rational) {
        let dec = if exp_f.den > 1 {
            left.dec.pow_rational(exp_f.num, exp_f.den)?
        } else {
            left.dec.pow(rhs.dec)?
        };
        let exact = left.exact.as_ref().and_then(|e| e.pow_rat(exp_f));
        return Ok(EvalVal::with_exact(dec, exact));
    }
    Ok(EvalVal::approx(left.dec.pow(rhs.dec)?))
}

struct Parser<'a> {
    tokens: &'a [Token],
    pos: usize,
    angle_unit: AngleUnit,
    ans: Operand,
    rounding: Option<Rounding>,
    steps: Vec<TraceStep>,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<&'a Token> {
        self.tokens.get(self.pos)
    }

    fn next_token(&mut self) -> Option<&'a Token> {
        let tok = self.tokens.get(self.pos)?;
        self.pos += 1;
        Some(tok)
    }

    fn check_depth(&self, depth: usize, span: CalcSpan) -> Result<(), CalcError> {
        if depth > MAX_PAREN_DEPTH {
            return Err(CalcError::new(
                "expression_too_deep",
                Some("expression".to_string()),
                format!("Expression nesting exceeds maximum depth of {MAX_PAREN_DEPTH}."),
                Some(span),
            ));
        }
        Ok(())
    }

    fn push_step(&mut self, kind: StepKind, text: String) {
        if self.steps.len() < MAX_STEPS - 1 {
            self.steps.push(TraceStep { kind, text });
        }
    }

    fn expression(&mut self, minimum: u8, depth: usize) -> Result<(EvalVal, CalcSpan), CalcError> {
        let token = self.peek().ok_or_else(|| {
            CalcError::new(
                "syntax_error",
                Some("expression".into()),
                "Expected an operand.",
                None,
            )
        })?;
        self.check_depth(depth, token.span)?;
        let (mut left, mut span) = match &token.kind {
            TokenKind::Minus | TokenKind::Plus | TokenKind::Sqrt | TokenKind::Cbrt => {
                let op = token.kind.clone();
                let start = token.span.start;
                self.pos += 1;
                let operand_minimum = if minimum > DECIMAL_EXPONENT_PRIORITY {
                    minimum
                } else {
                    9
                };
                let (value, rhs) = self.expression(operand_minimum, depth + 1)?;
                let span = CalcSpan {
                    start,
                    end: rhs.end,
                };
                let dec = match op {
                    TokenKind::Minus => Ok(value.dec.neg()),
                    TokenKind::Sqrt => value.dec.sqrt(),
                    TokenKind::Cbrt => value.dec.cbrt(),
                    _ => Ok(value.dec),
                }
                .map_err(|e| CalcError::from_num(e, Some("expression".into()), Some(span)))?;
                let exact = match op {
                    TokenKind::Minus => value.exact.and_then(ExactVal::neg),
                    TokenKind::Sqrt => value.exact.as_ref().and_then(ExactVal::sqrt),
                    TokenKind::Cbrt => value.exact.as_ref().and_then(ExactVal::cbrt),
                    _ => value.exact,
                };
                let mut result = EvalVal::with_exact(dec, exact);
                result.shift = match op {
                    TokenKind::Minus => value.shift.and_then(|s| s.neg()).map(Box::new),
                    TokenKind::Plus => value.shift,
                    _ => None,
                };
                (result, span)
            }
            _ => self.parse_primary(depth)?,
        };
        if minimum > DECIMAL_EXPONENT_PRIORITY {
            return Ok((left, span));
        }
        (left, span) = self.apply_postfix(left, span)?;
        while let Some(next) = self.peek() {
            if let TokenKind::Conversion(from, to) = &next.kind {
                if minimum > 6 {
                    break;
                }
                span.end = next.span.end;
                let converted = units_core::convert_symbols(left.dec, from, to)
                    .map_err(|e| CalcError::new(e.code, e.field, e.message, Some(span)))?;
                left = EvalVal::approx(converted);
                self.pos += 1;
                continue;
            }
            let (priority, op, implied) = match &next.kind {
                TokenKind::Plus => (4, "+", false),
                TokenKind::Minus => (4, "−", false),
                TokenKind::Star => (5, "×", false),
                TokenKind::Slash => (5, "÷", false),
                TokenKind::Caret => (12, "^", false),
                TokenKind::DecimalExponent => (DECIMAL_EXPONENT_PRIORITY, "ᴇ", false),
                TokenKind::FractionBar => (11, "÷", false),
                TokenKind::Relation(op) => (3, op.as_str(), false),
                TokenKind::Ident(name) if is_infix_ident(name) => {
                    let priority = match name.as_str() {
                        "npr" | "ncr" => 7,
                        "and" | "bitand" => 2,
                        "or" | "xor" | "bitor" | "bitxor" | "bitxnor" => 1,
                        _ => 5,
                    };
                    (priority, name.as_str(), false)
                }
                _ if can_start_implicit_factor(next) => {
                    let tight = matches!(next.kind, TokenKind::Bound(_))
                        || matches!(&next.kind, TokenKind::Ident(name) if matches!(name.as_str(),"pi"|"ans"|"e"));
                    (if tight { 10 } else { 8 }, "×", true)
                }
                _ => break,
            };
            if priority < minimum {
                break;
            }
            if !implied {
                self.pos += 1;
            }
            let (rhs, right_span) =
                self.expression(if op == "^" { priority } else { priority + 1 }, depth + 1)?;
            span.end = right_span.end;
            let truth = |yes| Dec::from_i64(i64::from(yes));
            let mut result = match op {
                "+" => {
                    let dec = left.dec.add(rhs.dec);
                    let exact = left
                        .exact
                        .clone()
                        .zip(rhs.exact.clone())
                        .and_then(|(a, b)| a.add(b, 1));
                    dec.map(|d| EvalVal::with_exact(d, exact))
                }
                "−" => {
                    let dec = left.dec.sub(rhs.dec);
                    let exact = left
                        .exact
                        .clone()
                        .zip(rhs.exact.clone())
                        .and_then(|(a, b)| a.add(b, -1));
                    dec.map(|d| EvalVal::with_exact(d, exact))
                }
                "×" => {
                    let dec = left.dec.mul(rhs.dec);
                    let exact = left
                        .exact
                        .as_ref()
                        .zip(rhs.exact.as_ref())
                        .and_then(|(a, b)| a.mul(b));
                    dec.map(|d| EvalVal::with_exact(d, exact))
                }
                "÷" => {
                    let dec = left.dec.div(rhs.dec);
                    let exact = left
                        .exact
                        .as_ref()
                        .zip(rhs.exact.as_ref())
                        .and_then(|(a, b)| a.div(b));
                    dec.map(|d| EvalVal::with_exact(d, exact))
                }
                "^" => eval_pow(&left, &rhs),
                "ᴇ" if rhs.dec.is_integer() => {
                    let dec = Dec::TEN.pow(rhs.dec).and_then(|scale| left.dec.mul(scale));
                    let exact = left
                        .exact
                        .as_ref()
                        .zip(rhs.exact.as_ref())
                        .and_then(|(a, b)| {
                            let exp = b.rational()?;
                            if exp.den != 1 {
                                return None;
                            }
                            a.mul(&ExactVal::constant(10).pow_int(exp.num)?)
                        });
                    dec.map(|d| EvalVal::with_exact(d, exact))
                }
                "ᴇ" => Err(NumError::Domain(
                    "Scientific notation requires an integer exponent.".into(),
                )),
                "ncr" => Dec::ncr(left.dec, rhs.dec).map(EvalVal::approx),
                "npr" => Dec::npr(left.dec, rhs.dec).map(EvalVal::approx),
                "intdiv" => left.dec.div(rhs.dec).map(|d| EvalVal::approx(d.trunc())),
                "mod" | "rmdr" => left.dec.rem(rhs.dec).map(EvalVal::approx),
                "=" => Ok(EvalVal::approx(truth(left.dec == rhs.dec))),
                "≤" | "<=" => Ok(EvalVal::approx(truth(left.dec <= rhs.dec))),
                "≥" | ">=" => Ok(EvalVal::approx(truth(left.dec >= rhs.dec))),
                "<" => Ok(EvalVal::approx(truth(left.dec < rhs.dec))),
                ">" => Ok(EvalVal::approx(truth(left.dec > rhs.dec))),
                "<>" | "≠" | "!=" => Ok(EvalVal::approx(truth(left.dec != rhs.dec))),
                "and" => Ok(EvalVal::approx(truth(
                    !left.dec.is_zero() && !rhs.dec.is_zero(),
                ))),
                "or" => Ok(EvalVal::approx(truth(
                    !left.dec.is_zero() || !rhs.dec.is_zero(),
                ))),
                "xor" => Ok(EvalVal::approx(truth(
                    left.dec.is_zero() != rhs.dec.is_zero(),
                ))),
                _ => match (left.dec.to_i64_exact(), rhs.dec.to_i64_exact()) {
                    (Some(a), Some(b)) => Ok(EvalVal::approx(Dec::from_i64(match op {
                        "bitand" => a & b,
                        "bitor" => a | b,
                        "bitxor" => a ^ b,
                        _ => !(a ^ b),
                    }))),
                    _ => Err(NumError::Domain(
                        "Bitwise operands must be signed 64-bit integers.".into(),
                    )),
                },
            }
            .map_err(|e| CalcError::from_num(e, Some("expression".into()), Some(span)))?
            // The infix mod keeps the sign of the dividend, unlike mod(a,b).
            .with_integer_proof(
                if op == "mod" { "rmdr" } else { op },
                &left,
                Some(&rhs),
            );
            if self.angle_unit == AngleUnit::Rad && result.exact.is_none() {
                if let Some(shift) = PiShift::combine(&left, op, &rhs, result.dec) {
                    // Recover the decimal only after cancellation of explicit
                    // pi terms. Ordinary arithmetic keeps its original result.
                    let pi_term = |v: &EvalVal| {
                        v.shift
                            .as_deref()
                            .map(|s| &s.base)
                            .or(v.exact.as_ref())
                            .and_then(ExactVal::pi_terms)
                            .is_some()
                    };
                    if shift.pi_scale.is_some()
                        || shift.base.pi_terms().is_some()
                        || !pi_term(&left)
                        || !pi_term(&rhs)
                    {
                        result.shift = Some(Box::new(shift));
                    } else if shift.base.rational().is_some() {
                        if let (Ok(Some(base)), Some(delta)) =
                            (shift.base.to_dec_exact_single(), shift.delta)
                        {
                            if let Ok(r) = base.add(delta) {
                                result.dec = r;
                            }
                        }
                    }
                }
            } else if self.angle_unit == AngleUnit::Rad && matches!(op, "+" | "−") {
                // A later multiplication can exhaust the fraction bound
                // even if this rational sum still fits.
                result.shift = PiShift::absorbed(&left, op == "−", &rhs, result.dec).map(Box::new);
            }
            self.push_step(
                StepKind::Step,
                format!(
                    "{} {op} {} = {}",
                    left.trace_text(),
                    rhs.dec.to_canonical_string(),
                    result.dec.to_canonical_string()
                ),
            );
            left = result;
            if op == "ᴇ" {
                (left, span) = self.apply_postfix(left, span)?;
            }
        }
        Ok((left, span))
    }

    fn apply_postfix(
        &mut self,
        mut val: EvalVal,
        mut span: CalcSpan,
    ) -> Result<(EvalVal, CalcSpan), CalcError> {
        while let Some(tok) = self.peek() {
            match tok.kind {
                TokenKind::Bang => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = val.dec.factorial().map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    let exact = val.exact.as_ref().and_then(ExactVal::factorial);
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{}! = {}",
                            val.dec.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    val = EvalVal::with_exact(res, exact);
                }
                TokenKind::Pow2 => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = if val.is_euler {
                        Dec::from_i64(2).exp()
                    } else {
                        val.dec.mul(val.dec)
                    }
                    .map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    let exact = val.exact.as_ref().and_then(|e| e.pow_int(2));
                    let next = EvalVal::with_exact(res, exact);
                    self.push_step(
                        StepKind::Step,
                        format!("{}² = {}", val.trace_text(), next.dec.to_canonical_string()),
                    );
                    val = next;
                }
                TokenKind::Pow3 => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = if val.is_euler {
                        Dec::from_i64(3).exp()
                    } else {
                        val.dec.pow_int(3)
                    }
                    .map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    let exact = val.exact.as_ref().and_then(|e| e.pow_int(3));
                    let next = EvalVal::with_exact(res, exact);
                    self.push_step(
                        StepKind::Step,
                        format!("{}³ = {}", val.trace_text(), next.dec.to_canonical_string()),
                    );
                    val = next;
                }
                TokenKind::Percent => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = val.dec.div(Dec::HUNDRED).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    let exact = val.exact.as_ref().and_then(|e| e.div_const(100));
                    let next = EvalVal::with_exact(res, exact);
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{}% = {}",
                            val.dec.to_canonical_string(),
                            next.dec.to_canonical_string()
                        ),
                    );
                    val = next;
                }
                _ => break,
            }
        }
        Ok((val, span))
    }

    fn parse_primary(&mut self, depth: usize) -> Result<(EvalVal, CalcSpan), CalcError> {
        let Some(tok) = self.next_token() else {
            return Err(CalcError::new(
                "syntax_error",
                Some("expression".to_string()),
                "Expected a number, constant, function, or '('.",
                None,
            ));
        };

        match &tok.kind {
            TokenKind::Bound(value) => Ok((
                EvalVal {
                    dec: value.dec,
                    exact: value.exact.clone(),
                    is_euler: false,
                    shift: None,
                },
                tok.span,
            )),
            TokenKind::Number(raw) => {
                let val = Dec::parse(raw).map_err(|e| {
                    CalcError::from_num(e, Some("expression".to_string()), Some(tok.span))
                })?;
                Ok((
                    EvalVal {
                        dec: val,
                        exact: ExactVal::from_literal(raw),
                        is_euler: false,
                        shift: None,
                    },
                    tok.span,
                ))
            }
            TokenKind::LParen => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                let (v, _) = self.expression(0, depth + 1)?;
                match self.next_token() {
                    Some(close) if close.kind == TokenKind::RParen => Ok((
                        v,
                        CalcSpan {
                            start,
                            end: close.span.end,
                        },
                    )),
                    Some(other) => Err(CalcError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        "Expected closing parenthesis ')'.",
                        Some(other.span),
                    )),
                    None => Err(CalcError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        "Unclosed parenthesis '('.",
                        Some(tok.span),
                    )),
                }
            }
            TokenKind::Ident(name) => {
                // Constants
                if name == "pi" {
                    return Ok((
                        EvalVal {
                            dec: Dec::PI,
                            exact: Some(ExactVal::pi()),
                            is_euler: false,
                            shift: None,
                        },
                        tok.span,
                    ));
                }
                if name == "e" {
                    return Ok((EvalVal::euler(), tok.span));
                }
                if name == "ans" {
                    return Ok((
                        EvalVal {
                            dec: self.ans.dec,
                            exact: self.ans.exact.clone(),
                            is_euler: false,
                            shift: None,
                        },
                        tok.span,
                    ));
                }

                // Function calls must be followed by '('
                let Some(lp) = self.peek() else {
                    return Err(CalcError::new(
                        "unknown_identifier",
                        Some("expression".to_string()),
                        format!("Unknown identifier '{name}'."),
                        Some(tok.span),
                    ));
                };
                if lp.kind != TokenKind::LParen {
                    return Err(CalcError::new(
                        "syntax_error",
                        Some("expression".to_string()),
                        format!("Expected '(' after function '{name}'."),
                        Some(tok.span),
                    ));
                }
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1; // consume '('

                // The largest catalog signature has three operands.
                let mut args = Vec::new();
                if let Some(next) = self.peek() {
                    if next.kind == TokenKind::RParen {
                        return Err(CalcError::new(
                            "syntax_error",
                            Some("expression".to_string()),
                            format!("Function '{name}' requires at least one argument."),
                            Some(tok.span),
                        ));
                    }
                }
                let (first, _) = self.expression(0, depth + 1)?;
                args.push(first);
                while let Some(next) = self.peek() {
                    if next.kind == TokenKind::Comma {
                        self.pos += 1;
                        if args.len() >= 3 {
                            return Err(CalcError::new(
                                "syntax_error",
                                Some("expression".to_string()),
                                format!("Function '{name}' accepts at most 3 arguments."),
                                Some(next.span),
                            ));
                        }
                        let (arg, _) = self.expression(0, depth + 1)?;
                        args.push(arg);
                    } else {
                        break;
                    }
                }
                let end = match self.next_token() {
                    Some(close) if close.kind == TokenKind::RParen => close.span.end,
                    Some(other) => {
                        return Err(CalcError::new(
                            "syntax_error",
                            Some("expression".to_string()),
                            format!("Expected ')' closing function '{name}'."),
                            Some(other.span),
                        ));
                    }
                    None => {
                        return Err(CalcError::new(
                            "syntax_error",
                            Some("expression".to_string()),
                            format!("Unclosed '(' in call to '{name}'."),
                            Some(tok.span),
                        ));
                    }
                };
                let full_span = CalcSpan {
                    start: tok.span.start,
                    end,
                };
                let res = self
                    .eval_function(name, &args, full_span)?
                    .with_integer_proof(name, &args[0], args.get(1));
                Ok((res, full_span))
            }
            _ => Err(CalcError::new(
                "syntax_error",
                Some("expression".to_string()),
                "Unexpected token in expression.",
                Some(tok.span),
            )),
        }
    }

    fn eval_function(
        &mut self,
        name: &str,
        args: &[EvalVal],
        span: CalcSpan,
    ) -> Result<EvalVal, CalcError> {
        let unit = self.angle_unit;
        let map_err =
            |e: NumError| CalcError::from_num(e, Some("expression".to_string()), Some(span));

        match (name, args.len()) {
            ("sin" | "cos" | "tan", 1) => {
                let x = &args[0];
                let out = trig(name, x, unit).map_err(map_err)?;
                // An already-rounded radian can give a different answer.
                // Show the exact argument used by the calculation instead.
                let argument = match &x.exact {
                    Some(v)
                        if unit == AngleUnit::Rad
                            && (v.pi_multiple().is_some() || v.quarter_turn_offset().is_some()) =>
                    {
                        v.clone().render()
                    }
                    _ if x.shift.is_some() => x
                        .shift
                        .as_deref()
                        .and_then(|s| s.render())
                        .unwrap_or_else(|| x.dec.to_canonical_string()),
                    _ => x.dec.to_canonical_string(),
                };
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{name}({argument} {}) = {}",
                        unit.tag(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("asin" | "arcsin" | "acos" | "arccos" | "atan" | "arctan", 1) => {
                let x = &args[0];
                let out = inverse_trig(name, x, unit).map_err(map_err)?;
                let label = match name {
                    "asin" | "arcsin" => "asin",
                    "acos" | "arccos" => "acos",
                    _ => "atan",
                };
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{label}({}) = {} {}",
                        x.dec.to_canonical_string(),
                        out.dec.to_canonical_string(),
                        unit.tag()
                    ),
                );
                Ok(out)
            }
            ("sinh", 1) => {
                let x = args[0].dec;
                let r = x.sinh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "sinh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("cosh", 1) => {
                let x = args[0].dec;
                let r = x.cosh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "cosh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("tanh", 1) => {
                let x = args[0].dec;
                let r = x.tanh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "tanh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("asinh" | "arcsinh", 1) => {
                let x = args[0].dec;
                let r = x.asinh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "asinh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("acosh" | "arccosh", 1) => {
                let x = args[0].dec;
                let r = x.acosh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "acosh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("atanh" | "arctanh", 1) => {
                let x = args[0].dec;
                let r = x.atanh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "atanh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("ln", 1) => {
                let x = args[0].dec;
                let r = x.ln().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "ln({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("log" | "log10", 1) => {
                let x = args[0].dec;
                let r = x.log10().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "log10({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("log2", 1) => {
                let x = args[0].dec;
                let r = x.log2().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "log2({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("exp", 1) => {
                let x = args[0].dec;
                let r = x.exp().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "exp({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("exp10" | "pow10", 1) => {
                let x = args[0].dec;
                let r = Dec::TEN.pow(x).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "10^({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("exp2" | "pow2", 1) => {
                let x = args[0].dec;
                let r = Dec::TWO.pow(x).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "2^({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("sqrt", 1) => {
                let x = &args[0];
                let r = x.dec.sqrt().map_err(map_err)?;
                let exact = x.exact.as_ref().and_then(ExactVal::sqrt);
                let out = EvalVal::with_exact(r, exact);
                self.push_step(
                    StepKind::Step,
                    format!(
                        "√({}) = {}",
                        x.dec.to_canonical_string(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("cbrt", 1) => {
                let x = &args[0];
                let r = x.dec.cbrt().map_err(map_err)?;
                let exact = x.exact.as_ref().and_then(ExactVal::cbrt);
                let out = EvalVal::with_exact(r, exact);
                self.push_step(
                    StepKind::Step,
                    format!(
                        "∛({}) = {}",
                        x.dec.to_canonical_string(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("abs", 1) => {
                let x = &args[0];
                let r = x.dec.abs();
                let exact = x.exact.as_ref().and_then(ExactVal::abs_exact);
                let out = EvalVal::with_exact(r, exact);
                self.push_step(
                    StepKind::Step,
                    format!(
                        "|{}| = {}",
                        x.dec.to_canonical_string(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("floor" | "intg", 1) => {
                let x = args[0].dec;
                let r = x.floor().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{name}({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("ceil", 1) => {
                let x = args[0].dec;
                let r = x.ceil().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "ceil({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("round", 1) => {
                let x = args[0].dec;
                let r = x.round().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "round({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("trunc" | "int", 1) => {
                let x = args[0].dec;
                let r = x.trunc();
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{name}({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("frac", 1) => {
                let x = args[0].dec;
                Ok(EvalVal::approx(x.sub(x.trunc()).map_err(map_err)?))
            }
            ("rep" | "conjg", 1) => Ok(args[0].clone()),
            ("imp", 1) => Ok(EvalVal::with_exact(Dec::ZERO, Some(ExactVal::constant(0)))),
            ("rnd", 1) | ("rndfix", 1) if name == "rnd" || self.rounding.is_some() => {
                let rounding = self.rounding.unwrap_or(Rounding::Norm {});
                Ok(EvalVal::approx(
                    rounding.apply(args[0].dec).map_err(map_err)?,
                ))
            }
            ("rndfix", 2) => {
                let places = args[1]
                    .dec
                    .to_u64_exact()
                    .filter(|&n| n <= 9)
                    .ok_or_else(|| {
                        map_err(NumError::Domain(
                            "RndFix accepts 0 to 9 decimal places.".into(),
                        ))
                    })?;
                Ok(EvalVal::approx(
                    args[0].dec.round_places(places as u32).map_err(map_err)?,
                ))
            }
            ("mod_exp" | "modexp", 3) => {
                // Use the typed integer before its decimal display projection.
                let integer = |arg: &EvalVal| {
                    let fraction = match &arg.exact {
                        Some(symbolic) => symbolic.rational(),
                        None if arg.dec.is_integer() => {
                            Fraction::literal(&arg.dec.to_canonical_string())
                        }
                        None => None,
                    };
                    fraction
                        .filter(|f| f.den == 1)
                        .map(|f| f.num)
                        .ok_or_else(|| {
                            map_err(NumError::Domain(
                                "Modular powers require exact signed 128-bit integers.".into(),
                            ))
                        })
                };
                let base = integer(&args[0])?;
                let exponent = integer(&args[1])?;
                let modulus = integer(&args[2])?;
                if exponent < 0 || modulus <= 0 {
                    return Err(map_err(NumError::Domain(
                        "The exponent must be nonnegative and the modulus positive.".into(),
                    )));
                }
                let residue = calc_num::pow_mod_u128(
                    base.rem_euclid(modulus) as u128,
                    exponent as u128,
                    modulus as u128,
                )
                .map_err(map_err)?;
                Ok(EvalVal::with_exact(
                    Dec::from_parts(false, residue, 0).map_err(map_err)?,
                    args.iter()
                        .all(|arg| arg.exact.is_some())
                        .then(|| ExactVal::constant(residue as i128)),
                ))
            }
            ("fact" | "factorial", 1) => {
                let x = &args[0];
                let r = x.dec.factorial().map_err(map_err)?;
                let exact = x.exact.as_ref().and_then(ExactVal::factorial);
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{}! = {}",
                        x.dec.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::with_exact(r, exact))
            }
            ("sq" | "sqr", 1) => {
                let x = &args[0];
                let r = x.dec.mul(x.dec).map_err(map_err)?;
                let exact = x.exact.as_ref().and_then(|e| e.pow_int(2));
                let out = EvalVal::with_exact(r, exact);
                self.push_step(
                    StepKind::Step,
                    format!(
                        "({})² = {}",
                        x.dec.to_canonical_string(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("inv", 1) => {
                let x = &args[0];
                let r = Dec::ONE.div(x.dec).map_err(map_err)?;
                let exact = x.exact.as_ref().and_then(|e| ExactVal::constant(1).div(e));
                let out = EvalVal::with_exact(r, exact);
                self.push_step(
                    StepKind::Step,
                    format!(
                        "1/({}) = {}",
                        x.dec.to_canonical_string(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("pow", 2) => {
                let out = eval_pow(&args[0], &args[1]).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{}^{} = {}",
                        args[0].dec.to_canonical_string(),
                        args[1].dec.to_canonical_string(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("mod", 2) => {
                let (x, y) = (args[0].dec, args[1].dec);
                let r = x.rem_euclid(y).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{} mod {} = {}",
                        x.to_canonical_string(),
                        y.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            (op @ ("gcd" | "lcm"), 2) => {
                if !args[0].dec.is_integer() || !args[1].dec.is_integer() {
                    return Err(map_err(NumError::Domain(
                        "Integer operands are required.".to_string(),
                    )));
                }
                let (mut a, mut b) = (args[0].dec.abs(), args[1].dec.abs());
                while !b.is_zero() {
                    let rem = a.rem(b).map_err(map_err)?;
                    (a, b) = (b, rem);
                }
                let result = if op == "gcd" || a.is_zero() {
                    a
                } else {
                    args[0]
                        .dec
                        .abs()
                        .div(a)
                        .and_then(|v| v.mul(args[1].dec.abs()))
                        .map_err(map_err)?
                };
                self.push_step(
                    StepKind::Step,
                    format!("{op}({}, {}) = {result}", args[0].dec, args[1].dec),
                );
                Ok(EvalVal::approx(result))
            }
            ("npr" | "perm", 2) => {
                let (n, r_arg) = (args[0].dec, args[1].dec);
                let r = Dec::npr(n, r_arg).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "nPr({}, {}) = {}",
                        n.to_canonical_string(),
                        r_arg.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("ncr" | "comb", 2) => {
                let (n, r_arg) = (args[0].dec, args[1].dec);
                let r = Dec::ncr(n, r_arg).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "nCr({}, {}) = {}",
                        n.to_canonical_string(),
                        r_arg.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            ("root" | "yroot", 2) => {
                let (x, n) = (args[0].dec, args[1].dec);
                if n.is_zero() {
                    return Err(map_err(NumError::DivideByZero));
                }
                let r = if n == Dec::from_i64(2) {
                    x.sqrt().map_err(map_err)?
                } else if n == Dec::from_i64(3) {
                    x.cbrt().map_err(map_err)?
                } else if x.is_negative() {
                    // Odd integer root of negative number
                    if let Some(ni) = n.to_i64_exact() {
                        if (ni & 1) != 0 {
                            x.pow_rational(1, i128::from(ni)).map_err(map_err)?
                        } else {
                            return Err(map_err(NumError::Domain(
                                "Even root of a negative number is undefined in real numbers."
                                    .to_string(),
                            )));
                        }
                    } else {
                        return Err(map_err(NumError::Domain(
                            "Root of negative number requires an odd integer index.".to_string(),
                        )));
                    }
                } else if let Some(nf) = args[1].exact.as_ref().and_then(ExactVal::rational) {
                    x.pow_rational(nf.den, nf.num).map_err(map_err)?
                } else {
                    let inv = Dec::ONE.div(n).map_err(map_err)?;
                    x.pow(inv).map_err(map_err)?
                };
                let exact = args[1]
                    .exact
                    .as_ref()
                    .and_then(ExactVal::rational)
                    .and_then(|nf| Fraction::new(nf.den, nf.num))
                    .and_then(|inv| args[0].exact.as_ref()?.pow_rat(inv));
                let out = EvalVal::with_exact(r, exact);
                self.push_step(
                    StepKind::Step,
                    format!(
                        "root({}, {}) = {}",
                        x.to_canonical_string(),
                        n.to_canonical_string(),
                        out.dec.to_canonical_string()
                    ),
                );
                Ok(out)
            }
            ("log" | "logbase", 2) => {
                let (x, base) = (args[0].dec, args[1].dec);
                let r = x.log_base(base).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "log_{}({}) = {}",
                        base.to_canonical_string(),
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(EvalVal::approx(r))
            }
            (fn_name, arity) => Err(CalcError::new(
                "unknown_function",
                Some("expression".to_string()),
                format!("Unknown function '{fn_name}' with {arity} argument(s)."),
                Some(span),
            )),
        }
    }
}

/// Output of evaluating a scientific expression via [`scientific_eval`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SciEvalResult {
    pub exact: Option<String>,
    /// Trimmed input expression.
    pub expression: String,
    /// Angle unit used for evaluation.
    pub angle_unit: AngleUnit,
    /// Lossless canonical 34-digit decimal string.
    pub value: String,
    /// Human-readable grouped display string.
    pub display: String,
    /// Structured trace rows for the live formula console.
    pub steps: Vec<TraceStep>,
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub method_metadata: Option<Assurance>,
}

/// Evaluate a scientific expression string under `angle_unit` with optional previous `ans`.
pub fn scientific_eval(
    expression: &str,
    angle_unit: AngleUnit,
    ans: Option<&str>,
) -> Result<SciEvalResult, CalcError> {
    scientific_eval_reusing(expression, angle_unit, ans, &ExactClaim::Unstated)
}

/// [`scientific_eval`] with the exact form that the engine returned with `ans`.
pub fn scientific_eval_reusing(
    expression: &str,
    angle_unit: AngleUnit,
    ans: Option<&str>,
    ans_exact: &ExactClaim,
) -> Result<SciEvalResult, CalcError> {
    let ans = match ans {
        Some(raw) if !raw.trim().is_empty() => {
            let dec = Dec::parse(raw)
                .map_err(|e| CalcError::from_num(e, Some("ans".to_string()), None))?;
            match ans_exact {
                ExactClaim::Unstated => Operand {
                    dec,
                    exact: ExactVal::from_literal(raw.trim()),
                },
                claim => Operand::answer(dec, claim),
            }
        }
        _ => Operand::typed(Dec::ZERO),
    };
    scientific_eval_bound(expression, angle_unit, ans, &BTreeMap::new(), None)
}

pub(crate) fn scientific_eval_bound(
    expression: &str,
    angle_unit: AngleUnit,
    ans: Operand,
    bindings: &BTreeMap<String, Operand>,
    rounding: Option<Rounding>,
) -> Result<SciEvalResult, CalcError> {
    let trimmed = expression.trim();
    if trimmed.is_empty() {
        return Err(CalcError::new(
            "empty_expression",
            Some("expression".to_string()),
            "Expression cannot be empty.",
            Some(CalcSpan { start: 0, end: 0 }),
        ));
    }
    let tokens = tokenize(trimmed, bindings)?;
    if tokens.is_empty() {
        return Err(CalcError::new(
            "empty_expression",
            Some("expression".to_string()),
            "Expression cannot be empty.",
            Some(CalcSpan { start: 0, end: 0 }),
        ));
    }

    let mut parser = Parser {
        tokens: &tokens,
        pos: 0,
        angle_unit,
        ans,
        rounding,
        steps: vec![TraceStep {
            kind: StepKind::Input,
            text: trimmed.to_string(),
        }],
    };
    let (mut val, _) = parser.expression(0, 0)?;
    if let Some(extra) = parser.peek() {
        return Err(CalcError::new(
            "syntax_error",
            Some("expression".to_string()),
            "Unexpected trailing token in expression.",
            Some(extra.span),
        ));
    }

    if let Some(exact) = &val.exact {
        val.dec = exact.settle(val.dec);
    }
    let canon = val.dec.to_canonical_string();
    let display = val.dec.to_display_string();
    parser.steps.push(TraceStep {
        kind: StepKind::Result,
        text: format!("= {canon}"),
    });

    let catalog_call = tokens.windows(2).any(|pair| {
        matches!(&pair[0].kind, TokenKind::Ident(name) if matches!(name.as_str(),
            "int" | "intg" | "frac" | "rnd" | "rndfix" | "mod" | "modexp" | "mod_exp" | "rep" | "imp" | "conjg"))
            && pair[1].kind == TokenKind::LParen
    });
    let method_metadata = catalog_call.then(|| {
        if val.exact.is_some() {
            let mut metadata = Assurance::exact("typed_catalog_expression", "Real-valued expression with defined catalog operands.");
            metadata.limitations.push("The exact field gives the symbolic value. The value field is its decimal projection.");
            metadata
        } else {
            Assurance::decimal("decimal_catalog_expression", "Real-valued expression with defined catalog operands.")
        }
    });
    Ok(SciEvalResult {
        exact: val.exact.map(ExactVal::render),
        expression: trimmed.to_string(),
        angle_unit,
        value: canon,
        display,
        steps: parser.steps,
        method_metadata,
    })
}

/// Interactive keypad action for [`scientific_press`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum SciKey {
    /// Insert raw token/digits/operators into the expression (e.g. `"7"`, `"."`, `"+"`, `"("`, `")"`).
    Insert { text: String },
    /// Insert a function call opening (e.g. `"sin"`, `"ln"`, `"sqrt"`, `"cbrt"`, `"abs"`, `"nCr"`).
    Func { name: String },
    /// Insert a constant (`pi`, `e`, `ans`).
    Constant { name: String },
    /// Append postfix operator (`!`, `^2`, `^3`, `%`).
    Postfix { op: String },
    /// Wrap current expression or toggle sign (`±`).
    Negate,
    /// Remove last Unicode character.
    Backspace,
    /// Clear expression (keep memory & Ans).
    ClearEntry,
    /// Reset expression and Ans (keep memory).
    Clear,
    /// Evaluate expression (auto-closing any unclosed `(`).
    Equals,
    /// Switch angle unit (`deg`, `rad`, `grad`).
    SetAngleUnit { angle_unit: AngleUnit },
    /// Replace full expression text (e.g. direct keyboard typing).
    SetExpression { expression: String },
    /// Memory clear.
    Mc,
    /// Memory recall into expression.
    Mr,
    /// Memory store current evaluated/active value.
    Ms,
    /// Memory add current value.
    MPlus,
    /// Memory subtract current value.
    MMinus,
}

/// Serializable state of the interactive Scientific calculator.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SciState {
    #[serde(default)]
    pub exact: Option<String>,
    #[serde(default)]
    pub expression: String,
    #[serde(default)]
    pub angle_unit: AngleUnit,
    #[serde(default = "default_zero")]
    pub ans: String,
    #[serde(default = "default_zero")]
    pub display: String,
    #[serde(default = "default_zero")]
    pub display_grouped: String,
    #[serde(default)]
    pub steps: Vec<TraceStep>,
    #[serde(default)]
    pub memory: MemoryBank,
    #[serde(default)]
    pub just_evaluated: bool,
    #[serde(default)]
    pub error: Option<CalcError>,
}

fn default_zero() -> String {
    "0".to_string()
}

impl Default for SciState {
    fn default() -> Self {
        Self {
            exact: None,
            expression: String::new(),
            angle_unit: AngleUnit::Deg,
            ans: "0".to_string(),
            display: "0".to_string(),
            display_grouped: "0".to_string(),
            steps: Vec::new(),
            memory: MemoryBank::default(),
            just_evaluated: false,
            error: None,
        }
    }
}

fn is_binary_start(text: &str) -> bool {
    matches!(
        text.trim(),
        "+" | "-" | "−" | "*" | "×" | "/" | "÷" | "^" | "mod" | "nPr" | "nCr"
    )
}

fn auto_close_parens(expr: &str) -> String {
    let mut open = 0usize;
    for ch in expr.chars() {
        if ch == '(' {
            open += 1;
        } else if ch == ')' && open > 0 {
            open -= 1;
        }
    }
    let mut out = expr.to_string();
    let mut i = 0;
    while i < open && out.len() < MAX_EXPR_BYTES {
        out.push(')');
        i += 1;
    }
    out
}

fn active_value_dec(state: &SciState) -> Result<Dec, CalcError> {
    if state.just_evaluated || state.expression.trim().is_empty() {
        return Dec::parse(&state.ans)
            .map_err(|e| CalcError::from_num(e, Some("ans".to_string()), None));
    }
    let closed = auto_close_parens(&state.expression);
    let eval = scientific_eval(&closed, state.angle_unit, Some(&state.ans))?;
    Dec::parse(&eval.value).map_err(|e| CalcError::from_num(e, None, None))
}

/// Apply one interactive [`SciKey`] transition to `state`.
pub fn scientific_press(mut state: SciState, key: &SciKey) -> Result<SciState, CalcError> {
    if let Err((field, err)) = state.memory.normalize() {
        return Err(CalcError::from_num(err, field.map(str::to_string), None));
    }

    match key {
        SciKey::Clear => {
            let mem = core::mem::take(&mut state.memory);
            let unit = state.angle_unit;
            state = SciState {
                angle_unit: unit,
                memory: mem,
                ..SciState::default()
            };
        }
        SciKey::ClearEntry => {
            state.expression.clear();
            state.display = "0".to_string();
            state.display_grouped = "0".to_string();
            state.steps.clear();
            state.just_evaluated = false;
            state.error = None;
        }
        SciKey::SetAngleUnit { angle_unit } => {
            state.angle_unit = *angle_unit;
        }
        SciKey::SetExpression { expression } => {
            if expression.len() > MAX_EXPR_BYTES {
                return Err(CalcError::new(
                    "expression_too_long",
                    Some("expression".to_string()),
                    format!("Expression exceeds maximum length of {MAX_EXPR_BYTES} bytes."),
                    None,
                ));
            }
            state.expression = expression.clone();
            state.just_evaluated = false;
            state.error = None;
        }
        SciKey::Backspace => {
            state.error = None;
            state.just_evaluated = false;
            state.expression.pop();
        }
        SciKey::Insert { text } => {
            state.error = None;
            if state.just_evaluated {
                if is_binary_start(text) {
                    state.expression = format!("Ans{text}");
                } else {
                    state.expression = text.clone();
                }
                state.just_evaluated = false;
            } else {
                if state.expression.len() + text.len() > MAX_EXPR_BYTES {
                    return Err(CalcError::new(
                        "expression_too_long",
                        Some("expression".to_string()),
                        format!("Expression exceeds maximum length of {MAX_EXPR_BYTES} bytes."),
                        None,
                    ));
                }
                state.expression.push_str(text);
            }
        }
        SciKey::Func { name } => {
            state.error = None;
            let snippet = match name.as_str() {
                "ten_pow" | "10^x" => "10^(".to_string(),
                "two_pow" | "2^x" => "2^(".to_string(),
                "exp" | "e^x" => "exp(".to_string(),
                "reciprocal" | "1/x" => "1/(".to_string(),
                other => format!("{other}("),
            };
            if state.just_evaluated {
                state.expression = format!("{snippet}Ans)");
                state.just_evaluated = false;
            } else {
                if state.expression.len() + snippet.len() > MAX_EXPR_BYTES {
                    return Err(CalcError::new(
                        "expression_too_long",
                        Some("expression".to_string()),
                        format!("Expression exceeds maximum length of {MAX_EXPR_BYTES} bytes."),
                        None,
                    ));
                }
                state.expression.push_str(&snippet);
            }
        }
        SciKey::Constant { name } => {
            state.error = None;
            let token = match name.to_ascii_lowercase().as_str() {
                "pi" | "π" => "π",
                "e" => "e",
                "ans" => "Ans",
                _ => {
                    return Err(CalcError::new(
                        "unknown_identifier",
                        Some("name".to_string()),
                        format!("Unknown constant '{name}'."),
                        None,
                    ));
                }
            };
            if state.just_evaluated {
                state.expression = token.to_string();
                state.just_evaluated = false;
            } else {
                state.expression.push_str(token);
            }
        }
        SciKey::Postfix { op } => {
            state.error = None;
            let suffix = match op.as_str() {
                "!" | "fact" => "!",
                "^2" | "square" | "²" => "^2",
                "^3" | "cube" | "³" => "^3",
                "%" | "percent" => "%",
                _ => {
                    return Err(CalcError::new(
                        "invalid_request",
                        Some("op".to_string()),
                        format!("Unsupported postfix operator '{op}'."),
                        None,
                    ));
                }
            };
            if state.just_evaluated {
                state.expression = format!("Ans{suffix}");
                state.just_evaluated = false;
            } else {
                state.expression.push_str(suffix);
            }
        }
        SciKey::Negate => {
            state.error = None;
            if state.just_evaluated {
                state.expression = "-Ans".to_string();
                state.just_evaluated = false;
            } else if let Some(rest) = state.expression.strip_prefix('-') {
                state.expression = rest.to_string();
            } else if state.expression.is_empty() {
                state.expression = "-".to_string();
            } else {
                state.expression = format!("-({})", state.expression);
            }
        }
        SciKey::Equals => {
            let expr = if state.expression.trim().is_empty() {
                state.ans.clone()
            } else {
                auto_close_parens(&state.expression)
            };
            match scientific_eval(&expr, state.angle_unit, Some(&state.ans)) {
                Ok(res) => {
                    state.expression = res.expression;
                    state.ans = res.value.clone();
                    state.display = res.value;
                    state.display_grouped = res.display;
                    state.exact = res.exact;
                    state.steps = res.steps;
                    state.just_evaluated = true;
                    state.error = None;
                }
                Err(err) => {
                    state.error = Some(err);
                    state.display = "Error".to_string();
                    state.display_grouped = "Error".to_string();
                    state.just_evaluated = false;
                }
            }
        }
        SciKey::Mc => {
            state.memory.clear_all();
        }
        SciKey::Mr => {
            if let Ok(val) = state.memory.recall(None) {
                let s = val.to_canonical_string();
                if state.just_evaluated {
                    state.expression = s;
                    state.just_evaluated = false;
                } else {
                    state.expression.push_str(&s);
                }
                state.error = None;
            }
        }
        SciKey::Ms => match active_value_dec(&state) {
            Ok(v) => {
                let _ = state.memory.store(v, None, None);
            }
            Err(e) => {
                state.error = Some(e);
            }
        },
        SciKey::MPlus => match active_value_dec(&state) {
            Ok(v) => {
                if let Err(e) = state.memory.add_to(v, None) {
                    state.error = Some(CalcError::from_num(e, None, None));
                }
            }
            Err(e) => {
                state.error = Some(e);
            }
        },
        SciKey::MMinus => match active_value_dec(&state) {
            Ok(v) => {
                if let Err(e) = state.memory.sub_from(v, None) {
                    state.error = Some(CalcError::from_num(e, None, None));
                }
            }
            Err(e) => {
                state.error = Some(e);
            }
        },
    }

    if !state.just_evaluated {
        state.exact = None;
    }
    Ok(state)
}

#[cfg(test)]
mod catalog_tests {
    use super::*;

    #[test]
    fn rational_pi_trig_reduces_before_rounding() {
        // mpmath 1.4.1 at 170 decimal digits with exact coefficients,
        // rounded once to decimal34. Adding an even integer is a full turn.
        for (expr, expected) in [
            ("sin((1e35+1/8)*pi)", "0.3826834323650897717284599840303989"),
            (
                "cos(-(1e35+1/8)*pi)",
                "0.9238795325112867561281831893967883",
            ),
            (
                "tan((1e35-1/8)*pi)",
                "-0.4142135623730950488016887242096981",
            ),
            (
                "sin(1.000000000000000000000000000000001*pi)",
                "-3.141592653589793238462643383279503e-33",
            ),
            (
                "tan(0.5000000000000000000000000000000001*pi)",
                "-3183098861837906715377675267450287",
            ),
            (
                "tan(0.4999999999999999999999999999999999*pi)",
                "3183098861837906715377675267450287",
            ),
            ("sin(pi/7)", "0.4338837391175581204757683328483588"),
        ] {
            let result = scientific_eval(expr, AngleUnit::Rad, None).unwrap();
            assert_eq!(result.value, expected, "{expr}");
            assert_eq!(result.exact, None, "{expr}");
        }
    }

    #[test]
    fn rational_pi_special_angles_survive_large_turns() {
        // The unreduced degree count does not fit in i128.
        let out = scientific_eval("sin((1e37+1/6)*pi)", AngleUnit::Rad, None).unwrap();
        assert_eq!(out.value, "0.5");
        assert_eq!(out.exact.as_deref(), Some("1/2"));
        assert!(out.steps.iter().any(|step| step.text.contains("*pi/6 rad")));
        for expr in ["tan((1e37+1/2)*pi)", "tan(-(1e37+1/2)*pi)"] {
            let err = scientific_eval(expr, AngleUnit::Rad, None).unwrap_err();
            assert_eq!(err.code, "domain_error");
        }
    }

    #[test]
    fn quarter_turn_offsets_keep_the_side_of_the_pole() {
        // tan(k*pi + pi/2 + r) = -cot(r). The sign depends on r
        // even when adding r to the decimal approximation of pi/2 loses it.
        for (expr, expected) in [
            ("tan(pi/2+1e-34)", "-1e+34"),
            ("tan(pi/2-1e-34)", "1e+34"),
            ("tan(-pi/2+1e-34)", "-1e+34"),
            ("tan(-pi/2-1e-34)", "1e+34"),
            ("tan(3*pi/2-1e-38)", "1e+38"),
            ("tan(-3*pi/2+1e-38)", "-1e+38"),
            ("sin(pi-1e-34)", "1e-34"),
            ("sin(-pi+1e-34)", "-1e-34"),
            ("cos(-pi/2-1e-34)", "-1e-34"),
            (
                "cos((1e35+1/2)*pi-0.25)",
                "0.2474039592545229295968487048493892",
            ),
            ("tan(pi/2+0.5)", "-1.830487721712451919268019438968817"),
        ] {
            let out = scientific_eval(expr, AngleUnit::Rad, None).unwrap();
            assert_eq!(out.value, expected, "{expr}");
            assert_eq!(out.exact, None);
        }
        assert_eq!(
            scientific_eval("tan(pi/2+1/7-1/7)", AngleUnit::Rad, None)
                .unwrap_err()
                .code,
            "domain_error"
        );
        let trace = scientific_eval("tan(pi/2-1/8)", AngleUnit::Rad, None).unwrap();
        assert!(trace
            .steps
            .iter()
            .any(|step| step.text.contains("-1/8+pi/2 rad")));
    }

    #[test]
    fn decimal_quarter_offsets_survive_beyond_the_fraction_limit() {
        // Below 1e-38 the reduced denominator can exceed i128. At these
        // scales sin(r) rounds to r and cot(r) rounds to 1/r at 34 digits.
        for (expr, expected) in [
            ("tan(pi/2+1e-39)", "-1e+39"),
            ("tan(pi/2-1e-39)", "1e+39"),
            ("tan(-pi/2+1e-39)", "-1e+39"),
            ("tan(-pi/2-1e-39)", "1e+39"),
            ("tan(1e-300-pi/2)", "-1e+300"),
            ("tan(-(pi/2-1e-300))", "-1e+300"),
            ("tan(acos(0)+10^-39)", "-1e+39"),
            ("tan(2*atan(1)-1e-9999)", "1e+9999"),
            ("tan(pi/2+1e-9999)", "-1e+9999"),
            ("tan(3*pi/2+4e-300)", "-2.5e+299"),
            ("sin(-pi+1e-9999)", "-1e-9999"),
            ("cos(pi/2-1e-9999)", "1e-9999"),
            ("tan(pi/2+1e-39-2e-39)", "1e+39"),
            ("tan((pi+2e-39)/2)", "-1e+39"),
            ("tan(2*(pi/4-5e-40))", "1e+39"),
            ("tan((pi/2+1e-39)^1)", "-1e+39"),
            (
                "tan(pi/2+1e-38+1e-39)",
                "-9.090909090909090909090909090909091e+37",
            ),
            ("tan(pi/2+1/8+1e-39-1/8)", "-1e+39"),
            ("tan(pi/2+1e-39+1/3-1/3)", "-1e+39"),
            ("tan(pi/2+1e-39+1-1)", "-1e+39"),
            ("tan(pi/2+1e-39-pi/2)", "1e-39"),
        ] {
            let out = scientific_eval(expr, AngleUnit::Rad, None).unwrap();
            assert_eq!(out.value, expected, "{expr}");
            assert_eq!(out.exact, None);
        }
        for expr in ["tan(pi/2)", "tan(pi/2+1e-39-1e-39)"] {
            assert_eq!(
                scientific_eval(expr, AngleUnit::Rad, None)
                    .unwrap_err()
                    .code,
                "domain_error"
            );
        }
        let trace = scientific_eval("tan(pi/2+1e-39)", AngleUnit::Rad, None).unwrap();
        let lost = scientific_eval("tan((pi+1e-9999)/2)", AngleUnit::Rad, None).unwrap_err();
        assert_eq!(lost.code, "domain_error");
        assert!(lost.message.contains("precision"));
        assert!(trace
            .steps
            .iter()
            .any(|step| step.text.contains("pi/2+1e-39 rad")));
    }

    #[test]
    fn quarter_turn_coefficients_keep_sign_before_multiplication_by_pi() {
        // tan(pi/2 + pi*r) = -cot(pi*r). The first correction to
        // -1/(pi*r) is O(r) and cannot affect these 34-digit references.
        for (expr, expected) in [
            ("tan((pi/2+1e-39)*1e-39*1e39)", "-1e+39"),
            ("tan((pi/2-1e-39)*1e300/1e300)", "1e+39"),
            (
                "tan((pi/2+1e-39)*1e-39)",
                "1.570796326794896619231321691639751e-39",
            ),
            (
                "tan((1+1e-38)*(pi/2))",
                "-6.366197723675813430755350534900574e+37",
            ),
            (
                "tan(-7*pi/2+1e-38*pi)",
                "-3.183098861837906715377675267450287e+37",
            ),
            (
                "tan(-7*pi/2-1e-38*pi)",
                "3.183098861837906715377675267450287e+37",
            ),
            (
                "tan((1e-38*pi)-(7*pi/2))",
                "-3.183098861837906715377675267450287e+37",
            ),
            (
                "tan((1/2+1e-39)*pi)",
                "-3.183098861837906715377675267450287e+38",
            ),
            (
                "tan(pi*(1/2-1e-39))",
                "3.183098861837906715377675267450287e+38",
            ),
            (
                "tan((-7/2+1e-38)*pi)",
                "-3.183098861837906715377675267450287e+37",
            ),
            (
                "tan((1/2+1e-9999)*pi)",
                "-3.183098861837906715377675267450287e+9998",
            ),
            (
                "tan((pi/2)*(1+1e-39))",
                "-6.366197723675813430755350534900574e+38",
            ),
            (
                "tan((1-1e-39)*(pi/2))",
                "6.366197723675813430755350534900574e+38",
            ),
            (
                "tan(pi/2+1e-39*pi)",
                "-3.183098861837906715377675267450287e+38",
            ),
            (
                "cos((-1/2+1e-9999)*pi)",
                "3.141592653589793238462643383279503e-9999",
            ),
            (
                "sin((1+1e-39)*pi)",
                "-3.141592653589793238462643383279503e-39",
            ),
        ] {
            let out = scientific_eval(expr, AngleUnit::Rad, None).unwrap();
            assert_eq!(out.value, expected, "{expr}");
            assert_eq!(out.exact, None);
        }
    }

    #[test]
    fn non_pi_arithmetic_keeps_its_decimal_rounding() {
        let trace = scientific_eval("tan((1/2+1e-39)*pi)", AngleUnit::Rad, None).unwrap();
        assert!(trace
            .steps
            .iter()
            .any(|step| step.text.contains("pi/2+1e-39*pi rad")));
        for (expr, expected) in [
            ("(1/3+1e-39)*2", "0.6666666666666666666666666666666666"),
            ("(1/3-1e-39)/2", "0.1666666666666666666666666666666666"),
        ] {
            let out = scientific_eval(expr, AngleUnit::Rad, None).unwrap();
            assert_eq!(out.value, expected, "{expr}");
        }
    }

    #[test]
    fn quarter_turn_offsets_follow_inverse_trig_angle_units() {
        for (expr, unit, expected) in [
            ("tan(asin(1)+1e-34)", AngleUnit::Rad, "-1e+34"),
            ("tan(2*atan(1)-1e-34)", AngleUnit::Rad, "1e+34"),
            ("sin(acos(-1)-1e-34)", AngleUnit::Rad, "1e-34"),
            (
                "sin(asin(1)+1e-3)",
                AngleUnit::Deg,
                "0.999999999847691290110512024178152",
            ),
            (
                "sin(asin(1)+1e-3)",
                AngleUnit::Grad,
                "0.9999999998766299449889197123435585",
            ),
            (
                "sin(asin(1)+1e-3)",
                AngleUnit::Rad,
                "0.9999995000000416666652777778025794",
            ),
        ] {
            let out = scientific_eval(expr, unit, None).unwrap();
            assert_eq!(out.value, expected, "{expr}");
        }
    }

    #[test]
    fn rational_pi_does_not_snap_decimal_radians_or_change_other_units() {
        for (expr, unit, expected) in [
            (
                "sin(3.141592653589793238462643383279503)",
                AngleUnit::Rad,
                "-1.158028306006248941790250554076922e-34",
            ),
            (
                "sin(pi/7)",
                AngleUnit::Deg,
                "0.007832939265482470450766287639012068",
            ),
            (
                "cos(pi/7)",
                AngleUnit::Grad,
                "0.9999751508449972619904151443818499",
            ),
        ] {
            let result = scientific_eval(expr, unit, None).unwrap();
            assert_eq!(result.value, expected);
            assert_eq!(result.exact, None);
        }
    }

    #[test]
    fn exponent_signs_keep_the_number_and_the_original_byte_offsets() {
        let eval = |source| scientific_eval(source, AngleUnit::Rad, None).unwrap().value;
        for literal in ["1e-3", "1e−3", "1E−3", ".1E−2"] {
            assert_eq!(eval(literal), "0.001", "{literal}");
        }
        assert_eq!(eval("1e−3*5"), "0.005");
        assert_eq!(eval("(-32)^2e−1"), "-2");
        assert_eq!(eval("1e − 3"), eval("e-3"));
        assert_eq!(eval("e−3"), eval("e-3"));
        assert_eq!(eval("1e−2e−1"), eval("0.01*e-1"));
        assert_eq!(eval("1e−2e-1"), eval("0.01*e-1"));
    }

    #[test]
    fn adjacent_number_literals_require_an_operator() {
        for (expr, start, end) in [
            ("1.2.3", 3, 5),
            ("1..3", 2, 4),
            (".2.8", 2, 4),
            ("1.0e-3.5", 6, 8),
            ("1.0e−3.5", 8, 10),
            ("1e2.5", 3, 5),
            ("12 345", 3, 6),
            ("2 1/3", 2, 3),
            ("1\t2", 2, 3),
            ("1\u{202f}000", 4, 7),
            ("π+sin(3.4.5)", 10, 12),
        ] {
            let err = scientific_eval(expr, AngleUnit::Deg, None).unwrap_err();
            assert_eq!(err.code, "syntax_error", "{expr}");
            assert_eq!(err.span, Some(CalcSpan { start, end }), "{expr}");
        }
        for expr in [
            "(2)3", "2π", "2e", "2e3", "1.2e-3", "2sin(30)", "2. * .5", "2+1/3",
        ] {
            assert!(
                scientific_eval(expr, AngleUnit::Deg, None).is_ok(),
                "{expr}"
            );
        }
    }

    #[test]
    fn scalar_catalog_examples_and_rounding_ties() {
        for (expression, value) in [
            ("Int(-3.5)", "-3"),
            ("int(3.5)", "3"),
            ("Intg(-3.5)", "-4"),
            ("intg(3.5)", "3"),
            ("Frac(-3.5)", "-0.5"),
            ("frac(3.5)", "0.5"),
            ("RnD(1/3)", "0.3333333333"),
            ("RndFix(1.23456,3)", "1.235"),
            ("rndfix(-2.5,0)", "-2"),
            ("rndfix(-3.5,0)", "-4"),
            ("MOD(17,3)", "2"),
            ("mod(-17,3)", "1"),
            ("MOD_Exp(2,100,97)", "16"),
            ("modexp(-2,3,5)", "2"),
            ("modexp(0,0,1)", "0"),
            ("Rep(-4)", "-4"),
            ("ImP(-4)", "0"),
            ("Conjg(-4)", "-4"),
        ] {
            let out = scientific_eval(expression, AngleUnit::Rad, None).unwrap();
            assert_eq!(out.value, value, "{expression}");
        }
        let out = scientific_eval("modexp(12345678901234567890123456789123456789,321,9876543210123456789987654321012345679)", AngleUnit::Rad, None).unwrap();
        assert_eq!(
            out.exact.as_deref(),
            Some("6519738306331673478902365883485314680")
        );
    }

    #[test]
    fn catalog_arity_and_domains() {
        for expr in [
            "mod(1,0)",
            "modexp(1,-1,3)",
            "modexp(0,0,0)",
            "modexp(2,3.5,3)",
            "modexp(2,2)",
            "modexp(2,2,3,4)",
            "intg(1,2)",
            "rndfix(2,10)",
            "rndfix(2,-1)",
            "rndfix(2,0.5)",
        ] {
            assert!(
                scientific_eval(expr, AngleUnit::Rad, None).is_err(),
                "{expr}"
            );
        }
    }

    #[test]
    fn powers_of_e_use_exp_not_the_rounded_constant() {
        // Expected values: mpmath 1.4.1 exp() at 80 digits, rounded to 34 significant digits
        // (generator: ref_exp.py, kept with the PR handoff notes).
        for (expression, expected) in [
            ("e^(1000)", "1.970071114017046993888879352243323e+434"),
            ("e^(-10000)", "1.135483865314736098540938875066248e-4343"),
            ("e^(1/3)", "1.395612425086089528628125319602587"),
            ("e^(2.5)", "12.18249396070347343807017595116797"),
            ("(e)^(100)", "2.688117141816135448412625551580014e+43"),
            ("e^(-1000.5)", "3.078724698804883464177286839363786e-435"),
            ("e^(23025)", "4.270176462662951634812865930866055e+9999"),
            ("e^(0.001)", "1.001000500166708341668055753993058"),
            ("e^2", "7.389056098930650227230427460575008"),
            ("e\u{b2}", "7.389056098930650227230427460575008"),
            ("e\u{b3}", "20.08553692318766774092852965458172"),
        ] {
            let out = scientific_eval(expression, AngleUnit::Rad, None).unwrap();
            assert_eq!(
                Dec::parse(&out.value).unwrap(),
                Dec::parse(expected).unwrap(),
                "{expression}"
            );
        }
        let out = scientific_eval("e^(1000)", AngleUnit::Rad, None).unwrap();
        assert!(
            out.steps
                .iter()
                .any(|step| step.text.starts_with("e ^ 1000 =")),
            "trace should name the constant e"
        );
    }
}

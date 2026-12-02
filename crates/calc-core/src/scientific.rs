//! Scientific expression evaluator and interactive keypad reducer.
//!
//! Features:
//! - Full operator precedence, right-associative `^`, implicit multiplication (`2pi`, `3(4+5)`).
//! - Bounded depth (`MAX_PAREN_DEPTH = 64`), byte cap (`MAX_EXPR_BYTES = 4096`), token cap (`MAX_TOKENS = 1024`).
//! - `Deg` / `Rad` / `Grad` angle modes with exact special-angle reduction via `calc-num`.
//! - Structured step-by-step trace (`steps`) and byte-span errors (`CalcSpan`).
//! - 20-slot memory integration and interactive keypad reducer (`scientific_press`).
#![forbid(unsafe_code)]

mod exact;

use calc_num::{AngleUnit, Dec, NumError};
use serde::{Deserialize, Serialize};

use crate::memory::MemoryBank;
use crate::{CalcError, CalcSpan, StepKind, TraceStep};

/// Maximum UTF-8 byte length of a scientific expression.
pub const MAX_EXPR_BYTES: usize = 4096;

/// Maximum number of lexer tokens permitted in a single expression.
pub const MAX_TOKENS: usize = 1024;

/// Maximum recursion / nesting depth (parentheses, unary/power chains, function calls).
pub const MAX_PAREN_DEPTH: usize = 64;

/// Maximum number of trace steps emitted per evaluation.
const MAX_STEPS: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
enum TokenKind {
    Number(String),
    Ident(String),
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

fn tokenize(input: &str) -> Result<Vec<Token>, CalcError> {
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
            // Consume scientific exponent ONLY if `e`/`E` is immediately followed by `[+-]?[0-9]+`
            // so `2e` or `2e + 1` lexes cleanly as `2` * `e`!
            if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
                let mut probe = i + 1;
                if probe < bytes.len() && (bytes[probe] == b'+' || bytes[probe] == b'-') {
                    probe += 1;
                }
                if probe < bytes.len() && bytes[probe].is_ascii_digit() {
                    i = probe;
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                }
            }
            let slice = input.get(start..i).unwrap_or("");
            tokens.push(Token {
                kind: TokenKind::Number(slice.to_string()),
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

        // ASCII identifier (function, constant, or infix keyword like mod/nPr/nCr)
        if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            i += ch_len;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let raw = input.get(start..i).unwrap_or("");
            tokens.push(Token {
                kind: TokenKind::Ident(raw.to_ascii_lowercase()),
                span: CalcSpan { start, end: i },
            });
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
    matches!(name, "mod" | "npr" | "ncr")
}

fn can_start_implicit_factor(tok: &Token) -> bool {
    match &tok.kind {
        TokenKind::Number(_) | TokenKind::LParen | TokenKind::Sqrt | TokenKind::Cbrt => true,
        TokenKind::Ident(name) => !is_infix_ident(name),
        _ => false,
    }
}

struct Parser<'a> {
    tokens: &'a [Token],
    pos: usize,
    angle_unit: AngleUnit,
    ans: Dec,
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

    fn parse_add_sub(&mut self, depth: usize) -> Result<(Dec, CalcSpan), CalcError> {
        let (mut acc, mut acc_span) = self.parse_mul_div(depth)?;
        while let Some(tok) = self.peek() {
            match tok.kind {
                TokenKind::Plus => {
                    self.pos += 1;
                    let (rhs, rspan) = self.parse_mul_div(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = acc.add(rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{} + {} = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                TokenKind::Minus => {
                    self.pos += 1;
                    let (rhs, rspan) = self.parse_mul_div(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = acc.sub(rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{} − {} = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                _ => break,
            }
        }
        Ok((acc, acc_span))
    }

    fn parse_mul_div(&mut self, depth: usize) -> Result<(Dec, CalcSpan), CalcError> {
        let (mut acc, mut acc_span) = self.parse_unary(depth)?;
        while let Some(tok) = self.peek() {
            match &tok.kind {
                TokenKind::Star => {
                    self.pos += 1;
                    let (rhs, rspan) = self.parse_unary(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = acc.mul(rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{} × {} = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                TokenKind::Slash => {
                    self.pos += 1;
                    let (rhs, rspan) = self.parse_unary(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = acc.div(rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{} ÷ {} = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                TokenKind::Ident(name) if name == "mod" => {
                    self.pos += 1;
                    let (rhs, rspan) = self.parse_unary(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = acc.rem(rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{} mod {} = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                TokenKind::Ident(name) if name == "npr" => {
                    self.pos += 1;
                    let (rhs, rspan) = self.parse_unary(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = Dec::npr(acc, rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "nPr({}, {}) = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                TokenKind::Ident(name) if name == "ncr" => {
                    self.pos += 1;
                    let (rhs, rspan) = self.parse_unary(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = Dec::ncr(acc, rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "nCr({}, {}) = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                _ if can_start_implicit_factor(tok) => {
                    // Implicit multiplication: `2pi`, `3(4+5)`, `2sin(30)`, `(1+2)(3+4)`
                    let (rhs, rspan) = self.parse_unary(depth)?;
                    let span = CalcSpan {
                        start: acc_span.start,
                        end: rspan.end,
                    };
                    let res = acc.mul(rhs).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{} × {} = {}",
                            acc.to_canonical_string(),
                            rhs.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    acc = res;
                    acc_span = span;
                }
                _ => break,
            }
        }
        Ok((acc, acc_span))
    }

    fn parse_unary(&mut self, depth: usize) -> Result<(Dec, CalcSpan), CalcError> {
        let Some(tok) = self.peek() else {
            return Err(CalcError::new(
                "syntax_error",
                Some("expression".to_string()),
                "Unexpected end of expression.",
                None,
            ));
        };
        match tok.kind {
            TokenKind::Plus => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let (v, rspan) = self.parse_unary(depth + 1)?;
                Ok((
                    v,
                    CalcSpan {
                        start,
                        end: rspan.end,
                    },
                ))
            }
            TokenKind::Minus => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let (v, rspan) = self.parse_unary(depth + 1)?;
                Ok((
                    v.neg(),
                    CalcSpan {
                        start,
                        end: rspan.end,
                    },
                ))
            }
            TokenKind::Sqrt => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let (v, rspan) = self.parse_unary(depth + 1)?;
                let span = CalcSpan {
                    start,
                    end: rspan.end,
                };
                let res = v.sqrt().map_err(|e| {
                    CalcError::from_num(e, Some("expression".to_string()), Some(span))
                })?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "√({}) = {}",
                        v.to_canonical_string(),
                        res.to_canonical_string()
                    ),
                );
                Ok((res, span))
            }
            TokenKind::Cbrt => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                let (v, rspan) = self.parse_unary(depth + 1)?;
                let span = CalcSpan {
                    start,
                    end: rspan.end,
                };
                let res = v.cbrt().map_err(|e| {
                    CalcError::from_num(e, Some("expression".to_string()), Some(span))
                })?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "∛({}) = {}",
                        v.to_canonical_string(),
                        res.to_canonical_string()
                    ),
                );
                Ok((res, span))
            }
            _ => self.parse_power(depth),
        }
    }

    fn parse_power(&mut self, depth: usize) -> Result<(Dec, CalcSpan), CalcError> {
        let (base, bspan) = self.parse_postfix(depth)?;
        if let Some(tok) = self.peek() {
            if tok.kind == TokenKind::Caret {
                self.check_depth(depth + 1, tok.span)?;
                self.pos += 1;
                // Right-associative: `2^3^2 = 2^(3^2)` and `2^-3 = 2^(-3)`
                let (exp, espan) = self.parse_unary(depth + 1)?;
                let span = CalcSpan {
                    start: bspan.start,
                    end: espan.end,
                };
                let res = base.pow(exp).map_err(|e| {
                    CalcError::from_num(e, Some("expression".to_string()), Some(span))
                })?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{}^{} = {}",
                        base.to_canonical_string(),
                        exp.to_canonical_string(),
                        res.to_canonical_string()
                    ),
                );
                return Ok((res, span));
            }
        }
        Ok((base, bspan))
    }

    fn parse_postfix(&mut self, depth: usize) -> Result<(Dec, CalcSpan), CalcError> {
        let (mut val, mut span) = self.parse_primary(depth)?;
        while let Some(tok) = self.peek() {
            match tok.kind {
                TokenKind::Bang => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = val.factorial().map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{}! = {}",
                            val.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    val = res;
                }
                TokenKind::Pow2 => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = val.mul(val).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{}² = {}",
                            val.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    val = res;
                }
                TokenKind::Pow3 => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = val.pow_int(3).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{}³ = {}",
                            val.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    val = res;
                }
                TokenKind::Percent => {
                    let end = tok.span.end;
                    self.pos += 1;
                    span = CalcSpan {
                        start: span.start,
                        end,
                    };
                    let res = val.div(Dec::HUNDRED).map_err(|e| {
                        CalcError::from_num(e, Some("expression".to_string()), Some(span))
                    })?;
                    self.push_step(
                        StepKind::Step,
                        format!(
                            "{}% = {}",
                            val.to_canonical_string(),
                            res.to_canonical_string()
                        ),
                    );
                    val = res;
                }
                _ => break,
            }
        }
        Ok((val, span))
    }

    fn parse_primary(&mut self, depth: usize) -> Result<(Dec, CalcSpan), CalcError> {
        let Some(tok) = self.next_token() else {
            return Err(CalcError::new(
                "syntax_error",
                Some("expression".to_string()),
                "Expected a number, constant, function, or '('.",
                None,
            ));
        };

        match &tok.kind {
            TokenKind::Number(raw) => {
                let val = Dec::parse(raw).map_err(|e| {
                    CalcError::from_num(e, Some("expression".to_string()), Some(tok.span))
                })?;
                Ok((val, tok.span))
            }
            TokenKind::LParen => {
                let start = tok.span.start;
                self.check_depth(depth + 1, tok.span)?;
                let (v, _) = self.parse_add_sub(depth + 1)?;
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
                    return Ok((Dec::PI, tok.span));
                }
                if name == "e" {
                    return Ok((Dec::E, tok.span));
                }
                if name == "ans" {
                    return Ok((self.ans, tok.span));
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

                // Parse 1 or 2 arguments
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
                let (first, _) = self.parse_add_sub(depth + 1)?;
                args.push(first);
                while let Some(next) = self.peek() {
                    if next.kind == TokenKind::Comma {
                        self.pos += 1;
                        if args.len() >= 2 {
                            return Err(CalcError::new(
                                "syntax_error",
                                Some("expression".to_string()),
                                format!("Function '{name}' accepts at most 2 arguments."),
                                Some(next.span),
                            ));
                        }
                        let (arg, _) = self.parse_add_sub(depth + 1)?;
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
                let res = self.eval_function(name, &args, full_span)?;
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
        args: &[Dec],
        span: CalcSpan,
    ) -> Result<Dec, CalcError> {
        let unit = self.angle_unit;
        let map_err =
            |e: NumError| CalcError::from_num(e, Some("expression".to_string()), Some(span));

        match (name, args.len()) {
            ("sin", 1) => {
                let x = args[0];
                let r = x.sin(unit).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "sin({} {}) = {}",
                        x.to_canonical_string(),
                        unit.tag(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("cos", 1) => {
                let x = args[0];
                let r = x.cos(unit).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "cos({} {}) = {}",
                        x.to_canonical_string(),
                        unit.tag(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("tan", 1) => {
                let x = args[0];
                let r = x.tan(unit).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "tan({} {}) = {}",
                        x.to_canonical_string(),
                        unit.tag(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("asin" | "arcsin", 1) => {
                let x = args[0];
                let r = x.asin(unit).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "asin({}) = {} {}",
                        x.to_canonical_string(),
                        r.to_canonical_string(),
                        unit.tag()
                    ),
                );
                Ok(r)
            }
            ("acos" | "arccos", 1) => {
                let x = args[0];
                let r = x.acos(unit).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "acos({}) = {} {}",
                        x.to_canonical_string(),
                        r.to_canonical_string(),
                        unit.tag()
                    ),
                );
                Ok(r)
            }
            ("atan" | "arctan", 1) => {
                let x = args[0];
                let r = x.atan(unit).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "atan({}) = {} {}",
                        x.to_canonical_string(),
                        r.to_canonical_string(),
                        unit.tag()
                    ),
                );
                Ok(r)
            }
            ("sinh", 1) => {
                let x = args[0];
                let r = x.sinh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "sinh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("cosh", 1) => {
                let x = args[0];
                let r = x.cosh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "cosh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("tanh", 1) => {
                let x = args[0];
                let r = x.tanh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "tanh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("asinh" | "arcsinh", 1) => {
                let x = args[0];
                let r = x.asinh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "asinh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("acosh" | "arccosh", 1) => {
                let x = args[0];
                let r = x.acosh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "acosh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("atanh" | "arctanh", 1) => {
                let x = args[0];
                let r = x.atanh().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "atanh({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("ln", 1) => {
                let x = args[0];
                let r = x.ln().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "ln({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("log", 2) => {
                // Natural-entry log(x, b) prints the second argument as the base.
                let value = args[0].ln().map_err(map_err)?;
                let base = args[1].ln().map_err(map_err)?;
                value.div(base).map_err(map_err)
            }
            ("log" | "log10", 1) => {
                let x = args[0];
                let r = x.log10().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "log10({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("log2", 1) => {
                let x = args[0];
                let r = x.log2().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "log2({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("exp", 1) => {
                let x = args[0];
                let r = x.exp().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "exp({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("exp10" | "pow10", 1) => {
                let x = args[0];
                let r = Dec::TEN.pow(x).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "10^({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("exp2" | "pow2", 1) => {
                let x = args[0];
                let r = Dec::TWO.pow(x).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "2^({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("sqrt", 1) => {
                let x = args[0];
                let r = x.sqrt().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "√({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("cbrt", 1) => {
                let x = args[0];
                let r = x.cbrt().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "∛({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("abs", 1) => {
                let x = args[0];
                let r = x.abs();
                self.push_step(
                    StepKind::Step,
                    format!(
                        "|{}| = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("floor", 1) => {
                let x = args[0];
                let r = x.floor().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "floor({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("ceil", 1) => {
                let x = args[0];
                let r = x.ceil().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "ceil({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("round", 1) => {
                let x = args[0];
                let r = x.round().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "round({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("trunc", 1) => {
                let x = args[0];
                let r = x.trunc();
                self.push_step(
                    StepKind::Step,
                    format!(
                        "trunc({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("fact" | "factorial", 1) => {
                let x = args[0];
                let r = x.factorial().map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!("{}! = {}", x.to_canonical_string(), r.to_canonical_string()),
                );
                Ok(r)
            }
            ("sq" | "sqr", 1) => {
                let x = args[0];
                let r = x.mul(x).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "({})² = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("inv", 1) => {
                let x = args[0];
                let r = Dec::ONE.div(x).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "1/({}) = {}",
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("pow", 2) => {
                let (x, y) = (args[0], args[1]);
                let r = x.pow(y).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{}^{} = {}",
                        x.to_canonical_string(),
                        y.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("mod", 2) => {
                let (x, y) = (args[0], args[1]);
                let r = x.rem(y).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "{} mod {} = {}",
                        x.to_canonical_string(),
                        y.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            (op @ ("gcd" | "lcm"), 2) => {
                if !args[0].is_integer() || !args[1].is_integer() {
                    return Err(map_err(NumError::Domain(
                        "Integer operands are required.".to_string(),
                    )));
                }
                let (mut a, mut b) = (args[0].abs(), args[1].abs());
                while !b.is_zero() {
                    let rem = a.rem(b).map_err(map_err)?;
                    (a, b) = (b, rem);
                }
                let result = if op == "gcd" || a.is_zero() {
                    a
                } else {
                    args[0]
                        .abs()
                        .div(a)
                        .and_then(|v| v.mul(args[1].abs()))
                        .map_err(map_err)?
                };
                self.push_step(
                    StepKind::Step,
                    format!("{op}({}, {}) = {result}", args[0], args[1]),
                );
                Ok(result)
            }
            ("npr" | "perm", 2) => {
                let (n, r_arg) = (args[0], args[1]);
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
                Ok(r)
            }
            ("ncr" | "comb", 2) => {
                let (n, r_arg) = (args[0], args[1]);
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
                Ok(r)
            }
            ("root" | "yroot", 2) => {
                let (x, n) = (args[0], args[1]);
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
                            let inv = Dec::ONE.div(n).map_err(map_err)?;
                            x.abs().pow(inv).map_err(map_err)?.neg()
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
                } else {
                    let inv = Dec::ONE.div(n).map_err(map_err)?;
                    x.pow(inv).map_err(map_err)?
                };
                self.push_step(
                    StepKind::Step,
                    format!(
                        "root({}, {}) = {}",
                        x.to_canonical_string(),
                        n.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
            }
            ("logbase", 2) => {
                let (x, base) = (args[0], args[1]);
                if base == Dec::ONE {
                    return Err(map_err(NumError::Domain(
                        "Logarithm base cannot be 1.".to_string(),
                    )));
                }
                let lx = x.ln().map_err(map_err)?;
                let lb = base.ln().map_err(map_err)?;
                let r = lx.div(lb).map_err(map_err)?;
                self.push_step(
                    StepKind::Step,
                    format!(
                        "log_{}({}) = {}",
                        base.to_canonical_string(),
                        x.to_canonical_string(),
                        r.to_canonical_string()
                    ),
                );
                Ok(r)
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
}

/// Evaluate a scientific expression string under `angle_unit` with optional previous `ans`.
pub fn scientific_eval(
    expression: &str,
    angle_unit: AngleUnit,
    ans: Option<&str>,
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
    let ans_dec = match ans {
        Some(raw) if !raw.trim().is_empty() => {
            Dec::parse(raw).map_err(|e| CalcError::from_num(e, Some("ans".to_string()), None))?
        }
        _ => Dec::ZERO,
    };

    let tokens = tokenize(trimmed)?;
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
        ans: ans_dec,
        steps: vec![TraceStep {
            kind: StepKind::Input,
            text: trimmed.to_string(),
        }],
    };
    let (val, _) = parser.parse_add_sub(0)?;
    if let Some(extra) = parser.peek() {
        return Err(CalcError::new(
            "syntax_error",
            Some("expression".to_string()),
            "Unexpected trailing token in expression.",
            Some(extra.span),
        ));
    }

    let canon = val.to_canonical_string();
    let display = val.to_display_string();
    parser.steps.push(TraceStep {
        kind: StepKind::Result,
        text: format!("= {canon}"),
    });

    Ok(SciEvalResult {
        exact: exact::evaluate(&tokens, ans, angle_unit),
        expression: trimmed.to_string(),
        angle_unit,
        value: canon,
        display,
        steps: parser.steps,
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

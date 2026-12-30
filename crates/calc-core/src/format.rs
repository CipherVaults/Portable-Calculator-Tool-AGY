//! Structured expression entry and precision-aware representations of scalar results.
use crate::formula::{self, invalid, Expr, Result};
use crate::scientific::{scientific_eval, ExactClaim, Operand, Rounding, SciEvalResult};
use calc_num::{AngleUnit, Dec, FormatOptions};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Representation {
    Exact,
    Decimal,
    Improper,
    Mixed,
    Scientific,
    Engineering,
    Sexagesimal,
}
#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NormMode {
    #[default]
    Norm1,
    Norm2,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DisplayMode {
    Norm,
    Fix,
    Sci,
    Eng,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Value {
    expression: String,
    ans: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FormatRequest {
    value: Value,
    representation: Representation,
    #[serde(default)]
    angle_unit: AngleUnit,
    #[serde(default = "digits")]
    digits: u8,
    #[serde(default, rename = "normMode")]
    pub norm_mode: Option<NormMode>,
    #[serde(default, rename = "displayMode")]
    pub display_mode: Option<DisplayMode>,
}
fn digits() -> u8 {
    6
}
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BoxTree {
    Text {
        text: String,
    },
    Row {
        items: Vec<BoxTree>,
    },
    Fraction {
        numerator: Box<BoxTree>,
        denominator: Box<BoxTree>,
    },
    Root {
        radicand: Box<BoxTree>,
    },
    Power {
        base: Box<BoxTree>,
        exponent: Box<BoxTree>,
    },
}
fn text(s: impl Into<String>) -> BoxTree {
    BoxTree::Text { text: s.into() }
}
fn boxes(expr: &Expr) -> BoxTree {
    match expr {
        Expr::Literal(n) => text(n.to_canonical_string()),
        Expr::Name(n) => text(n),
        Expr::Unary(a) => BoxTree::Row {
            items: vec![text("−"), boxes(a)],
        },
        Expr::Binary(b'/', a, b) => BoxTree::Fraction {
            numerator: Box::new(boxes(a)),
            denominator: Box::new(boxes(b)),
        },
        Expr::Binary(b'^', a, b) => BoxTree::Power {
            base: Box::new(boxes(a)),
            exponent: Box::new(boxes(b)),
        },
        Expr::Binary(op, a, b) => BoxTree::Row {
            items: vec![boxes(a), text(char::from(*op).to_string()), boxes(b)],
        },
        Expr::Call(name, args) if name == "SQRT" && args.len() == 1 => BoxTree::Root {
            radicand: Box::new(boxes(&args[0])),
        },
        _ => text(""),
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Formatted {
    representation: Representation,
    available: Vec<Representation>,
    box_tree: BoxTree,
    linear_text: String,
}
fn rational(s: &str) -> Option<(i128, i128)> {
    if let Some((n, d)) = s.split_once('/') {
        let d = d.parse().ok()?;
        if d <= 0 {
            return None;
        }
        Some((n.parse().ok()?, d))
    } else {
        Some((s.parse().ok()?, 1))
    }
}
fn padded(mut mantissa: String, places: usize) -> String {
    let present = mantissa.split_once('.').map_or(0, |(_, frac)| frac.len());
    if places > present {
        if present == 0 {
            mantissa.push('.');
        }
        for _ in present..places {
            mantissa.push('0');
        }
    }
    mantissa
}

fn exponent_text(n: Dec, engineering: bool, precision: Option<u8>) -> Result<String> {
    let n = if let Some(digits) = precision {
        n.round_significant(u32::from(digits))?
    } else {
        n
    };
    let exp = if engineering {
        n.sci_exp().div_euclid(3) * 3
    } else {
        n.sci_exp()
    };
    // Always extract normalized digits, including at either end of the decimal range.
    let normalized = n.format_with_options(FormatOptions {
        sci_high: i32::MIN,
        ..FormatOptions::CANONICAL
    });
    let mantissa = normalized.split('e').next().unwrap_or(&normalized);
    let mut digits = mantissa.trim_start_matches('-').replace('.', "");
    let integer = (n.sci_exp() - exp + 1) as usize;
    while digits.len() < integer {
        digits.push('0');
    }
    if digits.len() > integer {
        digits.insert(integer, '.');
    }
    if let Some(precision) = precision {
        digits = padded(digits, usize::from(precision).saturating_sub(integer));
    }
    Ok(format!(
        "{}{digits}e{exp}",
        if n.is_negative() { "-" } else { "" }
    ))
}

fn decimal_text(n: Dec, mode: DisplayMode, norm: NormMode, digits: u8) -> Result<String> {
    match mode {
        DisplayMode::Norm => {
            let lower = match norm {
                NormMode::Norm1 => -2,
                NormMode::Norm2 => -9,
            };
            Ok(n.format_with_options(FormatOptions {
                sci_high: 10,
                sci_low: lower,
                group_sep: None,
            }))
        }
        DisplayMode::Fix => {
            let rounded = n.round_places(u32::from(digits))?;
            let fixed = rounded.format_with_options(FormatOptions {
                sci_high: i32::MAX,
                sci_low: i32::MIN,
                group_sep: None,
            });
            Ok(padded(fixed, usize::from(digits)))
        }
        DisplayMode::Sci => exponent_text(n, false, Some(digits)),
        DisplayMode::Eng => exponent_text(n, true, Some(digits)),
    }
}

fn format_result(
    result: &SciEvalResult,
    repr: Representation,
    places: u8,
    display: Option<(DisplayMode, NormMode)>,
) -> Result<Formatted> {
    use Representation::*;
    if !(1..=12).contains(&places) {
        return Err(invalid("Use one through twelve display digits."));
    }
    let n = Dec::parse(&result.value)?;
    let fraction = result.exact.as_deref().and_then(rational);
    let mut available = vec![Decimal, Engineering, Scientific, Sexagesimal];
    if result.exact.is_some() {
        available.insert(0, Exact);
    }
    if fraction.is_some() {
        available.extend([Improper, Mixed]);
    }
    if !available.contains(&repr) {
        return Err(invalid(
            "The requested representation is unavailable for this result.",
        ));
    }
    let linear_text = match (repr, display) {
        (Decimal | Engineering | Scientific, Some((mode, norm))) => {
            decimal_text(n, mode, norm, places)?
        }
        (Exact | Improper, _) => result
            .exact
            .clone()
            .ok_or_else(|| invalid("No exact form."))?,
        (Decimal, None) => result.value.clone(),
        (Mixed, _) => {
            let (num, den) =
                fraction.ok_or_else(|| invalid("Expected an exact rational result."))?;
            let rem = num.unsigned_abs() % den as u128;
            if rem == 0 || num.unsigned_abs() < den as u128 {
                result
                    .exact
                    .clone()
                    .ok_or_else(|| invalid("No exact form."))?
            } else {
                format!("{} {rem}/{den}", num / den)
            }
        }
        (Scientific | Engineering, None) => exponent_text(n, repr == Engineering, None)?,
        (Sexagesimal, _) => {
            let absolute = n.abs();
            let mut degrees = absolute.trunc();
            let minute_fraction = absolute.sub(degrees)?.mul(Dec::from_i64(60))?;
            let mut minutes = minute_fraction.trunc();
            let factor = Dec::TEN.pow_int(i64::from(places))?;
            let mut seconds = minute_fraction
                .sub(minutes)?
                .mul(Dec::from_i64(60))?
                .mul(factor)?
                .round()?
                .div(factor)?;
            if seconds >= Dec::from_i64(60) {
                seconds = Dec::ZERO;
                minutes = minutes.add(Dec::ONE)?;
            }
            if minutes >= Dec::from_i64(60) {
                minutes = Dec::ZERO;
                degrees = degrees.add(Dec::ONE)?;
            }
            format!(
                "{}{}° {}′ {}″",
                if n.is_negative() { "−" } else { "" },
                degrees.to_canonical_string(),
                minutes.to_canonical_string(),
                seconds.to_canonical_string()
            )
        }
    };
    let box_tree = if matches!(repr, Exact | Improper) {
        formula::parse(&linear_text)
            .map(|e| boxes(&e))
            .unwrap_or_else(|_| text(&linear_text))
    } else {
        text(&linear_text)
    };
    Ok(Formatted {
        representation: repr,
        available,
        box_tree,
        linear_text,
    })
}
pub fn format(req: FormatRequest) -> Result<Formatted> {
    let value = scientific_eval(
        &req.value.expression,
        req.angle_unit,
        req.value.ans.as_deref(),
    )
    .map_err(|e| invalid(&e.message))?;
    let mode = req
        .display_mode
        .or(req.norm_mode.map(|_| DisplayMode::Norm));
    // Representation-only clients retain their existing lossless decimal and exponent views.
    let (repr, display) = match (req.representation, mode) {
        (
            Representation::Decimal | Representation::Scientific | Representation::Engineering,
            Some(mode),
        ) => {
            let repr = match mode {
                DisplayMode::Sci => Representation::Scientific,
                DisplayMode::Eng => Representation::Engineering,
                _ => Representation::Decimal,
            };
            (repr, Some((mode, req.norm_mode.unwrap_or_default())))
        }
        (repr, _) => (repr, None),
    };
    format_result(&value, repr, req.digits, display)
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Node {
    Number {
        value: String,
    },
    Symbol {
        id: String,
    },
    Operator {
        op: String,
    },
    Expression {
        source: String,
    },
    Row {
        items: Vec<Node>,
    },
    Fraction {
        numerator: Box<Node>,
        denominator: Box<Node>,
    },
    Power {
        base: Box<Node>,
        exponent: Box<Node>,
    },
    Root {
        radicand: Box<Node>,
    },
    Binary {
        op: String,
        left: Box<Node>,
        right: Box<Node>,
    },
    Unary {
        op: String,
        operand: Box<Node>,
    },
    Call {
        name: String,
        args: Vec<Node>,
    },
    Placeholder,
}
// Names are case-sensitive. The distribution result p and memory P are distinct.
const DOCUMENT_SYMBOLS: &[&str] = &[
    "Ans",
    "r",
    "θ",
    "Xbar",
    "R2",
    "FResult",
    "RResult",
    "SimResult",
    "PlyResult",
    "p",
    "xInv",
    "x1InvN",
    "x2InvN",
    "zLow",
    "zUp",
    "tLow",
    "tUp",
];
fn symbol(s: &str) -> bool {
    DOCUMENT_SYMBOLS.contains(&s) || (s.len() == 1 && s.as_bytes()[0].is_ascii_uppercase())
}
fn emit(
    node: &Node,
    bindings: &BTreeMap<String, Dec>,
    dst: &mut String,
    depth: usize,
    fuel: &mut usize,
) -> Result<()> {
    if depth > 32 || *fuel == 0 || dst.len() > 4096 {
        return Err(invalid("Expression document exceeds its limit."));
    }
    *fuel -= 1;
    let mut child = |n: &Node, dst: &mut String| emit(n, bindings, dst, depth + 1, fuel);
    match node {
        Node::Number { value } => {
            Dec::parse(value)?;
            dst.push_str(value);
        }
        Node::Symbol { id } => match id.as_str() {
            "π" => dst.push_str("pi"),
            "pi" | "e" => dst.push_str(id),
            _ => {
                if !bindings.contains_key(id) {
                    return Err(invalid(&format!("Unbound symbol {id}.")));
                }
                // Name the binding so that its exact value travels with it.
                dst.push('(');
                dst.push_str(id);
                dst.push(')');
            }
        },
        Node::Row { items } => {
            for n in items {
                child(n, dst)?;
            }
        }
        Node::Expression { source } => {
            if source.len() > 4096 {
                return Err(invalid("Expression exceeds its size limit."));
            }
            dst.push_str(source);
        }
        Node::Operator { op }
            if matches!(
                op.as_str(),
                "+" | "-" | "*" | "/" | "^" | "(" | ")" | "," | "!" | "%"
            ) =>
        {
            dst.push_str(op)
        }
        Node::Operator { op } if matches!(op.as_str(), "mod" | "nPr" | "nCr") => {
            dst.push(' ');
            dst.push_str(op);
            dst.push(' ');
        }
        Node::Fraction {
            numerator: left,
            denominator: right,
        }
        | Node::Power {
            base: left,
            exponent: right,
        }
        | Node::Binary { left, right, .. } => {
            let op = match node {
                Node::Fraction { .. } => "/",
                Node::Power { .. } => "^",
                Node::Binary { op, .. } if matches!(op.as_str(), "+" | "-" | "*" | "/" | "^") => {
                    op.as_str()
                }
                Node::Binary { op, .. } if op == "mod" => " mod ",
                _ => return Err(invalid("Unsupported binary operator.")),
            };
            dst.push_str("((");
            child(left, dst)?;
            dst.push(')');
            dst.push_str(op);
            dst.push('(');
            child(right, dst)?;
            dst.push_str("))");
        }
        Node::Root { radicand } => {
            dst.push_str("sqrt(");
            child(radicand, dst)?;
            dst.push(')');
        }
        Node::Unary { op, operand } if op == "-" || op == "+" => {
            dst.push('(');
            dst.push_str(op);
            dst.push('(');
            child(operand, dst)?;
            dst.push_str("))");
        }
        Node::Call { name, args }
            if !name.is_empty()
                && name.len() <= 16
                && name.as_bytes()[0].is_ascii_alphabetic()
                && name.bytes().all(|b| b.is_ascii_alphanumeric()) =>
        {
            dst.push_str(name);
            dst.push('(');
            for (i, a) in args.iter().enumerate() {
                if i > 0 {
                    dst.push(',');
                }
                child(a, dst)?;
            }
            dst.push(')');
        }
        _ => return Err(invalid("Incomplete or unsupported expression node.")),
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Document {
    version: u8,
    root: Node,
    #[serde(default)]
    bindings: BTreeMap<String, Dec>,
    /// The `exact` text that came with a bound answer, by name. Without this
    /// field every binding is a typed decimal. With it, a name that is missing,
    /// unreadable or in conflict with its decimal is a rounded decimal.
    exact: Option<BTreeMap<String, ExactClaim>>,
    #[serde(default)]
    angle_unit: AngleUnit,
    requested_representation: Option<Representation>,
    /// The display setting for `Rnd(x)` and `RndFix(x)`. Without this field
    /// `Rnd` keeps ten significant digits and `RndFix` needs its places.
    rounding: Option<Rounding>,
}
#[derive(Serialize)]
pub struct Rendered {
    value: String,
    exact: Option<String>,
    precision: &'static str,
    #[serde(flatten)]
    format: Formatted,
}
/// A position in the user's unmodified expression, when available.
/// Offsets in generated formulas are deliberately never exposed as input offsets.
#[derive(Debug)]
pub struct DocumentError {
    pub cause: calc_num::NumError,
    pub span: Option<crate::CalcSpan>,
}

impl From<calc_num::NumError> for DocumentError {
    fn from(cause: calc_num::NumError) -> Self {
        Self { cause, span: None }
    }
}

pub fn document(req: Document) -> Result<Rendered> {
    document_with_span(req).map_err(|e| e.cause)
}

pub fn document_with_span(req: Document) -> std::result::Result<Rendered, DocumentError> {
    if req.version != 1
        || req.bindings.len() > 26 + DOCUMENT_SYMBOLS.len()
        || !req.bindings.keys().all(|s| symbol(s))
    {
        return Err(invalid("Invalid document version or bindings.").into());
    }
    if req.rounding.is_some_and(|rounding| !rounding.is_valid()) {
        return Err(invalid("FIX takes 0 to 9 decimal places. SCI takes 1 to 10 digits.").into());
    }
    let mut source = String::new();
    emit(&req.root, &req.bindings, &mut source, 0, &mut 256)?;
    let operand = |name: &str, dec: Dec| match &req.exact {
        None => Operand::typed(dec),
        Some(claims) => {
            let unproven = ExactClaim::Unproven(serde::de::IgnoredAny);
            Operand::answer(dec, claims.get(name).unwrap_or(&unproven))
        }
    };
    let bindings: BTreeMap<String, Operand> = req
        .bindings
        .iter()
        .map(|(name, dec)| (name.clone(), operand(name, *dec)))
        .collect();
    let ans = bindings
        .get("Ans")
        .cloned()
        .unwrap_or_else(|| Operand::typed(Dec::ZERO));
    let result = crate::scientific::scientific_eval_bound(
        &source,
        req.angle_unit,
        ans,
        &bindings,
        req.rounding,
    )
    .map_err(|e| {
        let span = if matches!(req.root, Node::Expression { .. }) {
            // scientific_eval_bound tokenizes the trimmed expression.
            let offset = source.len() - source.trim_start().len();
            e.span.map(|s| crate::CalcSpan {
                start: offset + s.start,
                end: offset + s.end,
            })
        } else {
            None
        };
        DocumentError {
            cause: invalid(&e.message),
            span,
        }
    })?;
    let repr = req
        .requested_representation
        .unwrap_or(if result.exact.is_some() {
            Representation::Exact
        } else {
            Representation::Decimal
        });
    let format = format_result(&result, repr, 6, None)?;
    Ok(Rendered {
        value: result.value,
        precision: if result.exact.is_some() {
            "exactWithDecimalApproximation"
        } else {
            "decimal34"
        },
        exact: result.exact,
        format,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn display(
        input: &str,
        mode: DisplayMode,
        norm: Option<NormMode>,
        digits: u8,
    ) -> Result<String> {
        format(FormatRequest {
            value: Value {
                expression: input.into(),
                ans: None,
            },
            representation: Representation::Decimal,
            angle_unit: AngleUnit::Rad,
            digits,
            norm_mode: norm,
            display_mode: Some(mode),
        })
        .map(|out| out.linear_text)
    }

    #[test]
    fn norm_modes_switch_at_inclusive_lower_and_exclusive_upper_limits() {
        for (raw, norm1, norm2) in [
            ("0", "0", "0"),
            ("-0.01", "-0.01", "-0.01"),
            ("0.00999", "9.99e-3", "0.00999"),
            ("1e-9", "1e-9", "0.000000001"),
            ("1e-10", "1e-10", "1e-10"),
            ("9999999999", "9999999999", "9999999999"),
            ("1e10", "1e+10", "1e+10"),
        ] {
            assert_eq!(display(raw, DisplayMode::Norm, None, 10).unwrap(), norm1);
            assert_eq!(
                display(raw, DisplayMode::Norm, Some(NormMode::Norm2), 10).unwrap(),
                norm2
            );
        }
    }

    #[test]
    fn explicit_modes_round_half_even_and_pad_display_digits() {
        for (raw, mode, digits, expected) in [
            ("1.245", DisplayMode::Fix, 2, "1.24"),
            ("1.255", DisplayMode::Fix, 2, "1.26"),
            ("-0.0004", DisplayMode::Fix, 2, "0.00"),
            ("1e-9999", DisplayMode::Sci, 3, "1.00e-9999"),
            ("9.995", DisplayMode::Sci, 3, "1.00e1"),
            ("999.95", DisplayMode::Eng, 4, "1.000e3"),
            ("0.000012345", DisplayMode::Eng, 4, "12.34e-6"),
        ] {
            assert_eq!(display(raw, mode, None, digits).unwrap(), expected);
        }
        assert!(display("1", DisplayMode::Sci, None, 13).is_err());
        assert!(display("1", DisplayMode::Norm, None, 0).is_err());
    }
}

//! Structured expression entry and precision-aware representations of scalar results.
use crate::formula::{self, invalid, Expr, Result};
use crate::scientific::{scientific_eval, SciEvalResult};
use calc_num::{AngleUnit, Dec};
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
fn format_result(result: &SciEvalResult, repr: Representation, places: u8) -> Result<Formatted> {
    use Representation::*;
    if places > 12 {
        return Err(invalid("Use zero through twelve fractional places."));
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
    let linear_text = match repr {
        Exact | Improper => result
            .exact
            .clone()
            .ok_or_else(|| invalid("No exact form."))?,
        Decimal => result.value.clone(),
        Mixed => {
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
        Scientific | Engineering => {
            let exp = n.sci_exp();
            let exp = if repr == Engineering {
                exp.div_euclid(3) * 3
            } else {
                exp
            };
            // Rescale the coefficient text directly, including at the decimal exponent bounds.
            let raw = n.to_canonical_string();
            let mantissa = raw.split(['e', 'E']).next().unwrap_or(&raw);
            let mut digits = mantissa.trim_start_matches('-').replace('.', "");
            digits = digits.trim_start_matches('0').to_owned();
            if digits.is_empty() {
                digits.push('0');
            }
            let integer = (n.sci_exp() - exp + 1) as usize;
            while digits.len() < integer {
                digits.push('0');
            }
            if digits.len() > integer {
                digits.insert(integer, '.');
                while digits.ends_with('0') {
                    digits.pop();
                }
                if digits.ends_with('.') {
                    digits.pop();
                }
            }
            format!("{}{digits}e{exp}", if n.is_negative() { "-" } else { "" })
        }
        Sexagesimal => {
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
    format_result(&value, req.representation, req.digits)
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
fn symbol(s: &str) -> bool {
    matches!(
        s,
        "Ans" | "Xbar" | "R2" | "FResult" | "RResult" | "SimResult" | "PlyResult"
    ) || (s.len() == 1 && s.as_bytes()[0].is_ascii_uppercase())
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
                let v = bindings
                    .get(id)
                    .ok_or_else(|| invalid(&format!("Unbound symbol {id}.")))?;
                dst.push('(');
                dst.push_str(&v.to_canonical_string());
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
    #[serde(default)]
    angle_unit: AngleUnit,
    requested_representation: Option<Representation>,
}
#[derive(Serialize)]
pub struct Rendered {
    value: String,
    exact: Option<String>,
    precision: &'static str,
    #[serde(flatten)]
    format: Formatted,
}
pub fn document(req: Document) -> Result<Rendered> {
    if req.version != 1 || req.bindings.len() > 33 || !req.bindings.keys().all(|s| symbol(s)) {
        return Err(invalid("Invalid document version or bindings."));
    }
    let mut source = String::new();
    emit(&req.root, &req.bindings, &mut source, 0, &mut 256)?;
    let result = crate::scientific::scientific_eval_bound(
        &source,
        req.angle_unit,
        req.bindings
            .get("Ans")
            .map(|v| v.to_canonical_string())
            .as_deref(),
        &req.bindings,
    )
    .map_err(|e| invalid(&e.message))?;
    let repr = req
        .requested_representation
        .unwrap_or(if result.exact.is_some() {
            Representation::Exact
        } else {
            Representation::Decimal
        });
    let format = format_result(&result, repr, 6)?;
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

//! Rectangular relations, parameter families and table-linked samples.
use crate::compiler::{compile_bound, CompiledProgram, DerivativeStatus};
use crate::instrument::Window;
use crate::numerical::domain;
use crate::sampler::{sample_bound, validate_functions_list};
use crate::{AngleUnit, FunctionSpec, GraphError, MAX_EXPR_BYTES};
use serde::{Deserialize, Serialize};

type Result<T> = core::result::Result<T, GraphError>;
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Region {
    #[default]
    Union,
    Intersection,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    functions: Vec<FunctionSpec>,
    window: Window,
    #[serde(default)]
    angle_unit: AngleUnit,
    #[serde(default)]
    region: Region,
    coefficient: Option<f64>,
    #[serde(default)]
    coefficients: std::collections::BTreeMap<String, f64>,
    #[serde(default)]
    xs: Vec<f64>,
    trace: Option<f64>,
    #[serde(default)]
    selected: usize,
}
#[derive(Clone, Copy, PartialEq)]
enum Relation {
    Eq,
    Lt,
    Le,
    Gt,
    Ge,
}
struct Rule<'a> {
    source: &'a str,
    explicit_parameter: bool,
    cartesian: bool,
    horizontal: bool,
    relation: Relation,
    domain: Option<[f64; 2]>,
    parameter: String,
    values: Vec<f64>,
}
fn parse_rule(text: &str, coefficient: f64) -> Result<Rule<'_>> {
    let text = text.trim();
    // The arguments within a suffix may themselves contain commas.
    let suffix = text.rfind('[').or_else(|| {
        let at = text.rfind('(')?;
        let inner = text[at + 1..].strip_suffix(')')?;
        inner.contains('=').then_some(at)
    });
    let (head, spec) = if let Some(at) = suffix {
        let prefix = text[..at].trim_end();
        (
            prefix.strip_suffix(',').unwrap_or(prefix).trim_end(),
            Some(&text[at..]),
        )
    } else {
        (text, None)
    };
    let mut source = head;
    let mut horizontal = false;
    let mut relation = Relation::Eq;
    if let Some(first) = head
        .chars()
        .next()
        .filter(|c| matches!(c, 'x' | 'X' | 'y' | 'Y'))
    {
        let rest = head[first.len_utf8()..].trim_start();
        for (sign, rel) in [
            (">=", Relation::Ge),
            ("<=", Relation::Le),
            ("≥", Relation::Ge),
            ("≤", Relation::Le),
            (">", Relation::Gt),
            ("<", Relation::Lt),
            ("=", Relation::Eq),
        ] {
            if let Some(rhs) = rest.strip_prefix(sign) {
                source = rhs.trim();
                horizontal = first.eq_ignore_ascii_case(&'x');
                relation = rel;
                break;
            }
        }
    }
    let mut range = None;
    let mut parameter = String::from("a");
    let mut vals = vec![coefficient];
    if let Some(raw) = spec {
        let single = raw.starts_with('(');
        let (open, close) = if single { ('(', ')') } else { ('[', ']') };
        let fields = raw
            .trim()
            .strip_prefix(open)
            .and_then(|s| s.strip_suffix(close))
            .ok_or_else(|| domain("Invalid graph suffix."))?;
        let (name, numbers) = fields
            .split_once('=')
            .map_or((None, fields), |(n, v)| (Some(n.trim()), v));
        let list = numbers
            .split(',')
            .map(|v| {
                v.trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|n| n.is_finite())
                    .ok_or_else(|| domain("Invalid graph number."))
            })
            .collect::<Result<Vec<_>>>()?;
        if let Some(n) = name {
            if n.len() != 1
                || !n.as_bytes()[0].is_ascii_alphabetic()
                || matches!(n.to_ascii_lowercase().as_str(), "x" | "y" | "e")
                || list.len() > 12
                || (single && list.len() != 1)
            {
                return Err(domain("Invalid parameter list."));
            }
            parameter = n.to_ascii_lowercase();
            vals = list;
        } else if let [lo, hi] = list.as_slice() {
            if lo >= hi {
                return Err(domain("Domain endpoints must increase."));
            }
            range = Some([*lo, *hi]);
        } else {
            return Err(domain("Use two domain endpoints."));
        }
    }
    Ok(Rule {
        source,
        explicit_parameter: spec.is_some_and(|s| s.contains('=')),
        cartesian: true,
        horizontal,
        relation,
        domain: range,
        parameter,
        values: vals,
    })
}

/// Substitute each brace list at the same index. Independent parameter suffixes
/// are applied to each resulting expression.
fn inline_family(src: &str) -> Result<Vec<String>> {
    let mut expressions = vec![String::new()];
    let mut tail = src;
    let mut width = None;
    while let Some((prefix, rest)) = tail.split_once('{') {
        let (items, after) = rest
            .split_once('}')
            .ok_or_else(|| domain("Unclosed graph list."))?;
        let values: Vec<_> = items.split(',').map(str::trim).collect();
        if values.len() > 24
            || values
                .iter()
                .any(|item| !item.parse::<f64>().is_ok_and(f64::is_finite))
            || prefix.contains('}')
        {
            return Err(domain("Use a bounded list of finite numbers."));
        }
        if width.is_some_and(|n| n != values.len()) {
            return Err(domain("Inline lists in a curve must have equal lengths."));
        }
        if width.is_none() {
            width = Some(values.len());
            expressions.resize(values.len(), String::new());
        }
        for (expr, value) in expressions.iter_mut().zip(values) {
            expr.push_str(prefix);
            expr.push('(');
            expr.push_str(value);
            expr.push(')');
        }
        tail = after;
    }
    if tail.contains('}') {
        return Err(domain("Unexpected graph list terminator."));
    }
    for expr in &mut expressions {
        expr.push_str(tail);
    }
    Ok(expressions)
}

fn addresses(functions: &[FunctionSpec]) -> Vec<String> {
    functions
        .iter()
        .map(|f| {
            let id = f.id.to_ascii_lowercase();
            format!("y{}", id.strip_prefix(['f', 'y']).unwrap_or(&id))
        })
        .collect()
}

/// Resolve addressed Cartesian functions using the same substitution and cycle
/// limits as Explore. Keep unaddressed expressions in their original spelling.
pub(crate) fn solve_source(
    functions: &[FunctionSpec],
    selected: usize,
    bindings: &[(&str, f64)],
) -> Result<String> {
    let ids = addresses(functions);
    let expression = &functions[selected].expression;
    let has_reference = expression
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|token| ids.iter().any(|id| id.eq_ignore_ascii_case(token)));
    let has_suffix = expression.contains('[')
        || expression
            .rfind('(')
            .is_some_and(|p| expression[p..].contains('='));
    if !has_reference && !has_suffix && bindings.is_empty() {
        return Ok(expression.clone());
    }
    let rules = functions
        .iter()
        .map(|f| {
            let mut rule = parse_rule(&f.expression, 1.0)?;
            rule.cartesian = f.plot_type.unwrap_or_default() == crate::sampler::PlotType::Rect;
            let [lo, hi] = rule.domain.unwrap_or([f64::NEG_INFINITY, f64::INFINITY]);
            let lo = f.x_min.map_or(lo, |x| x.max(lo));
            let hi = f.x_max.map_or(hi, |x| x.min(hi));
            rule.domain = (lo.is_finite() || hi.is_finite()).then_some([lo, hi]);
            Ok(rule)
        })
        .collect::<Result<Vec<_>>>()?;
    let mut expression = expand(
        rules[selected].source,
        &rules,
        &ids,
        "x",
        &mut vec![selected],
        0,
        Some(bindings),
    )?;
    if has_suffix {
        append_domain_gate(&mut expression, "x", rules[selected].domain);
    }
    Ok(expression)
}

fn append_domain_gate(expression: &mut String, argument: &str, domain: Option<[f64; 2]>) {
    if let Some([lo, hi]) = domain {
        if lo.is_finite() {
            expression.push_str(&format!("+0*sqrt(({argument})-({lo:e}))"));
        }
        if hi.is_finite() {
            expression.push_str(&format!("+0*sqrt(({hi:e})-({argument}))"));
        }
    }
}

// Expand addressed curve references with balanced argument parentheses. Length,
// recursion and cyclic references are checked before compiling the result.
fn expand(
    src: &str,
    rules: &[Rule<'_>],
    ids: &[String],
    argument: &str,
    stack: &mut Vec<usize>,
    depth: u8,
    solve_bindings: Option<&[(&str, f64)]>,
) -> Result<String> {
    if depth > 12 {
        return Err(domain("Composite function nesting exceeds its limit."));
    }
    let current = stack.last().and_then(|&i| rules.get(i));
    if solve_bindings.is_some()
        && current.is_some_and(|r| {
            !r.cartesian
                || r.horizontal
                || r.relation != Relation::Eq
                || r.values.len() != 1
                || r.source.contains('{')
        })
    {
        return Err(domain(
            "G-Solve requires a single Cartesian function for each referenced slot.",
        ));
    }
    let bound = |token: &str| {
        let bindings = solve_bindings?;
        if let Some(rule) =
            current.filter(|r| r.explicit_parameter && r.parameter.eq_ignore_ascii_case(token))
        {
            return rule.values.first().copied();
        }
        bindings
            .iter()
            .find(|(key, _)| {
                if matches!(*key, "X" | "Y" | "T" | "E") {
                    *key == token
                } else {
                    key.eq_ignore_ascii_case(token)
                }
            })
            .map(|(_, v)| *v)
    };
    let mut out = String::new();
    let mut pos = 0;
    while pos < src.len() {
        let ch = src[pos..]
            .chars()
            .next()
            .ok_or_else(|| domain("Invalid graph token."))?;
        if ch.is_ascii_digit() || ch == '.' {
            // Keep the E in a scientific literal separate from a coefficient E.
            let start = pos;
            let bytes = src.as_bytes();
            while bytes
                .get(pos)
                .is_some_and(|b| b.is_ascii_digit() || *b == b'.')
            {
                pos += 1;
            }
            if matches!(bytes.get(pos), Some(b'e' | b'E')) {
                let digits = pos + 1 + usize::from(matches!(bytes.get(pos + 1), Some(b'+' | b'-')));
                if bytes.get(digits).is_some_and(u8::is_ascii_digit) {
                    pos = digits + 1;
                    while bytes.get(pos).is_some_and(u8::is_ascii_digit) {
                        pos += 1;
                    }
                }
            }
            out.push_str(&src[start..pos]);
        } else if !ch.is_ascii_alphabetic() {
            out.push(ch);
            pos += ch.len_utf8();
        } else {
            let start = pos;
            while src
                .as_bytes()
                .get(pos)
                .is_some_and(u8::is_ascii_alphanumeric)
            {
                pos += 1;
            }
            let token = &src[start..pos];
            let word = token.to_ascii_lowercase();
            if let Some(index) = ids.iter().position(|id| *id == word) {
                if stack.contains(&index) {
                    return Err(domain("Circular graph reference."));
                }
                let rest = src[pos..].trim_start();
                let inner = if rest.starts_with('(') {
                    let mut level = 0;
                    let mut end = None;
                    for (i, c) in rest.char_indices() {
                        if c == '(' {
                            level += 1;
                        } else if c == ')' {
                            level -= 1;
                            if level == 0 {
                                end = Some(i);
                                break;
                            }
                        }
                    }
                    let i = end.ok_or_else(|| domain("Missing composite argument terminator."))?;
                    pos = src.len() - rest.len() + i + 1;
                    expand(
                        &rest[1..i],
                        rules,
                        ids,
                        argument,
                        stack,
                        depth + 1,
                        solve_bindings,
                    )?
                } else {
                    argument.to_owned()
                };
                stack.push(index);
                let expanded = expand(
                    rules[index].source,
                    rules,
                    ids,
                    &inner,
                    stack,
                    depth + 1,
                    solve_bindings,
                )?;
                stack.pop();
                out.push('(');
                out.push_str(&expanded);
                append_domain_gate(&mut out, &inner, rules[index].domain);
                out.push(')');
            } else if let Some(value) = bound(token) {
                out.push_str(&format!("({value:e})"));
            } else if word == "x" || word == "y" {
                out.push('(');
                out.push_str(argument);
                out.push(')');
            } else if token.as_bytes()[0].is_ascii_uppercase()
                && matches!(
                    token.get(1..),
                    Some("sin" | "cos" | "tan" | "exp" | "ln" | "sqrt")
                )
            {
                if let Some(value) = bound(&token[..1]) {
                    out.push_str(&format!("({value:e})"));
                } else {
                    out.push(char::from(word.as_bytes()[0]));
                }
                out.push(' ');
                out.push_str(&word[1..]);
            } else if word.len() == 2
                && word.as_bytes()[0].is_ascii_alphabetic()
                && matches!(word.as_bytes()[1], b'x' | b'y')
            {
                if let Some(value) = bound(&token[..1]) {
                    out.push_str(&format!("({value:e})"));
                } else {
                    out.push(char::from(word.as_bytes()[0]));
                }
                out.push('(');
                out.push_str(argument);
                out.push(')');
            } else {
                out.push_str(&word);
            }
        }
        if out.len() > MAX_EXPR_BYTES {
            return Err(domain("Expanded expression exceeds the compiler budget."));
        }
    }
    Ok(out)
}
#[derive(Serialize)]
struct Curve {
    #[serde(rename = "familyIndex", skip_serializing_if = "Option::is_none")]
    family_index: Option<usize>,
    id: String,
    expression: String,
    horizontal: bool,
    dashed: bool,
    segments: Vec<Vec<[f64; 2]>>,
}
#[derive(Serialize)]
struct Row {
    x: f64,
    values: Vec<Option<f64>>,
}
#[derive(Serialize)]
struct Table {
    rows: Vec<Row>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    curves: Vec<Curve>,
    table: Table,
    trace_point: Option<[f64; 2]>,
    slope: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    derivative_status: Option<DerivativeStatus>,
    region_runs: Vec<[u32; 4]>,
    grid: [u16; 2],
}
struct Series {
    program: CompiledProgram,
    bounds: Option<[f64; 2]>,
    horizontal: bool,
    relation: Relation,
    source_index: usize,
}
impl Series {
    fn value(&self, x: f64) -> Option<f64> {
        if self.bounds.is_some_and(|b| x < b[0] || x > b[1]) {
            return None;
        }
        let y = self.program.eval(x);
        y.is_finite().then_some(y)
    }
}
pub fn run(req: Request) -> Result<Output> {
    req.window.validate()?;
    validate_functions_list(&req.functions)?;
    if req.functions.is_empty() || req.xs.len() > 200 || req.selected >= req.functions.len() {
        return Err(domain("Invalid relation or table size."));
    }
    if req.coefficients.len() > 5
        || req.coefficients.keys().any(|n| {
            n.len() != 1
                || !n.as_bytes()[0].is_ascii_uppercase()
                || matches!(n.as_str(), "E" | "X" | "Y")
        })
    {
        return Err(domain("Select up to five distinct alpha coefficients."));
    }
    let a = req
        .coefficients
        .get("A")
        .copied()
        .or(req.coefficient)
        .unwrap_or(1.0);
    let rules = req
        .functions
        .iter()
        .map(|f| parse_rule(&f.expression, a))
        .collect::<Result<Vec<_>>>()?;
    let ids = addresses(&req.functions);
    let mut curves = Vec::new();
    let mut series = Vec::new();
    let w = req.window;
    for (i, rule) in rules.iter().enumerate() {
        let f = &req.functions[i];
        if !f.enabled {
            continue;
        }
        let expression = expand(rule.source, &rules, &ids, "x", &mut vec![i], 0, None)?;
        let family = inline_family(&expression)?;
        let family_size = family.len() * rule.values.len();
        for (index, (expression, value)) in family
            .iter()
            .flat_map(|expr| rule.values.iter().map(move |v| (expr, v)))
            .enumerate()
        {
            if curves.len() >= 24 {
                return Err(domain("A graph may display up to 24 parameter curves."));
            }
            let mut bindings = vec![(rule.parameter.as_str(), *value)];
            bindings.extend(
                req.coefficients
                    .iter()
                    .filter(|(k, _)| !k.eq_ignore_ascii_case(&rule.parameter))
                    .map(|(k, v)| (k.as_str(), *v)),
            );
            let program = compile_bound(expression, req.angle_unit, &bindings)?;
            let mut view = if rule.horizontal {
                Window {
                    x_min: w.y_min,
                    x_max: w.y_max,
                    y_min: w.x_min,
                    y_max: w.x_max,
                }
            } else {
                w
            };
            if let Some(b) = rule.domain {
                view.x_min = view.x_min.max(b[0]);
                view.x_max = view.x_max.min(b[1]);
            }
            let mut segments = Vec::new();
            if view.x_min < view.x_max {
                let spec = FunctionSpec {
                    id: f.id.clone(),
                    expression: expression.clone(),
                    ..f.clone()
                };
                let sample =
                    sample_bound(&view.request(vec![spec], req.angle_unit, 256), &bindings)?;
                if let Some(c) = sample.curves.into_iter().next() {
                    if let Some(e) = c.error {
                        return Err(e);
                    }
                    segments = c.segments;
                }
                if rule.horizontal {
                    for p in segments.iter_mut().flatten() {
                        p.swap(0, 1);
                    }
                }
            }
            curves.push(Curve {
                family_index: (family_size > 1).then_some(index),
                id: f.id.clone(),
                expression: f.expression.clone(),
                horizontal: rule.horizontal,
                dashed: matches!(rule.relation, Relation::Lt | Relation::Gt),
                segments,
            });
            series.push(Series {
                program,
                bounds: rule.domain,
                horizontal: rule.horizontal,
                relation: rule.relation,
                source_index: i,
            });
        }
    }
    let rows = req
        .xs
        .iter()
        .map(|&x| Row {
            x,
            values: series.iter().map(|s| s.value(x)).collect(),
        })
        .collect();
    let selected_series = series.iter().find(|s| s.source_index == req.selected);
    let trace = req
        .trace
        .and_then(|t| selected_series.and_then(|s| s.value(t).map(|v| (s, t, v))));
    let trace_point = trace.map(|(s, t, v)| if s.horizontal { [v, t] } else { [t, v] });
    let (slope, derivative_status) = match (req.trace, selected_series) {
        (Some(t), Some(s)) => {
            if !t.is_finite() || s.value(t).is_none() {
                (None, Some(DerivativeStatus::DomainError))
            } else if s.bounds.is_some_and(|b| t <= b[0] || t >= b[1]) {
                // Restricted domain boundary endpoint has no two-sided derivative.
                (None, Some(DerivativeStatus::DomainError))
            } else {
                let eval = s.program.classify_derivative(t);
                if !s.horizontal {
                    (eval.value, Some(eval.status))
                } else {
                    match eval.status {
                        DerivativeStatus::Finite => match eval.value {
                            Some(0.0) => (None, Some(DerivativeStatus::Vertical)),
                            Some(d) => {
                                let inv = 1.0 / d;
                                if inv.is_finite() {
                                    (
                                        Some(if inv == 0.0 { 0.0 } else { inv }),
                                        Some(DerivativeStatus::Finite),
                                    )
                                } else {
                                    (None, Some(DerivativeStatus::Vertical))
                                }
                            }
                            None => (None, Some(DerivativeStatus::Unresolved)),
                        },
                        DerivativeStatus::Vertical => (Some(0.0), Some(DerivativeStatus::Finite)),
                        other => (None, Some(other)),
                    }
                }
            }
        }
        (Some(_), None) => (None, Some(DerivativeStatus::DomainError)),
        (None, _) => (None, None),
    };
    const WIDTH: u16 = 192;
    const HEIGHT: u16 = 128;
    let sx = |x: u16| w.x_min + (f64::from(x) + 0.5) * (w.x_max - w.x_min) / f64::from(WIDTH);
    let sy = |y: u16| w.y_max - (f64::from(y) + 0.5) * (w.y_max - w.y_min) / f64::from(HEIGHT);
    let masks: Vec<_> = series
        .iter()
        .enumerate()
        .filter(|(_, s)| s.relation != Relation::Eq)
        .map(|(i, s)| {
            let vals = if s.horizontal {
                (0..HEIGHT).map(|y| s.value(sy(y))).collect::<Vec<_>>()
            } else {
                (0..WIDTH).map(|x| s.value(sx(x))).collect()
            };
            (1u32 << i, s, vals)
        })
        .collect();
    let mut region_runs = Vec::new();
    let all = masks.iter().fold(0, |mask, (bit, _, _)| mask | bit);
    if all != 0 {
        for row in 0..HEIGHT {
            let mut start = 0;
            let mut previous = 0;
            for col in 0..=WIDTH {
                let mut mask = 0;
                if col < WIDTH {
                    for (bit, s, values) in &masks {
                        let (a, k) = if s.horizontal {
                            (sx(col), row)
                        } else {
                            (sy(row), col)
                        };
                        let inside = values[usize::from(k)].is_some_and(|b| match s.relation {
                            Relation::Lt => a < b,
                            Relation::Le => a <= b,
                            Relation::Gt => a > b,
                            Relation::Ge => a >= b,
                            Relation::Eq => false,
                        });
                        if inside {
                            mask |= bit;
                        }
                    }
                    if matches!(req.region, Region::Intersection) && mask != all {
                        mask = 0;
                    }
                }
                if mask != previous {
                    if previous != 0 {
                        region_runs.push([
                            u32::from(row),
                            u32::from(start),
                            u32::from(col),
                            previous,
                        ]);
                    }
                    previous = mask;
                    start = col;
                }
            }
        }
    }
    Ok(Output {
        curves,
        table: Table { rows },
        trace_point,
        slope,
        derivative_status,
        region_runs,
        grid: [WIDTH, HEIGHT],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_lists_preserve_signed_literals_and_refuse_unequal_lengths() {
        assert_eq!(
            inline_family("{-1,2}^2+{3,4}").unwrap(),
            ["(-1)^2+(3)", "(2)^2+(4)"]
        );
        assert_eq!(inline_family("{1,2}+{1}").unwrap_err().code, "domain_error");
        assert_eq!(inline_family("{NaN}").unwrap_err().code, "domain_error");
    }

    #[test]
    fn a_parenthesized_parameter_suffix_leaves_ordinary_parentheses_intact() {
        let rule = parse_rule("y=(x+1)*sin(x)", 2.0).unwrap();
        assert_eq!(rule.source, "(x+1)*sin(x)");
        let bound = parse_rule("y=A*(x+1), (A=3)", 2.0).unwrap();
        assert_eq!(bound.source, "A*(x+1)");
        assert_eq!(bound.values, [3.0]);
    }
}

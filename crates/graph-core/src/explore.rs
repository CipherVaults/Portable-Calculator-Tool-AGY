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
    horizontal: bool,
    relation: Relation,
    domain: Option<[f64; 2]>,
    parameter: String,
    values: Vec<f64>,
}
fn parse_rule(text: &str, coefficient: f64) -> Result<Rule<'_>> {
    let text = text.trim();
    // The arguments within a suffix may themselves contain commas.
    let (head, spec) = if let Some(at) = text.rfind('[') {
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
        let fields = raw
            .trim()
            .strip_prefix('[')
            .and_then(|s| s.strip_suffix(']'))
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
        horizontal,
        relation,
        domain: range,
        parameter,
        values: vals,
    })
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
) -> Result<String> {
    if depth > 12 {
        return Err(domain("Composite function nesting exceeds its limit."));
    }
    let mut out = String::new();
    let mut pos = 0;
    while pos < src.len() {
        let ch = src[pos..]
            .chars()
            .next()
            .ok_or_else(|| domain("Invalid graph token."))?;
        if !ch.is_ascii_alphabetic() {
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
                    expand(&rest[1..i], rules, ids, argument, stack, depth + 1)?
                } else {
                    argument.to_owned()
                };
                stack.push(index);
                let expanded = expand(rules[index].source, rules, ids, &inner, stack, depth + 1)?;
                stack.pop();
                out.push('(');
                out.push_str(&expanded);
                if let Some([lo, hi]) = rules[index].domain {
                    // A domain gate is zero inside its interval and undefined
                    // outside it. The graph VM propagates that undefined value.
                    out.push_str(&format!(
                        "+0*sqrt(({inner})-({lo}))+0*sqrt(({hi})-({inner}))"
                    ));
                }
                out.push(')');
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
                out.push(char::from(word.as_bytes()[0]));
                out.push(' ');
                out.push_str(&word[1..]);
            } else if word.len() == 2
                && word.as_bytes()[0].is_ascii_alphabetic()
                && matches!(word.as_bytes()[1], b'x' | b'y')
            {
                out.push(char::from(word.as_bytes()[0]));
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
    let ids = req
        .functions
        .iter()
        .map(|f| format!("y{}", f.id.strip_prefix('f').unwrap_or(&f.id)))
        .collect::<Vec<_>>();
    let mut curves = Vec::new();
    let mut series = Vec::new();
    let w = req.window;
    for (i, rule) in rules.iter().enumerate() {
        let f = &req.functions[i];
        if !f.enabled {
            continue;
        }
        let expression = expand(rule.source, &rules, &ids, "x", &mut vec![i], 0)?;
        for value in &rule.values {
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
            let program = compile_bound(&expression, req.angle_unit, &bindings)?;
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
                    enabled: true,
                    x_expression: None,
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

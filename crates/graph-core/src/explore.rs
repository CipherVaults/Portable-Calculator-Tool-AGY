//! Rectangular relations, parameter families and table-linked samples.
use crate::compiler::DerivativeStatus;
use crate::instrument::Window;
use crate::numerical::domain;
use crate::sampler::{sample_bound, validate_functions_list, PlotType, Projection};
use crate::{AngleUnit, FunctionSpec, GraphError, MAX_EXPR_BYTES};
use serde::{Deserialize, Serialize};

type Result<T> = core::result::Result<T, GraphError>;
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Region {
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
    // Position inside this source row, not the full set of rendered
    // curves. A disabled row or a preceding family can move the latter.
    #[serde(default)]
    selected_member: u32,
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
fn graph_number(s: &str) -> Result<f64> {
    let token = s.trim();
    let number = if token.contains('−') {
        token.replace('−', "-").parse::<f64>()
    } else {
        token.parse::<f64>()
    };
    number
        .ok()
        .filter(|n| n.is_finite())
        .ok_or_else(|| domain("Invalid graph number."))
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
            .map(graph_number)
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
            // The compiler treats T as a coefficient and t as the parameter.
            parameter = n.to_owned();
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
            || values.iter().any(|item| graph_number(item).is_err())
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

fn slot_rule(f: &FunctionSpec, coefficient: f64) -> Result<Rule<'_>> {
    let mut rule = parse_rule(&f.expression, coefficient)?;
    let kind = f.plot_type.unwrap_or_default();
    rule.cartesian = kind == PlotType::Rect;
    if !rule.cartesian && rule.parameter == "t" {
        return Err(domain(
            "Use uppercase T for a coefficient. Lowercase t is the curve parameter.",
        ));
    }
    let [lo, hi] = crate::sampler::curve_domain(f, kind);
    let [a, b] = rule.domain.unwrap_or([f64::NEG_INFINITY, f64::INFINITY]);
    let clipped = [a.max(lo), b.min(hi)];
    rule.domain = clipped.iter().any(|v| v.is_finite()).then_some(clipped);
    Ok(rule)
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
/// limits as Explore. The solver must see the full domain of the selected
/// row before it lays out its search grid or accepts integration bounds.
/// A reference such as y1(x + 1) still checks its own transformed argument.
pub(crate) fn solve_source(
    functions: &[FunctionSpec],
    selected: usize,
    bindings: &[(&str, f64)],
) -> Result<(String, [f64; 2])> {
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
        let domain = crate::sampler::curve_domain(&functions[selected], PlotType::Rect);
        return Ok((expression.clone(), domain));
    }
    let rules = functions
        .iter()
        .map(|f| slot_rule(f, 1.0))
        .collect::<Vec<_>>();
    let selected_rule = rules[selected].as_ref().map_err(Clone::clone)?;
    let expression = expand(
        selected_rule.source,
        &rules,
        &ids,
        "x",
        &mut vec![selected],
        0,
        Expansion::Solve(bindings),
    )?;
    let domain = selected_rule
        .domain
        .unwrap_or([f64::NEG_INFINITY, f64::INFINITY]);
    Ok((expression, domain))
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
#[derive(Clone, Copy)]
enum Expansion<'a> {
    Plot,
    Frame,
    Solve(&'a [(&'a str, f64)]),
}

fn expand(
    src: &str,
    rules: &[Result<Rule<'_>>],
    ids: &[String],
    argument: &str,
    stack: &mut Vec<usize>,
    depth: u8,
    mode: Expansion<'_>,
) -> Result<String> {
    let solve_bindings = match mode {
        Expansion::Solve(values) => Some(values),
        _ => None,
    };
    if depth > 12 {
        return Err(domain("Composite function nesting exceeds its limit."));
    }
    let current = stack
        .last()
        .and_then(|&i| rules.get(i))
        .map(|row| row.as_ref().map_err(Clone::clone))
        .transpose()?;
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
    // A reference to a fixed slot uses the slot's own coefficient, even
    // when its caller has a parameter with the same name.
    let referenced = stack.len() > 1;
    if referenced && current.is_some_and(|r| r.values.len() != 1) {
        return Err(domain("Curve references require a single parameter value."));
    }
    let bound = |token: &str| {
        if let Some(rule) = current.filter(|r| {
            (referenced || solve_bindings.is_some())
                && r.explicit_parameter
                && if r.parameter == "T" {
                    token == "T"
                } else {
                    r.parameter.eq_ignore_ascii_case(token)
                }
        }) {
            return rule.values.first().copied();
        }
        solve_bindings?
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
            pos = crate::compiler::exponent_end(bytes, pos);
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
                    expand(&rest[1..i], rules, ids, argument, stack, depth + 1, mode)?
                } else {
                    argument.to_owned()
                };
                let target = rules[index].as_ref().map_err(Clone::clone)?;
                stack.push(index);
                let expanded = expand(target.source, rules, ids, &inner, stack, depth + 1, mode)?;
                stack.pop();
                out.push('(');
                out.push_str(&expanded);
                append_domain_gate(&mut out, &inner, target.domain);
                out.push(')');
            } else if let Some(value) = bound(token) {
                out.push_str(&format!("({value:e})"));
            } else if matches!(mode, Expansion::Frame) && matches!(token, "X" | "Y" | "E") {
                // Uppercase letters may be the moving or fixed coefficient.
                // The compiler resolves them separately from x, y and e.
                out.push_str(token);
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
                    out.push(char::from(token.as_bytes()[0]));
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
                    out.push(char::from(token.as_bytes()[0]));
                }
                out.push('(');
                out.push_str(argument);
                out.push(')');
            } else {
                out.push_str(if token == "T" { token } else { &word });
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
    #[serde(skip_serializing_if = "Option::is_none")]
    wave: Option<crate::compiler::WaveBand>,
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
    #[serde(rename = "xCoordinates", skip_serializing_if = "Option::is_none")]
    x_coordinates: Option<Vec<Option<f64>>>,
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
    projection: Projection,
    projected: bool,
    bounds: [f64; 2],
    horizontal: bool,
    relation: Relation,
    source_index: usize,
}
impl Series {
    // The independent variable is y on horizontal relations and t or θ
    // on projected curves. Only return a complete finite Cartesian pair.
    fn point(&self, t: f64) -> Option<[f64; 2]> {
        if !t.is_finite() || t < self.bounds[0] || t > self.bounds[1] {
            return None;
        }
        let mut point = self.projection.at(t);
        if self.horizontal {
            point.swap(0, 1);
        }
        point.iter().all(|n| n.is_finite()).then_some(point)
    }
    fn dependent(&self, point: [f64; 2]) -> f64 {
        if self.horizontal {
            point[0]
        } else {
            point[1]
        }
    }
    fn value(&self, t: f64) -> Option<f64> {
        self.point(t).map(|p| self.dependent(p))
    }
}
pub fn run(req: Request) -> Result<Output> {
    render(req, None)
}

pub(crate) fn needs_relations(functions: &[FunctionSpec]) -> bool {
    let special = |s: &str| {
        s.contains(['=', '<', '>', '≤', '≥', '[', ']', '{', '}'])
            || s.split(|c: char| !c.is_ascii_alphabetic()).any(|token| {
                matches!(token.as_bytes(), [_, b'x' | b'y'])
                    || token.as_bytes().first().is_some_and(u8::is_ascii_uppercase)
                        && matches!(
                            token.get(1..),
                            Some("sin" | "cos" | "tan" | "exp" | "ln" | "sqrt")
                        )
            })
            || s.as_bytes()
                .windows(2)
                .any(|pair| matches!(pair[0], b'y' | b'Y') && pair[1].is_ascii_digit())
    };
    functions.iter().any(|f| {
        f.enabled && (special(&f.expression) || f.x_expression.as_deref().is_some_and(special))
    })
}

struct Frame<'a> {
    bindings: &'a [(&'a str, f64)],
    width: u32,
}

/// Resolve per-slot projection and interval defaults before intersecting
/// them with the optional domain in the formula.
pub(crate) fn frame(
    mut request: crate::SampleRequest,
    bindings: &[(&str, f64)],
    region: Region,
) -> Result<Output> {
    crate::sampler::validate_pixel_width(request.pixel_width)?;
    for f in &mut request.functions {
        let kind = *f.plot_type.get_or_insert(request.plot_type);
        if kind != PlotType::Rect {
            f.parameter_min = f.parameter_min.or(request.parameter_min);
            f.parameter_max = f.parameter_max.or(request.parameter_max);
        }
    }
    let req = Request {
        functions: request.functions,
        window: Window {
            x_min: request.x_min,
            x_max: request.x_max,
            y_min: request.y_min,
            y_max: request.y_max,
        },
        angle_unit: request.angle_unit,
        region,
        coefficient: None,
        coefficients: Default::default(),
        xs: Vec::new(),
        trace: None,
        selected: 0,
        selected_member: 0,
    };
    render(
        req,
        Some(Frame {
            bindings,
            width: request.pixel_width,
        }),
    )
}

fn render(req: Request, frame: Option<Frame<'_>>) -> Result<Output> {
    let mode = if frame.is_some() {
        Expansion::Frame
    } else {
        Expansion::Plot
    };
    let pixels = frame.as_ref().map_or(256, |f| f.width);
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
        .enumerate()
        .map(|(i, f)| {
            let rule = slot_rule(f, a).map_err(|mut e| {
                e.field = Some(format!("functions[{i}].expression"));
                e
            })?;
            if f.enabled
                && rule.explicit_parameter
                && frame.as_ref().is_some_and(|ctx| {
                    ctx.bindings
                        .iter()
                        .any(|(name, _)| name.eq_ignore_ascii_case(&rule.parameter))
                })
            {
                return Err(GraphError::new(
                    "coefficient_conflict",
                    Some(format!("functions[{i}].expression")),
                    "A local parameter cannot also be swept or fixed.",
                    None,
                ));
            }
            Ok(rule)
        })
        .collect::<Vec<_>>();
    let ids = addresses(&req.functions);
    let mut curves = Vec::new();
    let mut series = Vec::new();
    let w = req.window;
    for (i, rule) in rules.iter().enumerate() {
        let f = &req.functions[i];
        if !f.enabled {
            continue;
        }
        // An unused disabled formula must not prevent a valid row from
        // drawing. A reference to it still requires a valid definition.
        let rule = rule.as_ref().map_err(Clone::clone)?;
        let expression = expand(rule.source, &rules, &ids, "x", &mut vec![i], 0, mode)?;
        let kind = f.plot_type.unwrap_or_default();
        let family = inline_family(&expression)?;
        // Inline lists are zipped across both coordinates. A coordinate
        // without a list is shared by every member of the other list.
        let mut x_family = Vec::new();
        if let (PlotType::Parametric, Some(x)) = (kind, f.x_expression.as_deref()) {
            let x = expand(x, &rules, &ids, "x", &mut vec![i], 0, mode)?;
            x_family = inline_family(&x)?;
            if x.contains('{') && expression.contains('{') && x_family.len() != family.len() {
                return Err(domain("Inline lists in a curve must have equal lengths."));
            }
        }
        let width = family.len().max(x_family.len());
        let family_size = width * rule.values.len();
        for (index, (member, value)) in (0..width)
            .flat_map(|member| rule.values.iter().map(move |v| (member, v)))
            .enumerate()
        {
            if curves.len() >= 24 {
                return Err(domain("A graph may display up to 24 parameter curves."));
            }
            // Graph & Table supplies a default A. In a sweep, a missing
            // coefficient must remain unbound rather than silently becoming 1.
            let mut bindings = Vec::new();
            if frame.is_none() || rule.explicit_parameter {
                bindings.push((rule.parameter.as_str(), *value));
            }
            if let Some(ctx) = &frame {
                bindings.extend_from_slice(ctx.bindings);
            }
            bindings.extend(
                req.coefficients
                    .iter()
                    .filter(|(k, _)| !k.eq_ignore_ascii_case(&rule.parameter))
                    .map(|(k, v)| (k.as_str(), *v)),
            );
            let projected = kind != PlotType::Rect;
            if projected && (rule.horizontal || rule.relation != Relation::Eq) {
                return Err(domain(
                    "Inequalities and horizontal relations require a Cartesian slot.",
                ));
            }
            let mut spec = FunctionSpec {
                id: f.id.clone(),
                expression: family[member % family.len()].clone(),
                x_expression: x_family.get(member).or_else(|| x_family.first()).cloned(),
                ..f.clone()
            };
            // Unlike a per-curve error, a failed Explore request has no curve
            // alongside its diagnostic. Retain the row but never point at bytes
            // from a substituted family, relation or composite in the editor.
            let projection =
                Projection::new(&spec, kind, req.angle_unit, &bindings).map_err(|mut err| {
                    let Some(field) = err.field.as_deref() else {
                        return err;
                    };
                    let unchanged = match field {
                        "expression" => spec.expression.trim() == f.expression,
                        "xExpression" => spec.x_expression == f.x_expression,
                        _ => return err,
                    };
                    if !unchanged {
                        err.span = None;
                    }
                    err.field = Some(format!("functions[{i}].{field}"));
                    err
                })?;
            let bounds = rule.domain.unwrap_or([f64::NEG_INFINITY, f64::INFINITY]);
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
                if projected {
                    spec.parameter_min = b[0].is_finite().then_some(b[0]);
                    spec.parameter_max = b[1].is_finite().then_some(b[1]);
                } else {
                    view.x_min = view.x_min.max(b[0]);
                    view.x_max = view.x_max.min(b[1]);
                }
            }
            let mut wave = None;
            let mut segments = Vec::new();
            if view.x_min < view.x_max && bounds[0] < bounds[1] {
                let sample =
                    sample_bound(&view.request(vec![spec], req.angle_unit, pixels), &bindings)?;
                if let Some(c) = sample.curves.into_iter().next() {
                    if let Some(e) = c.error {
                        return Err(e);
                    }
                    if !rule.horizontal && rule.relation == Relation::Eq {
                        wave = c.wave;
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
                wave,
                family_index: (family_size > 1).then_some(index),
                id: f.id.clone(),
                expression: f.expression.clone(),
                horizontal: rule.horizontal,
                dashed: matches!(rule.relation, Relation::Lt | Relation::Gt),
                segments,
            });
            series.push(Series {
                projection,
                projected,
                bounds,
                horizontal: rule.horizontal,
                relation: rule.relation,
                source_index: i,
            });
        }
    }
    let has_projected = series.iter().any(|s| s.projected);
    let rows = req
        .xs
        .iter()
        .map(|&x| {
            let mut values = Vec::with_capacity(series.len());
            let mut x_coordinates = has_projected.then(|| Vec::with_capacity(series.len()));
            for s in &series {
                let point = s.point(x);
                values.push(point.map(|p| s.dependent(p)));
                if let Some(coords) = &mut x_coordinates {
                    coords.push(point.filter(|_| s.projected).map(|p| p[0]));
                }
            }
            Row {
                x,
                values,
                x_coordinates,
            }
        })
        .collect();
    let selected_series = series
        .iter()
        .filter(|s| s.source_index == req.selected)
        .nth(req.selected_member as usize);
    // Legacy requests can name a disabled row. Keep their empty trace,
    // but never silently show a sibling when an explicit member is stale.
    if req.selected_member != 0 && selected_series.is_none() {
        return Err(domain("Select an available curve in the graph family."));
    }
    let trace_point = req
        .trace
        .and_then(|t| selected_series.and_then(|s| s.point(t)));
    let (slope, derivative_status) = match (req.trace, selected_series) {
        (Some(t), Some(s)) => {
            if trace_point.is_none() || t <= s.bounds[0] || t >= s.bounds[1] {
                // Restricted domain boundary endpoint has no two-sided derivative.
                (None, Some(DerivativeStatus::DomainError))
            } else {
                let (slope, status) = s.projection.slope(t, s.bounds);
                if !s.horizontal {
                    (slope, Some(status))
                } else {
                    match status {
                        DerivativeStatus::Finite => match slope {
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
    fn exponent_marker_is_not_the_coefficient_e() {
        for s in ["1E−3", "1E-3", "1e−3"] {
            let source = format!("{s}*x+E");
            let expanded = expand(
                &source,
                &[],
                &[],
                "x",
                &mut vec![],
                0,
                Expansion::Solve(&[("E", 2.)]),
            )
            .unwrap();
            let program = crate::compile(&expanded, crate::AngleUnit::Rad).unwrap();
            assert_eq!(program.eval(3.), 2.003, "{expanded}");
        }
    }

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

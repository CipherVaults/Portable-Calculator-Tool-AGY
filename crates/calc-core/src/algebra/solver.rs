//! Bounded single-target numerical solving with explicit values for other symbols.
use crate::assurance::Assurance;
use crate::formula::{invalid, parse_bound, Context, Expr, Result};
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const MAX_ITERATIONS: usize = 128;
const RELATIVE_TOLERANCE_EXP: i32 = -28;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SolverRequest {
    pub equation: String,
    pub target: String,
    #[serde(default)]
    pub bindings: BTreeMap<String, Dec>,
    #[serde(default)]
    pub lower: Option<Dec>,
    #[serde(default)]
    pub upper: Option<Dec>,
    #[serde(default)]
    pub x0: Option<Dec>,
    #[serde(default)]
    pub angle_unit: AngleUnit,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SolverOutput {
    pub value: Option<Dec>,
    pub target: String,
    pub lft: Option<Dec>,
    pub rgt: Option<Dec>,
    pub converged: bool,
    pub status: &'static str,
    pub iterations: usize,
    #[serde(flatten)]
    pub assurance: Assurance,
}

struct Variables {
    target: String,
    x: Dec,
    others: BTreeMap<String, Dec>,
    angle: AngleUnit,
}

impl Context for Variables {
    fn name(&self, name: &str) -> Result<Dec> {
        match name {
            "E" => Ok(Dec::E),
            n if n == self.target => Ok(self.x),
            n => self
                .others
                .get(n)
                .copied()
                .ok_or_else(|| invalid("Missing solver binding.")),
        }
    }
    fn call(&self, _: &str, _: &[Expr]) -> Result<Dec> {
        Err(invalid("Unknown solver function."))
    }
    fn angle(&self) -> AngleUnit {
        self.angle
    }
}

fn identifier(s: &str) -> bool {
    let mut bytes = s.bytes();
    bytes
        .next()
        .is_some_and(|b| b.is_ascii_alphabetic() || b == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
        && !matches!(s, "E" | "PI" | "TRUE" | "FALSE")
}

struct Equation {
    left: Expr,
    right: Expr,
    vars: Variables,
}

#[derive(Clone, Copy)]
struct Sample {
    x: Dec,
    lft: Dec,
    rgt: Dec,
    residual: Dec,
}

impl Equation {
    fn parse(req: &SolverRequest) -> Result<Self> {
        let target = req.target.to_ascii_uppercase();
        if !identifier(&target) || req.bindings.len() > 96 {
            return Err(invalid("Invalid solver target or too many bindings."));
        }
        let mut others = BTreeMap::new();
        for (name, value) in &req.bindings {
            let key = name.to_ascii_uppercase();
            if !identifier(&key) || key == target || others.insert(key, *value).is_some() {
                return Err(invalid("Invalid, duplicate or target binding."));
            }
        }
        let mut names: Vec<_> = others.keys().map(String::as_str).collect();
        names.push(&target);
        if req.equation.len() > 2049 || req.equation.contains(['<', '>']) {
            return Err(invalid("Expected a real expression or one equality."));
        }
        let source = req
            .equation
            .replace('π', "pi")
            .replace('−', "-")
            .replace(['×', '·'], "*")
            .replace('÷', "/");
        let (left, right) = source.split_once('=').unwrap_or((&source, "0"));
        if right.contains('=') {
            return Err(invalid("Only one equality is supported."));
        }
        let left = parse_bound(left, true, &names)?;
        let right = parse_bound(right, true, &names)?;
        let mut seen_target = false;
        for expr in [&left, &right] {
            expr.visit(&mut |node| {
                match node {
                    Expr::Name(n) if n == &target => seen_target = true,
                    Expr::Name(n)
                        if !matches!(n.as_str(), "E" | "PI") && !others.contains_key(n) =>
                    {
                        return Err(invalid("A free symbol is missing its binding."));
                    }
                    Expr::Call(n, args)
                        if args.len() != 1
                            || !matches!(
                                n.as_str(),
                                "ABS"
                                    | "SQRT"
                                    | "CBRT"
                                    | "SIN"
                                    | "COS"
                                    | "TAN"
                                    | "ASIN"
                                    | "ACOS"
                                    | "ATAN"
                                    | "ARCSIN"
                                    | "ARCCOS"
                                    | "ARCTAN"
                                    | "EXP"
                                    | "LN"
                                    | "LOG"
                                    | "LOG10"
                            ) =>
                    {
                        return Err(invalid("Unsupported solver function or arity."));
                    }
                    Expr::Range(..) => return Err(invalid("Ranges are unsupported in equations.")),
                    _ => {}
                }
                Ok(())
            })?;
        }
        if !seen_target {
            return Err(invalid("The equation must contain the target."));
        }
        Ok(Self {
            left,
            right,
            vars: Variables {
                target,
                others,
                x: Dec::ZERO,
                angle: req.angle_unit,
            },
        })
    }

    fn at(&mut self, x: Dec) -> Result<Sample> {
        self.vars.x = x;
        let lft = self.left.evaluate(&self.vars)?;
        let rgt = self.right.evaluate(&self.vars)?;
        Ok(Sample {
            x,
            lft,
            rgt,
            residual: lft.sub(rgt)?,
        })
    }
}

fn output(
    target: &str,
    sample: Option<Sample>,
    status: &'static str,
    iterations: usize,
) -> SolverOutput {
    let mut assurance = Assurance::decimal(
        "secant_brent_dec34",
        "Real equation with finite decimal evaluations.",
    );
    assurance
        .limitations
        .push("Bounded numerical search; does not prove uniqueness or absence of other roots.");
    assurance.convergence = if status == "converged" {
        "converged"
    } else {
        "not_converged"
    };
    assurance.residual = sample.map(|s| s.residual);
    assurance.tolerance = Dec::from_parts(false, 1, RELATIVE_TOLERANCE_EXP).ok();
    SolverOutput {
        value: sample.map(|s| s.x),
        target: target.into(),
        lft: sample.map(|s| s.lft),
        rgt: sample.map(|s| s.rgt),
        converged: status == "converged",
        status,
        iterations,
        assurance,
    }
}

fn secant(a: Sample, b: Sample) -> Result<Dec> {
    let ratio = b.residual.div(b.residual.sub(a.residual)?)?;
    b.x.sub(ratio.mul(b.x.sub(a.x)?)?)
}

fn midpoint(a: Dec, b: Dec) -> Result<Dec> {
    if a.is_negative() == b.is_negative() {
        a.add(b.sub(a)?.mul(Dec::HALF)?)
    } else {
        a.add(b)?.mul(Dec::HALF)
    }
}

fn small(value: Dec, scale: Dec, tolerance: Dec) -> bool {
    value.is_zero()
        || scale
            .abs()
            .mul(tolerance)
            .is_ok_and(|limit| value.abs() <= limit)
}

fn close(a: Sample, b: Sample, initial_residual: Dec, tolerance: Dec) -> bool {
    // Both tests are relative. A small absolute function value alone can be
    // caused by scaling the entire equation, or by approaching an asymptote.
    small(b.residual, initial_residual, tolerance)
        && a.x
            .sub(b.x)
            .is_ok_and(|dx| small(dx, a.x.abs().max(b.x.abs()), tolerance))
}

fn bracket(
    eq: &mut Equation,
    mut a: Sample,
    mut b: Sample,
    start: usize,
    tolerance: Dec,
) -> SolverOutput {
    let initial = a.residual.abs().min(b.residual.abs());
    for i in start..MAX_ITERATIONS {
        if a.residual.abs() < b.residual.abs() {
            std::mem::swap(&mut a, &mut b);
        }
        let mid = midpoint(a.x, b.x);
        // Force regular bisections so a nearly stationary secant endpoint
        // cannot indefinitely defer progress on the opposite side.
        let proposed = secant(a, b)
            .ok()
            .filter(|x| i % 3 != 2 && *x > a.x.min(b.x) && *x < a.x.max(b.x));
        let Some(x) = proposed.or_else(|| mid.ok()) else {
            return output(&eq.vars.target, Some(b), "stalled", i);
        };
        if x == a.x || x == b.x {
            let status = if close(a, b, initial, tolerance) {
                "converged"
            } else {
                "stalled"
            };
            return output(&eq.vars.target, Some(b), status, i);
        }
        let Ok(c) = eq.at(x) else {
            return output(&eq.vars.target, None, "domain_error", i + 1);
        };
        if c.residual.is_zero() || close(b, c, initial, tolerance) {
            return output(&eq.vars.target, Some(c), "converged", i + 1);
        }
        if a.residual.is_negative() == c.residual.is_negative() {
            a = c;
        } else {
            b = c;
        }
    }
    let best = if a.residual.abs() < b.residual.abs() {
        a
    } else {
        b
    };
    output(&eq.vars.target, Some(best), "stalled", MAX_ITERATIONS)
}

fn opposite(a: Sample, b: Sample) -> bool {
    a.residual.is_negative() != b.residual.is_negative()
}

fn search(eq: &mut Equation, origin: Dec, tolerance: Dec) -> Result<SolverOutput> {
    let mut best = eq.at(origin).ok();
    let mut previous = None;
    let mut radius = origin.abs().max(Dec::TWO).mul(Dec::HALF)?;
    let mut attempted = 0;
    let mut reduced = false;
    if best.is_some_and(|s| s.residual.is_zero()) {
        return Ok(output(&eq.vars.target, best, "converged", 0));
    }
    for i in 1..=MAX_ITERATIONS {
        attempted = i;
        if let (Some(a), Some(b)) = (previous, best) {
            if let Ok(mut x) = secant(a, b) {
                for _ in 0..4 {
                    if x == b.x {
                        break;
                    }
                    if let Ok(c) = eq.at(x) {
                        // A stationary positive minimum can satisfy both relative
                        // tests far from the origin. Require zero or a sign bracket.
                        if c.residual.is_zero() {
                            return Ok(output(&eq.vars.target, Some(c), "converged", i));
                        }
                        if opposite(b, c) {
                            return Ok(bracket(eq, b, c, i, tolerance));
                        }
                        if c.residual.abs() < b.residual.abs() {
                            reduced = true;
                            previous = Some(b);
                            best = Some(c);
                            break;
                        }
                    }
                    let Ok(damped) = midpoint(x, b.x) else {
                        break;
                    };
                    x = damped;
                }
                if best.is_some_and(|c| c.x != b.x) {
                    continue;
                }
            }
        }
        for x in [origin.add(radius), origin.sub(radius)]
            .into_iter()
            .flatten()
        {
            let Ok(c) = eq.at(x) else {
                continue;
            };
            if c.residual.is_zero() {
                return Ok(output(&eq.vars.target, Some(c), "converged", i));
            }
            if let Some(b) = best {
                if opposite(b, c) {
                    return Ok(bracket(eq, b, c, i, tolerance));
                }
                if c.residual.abs() < b.residual.abs() {
                    previous = Some(b);
                    best = Some(c);
                } else if previous.is_none() && c.x != b.x {
                    previous = Some(c);
                }
            } else {
                best = Some(c);
            }
        }
        if let Ok(next) = radius.mul(Dec::TWO) {
            radius = next;
        } else {
            break;
        }
    }
    let status = if best.is_none() {
        "domain_error"
    } else if reduced {
        "stalled"
    } else {
        "no_sign_change"
    };
    Ok(output(&eq.vars.target, best, status, attempted))
}

pub fn solve(req: SolverRequest) -> Result<SolverOutput> {
    let mut equation = Equation::parse(&req)?;
    let tolerance = Dec::from_parts(false, 1, RELATIVE_TOLERANCE_EXP)?;
    match (req.lower, req.upper) {
        (None, None) => search(&mut equation, req.x0.unwrap_or(Dec::ZERO), tolerance),
        (Some(lo), Some(hi)) if lo < hi => {
            let (a, b) = (equation.at(lo), equation.at(hi));
            for s in [&a, &b].into_iter().filter_map(|s| s.as_ref().ok()) {
                if s.residual.is_zero() {
                    return Ok(output(&equation.vars.target, Some(*s), "converged", 0));
                }
            }
            match (a, b) {
                (Ok(a), Ok(b)) if opposite(a, b) => Ok(bracket(&mut equation, a, b, 0, tolerance)),
                (Ok(a), Ok(b)) => {
                    let best = if a.residual.abs() < b.residual.abs() {
                        a
                    } else {
                        b
                    };
                    Ok(output(
                        &equation.vars.target,
                        Some(best),
                        "no_sign_change",
                        0,
                    ))
                }
                _ => Ok(output(&equation.vars.target, None, "domain_error", 0)),
            }
        }
        _ => Err(invalid("Supply both bounds with lower less than upper.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }
    fn request(equation: &str) -> SolverRequest {
        SolverRequest {
            equation: equation.into(),
            target: "x".into(),
            bindings: BTreeMap::new(),
            x0: None,
            lower: None,
            upper: None,
            angle_unit: AngleUnit::Deg,
        }
    }
    fn bounded(equation: &str, lo: &str, hi: &str) -> SolverOutput {
        solve(SolverRequest {
            lower: Some(d(lo)),
            upper: Some(d(hi)),
            ..request(equation)
        })
        .unwrap()
    }
    #[test]
    fn manual_velocity_with_case_insensitive_symbols() {
        let mut req = request("H = V*T - 0.5*G*T^2");
        req.target = "v".into();
        req.bindings = BTreeMap::from([
            ("h".into(), d("14")),
            ("t".into(), d("2")),
            ("G".into(), d("9.8")),
        ]);
        req.x0 = Some(d("1"));
        let out = solve(req).unwrap();
        assert_eq!(out.value, Some(d("16.8")));
        assert_eq!((out.lft, out.rgt), (Some(d("14")), Some(d("14"))));
        assert_eq!(out.assurance.residual, Some(Dec::ZERO));
        assert!(out.converged);
        assert_eq!(
            (
                out.assurance.error_estimate,
                out.assurance.condition_estimate,
                out.assurance.rigorous_bound
            ),
            (None, None, None)
        );
    }
    #[test]
    fn syntax_precedence_angle_and_domain() {
        for (expr, value) in [
            ("6/2(1+2) = x", "1"),
            ("x(2+3) = 25", "5"),
            ("x=sin(30)", "0.5"),
            ("x=abs(-2)+sqrt(4)+cbrt(8)+ln(e)+log(10)", "8"),
        ] {
            assert_eq!(
                solve(request(expr)).unwrap().value,
                Some(d(value)),
                "{expr}"
            );
        }
        assert_eq!(
            solve(request("2e-x")).unwrap().value,
            Some(Dec::E.mul(Dec::TWO).unwrap())
        );
        for expr in ["x=y", "x==2", "1=2", "x+log(1,2)", "x(3"] {
            assert!(solve(request(expr)).is_err(), "{expr}");
        }
        for target in ["", "0x", "x!", "π", "pi"] {
            assert!(solve(SolverRequest {
                target: target.into(),
                ..request("x=1")
            })
            .is_err());
        }
        assert!(solve(SolverRequest {
            lower: Some(Dec::ZERO),
            ..request("x=1")
        })
        .is_err());
        let out = bounded("sqrt(x)", "-2", "-1");
        assert_eq!(
            (out.status, out.value, out.assurance.residual),
            ("domain_error", None, None)
        );
    }
    #[test]
    fn nonconvergence_and_multiple_root_boundary() {
        let out = bounded("(x-1)^2", "0", "2");
        assert_eq!(out.status, "no_sign_change");
        assert!(!out.converged);
        let out = bounded("(x-1)^2", "1", "2");
        assert_eq!((out.status, out.value), ("converged", Some(Dec::ONE)));
        let out = bounded("1/x", "-1", "1");
        assert_eq!(out.status, "domain_error");
        let out = bounded("1/(x-0.123456789)", "0", "1");
        assert!(!out.converged);
        let out = solve(request("x^2+1")).unwrap();
        assert_eq!(out.status, "no_sign_change");
        assert!(out.iterations <= MAX_ITERATIONS);
        let out = bounded("x^2-2", "1", "1e1000");
        assert_eq!(out.status, "stalled");
        assert_eq!(out.iterations, MAX_ITERATIONS);
    }
    #[test]
    fn unbracketed_shifted_minimum_is_inconclusive_and_actual_root_is_found() {
        let start = d("10000000001000000000000000000");
        let out = solve(SolverRequest {
            x0: Some(start),
            ..request("(x-1e28)^2+1")
        })
        .unwrap();
        assert_eq!((out.converged, out.status), (false, "stalled"));
        assert!(out.assurance.residual.unwrap() >= Dec::ONE);
        let out = solve(SolverRequest {
            x0: Some(start),
            ..request("1e-80*(x-1e28-1)")
        })
        .unwrap();
        assert!(out.converged);
        assert_eq!(out.value, Some(d("10000000000000000000000000001")));
    }
    #[test]
    fn bracketed_irrational_and_shifted_scaled_equations() {
        let out = bounded("x^2-2", "0", "2");
        assert!(out.converged);
        assert!(
            out.value
                .unwrap()
                .sub(d("1.414213562373095048801688724209698"))
                .unwrap()
                .abs()
                < d("1e-27")
        );
        let out = bounded(
            "1e-80*(x-100000000000000000000.125)",
            "1e20",
            "100000000000000000001",
        );
        assert_eq!(out.value, Some(d("100000000000000000000.125")));
        assert_eq!(out.assurance.residual, Some(Dec::ZERO));
        assert!(out.converged);
    }

    #[test]
    fn powers_of_e_in_equations_use_exp() {
        // Expected values: mpmath 1.4.1 exp() rounded to 34 significant digits.
        for (equation, expected) in [
            ("x=E^(-10000)", "1.135483865314736098540938875066248e-4343"),
            ("x=2*e^3", "40.17107384637533548185705930916344"),
        ] {
            let out = solve(request(equation)).unwrap();
            assert_eq!(out.rgt, Some(d(expected)), "{equation}");
        }
    }
}

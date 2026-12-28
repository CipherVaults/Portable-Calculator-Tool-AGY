//! The integrand's value together with a first-order bound on the rounding
//! error behind it (a running error analysis, Higham, Accuracy and
//! Stability of Numerical Algorithms, section 3.3). The quadrature uses it
//! to tell a real narrow feature from rounding noise, as in
//! (x - sin(x))/x^3 next to 0 or x^4 - 0.6x^2 + 0.09 next to its double
//! root, and to say so when that noise exceeds the goal.
use super::super::{eval_cos, eval_sin, eval_tan, from_rad, AngleUnit};
use super::{Integrand, OpCode, MAX_STACK};

/// Half a unit in the last place, relative: one correctly rounded operation.
const U: f64 = f64::EPSILON / 2.0;
/// Relative error of one libm call. Largest seen in 40,000 random arguments
/// each against mpmath (110 bits), in units of f64::EPSILON: 0.64 for pow,
/// exp, sin, cos, tan, the logarithms, atan and cbrt, 1.23 for the rest.
const F: f64 = 0.7 * f64::EPSILON;
const G: f64 = 1.5 * f64::EPSILON;

impl Integrand {
    /// The value of `eval_pair`, bit for bit, and its error bound. Typed
    /// constants count as exact. The coordinate is x + low: a term that
    /// takes the low part in (x - c + low) is charged nothing for it, any
    /// other use of x is charged |low|. The bound is first order, so it is
    /// an estimate and not a proof.
    pub(crate) fn eval_bounded(&self, x: f64, low: f64) -> (f64, f64) {
        use OpCode::*;
        const NONE: (f64, f64) = (f64::NAN, 0.0);
        let unit = self.program.angle_unit;
        let ops = &self.program.ops;
        let radian = match unit {
            AngleUnit::Rad => 1.0,
            AngleUnit::Deg => core::f64::consts::PI / 180.0,
            AngleUnit::Grad => core::f64::consts::PI / 200.0,
        };
        let mut stack = [(0.0_f64, 0.0_f64); MAX_STACK];
        let mut sp = 0usize;
        for (i, &op) in ops.iter().enumerate() {
            match op {
                PushConst(_) | PushX | PushY => {
                    let entry = match op {
                        PushConst(v) => (v, 0.0),
                        PushY => (low, 0.0),
                        _ if matches!(
                            ops.get(i + 1..i + 5),
                            Some([PushConst(_), Sub | Add, PushY, Add])
                        ) =>
                        {
                            (x, 0.0)
                        }
                        _ => (x, low.abs()),
                    };
                    let Some(slot) = stack.get_mut(sp) else {
                        return NONE;
                    };
                    *slot = entry;
                    sp += 1;
                    continue;
                }
                Add | Sub | Mul | Div | Pow | OddPower { .. } | Mod | Min | Max => {
                    if sp < 2 {
                        return NONE;
                    }
                    sp -= 1;
                    let ((a, ea), (b, eb)) = (stack[sp - 1], stack[sp]);
                    stack[sp - 1] = settle(match op {
                        // a + |a|, the positive part: one error, not two, and
                        // none at all where a is surely negative.
                        Add if self.halves[i] => {
                            let v = a + b;
                            (
                                v,
                                if v == 0.0 {
                                    ea * f64::from(a.abs() <= ea)
                                } else {
                                    ea + eb
                                },
                            )
                        }
                        Add => (a + b, ea + eb + U * (a + b).abs()),
                        Sub => (a - b, ea + eb + U * (a - b).abs()),
                        Mul => {
                            let v = a * b;
                            (v, a.abs() * eb + b.abs() * ea + ea * eb + U * v.abs())
                        }
                        // A finite value over an overflowed one is below 1e-300.
                        Div if b.is_infinite() && a.is_finite() => (a / b, 0.0),
                        Div => {
                            let v = a / b;
                            (v, (ea + v.abs() * eb) / b.abs() + U * v.abs())
                        }
                        Mod => {
                            let v = libm::fmod(a, b);
                            // Its jump, where the error of a reaches one.
                            let near = |t: f64| (libm::fmod(t, b) - v).abs();
                            let turns = (a / b).abs().max(1.0);
                            (v, near(a - ea).max(near(a + ea)) + turns * eb)
                        }
                        // Where one operand surely wins, only its error counts.
                        Min | Max => {
                            let v = if op == Min {
                                libm::fmin(a, b)
                            } else {
                                libm::fmax(a, b)
                            };
                            let e = if (a - b).abs() <= ea + eb {
                                ea.max(eb)
                            } else if v == a {
                                ea
                            } else {
                                eb
                            };
                            (v, e)
                        }
                        _ => {
                            let v = op.power(a, b);
                            if a == 0.0 || v != 0.0 {
                                self.unseen[i].set(false);
                            }
                            let base = if ea == 0.0 {
                                0.0
                            } else if a == 0.0 {
                                op.power(ea, b).abs()
                            } else {
                                (b * v / a).abs() * ea
                            };
                            let exponent = if eb == 0.0 {
                                0.0
                            } else {
                                (v * libm::log(a.abs())).abs() * eb
                            };
                            (v, base + exponent + F * v.abs())
                        }
                    });
                    continue;
                }
                _ => {}
            }
            if sp < 1 {
                return NONE;
            }
            let (a, e) = stack[sp - 1];
            stack[sp - 1] = settle(match op {
                Neg => (-a, e),
                Abs => (a.abs(), e),
                Sq => (a * a, 2.0 * a.abs() * e + e * e + U * a * a),
                Cube => {
                    let v = a * a * a;
                    (v, 3.0 * a * a * e + 2.0 * U * v.abs())
                }
                Sin => {
                    let v = eval_sin(a, unit);
                    let turn = radian * e + reduction(a, unit);
                    (
                        v,
                        turn.min(1.0) * eval_cos(a, unit).abs().max(turn.min(1.0)) + F * v.abs(),
                    )
                }
                Cos => {
                    let v = eval_cos(a, unit);
                    let turn = radian * e + reduction(a, unit);
                    (
                        v,
                        turn.min(1.0) * eval_sin(a, unit).abs().max(turn.min(1.0)) + F * v.abs(),
                    )
                }
                Tan => {
                    let v = eval_tan(a, unit);
                    let turn = radian * e + reduction(a, unit);
                    (v, turn * (1.0 + v * v) + F * v.abs())
                }
                Asin | Acos => {
                    let v = from_rad(
                        if op == Asin {
                            libm::asin(a)
                        } else {
                            libm::acos(a)
                        },
                        unit,
                    );
                    let slope = e / libm::sqrt((1.0 - a * a).max(0.0));
                    (
                        v,
                        slope.min(libm::sqrt(2.0 * e)) / radian + 2.0 * F * v.abs(),
                    )
                }
                Atan => {
                    let v = from_rad(libm::atan(a), unit);
                    (v, e / (1.0 + a * a) / radian + (G + U) * v.abs())
                }
                Sinh => {
                    let v = libm::sinh(a);
                    (v, libm::cosh(a) * e + G * v.abs())
                }
                Cosh => {
                    let v = libm::cosh(a);
                    (v, libm::sinh(a).abs() * e + 0.5 * v * e * e + G * v.abs())
                }
                Tanh => {
                    let v = libm::tanh(a);
                    (v, (1.0 - v * v) * e + G * v.abs())
                }
                Asinh => {
                    let v = libm::asinh(a);
                    (v, e / libm::hypot(1.0, a) + G * v.abs())
                }
                Acosh => {
                    let v = libm::acosh(a);
                    let slope = e / libm::sqrt((a * a - 1.0).max(0.0));
                    (v, slope.min(libm::sqrt(2.0 * e)) + G * v.abs())
                }
                Atanh => {
                    let v = libm::atanh(a);
                    (v, e / (1.0 - a * a).abs() + G * v.abs())
                }
                Ln | Log10 | Log2 => {
                    let (v, scale) = if a <= 0.0 {
                        (f64::NAN, 1.0)
                    } else {
                        match op {
                            Ln => (libm::log(a), 1.0),
                            Log10 => (libm::log10(a), core::f64::consts::LOG10_E),
                            _ => (libm::log2(a), core::f64::consts::LOG2_E),
                        }
                    };
                    (v, scale * e / a + F * v.abs())
                }
                Exp => {
                    let v = libm::exp(a);
                    if v != 0.0 {
                        self.unseen[i].set(false);
                    }
                    (v, v * (libm::expm1(e.min(700.0)) + F))
                }
                Sqrt => {
                    let v = if a < 0.0 { f64::NAN } else { libm::sqrt(a) };
                    (v, (0.5 * e / v).min(libm::sqrt(e)) + U * v)
                }
                Cbrt => {
                    let v = libm::cbrt(a);
                    (v, (e / (3.0 * v * v)).min(libm::cbrt(e)) + F * v.abs())
                }
                // A step is exact except where its argument's error reaches
                // the jump.
                Floor | Ceil | Round | Sign => {
                    let step = |t: f64| match op {
                        Floor => libm::floor(t),
                        Ceil => libm::ceil(t),
                        Round => libm::round(t),
                        _ if t > 0.0 => 1.0,
                        _ if t < 0.0 => -1.0,
                        _ if t == 0.0 => 0.0,
                        _ => f64::NAN,
                    };
                    let v = step(a);
                    let jump = if e == 0.0 {
                        0.0
                    } else {
                        (step(a - e) - v).abs().max((step(a + e) - v).abs())
                    };
                    (v, jump)
                }
                _ => return NONE,
            });
        }
        if sp != 1 {
            return NONE;
        }
        let (v, e) = stack[0];
        (if v == 0.0 { 0.0 } else { v }, e)
    }
}

/// Mark each addition of a term to its own absolute value.
pub(super) fn positive_parts(ops: &[OpCode]) -> Vec<bool> {
    let mut marks = vec![false; ops.len()];
    for (i, mark) in marks.iter_mut().enumerate() {
        if ops[i] != OpCode::Add {
            continue;
        }
        let Some(right) = super::super::levels::operand_start(ops, i) else {
            continue;
        };
        let Some(left) = super::super::levels::operand_start(ops, right) else {
            continue;
        };
        let (l, r) = (&ops[left..right], &ops[right..i]);
        *mark = matches!(r.split_last(), Some((OpCode::Abs, inner)) if inner == l)
            || matches!(l.split_last(), Some((OpCode::Abs, inner)) if inner == r);
    }
    marks
}

/// An overflowed value carries no error of its own (its reciprocal is just
/// 0), and where the bound itself overflows or is 0 * inf nothing is known,
/// so the whole value counts as uncertain.
fn settle((v, e): (f64, f64)) -> (f64, f64) {
    if !v.is_finite() {
        (v, 0.0)
    } else if !e.is_finite() {
        (v, v.abs())
    } else {
        (v, e)
    }
}

/// Degrees and grads are reduced exactly, then scaled by a rounded factor.
fn reduction(a: f64, unit: AngleUnit) -> f64 {
    match unit {
        AngleUnit::Rad => 0.0,
        AngleUnit::Deg => F * libm::fmod(a, 360.0).abs() * (core::f64::consts::PI / 180.0),
        AngleUnit::Grad => F * libm::fmod(a, 400.0).abs() * (core::f64::consts::PI / 200.0),
    }
}

#[cfg(test)]
mod tests {
    use crate::{compile, AngleUnit};

    #[test]
    fn values_match_the_ordinary_evaluator_bit_for_bit() {
        for unit in [AngleUnit::Rad, AngleUnit::Deg, AngleUnit::Grad] {
            for text in [
                "sin(x)*cos(2*x)-tan(x/3)+asin(x/9)+acos(x/9)+atan(x)",
                "sinh(x)/cosh(x)^2+tanh(x)-asinh(x)+acosh(x+7)+atanh(x/9)",
                "ln(x+7)+log10(x+7)*log2(x+7)-exp(-x^2)+sqrt(abs(x))+cbrt(x)",
                "floor(x)+ceil(x)-round(x)*sign(x)+mod(x,2)+min(x,1)-max(x,x^3)",
                "(x+abs(x))/2+x^3-x^2+2^x+(x+7)^(-1.5)+x^(1/3)+1/(x-0.25)",
                "exp(-1000000*(x-0.5)^2)+1/cosh(900*x)^2",
            ] {
                let Ok(p) = compile(text, unit) else {
                    panic!("{text}");
                };
                let f = p.for_integration([-5.0, 5.0], &mut Vec::new());
                for i in -400..=400 {
                    let x = f64::from(i) / 80.0;
                    for low in [0.0, 1e-18, -3e-17] {
                        let (v, e) = f.eval_bounded(x, low);
                        assert_eq!(v.to_bits(), f.eval_pair(x, low).to_bits(), "{text} at {x}");
                        assert!(e >= 0.0 && e.is_finite(), "{text} at {x}: {e}");
                    }
                }
            }
        }
    }

    #[test]
    fn the_bound_covers_known_cancellation() {
        // Expected values: mpmath 1.4.1, 60 digits, at the binary number x.
        for (text, x, exact, largest) in [
            ("(x-sin(x))/x^3", 1e-5, 0.166_666_666_665_833_33, 1e-4),
            ("(1-cos(x))/x^2", 1e-7, 0.499_999_999_999_999_6, 0.1),
            ("(exp(x)-1-x)/x^2", 1e-6, 0.500_000_166_666_708_3, 1e-2),
            ("x^4-0.6*x^2+0.09", 0.5, 0.0025, 1e-15),
            ("sin(x)", 2.0, 0.909_297_426_825_681_7, 1e-15),
        ] {
            let p = compile(text, AngleUnit::Rad).unwrap();
            let f = p.for_integration([0.0, 3.0], &mut Vec::new());
            let (v, e) = f.eval_bounded(x, 0.0);
            assert!((v - exact).abs() <= e, "{text}: {v} {exact} {e}");
            assert!(e <= largest, "{text}: {e}");
        }
    }
}

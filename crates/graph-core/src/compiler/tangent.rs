//! Forward-mode differentiation for tangents to embedded function graphs.
use super::{eval_cos, eval_sin, eval_tan, from_rad, AngleUnit, CompiledProgram, OpCode};
use core::f64::consts::PI;
use serde::{Deserialize, Serialize};
type Dual = (f64, f64);

/// Explicit classification of the derivative at a point.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DerivativeStatus {
    Finite,
    Vertical,
    Cusp,
    DomainError,
    Unresolved,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DerivativeMethod {
    Automatic,
    FiniteDifference,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct DerivativeEvaluation {
    pub value: Option<f64>,
    pub status: DerivativeStatus,
    pub method: DerivativeMethod,
}

#[derive(Clone, Copy)]
enum SidedDual {
    Finite(f64),
    Infinite(f64),
    DomainError,
    NeedsFallback,
}

#[inline]
fn clean_zero(v: f64) -> f64 {
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

#[inline]
pub(crate) fn angle_scale(unit: AngleUnit) -> f64 {
    match unit {
        AngleUnit::Rad => 1.0,
        AngleUnit::Deg => PI / 180.0,
        AngleUnit::Grad => PI / 200.0,
    }
}

impl CompiledProgram {
    /// Classify and compute `f'(x)` using directional forward-mode automatic differentiation
    /// with a cancellation-aware one-sided finite-difference fallback for indeterminate forms
    /// (such as `sqrt(x^2)` or `cbrt(x)^2` at `0`).
    pub(crate) fn classify_derivative(&self, x: f64) -> DerivativeEvaluation {
        self.derivative_in(x, [f64::NEG_INFINITY, f64::INFINITY])
    }

    /// Quadrature may land on a continuous corner. Its single-node
    /// convention is the mean of the two finite one-sided derivatives.
    /// The point readout still reports the corner as a cusp.
    pub(crate) fn integral_derivative(&self, x: f64, bounds: [f64; 2]) -> Option<f64> {
        let result = self.derivative_in(x, bounds);
        if result.status == DerivativeStatus::Cusp {
            if let (SidedDual::Finite(left), SidedDual::Finite(right)) =
                (self.dual_sided(x, -1.0), self.dual_sided(x, 1.0))
            {
                return Some(0.5 * left + 0.5 * right);
            }
        }
        result.value
    }

    /// A plotted endpoint has a value, but no two-sided derivative. Respect
    /// the same interval if automatic differentiation needs sampled values.
    pub(crate) fn derivative_in(&self, x: f64, [lo, hi]: [f64; 2]) -> DerivativeEvaluation {
        if !x.is_finite() || x <= lo || x >= hi {
            return DerivativeEvaluation {
                value: None,
                status: DerivativeStatus::DomainError,
                method: DerivativeMethod::Automatic,
            };
        }
        let y = self.eval(x);
        if !y.is_finite() {
            return DerivativeEvaluation {
                value: None,
                status: DerivativeStatus::DomainError,
                method: DerivativeMethod::Automatic,
            };
        }

        let left = self.dual_sided(x, -1.0);
        let right = self.dual_sided(x, 1.0);
        match (left, right) {
            (SidedDual::DomainError, _) | (_, SidedDual::DomainError) => DerivativeEvaluation {
                value: None,
                status: DerivativeStatus::DomainError,
                method: DerivativeMethod::Automatic,
            },
            (SidedDual::Finite(dl), SidedDual::Finite(dr)) => {
                let scale = 1.0 + dl.abs().max(dr.abs());
                if (dl - dr).abs() <= 1e-8 * scale {
                    DerivativeEvaluation {
                        value: Some(clean_zero(0.5 * (dl + dr))),
                        status: DerivativeStatus::Finite,
                        method: DerivativeMethod::Automatic,
                    }
                } else {
                    DerivativeEvaluation {
                        value: None,
                        status: DerivativeStatus::Cusp,
                        method: DerivativeMethod::Automatic,
                    }
                }
            }
            (SidedDual::Infinite(sl), SidedDual::Infinite(sr)) => {
                if sl.is_sign_positive() == sr.is_sign_positive() {
                    DerivativeEvaluation {
                        value: None,
                        status: DerivativeStatus::Vertical,
                        method: DerivativeMethod::Automatic,
                    }
                } else {
                    DerivativeEvaluation {
                        value: None,
                        status: DerivativeStatus::Cusp,
                        method: DerivativeMethod::Automatic,
                    }
                }
            }
            (SidedDual::Finite(_), SidedDual::Infinite(_))
            | (SidedDual::Infinite(_), SidedDual::Finite(_)) => DerivativeEvaluation {
                value: None,
                status: DerivativeStatus::Cusp,
                method: DerivativeMethod::Automatic,
            },
            _ => self.classify_derivative_fallback(x, y, (x - lo).min(hi - x)),
        }
    }

    fn dual_sided(&self, x: f64, dir: f64) -> SidedDual {
        let unit = self.angle_unit;
        let scale = angle_scale(unit);
        let inv_scale = 1.0 / scale;
        let mut stack: Vec<Dual> = Vec::with_capacity(16);

        for &op in &self.ops {
            use OpCode::*;
            match op {
                PushConst(v) => stack.push((v, 0.0)),
                PushX => stack.push((x, 1.0)),
                PushY => stack.push((0.0, 0.0)),
                Add | Sub | Mul | Div | Pow | OddPower { .. } | Mod | Min | Max => {
                    let (Some((b, db)), Some((a, da))) = (stack.pop(), stack.pop()) else {
                        return SidedDual::NeedsFallback;
                    };
                    let pair = match op {
                        Add => {
                            let val = a + b;
                            let der = da + db;
                            if !val.is_finite() {
                                return SidedDual::DomainError;
                            }
                            if der.is_nan() {
                                return SidedDual::NeedsFallback;
                            }
                            (val, der)
                        }
                        Sub => {
                            let val = a - b;
                            let der = da - db;
                            if !val.is_finite() {
                                return SidedDual::DomainError;
                            }
                            if der.is_nan() {
                                return SidedDual::NeedsFallback;
                            }
                            (val, der)
                        }
                        Mul => {
                            let val = a * b;
                            if !val.is_finite() {
                                return SidedDual::DomainError;
                            }
                            if (da.is_infinite() && b == 0.0) || (db.is_infinite() && a == 0.0) {
                                return SidedDual::NeedsFallback;
                            }
                            let t1 = if da == 0.0 { 0.0 } else { da * b };
                            let t2 = if db == 0.0 { 0.0 } else { a * db };
                            let der = t1 + t2;
                            if der.is_nan() {
                                return SidedDual::NeedsFallback;
                            }
                            (val, der)
                        }
                        Div => {
                            if b == 0.0 {
                                return SidedDual::DomainError;
                            }
                            let val = a / b;
                            if !val.is_finite() {
                                return SidedDual::DomainError;
                            }
                            if (db.is_infinite() && val == 0.0)
                                || (da.is_infinite() && db.is_infinite())
                            {
                                return SidedDual::NeedsFallback;
                            }
                            let t2 = if db == 0.0 { 0.0 } else { db * val };
                            let der = (da - t2) / b;
                            if der.is_nan() {
                                return SidedDual::NeedsFallback;
                            }
                            (val, der)
                        }
                        Pow | OddPower { .. } => {
                            let p = op.power(a, b);
                            if !p.is_finite() {
                                return SidedDual::DomainError;
                            }
                            if db == 0.0 {
                                if b == 0.0 {
                                    (1.0, 0.0)
                                } else if a == 0.0 {
                                    let non_int = libm::floor(b) != b;
                                    if da == 0.0 {
                                        return SidedDual::NeedsFallback;
                                    }
                                    if op == Pow && non_int && da * dir < 0.0 {
                                        return SidedDual::DomainError;
                                    }
                                    if b < 0.0 {
                                        return SidedDual::DomainError;
                                    } else if b > 1.0 {
                                        if da.is_infinite() {
                                            return SidedDual::NeedsFallback;
                                        }
                                        (0.0, 0.0)
                                    } else if b == 1.0 {
                                        (0.0, da)
                                    } else {
                                        // At a simple zero an even numerator folds the
                                        // curve upward on both sides, irrespective of da.
                                        let sign = if matches!(
                                            op,
                                            OddPower {
                                                odd_numerator: false
                                            }
                                        ) {
                                            dir
                                        } else {
                                            da.signum()
                                        };
                                        (0.0, sign * f64::INFINITY)
                                    }
                                } else if op == Pow && a < 0.0 && libm::floor(b) != b {
                                    return SidedDual::DomainError;
                                } else {
                                    let der = if da == 0.0 {
                                        0.0
                                    } else {
                                        op.power_slope(a, b) * da
                                    };
                                    if der.is_nan() {
                                        return SidedDual::NeedsFallback;
                                    }
                                    (p, der)
                                }
                            } else {
                                if a < 0.0 {
                                    return SidedDual::DomainError;
                                }
                                if a == 0.0 {
                                    if da * dir < 0.0 {
                                        return SidedDual::DomainError;
                                    }
                                    return SidedDual::NeedsFallback;
                                }
                                let t1 = db * libm::log(a);
                                let t2 = if da == 0.0 { 0.0 } else { b * da / a };
                                let der = p * (t1 + t2);
                                if der.is_nan() {
                                    return SidedDual::NeedsFallback;
                                }
                                (p, der)
                            }
                        }
                        Mod => {
                            if b == 0.0 {
                                return SidedDual::DomainError;
                            }
                            let ratio = a / b;
                            let whole = libm::trunc(ratio);
                            if ratio == whole && whole != 0.0 {
                                let d_ratio = (da * b - a * db) / (b * b);
                                if d_ratio == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                return SidedDual::DomainError;
                            }
                            (libm::fmod(a, b), da - whole * db)
                        }
                        Min | Max => {
                            if a == b {
                                let delta = (da - db) * dir;
                                if delta == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                if (op == Min) == (delta < 0.0) {
                                    (a, da)
                                } else {
                                    (b, db)
                                }
                            } else if (op == Min) == (a < b) {
                                (a, da)
                            } else {
                                (b, db)
                            }
                        }
                        _ => return SidedDual::NeedsFallback,
                    };
                    stack.push(pair);
                }
                _ => {
                    let Some((a, da)) = stack.pop() else {
                        return SidedDual::NeedsFallback;
                    };
                    let pair = match op {
                        Neg => (-a, -da),
                        Sq => {
                            if da.is_infinite() && a == 0.0 {
                                return SidedDual::NeedsFallback;
                            }
                            (a * a, if da == 0.0 { 0.0 } else { 2.0 * a * da })
                        }
                        Cube => {
                            if da.is_infinite() && a == 0.0 {
                                return SidedDual::NeedsFallback;
                            }
                            (a * a * a, if da == 0.0 { 0.0 } else { 3.0 * a * a * da })
                        }
                        Sin => {
                            let val = eval_sin(a, unit);
                            let c = eval_cos(a, unit);
                            (val, if da == 0.0 { 0.0 } else { scale * c * da })
                        }
                        Cos => {
                            let val = eval_cos(a, unit);
                            let s = eval_sin(a, unit);
                            (val, if da == 0.0 { 0.0 } else { -scale * s * da })
                        }
                        Tan => {
                            let t = eval_tan(a, unit);
                            if !t.is_finite() {
                                return SidedDual::DomainError;
                            }
                            let der = if da == 0.0 {
                                0.0
                            } else {
                                scale * (1.0 + t * t) * da
                            };
                            (t, der)
                        }
                        Asin => {
                            if a.abs() > 1.0 {
                                return SidedDual::DomainError;
                            }
                            let val = from_rad(libm::asin(a), unit);
                            if a.abs() == 1.0 {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                if a * da * dir > 0.0 {
                                    return SidedDual::DomainError;
                                }
                                (val, da.signum() * f64::INFINITY)
                            } else {
                                (
                                    val,
                                    if da == 0.0 {
                                        0.0
                                    } else {
                                        inv_scale * da / libm::sqrt(1.0 - a * a)
                                    },
                                )
                            }
                        }
                        Acos => {
                            if a.abs() > 1.0 {
                                return SidedDual::DomainError;
                            }
                            let val = from_rad(libm::acos(a), unit);
                            if a.abs() == 1.0 {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                if a * da * dir > 0.0 {
                                    return SidedDual::DomainError;
                                }
                                (val, -da.signum() * f64::INFINITY)
                            } else {
                                (
                                    val,
                                    if da == 0.0 {
                                        0.0
                                    } else {
                                        -inv_scale * da / libm::sqrt(1.0 - a * a)
                                    },
                                )
                            }
                        }
                        Atan => {
                            let val = from_rad(libm::atan(a), unit);
                            (
                                val,
                                if da == 0.0 {
                                    0.0
                                } else {
                                    inv_scale * da / (1.0 + a * a)
                                },
                            )
                        }
                        Sinh => (
                            libm::sinh(a),
                            if da == 0.0 { 0.0 } else { libm::cosh(a) * da },
                        ),
                        Cosh => (
                            libm::cosh(a),
                            if da == 0.0 { 0.0 } else { libm::sinh(a) * da },
                        ),
                        Tanh => {
                            let t = libm::tanh(a);
                            (t, if da == 0.0 { 0.0 } else { (1.0 - t * t) * da })
                        }
                        Asinh => (
                            libm::asinh(a),
                            if da == 0.0 {
                                0.0
                            } else {
                                da / libm::hypot(a, 1.0)
                            },
                        ),
                        Acosh => {
                            if a < 1.0 {
                                return SidedDual::DomainError;
                            }
                            let val = libm::acosh(a);
                            if a == 1.0 {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                if da * dir < 0.0 {
                                    return SidedDual::DomainError;
                                }
                                (val, da.signum() * f64::INFINITY)
                            } else {
                                (
                                    val,
                                    if da == 0.0 {
                                        0.0
                                    } else {
                                        da / libm::sqrt(a * a - 1.0)
                                    },
                                )
                            }
                        }
                        Atanh => {
                            if a.abs() >= 1.0 {
                                return SidedDual::DomainError;
                            }
                            (
                                libm::atanh(a),
                                if da == 0.0 { 0.0 } else { da / (1.0 - a * a) },
                            )
                        }
                        Ln => {
                            if a <= 0.0 {
                                return SidedDual::DomainError;
                            }
                            (libm::log(a), if da == 0.0 { 0.0 } else { da / a })
                        }
                        Log10 => {
                            if a <= 0.0 {
                                return SidedDual::DomainError;
                            }
                            (
                                libm::log10(a),
                                if da == 0.0 {
                                    0.0
                                } else {
                                    da / (a * core::f64::consts::LN_10)
                                },
                            )
                        }
                        Log2 => {
                            if a <= 0.0 {
                                return SidedDual::DomainError;
                            }
                            (
                                libm::log2(a),
                                if da == 0.0 {
                                    0.0
                                } else {
                                    da / (a * core::f64::consts::LN_2)
                                },
                            )
                        }
                        Exp => {
                            let e = libm::exp(a);
                            if !e.is_finite() {
                                return SidedDual::DomainError;
                            }
                            (e, if da == 0.0 { 0.0 } else { e * da })
                        }
                        Sqrt => {
                            if a < 0.0 {
                                return SidedDual::DomainError;
                            }
                            if a == 0.0 {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                if da * dir < 0.0 {
                                    return SidedDual::DomainError;
                                }
                                (0.0, da.signum() * f64::INFINITY)
                            } else {
                                let r = libm::sqrt(a);
                                (r, if da == 0.0 { 0.0 } else { 0.5 * da / r })
                            }
                        }
                        Cbrt => {
                            let r = libm::cbrt(a);
                            if a == 0.0 {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                (0.0, da.signum() * f64::INFINITY)
                            } else {
                                (r, if da == 0.0 { 0.0 } else { da / (3.0 * r * r) })
                            }
                        }
                        Abs => {
                            if a > 0.0 {
                                (a, da)
                            } else if a < 0.0 {
                                (-a, -da)
                            } else if da == 0.0 {
                                return SidedDual::NeedsFallback;
                            } else if da * dir > 0.0 {
                                (0.0, da)
                            } else {
                                (0.0, -da)
                            }
                        }
                        Floor => {
                            let f = libm::floor(a);
                            if a == f {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                if da * dir < 0.0 {
                                    return SidedDual::DomainError;
                                }
                            }
                            (f, 0.0)
                        }
                        Ceil => {
                            let c = libm::ceil(a);
                            if a == c {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                if da * dir > 0.0 {
                                    return SidedDual::DomainError;
                                }
                            }
                            (c, 0.0)
                        }
                        Round => {
                            let frac = libm::modf(a).0.abs();
                            if frac == 0.5 {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                return SidedDual::DomainError;
                            }
                            (libm::round(a), 0.0)
                        }
                        Sign => {
                            if a == 0.0 {
                                if da == 0.0 {
                                    return SidedDual::NeedsFallback;
                                }
                                return SidedDual::DomainError;
                            }
                            (a.signum(), 0.0)
                        }
                        _ => return SidedDual::NeedsFallback,
                    };
                    if !pair.0.is_finite() {
                        return SidedDual::DomainError;
                    }
                    if pair.1.is_nan() {
                        return SidedDual::NeedsFallback;
                    }
                    stack.push(pair);
                }
            }
        }
        match stack.last().copied() {
            Some((v, d)) if v.is_finite() => {
                if d.is_finite() {
                    SidedDual::Finite(d)
                } else if d.is_infinite() {
                    SidedDual::Infinite(d)
                } else {
                    SidedDual::NeedsFallback
                }
            }
            _ => SidedDual::DomainError,
        }
    }

    fn classify_derivative_fallback(&self, x: f64, center: f64, room: f64) -> DerivativeEvaluation {
        // The widest samples are at ±2h. Stay inside both open endpoints.
        let mut h = (0.001 * x.abs().max(1.0)).min(room * 0.25);
        let mut best: Option<f64> = None;
        let mut prev: Option<f64> = None;
        let mut best_error = f64::INFINITY;
        let mut saw_cusp = false;
        let mut saw_domain_break = false;
        let mut all_flat = true;
        let mut last_left = f64::NAN;
        let mut last_right = f64::NAN;
        let mut prev_left_mag = 0.0_f64;
        let mut prev_right_mag = 0.0_f64;
        let mut diverging_steps = 0u32;

        for step in 0..12 {
            if x - h == x || x + h == x {
                break;
            }
            let (left, right) = (self.eval(x - h), self.eval(x + h));
            let (far_left, far_right) = (self.eval(x - 2.0 * h), self.eval(x + 2.0 * h));
            if !left.is_finite() || !right.is_finite() {
                saw_domain_break = true;
                h *= 0.5;
                continue;
            }
            if left != center || right != center || far_left != center || far_right != center {
                all_flat = false;
            }
            let left_secant = (center - left) / h;
            let right_secant = (right - center) / h;
            if step >= 4
                && ((center - left).abs() > 1e-2 * (1.0 + center.abs())
                    || (right - center).abs() > 1e-2 * (1.0 + center.abs()))
                && (left_secant.abs() > 1e4 || right_secant.abs() > 1e4)
            {
                // Persistent finite jump as h shrinks -> jump discontinuity
                let tighter_l = self.eval(x - h * 0.125);
                let tighter_r = self.eval(x + h * 0.125);
                if (tighter_l - center).abs() > 0.5 * (left - center).abs()
                    || (tighter_r - center).abs() > 0.5 * (right - center).abs()
                {
                    return DerivativeEvaluation {
                        value: None,
                        status: DerivativeStatus::DomainError,
                        method: DerivativeMethod::FiniteDifference,
                    };
                }
            }
            if left_secant.abs() > prev_left_mag * 1.15
                && right_secant.abs() > prev_right_mag * 1.15
            {
                diverging_steps += 1;
            }
            prev_left_mag = left_secant.abs();
            prev_right_mag = right_secant.abs();
            last_left = left_secant;
            last_right = right_secant;

            if far_left.is_finite() && far_right.is_finite() {
                let central = ((far_left - far_right) + 8.0 * (right - left)) / (12.0 * h);
                let right_slope = (4.0 * (right - center) - (far_right - center)) / (2.0 * h);
                let left_slope = (4.0 * (center - left) - (center - far_left)) / (2.0 * h);
                let jump = (right_slope - left_slope).abs();
                let threshold =
                    1e-4 * (1.0 + central.abs()) + 32.0 * f64::EPSILON * center.abs() / h;
                if jump > threshold && right_slope.is_finite() && left_slope.is_finite() {
                    saw_cusp = true;
                }
                if let Some(last) = prev {
                    let error = (central - last).abs();
                    if central.is_finite() && jump <= threshold && error <= best_error {
                        best = Some(central);
                        best_error = error;
                    }
                }
                prev = Some(central);
            }
            h *= 0.5;
        }

        if let Some(val) = best {
            if all_flat && center.abs() > 1e10 {
                return DerivativeEvaluation {
                    value: None,
                    status: DerivativeStatus::Unresolved,
                    method: DerivativeMethod::FiniteDifference,
                };
            }
            return DerivativeEvaluation {
                value: Some(clean_zero(val)),
                status: DerivativeStatus::Finite,
                method: DerivativeMethod::FiniteDifference,
            };
        }
        if saw_domain_break {
            return DerivativeEvaluation {
                value: None,
                status: DerivativeStatus::DomainError,
                method: DerivativeMethod::FiniteDifference,
            };
        }
        if diverging_steps >= 6 && last_left.abs() > 1e4 && last_right.abs() > 1e4 {
            let status = if last_left.is_sign_positive() == last_right.is_sign_positive() {
                DerivativeStatus::Vertical
            } else {
                DerivativeStatus::Cusp
            };
            return DerivativeEvaluation {
                value: None,
                status,
                method: DerivativeMethod::FiniteDifference,
            };
        }
        if saw_cusp {
            return DerivativeEvaluation {
                value: None,
                status: DerivativeStatus::Cusp,
                method: DerivativeMethod::FiniteDifference,
            };
        }
        DerivativeEvaluation {
            value: None,
            status: DerivativeStatus::Unresolved,
            method: DerivativeMethod::FiniteDifference,
        }
    }

    pub(crate) fn slope_radians(&self, x: f64) -> f64 {
        let exact = self.dual_slope_radians(x);
        if !exact.is_nan() {
            return exact;
        }
        self.singular_slope(x)
    }

    // At a singular intermediate (for example sqrt(x^2)), the chain
    // rule can produce 0 * infinity. Check both one-sided limits of the
    // complete function; keep the tangent undefined when they disagree.
    fn singular_slope(&self, x: f64) -> f64 {
        let y = self.eval(x);
        if !y.is_finite() {
            return f64::NAN;
        }
        let h = libm::cbrt(f64::EPSILON) * x.abs().max(1.);
        let mut sides = [[0.; 4]; 2];
        for (side, direction) in [-1., 1.].into_iter().enumerate() {
            let mut step = direction * h;
            for slope in &mut sides[side] {
                let z = x + step;
                if z == x {
                    return f64::NAN;
                }
                *slope = (self.eval(z) - y) / (z - x);
                if !slope.is_finite() {
                    return f64::NAN;
                }
                step *= 0.5;
            }
        }
        // Richardson extrapolation removes the leading term of a smooth
        // one-sided secant. Require agreement across both scales and sides.
        let extrapolate = |s: [f64; 4]| [2. * s[2] - s[1], 2. * s[3] - s[2]];
        let [left, right] = sides.map(extrapolate);
        let magnitude = sides.iter().flatten().fold(0_f64, |m, n| m.max(n.abs()));
        let epsilon = 1e-7 * magnitude + 8. * f64::EPSILON * y.abs() / h;
        if (left[1] - right[1]).abs() > epsilon
            || (left[1] - left[0]).abs() > epsilon
            || (right[1] - right[0]).abs() > epsilon
        {
            return f64::NAN;
        }
        let estimate = (left[1] + right[1]) * 0.5;
        if estimate.abs() <= epsilon {
            0.
        } else {
            estimate
        }
    }
    fn dual_slope_radians(&self, x: f64) -> f64 {
        if self.angle_unit != AngleUnit::Rad {
            return f64::NAN;
        }
        let mut stack: Vec<Dual> = Vec::new();
        for &op in &self.ops {
            use OpCode::*;
            match op {
                PushConst(v) => stack.push((v, 0.)),
                PushX => stack.push((x, 1.)),
                PushY => stack.push((0., 0.)),
                Add | Sub | Mul | Div | Pow | OddPower { .. } | Mod | Min | Max => {
                    let (Some((b, db)), Some((a, da))) = (stack.pop(), stack.pop()) else {
                        return f64::NAN;
                    };
                    let pair = match op {
                        Add => (a + b, da + db),
                        Sub => (a - b, da - db),
                        Mul => (a * b, da * b + a * db),
                        Div => (a / b, (da - db * (a / b)) / b),
                        Pow | OddPower { .. } => {
                            let p = op.power(a, b);
                            let slope = if db != 0. {
                                p * (db * libm::log(a) + b * da / a)
                            } else if b == 0. {
                                0.
                            } else {
                                op.power_slope(a, b) * da
                            };
                            (p, slope)
                        }
                        Mod => {
                            let ratio = a / b;
                            let whole = libm::trunc(ratio);
                            let diff = if ratio == whole && whole != 0. && da * b != a * db {
                                f64::NAN
                            } else {
                                da - whole * db
                            };
                            (libm::fmod(a, b), diff)
                        }
                        _ if a == b => (a, if da == db { da } else { f64::NAN }),
                        _ if (op == Min) == (a < b) => (a, da),
                        _ => (b, db),
                    };
                    stack.push(pair);
                }
                _ => {
                    let Some((a, da)) = stack.pop() else {
                        return f64::NAN;
                    };
                    let (value, derivative) = unary(op, a);
                    stack.push((value, da * derivative));
                }
            }
        }
        stack.first().map_or(f64::NAN, |p| p.1)
    }
}
fn unary(op: OpCode, a: f64) -> Dual {
    use OpCode::*;
    match op {
        Neg => (-a, -1.),
        Sq => (a * a, 2. * a),
        Cube => (a * a * a, 3. * a * a),
        Sin => (libm::sin(a), libm::cos(a)),
        Cos => (libm::cos(a), -libm::sin(a)),
        Tan => {
            let t = libm::tan(a);
            (t, 1. + t * t)
        }
        Asin => (libm::asin(a), 1. / libm::sqrt(1. - a * a)),
        Acos => (libm::acos(a), -1. / libm::sqrt(1. - a * a)),
        Atan => (libm::atan(a), 1. / (1. + a * a)),
        Sinh => (libm::sinh(a), libm::cosh(a)),
        Cosh => (libm::cosh(a), libm::sinh(a)),
        Tanh => {
            let t = libm::tanh(a);
            (t, 1. - t * t)
        }
        Asinh => (libm::asinh(a), 1. / libm::hypot(a, 1.)),
        Acosh => (libm::acosh(a), 1. / libm::sqrt(a * a - 1.)),
        Atanh => (libm::atanh(a), 1. / (1. - a * a)),
        Ln => (libm::log(a), 1. / a),
        Log10 => (libm::log10(a), 1. / (a * std::f64::consts::LN_10)),
        Log2 => (libm::log2(a), 1. / (a * std::f64::consts::LN_2)),
        Exp => {
            let e = libm::exp(a);
            (e, e)
        }
        Sqrt => {
            let r = libm::sqrt(a);
            (r, 0.5 / r)
        }
        Cbrt => {
            let r = libm::cbrt(a);
            (r, 1. / (3. * r * r))
        }
        Abs => (a.abs(), if a == 0. { f64::NAN } else { a.signum() }),
        Floor | Ceil => {
            let f = libm::floor(a);
            (
                if op == Floor { f } else { libm::ceil(a) },
                if a == f { f64::NAN } else { 0. },
            )
        }
        Round => (
            libm::round(a),
            if libm::modf(a).0.abs() == 0.5 {
                f64::NAN
            } else {
                0.
            },
        ),
        Sign => (
            if a == 0. { 0. } else { a.signum() },
            if a == 0. { f64::NAN } else { 0. },
        ),
        _ => (f64::NAN, f64::NAN),
    }
}

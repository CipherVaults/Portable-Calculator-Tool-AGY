//! Forward-mode differentiation for tangents to embedded function graphs.
use super::{AngleUnit, CompiledProgram, OpCode};
type Dual = (f64, f64);

impl CompiledProgram {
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
                Add | Sub | Mul | Div | Pow | Mod | Min | Max => {
                    let (Some((b, db)), Some((a, da))) = (stack.pop(), stack.pop()) else {
                        return f64::NAN;
                    };
                    let pair = match op {
                        Add => (a + b, da + db),
                        Sub => (a - b, da - db),
                        Mul => (a * b, da * b + a * db),
                        Div => (a / b, (da - db * (a / b)) / b),
                        Pow => {
                            let p = libm::pow(a, b);
                            let slope = if db != 0. {
                                p * (db * libm::log(a) + b * da / a)
                            } else if b == 0. {
                                0.
                            } else {
                                b * libm::pow(a, b - 1.) * da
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

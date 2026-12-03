//! Forward-mode differentiation for tangents to embedded function graphs.
use super::{AngleUnit, CompiledProgram, OpCode};
type Dual = (f64, f64);

impl CompiledProgram {
    pub(crate) fn slope_radians(&self, x: f64) -> f64 {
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
                            } else if da == 0. || b == 0. {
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
                    stack.push((value, if da == 0. { 0. } else { da * derivative }));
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

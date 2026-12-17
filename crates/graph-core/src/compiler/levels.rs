//! Bounded closed-form levels of a coordinate depending on one parameter.
use super::{quadratic::reduce, AngleUnit, CompiledProgram, OpCode};
use core::f64::consts::{PI, TAU};

/// Start of the postfix operand ending just before `end`.
pub(super) fn operand_start(ops: &[OpCode], end: usize) -> Option<usize> {
    use OpCode::*;
    let mut need = 1i32;
    let mut start = end;
    while need > 0 {
        start = start.checked_sub(1)?;
        need += match ops[start] {
            PushConst(_) | PushX | PushY => -1,
            Add | Sub | Mul | Div | Pow | OddPower { .. } | Mod | Min | Max => 1,
            _ => 0,
        };
    }
    Some(start)
}

/// Separate amplitude and offset from one sine/cosine term in postfix bytecode.
/// Other variables outside its argument would couple the parameters again.
fn level_expression(ops: &[OpCode], value: f64) -> Option<(&[OpCode], Option<OpCode>, f64)> {
    use OpCode::*;
    let Some(index) = ops.iter().position(|op| matches!(op, Sin | Cos)) else {
        return Some((ops, None, value));
    };
    let start = operand_start(ops, index)?;
    if ops[..start]
        .iter()
        .chain(&ops[index + 1..])
        .any(|op| matches!(op, PushX | PushY))
    {
        return None;
    }
    let mut outer = ops[..start].to_vec();
    outer.push(PushX);
    outer.extend_from_slice(&ops[index + 1..]);
    let [offset, amplitude, _, square, _, _] = reduce(&outer)?;
    if amplitude == 0. || square != 0. {
        return None;
    }
    Some((
        &ops[start..index],
        Some(ops[index]),
        (value - offset) / amplitude,
    ))
}
impl CompiledProgram {
    /// Substitute a fixed first or second coordinate, leaving a single-variable program.
    pub(crate) fn fix(&self, first: bool, value: f64) -> Self {
        let mut program = self.clone();
        for op in &mut program.ops {
            match *op {
                OpCode::PushX if first => *op = OpCode::PushConst(value),
                OpCode::PushY => {
                    *op = if first {
                        OpCode::PushX
                    } else {
                        OpCode::PushConst(value)
                    }
                }
                _ => {}
            }
        }
        program
    }
    pub(crate) fn constant(&self) -> Option<f64> {
        (!self
            .ops
            .iter()
            .any(|op| matches!(op, OpCode::PushX | OpCode::PushY)))
        .then(|| self.eval(0.0))
    }
    /// Return the varying parameter and its roots. None selects bounded mesh sampling.
    pub(crate) fn levels(&self, ranges: [[f64; 2]; 2], value: f64) -> Option<(usize, Vec<f64>)> {
        let (ops, trig, value) = level_expression(&self.ops, value)?;
        let [f, x, y, xx, xy, yy] = reduce(ops)?;
        let first = x != 0. || xx != 0.;
        let second = y != 0. || yy != 0.;
        if xy != 0. || first == second {
            return None;
        }
        let (param, a, b) = if first { (0, xx, x) } else { (1, yy, y) };
        let [lo, hi] = ranges[param];
        let mut roots = Vec::new();
        if let Some(trig) = trig {
            if a != 0. {
                return None;
            }
            if value.abs() <= 1.0 {
                let (period, half_period) = match self.angle_unit {
                    AngleUnit::Rad => (TAU, PI),
                    AngleUnit::Deg => (360.0, 180.0),
                    AngleUnit::Grad => (400.0, 200.0),
                };
                let to_unit = period / TAU;
                let (angle, other) = if trig == OpCode::Sin {
                    let t = libm::asin(value) * to_unit;
                    (t, half_period - t)
                } else {
                    let t = libm::acos(value) * to_unit;
                    (t, -t)
                };
                let (p, q) = (b * lo + f, b * hi + f);
                for phase in [angle, other] {
                    let start = libm::ceil((p.min(q) - phase) / period);
                    let end = libm::floor((p.max(q) - phase) / period);
                    // Very wide or poorly resolved phase intervals cannot be enumerated exactly.
                    if end - start > 128.0 || start.abs().max(end.abs()) > 1e14 {
                        return None;
                    }
                    for k in (start as i64)..=(end as i64) {
                        roots.push((phase + period * k as f64 - f) / b);
                    }
                }
            }
        } else if a == 0.0 {
            roots.push((value - f) / b);
        } else {
            let c = f - value;
            let disc = b * b - 4.0 * a * c;
            if !disc.is_finite() {
                return None;
            }
            let vertex = -b / (2.0 * a);
            // Expansion of a translated square can round its discriminant away from zero.
            // Confirm a candidate double root in the original (unexpanded) program.
            let uncertain = disc.abs()
                <= 64. * f64::EPSILON * (b * b + 4. * (a * c).abs() + 4. * (a * f).abs());
            let vertex_value = if param == 0 {
                self.eval_pair(vertex, 0.)
            } else {
                self.eval_pair(0., vertex)
            };
            if disc == 0.0 || (uncertain && vertex_value == value) {
                roots.push(vertex);
            } else if disc > 0.0 {
                let q = -0.5 * (b + libm::copysign(libm::sqrt(disc), b));
                roots.extend([q / a, c / q]);
            }
        }
        roots.retain(|v| *v >= lo && *v <= hi);
        roots.sort_by(f64::total_cmp);
        roots.dedup_by(|a, b| *a == *b);
        Some((param, roots))
    }
}

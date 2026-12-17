//! Closed-form areas for a single, rapidly repeating sine or cosine.
//! Do not infer periodicity from a grid. Every operation must fit the
//! supported shape, including any horizontal reference in Area Between.
use super::{angle_scale, AngleUnit, CompiledProgram, OpCode};
use core::f64::consts::{FRAC_PI_2, PI, TAU};

/// Vertical extent of a rectangular wave whose individual cycles would
/// be misleading when connected at the available horizontal resolution.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct WaveBand {
    pub domain: [f64; 2],
    pub range: [f64; 2],
    pub period: f64,
}

// A constant, a*x+b, or a*cos(rate*x+phase)+b. Keep the sum of absolute
// contributions so a small final expression cannot hide a huge translation.
#[derive(Clone, Copy)]
struct Form {
    a: f64,
    b: f64,
    size: f64,
    wave: Option<[f64; 2]>,
}

impl Form {
    fn scalar(b: f64) -> Self {
        Self {
            a: 0.,
            b,
            size: b.abs(),
            wave: None,
        }
    }

    fn negate(mut self) -> Self {
        self.a = -self.a;
        self.b = -self.b;
        self
    }

    fn combine(mut self, op: OpCode, other: Self) -> Option<Self> {
        use OpCode::*;
        if self.a == 0. && other.a != 0. {
            return match op {
                Add | Mul => other.combine(op, self),
                Sub => other.negate().combine(Add, self),
                _ => None,
            };
        }
        if other.a != 0. {
            return None;
        }
        let k = other.b;
        let scale = |v: f64| if op == Mul { v * k } else { v / k };
        match op {
            Add | Sub => {
                self.b += if op == Add { k } else { -k };
                self.size += k.abs();
            }
            Mul | Div if op == Mul || k != 0. => {
                let a = scale(self.a);
                if self.a != 0. && !a.is_normal() {
                    return None;
                }
                self.a = a;
                self.b = scale(self.b);
                self.size = scale(self.size).abs();
            }
            _ => return None,
        }
        Some(self)
    }

    fn parse(program: &CompiledProgram, extent: f64, span: f64) -> Option<Self> {
        use OpCode::*;
        let mut stack = Vec::<Form>::new();
        for &op in &program.ops {
            let term = match op {
                PushConst(v) => Self::scalar(v),
                PushX => Self {
                    a: 1.,
                    b: 0.,
                    size: extent,
                    wave: None,
                },
                Neg => stack.pop()?.negate(),
                Add | Sub | Mul | Div => {
                    let rhs = stack.pop()?;
                    stack.pop()?.combine(op, rhs)?
                }
                Sin | Cos => stack.pop()?.as_wave(program.angle_unit, op, span)?,
                _ => return None,
            };
            if !term.a.is_finite() || !term.b.is_finite() || !term.size.is_finite() {
                return None;
            }
            stack.push(term);
        }
        stack.pop()
    }

    fn as_wave(self, unit: AngleUnit, op: OpCode, span: f64) -> Option<Self> {
        let rate = self.a * angle_scale(unit);
        let sweep = rate.abs() * span;
        // Do not infer a range from a partial cycle or a poorly resolved phase.
        if self.wave.is_some()
            || !(2. * TAU..=1e6 * TAU).contains(&sweep)
            || self.size * angle_scale(unit) > 16. * sweep
        {
            return None;
        }
        let phase = self.b * angle_scale(unit) - if op == OpCode::Sin { FRAC_PI_2 } else { 0. };
        Some(Self {
            a: 1.,
            b: 0.,
            size: 1.,
            wave: Some([rate, phase]),
        })
    }

    fn area(self, lo: f64, hi: f64, absolute: bool) -> Option<f64> {
        let [rate, phase] = self.wave?;
        let (a, b) = (self.a.abs(), self.b.abs());
        let peak = a + b;
        let span = hi - lo;
        // Keep ordinary integrals on the adaptive path with area shading.
        if rate.abs() * span < 64. * TAU
            || self.size > 16. * peak
            || !peak.is_normal()
            || !(peak * span).is_normal()
        {
            return None;
        }
        let angle = |x| libm::fma(rate, x, phase);
        let (start, end) = (angle(lo), angle(hi));
        let signed = || self.b * span + self.a * ((libm::sin(end) - libm::sin(start)) / rate);
        let value = if !absolute {
            signed()
        } else if b >= a {
            signed().abs()
        } else {
            // After a possible half-turn the magnitude is |a cos(t)+b|
            // with 0 <= b < a. The first zero on [0, pi] splits the two
            // lobes. Subtract the mean so the remaining primitive is odd
            // and periodic. Evaluate only the two incomplete end turns.
            let shift = if self.a.is_sign_negative() == self.b.is_sign_negative() {
                0.
            } else {
                PI
            };
            let zero = libm::acos(-b / a);
            let primitive = |t| a * libm::sin(t) + b * t;
            let twice = 2. * primitive(zero);
            let mean = twice / PI - b;
            let residual = |theta| {
                let t = libm::remainder(theta + shift, TAU);
                let v = t.abs();
                let area = if v <= zero {
                    primitive(v)
                } else {
                    twice - primitive(v)
                };
                t.signum() * (area - mean * v)
            };
            span * mean + (residual(end) - residual(start)) / rate
        };
        value.is_finite().then_some(value)
    }
}

impl CompiledProgram {
    pub(crate) fn wave_band(&self, lo: f64, hi: f64, pixels: u32) -> Option<WaveBand> {
        if !self
            .ops
            .iter()
            .any(|op| matches!(op, OpCode::Sin | OpCode::Cos))
        {
            return None;
        }
        let span = hi - lo;
        let form = Form::parse(self, lo.abs().max(hi.abs()), span)?;
        let [rate, _] = form.wave?;
        let period = TAU / rate.abs();
        let peak = form.a.abs() + form.b.abs();
        let range = [form.b - form.a.abs(), form.b + form.a.abs()];
        // Below eight samples per cycle a drawn polyline can suggest a
        // different amplitude or even a spurious, much slower oscillation.
        if !period.is_normal()
            || period * f64::from(pixels) >= 8. * span
            || form.size > 16. * peak
            || !peak.is_normal()
            || range[0] >= range[1]
        {
            return None;
        }
        Some(WaveBand {
            domain: [lo, hi],
            range,
            period,
        })
    }

    pub(crate) fn wave_area(
        &self,
        other: Option<&Self>,
        lo: f64,
        hi: f64,
        absolute: bool,
    ) -> Option<f64> {
        let span = hi - lo;
        let extent = lo.abs().max(hi.abs());
        let parse = |p| Form::parse(p, extent, span);
        let mut form = parse(self)?;
        if let Some(reference) = other {
            form = form.combine(OpCode::Sub, parse(reference)?)?;
        }
        form.area(lo, hi, absolute)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compile;

    #[test]
    fn only_a_proven_repeating_wave_can_skip_sampling() {
        for text in [
            "x",
            "sin(x)",
            "sin(1024*pi*x*x)",
            "sin(1024*pi/x)",
            "sin(1024*pi*x)+cos(x)",
            "abs(sin(1024*pi*x))",
            "sin(1024*pi*x)/(x-0.5)",
            "sin(1024*pi*x)+1/0",
            "sin(1024*pi*x)+1e20-5e19-5e19",
            "sin(1024*pi*x+1e30)",
            "sin(1e12*x)",
            "sin(1e308*x*2/1e305)",
            "sin(1024*pi*x)*1e308*2",
            "sin(1024*pi*x)*0",
            "sin(512*pi*x)*x",
            "sin(512*pi*sin(2048*pi*x))",
        ] {
            let p = compile(text, AngleUnit::Rad).unwrap();
            assert_eq!(p.wave_area(None, 0., 1., true), None, "{text}");
        }
        let wave = compile("sin(1024*pi*x)", AngleUnit::Rad).unwrap();
        let line = compile("x", AngleUnit::Rad).unwrap();
        assert!(wave.wave_area(None, 0., 1., true).is_some());
        assert!(wave.wave_area(None, 0., 0.0625, true).is_none());
        assert!(wave.wave_area(Some(&line), 0., 1., true).is_none());
        assert!(wave.wave_area(Some(&wave), 0., 1., true).is_none());
    }
}

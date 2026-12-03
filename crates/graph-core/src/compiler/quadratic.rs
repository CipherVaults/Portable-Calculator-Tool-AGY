//! Recognize quadratic bytecode structurally. Fitting sampled values could
//! mistake an oscillatory function for a polynomial and lose contour branches.
use super::{CompiledProgram, OpCode};
type Poly = [f64; 6]; // 1, x, y, x², xy, y²
fn constant(value: f64) -> Poly {
    [value, 0., 0., 0., 0., 0.]
}
fn multiply(a: Poly, b: Poly) -> Option<Poly> {
    const POWERS: [(u8, u8); 6] = [(0, 0), (1, 0), (0, 1), (2, 0), (1, 1), (0, 2)];
    let mut out = [0.; 6];
    for (i, x) in a.iter().enumerate() {
        for (j, y) in b.iter().enumerate() {
            if *x == 0. || *y == 0. {
                continue;
            }
            let degree = (POWERS[i].0 + POWERS[j].0, POWERS[i].1 + POWERS[j].1);
            let k = POWERS.iter().position(|d| *d == degree)?;
            out[k] += x * y;
        }
    }
    Some(out)
}
impl CompiledProgram {
    pub(crate) fn quadratic(&self) -> Option<Poly> {
        use OpCode::*;
        let mut stack = Vec::new();
        for op in &self.ops {
            let p = match *op {
                PushConst(c) => constant(c),
                PushX => [0., 1., 0., 0., 0., 0.],
                PushY => [0., 0., 1., 0., 0., 0.],
                Neg => stack.pop().map(|a: Poly| a.map(|v| -v))?,
                Sq => {
                    let a = stack.pop()?;
                    multiply(a, a)?
                }
                Add | Sub | Mul | Div | Pow => {
                    let b: Poly = stack.pop()?;
                    let a: Poly = stack.pop()?;
                    match *op {
                        Add => std::array::from_fn(|i| a[i] + b[i]),
                        Sub => std::array::from_fn(|i| a[i] - b[i]),
                        Mul => multiply(a, b)?,
                        Div if b[1..].iter().all(|v| *v == 0.) && b[0] != 0. => a.map(|v| v / b[0]),
                        Pow if b == constant(2.) => multiply(a, a)?,
                        Pow if b == constant(1.) => a,
                        _ => return None,
                    }
                }
                _ => return None,
            };
            if !p.iter().all(|x| x.is_finite()) {
                return None;
            }
            stack.push(p);
        }
        stack.pop()
    }
}

//! Small matrices, vectors, polynomial roots and complex arithmetic at 34 decimal digits.
pub mod expression;
pub mod inequality;
mod quartic;

use calc_num::{AngleUnit, Dec, NumError};
use serde::{Deserialize, Serialize};

type Result<T> = core::result::Result<T, NumError>;
type Matrix = Vec<Vec<Dec>>;

fn domain(message: &str) -> NumError {
    NumError::Domain(message.to_owned())
}

#[derive(Clone, Copy, Serialize)]
pub struct Complex {
    pub re: Dec,
    pub im: Dec,
}

impl Complex {
    fn real(value: Dec) -> Self {
        Self {
            re: value,
            im: Dec::ZERO,
        }
    }

    fn mul(self, rhs: Self) -> Result<Self> {
        Ok(Self {
            re: self.re.mul(rhs.re)?.sub(self.im.mul(rhs.im)?)?,
            im: self.re.mul(rhs.im)?.add(self.im.mul(rhs.re)?)?,
        })
    }

    fn div(self, rhs: Self) -> Result<Self> {
        // Scale by the larger component before squaring.
        let scale = rhs.re.abs().max(rhs.im.abs());
        let x = rhs.re.div(scale)?;
        let y = rhs.im.div(scale)?;
        let den = x.mul(x)?.add(y.mul(y)?)?;
        let a = self.re.div(scale)?;
        let b = self.im.div(scale)?;
        Ok(Self {
            re: a.mul(x)?.add(b.mul(y)?)?.div(den)?,
            im: b.mul(x)?.sub(a.mul(y)?)?.div(den)?,
        })
    }

    fn arg(self, unit: AngleUnit) -> Result<Dec> {
        let half_turn = match unit {
            AngleUnit::Rad => Dec::PI,
            AngleUnit::Deg => Dec::from_i64(180),
            AngleUnit::Grad => Dec::from_i64(200),
        };
        if self.re.is_zero() && self.im.is_zero() {
            return Err(domain("The argument of zero is undefined."));
        }
        if self.re.is_zero() {
            return half_turn.mul(if self.im.is_negative() {
                Dec::HALF.neg()
            } else {
                Dec::HALF
            });
        }
        if self.im.abs() > self.re.abs() {
            let quarter = half_turn.mul(Dec::HALF)?;
            let offset = self.re.div(self.im)?.atan(unit)?;
            return (if self.im.is_negative() {
                quarter.neg()
            } else {
                quarter
            })
            .sub(offset);
        }
        let angle = self.im.div(self.re)?.atan(unit)?;
        if self.re.is_negative() {
            angle.add(if self.im.is_negative() {
                half_turn.neg()
            } else {
                half_turn
            })
        } else {
            Ok(angle)
        }
    }

    fn polar(radius: Dec, angle: Dec, unit: AngleUnit) -> Result<Self> {
        if radius.is_negative() {
            return Err(domain("Radius must be nonnegative."));
        }
        Ok(Self {
            re: radius.mul(angle.cos(unit)?)?,
            im: radius.mul(angle.sin(unit)?)?,
        })
    }

    fn pow(self, exponent: Self) -> Result<Self> {
        if exponent.im.is_zero() {
            if let Some(n) = exponent.re.to_i64_exact() {
                let mut base = if n < 0 {
                    Self::real(Dec::ONE).div(self)?
                } else {
                    self
                };
                let mut k = n.unsigned_abs();
                let mut product = Self::real(Dec::ONE);
                while k > 0 {
                    if k & 1 != 0 {
                        product = product.mul(base)?;
                    }
                    k >>= 1;
                    if k > 0 {
                        base = base.mul(base)?;
                    }
                }
                return Ok(product);
            }
        }
        if self.re.is_zero()
            && self.im.is_zero()
            && exponent.im.is_zero()
            && exponent.re.is_positive()
        {
            return Ok(Self::real(Dec::ZERO));
        }
        let log = Self {
            re: norm(&[self.re, self.im])?.ln()?,
            im: self.arg(AngleUnit::Rad)?,
        }
        .mul(exponent)?;
        Self::polar(log.re.exp()?, log.im, AngleUnit::Rad)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ComplexAction {
    Add,
    Sub,
    Mul,
    Div,
    Abs,
    Arg,
    Conj,
    Pow,
    Polar,
    ToPolar,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComplexRequest {
    action: ComplexAction,
    a: [Dec; 2],
    b: Option<[Dec; 2]>,
    #[serde(default)]
    angle_unit: AngleUnit,
}

#[derive(Serialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
pub enum ComplexOutput {
    Rectangular(Complex),
    Polar {
        r: Dec,
        theta: Option<Dec>,
        angle_unit: AngleUnit,
        phase_defined: bool,
    },
}
pub fn complex(req: ComplexRequest) -> Result<ComplexOutput> {
    if matches!(req.action, ComplexAction::ToPolar) {
        let r = norm(&req.a)?;
        let theta = if r.is_zero() {
            None
        } else {
            Some(
                Complex {
                    re: req.a[0],
                    im: req.a[1],
                }
                .arg(req.angle_unit)?,
            )
        };
        return Ok(ComplexOutput::Polar {
            r,
            theta,
            angle_unit: req.angle_unit,
            phase_defined: theta.is_some(),
        });
    }
    rectangular(req).map(ComplexOutput::Rectangular)
}
fn rectangular(req: ComplexRequest) -> Result<Complex> {
    use ComplexAction::*;
    let a = Complex {
        re: req.a[0],
        im: req.a[1],
    };
    match req.action {
        Abs => Ok(Complex::real(norm(&req.a)?)),
        Arg => Ok(Complex::real(a.arg(req.angle_unit)?)),
        Conj => Ok(Complex {
            re: a.re,
            im: a.im.neg(),
        }),
        Polar => Complex::polar(a.re, a.im, req.angle_unit),
        action => {
            let [re, im] = req
                .b
                .ok_or_else(|| domain("A second complex operand is required."))?;
            let b = Complex { re, im };
            match action {
                Add => Ok(Complex {
                    re: a.re.add(re)?,
                    im: a.im.add(im)?,
                }),
                Sub => Ok(Complex {
                    re: a.re.sub(re)?,
                    im: a.im.sub(im)?,
                }),
                Mul => a.mul(b),
                Div => a.div(b),
                Pow => a.pow(b),
                _ => Err(domain("Invalid binary complex operation.")),
            }
        }
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Value {
    Number(Dec),
    Matrix(Matrix),
    Vector(Vec<Dec>),
}

#[derive(Serialize)]
pub struct AlgebraResult {
    pub value: Value,
}

fn square(m: &Matrix) -> Result<usize> {
    let n = m.len();
    if !(2..=4).contains(&n) || m.iter().any(|row| row.len() != n) {
        return Err(domain(
            "Expected a square matrix of order two through four.",
        ));
    }
    Ok(n)
}

fn minor2(a: Dec, b: Dec, c: Dec, d: Dec) -> Result<Dec> {
    Dec::difference_of_products(a, d, b, c)
}

fn cofactor(m: &Matrix, i: usize, j: usize) -> Result<Dec> {
    // Called exclusively on a validated 2x2 or 3x3 matrix.
    if m.len() == 4 {
        let minor: Matrix = m
            .iter()
            .enumerate()
            .filter(|(r, _)| *r != i)
            .map(|(_, row)| {
                row.iter()
                    .enumerate()
                    .filter(|(c, _)| *c != j)
                    .map(|(_, &x)| x)
                    .collect()
            })
            .collect();
        let v = determinant(&minor)?;
        return Ok(if (i + j).is_multiple_of(2) {
            v
        } else {
            v.neg()
        });
    }
    let mut entries = m
        .iter()
        .enumerate()
        .filter(|(r, _)| *r != i)
        .flat_map(|(_, row)| {
            row.iter()
                .enumerate()
                .filter(|(c, _)| *c != j)
                .map(|(_, v)| *v)
        });
    let value = match (
        entries.next(),
        entries.next(),
        entries.next(),
        entries.next(),
    ) {
        (Some(a), None, None, None) => a,
        (Some(a), Some(b), Some(c), Some(d)) => minor2(a, b, c, d)?,
        _ => return Err(domain("Invalid matrix size.")),
    };
    Ok(if (i + j).is_multiple_of(2) {
        value
    } else {
        value.neg()
    })
}

fn determinant(m: &Matrix) -> Result<Dec> {
    if m.len() == 2 {
        return minor2(m[0][0], m[0][1], m[1][0], m[1][1]);
    }
    m[0].iter()
        .enumerate()
        .try_fold(Dec::ZERO, |sum, (j, v)| sum.add(v.mul(cofactor(m, 0, j)?)?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MatrixAction {
    Add,
    Sub,
    Mul,
    Det,
    Inverse,
    Transpose,
    Rref,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MatrixRequest {
    action: MatrixAction,
    a: Matrix,
    b: Option<Matrix>,
}

mod matrix;
pub use matrix::{classify_linear, matrix, LinearFamily, MatrixOutput};

fn norm(values: &[Dec]) -> Result<Dec> {
    let scale = values.iter().map(|v| v.abs()).max().unwrap_or(Dec::ZERO);
    if scale.is_zero() {
        return Ok(Dec::ZERO);
    }
    let sum = values.iter().try_fold(Dec::ZERO, |sum, v| {
        let x = v.div(scale)?;
        sum.add(x.mul(x)?)
    })?;
    scale.mul(sum.sqrt()?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VectorAction {
    Dot,
    Cross,
    Norm,
    Unit,
    Angle,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VectorRequest {
    action: VectorAction,
    a: Vec<Dec>,
    b: Option<Vec<Dec>>,
    #[serde(default)]
    angle_unit: AngleUnit,
}

pub fn vector(req: VectorRequest) -> Result<AlgebraResult> {
    use VectorAction::*;
    let a = req.a;
    if !(2..=3).contains(&a.len()) {
        return Err(domain("Expected two or three components."));
    }
    if matches!(req.action, Norm | Unit) {
        let length = norm(&a)?;
        let value = match req.action {
            Unit if length.is_zero() => return Err(domain("The zero vector has no direction.")),
            Unit => Value::Vector(a.iter().map(|x| x.div(length)).collect::<Result<_>>()?),
            _ => Value::Number(length),
        };
        return Ok(AlgebraResult { value });
    }
    let b = req
        .b
        .ok_or_else(|| domain("A second vector is required."))?;
    if b.len() != a.len() {
        return Err(domain("Vector dimensions must match."));
    }
    let value = match req.action {
        Dot => Value::Number((0..a.len()).try_fold(Dec::ZERO, |sum, k| sum.add(a[k].mul(b[k])?))?),
        Cross if a.len() == 2 => Value::Number(minor2(a[0], a[1], b[0], b[1])?),
        Cross => Value::Vector(
            (0..3)
                .map(|i| {
                    let j = (i + 1) % 3;
                    let k = (i + 2) % 3;
                    minor2(a[j], a[k], b[j], b[k])
                })
                .collect::<Result<_>>()?,
        ),
        Angle => {
            let (na, nb) = (norm(&a)?, norm(&b)?);
            let cosine = (0..a.len()).try_fold(Dec::ZERO, |sum, k| {
                sum.add(a[k].div(na)?.mul(b[k].div(nb)?)?)
            })?;
            Value::Number(cosine.clamp(Dec::NEG_ONE, Dec::ONE).acos(req.angle_unit)?)
        }
        Norm | Unit => return Err(domain("Unexpected vector action.")),
    };
    Ok(AlgebraResult { value })
}

/// Cramer's rule over a fixed-size decimal matrix retains exact integer cofactors.
pub fn linear(matrix: Matrix, rhs: Vec<Dec>) -> Result<Vec<Dec>> {
    let n = square(&matrix)?;
    if rhs.len() != n {
        return Err(domain("The right-hand side must match the matrix order."));
    }
    let d = determinant(&matrix)?;
    if d.is_zero() {
        return Err(domain("The system has no unique solution."));
    }
    (0..n)
        .map(|j| {
            let mut replaced = matrix.clone();
            for (row, b) in replaced.iter_mut().zip(&rhs) {
                row[j] = *b;
            }
            determinant(&replaced)?.div(d)
        })
        .collect()
}

fn quadratic(a: Dec, b: Dec, c: Dec) -> Result<Vec<Complex>> {
    let four = Dec::from_i64(4);
    let disc = Dec::difference_of_products(b, b, four.mul(a)?, c)?;
    let denominator = Dec::TWO.mul(a)?;
    if disc.is_negative() {
        let re = b.neg().div(denominator)?;
        let im = disc.neg().sqrt()?.div(denominator.abs())?;
        return Ok(vec![Complex { re, im }, Complex { re, im: im.neg() }]);
    }
    let d = disc.sqrt()?;
    let q = b
        .add(if b.is_negative() { d.neg() } else { d })?
        .mul(Dec::HALF.neg())?;
    if q.is_zero() {
        return Ok(vec![Complex::real(Dec::ZERO); 2]);
    }
    Ok(vec![Complex::real(q.div(a)?), Complex::real(c.div(q)?)])
}

/// Evaluate x*u + v without rounding a product before cancellation with v.
fn horner(x: Dec, u: Dec, v: Dec) -> Result<Dec> {
    Dec::difference_of_products(x, u, Dec::NEG_ONE, v)
}

fn cubic(a: Dec, b: Dec, c: Dec, d: Dec) -> Result<Vec<Complex>> {
    let three = Dec::from_i64(3);
    // A vanishing cubic discriminant identifies multiplicities before iterative
    // refinement. This form avoids dividing by three to compute the discriminant.
    let delta = Dec::difference_of_products(b, b, three.mul(a)?, c)?;
    let adjacent = Dec::difference_of_products(Dec::from_i64(9).mul(a)?, d, b, c)?;
    let last = Dec::difference_of_products(c, c, three.mul(b)?, d)?;
    if Dec::difference_of_products(adjacent, adjacent, Dec::from_i64(4).mul(delta)?, last)?
        .is_zero()
    {
        if delta.is_zero() {
            return Ok(vec![Complex::real(b.neg().div(three.mul(a)?)?); 3]);
        }
        let repeated = adjacent.div(Dec::TWO.mul(delta)?)?;
        let simple = if repeated.is_zero() {
            b.neg().div(a)?
        } else {
            d.neg().div(a)?.div(repeated)?.div(repeated)?
        };
        return Ok(vec![
            Complex::real(simple),
            Complex::real(repeated),
            Complex::real(repeated),
        ]);
    }

    // On the appropriate side of the inflection point there is a single
    // sign-changing outer root. Use its bracket to safeguard Newton iteration,
    // then recover the remaining pair from the less cancellation-prone Vieta relation.
    let bn = b.div(a)?;
    let cn = c.div(a)?;
    let dn = d.div(a)?;
    let pivot = bn.neg().div(three)?;
    let evaluate = |x: Dec| horner(x, horner(x, x.add(bn)?, cn)?, dn);
    let y = evaluate(pivot)?;
    let root = if y.is_zero() {
        pivot
    } else {
        let radius = Dec::TWO.mul(bn.abs().max(cn.abs().sqrt()?).max(dn.abs().cbrt()?))?;
        let (mut lo, mut hi) = if y.is_negative() {
            (pivot, radius)
        } else {
            (radius.neg(), pivot)
        };
        if lo < Dec::ZERO && hi > Dec::ZERO {
            if dn.is_negative() {
                lo = Dec::ZERO;
            } else {
                hi = Dec::ZERO;
            }
        }
        let mut x = if evaluate(lo)?.abs() < evaluate(hi)?.abs() {
            lo
        } else {
            hi
        };
        for _ in 0..192 {
            let value = evaluate(x)?;
            if value.is_zero() {
                break;
            }
            if value.is_negative() {
                lo = x;
            } else {
                hi = x;
            }
            let slope = horner(x, three.mul(x)?.add(Dec::TWO.mul(bn)?)?, cn)?;
            let newton = if slope.is_zero() {
                None
            } else {
                value.div(slope).and_then(|step| x.sub(step)).ok()
            };
            if newton == Some(x) {
                break;
            }
            let next = match newton {
                Some(n) if n > lo && n < hi => n,
                _ => lo.mul(Dec::HALF)?.add(hi.mul(Dec::HALF)?)?,
            };
            if next == x || next == lo || next == hi {
                break;
            }
            x = next;
        }
        x
    };
    let scale = horner(
        root.abs(),
        horner(root.abs(), root.abs().add(bn.abs())?, cn.abs())?,
        dn.abs(),
    )?;
    if root.is_zero() || evaluate(root)?.abs().div(scale)? > Dec::from_parts(false, 1, -29)? {
        return Err(domain(
            "The cubic root could not be resolved at working precision.",
        ));
    }
    let constant = d.neg().div(root)?;
    let linear = if b.is_negative() == a.mul(root)?.is_negative() {
        horner(a, root, b)?
    } else {
        // In (x-r)(a*x^2+B*x+C), c=C-rB.
        let by_sum = horner(a, root, b)?;
        let by_product = constant.sub(c)?.div(root)?;
        if by_sum.abs() >= b.abs().max(a.mul(root)?.abs()).mul(Dec::HALF)? {
            by_sum
        } else {
            by_product
        }
    };
    let mut roots = quadratic(a, linear, constant)?;
    roots.push(Complex::real(root));
    Ok(roots)
}

pub fn polynomial(coeffs: &[Dec]) -> Result<Vec<Complex>> {
    let Some(&lead) = coeffs.first() else {
        return Err(domain("Missing polynomial coefficients."));
    };
    if lead.is_zero() {
        return Err(domain("Leading coefficient must be nonzero."));
    }
    let mut roots = match *coeffs {
        [a, b, c] => quadratic(a, b, c)?,
        [a, b, c, d] if d.is_zero() => {
            let mut r = quadratic(a, b, c)?;
            r.push(Complex::real(Dec::ZERO));
            r
        }
        [a, b, c, d] => cubic(a, b, c, d)?,
        [a, b, c, d, e] => quartic::roots(a, b, c, d, e)?,
        _ => {
            return Err(domain(
                "Expected three through five polynomial coefficients.",
            ))
        }
    };
    roots.sort_by_key(|z| (z.re, z.im));
    Ok(roots)
}

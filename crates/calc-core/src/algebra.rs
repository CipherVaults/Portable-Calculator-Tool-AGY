//! Small matrices, vectors, polynomial roots and complex arithmetic at 34 decimal digits.
pub mod expression;
pub mod inequality;
mod poly;
pub mod positive;
mod quartic;
pub mod solver;
mod wide;

use crate::assurance::Assurance;
use crate::fraction::Fraction;
use calc_num::{AngleUnit, Dec, NumError};
use serde::{Deserialize, Serialize};

type Result<T> = core::result::Result<T, NumError>;
type Matrix = Vec<Vec<Dec>>;

fn domain(message: &str) -> NumError {
    NumError::Domain(message.to_owned())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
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
            re: Dec::dot_product(&[self.re, self.im.neg()], &[rhs.re, rhs.im])?,
            im: Dec::dot_product(&[self.re, self.im], &[rhs.im, rhs.re])?,
        })
    }

    fn div(self, rhs: Self) -> Result<Self> {
        if rhs.im.is_zero() {
            return Ok(Self {
                re: self.re.div(rhs.re)?,
                im: self.im.div(rhs.re)?,
            });
        }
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

    pub(crate) fn arg(self, unit: AngleUnit) -> Result<Dec> {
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
        // Next to a quarter or half turn, an angle below the decimal range adds nothing.
        let slope = |a: Dec, b: Dec| match a.div(b) {
            Err(NumError::Underflow) => Ok(Dec::ZERO),
            slope => slope,
        };
        if self.im.abs() > self.re.abs() {
            let quarter = half_turn.mul(Dec::HALF)?;
            let offset = slope(self.re, self.im)?.atan(unit)?;
            return (if self.im.is_negative() {
                quarter.neg()
            } else {
                quarter
            })
            .sub(offset);
        }
        if self.re.is_negative() {
            let angle = slope(self.im, self.re)?.atan(unit)?;
            angle.add(if self.im.is_negative() {
                half_turn.neg()
            } else {
                half_turn
            })
        } else {
            self.im.div(self.re)?.atan(unit)
        }
    }

    pub(crate) fn polar(radius: Dec, angle: Dec, unit: AngleUnit) -> Result<Self> {
        if radius.is_negative() {
            return Err(domain("Radius must be nonnegative."));
        }
        Ok(Self {
            re: radius.mul(angle.cos(unit)?)?,
            im: radius.mul(angle.sin(unit)?)?,
        })
    }

    pub(super) fn sqrt(self) -> Result<Self> {
        if self.im.is_zero() {
            let magnitude = self.re.abs().sqrt()?;
            return Ok(if self.re.is_negative() {
                Self {
                    re: Dec::ZERO,
                    im: magnitude,
                }
            } else {
                Self::real(magnitude)
            });
        }
        // Compute the larger component first to avoid cancellation near the negative real axis.
        let r = norm(&[self.re, self.im])?;
        let large = r
            .mul(Dec::HALF)?
            .add(self.re.abs().mul(Dec::HALF)?)?
            .sqrt()?;
        let small = self.im.abs().div(large)?.mul(Dec::HALF)?;
        let (re, im) = if self.re.is_negative() {
            (small, large)
        } else {
            (large, small)
        };
        Ok(Self {
            re,
            im: if self.im.is_negative() { im.neg() } else { im },
        })
    }

    fn pow_int(self, n: i64) -> Result<Self> {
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
        Ok(product)
    }

    fn pow(self, exponent: Self) -> Result<Self> {
        if exponent.im.is_zero() {
            if let Some(n) = exponent.re.to_i64_exact() {
                return self.pow_int(n);
            }
            // Exact half-integer powers (e.g. (-1)^(1/2) == i, (-1)^(-1/2) == -i) avoid
            // cos(pi/2) 1-ULP residue from polar exp(0.5 * ln(z)).
            if exponent.re == Dec::HALF {
                return self.sqrt();
            }
            if exponent.re == Dec::HALF.neg() {
                return Self::real(Dec::ONE).div(self.sqrt()?);
            }
            if let Some(twice) = exponent.re.mul(Dec::TWO).ok().and_then(Dec::to_i64_exact) {
                if (twice & 1) != 0 && twice.unsigned_abs() <= 1024 {
                    return self.sqrt()?.pow_int(twice);
                }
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
    Complex([Dec; 2]),
    ComplexMatrix(Vec<Vec<[Dec; 2]>>),
}

#[derive(Serialize)]
pub struct AlgebraResult {
    pub value: Value,
    #[serde(flatten)]
    pub assurance: Assurance,
}

fn square(m: &Matrix) -> Result<usize> {
    let n = m.len();
    if !(1..=16).contains(&n) || m.iter().any(|row| row.len() != n) {
        return Err(domain(
            "Expected a square matrix of order one through sixteen.",
        ));
    }
    Ok(n)
}

fn minor2(a: Dec, b: Dec, c: Dec, d: Dec) -> Result<Dec> {
    Dec::difference_of_products(a, d, b, c)
}

fn fraction_to_dec(f: Fraction) -> Result<Dec> {
    let num = Dec::from_parts(f.num < 0, f.num.unsigned_abs(), 0)?;
    let den = Dec::from_parts(false, f.den.unsigned_abs(), 0)?;
    num.div(den)
}

fn det_exact_fraction(m: &Matrix) -> Option<Fraction> {
    let n = m.len();
    let mut a: Vec<Vec<Fraction>> = m
        .iter()
        .map(|row| {
            row.iter()
                .map(|v| Fraction::literal(&v.to_canonical_string()))
                .collect::<Option<Vec<_>>>()
        })
        .collect::<Option<Vec<_>>>()?;
    let mut det = Fraction { num: 1, den: 1 };
    let mut neg = false;
    for k in 0..n {
        let Some(pivot) = (k..n).find(|&i| a[i][k].num != 0) else {
            return Some(Fraction { num: 0, den: 1 });
        };
        if pivot != k {
            a.swap(k, pivot);
            neg = !neg;
        }
        let piv = a[k][k];
        det = det.mul(piv)?;
        let inv_piv = Fraction::new(piv.den, piv.num)?;
        let piv_row = a[k].clone();
        for row in a.iter_mut().skip(k + 1) {
            if row[k].num == 0 {
                continue;
            }
            let factor = row[k].mul(inv_piv)?;
            let neg_factor = Fraction {
                num: factor.num.checked_neg()?,
                den: factor.den,
            };
            for (cell, &p) in row[(k + 1)..n].iter_mut().zip(&piv_row[(k + 1)..n]) {
                let prod = p.mul(neg_factor)?;
                *cell = cell.add(prod)?;
            }
        }
    }
    if neg {
        det.num = det.num.checked_neg()?;
    }
    Some(det)
}

fn determinant(m: &Matrix) -> Result<Dec> {
    let n = m.len();
    if n == 1 {
        return Ok(m[0][0]);
    }
    if n == 2 {
        return minor2(m[0][0], m[0][1], m[1][0], m[1][1]);
    }
    if let Some(f) = det_exact_fraction(m) {
        return fraction_to_dec(f);
    }
    // Scaled partial-pivoting LU elimination in 34-digit Dec with fused multiply-subtract.
    let mut u = m.clone();
    let mut scales = Vec::with_capacity(n);
    for row in &u {
        let s = row.iter().map(|v| v.abs()).max().unwrap_or(Dec::ZERO);
        if s.is_zero() {
            return Ok(Dec::ZERO);
        }
        scales.push(s);
    }
    let mut neg = false;
    for k in 0..n {
        let mut pivot_row = k;
        let mut best_ratio = Dec::ZERO;
        for i in k..n {
            let ratio = u[i][k].abs().div(scales[i])?;
            if ratio > best_ratio {
                best_ratio = ratio;
                pivot_row = i;
            }
        }
        if u[pivot_row][k].is_zero() {
            return Ok(Dec::ZERO);
        }
        if pivot_row != k {
            u.swap(k, pivot_row);
            scales.swap(k, pivot_row);
            neg = !neg;
        }
        let piv = u[k][k];
        let piv_row = u[k].clone();
        for row in u.iter_mut().skip(k + 1) {
            if row[k].is_zero() {
                continue;
            }
            let factor = row[k].div(piv)?;
            for (cell, &p) in row[(k + 1)..n].iter_mut().zip(&piv_row[(k + 1)..n]) {
                *cell = Dec::difference_of_products(*cell, Dec::ONE, factor, p)?;
            }
        }
    }
    // Multiply diagonal entries pairing largest and smallest magnitudes to avoid avoidable intermediate overflow.
    let mut diag: Vec<Dec> = (0..n).map(|i| u[i][i]).collect();
    diag.sort_by_key(|v| v.abs());
    let mut det = Dec::ONE;
    let mut lo = 0usize;
    let mut hi = n;
    while lo < hi {
        hi -= 1;
        det = det.mul(diag[hi])?;
        if lo < hi {
            det = det.mul(diag[lo])?;
            lo += 1;
        }
    }
    Ok(if neg { det.neg() } else { det })
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MatrixAction {
    #[default]
    Add,
    Sub,
    Mul,
    Det,
    Inverse,
    Transpose,
    Rref,
    Scale,
    Pow,
    Abs,
    Identity,
    RowSwap,
    RowScale,
    RowAdd,
    Augment,
    Eigen,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MatrixRequest {
    pub action: MatrixAction,
    #[serde(default)]
    pub a: Matrix,
    pub b: Option<Matrix>,
    #[serde(default)]
    pub scalar: Option<Dec>,
    #[serde(default)]
    pub scalar_complex: Option<[Dec; 2]>,
    #[serde(default)]
    pub exponent: Option<i32>,
    #[serde(default)]
    pub size: Option<usize>,
    #[serde(default)]
    pub row_a: Option<usize>,
    #[serde(default)]
    pub row_b: Option<usize>,
    #[serde(default)]
    pub a_complex: Option<Vec<Vec<[Dec; 2]>>>,
    #[serde(default)]
    pub b_complex: Option<Vec<Vec<[Dec; 2]>>>,
}

mod matrix;
pub use matrix::{classify_linear, linear_with_diagnostics, matrix, LinearFamily, MatrixOutput};

pub(crate) fn norm(values: &[Dec]) -> Result<Dec> {
    let scale = values.iter().map(|v| v.abs()).max().unwrap_or(Dec::ZERO);
    if scale.is_zero() {
        return Ok(Dec::ZERO);
    }
    let scaled = values
        .iter()
        .map(|x| match x.div(scale) {
            // This term is smaller than 1e-9999 relative to the largest component.
            // Its square cannot affect a 63-digit accumulation that includes one.
            Err(NumError::Underflow) => Ok(Dec::ZERO),
            result => result,
        })
        .collect::<Result<Vec<_>>>()?;
    scale.mul(Dec::dot_product(&scaled, &scaled)?.sqrt()?)
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum VectorAction {
    #[default]
    Dot,
    Cross,
    Norm,
    Unit,
    Angle,
    Add,
    Sub,
    Scale,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VectorRequest {
    pub action: VectorAction,
    pub a: Vec<Dec>,
    pub b: Option<Vec<Dec>>,
    #[serde(default)]
    pub angle_unit: AngleUnit,
    #[serde(default)]
    pub scalar: Option<Dec>,
}

fn normalized(a: &[Dec]) -> Result<Vec<Dec>> {
    let scale = a.iter().map(|x| x.abs()).max().unwrap_or(Dec::ZERO);
    if scale.is_zero() {
        return Err(domain("The zero vector has no direction."));
    }
    // Normalize the scaled vector, even when its original length exceeds Decimal34 range.
    let scaled: Vec<_> = a.iter().map(|x| x.div(scale)).collect::<Result<_>>()?;
    let length = Dec::dot_product(&scaled, &scaled)?.sqrt()?;
    scaled.into_iter().map(|v| v.div(length)).collect()
}

pub fn vector(req: VectorRequest) -> Result<AlgebraResult> {
    use VectorAction::*;
    let a = &req.a;
    if !(1..=16).contains(&a.len()) {
        return Err(domain("Expected one through sixteen components."));
    }
    let result = |value, method| {
        Ok(AlgebraResult {
            value,
            assurance: Assurance::decimal(
                method,
                "Real vectors of matching length, one through sixteen components.",
            ),
        })
    };
    match req.action {
        Norm => return result(Value::Number(norm(a)?), "scaled_norm"),
        Unit => return result(Value::Vector(normalized(a)?), "scaled_unit_vector"),
        Scale => {
            let scalar = req
                .scalar
                .ok_or_else(|| domain("A vector scale factor is required."))?;
            return result(
                Value::Vector(a.iter().map(|x| x.mul(scalar)).collect::<Result<_>>()?),
                "vector_scale",
            );
        }
        _ => {}
    }
    let b = req
        .b
        .as_ref()
        .filter(|b| b.len() == a.len())
        .ok_or_else(|| domain("Supply a second vector of matching length."))?;
    match req.action {
        Dot => result(Value::Number(Dec::dot_product(a, b)?), "wide_dot_product"),
        Add | Sub => {
            let v = a
                .iter()
                .zip(b)
                .map(|(x, y)| {
                    if req.action == Add {
                        x.add(*y)
                    } else {
                        x.sub(*y)
                    }
                })
                .collect::<Result<_>>()?;
            result(Value::Vector(v), "component_arithmetic")
        }
        Cross => {
            let v = match a.len() {
                2 => vec![Dec::ZERO, Dec::ZERO, minor2(a[0], a[1], b[0], b[1])?],
                3 => (0..3)
                    .map(|i| {
                        let j = (i + 1) % 3;
                        let k = (i + 2) % 3;
                        minor2(a[j], a[k], b[j], b[k])
                    })
                    .collect::<Result<_>>()?,
                _ => return Err(domain("Cross product requires two or three components.")),
            };
            result(Value::Vector(v), "cross_product")
        }
        Angle => {
            let u = normalized(a)?;
            let v = normalized(b)?;
            let diff: Vec<_> = u
                .iter()
                .zip(&v)
                .map(|(x, y)| x.sub(*y))
                .collect::<Result<_>>()?;
            let sum: Vec<_> = u
                .iter()
                .zip(&v)
                .map(|(x, y)| x.add(*y))
                .collect::<Result<_>>()?;
            let angle =
                Dec::doubled_first_quadrant_angle(norm(&diff)?, norm(&sum)?, req.angle_unit)?;
            result(Value::Number(angle), "normalized_half_angle")
        }
        _ => Err(domain("Invalid binary vector operation.")),
    }
}

fn solve_linear_exact_fraction(matrix: &Matrix, rhs: &[Dec]) -> Option<Result<Vec<Dec>>> {
    let n = matrix.len();
    let mut aug: Vec<Vec<Fraction>> = matrix
        .iter()
        .zip(rhs)
        .map(|(row, b)| {
            let mut r = Vec::with_capacity(n + 1);
            for v in row {
                r.push(Fraction::literal(&v.to_canonical_string())?);
            }
            r.push(Fraction::literal(&b.to_canonical_string())?);
            Some(r)
        })
        .collect::<Option<Vec<_>>>()?;

    for k in 0..n {
        let Some(pivot) = (k..n).find(|&i| aug[i][k].num != 0) else {
            return Some(Err(domain("The system has no unique solution.")));
        };
        aug.swap(k, pivot);
        let inv = Fraction::new(aug[k][k].den, aug[k][k].num)?;
        for x in &mut aug[k][k..=n] {
            *x = x.mul(inv)?;
        }
        let piv_row = aug[k].clone();
        for (i, row) in aug.iter_mut().enumerate() {
            if i == k || row[k].num == 0 {
                continue;
            }
            let neg_f = Fraction {
                num: row[k].num.checked_neg()?,
                den: row[k].den,
            };
            for j in k..=n {
                let prod = piv_row[j].mul(neg_f)?;
                row[j] = row[j].add(prod)?;
            }
        }
    }
    let out = aug
        .iter()
        .map(|row| fraction_to_dec(row[n]))
        .collect::<Result<Vec<_>>>();
    Some(out)
}

fn solve_linear_pivoted_dec(matrix: &Matrix, rhs: &[Dec]) -> Result<Vec<Dec>> {
    let n = matrix.len();
    let mut aug: Vec<Vec<Dec>> = matrix
        .iter()
        .zip(rhs)
        .map(|(row, b)| {
            let mut r = Vec::with_capacity(n + 1);
            r.extend_from_slice(row);
            r.push(*b);
            r
        })
        .collect();
    let mut scales = Vec::with_capacity(n);
    for row in matrix {
        let s = row.iter().map(|v| v.abs()).max().unwrap_or(Dec::ZERO);
        if s.is_zero() {
            return Err(domain("The system has no unique solution."));
        }
        scales.push(s);
    }
    for k in 0..n {
        let mut pivot_row = k;
        let mut best_ratio = Dec::ZERO;
        for i in k..n {
            let ratio = aug[i][k].abs().div(scales[i])?;
            if ratio > best_ratio {
                best_ratio = ratio;
                pivot_row = i;
            }
        }
        if aug[pivot_row][k].is_zero() {
            return Err(domain("The system has no unique solution."));
        }
        if pivot_row != k {
            aug.swap(k, pivot_row);
            scales.swap(k, pivot_row);
        }
        let piv = aug[k][k];
        let piv_row = aug[k].clone();
        for row in aug.iter_mut().skip(k + 1) {
            if row[k].is_zero() {
                continue;
            }
            let factor = row[k].div(piv)?;
            row[k] = Dec::ZERO;
            for (cell, &p) in row[(k + 1)..=n].iter_mut().zip(&piv_row[(k + 1)..=n]) {
                *cell = Dec::difference_of_products(*cell, Dec::ONE, factor, p)?;
            }
        }
    }
    let mut x = vec![Dec::ZERO; n];
    for i in (0..n).rev() {
        let mut acc = aug[i][n];
        for j in (i + 1)..n {
            acc = Dec::difference_of_products(acc, Dec::ONE, aug[i][j], x[j])?;
        }
        x[i] = acc.div(aug[i][i])?;
    }
    Ok(x)
}

/// Solve `matrix * x = rhs` for square orders `1..=16` (exact rational Gauss-Jordan fast-path
/// with scaled partial-pivoting 34-digit `Dec` LU elimination fallback).
pub fn linear(matrix: Matrix, rhs: Vec<Dec>) -> Result<Vec<Dec>> {
    let n = square(&matrix)?;
    if rhs.len() != n {
        return Err(domain("The right-hand side must match the matrix order."));
    }
    if n == 1 {
        if matrix[0][0].is_zero() {
            return Err(domain("The system has no unique solution."));
        }
        return Ok(vec![rhs[0].div(matrix[0][0])?]);
    }
    if let Some(res) = solve_linear_exact_fraction(&matrix, &rhs) {
        return res;
    }
    solve_linear_pivoted_dec(&matrix, &rhs)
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
        [_, _, _, _, _, _] | [_, _, _, _, _, _, _] => poly::roots(coeffs)?,
        _ => {
            return Err(domain(
                "Expected three through seven polynomial coefficients.",
            ))
        }
    };
    roots.sort_by_key(|z| (z.re, z.im));
    Ok(roots)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }

    #[test]
    fn num05_num06_stable_vector_angle_and_3d_cross_for_2d() {
        // NUM-05: angle([1, 0], [1, 1e-20]) in radians stays ~1e-20, never collapses to 0
        let res = vector(VectorRequest {
            action: VectorAction::Angle,
            a: vec![d("1"), d("0")],
            b: Some(vec![d("1"), d("1e-20")]),
            angle_unit: AngleUnit::Rad,
            scalar: None,
        })
        .unwrap();
        let Value::Number(ang) = res.value else {
            panic!("expected scalar angle");
        };
        assert_eq!(ang, d("1e-20"));

        // Nearly antiparallel & highly scaled vectors
        let anti = vector(VectorRequest {
            action: VectorAction::Angle,
            a: vec![d("1e5000"), d("0")],
            b: Some(vec![d("-1e-5000"), d("1e-5020")]),
            angle_unit: AngleUnit::Rad,
            scalar: None,
        })
        .unwrap();
        let Value::Number(anti_ang) = anti.value else {
            panic!("expected scalar angle");
        };
        assert!(
            anti_ang
                .sub(Dec::PI.sub(d("1e-20")).unwrap())
                .unwrap()
                .abs()
                <= d("1e-32")
        );

        // 3D tiny angle
        let res3 = vector(VectorRequest {
            action: VectorAction::Angle,
            a: vec![d("1"), d("0"), d("0")],
            b: Some(vec![d("1"), d("1e-20"), d("0")]),
            angle_unit: AngleUnit::Rad,
            scalar: None,
        })
        .unwrap();
        let Value::Number(ang3) = res3.value else {
            panic!("expected scalar angle");
        };
        assert_eq!(ang3, d("1e-20"));

        // Zero vector remains undefined
        assert!(vector(VectorRequest {
            action: VectorAction::Angle,
            a: vec![d("0"), d("0")],
            b: Some(vec![d("1"), d("0")]),
            angle_unit: AngleUnit::Rad,
            scalar: None,
        })
        .is_err());

        // NUM-06: 2D cross([1, 2], [3, 4]) returns 3-component vector [0, 0, -2]
        let cross2 = vector(VectorRequest {
            action: VectorAction::Cross,
            a: vec![d("1"), d("2")],
            b: Some(vec![d("3"), d("4")]),
            angle_unit: AngleUnit::Rad,
            scalar: None,
        })
        .unwrap();
        let Value::Vector(v) = cross2.value else {
            panic!("expected 3-component vector from 2D cross");
        };
        assert_eq!(v, vec![d("0"), d("0"), d("-2")]);
    }

    #[test]
    fn num07_matrix_1x1_and_linear_2_through_6() {
        // 1x1 determinant & inverse
        let det1 = matrix(MatrixRequest {
            action: MatrixAction::Det,
            a: vec![vec![d("5")]],
            b: None,
            ..MatrixRequest::default()
        })
        .unwrap();
        let MatrixOutput::Scalar(AlgebraResult {
            value: Value::Number(v),
            ..
        }) = det1
        else {
            panic!("expected scalar det");
        };
        assert_eq!(v, d("5"));

        let inv1 = matrix(MatrixRequest {
            action: MatrixAction::Inverse,
            a: vec![vec![d("4")]],
            b: None,
            ..MatrixRequest::default()
        })
        .unwrap();
        let MatrixOutput::Scalar(AlgebraResult {
            value: Value::Matrix(inv),
            ..
        }) = inv1
        else {
            panic!("expected 1x1 inverse matrix");
        };
        assert_eq!(inv, vec![vec![d("0.25")]]);

        // Singular 1x1 rejected
        assert!(matrix(MatrixRequest {
            action: MatrixAction::Inverse,
            a: vec![vec![d("0")]],
            b: None,
            ..MatrixRequest::default()
        })
        .is_err());

        // Extreme-scale diagonal inverse succeeds without det overflow
        let inv_big = matrix(MatrixRequest {
            action: MatrixAction::Inverse,
            a: vec![vec![d("1e5000"), d("0")], vec![d("0"), d("1e5000")]],
            b: None,
            ..MatrixRequest::default()
        })
        .unwrap();
        let MatrixOutput::Scalar(AlgebraResult {
            value: Value::Matrix(m_big),
            ..
        }) = inv_big
        else {
            panic!("expected 2x2 inverse");
        };
        assert_eq!(m_big[0][0], d("1e-5000"));
        assert_eq!(m_big[1][1], d("1e-5000"));

        // 5x5 and 6x6 simultaneous linear systems
        let a6 = vec![
            vec![d("2"), d("1"), d("0"), d("0"), d("0"), d("1")],
            vec![d("1"), d("3"), d("1"), d("0"), d("0"), d("0")],
            vec![d("0"), d("1"), d("4"), d("1"), d("0"), d("0")],
            vec![d("0"), d("0"), d("1"), d("5"), d("1"), d("0")],
            vec![d("0"), d("0"), d("0"), d("1"), d("6"), d("1")],
            vec![d("1"), d("0"), d("0"), d("0"), d("1"), d("7")],
        ];
        let expected_x = vec![d("1"), d("2"), d("3"), d("4"), d("5"), d("6")];
        let rhs6: Vec<Dec> = a6
            .iter()
            .map(|row| {
                row.iter()
                    .zip(&expected_x)
                    .fold(Dec::ZERO, |s, (a, x)| s.add(a.mul(*x).unwrap()).unwrap())
            })
            .collect();
        let solved6 = linear(a6, rhs6).unwrap();
        assert_eq!(solved6, expected_x);

        // 5x5 system with non-integer decimal solution
        let a5 = vec![
            vec![d("1"), d("2"), d("0"), d("0"), d("0")],
            vec![d("0"), d("1"), d("2"), d("0"), d("0")],
            vec![d("0"), d("0"), d("1"), d("2"), d("0")],
            vec![d("0"), d("0"), d("0"), d("1"), d("2")],
            vec![d("2"), d("0"), d("0"), d("0"), d("1")],
        ];
        let rhs5 = vec![d("3"), d("4"), d("5"), d("6"), d("7")];
        let x5 = linear(a5.clone(), rhs5.clone()).unwrap();
        for (row, &b) in a5.iter().zip(&rhs5) {
            let dot = row
                .iter()
                .zip(&x5)
                .fold(Dec::ZERO, |s, (a, x)| s.add(a.mul(*x).unwrap()).unwrap());
            assert!(dot.sub(b).unwrap().abs() <= d("1e-32"));
        }
    }

    #[test]
    fn num09_polynomial_degree_5_and_6_real_repeated_and_complex() {
        let check_poly = |coeffs: &[Dec], roots: &[Complex], tol: Dec| {
            assert_eq!(roots.len(), coeffs.len() - 1);
            for &z in roots {
                let mut val = Complex::real(coeffs[0]);
                for &c in coeffs.iter().skip(1) {
                    val = val.mul(z).unwrap();
                    val.re = val.re.add(c).unwrap();
                }
                assert!(
                    val.re.abs().max(val.im.abs()) <= tol,
                    "residual too large for root ({}, {}): ({}, {})",
                    z.re,
                    z.im,
                    val.re,
                    val.im
                );
            }
        };

        // Degree 5 real distinct: (x-1)(x-2)(x-3)(x-4)(x-5) = x^5 - 15x^4 + 85x^3 - 225x^2 + 274x - 120
        let p5 = [d("1"), d("-15"), d("85"), d("-225"), d("274"), d("-120")];
        let r5 = polynomial(&p5).unwrap();
        check_poly(&p5, &r5, d("1e-28"));
        let reals5: Vec<Dec> = r5
            .iter()
            .map(|z| {
                assert!(z.im.is_zero());
                z.re
            })
            .collect();
        for (got, want) in reals5.iter().zip([d("1"), d("2"), d("3"), d("4"), d("5")]) {
            assert!(got.sub(want).unwrap().abs() <= d("1e-30"));
        }

        // Degree 5 repeated real: (x - 2)^5 = x^5 - 10x^4 + 40x^3 - 80x^2 + 80x - 32
        let p5_rep = [d("1"), d("-10"), d("40"), d("-80"), d("80"), d("-32")];
        let r5_rep = polynomial(&p5_rep).unwrap();
        check_poly(&p5_rep, &r5_rep, d("1e-30"));
        for z in &r5_rep {
            assert_eq!(z.re, d("2"));
            assert_eq!(z.im, d("0"));
        }

        // Degree 5 non-solvable Bring radical: x^5 - x - 1 = 0 (1 real + 2 complex conjugate pairs)
        let bring = [d("1"), d("0"), d("0"), d("0"), d("-1"), d("-1")];
        let r_bring = polynomial(&bring).unwrap();
        check_poly(&bring, &r_bring, d("1e-30"));
        assert_eq!(r_bring.iter().filter(|z| z.im.is_zero()).count(), 1);
        assert_eq!(r_bring.iter().filter(|z| !z.im.is_zero()).count(), 4);

        // Degree 6 real distinct: (x-1)(x-2)(x-3)(x-4)(x-5)(x-6)
        let p6 = [
            d("1"),
            d("-21"),
            d("175"),
            d("-735"),
            d("1624"),
            d("-1764"),
            d("720"),
        ];
        let r6 = polynomial(&p6).unwrap();
        check_poly(&p6, &r6, d("1e-26"));
        for (got, want) in r6
            .iter()
            .zip([d("1"), d("2"), d("3"), d("4"), d("5"), d("6")])
        {
            assert!(got.im.is_zero());
            assert!(got.re.sub(want).unwrap().abs() <= d("1e-28"));
        }

        // Degree 6 repeated complex conjugate pairs: (x^2 + 1)^3 = x^6 + 3x^4 + 3x^2 + 1
        let p6_cplx = [d("1"), d("0"), d("3"), d("0"), d("3"), d("0"), d("1")];
        let r6_cplx = polynomial(&p6_cplx).unwrap();
        check_poly(&p6_cplx, &r6_cplx, d("1e-30"));
        assert_eq!(
            r6_cplx
                .iter()
                .filter(|z| z.re.is_zero() && z.im == d("1"))
                .count(),
            3
        );
        assert_eq!(
            r6_cplx
                .iter()
                .filter(|z| z.re.is_zero() && z.im == d("-1"))
                .count(),
            3
        );

        // Degree 6 non-even mixed complex & real: (x^2 + 2x + 2)(x^2 - 2x + 5)(x - 1)(x + 3)
        // (x^2+2x+2)(x^2-2x+5) = x^4 + 3x^2 + 6x + 10; (x-1)(x+3) = x^2 + 2x - 3
        // Product = x^6 + 2x^5 + 0x^4 + 12x^3 + 13x^2 + 2x - 30
        let p6_mix = [d("1"), d("2"), d("0"), d("12"), d("13"), d("2"), d("-30")];
        let r6_mix = polynomial(&p6_mix).unwrap();
        check_poly(&p6_mix, &r6_mix, d("1e-28"));
        assert_eq!(r6_mix.iter().filter(|z| z.im.is_zero()).count(), 2);
        assert_eq!(r6_mix.iter().filter(|z| !z.im.is_zero()).count(), 4);
    }

    #[test]
    fn complex_half_power_is_exact_i() {
        let z = Complex::real(d("-1"))
            .pow(Complex::real(Dec::HALF))
            .unwrap();
        assert_eq!(z.re, Dec::ZERO);
        assert_eq!(z.im, Dec::ONE);
        let out = expression::evaluate(expression::Request {
            expression: "(-1)^(1/2)".to_string(),
            ans: None,
            bindings: Default::default(),
            exact: None,
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        assert_eq!(out.value, "i");
    }
}

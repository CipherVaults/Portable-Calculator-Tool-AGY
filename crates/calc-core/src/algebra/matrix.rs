use super::*;
use crate::fraction::Fraction;
mod eigen;

type ComplexMatrix = Vec<Vec<Complex>>;
type RationalMatrix = Vec<Vec<Fraction>>;
const MATRIX_DOMAIN: &str = "Rectangular matrices, one through sixteen rows and columns.";

#[derive(Serialize)]
#[serde(untagged)]
pub enum MatrixOutput {
    Scalar(AlgebraResult),
    // The assurance (including the residual) still describes value. The
    // extra array certifies the inverse of the supplied Decimal34 cells.
    RationalInverse {
        value: Matrix,
        exact: Vec<Vec<String>>,
        #[serde(flatten)]
        assurance: Assurance,
    },
    Reduced {
        value: Matrix,
        rank: usize,
        pivots: Vec<usize>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        exact: Vec<Vec<String>>,
        #[serde(flatten)]
        assurance: Assurance,
    },
    ComplexReduced {
        value: Vec<Vec<[Dec; 2]>>,
        rank: usize,
        pivots: Vec<usize>,
        #[serde(flatten)]
        assurance: Assurance,
    },
    Eigen {
        eigenvalues: Vec<Complex>,
        #[serde(flatten)]
        assurance: Assurance,
    },
}
fn dimensions<T>(a: &[Vec<T>]) -> Result<(usize, usize)> {
    let rows = a.len();
    let cols = a.first().map_or(0, Vec::len);
    if !(1..=16).contains(&rows) || !(1..=16).contains(&cols) || a.iter().any(|r| r.len() != cols) {
        return Err(domain("Expected a rectangular matrix of at most 16 by 16."));
    }
    Ok((rows, cols))
}

pub(super) fn reduced(a: &Matrix) -> Result<(Vec<Vec<Fraction>>, Vec<usize>)> {
    let (rows, cols) = dimensions(a)?;
    let limit = || domain("The matrix exceeds exact rational precision.");
    let mut r = a
        .iter()
        .map(|row| {
            row.iter()
                .map(|v| Fraction::literal(&v.to_canonical_string()).ok_or_else(limit))
                .collect::<Result<Vec<_>>>()
        })
        .collect::<Result<Vec<_>>>()?;
    let mut pivots = Vec::new();
    for j in 0..cols {
        let k = pivots.len();
        let Some(pivot) = (k..rows).find(|&i| r[i][j].num != 0) else {
            continue;
        };
        r.swap(k, pivot);
        let d = r[k][j];
        let inv = Fraction::new(d.den, d.num).ok_or_else(limit)?;
        for x in &mut r[k] {
            *x = x.mul(inv).ok_or_else(limit)?;
        }
        let pivot_row = r[k].clone();
        for (i, row) in r.iter_mut().enumerate() {
            if i == k || row[j].num == 0 {
                continue;
            }
            let factor = Fraction {
                num: -row[j].num,
                den: row[j].den,
            };
            for (x, &p) in row.iter_mut().zip(&pivot_row) {
                *x = p.mul(factor).and_then(|q| x.add(q)).ok_or_else(limit)?;
            }
        }
        pivots.push(j);
        if pivots.len() == rows {
            break;
        }
    }
    Ok((r, pivots))
}

fn fraction_labels(r: &[Vec<Fraction>]) -> Vec<Vec<String>> {
    r.iter()
        .map(|row| {
            row.iter()
                .map(|f| {
                    if f.den == 1 {
                        f.num.to_string()
                    } else {
                        format!("{}/{}", f.num, f.den)
                    }
                })
                .collect()
        })
        .collect()
}

fn decimal_projection(r: &[Vec<Fraction>]) -> Result<Matrix> {
    r.iter()
        .map(|row| row.iter().map(|f| fraction_to_dec(*f)).collect())
        .collect::<Result<_>>()
}

fn inverse_exact_fraction(a: &Matrix) -> Option<Result<RationalMatrix>> {
    let n = a.len();
    let mut aug: Vec<Vec<Fraction>> = a
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let mut r = Vec::with_capacity(2 * n);
            for v in row {
                r.push(Fraction::literal(&v.to_canonical_string())?);
            }
            for j in 0..n {
                r.push(Fraction {
                    num: i128::from(i == j),
                    den: 1,
                });
            }
            Some(r)
        })
        .collect::<Option<Vec<_>>>()?;

    for k in 0..n {
        let Some(pivot) = (k..n).find(|&i| aug[i][k].num != 0) else {
            return Some(Err(domain("The matrix is singular.")));
        };
        aug.swap(k, pivot);
        let inv = Fraction::new(aug[k][k].den, aug[k][k].num)?;
        for x in &mut aug[k][k..(2 * n)] {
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
            for j in k..(2 * n) {
                let prod = piv_row[j].mul(neg_f)?;
                row[j] = row[j].add(prod)?;
            }
        }
    }
    // Keep the right half produced by this elimination. Reconstructing a
    // fraction from a rounded quotient would lose the proof.
    for row in &mut aug {
        row.drain(..n);
    }
    Some(Ok(aug))
}

fn real_inverse(a: &Matrix) -> Result<(Matrix, Option<RationalMatrix>)> {
    let n = square(a)?;
    if n == 1 {
        if a[0][0].is_zero() {
            return Err(domain("The matrix is singular."));
        }
        return Ok((vec![vec![Dec::ONE.div(a[0][0])?]], None));
    }
    if let Some(res) = inverse_exact_fraction(a) {
        let proof = res?;
        return Ok((decimal_projection(&proof)?, Some(proof)));
    }
    Ok((real_parts(&complex_inverse(&lift(a))?), None))
}

fn invert_matrix(a: &Matrix) -> Result<Matrix> {
    real_inverse(a).map(|(value, _)| value)
}

impl Complex {
    fn from_pair([re, im]: [Dec; 2]) -> Self {
        Self { re, im }
    }
    fn pair(self) -> [Dec; 2] {
        [self.re, self.im]
    }
    fn is_zero(self) -> bool {
        self.re.is_zero() && self.im.is_zero()
    }
    fn size(self) -> Dec {
        self.re.abs().max(self.im.abs())
    }
    fn add(self, rhs: Self) -> Result<Self> {
        Ok(Self {
            re: self.re.add(rhs.re)?,
            im: self.im.add(rhs.im)?,
        })
    }
    fn sub(self, rhs: Self) -> Result<Self> {
        Ok(Self {
            re: self.re.sub(rhs.re)?,
            im: self.im.sub(rhs.im)?,
        })
    }
    fn scale(self, factor: Dec) -> Result<Self> {
        Ok(Self {
            re: self.re.mul(factor)?,
            im: self.im.mul(factor)?,
        })
    }
}

fn lift(a: &Matrix) -> ComplexMatrix {
    a.iter()
        .map(|r| r.iter().copied().map(Complex::real).collect())
        .collect()
}

fn operand(real: &Matrix, complex: &Option<Vec<Vec<[Dec; 2]>>>) -> Result<ComplexMatrix> {
    match complex {
        Some(v) if real.is_empty() => {
            dimensions(v)?;
            Ok(v.iter()
                .map(|r| r.iter().copied().map(Complex::from_pair).collect())
                .collect())
        }
        Some(_) => Err(domain("Supply one representation per matrix operand.")),
        None => {
            dimensions(real)?;
            Ok(lift(real))
        }
    }
}

fn parts(a: ComplexMatrix) -> Vec<Vec<[Dec; 2]>> {
    a.into_iter()
        .map(|row| row.into_iter().map(Complex::pair).collect())
        .collect()
}

fn real_parts(a: &ComplexMatrix) -> Matrix {
    a.iter()
        .map(|row| row.iter().map(|z| z.re).collect())
        .collect()
}

fn identity(n: usize) -> ComplexMatrix {
    (0..n)
        .map(|i| {
            (0..n)
                .map(|j| Complex::real(if i == j { Dec::ONE } else { Dec::ZERO }))
                .collect()
        })
        .collect()
}

fn transpose(a: &ComplexMatrix) -> ComplexMatrix {
    (0..a[0].len())
        .map(|j| a.iter().map(|r| r[j]).collect())
        .collect()
}

fn product(a: &ComplexMatrix, b: &ComplexMatrix) -> Result<ComplexMatrix> {
    if a[0].len() != b.len() {
        return Err(domain("Matrix dimensions do not match multiplication."));
    }
    let columns = transpose(b);
    a.iter()
        .map(|r| columns.iter().map(|c| complex_dot(r, c)).collect())
        .collect()
}

fn complex_dot(row: &[Complex], column: &[Complex]) -> Result<Complex> {
    // Real and imaginary components each use one 63-digit accumulation.
    let mut x = Vec::with_capacity(2 * row.len());
    let mut y = Vec::with_capacity(2 * row.len());
    for (a, b) in row.iter().zip(column) {
        x.push(a.re);
        y.push(b.re);
        if !a.im.is_zero() && !b.im.is_zero() {
            x.push(a.im.neg());
            y.push(b.im);
        }
    }
    let re = Dec::dot_product(&x, &y)?;
    x.clear();
    y.clear();
    for (a, b) in row.iter().zip(column) {
        if !b.im.is_zero() {
            x.push(a.re);
            y.push(b.im);
        }
        if !a.im.is_zero() {
            x.push(a.im);
            y.push(b.re);
        }
    }
    Ok(Complex {
        re,
        im: Dec::dot_product(&x, &y)?,
    })
}

fn scaled_pivot(
    a: &ComplexMatrix,
    scales: &[Dec],
    start: usize,
    col: usize,
) -> Result<Option<usize>> {
    let mut best = None;
    let mut best_ratio = Dec::ZERO;
    for (i, row) in a.iter().enumerate().skip(start) {
        if !row[col].is_zero() {
            // Underflow here only affects pivot preference, never the zero/nonzero decision.
            let ratio = match row[col].size().div(scales[i]) {
                Err(NumError::Underflow) => Dec::ZERO,
                other => other?,
            };
            if best.is_none() || ratio > best_ratio {
                best = Some(i);
                best_ratio = ratio;
            }
        }
    }
    Ok(best)
}

fn row_scales(a: &ComplexMatrix, cols: usize) -> Vec<Dec> {
    a.iter()
        .map(|r| {
            r[..cols]
                .iter()
                .map(|z| z.size())
                .max()
                .unwrap_or(Dec::ZERO)
        })
        .collect()
}

// Scaling each real row by a nonzero power of ten preserves its row space.
// When this brings every coefficient and reduction step into the i128 envelope,
// the pivot columns are proven even though the returned matrix uses Decimal34.
fn certified_pivots(a: &ComplexMatrix, cols: usize) -> Option<Vec<usize>> {
    let scaled = a
        .iter()
        .map(|row| {
            let r = &row[..cols];
            if r.iter().any(|z| !z.im.is_zero()) {
                return None;
            }
            let max = r.iter().map(|z| z.re.abs()).max()?;
            let scale = if max.is_zero() {
                Dec::ONE
            } else {
                Dec::from_parts(false, 1, -max.sci_exp()).ok()?
            };
            r.iter()
                .map(|z| z.re.mul(scale).ok())
                .collect::<Option<Vec<_>>>()
        })
        .collect::<Option<Matrix>>()?;
    reduced(&scaled).ok().map(|(_, p)| p)
}

// Gauss-Jordan with coefficient-only original row scales. cols excludes an appended identity.
fn eliminate(a: &mut ComplexMatrix, cols: usize) -> Result<(Vec<usize>, bool)> {
    let certified = certified_pivots(a, cols);
    let tolerance = Dec::from_parts(false, 1, -32)?;
    let mut scales = row_scales(a, cols);
    let mut pivots = Vec::new();
    for col in 0..cols {
        let k = pivots.len();
        if certified.as_ref().is_some_and(|ps| !ps.contains(&col)) {
            for row in a.iter_mut().skip(k) {
                row[col] = Complex::real(Dec::ZERO);
            }
            continue;
        }
        let Some(p) = scaled_pivot(a, &scales, k, col)? else {
            continue;
        };
        scales.swap(k, p);
        a.swap(k, p);
        let pivot = a[k].clone();
        let d = pivot[col];
        for (i, r) in a.iter_mut().enumerate() {
            let f = r[col];
            if k == i || f.is_zero() {
                continue;
            }
            for (offset, (v, &p)) in r[col + 1..].iter_mut().zip(&pivot[col + 1..]).enumerate() {
                let next = eliminate_cell(*v, d, f, p)?;
                // Without an exact rank certificate, suppress cancellation noise
                // only in unprocessed coefficients. Original small pivots and
                // augmented inverse entries never face an absolute zero cutoff.
                let negligible = certified.is_none()
                    && i > k
                    && col + 1 + offset < cols
                    && !p.is_zero()
                    && v.size()
                        .mul(tolerance)
                        .is_ok_and(|limit| next.size() <= limit);
                *v = if negligible {
                    Complex::real(Dec::ZERO)
                } else {
                    next
                };
            }
            r[col] = Complex::real(Dec::ZERO);
        }
        for z in &mut a[k][col + 1..] {
            *z = z.div(d)?;
        }
        a[k][col] = Complex::real(Dec::ONE);
        pivots.push(col);
    }
    if certified.as_ref().is_some_and(|ps| *ps != pivots) {
        return Err(domain(
            "The certified pivot structure could not be resolved at decimal precision.",
        ));
    }
    Ok((pivots, certified.is_some()))
}

// Eliminate using the unnormalized pivot row. Forming f / d or p / d first
// can manufacture a pivot even for exactly proportional rows (e.g. 1/3).
fn eliminate_cell(v: Complex, d: Complex, f: Complex, p: Complex) -> Result<Complex> {
    if p.is_zero() || f.is_zero() {
        return Ok(v);
    }
    let numerator = if [v, d, f, p].iter().all(|z| z.im.is_zero()) {
        Dec::difference_of_products(v.re, d.re, f.re, p.re).map(Complex::real)
    } else {
        complex_dot(&[v, f.scale(Dec::NEG_ONE)?], &[d, p])
    };
    match numerator {
        Ok(x) => x.div(d),
        // Use an equivalent ratio only if the numerator itself exceeds the decimal range.
        Err(NumError::Overflow | NumError::Underflow) => f
            .div(d)
            .and_then(|factor| subtract_product(v, factor, p))
            .or_else(|_| subtract_product(v, f, p.div(d)?)),
        Err(e) => Err(e),
    }
}

fn subtract_product(v: Complex, f: Complex, p: Complex) -> Result<Complex> {
    if f.im.is_zero() && p.im.is_zero() {
        Ok(Complex {
            re: Dec::difference_of_products(v.re, Dec::ONE, f.re, p.re)?,
            im: v.im,
        })
    } else {
        Ok(Complex {
            re: Dec::dot_product(&[v.re, f.re.neg(), f.im], &[Dec::ONE, p.re, p.im])?,
            im: Dec::dot_product(&[v.im, f.re.neg(), f.im.neg()], &[Dec::ONE, p.im, p.re])?,
        })
    }
}

fn complex_inverse(a: &ComplexMatrix) -> Result<ComplexMatrix> {
    let n = a.len();
    let mut augmented = a.clone();
    for (r, id) in augmented.iter_mut().zip(identity(n)) {
        r.extend(id);
    }
    let (pivots, certified) = eliminate(&mut augmented, n)?;
    if pivots.len() != n {
        return Err(domain(if certified {
            "The matrix is singular."
        } else {
            "The matrix is singular or numerically rank-deficient at the 1e-32 relative cancellation cutoff."
        }));
    }
    Ok(augmented.into_iter().map(|r| r[n..].to_vec()).collect())
}

fn complex_det(mut a: ComplexMatrix) -> Result<Complex> {
    let mut det = Complex::real(Dec::ONE);
    let mut scales = row_scales(&a, a.len());
    for k in 0..a.len() {
        let Some(p) = scaled_pivot(&a, &scales, k, k)? else {
            return Ok(Complex::real(Dec::ZERO));
        };
        if p != k {
            a.swap(p, k);
            scales.swap(k, p);
            det = det.scale(Dec::NEG_ONE)?;
        }
        let pivot = a[k].clone();
        det = det.mul(pivot[k])?;
        for row in a.iter_mut().skip(k + 1) {
            if row[k].is_zero() {
                continue;
            }
            let f = row[k];
            for (v, &p) in row[k + 1..].iter_mut().zip(&pivot[k + 1..]) {
                *v = eliminate_cell(*v, pivot[k], f, p)?;
            }
        }
    }
    Ok(det)
}

fn infinity_norm(a: &ComplexMatrix) -> Result<Dec> {
    let mut maximum = Dec::ZERO;
    for row in a {
        let sum = row
            .iter()
            .try_fold(Dec::ZERO, |s, z| s.add(norm(&z.pair())?))?;
        maximum = maximum.max(sum);
    }
    Ok(maximum)
}

// None means a diagnostic norm could not be evaluated. A product overflow
// after obtaining both finite norms specifically identifies an over-range condition.
fn condition(a: &ComplexMatrix, inverse: &ComplexMatrix) -> Option<Result<Dec>> {
    Some(infinity_norm(a).ok()?.mul(infinity_norm(inverse).ok()?))
}

fn note_condition(info: &mut Assurance, estimate: Option<Result<Dec>>) {
    let exceeds_range = matches!(estimate, Some(Err(NumError::Overflow)));
    info.condition_estimate = estimate.and_then(Result::ok);
    if exceeds_range {
        info.warnings.push("Ill-conditioned matrix: the infinity-norm condition estimate exceeds the Decimal34 exponent range.");
    } else if info.condition_estimate.is_some_and(|v| v.sci_exp() >= 12) {
        info.warnings.push("Ill-conditioned matrix: small backward residuals can coexist with large forward errors.");
    }
}

fn inverse_assurance(a: &ComplexMatrix, inverse: &ComplexMatrix) -> Assurance {
    let mut info = Assurance::decimal(
        "gauss_jordan_inverse",
        "Nonsingular square matrices through order sixteen.",
    );
    note_condition(&mut info, condition(a, inverse));
    info.limitations.push("Residual is the infinity norm of A times its computed inverse minus I. It does not bound forward error.");
    info.residual = (|| {
        let columns = transpose(inverse);
        let mut maximum = Dec::ZERO;
        for (i, row) in a.iter().enumerate() {
            let mut sum = Dec::ZERO;
            for (j, col) in columns.iter().enumerate() {
                // Subtract the identity inside the wide accumulation so a small residual
                // survives even if the uncorrected product rounds to one in Decimal34.
                let residual = if i == j {
                    let mut x = row.clone();
                    x.push(Complex::real(Dec::NEG_ONE));
                    let mut y = col.clone();
                    y.push(Complex::real(Dec::ONE));
                    complex_dot(&x, &y)?
                } else {
                    complex_dot(row, col)?
                };
                sum = sum.add(norm(&residual.pair())?)?;
            }
            maximum = maximum.max(sum);
        }
        Ok::<_, NumError>(maximum)
    })()
    .ok();
    info
}

fn reduced_output(real: &Matrix, mut a: ComplexMatrix, complex: bool) -> Result<MatrixOutput> {
    let cols = a[0].len();
    let estimate = if a.len() == cols {
        let inv = if complex {
            complex_inverse(&a)
        } else {
            invert_matrix(real).map(|m| lift(&m))
        };
        inv.ok().and_then(|inv| condition(&a, &inv))
    } else {
        None
    };
    if !complex {
        if let Ok((r, pivots)) = reduced(real) {
            let exact = fraction_labels(&r);
            let value = decimal_projection(&r)?;
            let mut assurance = Assurance::exact("exact_rational", MATRIX_DOMAIN);
            assurance.limitations.push(
                "The exact array holds fractions; the value array gives decimal projections.",
            );
            note_condition(&mut assurance, estimate);
            return Ok(MatrixOutput::Reduced {
                value,
                rank: pivots.len(),
                pivots,
                exact,
                assurance,
            });
        }
    }
    let (pivots, certified) = eliminate(&mut a, cols)?;
    let rank = pivots.len();
    let mut assurance = Assurance::decimal("decimal34_pivoted", MATRIX_DOMAIN);
    if certified {
        assurance.limitations.push("Row-scaled rational elimination certifies pivot columns; displayed values use Decimal34.");
    } else {
        assurance.tolerance = Some(Dec::from_parts(false, 1, -32)?);
        assurance.warnings.push("Numerical rank uses a relative 1e-32 cancellation cutoff and can change with input perturbations.");
    }
    note_condition(&mut assurance, estimate);
    if complex {
        Ok(MatrixOutput::ComplexReduced {
            value: parts(a),
            rank,
            pivots,
            assurance,
        })
    } else {
        Ok(MatrixOutput::Reduced {
            value: real_parts(&a),
            rank,
            pivots,
            exact: Vec::new(),
            assurance,
        })
    }
}

fn scale_factor(req: &MatrixRequest) -> Result<Complex> {
    match (req.scalar, req.scalar_complex) {
        (Some(x), None) => Ok(Complex::real(x)),
        (None, Some(z)) => Ok(Complex::from_pair(z)),
        _ => Err(domain("Supply one scalar factor.")),
    }
}

fn row_index(index: Option<usize>, rows: usize) -> Result<usize> {
    index
        .filter(|i| *i < rows)
        .ok_or_else(|| domain("Row index is missing or out of range."))
}

fn invert_input(a: &ComplexMatrix, complex: bool) -> Result<ComplexMatrix> {
    if complex {
        complex_inverse(a)
    } else {
        Ok(lift(&invert_matrix(&real_parts(a))?))
    }
}

pub fn matrix(req: MatrixRequest) -> Result<MatrixOutput> {
    use MatrixAction::*;
    let complex =
        req.a_complex.is_some() || req.b_complex.is_some() || req.scalar_complex.is_some();
    let scalar = |value, assurance| Ok(MatrixOutput::Scalar(AlgebraResult { value, assurance }));
    let output = |a: ComplexMatrix, assurance| {
        scalar(
            if complex {
                Value::ComplexMatrix(parts(a))
            } else {
                Value::Matrix(real_parts(&a))
            },
            assurance,
        )
    };
    let decimal = |method| Assurance::decimal(method, MATRIX_DOMAIN);
    if req.action == Identity && req.size.is_some() {
        let size = req
            .size
            .filter(|n| (1..=16).contains(n))
            .ok_or_else(|| domain("Identity order must be one through sixteen."))?;
        if !req.a.is_empty() || req.a_complex.is_some() {
            let input = operand(&req.a, &req.a_complex)?;
            if dimensions(&input)? != (size, size) {
                return Err(domain("Matrix dimensions conflict with identity order."));
            }
        }
        return output(identity(size), Assurance::exact("identity", MATRIX_DOMAIN));
    }
    let mut a = operand(&req.a, &req.a_complex)?;
    let (rows, cols) = dimensions(&a)?;
    if matches!(req.action, Identity | Inverse | Det | Pow | Eigen) && rows != cols {
        return Err(domain("A square matrix is required."));
    }
    match req.action {
        Identity => output(identity(rows), Assurance::exact("identity", MATRIX_DOMAIN)),
        Rref => reduced_output(&req.a, a, complex),
        Inverse if !complex => {
            let (value, proof) = real_inverse(&req.a)?;
            let assurance = inverse_assurance(&a, &lift(&value));
            match proof {
                Some(rows) => Ok(MatrixOutput::RationalInverse {
                    value,
                    exact: fraction_labels(&rows),
                    assurance,
                }),
                None => scalar(Value::Matrix(value), assurance),
            }
        }
        Inverse => {
            let inverse = complex_inverse(&a)?;
            let info = inverse_assurance(&a, &inverse);
            output(inverse, info)
        }
        Eigen => eigen::eigen(&a),
        Det if complex => scalar(
            Value::Complex(complex_det(a)?.pair()),
            decimal("pivoted_determinant"),
        ),
        Det => scalar(Value::Number(determinant(&req.a)?), decimal("determinant")),
        Transpose => output(transpose(&a), Assurance::exact("transpose", MATRIX_DOMAIN)),
        Scale => {
            let factor = scale_factor(&req)?;
            for z in a.iter_mut().flatten() {
                *z = z.mul(factor)?;
            }
            output(a, decimal("matrix_scale"))
        }
        Abs => {
            let values = a
                .iter()
                .map(|r| r.iter().map(|z| norm(&z.pair())).collect())
                .collect::<Result<_>>()?;
            scalar(Value::Matrix(values), decimal("element_modulus"))
        }
        Pow => {
            let exp = req
                .exponent
                .filter(|e| (-32..=32).contains(e))
                .ok_or_else(|| domain("Supply an integer matrix exponent from -32 through 32."))?;
            if exp < 0 {
                a = invert_input(&a, complex)?;
            }
            let mut n = exp.unsigned_abs();
            let mut result = identity(rows);
            while n > 0 {
                if n & 1 != 0 {
                    result = product(&result, &a)?;
                }
                n >>= 1;
                if n > 0 {
                    a = product(&a, &a)?;
                }
            }
            output(result, decimal("binary_matrix_power"))
        }
        RowSwap | RowScale | RowAdd => {
            let i = row_index(req.row_a, rows)?;
            match req.action {
                RowSwap => a.swap(i, row_index(req.row_b, rows)?),
                RowScale => {
                    let factor = scale_factor(&req)?;
                    for z in &mut a[i] {
                        *z = z.mul(factor)?;
                    }
                }
                _ => {
                    let source = a[row_index(req.row_b, rows)?].clone();
                    let factor = scale_factor(&req)?.scale(Dec::NEG_ONE)?;
                    for (v, p) in a[i].iter_mut().zip(source) {
                        *v = subtract_product(*v, factor, p)?;
                    }
                }
            }
            output(a, decimal("elementary_row_operation"))
        }
        Add | Sub | Augment | Mul => {
            let b = operand(&req.b.unwrap_or_default(), &req.b_complex)?;
            let shape = dimensions(&b)?;
            let method = match req.action {
                Mul => {
                    a = product(&a, &b)?;
                    "wide_matrix_product"
                }
                Augment => {
                    if rows != shape.0 || cols + shape.1 > 16 {
                        return Err(domain(
                            "Augmentation requires matching rows and at most sixteen columns.",
                        ));
                    }
                    for (row, right) in a.iter_mut().zip(b) {
                        row.extend(right);
                    }
                    "column_augmentation"
                }
                _ => {
                    if shape != (rows, cols) {
                        return Err(domain("Matrix dimensions must match."));
                    }
                    for (x, y) in a.iter_mut().flatten().zip(b.into_iter().flatten()) {
                        *x = if req.action == Add {
                            x.add(y)?
                        } else {
                            x.sub(y)?
                        };
                    }
                    "component_arithmetic"
                }
            };
            output(a, decimal(method))
        }
    }
}

fn linear_assurance(a: &Matrix, rhs: &[Dec], x: &[Dec]) -> Assurance {
    let mut info = Assurance::decimal(
        "rational_or_pivoted_solve",
        "Nonsingular square linear systems through order sixteen.",
    );
    let mat = lift(a);
    let estimate = invert_matrix(a)
        .ok()
        .and_then(|inv| condition(&mat, &lift(&inv)));
    note_condition(&mut info, estimate);
    info.limitations.push("Residual is a normwise backward-error indicator for the decimal solution. Forward accuracy depends on conditioning.");
    info.residual = (|| {
        let mut maximum = Dec::ZERO;
        for (row, b) in a.iter().zip(rhs) {
            let mut coeffs = row.clone();
            coeffs.push(b.neg());
            let mut values = x.to_vec();
            values.push(Dec::ONE);
            maximum = maximum.max(Dec::dot_product(&coeffs, &values)?.abs());
        }
        if maximum.is_zero() {
            return Ok(maximum);
        }
        let norm_x = x.iter().map(|v| v.abs()).max().unwrap_or(Dec::ZERO);
        let norm_b = rhs.iter().map(|v| v.abs()).max().unwrap_or(Dec::ZERO);
        maximum.div(infinity_norm(&mat)?.mul(norm_x)?.add(norm_b)?)
    })()
    .ok();
    info
}

/// Solve a square system and compute diagnostics for the returned decimal solution.
pub fn linear_with_diagnostics(a: Matrix, rhs: Vec<Dec>) -> Result<AlgebraResult> {
    let x = linear(a.clone(), rhs.clone())?;
    let assurance = linear_assurance(&a, &rhs, &x);
    Ok(AlgebraResult {
        value: Value::Vector(x),
        assurance,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinearFamily {
    #[serde(flatten)]
    assurance: Box<Assurance>,
    classification: &'static str,
    rank: usize,
    free_columns: Vec<usize>,
    particular: Option<Vec<String>>,
    basis: Vec<Vec<String>>,
}
pub fn classify_linear(mut a: Matrix, rhs: Vec<Dec>) -> Result<LinearFamily> {
    let (rows, cols) = dimensions(&a)?;
    if cols >= 16 || rhs.len() != rows {
        return Err(domain("Augmented system dimensions must fit 16 by 16."));
    }
    for (row, &b) in a.iter_mut().zip(&rhs) {
        row.push(b);
    }
    let (r, pivots) = reduced(&a)?;
    let rank = pivots.iter().filter(|&&c| c < cols).count();
    let free: Vec<_> = (0..cols).filter(|i| !pivots.contains(i)).collect();
    let mut assurance = Assurance::exact("exact_rational_classification", MATRIX_DOMAIN);
    if pivots.contains(&cols) {
        return Ok(LinearFamily {
            assurance: Box::new(assurance),
            classification: "inconsistent",
            rank,
            free_columns: free,
            particular: None,
            basis: Vec::new(),
        });
    }
    let repr = |f: Fraction| {
        if f.den == 1 {
            f.num.to_string()
        } else {
            format!("{}/{}", f.num, f.den)
        }
    };
    let mut particular = vec!["0".to_owned(); cols];
    for (i, &c) in pivots.iter().enumerate() {
        particular[c] = repr(r[i][cols]);
    }
    let mut basis = Vec::new();
    for &j in &free {
        let mut v = vec!["0".to_owned(); cols];
        v[j] = "1".to_owned();
        for (i, &c) in pivots.iter().enumerate() {
            v[c] = repr(Fraction {
                num: -r[i][j].num,
                den: r[i][j].den,
            });
        }
        basis.push(v);
    }
    if rows == cols && free.is_empty() {
        for row in &mut a {
            row.truncate(cols);
        }
        let solution = r
            .iter()
            .map(|v| fraction_to_dec(v[cols]))
            .collect::<Result<Vec<_>>>()?;
        let info = linear_assurance(&a, &rhs, &solution);
        assurance.condition_estimate = info.condition_estimate;
        assurance.residual = info.residual;
        assurance.limitations = info.limitations;
        assurance.warnings = info.warnings;
    }
    Ok(LinearFamily {
        assurance: Box::new(assurance),
        classification: if free.is_empty() {
            "unique"
        } else {
            "underdetermined"
        },
        rank,
        free_columns: free,
        particular: Some(particular),
        basis,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use MatrixAction::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }
    fn real<const R: usize, const C: usize>(x: [[&str; C]; R]) -> Matrix {
        x.iter().map(|r| r.iter().map(|s| d(s)).collect()).collect()
    }
    fn pairs<const R: usize, const C: usize>(x: [[(&str, &str); C]; R]) -> Vec<Vec<[Dec; 2]>> {
        x.iter()
            .map(|r| r.iter().map(|(a, b)| [d(a), d(b)]).collect())
            .collect()
    }
    fn request(action: MatrixAction, a: Matrix) -> MatrixRequest {
        MatrixRequest {
            action,
            a,
            ..Default::default()
        }
    }
    fn matrix_value(req: MatrixRequest) -> (Matrix, Assurance) {
        match matrix(req).unwrap() {
            MatrixOutput::Scalar(AlgebraResult {
                value: Value::Matrix(value),
                assurance,
            })
            | MatrixOutput::RationalInverse {
                value, assurance, ..
            } => (value, assurance),
            _ => panic!("Expected a real matrix"),
        }
    }
    fn complex_value(req: MatrixRequest) -> Vec<Vec<[Dec; 2]>> {
        let MatrixOutput::Scalar(AlgebraResult {
            value: Value::ComplexMatrix(a),
            ..
        }) = matrix(req).unwrap()
        else {
            panic!("Expected a complex matrix")
        };
        a
    }

    #[test]
    fn exact_and_decimal_reduction_report_what_was_computed() {
        let MatrixOutput::Reduced {
            value,
            exact,
            rank,
            pivots,
            assurance,
        } = matrix(request(Rref, real([["3", "1"]]))).unwrap()
        else {
            panic!("Expected reduced matrix")
        };
        assert_eq!(rank, 1);
        assert_eq!(pivots, [0]);
        assert_eq!(exact, [["1", "1/3"]]);
        assert_eq!(value[0][1], d("1").div(d("3")).unwrap());
        assert_eq!(
            (assurance.method, assurance.exactness),
            ("exact_rational", "exact")
        );
        assert_eq!(assurance.condition_estimate, None);
        let MatrixOutput::Reduced {
            value,
            exact,
            rank,
            pivots,
            assurance,
        } = matrix(request(Rref, real([["0", "1e-40"], ["1e-40", "0"]]))).unwrap()
        else {
            panic!("Expected pivoted matrix")
        };
        assert_eq!(value, real([["1", "0"], ["0", "1"]]));
        assert_eq!(rank, 2);
        assert_eq!(pivots, [0, 1]);
        assert!(exact.is_empty());
        assert_eq!(
            (
                assurance.method,
                assurance.arithmetic_tier,
                assurance.exactness
            ),
            ("decimal34_pivoted", "decimal34", "approximate")
        );
        assert_eq!(assurance.condition_estimate, Some(Dec::ONE));
        assert!(assurance.rigorous_bound.is_none());
        let MatrixOutput::Reduced {
            rank, assurance, ..
        } = matrix(request(Rref, real([["1e-40", "2e-40"], ["0", "0"]]))).unwrap()
        else {
            panic!("Expected rank one")
        };
        assert_eq!(rank, 1);
        assert!(assurance.condition_estimate.is_none());
        assert!(assurance.residual.is_none());
    }
    #[test]
    fn proportional_rows_do_not_create_decimal_pivots() {
        let a = real([["3e-40", "1e-40"], ["6e-40", "2e-40"]]);
        let MatrixOutput::Reduced { rank, pivots, .. } = matrix(request(Rref, a.clone())).unwrap()
        else {
            panic!("Expected a real reduction")
        };
        assert_eq!(rank, 1);
        assert_eq!(pivots, [0]);
        assert!(matrix(request(Inverse, a)).is_err());
        // The second complex row is i times the first.
        let a = pairs([
            [("3e-40", "3e-40"), ("1e-40", "0")],
            [("-3e-40", "3e-40"), ("0", "1e-40")],
        ]);
        let req = |action| MatrixRequest {
            a_complex: Some(a.clone()),
            ..request(action, vec![])
        };
        let MatrixOutput::ComplexReduced { rank, .. } = matrix(req(Rref)).unwrap() else {
            panic!("Expected a complex reduction")
        };
        assert_eq!(rank, 1);
        assert!(matrix(req(Inverse)).is_err());
    }

    #[test]
    fn scaled_certificates_distinguish_dependent_and_nearby_independent_rows() {
        // Row four is row one minus row two plus twice row three.
        let mut a = real([
            ["5e-40", "-4e-40", "-3e-40", "-2e-40"],
            ["8e-40", "-4e-40", "-7e-40", "6e-40"],
            ["0", "-8e-40", "-6e-40", "-1e-40"],
            ["-3e-40", "-16e-40", "-8e-40", "-10e-40"],
        ]);
        let MatrixOutput::Reduced { rank, pivots, .. } = matrix(request(Rref, a.clone())).unwrap()
        else {
            panic!("Expected reduced matrix")
        };
        assert_eq!(rank, 3);
        assert_eq!(pivots, [0, 1, 2]);
        assert!(matrix(request(Inverse, a.clone())).is_err());
        a[3][3] = a[3][3].add(d("1e-64")).unwrap();
        let MatrixOutput::Reduced {
            rank,
            pivots,
            assurance,
            ..
        } = matrix(request(Rref, a)).unwrap()
        else {
            panic!("Expected full rank")
        };
        assert_eq!(rank, 4);
        assert_eq!(pivots, [0, 1, 2, 3]);
        assert!(!assurance.warnings.is_empty());
    }

    #[test]
    fn shifted_linear_system_and_nearly_singular_inverse() {
        // Exact inverse of [[1,1],[1,1+h]] has infinity norm (2+h)/h for h>0.
        let a = real([["1", "1"], ["1", "1.00000000000000000001"]]);
        let (_, info) = matrix_value(request(Inverse, a.clone()));
        assert_eq!(info.residual, Some(Dec::ZERO));
        assert!(info.condition_estimate.unwrap() >= d("4e20"));
        assert!(!info.warnings.is_empty());
        assert!(info.rigorous_bound.is_none());
        let rhs = vec![d("2"), d("2.00000000000000000001")];
        let sol = linear_with_diagnostics(a.clone(), rhs.clone()).unwrap();
        assert!(matches!(sol.value,Value::Vector(v) if v==[Dec::ONE,Dec::ONE]));
        assert_eq!(sol.assurance.residual, Some(Dec::ZERO));
        assert_eq!(
            classify_linear(a, rhs)
                .unwrap()
                .assurance
                .condition_estimate,
            info.condition_estimate
        );
        let (_, huge) = matrix_value(request(Inverse, real([["1e5000", "0"], ["0", "1e5000"]])));
        assert_eq!(huge.condition_estimate, Some(Dec::ONE));
        assert_eq!(huge.residual, Some(Dec::ZERO));
        let (_, extreme) =
            matrix_value(request(Inverse, real([["1e6000", "0"], ["0", "1e-6000"]])));
        assert!(extreme.condition_estimate.is_none());
        assert!(!extreme.warnings.is_empty());
    }
    #[test]
    fn wide_matrix_product_and_real_row_operations() {
        let a = real([["1e34", "1", "-1e34"]]);
        let b = real([["1"], ["1"], ["1"]]);
        let (prod, info) = matrix_value(MatrixRequest {
            b: Some(b),
            ..request(Mul, a)
        });
        assert_eq!(prod, real([["1"]]));
        assert!(info.residual.is_none());
        assert!(info.error_estimate.is_none());
        let a = real([["1", "2"], ["3", "4"]]);
        assert_eq!(
            matrix_value(MatrixRequest {
                row_a: Some(0),
                row_b: Some(1),
                ..request(RowSwap, a.clone())
            })
            .0,
            real([["3", "4"], ["1", "2"]])
        );
        assert_eq!(
            matrix_value(MatrixRequest {
                row_a: Some(0),
                scalar: Some(d("-2")),
                ..request(RowScale, a.clone())
            })
            .0,
            real([["-2", "-4"], ["3", "4"]])
        );
        assert_eq!(
            matrix_value(MatrixRequest {
                row_a: Some(1),
                row_b: Some(0),
                scalar: Some(d("-3")),
                ..request(RowAdd, a.clone())
            })
            .0,
            real([["1", "2"], ["0", "-2"]])
        );
        assert_eq!(
            matrix_value(MatrixRequest {
                b: Some(real([["5"], ["6"]])),
                ..request(Augment, a.clone())
            })
            .0,
            real([["1", "2", "5"], ["3", "4", "6"]])
        );
        assert_eq!(
            matrix_value(MatrixRequest {
                size: Some(1),
                ..request(Identity, vec![])
            })
            .0,
            real([["1"]])
        );
        assert_eq!(
            matrix_value(MatrixRequest {
                exponent: Some(0),
                ..request(Pow, a.clone())
            })
            .0,
            real([["1", "0"], ["0", "1"]])
        );
        assert_eq!(
            matrix_value(MatrixRequest {
                exponent: Some(-1),
                ..request(Pow, a.clone())
            })
            .0,
            real([["-2", "1"], ["1.5", "-0.5"]])
        );
        assert_eq!(
            matrix_value(MatrixRequest {
                scalar: Some(d("2")),
                ..request(Scale, a)
            })
            .0,
            real([["2", "4"], ["6", "8"]])
        );
    }
    #[test]
    fn complex_arithmetic_rows_powers_and_modulus() {
        let a = pairs([[("1", "1"), ("0", "1")], [("0", "0"), ("1", "0")]]);
        let req = |action| MatrixRequest {
            a_complex: Some(a.clone()),
            action,
            ..Default::default()
        };
        assert_eq!(
            complex_value(MatrixRequest {
                b_complex: Some(a.clone()),
                ..req(Add)
            }),
            pairs([[("2", "2"), ("0", "2")], [("0", "0"), ("2", "0")]])
        );
        assert_eq!(
            complex_value(MatrixRequest {
                b_complex: Some(a.clone()),
                ..req(Sub)
            }),
            pairs([[("0", "0"); 2]; 2])
        );
        let square = pairs([[("0", "2"), ("-1", "2")], [("0", "0"), ("1", "0")]]);
        assert_eq!(
            complex_value(MatrixRequest {
                b_complex: Some(a.clone()),
                ..req(Mul)
            }),
            square
        );
        assert_eq!(
            complex_value(MatrixRequest {
                exponent: Some(2),
                ..req(Pow)
            }),
            square
        );
        assert_eq!(
            complex_value(req(Transpose)),
            pairs([[("1", "1"), ("0", "0")], [("0", "1"), ("1", "0")]])
        );
        assert_eq!(
            complex_value(MatrixRequest {
                scalar_complex: Some([d("0"), d("1")]),
                ..req(Scale)
            }),
            pairs([[("-1", "1"), ("-1", "0")], [("0", "0"), ("0", "1")]])
        );
        assert_eq!(
            matrix_value(req(Abs)).0,
            vec![
                vec![d("2").sqrt().unwrap(), Dec::ONE],
                vec![Dec::ZERO, Dec::ONE]
            ]
        );
        let MatrixOutput::Scalar(AlgebraResult {
            value: Value::Complex(det),
            ..
        }) = matrix(req(Det)).unwrap()
        else {
            panic!("Expected complex determinant")
        };
        assert_eq!(det, [d("1"), d("1")]);
        let inv = complex_value(req(Inverse));
        assert_eq!(
            complex_value(MatrixRequest {
                b_complex: Some(inv),
                ..req(Mul)
            }),
            pairs([[("1", "0"), ("0", "0")], [("0", "0"), ("1", "0")]])
        );
        let MatrixOutput::ComplexReduced { value, rank, .. } = matrix(req(Rref)).unwrap() else {
            panic!("Expected complex reduction")
        };
        assert_eq!(rank, 2);
        assert_eq!(
            value,
            pairs([[("1", "0"), ("0", "0")], [("0", "0"), ("1", "0")]])
        );
        assert_eq!(
            complex_value(MatrixRequest {
                row_a: Some(0),
                row_b: Some(1),
                ..req(RowSwap)
            })[0],
            a[1]
        );
        assert_eq!(
            complex_value(MatrixRequest {
                row_a: Some(1),
                scalar_complex: Some([Dec::ZERO, Dec::ONE]),
                ..req(RowScale)
            })[1],
            pairs([[("0", "0"), ("0", "1")]])[0]
        );
        assert_eq!(
            complex_value(MatrixRequest {
                row_a: Some(0),
                row_b: Some(1),
                scalar_complex: Some([Dec::ZERO, Dec::NEG_ONE]),
                ..req(RowAdd)
            })[0][1],
            [Dec::ZERO; 2]
        );
        let augmented = complex_value(MatrixRequest {
            b: Some(real([["2"], ["3"]])),
            ..req(Augment)
        });
        assert_eq!(augmented[1][2], [d("3"), d("0")]);
    }
    #[test]
    fn analytical_and_symmetric_eigenvalues() {
        let eigen = |req| {
            let MatrixOutput::Eigen { eigenvalues, .. } = matrix(req).unwrap() else {
                panic!("Expected eigenvalues")
            };
            eigenvalues
        };
        assert_eq!(
            eigen(request(Eigen, real([["-3"]]))),
            [Complex::real(d("-3"))]
        );
        let v = eigen(request(Eigen, real([["0", "-1"], ["1", "0"]])));
        assert_eq!(
            v,
            [
                Complex::from_pair([d("0"), d("-1")]),
                Complex::from_pair([d("0"), d("1")])
            ]
        );
        let v = eigen(MatrixRequest {
            a_complex: Some(pairs([[("0", "1"), ("1", "0")], [("1", "0"), ("0", "1")]])),
            ..request(Eigen, vec![])
        });
        assert_eq!(
            v,
            [
                Complex::from_pair([d("-1"), d("1")]),
                Complex::from_pair([d("1"), d("1")])
            ]
        );
        // Constant off-diagonal matrices with diagonal 2: eigenvalues 1 (n-1 times), n+1.
        for n in [3, 4] {
            let mut a = vec![vec![Dec::ONE; n]; n];
            for (i, row) in a.iter_mut().enumerate() {
                row[i] = Dec::TWO;
            }
            let v = eigen(request(Eigen, a));
            assert_eq!(v.len(), n);
            for (i, z) in v.iter().enumerate() {
                let exact = if i + 1 == n {
                    Dec::from_u64((n + 1) as u64)
                } else {
                    Dec::ONE
                };
                assert!(
                    z.im.is_zero() && z.re.sub(exact).unwrap().abs() <= d("1e-31"),
                    "{z:?}"
                );
            }
        }
        assert!(matrix(request(
            Eigen,
            real([["1", "2", "0"], ["0", "1", "0"], ["0", "0", "1"]])
        ))
        .is_err());
    }
    #[test]
    fn matrix_input_limits_and_invalid_dimensions() {
        let a = real([["1"]]);
        for req in [
            MatrixRequest {
                size: Some(17),
                ..request(Identity, vec![])
            },
            MatrixRequest {
                size: Some(0),
                ..request(Identity, vec![])
            },
            MatrixRequest {
                row_a: Some(1),
                row_b: Some(0),
                ..request(RowSwap, a.clone())
            },
            MatrixRequest {
                scalar: None,
                ..request(RowScale, a.clone())
            },
            MatrixRequest {
                exponent: Some(-33),
                ..request(Pow, a.clone())
            },
            MatrixRequest {
                exponent: Some(33),
                ..request(Pow, a.clone())
            },
            MatrixRequest {
                b: Some(vec![vec![Dec::ONE; 16]]),
                ..request(Augment, a.clone())
            },
            MatrixRequest {
                b: Some(real([["1"], ["2"]])),
                ..request(Mul, a.clone())
            },
            MatrixRequest {
                a_complex: Some(pairs([[("1", "1")]])),
                ..request(Transpose, a.clone())
            },
            request(Transpose, vec![vec![]]),
            request(Rref, vec![vec![Dec::ONE], vec![]]),
            request(Inverse, real([["0", "0"], ["0", "1"]])),
        ] {
            assert!(matrix(req).is_err());
        }
    }
    #[test]
    fn extended_vectors_and_component_limits() {
        use VectorAction as V;
        let run = |action, a: Vec<Dec>, b: Option<Vec<Dec>>, scalar| {
            vector(VectorRequest {
                action,
                a,
                b,
                scalar,
                angle_unit: AngleUnit::Rad,
            })
        };
        assert!(matches!(
            run(
                V::Dot,
                vec![d("1e34"), Dec::ONE, d("-1e34")],
                Some(vec![Dec::ONE; 3]),
                None
            )
            .unwrap()
            .value,
            Value::Number(Dec::ONE)
        ));
        for (second, expected) in [
            (vec![Dec::ONE, d("1e-9999")], d("1e-9999")),
            (vec![Dec::NEG_ONE, Dec::ZERO], Dec::PI),
        ] {
            assert!(
                matches!(run(V::Angle,vec![Dec::ONE,Dec::ZERO],Some(second),None).unwrap().value,Value::Number(v) if v==expected)
            );
        }
        for n in [1usize, 4, 16] {
            let a = vec![Dec::ONE; n];
            for (op, scalar, expected) in [
                (V::Add, None, Dec::TWO),
                (V::Sub, None, Dec::ZERO),
                (V::Scale, Some(d("-3")), d("-3")),
            ] {
                assert!(
                    matches!(run(op,a.clone(),Some(a.clone()),scalar).unwrap().value,Value::Vector(v) if v==vec![expected;n])
                );
            }
            let mut axis = vec![Dec::ZERO; n];
            axis[0] = Dec::ONE;
            assert!(
                matches!(run(V::Unit, axis.clone(),None,None).unwrap().value,Value::Vector(v) if v==axis)
            );
            assert!(matches!(
                run(V::Norm, axis.clone(), None, None).unwrap().value,
                Value::Number(Dec::ONE)
            ));
            let a = run(V::Angle, axis.clone(), Some(axis.clone()), None).unwrap();
            assert!(matches!(a.value, Value::Number(Dec::ZERO)));
            assert!(a.assurance.residual.is_none());
            assert!(run(V::Cross, axis.clone(), Some(axis), None).is_err());
        }
        assert!(run(V::Dot, vec![Dec::ONE; 17], Some(vec![Dec::ONE; 17]), None).is_err());
        assert!(run(V::Add, vec![Dec::ONE], Some(vec![]), None).is_err());
        assert!(run(V::Scale, vec![Dec::ONE], None, None).is_err());
    }
}

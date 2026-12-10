use super::*;
use crate::fraction::Fraction;

#[derive(Serialize)]
#[serde(untagged)]
pub enum MatrixOutput {
    Scalar(AlgebraResult),
    Reduced {
        value: Matrix,
        rank: usize,
        pivots: Vec<usize>,
        exact: Vec<Vec<String>>,
    },
}
fn dimensions(a: &Matrix) -> Result<(usize, usize)> {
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

fn inverse_exact_fraction(a: &Matrix) -> Option<Result<Matrix>> {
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
    let out = aug
        .iter()
        .map(|row| {
            row[n..(2 * n)]
                .iter()
                .map(|&f| fraction_to_dec(f))
                .collect::<Result<Vec<_>>>()
        })
        .collect::<Result<Matrix>>();
    Some(out)
}

fn inverse_pivoted_dec(a: &Matrix) -> Result<Matrix> {
    let n = a.len();
    let mut aug: Vec<Vec<Dec>> = a
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let mut r = Vec::with_capacity(2 * n);
            r.extend_from_slice(row);
            for j in 0..n {
                r.push(if i == j { Dec::ONE } else { Dec::ZERO });
            }
            r
        })
        .collect();
    let mut scales = Vec::with_capacity(n);
    for row in a {
        let s = row.iter().map(|v| v.abs()).max().unwrap_or(Dec::ZERO);
        if s.is_zero() {
            return Err(domain("The matrix is singular."));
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
            return Err(domain("The matrix is singular."));
        }
        if pivot_row != k {
            aug.swap(k, pivot_row);
            scales.swap(k, pivot_row);
        }
        let piv = aug[k][k];
        aug[k][k] = Dec::ONE;
        for x in &mut aug[k][(k + 1)..(2 * n)] {
            *x = x.div(piv)?;
        }
        let piv_row = aug[k].clone();
        for (i, row) in aug.iter_mut().enumerate() {
            if i == k || row[k].is_zero() {
                continue;
            }
            let factor = row[k];
            row[k] = Dec::ZERO;
            for j in (k + 1)..(2 * n) {
                row[j] = Dec::difference_of_products(row[j], Dec::ONE, factor, piv_row[j])?;
            }
        }
    }
    Ok(aug.into_iter().map(|row| row[n..].to_vec()).collect())
}

fn invert_matrix(a: &Matrix) -> Result<Matrix> {
    let n = square(a)?;
    if n == 1 {
        if a[0][0].is_zero() {
            return Err(domain("The matrix is singular."));
        }
        return Ok(vec![vec![Dec::ONE.div(a[0][0])?]]);
    }
    if let Some(res) = inverse_exact_fraction(a) {
        return res;
    }
    inverse_pivoted_dec(a)
}

pub fn matrix(req: MatrixRequest) -> Result<MatrixOutput> {
    use MatrixAction::*;
    let a = &req.a;
    let (m, n) = dimensions(a)?;
    let scalar = |value| Ok(MatrixOutput::Scalar(AlgebraResult { value }));
    if matches!(req.action, Rref) {
        let (r, pivots) = reduced(a)?;
        let exact = r
            .iter()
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
            .collect();
        let value = r
            .iter()
            .map(|row| {
                row.iter()
                    .map(|f| Dec::parse(&f.num.to_string())?.div(Dec::parse(&f.den.to_string())?))
                    .collect::<Result<_>>()
            })
            .collect::<Result<_>>()?;
        return Ok(MatrixOutput::Reduced {
            value,
            rank: pivots.len(),
            pivots,
            exact,
        });
    }
    if matches!(req.action, Det) {
        square(a)?;
        return scalar(Value::Number(determinant(a)?));
    }
    if matches!(req.action, Inverse) {
        return scalar(Value::Matrix(invert_matrix(a)?));
    }
    if matches!(req.action, Transpose) {
        return scalar(Value::Matrix(
            (0..n)
                .map(|j| a.iter().map(|row| row[j]).collect())
                .collect(),
        ));
    }
    let b = req
        .b
        .as_ref()
        .ok_or_else(|| domain("A second matrix is required."))?;
    let (p, q) = dimensions(b)?;
    let mut out = vec![vec![Dec::ZERO; q]; m];
    match req.action {
        Add | Sub if (m, n) == (p, q) => {
            for (i, row) in out.iter_mut().enumerate() {
                for (j, v) in row.iter_mut().enumerate() {
                    *v = if matches!(req.action, Add) {
                        a[i][j].add(b[i][j])?
                    } else {
                        a[i][j].sub(b[i][j])?
                    };
                }
            }
        }
        Mul if n == p => {
            for (i, row) in out.iter_mut().enumerate() {
                for (j, v) in row.iter_mut().enumerate() {
                    *v = (0..n).try_fold(Dec::ZERO, |sum, k| sum.add(a[i][k].mul(b[k][j])?))?;
                }
            }
        }
        _ => return Err(domain("Matrix dimensions do not match the operation.")),
    }
    scalar(Value::Matrix(out))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinearFamily {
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
    for (row, b) in a.iter_mut().zip(rhs) {
        row.push(b);
    }
    let (r, pivots) = reduced(&a)?;
    let rank = pivots.iter().filter(|&&c| c < cols).count();
    let free: Vec<_> = (0..cols).filter(|i| !pivots.contains(i)).collect();
    if pivots.contains(&cols) {
        return Ok(LinearFamily {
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
    Ok(LinearFamily {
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

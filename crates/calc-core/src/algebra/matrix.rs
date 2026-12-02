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
    if matches!(req.action, Det | Inverse) {
        square(a)?;
        let det = determinant(a)?;
        if matches!(req.action, Det) {
            return scalar(Value::Number(det));
        }
        if det.is_zero() {
            return Err(domain("The matrix is singular."));
        }
        let inverse = (0..m)
            .map(|i| {
                (0..n)
                    .map(|j| cofactor(a, j, i)?.div(det))
                    .collect::<Result<_>>()
            })
            .collect::<Result<_>>()?;
        return scalar(Value::Matrix(inverse));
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

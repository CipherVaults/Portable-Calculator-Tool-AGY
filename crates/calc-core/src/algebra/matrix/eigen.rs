use super::*;

pub(super) fn eigen(a: &ComplexMatrix) -> Result<MatrixOutput> {
    let n = a.len();
    if n > 4
        || (n > 2
            && (a.iter().flatten().any(|z| !z.im.is_zero())
                || (0..n).any(|i| (0..i).any(|j| a[i][j] != a[j][i]))))
    {
        return Err(domain(
            "Eigenvalues support orders one and two, and real symmetric orders three and four.",
        ));
    }
    let (mut eigenvalues, assurance) = if (0..n).all(|i| (0..i).all(|j| a[i][j].is_zero()))
        || (0..n).all(|i| (0..i).all(|j| a[j][i].is_zero()))
    {
        (
            (0..n).map(|i| a[i][i]).collect(),
            Assurance::exact(
                "triangular_diagonal",
                "Triangular matrices in the supported orders.",
            ),
        )
    } else if n == 2 {
        (
            two(a)?,
            Assurance::decimal(
                "quadratic_formula",
                "Real or complex matrices of order two.",
            ),
        )
    } else {
        let (roots, remaining) = jacobi(real_parts(a))?;
        let mut info = Assurance::decimal(
            "symmetric_jacobi",
            "Real symmetric matrices of order three or four.",
        );
        info.residual = Some(remaining);
        info.convergence = "converged";
        info.tolerance = Some(Dec::from_parts(false, 1, -33)?);
        info.limitations.push("Residual is the largest remaining off-diagonal magnitude in the transformed matrix. Termination uses a relative pair threshold of 1e-33, with at most 32 sweeps.");
        (roots, info)
    };
    eigenvalues.sort_by_key(|z| (z.re, z.im));
    Ok(MatrixOutput::Eigen {
        eigenvalues,
        assurance,
    })
}

fn two(a: &ComplexMatrix) -> Result<Vec<Complex>> {
    let mid = a[0][0].scale(Dec::HALF)?.add(a[1][1].scale(Dec::HALF)?)?;
    let delta = a[0][0].scale(Dec::HALF)?.sub(a[1][1].scale(Dec::HALF)?)?;
    let discriminant =
        |d: Complex, b: Complex, c: Complex| -> Result<Complex> { complex_dot(&[d, b], &[d, c]) };
    let offset = match discriminant(delta, a[0][1], a[1][0]) {
        Ok(disc) => disc.sqrt()?,
        Err(NumError::Overflow | NumError::Underflow) => {
            // Scaling the radicand preserves representable roots of very large/small matrices.
            let s = delta.size().max(a[0][1].size()).max(a[1][0].size());
            let divisor = Complex::real(s);
            discriminant(
                delta.div(divisor)?,
                a[0][1].div(divisor)?,
                a[1][0].div(divisor)?,
            )?
            .sqrt()?
            .scale(s)?
        }
        Err(e) => return Err(e),
    };
    let mut roots = [mid.add(offset)?, mid.sub(offset)?];
    if roots[0].size() < roots[1].size() {
        roots.swap(0, 1);
    }
    // Recover a cancellation-prone small root via the product identity.
    if !roots[0].is_zero()
        && (roots[1].is_zero() || roots[1].size().sci_exp() < roots[0].size().sci_exp() - 1)
    {
        let neg_b = a[0][1].scale(Dec::NEG_ONE)?;
        if let Ok(candidate) =
            complex_dot(&[a[0][0], neg_b], &[a[1][1], a[1][0]]).and_then(|det| det.div(roots[0]))
        {
            roots[1] = candidate;
        }
    }
    Ok(roots.to_vec())
}

fn jacobi(mut a: Matrix) -> Result<(Vec<Complex>, Dec)> {
    let n = a.len();
    let tolerance = Dec::from_parts(false, 1, -33)?;
    for _ in 0..32 {
        let mut changed = false;
        let mut remaining = Dec::ZERO;
        for p in 0..n {
            for q in p + 1..n {
                let off = a[p][q];
                if off.is_zero() {
                    continue;
                }
                let local = a[p][p].abs().min(a[q][q].abs());
                // Skip a negligible coupling only relative to both diagonal magnitudes.
                if !local.is_zero() && off.abs() <= local.mul(tolerance).unwrap_or(Dec::ZERO) {
                    remaining = remaining.max(off.abs());
                    continue;
                }
                changed = true;
                let gap = a[q][q].mul(Dec::HALF)?.sub(a[p][p].mul(Dec::HALF)?)?;
                let scale = gap.abs().max(off.abs());
                let g = gap.div(scale)?;
                let h = off.div(scale)?;
                let radius = norm(&[g, h])?;
                let t = h.div(g.add(if g.is_negative() {
                    radius.neg()
                } else {
                    radius
                })?)?;
                let c = Dec::ONE.div(norm(&[Dec::ONE, t])?)?;
                let s = t.mul(c)?;
                let shift = t.mul(off)?;
                a[p][p] = a[p][p].sub(shift)?;
                a[q][q] = a[q][q].add(shift)?;
                a[p][q] = Dec::ZERO;
                a[q][p] = Dec::ZERO;
                for k in (0..n).filter(|&k| k != p && k != q) {
                    let x = a[k][p];
                    let y = a[k][q];
                    let xp = Dec::difference_of_products(c, x, s, y)?;
                    let yq = Dec::dot_product(&[s, c], &[x, y])?;
                    a[k][p] = xp;
                    a[p][k] = xp;
                    a[k][q] = yq;
                    a[q][k] = yq;
                }
            }
        }
        if !changed {
            return Ok(((0..n).map(|i| Complex::real(a[i][i])).collect(), remaining));
        }
    }
    Err(domain(
        "Symmetric Jacobi eigenvalue iteration did not converge in 32 sweeps.",
    ))
}

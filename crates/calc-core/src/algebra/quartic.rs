//! Factor the depressed quartic into two real quadratics using its cubic resolvent.
use super::*;

fn square_roots(z: Complex) -> Result<[Complex; 2]> {
    let root = if z.im.is_zero() {
        if z.re.is_negative() {
            Complex {
                re: Dec::ZERO,
                im: z.re.neg().sqrt()?,
            }
        } else {
            Complex::real(z.re.sqrt()?)
        }
    } else {
        let radius = norm(&[z.re, z.im])?;
        let large = radius.add(z.re.abs())?.mul(Dec::HALF)?.sqrt()?;
        let small = z.im.abs().div(Dec::TWO.mul(large)?)?;
        let (re, im) = if z.re.is_negative() {
            (small, large)
        } else {
            (large, small)
        };
        Complex {
            re,
            im: if z.im.is_negative() { im.neg() } else { im },
        }
    };
    Ok([
        root,
        Complex {
            re: root.re.neg(),
            im: root.im.neg(),
        },
    ])
}

pub(super) fn roots(a: Dec, b: Dec, c: Dec, d: Dec, e: Dec) -> Result<Vec<Complex>> {
    if e.is_zero() {
        let mut roots = polynomial(&[a, b, c, d])?;
        roots.push(Complex::real(Dec::ZERO));
        return Ok(roots);
    }
    let h = b.div(a)?.div(Dec::from_i64(4))?;
    let h2 = h.mul(h)?;
    let (c, d, e) = (c.div(a)?, d.div(a)?, e.div(a)?);
    let p = c.sub(Dec::from_i64(6).mul(h2)?)?;
    let q = d.add(h.mul(Dec::from_i64(8).mul(h2)?.sub(Dec::TWO.mul(c)?)?)?)?;
    let r = e.add(h.mul(h.mul(c.sub(Dec::from_i64(3).mul(h2)?)?)?.sub(d)?)?)?;
    let mut roots = Vec::new();
    if q.is_zero() {
        for z in quadratic(Dec::ONE, p, r)? {
            roots.extend(square_roots(z)?);
        }
    } else {
        let resolvent = cubic(
            Dec::ONE,
            Dec::TWO.mul(p)?,
            p.mul(p)?.sub(Dec::from_i64(4).mul(r)?)?,
            q.mul(q)?.neg(),
        )?;
        let z = resolvent
            .iter()
            .filter(|z| z.im.is_zero() && z.re.is_positive())
            .map(|z| z.re)
            .max()
            .ok_or_else(|| domain("Could not isolate the quartic resolvent."))?;
        let u = z.sqrt()?;
        let t = p.add(z)?;
        let delta = q.div(u)?;
        roots.extend(quadratic(Dec::ONE, u, t.sub(delta)?.mul(Dec::HALF)?)?);
        roots.extend(quadratic(Dec::ONE, u.neg(), t.add(delta)?.mul(Dec::HALF)?)?);
    }
    for z in &mut roots {
        z.re = z.re.sub(h)?;
        let radius = z.re.abs().add(z.im.abs())?;
        let coefficients = [b.div(a)?, c, d, e];
        let mut residual = Complex::real(Dec::ONE);
        let mut scale = Dec::ONE;
        for coeff in coefficients {
            residual = residual.mul(*z)?;
            residual.re = residual.re.add(coeff)?;
            scale = scale.mul(radius)?.add(coeff.abs())?;
        }
        if residual.re.abs().max(residual.im.abs()) > scale.mul(Dec::from_parts(false, 1, -25)?)? {
            return Err(domain("Quartic roots are unresolved at working precision."));
        }
    }
    Ok(roots)
}

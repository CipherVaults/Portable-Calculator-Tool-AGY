//! Degree-5 and degree-6 polynomial root solver at 34-digit `Dec` precision.
//!
//! Combines:
//! 1. Zero-root deflation.
//! 2. Exact `Fraction` square-free GCD splitting (`P / gcd(P, P')`) so rational
//!    repeated real or complex roots of any multiplicity reduce without precision loss.
//! 3. Even-degree-6 (`a x^6 + c x^4 + e x^2 + g = 0`) closed-form cubic reduction.
//! 4. Scale-normalized Aberth-Ehrlich iteration + Newton polishing + residual verification.
#![forbid(unsafe_code)]

use super::*;
use crate::fraction::Fraction;

type RatPoly = Vec<Fraction>;

fn trim_rat(poly: &mut RatPoly) {
    while poly.last().is_some_and(|c| c.num == 0) {
        poly.pop();
    }
}

pub(super) fn rat_div_rem(mut a: RatPoly, b: &RatPoly) -> Option<(RatPoly, RatPoly)> {
    let lead = *b.last()?;
    if lead.num == 0 {
        return None;
    }
    let inv = Fraction::new(lead.den, lead.num)?;
    let zero = Fraction { num: 0, den: 1 };
    let mut quotient = vec![zero; a.len().saturating_sub(b.len()) + 1];
    while a.len() >= b.len() {
        let shift = a.len() - b.len();
        let f = a.last()?.mul(inv)?;
        quotient[shift] = f;
        for (i, &v) in b.iter().enumerate() {
            let d = f.mul(v)?;
            a[i + shift] = a[i + shift].add(Fraction {
                num: d.num.checked_neg()?,
                den: d.den,
            })?;
        }
        trim_rat(&mut a);
    }
    trim_rat(&mut quotient);
    Some((quotient, a))
}

pub(super) fn rat_derivative(p: &RatPoly) -> Option<RatPoly> {
    let mut out = Vec::with_capacity(p.len().saturating_sub(1));
    for (i, &c) in p.iter().enumerate().skip(1) {
        out.push(c.mul(Fraction {
            num: i as i128,
            den: 1,
        })?);
    }
    trim_rat(&mut out);
    Some(out)
}

pub(super) fn rat_gcd(mut a: RatPoly, mut b: RatPoly) -> Option<RatPoly> {
    trim_rat(&mut a);
    trim_rat(&mut b);
    while !b.is_empty() {
        let (_, r) = rat_div_rem(a, &b)?;
        a = b;
        b = r;
    }
    if let Some(&lead) = a.last() {
        if lead.num != 0 {
            let inv = Fraction::new(lead.den, lead.num)?;
            for c in &mut a {
                *c = c.mul(inv)?;
            }
        }
    }
    Some(a)
}

fn rat_to_desc_dec(poly: &RatPoly) -> Option<Vec<Dec>> {
    let mut out = Vec::with_capacity(poly.len());
    for f in poly.iter().rev() {
        let n = Dec::from_parts(f.num < 0, f.num.unsigned_abs(), 0).ok()?;
        let d = Dec::from_parts(false, f.den.unsigned_abs(), 0).ok()?;
        out.push(n.div(d).ok()?);
    }
    Some(out)
}

fn try_square_free_split(coeffs: &[Dec]) -> Option<(Vec<Dec>, Vec<Dec>)> {
    let mut asc = Vec::with_capacity(coeffs.len());
    for c in coeffs.iter().rev() {
        asc.push(Fraction::literal(&c.to_canonical_string())?);
    }
    trim_rat(&mut asc);
    let dp = rat_derivative(&asc)?;
    let g = rat_gcd(asc.clone(), dp)?;
    if g.len() < 2 {
        return None;
    }
    let (q, rem) = rat_div_rem(asc, &g)?;
    if !rem.is_empty() || q.len() < 2 {
        return None;
    }
    Some((rat_to_desc_dec(&q)?, rat_to_desc_dec(&g)?))
}

fn solve_any_degree(coeffs: &[Dec]) -> Result<Vec<Complex>> {
    match coeffs.len() {
        0 | 1 => Ok(Vec::new()),
        2 => Ok(vec![Complex::real(coeffs[1].neg().div(coeffs[0])?)]),
        3..=5 => polynomial(coeffs),
        6 | 7 => roots(coeffs),
        _ => Err(domain("Unsupported polynomial degree.")),
    }
}

/// Evaluate monic/general polynomial `coeffs` (descending powers) and its derivative at `z`.
fn eval_poly_and_deriv(coeffs: &[Dec], z: Complex) -> Result<(Complex, Complex, Dec)> {
    let mut p = Complex::real(coeffs[0]);
    let mut dp = Complex::real(Dec::ZERO);
    let radius = z.re.abs().add(z.im.abs())?;
    let mut scale = coeffs[0].abs();
    for &c in coeffs.iter().skip(1) {
        dp = dp.mul(z)?;
        dp.re = dp.re.add(p.re)?;
        dp.im = dp.im.add(p.im)?;
        p = p.mul(z)?;
        p.re = p.re.add(c)?;
        scale = scale.mul(radius)?.add(c.abs())?;
    }
    Ok((p, dp, scale))
}

fn eval_real_and_deriv(coeffs: &[Dec], x: Dec) -> Result<(Dec, Dec, Dec)> {
    let mut p = coeffs[0];
    let mut dp = Dec::ZERO;
    let ax = x.abs();
    let mut scale = coeffs[0].abs();
    for &c in coeffs.iter().skip(1) {
        dp = horner(x, dp, p)?;
        p = horner(x, p, c)?;
        scale = scale.mul(ax)?.add(c.abs())?;
    }
    Ok((p, dp, scale))
}

fn polish_complex(coeffs: &[Dec], mut z: Complex) -> Result<Complex> {
    let (mut p, mut dp, _) = eval_poly_and_deriv(coeffs, z)?;
    let mut best_err = p.re.abs().max(p.im.abs());
    for _ in 0..16 {
        if best_err.is_zero() || (dp.re.is_zero() && dp.im.is_zero()) {
            break;
        }
        let Ok(step) = p.div(dp) else {
            break;
        };
        let next = Complex {
            re: z.re.sub(step.re)?,
            im: z.im.sub(step.im)?,
        };
        let Ok((np, ndp, _)) = eval_poly_and_deriv(coeffs, next) else {
            break;
        };
        let next_err = np.re.abs().max(np.im.abs());
        if next_err < best_err {
            z = next;
            p = np;
            dp = ndp;
            best_err = next_err;
            if step.re.abs().max(step.im.abs())
                <= z.re
                    .abs()
                    .max(z.im.abs())
                    .max(Dec::ONE)
                    .mul(Dec::from_parts(false, 1, -33)?)?
            {
                break;
            }
        } else {
            break;
        }
    }
    Ok(z)
}

fn polish_real(coeffs: &[Dec], mut x: Dec) -> Result<Dec> {
    let (mut p, mut dp, _) = eval_real_and_deriv(coeffs, x)?;
    let mut best_err = p.abs();
    for _ in 0..12 {
        if best_err.is_zero() || dp.is_zero() {
            break;
        }
        let Ok(step) = p.div(dp) else {
            break;
        };
        let next = x.sub(step)?;
        let Ok((np, ndp, _)) = eval_real_and_deriv(coeffs, next) else {
            break;
        };
        let next_err = np.abs();
        if next_err < best_err {
            x = next;
            p = np;
            dp = ndp;
            best_err = next_err;
        } else {
            break;
        }
    }
    Ok(x)
}

pub(super) fn roots(coeffs: &[Dec]) -> Result<Vec<Complex>> {
    let mut trimmed = coeffs.to_vec();
    let mut zero_count = 0usize;
    while trimmed.len() > 2 && trimmed.last().is_some_and(|c| c.is_zero()) {
        trimmed.pop();
        zero_count += 1;
    }
    if trimmed.len() <= 5 {
        let mut out = solve_any_degree(&trimmed)?;
        out.extend(core::iter::repeat_n(Complex::real(Dec::ZERO), zero_count));
        return Ok(out);
    }

    // Exact square-free factorization over Fraction handles rational repeated roots of any multiplicity.
    if let Some((q, g)) = try_square_free_split(&trimmed) {
        let mut out = solve_any_degree(&q)?;
        out.extend(solve_any_degree(&g)?);
        out.extend(core::iter::repeat_n(Complex::real(Dec::ZERO), zero_count));
        return Ok(out);
    }

    // Closed-form reduction for even degree-6 polynomials: a*x^6 + c*x^4 + e*x^2 + g = 0.
    if trimmed.len() == 7 && trimmed[1].is_zero() && trimmed[3].is_zero() && trimmed[5].is_zero() {
        let u_roots = polynomial(&[trimmed[0], trimmed[2], trimmed[4], trimmed[6]])?;
        let mut out = Vec::with_capacity(6 + zero_count);
        for u in u_roots {
            let s = u.sqrt()?;
            out.push(s);
            out.push(Complex {
                re: s.re.neg(),
                im: s.im.neg(),
            });
        }
        out.extend(core::iter::repeat_n(Complex::real(Dec::ZERO), zero_count));
        return Ok(out);
    }

    let deg = trimmed.len() - 1;
    let lead = trimmed[0];
    let monic: Vec<Dec> = trimmed.iter().map(|c| c.div(lead)).collect::<Result<_>>()?;

    // Compute Fujiwara / geometric root scale S = max_{k=1..deg} |m_k|^(1/k) so scaled roots sit near unit circle.
    let mut scale_s = Dec::ZERO;
    for (k, &ck) in monic.iter().enumerate().skip(1) {
        if !ck.is_zero() {
            let mag = ck.abs().pow_rational(1, k as i128)?;
            if mag > scale_s {
                scale_s = mag;
            }
        }
    }
    if scale_s.is_zero() {
        scale_s = Dec::ONE;
    }

    // Scaled polynomial Q(w) = P(S * w) / S^deg = w^deg + sum_{k=1..deg} (m_k / S^k) * w^(deg-k)
    let mut scaled = Vec::with_capacity(monic.len());
    let mut s_pow = Dec::ONE;
    for (k, &ck) in monic.iter().enumerate() {
        if k == 0 {
            scaled.push(Dec::ONE);
        } else {
            s_pow = s_pow.mul(scale_s)?;
            scaled.push(ck.div(s_pow)?);
        }
    }

    // Asymmetric initial root estimates on shifted circle around centroid -a_1 / deg.
    let centroid = scaled[1].neg().div(Dec::from_i64(deg as i64))?;
    let two_pi = Dec::TWO.mul(Dec::PI)?;
    let offset = Dec::parse("0.17320508")?;
    let mut w: Vec<Complex> = Vec::with_capacity(deg);
    for j in 0..deg {
        let theta = two_pi
            .mul(Dec::from_i64(j as i64))?
            .div(Dec::from_i64(deg as i64))?
            .add(offset)?;
        let radius = Dec::ONE.add(
            Dec::from_i64((j + 1) as i64)
                .mul(Dec::parse("0.11")?)?
                .div(Dec::from_i64(deg as i64))?,
        )?;
        let pt = Complex::polar(radius, theta, AngleUnit::Rad)?;
        w.push(Complex {
            re: pt.re.add(centroid)?,
            im: pt.im,
        });
    }

    let step_tol = Dec::from_parts(false, 1, -31)?;
    let p_tol = Dec::from_parts(false, 1, -32)?;
    let damp_cap = Dec::from_i64(4);
    let tiny_shift_re = Dec::from_parts(false, 1, -12)?;
    let tiny_shift_im = Dec::from_parts(false, 13, -13)?;

    // Aberth-Ehrlich iteration (cubic convergence for simple roots).
    for iter in 0..260 {
        let mut max_step = Dec::ZERO;
        for j in 0..deg {
            let zj = w[j];
            let (p, dp, sc) = eval_poly_and_deriv(&scaled, zj)?;
            if p.re.abs().max(p.im.abs()) <= sc.mul(p_tol)? {
                continue;
            }
            if dp.re.is_zero() && dp.im.is_zero() {
                w[j] = Complex {
                    re: zj.re.add(tiny_shift_re)?,
                    im: zj.im.add(tiny_shift_im)?,
                };
                max_step = Dec::ONE;
                continue;
            }
            let Ok(newton) = p.div(dp) else {
                continue;
            };
            let mut sum = Complex::real(Dec::ZERO);
            for (k, &wk) in w.iter().enumerate() {
                if k == j {
                    continue;
                }
                let diff = Complex {
                    re: zj.re.sub(wk.re)?,
                    im: zj.im.sub(wk.im)?,
                };
                if diff.re.is_zero() && diff.im.is_zero() {
                    continue;
                }
                if let Ok(inv) = Complex::real(Dec::ONE).div(diff) {
                    sum.re = sum.re.add(inv.re)?;
                    sum.im = sum.im.add(inv.im)?;
                }
            }
            let prod = newton.mul(sum)?;
            let denom = Complex {
                re: Dec::ONE.sub(prod.re)?,
                im: prod.im.neg(),
            };
            let mut delta = if denom.re.is_zero() && denom.im.is_zero() {
                newton
            } else {
                newton.div(denom).unwrap_or(newton)
            };
            let delta_mag = delta.re.abs().max(delta.im.abs());
            if delta_mag > damp_cap {
                let shrink = damp_cap.div(delta_mag)?;
                delta.re = delta.re.mul(shrink)?;
                delta.im = delta.im.mul(shrink)?;
            }
            w[j] = Complex {
                re: zj.re.sub(delta.re)?,
                im: zj.im.sub(delta.im)?,
            };
            let cur_step = delta.re.abs().max(delta.im.abs());
            if cur_step > max_step {
                max_step = cur_step;
            }
        }
        if iter >= 2 && max_step <= step_tol {
            break;
        }
    }

    // Unscale, polish on original monic polynomial, snap real roots, and verify residuals.
    let imag_snap_tol = Dec::from_parts(false, 1, -22)?;
    let residual_tol = Dec::from_parts(false, 1, -18)?;
    let mut out = Vec::with_capacity(deg + zero_count);

    for wj in w {
        let mut z = Complex {
            re: wj.re.mul(scale_s)?,
            im: wj.im.mul(scale_s)?,
        };
        z = polish_complex(&monic, z)?;
        let z_mag = z.re.abs().max(Dec::ONE);
        if !z.im.is_zero() && z.im.abs() <= z_mag.mul(imag_snap_tol)? {
            let rx = polish_real(&monic, z.re)?;
            let (rp, _, rscale) = eval_real_and_deriv(&monic, rx)?;
            let (cp, _, _) = eval_poly_and_deriv(&monic, z)?;
            let c_err = cp.re.abs().max(cp.im.abs());
            if rp.abs() <= rscale.mul(residual_tol)?
                && (rp.abs() <= c_err.mul(Dec::TEN)? || rp.abs() <= rscale.mul(imag_snap_tol)?)
            {
                z = Complex::real(rx);
            }
        }
        let (res, _, sc) = eval_poly_and_deriv(&monic, z)?;
        if res.re.abs().max(res.im.abs()) > sc.mul(residual_tol)? {
            return Err(domain(
                "Polynomial roots could not be resolved at working precision.",
            ));
        }
        out.push(z);
    }

    // Symmetrize conjugate pairs so (re, +im) and (re, -im) match cleanly to full precision.
    let pair_tol = Dec::from_parts(false, 1, -20)?;
    let mut paired = vec![false; out.len()];
    for i in 0..out.len() {
        if paired[i] || out[i].im.is_zero() {
            continue;
        }
        let zi = out[i];
        let mut best_j = None;
        let mut best_dist = None;
        for j in (i + 1)..out.len() {
            if paired[j] || out[j].im.is_zero() || out[j].im.is_negative() == zi.im.is_negative() {
                continue;
            }
            let dr = zi.re.sub(out[j].re)?.abs();
            let di = zi.im.add(out[j].im)?.abs();
            let dist = dr.max(di);
            let thresh = zi.re.abs().max(zi.im.abs()).max(Dec::ONE).mul(pair_tol)?;
            if dist <= thresh && best_dist.is_none_or(|b| dist < b) {
                best_dist = Some(dist);
                best_j = Some(j);
            }
        }
        if let Some(j) = best_j {
            let (ri, _, _) = eval_poly_and_deriv(&monic, out[i])?;
            let (rj, _, _) = eval_poly_and_deriv(&monic, out[j])?;
            let ei = ri.re.abs().max(ri.im.abs());
            let ej = rj.re.abs().max(rj.im.abs());
            if ei <= ej {
                out[j] = Complex {
                    re: out[i].re,
                    im: out[i].im.neg(),
                };
            } else {
                out[i] = Complex {
                    re: out[j].re,
                    im: out[j].im.neg(),
                };
            }
            paired[i] = true;
            paired[j] = true;
        }
    }

    out.extend(core::iter::repeat_n(Complex::real(Dec::ZERO), zero_count));
    Ok(out)
}

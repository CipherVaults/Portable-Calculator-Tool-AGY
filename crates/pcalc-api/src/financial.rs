//! Signed cash-flow calculations. Monetary amounts and rates stay decimal through serialization.
use crate::ApiError;
use calc_num::{Dec, NumError};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

mod calendar;
mod depreciation;

type Result<T> = std::result::Result<T, ApiError>;
type DecimalResult = std::result::Result<Dec, NumError>;

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub(super) enum Target {
    Pv,
    Fv,
    Pmt,
    N,
    Rate,
    Irr,
    Npv,
    Nfv,
    Pbp,
    Apr,
    Eff,
    Cost,
    Sell,
    Margin,
    Between,
    After,
    Before,
    Sl,
    Fp,
    Syd,
    Db,
    Price,
    Yield,
}

#[derive(Deserialize)]
#[serde(
    tag = "mode",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Request {
    Simple {
        days: u32,
        rate: Dec,
        pv: Dec,
        basis: u16,
    },
    Tvm {
        solve: Target,
        n: Option<Dec>,
        rate: Option<Dec>,
        pv: Option<Dec>,
        pmt: Option<Dec>,
        fv: Option<Dec>,
        payments: u16,
        compounds: u16,
        begin: bool,
    },
    Cash {
        solve: Target,
        rate: Option<Dec>,
        flows: Vec<Dec>,
    },
    Amortization {
        rate: Dec,
        pv: Dec,
        pmt: Dec,
        payments: u16,
        compounds: u16,
        begin: bool,
        pm1: u16,
        pm2: u16,
    },
    Conversion {
        solve: Target,
        rate: Dec,
        compounds: u16,
    },
    Margin {
        solve: Target,
        cost: Option<Dec>,
        sell: Option<Dec>,
        margin: Option<Dec>,
    },
    Days {
        solve: Target,
        start: String,
        end: Option<String>,
        days: Option<u32>,
        basis: u16,
    },
    Depreciation {
        solve: Target,
        life: u16,
        cost: Dec,
        salvage: Dec,
        rate: Option<Dec>,
        months: u8,
    },
    Bond {
        solve: Target,
        start: String,
        end: String,
        redemption: Dec,
        coupon: Dec,
        frequency: u16,
        basis: u16,
        rate: Option<Dec>,
        price: Option<Dec>,
    },
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Output {
    values: BTreeMap<&'static str, String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    schedule: Vec<depreciation::Year>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    coupons: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    roots: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    residual: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    method: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    arithmetic_tier: Option<&'static str>,
}

impl Output {
    fn values(pairs: &[(&'static str, Dec)]) -> Self {
        Self {
            values: pairs
                .iter()
                .map(|(name, v)| (*name, v.to_canonical_string()))
                .collect(),
            arithmetic_tier: Some("decimal34"),
            ..Self::default()
        }
    }
}

fn invalid(field: &str, message: &str) -> ApiError {
    ApiError::new("domain_error", Some(field.to_owned()), message)
}

fn wrong_target() -> ApiError {
    invalid("solve", "Choose a result supported by this calculation.")
}

fn require<T>(v: Option<T>, name: &str) -> Result<T> {
    v.ok_or_else(|| invalid(name, "A required input is missing."))
}

fn d(v: impl Into<i64>) -> Dec {
    Dec::from_i64(v.into())
}

fn validate_basis(basis: u16) -> Result<()> {
    if matches!(basis, 360 | 365) {
        Ok(())
    } else {
        Err(invalid("basis", "Days per year must be 360 or 365."))
    }
}

fn periodic(rate: Dec, payments: u16, compounds: u16) -> Result<Dec> {
    if payments == 0 || compounds == 0 {
        return Err(invalid("frequency", "Frequencies must be positive."));
    }
    let sub = rate.div(Dec::HUNDRED)?.div(d(compounds))?;
    if sub <= Dec::NEG_ONE {
        return Err(invalid(
            "rate",
            "The periodic growth factor must be positive.",
        ));
    }
    if payments == compounds || sub.is_zero() {
        return Ok(sub);
    }
    Ok(Dec::ONE
        .add(sub)?
        .pow(d(compounds).div(d(payments))?)?
        .sub(Dec::ONE)?)
}

// Exponentiate a (growth, annuity) pair without subtracting nearly equal
// powers. This preserves the 34-digit principal at small rates and zero.
fn factors(rate: Dec, n: Dec, begin: bool) -> DecimalResultPair {
    let growth = Dec::ONE.add(rate)?;
    let (factor, mut annuity) = if rate.is_zero() {
        (Dec::ONE, n)
    } else if let Some(mut k) = n.to_u64_exact() {
        let (mut f, mut a) = (Dec::ONE, Dec::ZERO);
        let (mut g, mut b) = (growth, Dec::ONE);
        while k > 0 {
            if k % 2 == 1 {
                a = a.mul(g)?.add(b)?;
                f = f.mul(g)?;
            }
            k /= 2;
            if k > 0 {
                b = b.mul(g.add(Dec::ONE)?)?;
                g = g.mul(g)?;
            }
        }
        (f, a)
    } else {
        let f = growth.pow(n)?;
        (f, f.sub(Dec::ONE)?.div(rate)?)
    };
    if begin {
        annuity = annuity.mul(growth)?;
    }
    Ok((factor, annuity))
}

type DecimalResultPair = std::result::Result<(Dec, Dec), NumError>;

// Locate the first sign change outward from zero in positive and negative
// directions. Each branch stays inside the financially meaningful rate > -1.
fn rate_root(f: impl Fn(Dec) -> DecimalResult) -> Result<Dec> {
    let zero = f(Dec::ZERO)?;
    if zero.is_zero() {
        return Ok(Dec::ZERO);
    }
    let mut prev = [(Dec::ZERO, zero); 2];
    let mut step = Dec::parse("0.01")?;
    for _ in 0..80 {
        let negative = step.div(Dec::ONE.add(step)?)?.neg();
        for (i, r) in [step, negative].into_iter().enumerate() {
            if let Ok(v) = f(r) {
                if v.is_zero() {
                    return Ok(r);
                }
                let (last, lv) = prev[i];
                if lv.is_negative() != v.is_negative() {
                    let (mut a, mut b) = (last, r);
                    for _ in 0..128 {
                        let m = a.add(b)?.div(Dec::TWO)?;
                        if m == a || m == b {
                            return Ok(m);
                        }
                        let value = f(m)?;
                        if value.is_zero() {
                            return Ok(m);
                        }
                        if value.is_negative() == lv.is_negative() {
                            a = m;
                        } else {
                            b = m;
                        }
                    }
                    return Ok(a.add(b)?.div(Dec::TWO)?);
                }
                prev[i] = (r, v);
            }
        }
        step = step.mul(Dec::TWO)?;
    }
    Err(invalid("rate", "No rate root was bracketed."))
}

struct IrrSolution {
    chosen: Dec,
    roots: Vec<Dec>,
    status: &'static str,
    residual: Dec,
    method: &'static str,
}

/// Evaluate `P(x) = sum_{k=0..=d} c[k] * x^k`, `P'(x)`, `P''(x)`, and `scale = sum |c[k]| * |x|^k`
/// using exact 34-digit decimal Horner's method.
fn eval_poly_dec(c: &[Dec], x: Dec) -> std::result::Result<(Dec, Dec, Dec, Dec), NumError> {
    let mut p = Dec::ZERO;
    let mut dp = Dec::ZERO;
    let mut ddp = Dec::ZERO;
    let mut scale = Dec::ZERO;
    let ax = x.abs();
    for &coef in c.iter().rev() {
        ddp = ddp.mul(x)?.add(dp)?;
        dp = dp.mul(x)?.add(p)?;
        p = p.mul(x)?.add(coef)?;
        scale = scale.mul(ax)?.add(coef.abs())?;
    }
    Ok((p, dp, ddp.mul(Dec::TWO)?, scale))
}

fn eval_p_f64(a: &[f64], x: f64) -> (f64, f64) {
    let mut p = 0.0;
    let mut dp = 0.0;
    for &coef in a.iter().rev() {
        dp = dp * x + p;
        p = p * x + coef;
    }
    (p, dp)
}

fn c_mul(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}

fn c_div(a: (f64, f64), b: (f64, f64)) -> Option<(f64, f64)> {
    let denom = b.0 * b.0 + b.1 * b.1;
    if denom == 0.0 || !denom.is_finite() {
        return None;
    }
    Some((
        (a.0 * b.0 + a.1 * b.1) / denom,
        (a.1 * b.0 - a.0 * b.1) / denom,
    ))
}

/// Aberth-Ehrlich simultaneous complex root finder using pure arithmetic + deterministic `Dec` trig seeds.
fn aberth_real_positive_candidates(a: &[f64]) -> (Vec<f64>, bool) {
    let deg = a.len() - 1;
    let lead = a[deg];
    if deg == 0 || lead == 0.0 || !lead.is_finite() {
        return (Vec::new(), false);
    }
    let ratio = (a[0].abs() / lead.abs()).clamp(1e-12, 1e12);
    let r0 = Dec::parse(&format!("{ratio:.17e}"))
        .and_then(|v| v.pow(Dec::ONE.div(d(deg as i64))?))
        .ok()
        .and_then(|v| v.to_canonical_string().parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(1.0)
        .clamp(0.05, 20.0);

    let two_pi = Dec::PI.mul(Dec::TWO).unwrap_or_else(|_| d(6));
    let mut roots: Vec<(f64, f64)> = Vec::with_capacity(deg);
    for k in 0..deg {
        let angle = two_pi
            .mul(d((k as i64) * 1000 + 137))
            .and_then(|v| v.div(d((deg as i64) * 1000)))
            .unwrap_or(Dec::ZERO);
        let cs = angle
            .cos(calc_num::AngleUnit::Rad)
            .ok()
            .and_then(|v| v.to_canonical_string().parse::<f64>().ok())
            .unwrap_or(1.0);
        let sn = angle
            .sin(calc_num::AngleUnit::Rad)
            .ok()
            .and_then(|v| v.to_canonical_string().parse::<f64>().ok())
            .unwrap_or(0.0);
        roots.push((r0 * cs, r0 * sn));
    }

    let mut all_converged = false;
    for _ in 0..160 {
        let mut max_step = 0.0_f64;
        for i in 0..deg {
            let z = roots[i];
            let mut p = (0.0, 0.0);
            let mut dp = (0.0, 0.0);
            let mut scale = 0.0;
            let z_abs = (z.0 * z.0 + z.1 * z.1).sqrt();
            for &coef in a.iter().rev() {
                dp = (dp.0 * z.0 - dp.1 * z.1 + p.0, dp.0 * z.1 + dp.1 * z.0 + p.1);
                p = (p.0 * z.0 - p.1 * z.1 + coef, p.0 * z.1 + p.1 * z.0);
                scale = scale * z_abs + coef.abs();
            }
            let p_mag = p.0.abs().max(p.1.abs());
            if p_mag <= 1e-14 * scale.max(1.0) {
                continue;
            }
            let Some(w) = c_div(p, dp) else {
                continue;
            };
            let mut sum_inv = (0.0, 0.0);
            for (j, &zj) in roots.iter().enumerate() {
                if i == j {
                    continue;
                }
                if let Some(inv) = c_div((1.0, 0.0), (z.0 - zj.0, z.1 - zj.1)) {
                    sum_inv.0 += inv.0;
                    sum_inv.1 += inv.1;
                }
            }
            let ws = c_mul(w, sum_inv);
            let denom = (1.0 - ws.0, -ws.1);
            if let Some(delta) = c_div(w, denom) {
                if delta.0.is_finite() && delta.1.is_finite() {
                    roots[i] = (z.0 - delta.0, z.1 - delta.1);
                    let step = delta.0.abs().max(delta.1.abs()) / (1.0 + z_abs);
                    if step > max_step {
                        max_step = step;
                    }
                }
            }
        }
        if max_step <= 1e-13 {
            all_converged = true;
            break;
        }
    }

    let mut candidates = Vec::new();
    for &(re, im) in &roots {
        if re.is_finite() && im.is_finite() && re > 0.0 && im.abs() <= 1e-2 * (1.0 + re) {
            candidates.push(re);
        }
    }
    (candidates, all_converged)
}

fn bisect_dec(mut lo: Dec, mut hi: Dec, f: impl Fn(Dec) -> DecimalResult) -> Option<Dec> {
    let vlo = f(lo).ok()?;
    let vhi = f(hi).ok()?;
    if vlo.is_zero() {
        return Some(lo);
    }
    if vhi.is_zero() {
        return Some(hi);
    }
    if vlo.is_negative() == vhi.is_negative() {
        return None;
    }
    for _ in 0..128 {
        let mid = lo.add(hi).ok()?.div(Dec::TWO).ok()?;
        if mid == lo || mid == hi {
            return Some(mid);
        }
        let vm = f(mid).ok()?;
        if vm.is_zero() {
            return Some(mid);
        }
        if vm.is_negative() == vlo.is_negative() {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo.add(hi).ok()?.div(Dec::TWO).ok()
}

/// Refine a candidate positive discount-factor root `x0` in 34-digit `Dec` using Schröder's
/// multiplicity-invariant Newton iteration `x <- x - P*P' / (P'^2 - P*P'')` plus bracketed
/// bisection on `P` or `P'` when available.
fn refine_discount_root(c: &[Dec], x0: Dec) -> Option<Dec> {
    if !x0.is_positive() {
        return None;
    }
    let mut best_x = x0;
    let mut best_res = eval_poly_dec(c, x0).ok()?.0.abs();

    let mut x = x0;
    for _ in 0..48 {
        let Ok((p, dp, ddp, scale)) = eval_poly_dec(c, x) else {
            break;
        };
        if p.abs() < best_res {
            best_res = p.abs();
            best_x = x;
        }
        if p.is_zero() {
            return Some(x);
        }
        let denom = match dp.mul(dp).and_then(|v| v.sub(p.mul(ddp)?)) {
            Ok(v) if !v.is_zero() => v,
            _ => break,
        };
        let step = match p.mul(dp).and_then(|v| v.div(denom)) {
            Ok(v) => v,
            Err(_) => break,
        };
        let next = match x.sub(step) {
            Ok(v) if v.is_positive() => v,
            _ => break,
        };
        x = next;
        let tol = Dec::parse("1e-31").unwrap_or(Dec::ZERO);
        if step.abs() <= tol.mul(Dec::ONE.add(x).unwrap_or(Dec::ONE)).unwrap_or(tol)
            && p.abs() <= tol.mul(scale.max(Dec::ONE)).unwrap_or(tol)
        {
            if let Ok((np, _, _, _)) = eval_poly_dec(c, x) {
                if np.abs() < best_res {
                    best_x = x;
                }
            }
            break;
        }
    }

    // Also try a tight bracket on `P'` around `best_x` to pin even-multiplicity tangent roots to 34 digits.
    let delta = Dec::parse("1e-4").unwrap_or(Dec::ZERO);
    if let (Ok(lo), Ok(hi)) = (
        best_x.mul(Dec::ONE.sub(delta).unwrap_or(Dec::ONE)),
        best_x.mul(Dec::ONE.add(delta).unwrap_or(Dec::ONE)),
    ) {
        if lo.is_positive() {
            if let Some(bx) = bisect_dec(lo, hi, |t| Ok(eval_poly_dec(c, t)?.0)) {
                if let Ok((p, _, _, _)) = eval_poly_dec(c, bx) {
                    if p.abs() < best_res {
                        best_x = bx;
                    }
                }
            } else if let Some(bx) = bisect_dec(lo, hi, |t| Ok(eval_poly_dec(c, t)?.1)) {
                if let Ok((p, _, _, _)) = eval_poly_dec(c, bx) {
                    if p.abs() < best_res {
                        best_x = bx;
                    }
                }
            }
        }
    }

    Some(best_x)
}

fn cash_irr(flows: &[Dec]) -> Result<IrrSolution> {
    let no_root = || invalid("rate", "No valid real rate exists.");
    // Strip leading and trailing zero cash flows: NPV(i) = x^k * Q(x) has the exact same positive roots x > 0.
    let start = flows
        .iter()
        .position(|v| !v.is_zero())
        .unwrap_or(flows.len());
    let end = flows
        .iter()
        .rposition(|v| !v.is_zero())
        .map_or(start, |idx| idx + 1);
    let trimmed = &flows[start..end];
    if trimmed.len() < 2
        || !trimmed.iter().any(|f| f.is_negative())
        || !trimmed.iter().any(|f| f.is_positive())
    {
        return Err(invalid("flows", "IRR requires both receipts and payments."));
    }

    let rate_from_discount = |x: Dec| -> Option<Dec> {
        if !x.is_positive() {
            return None;
        }
        Dec::ONE.div(x).ok()?.sub(Dec::ONE).ok()
    };

    let npv_residual = |r: Dec| -> Dec {
        let Ok(growth) = Dec::ONE.add(r) else {
            return Dec::ZERO;
        };
        flows
            .iter()
            .rev()
            .try_fold(Dec::ZERO, |v, f| v.div(growth)?.add(*f))
            .unwrap_or(Dec::ZERO)
    };

    let is_tangent_root = |c: &[Dec], x: Dec| -> bool {
        let eps = Dec::parse("1e-7").unwrap_or(Dec::ZERO);
        let Ok(xl) = x.mul(Dec::ONE.sub(eps).unwrap_or(Dec::ONE)) else {
            return false;
        };
        let Ok(xr) = x.mul(Dec::ONE.add(eps).unwrap_or(Dec::ONE)) else {
            return false;
        };
        let (Ok((pl, _, _, _)), Ok((pr, _, _, _))) = (eval_poly_dec(c, xl), eval_poly_dec(c, xr))
        else {
            return false;
        };
        !pl.is_zero() && !pr.is_zero() && pl.is_negative() == pr.is_negative()
    };

    // Exact closed forms for degree 1 and degree 2 after trailing-zero normalization.
    if let [c0, c1] = trimmed {
        let growth = c1.neg().div(*c0)?;
        if !growth.is_positive() {
            return Err(no_root());
        }
        let rate = growth.sub(Dec::ONE)?;
        return Ok(IrrSolution {
            chosen: rate,
            roots: vec![rate],
            status: "unique",
            residual: npv_residual(rate),
            method: "closedForm",
        });
    }
    if let [c, b, a] = trimmed {
        // c + b*x + a*x^2 = 0 where x = 1/(1+i).
        let discriminant = b.mul(*b)?.sub(d(4).mul(*a)?.mul(*c)?)?;
        if discriminant.is_negative() {
            return Err(no_root());
        }
        let root = discriminant.sqrt()?;
        let q = b
            .add(if b.is_negative() { root.neg() } else { root })?
            .neg()
            .div(Dec::TWO)?;
        let mut found: Vec<(Dec, bool)> = Vec::new();
        let tangent = discriminant.is_zero();
        for g in [a.div(q), q.div(*c)].into_iter().flatten() {
            if g.is_positive() {
                if let Ok(r) = g.sub(Dec::ONE) {
                    let tol = Dec::parse("1e-24")
                        .unwrap_or(Dec::ZERO)
                        .mul(Dec::ONE.add(r.abs()).unwrap_or(Dec::ONE))
                        .unwrap_or(Dec::ZERO);
                    if found
                        .iter()
                        .all(|(old, _)| old.sub(r).map_or(true, |d| d.abs() > tol))
                    {
                        found.push((r, tangent));
                    }
                }
            }
        }
        if found.is_empty() {
            return Err(no_root());
        }
        found.sort_by_key(|a| a.0);
        let (chosen, chosen_tangent) = found
            .iter()
            .copied()
            .min_by(|a, b| (a.0.abs(), a.0).cmp(&(b.0.abs(), b.0)))
            .unwrap_or(found[0]);
        let status = if found.len() > 1 {
            "multiple"
        } else if chosen_tangent {
            "tangent"
        } else {
            "unique"
        };
        return Ok(IrrSolution {
            chosen,
            roots: found.into_iter().map(|(r, _)| r).collect(),
            status,
            residual: npv_residual(chosen),
            method: "closedForm",
        });
    }

    // General degree d >= 3: normalize coefficients for f64 root isolation, then refine in 34-digit Dec.
    let deg = trimmed.len() - 1;
    let max_coef = trimmed
        .iter()
        .map(|v| v.abs())
        .fold(Dec::ZERO, |m, v| if v > m { v } else { m });
    let norm_f64: Vec<f64> = trimmed
        .iter()
        .map(|v| {
            v.div(max_coef)
                .ok()
                .and_then(|q| q.to_canonical_string().parse::<f64>().ok())
                .unwrap_or(0.0)
        })
        .collect();

    let x_min = (norm_f64[0].abs() / (norm_f64[0].abs() + 1.0)).clamp(1e-9, 0.5);
    let x_max = (1.0 + 1.0 / norm_f64[deg].abs().max(1e-12)).clamp(2.0, 1e9);

    let mut raw_candidates: Vec<Dec> = Vec::new();
    let mut aberth_converged = false;
    let method = if deg <= 64 {
        let (cands, conv) = aberth_real_positive_candidates(&norm_f64);
        aberth_converged = conv;
        for c in cands {
            if let Ok(dc) = Dec::parse(&format!("{c:.17e}")) {
                raw_candidates.push(dc);
            }
        }
        "polynomialAberthDecimal"
    } else {
        "boundedScan"
    };

    // Geometric scan of P(x) and P'(x) on [x_min, x_max] catches all simple crossings and tangent extrema.
    const GRID: usize = 256;
    let step_ratio = Dec::parse(&format!("{:.17e}", x_max / x_min))
        .and_then(|v| v.pow(Dec::ONE.div(d(GRID as i64))?))
        .ok()
        .and_then(|v| v.to_canonical_string().parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 1.0)
        .unwrap_or(1.05);
    let mut prev_x = x_min;
    let (mut prev_p, mut prev_dp) = eval_p_f64(&norm_f64, prev_x);
    for step_idx in 1..=GRID {
        let x = if step_idx == GRID {
            x_max
        } else {
            prev_x * step_ratio
        };
        let (p, dp) = eval_p_f64(&norm_f64, x);
        if p.is_finite() && prev_p.is_finite() && (p == 0.0 || (p < 0.0) != (prev_p < 0.0)) {
            if let (Ok(lo), Ok(hi)) = (
                Dec::parse(&format!("{prev_x:.17e}")),
                Dec::parse(&format!("{x:.17e}")),
            ) {
                if let Some(bx) = bisect_dec(lo, hi, |t| Ok(eval_poly_dec(trimmed, t)?.0)) {
                    raw_candidates.push(bx);
                }
            }
        }
        if dp.is_finite() && prev_dp.is_finite() && (dp == 0.0 || (dp < 0.0) != (prev_dp < 0.0)) {
            if let (Ok(lo), Ok(hi)) = (
                Dec::parse(&format!("{prev_x:.17e}")),
                Dec::parse(&format!("{x:.17e}")),
            ) {
                if let Some(bx) = bisect_dec(lo, hi, |t| Ok(eval_poly_dec(trimmed, t)?.1)) {
                    raw_candidates.push(bx);
                }
            }
        }
        prev_x = x;
        prev_p = p;
        prev_dp = dp;
    }

    // Also include outward sign-change bracket from i = 0 (x = 1) as fallback for very extreme rates.
    if let Ok(r_fallback) = rate_root(|r| {
        let growth = Dec::ONE.add(r)?;
        trimmed
            .iter()
            .rev()
            .try_fold(Dec::ZERO, |v, f| v.div(growth)?.add(*f))
    }) {
        if let Ok(x_fb) = Dec::ONE.div(Dec::ONE.add(r_fallback)?) {
            raw_candidates.push(x_fb);
        }
    }

    let residual_tol = Dec::parse("1e-20")?;
    let dedup_tol = Dec::parse("1e-12")?;
    let mut accepted: Vec<(Dec, bool)> = Vec::new();
    for cand in raw_candidates {
        let Some(rx) = refine_discount_root(trimmed, cand) else {
            continue;
        };
        let Ok((p, _, _, scale)) = eval_poly_dec(trimmed, rx) else {
            continue;
        };
        if p.abs() > residual_tol.mul(scale.max(Dec::ONE))? {
            continue;
        }
        let Some(rate) = rate_from_discount(rx) else {
            continue;
        };
        let tol = dedup_tol.mul(Dec::ONE.add(rate.abs())?)?;
        if accepted
            .iter()
            .all(|(old, _)| old.sub(rate).map_or(true, |diff| diff.abs() > tol))
        {
            accepted.push((rate, is_tangent_root(trimmed, rx)));
        }
    }

    if accepted.is_empty() {
        return Err(if aberth_converged {
            no_root()
        } else {
            invalid("rate", "No rate root was bracketed.")
        });
    }

    accepted.sort_by_key(|a| a.0);
    let (chosen, chosen_tangent) = accepted
        .iter()
        .copied()
        .min_by(|a, b| (a.0.abs(), a.0).cmp(&(b.0.abs(), b.0)))
        .unwrap_or(accepted[0]);
    let status = if accepted.len() > 1 {
        "multiple"
    } else if chosen_tangent {
        "tangent"
    } else {
        "unique"
    };
    Ok(IrrSolution {
        chosen,
        roots: accepted.into_iter().map(|(r, _)| r).collect(),
        status,
        residual: npv_residual(chosen),
        method,
    })
}

pub(super) fn calculate(req: Request) -> Result<Output> {
    use Request::*;
    use Target as T;
    match req {
        Simple {
            days,
            rate,
            pv,
            basis,
        } => {
            validate_basis(basis)?;
            let si = pv
                .neg()
                .mul(rate)?
                .mul(d(days))?
                .div(d(basis))?
                .div(Dec::HUNDRED)?;
            Ok(Output::values(&[("si", si), ("sfv", si.sub(pv)?)]))
        }
        Tvm {
            solve,
            n,
            rate,
            pv,
            pmt,
            fv,
            payments,
            compounds,
            begin,
        } => {
            if payments == 0 || compounds == 0 {
                return Err(invalid("frequency", "Frequencies must be positive."));
            }
            // Only the selected unknown may be omitted.
            let v = |x, field, skip| {
                if skip {
                    Ok(Dec::ZERO)
                } else {
                    require(x, field)
                }
            };
            let pv = v(pv, "pv", matches!(solve, T::Pv))?;
            let fv = v(fv, "fv", matches!(solve, T::Fv))?;
            let pmt = v(pmt, "pmt", matches!(solve, T::Pmt))?;
            let n = v(n, "n", matches!(solve, T::N))?;
            if !matches!(solve, T::N) && !n.is_positive() {
                return Err(invalid("n", "Payment count must be positive."));
            }
            let (name, result) = if matches!(solve, T::Rate) {
                let fixed = n == Dec::ONE
                    && if begin {
                        fv.is_zero() && pv == pmt.neg()
                    } else {
                        pv.is_zero() && fv == pmt.neg()
                    };
                if fixed || (pv.is_zero() && fv.is_zero() && pmt.is_zero()) {
                    return Err(invalid("rate", "The rate is indeterminate."));
                }
                let i = rate_root(|i| {
                    let (g, a) = factors(i, n, begin)?;
                    pv.mul(g)?.add(pmt.mul(a)?)?.add(fv)
                })?;
                let r = if payments == compounds {
                    i
                } else {
                    Dec::ONE
                        .add(i)?
                        .pow(d(payments).div(d(compounds))?)?
                        .sub(Dec::ONE)?
                };
                ("rate", r.mul(d(compounds))?.mul(Dec::HUNDRED)?)
            } else {
                let i = periodic(require(rate, "rate")?, payments, compounds)?;
                if matches!(solve, T::N) {
                    let ann = if begin {
                        pmt.mul(Dec::ONE.add(i)?)?
                    } else {
                        pmt
                    };
                    let count = if i.is_zero() {
                        pv.add(fv)?.neg().div(pmt)?
                    } else {
                        ann.sub(fv.mul(i)?)?
                            .div(ann.add(pv.mul(i)?)?)?
                            .ln()?
                            .div(Dec::ONE.add(i)?.ln()?)?
                    };
                    if !count.is_positive() {
                        return Err(invalid("n", "No positive payment count exists."));
                    }
                    ("n", count)
                } else {
                    let (g, a) = factors(i, n, begin)?;
                    match solve {
                        T::Pv => ("pv", fv.add(pmt.mul(a)?)?.neg().div(g)?),
                        T::Pmt => ("pmt", fv.add(pv.mul(g)?)?.neg().div(a)?),
                        T::Fv => ("fv", pv.mul(g)?.add(pmt.mul(a)?)?.neg()),
                        _ => return Err(wrong_target()),
                    }
                }
            };
            Ok(Output::values(&[(name, result)]))
        }
        Cash { solve, rate, flows } => {
            if !(2..=255).contains(&flows.len()) {
                return Err(invalid(
                    "flows",
                    "Supply 2 through 255 cash flows, beginning with time zero.",
                ));
            }
            if matches!(solve, T::Irr) {
                if !flows.iter().any(|f| f.is_negative()) || !flows.iter().any(|f| f.is_positive())
                {
                    return Err(invalid("flows", "IRR requires both receipts and payments."));
                }
                let sol = cash_irr(&flows)?;
                let mut out = Output::values(&[("irr", sol.chosen.mul(Dec::HUNDRED)?)]);
                out.roots = sol
                    .roots
                    .into_iter()
                    .map(|r| Ok(r.mul(Dec::HUNDRED)?.to_canonical_string()))
                    .collect::<std::result::Result<Vec<String>, NumError>>()?;
                out.status = Some(sol.status);
                out.residual = Some(sol.residual.to_canonical_string());
                out.method = Some(sol.method);
                return Ok(out);
            }
            let growth = Dec::ONE.add(periodic(require(rate, "rate")?, 1, 1)?)?;
            let mut discount = Dec::ONE;
            let mut npv = Dec::ZERO;
            let mut pbp = None;
            for (k, amount) in flows.iter().enumerate() {
                let discounted = amount.div(discount)?;
                let next = npv.add(discounted)?;
                if pbp.is_none() && !next.is_negative() {
                    pbp = Some(if k == 0 {
                        Dec::ZERO
                    } else {
                        d(k as i64 - 1).sub(npv.div(discounted)?)?
                    });
                }
                npv = next;
                if k + 1 < flows.len() {
                    discount = discount.mul(growth)?;
                }
            }
            let pair = match solve {
                T::Npv => ("npv", npv),
                T::Nfv => ("nfv", npv.mul(discount)?),
                T::Pbp => (
                    "pbp",
                    pbp.ok_or_else(|| invalid("flows", "No payback within the supplied periods."))?,
                ),
                _ => return Err(wrong_target()),
            };
            Ok(Output::values(&[pair]))
        }
        Amortization {
            rate,
            pv,
            pmt,
            payments,
            compounds,
            begin,
            pm1,
            pm2,
        } => {
            if pm1 == 0 || pm2 < pm1 {
                return Err(invalid(
                    "pm2",
                    "Select an ordered payment range starting at one.",
                ));
            }
            let i = periodic(rate, payments, compounds)?;
            let balance = |k: u16| -> DecimalResult {
                if k == 0 {
                    return Ok(pv);
                }
                // The first payment on an annuity due is at time zero.
                let n = if begin { k - 1 } else { k };
                let initial = if begin { pv.add(pmt)? } else { pv };
                let (g, a) = factors(i, d(n), false)?;
                initial.mul(g)?.add(pmt.mul(a)?)
            };
            let before = balance(pm1 - 1)?;
            let int = if begin && pm1 == 1 {
                Dec::ZERO
            } else {
                before.mul(i)?.neg()
            };
            let bal = balance(pm2)?;
            let sum_prn = bal.sub(before)?;
            let sum_int = pmt.mul(d(pm2 - pm1 + 1))?.sub(sum_prn)?;
            Ok(Output::values(&[
                ("bal", bal),
                ("int", int),
                ("prn", pmt.sub(int)?),
                ("sumInt", sum_int),
                ("sumPrn", sum_prn),
            ]))
        }
        Conversion {
            solve,
            rate,
            compounds,
        } => {
            let key = match solve {
                T::Eff => ("eff", periodic(rate, 1, compounds)?),
                T::Apr => ("apr", periodic(rate, compounds, 1)?.mul(d(compounds))?),
                _ => return Err(wrong_target()),
            };
            Ok(Output::values(&[(key.0, key.1.mul(Dec::HUNDRED)?)]))
        }
        Margin {
            solve,
            cost,
            sell,
            margin,
        } => {
            let multiplier = || -> Result<Dec> {
                Ok(Dec::ONE.sub(require(margin, "margin")?.div(Dec::HUNDRED)?)?)
            };
            let pair = match solve {
                T::Cost => ("cost", require(sell, "sell")?.mul(multiplier()?)?),
                T::Sell => ("sell", require(cost, "cost")?.div(multiplier()?)?),
                T::Margin => (
                    "margin",
                    Dec::ONE
                        .sub(require(cost, "cost")?.div(require(sell, "sell")?)?)?
                        .mul(Dec::HUNDRED)?,
                ),
                _ => return Err(wrong_target()),
            };
            Ok(Output::values(&[pair]))
        }
        Days {
            solve,
            start,
            end,
            days,
            basis,
        } => calendar::days(solve, &start, end, days, basis),
        Depreciation {
            solve,
            life,
            cost,
            salvage,
            rate,
            months,
        } => depreciation::schedule(solve, life, cost, salvage, rate, months),
        Bond {
            solve,
            start,
            end,
            redemption,
            coupon,
            frequency,
            basis,
            rate,
            price,
        } => calendar::bond(
            solve, &start, &end, redemption, coupon, frequency, basis, rate, price,
        ),
    }
}

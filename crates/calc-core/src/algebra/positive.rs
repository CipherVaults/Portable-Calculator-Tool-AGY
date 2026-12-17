//! Distinct positive growth factors for periodic cash flows.
use super::poly::{rat_derivative, rat_div_rem, rat_gcd};
use crate::fraction::{gcd, Fraction};
use calc_num::{
    positive::{offsets, Offset},
    Dec, NumError,
};

// Use a common integer multiple instead of rounding each rational
// coefficient separately. Unsuitable factorizations fall back to
// isolation on the original decimals.
fn primitive(poly: &[Fraction]) -> Option<Vec<Dec>> {
    let mut denom = 1_i128;
    for v in poly {
        denom = (denom / gcd(denom, v.den)).checked_mul(v.den)?;
    }
    let mut integers = Vec::new();
    let mut common = 0;
    for v in poly.iter().rev() {
        let n = v.num.checked_mul(denom / v.den)?;
        integers.push(n);
        common = gcd(common, n.checked_abs()?);
    }
    if common == 0 {
        return None;
    }
    integers
        .into_iter()
        .map(|v| {
            let value = v / common;
            if value.unsigned_abs() >= 10_u128.pow(34) {
                return None;
            }
            Dec::from_parts(value < 0, value.unsigned_abs(), 0).ok()
        })
        .collect()
}

fn distinct_factors(coeffs: &[Dec]) -> Option<(Vec<Dec>, Vec<Dec>)> {
    // Keep the exact rational work bounded. A failed GCD is never used
    // as evidence that all roots are simple.
    if !(3..=17).contains(&coeffs.len()) {
        return None;
    }
    let exponent = coeffs
        .iter()
        .filter(|c| !c.is_zero())
        .map(|c| c.sci_exp())
        .max()?;
    let scale = Dec::from_parts(false, 1, exponent).ok()?;
    let p = coeffs
        .iter()
        .rev()
        .map(|c| Fraction::literal(&c.div(scale).ok()?.to_canonical_string()))
        .collect::<Option<Vec<_>>>()?;
    let common = rat_gcd(p.clone(), rat_derivative(&p)?)?;
    if common.len() < 2 {
        return None;
    }
    let (all, rem) = rat_div_rem(p, &common)?;
    if !rem.is_empty() {
        return None;
    }
    let repeated = rat_gcd(all.clone(), common)?;
    if repeated.len() < 2 {
        return None;
    }
    let (simple, rem) = rat_div_rem(all, &repeated)?;
    if !rem.is_empty() {
        return None;
    }
    Some((primitive(&simple)?, primitive(&repeated)?))
}

/// Cash flows in chronological order are descending coefficients of
/// the growth polynomial. Ignore zero factors at growth zero, which is
/// outside the supported domain. Preserve the original sequence for NPV.
pub fn cash_returns(flows: &[Dec]) -> Result<Vec<Offset>, NumError> {
    let limit =
        || NumError::Domain("The rates cannot be distinguished at decimal precision.".into());
    if !(2..=255).contains(&flows.len()) {
        return Err(limit());
    }
    let first = flows.iter().position(|c| !c.is_zero()).ok_or_else(limit)?;
    let last = flows.iter().rposition(|c| !c.is_zero()).ok_or_else(limit)?;
    if first == last {
        return Ok(Vec::new());
    }
    let coeffs = &flows[first..=last];
    let Some((simple, repeated)) = distinct_factors(coeffs) else {
        return offsets(coeffs);
    };
    let mut rates = if simple.len() > 1 {
        offsets(&simple)?
    } else {
        Vec::new()
    };
    for root in offsets(&repeated)? {
        rates.push(Offset {
            repeated: true,
            ..root
        });
    }
    rates.sort_by_key(|r| r.value);
    if rates.windows(2).any(|pair| pair[0].value == pair[1].value) {
        return Err(limit());
    }
    Ok(rates)
}

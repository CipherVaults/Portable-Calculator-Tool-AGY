//! Signed cash-flow calculations. Monetary amounts and rates stay decimal through serialization.
use crate::ApiError;
use calc_num::{Dec, NumError, Wide};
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
    #[serde(skip_serializing_if = "Option::is_none")]
    selection: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exactness: Option<&'static str>,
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
    // (1 + sub)^(compounds / payments) - 1 through expm1 and log1p, rounded
    // once: the 34-digit power minus one lost digits at daily compounding.
    Ok(sub.compound_growth_minus_one(d(compounds), d(payments))?)
}

/// The payment count n = ln((ann - fv i) / (ann + pv i)) / ln(1 + i), with the
/// periodic rate and every step in 63-digit working precision and one final
/// rounding. The ratio's distance from one is formed directly. When
/// ann + pv i nearly cancels (an almost interest-only payment), the working
/// digits may not support 34 correct digits of n; then the count is refused
/// rather than shown, because the payment's 34th digit decides the answer.
/// The refusal starts when ann + pv i cancels by about 27 or more digits
/// (|ann + pv i| below about 1e-27 of the larger term), fewer when ln of the
/// ratio is itself small. Ordinary loans cancel by a few digits at most.
fn payment_count(
    rate: Dec,
    payments: u16,
    compounds: u16,
    pv: Dec,
    pmt: Dec,
    fv: Dec,
    begin: bool,
) -> Result<Dec> {
    let w = Wide::from_dec;
    let sub = w(rate)
        .div(Wide::from_i64(100))?
        .div(Wide::from_i64(i64::from(compounds)))?;
    let i = if payments == compounds || sub.is_zero() {
        sub
    } else {
        sub.ln_1p()?
            .mul(Wide::from_i64(i64::from(compounds)))?
            .div(Wide::from_i64(i64::from(payments)))?
            .exp_m1()?
    };
    if i.is_zero() {
        if pmt.is_zero() {
            return Err(invalid("n", "No positive payment count exists."));
        }
        return Ok(pv.add(fv)?.neg().div(pmt)?);
    }
    let ann = if begin {
        w(pmt).mul(Wide::ONE.add(i)?)?
    } else {
        w(pmt)
    };
    let pv_i = w(pv).mul(i)?;
    let den = ann.add(pv_i)?;
    let no_count = || invalid("n", "No positive payment count exists.");
    // The size of the larger term. A zero term has no size (sci_exp reports
    // 0 for it, which would make a tiny loan look like one near 1).
    let largest = [ann, pv_i]
        .into_iter()
        .filter(|v| !v.is_zero())
        .map(Wide::sci_exp)
        .max();
    if den.is_zero() {
        // An exact periodic rate makes a zero exact: the payment only covers
        // interest, so no count repays the balance. Otherwise the zero may be
        // rounding, and the sign that decides the answer is unknown.
        let exact = payments == compounds
            && sub
                .mul(Wide::from_i64(100))?
                .mul(Wide::from_i64(i64::from(compounds)))?
                == w(rate);
        return Err(if exact { no_count() } else { sensitive_count() });
    }
    let Some(largest) = largest else {
        return Err(sensitive_count());
    };
    if den.sci_exp() <= largest - 60 {
        // |ann + pv i| is within the working error, so even its sign is unsure.
        return Err(sensitive_count());
    }
    let shift = w(fv).add(w(pv))?.mul(i)?.neg().div(den)?;
    if shift.cmp_val(Wide::ONE.neg()) != core::cmp::Ordering::Greater {
        return Err(no_count());
    }
    let log_ratio = shift.ln_1p()?;
    if log_ratio.is_zero() {
        return Err(no_count());
    }
    // Error bound, as powers of ten. Each working step is good to about one
    // part in 1e62, so ann + pv i carries an absolute error near
    // 10^(largest exponent - 61); relative to the result that is divided by
    // |den| and scaled by |shift| / (|1 + shift| ln|1 + shift|) in n.
    let growth = shift.sci_exp() - Wide::ONE.add(shift)?.sci_exp() - log_ratio.sci_exp();
    let error_exp = (largest - 61 - den.sci_exp()) + growth.max(0) + 1;
    if error_exp > -33 {
        return Err(sensitive_count());
    }
    Ok(log_ratio.div(i.ln_1p()?)?.to_dec()?)
}

fn sensitive_count() -> ApiError {
    invalid(
        "n",
        "The payment count cannot be determined reliably. It depends on digits beyond the precision of these inputs.",
    )
}

// The (growth, annuity) pair from expm1(n * log1p(rate)) in 63-digit working
// precision, each rounded once. Repeated 34-digit squaring drifted at very
// long horizons; this keeps the principal exact at a zero rate as before.
fn factors(rate: Dec, n: Dec, begin: bool) -> DecimalResultPair {
    let (factor, mut annuity) = rate.growth_and_annuity(n)?;
    if begin {
        annuity = annuity.mul(Dec::ONE.add(rate)?)?;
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

fn cash_irr(flows: &[Dec]) -> Result<Output> {
    if flows.iter().all(|f| f.is_zero()) {
        return Err(ApiError::new(
            "irr_indeterminate",
            Some("flows".to_owned()),
            "Every admissible rate gives zero net present value for these cash flows.".to_owned(),
        ));
    }
    let unresolved = || {
        ApiError::new(
            "irr_unresolved",
            Some("rate".to_owned()),
            "The calculation could not separate and verify all rates at the available precision."
                .to_owned(),
        )
    };
    let rates = calc_core::algebra::positive::cash_returns(flows).map_err(|_| unresolved())?;
    let chosen = rates
        .iter()
        .min_by_key(|r| (r.value.abs(), r.value))
        .ok_or_else(|| invalid("rate", "No valid real rate exists."))?;
    let percent = |r: Dec| r.mul(Dec::HUNDRED).map_err(|_| unresolved());
    let mut out = Output::values(&[("irr", percent(chosen.value)?)]);
    for rate in &rates {
        let residual =
            calc_num::positive::discounted_residual(flows, rate.value).map_err(|_| unresolved())?;
        if rate.value == chosen.value {
            out.residual = Some(residual.to_canonical_string());
        }
        out.roots.push(percent(rate.value)?.to_canonical_string());
    }
    out.status = Some(if rates.len() > 1 {
        "multiple"
    } else if chosen.repeated {
        "tangent"
    } else {
        "unique"
    });
    out.method = Some("descartesSubdivision");
    out.selection = Some("nearestZeroLowerTie");
    out.exactness = Some("approximate");
    Ok(out)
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
                    i.compound_growth_minus_one(d(payments), d(compounds))?
                };
                ("rate", r.mul(d(compounds))?.mul(Dec::HUNDRED)?)
            } else {
                let i = periodic(require(rate, "rate")?, payments, compounds)?;
                if matches!(solve, T::N) {
                    let count = payment_count(
                        require(rate, "rate")?,
                        payments,
                        compounds,
                        pv,
                        pmt,
                        fv,
                        begin,
                    )?;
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
                return cash_irr(&flows);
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

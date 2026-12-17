use super::*;

#[derive(Serialize)]
pub(super) struct Year {
    year: u16,
    charge: Dec,
    remaining: Dec,
    book: Dec,
}

pub(super) fn schedule(
    method: Target,
    life: u16,
    cost: Dec,
    salvage: Dec,
    rate: Option<Dec>,
    months: u8,
) -> Result<Output> {
    if !(1..=1000).contains(&life)
        || !(1..=12).contains(&months)
        || cost < salvage
        || salvage.is_negative()
    {
        return Err(invalid(
            "depreciation",
            "Use 1–1000 years, 1–12 first-year months and cost ≥ salvage ≥ 0.",
        ));
    }
    let n = d(life);
    let basis = cost.sub(salvage)?;
    let fraction = d(months).div(d(12))?;
    let solved_rate = if matches!(method, Target::Rate) {
        if !cost.is_positive() {
            return Err(invalid(
                "cost",
                "Cost must be positive to solve the fixed-percent depreciation rate.",
            ));
        }
        // OS 2.20 p. 151 Fixed-Percent depreciation rate: I% = (1 - (FV / PV)^(1 / n)) * 100
        let ratio = if salvage.is_zero() {
            Dec::ONE
        } else if salvage == cost {
            Dec::ZERO
        } else {
            Dec::ONE.sub(salvage.div(cost)?.pow(Dec::ONE.div(n)?)?)?
        };
        Some(ratio)
    } else {
        None
    };
    let ratio = match method {
        Target::Rate => solved_rate.unwrap_or(Dec::ZERO),
        Target::Fp => require(rate, "rate")?.div(Dec::HUNDRED)?,
        Target::Db => require(rate, "rate")?.div(Dec::HUNDRED)?.div(n)?,
        Target::Syd | Target::Sl => Dec::ZERO,
        _ => return Err(wrong_target()),
    };
    if ratio.is_negative() || ratio > Dec::ONE {
        return Err(invalid(
            "rate",
            "The annual depreciation proportion must be between zero and one.",
        ));
    }
    let first = match method {
        Target::Sl => basis.div(n)?,
        Target::Syd => basis.mul(Dec::TWO)?.div(n.add(Dec::ONE)?)?,
        _ => cost.mul(ratio)?,
    }
    .mul(fraction)?
    .min(basis);
    let remaining_life = n.sub(fraction)?;
    let whole = remaining_life.trunc();
    let z = whole
        .add(Dec::ONE)?
        .mul(whole.add(remaining_life.sub(whole)?.mul(Dec::TWO)?)?)?
        .div(Dec::TWO)?;
    let mut remaining = basis;
    let mut out = if let Some(r) = solved_rate {
        let mut o = Output::values(&[("rate", r.mul(Dec::HUNDRED)?), ("first", first)]);
        o.method = Some("fixedPercentClosedForm");
        o
    } else {
        Output::values(&[("first", first)])
    };
    for year in 1..=life + u16::from(months != 12) {
        let charge = if year == 1 {
            first
        } else {
            match method {
                Target::Sl => {
                    if year > life {
                        remaining
                    } else {
                        basis.div(n)?
                    }
                }
                Target::Syd => {
                    let weighted = remaining_life
                        .sub(d(year))?
                        .add(Dec::TWO)?
                        .div(z)?
                        .mul(basis.sub(first)?)?;
                    if year > life {
                        weighted.mul(Dec::ONE.sub(fraction)?)?
                    } else {
                        weighted
                    }
                }
                _ if year > life => remaining,
                _ => remaining.add(salvage)?.mul(ratio)?,
            }
        }
        .min(remaining);
        remaining = remaining.sub(charge)?;
        out.schedule.push(Year {
            year,
            charge,
            remaining,
            book: remaining.add(salvage)?,
        });
    }
    Ok(out)
}

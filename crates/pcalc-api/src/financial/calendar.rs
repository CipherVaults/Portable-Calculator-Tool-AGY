use super::*;
use date_core::civil::{add_months, civil_from_days, days_from_civil, days_in_month, in_range};
use date_core::{parse_date, Civil, Field, LeapDayRule};

fn parse(raw: &str) -> Result<Civil> {
    parse_date(raw, Field::Date)
        .map(civil_from_days)
        .map_err(|_| invalid("date", "Enter a valid ISO calendar date."))
}

fn iso(c: Civil) -> String {
    format!("{:04}-{:02}-{:02}", c.year, c.month, c.day)
}

fn distance(from: Civil, to: Civil, basis: u16) -> i64 {
    if basis == 365 {
        days_from_civil(to) - days_from_civil(from)
    } else {
        // US 30/360. Ending on the 31st rolls forward one day when the
        // adjusted start day is before the 30th. February has its own rule.
        if days_from_civil(to) < days_from_civil(from) {
            return -distance(to, from, basis);
        }
        let last_feb = |c: Civil| c.month == 2 && c.day == days_in_month(c.year, 2);
        let first = if last_feb(from) { 30 } else { from.day.min(30) };
        let last = if (last_feb(from) && last_feb(to)) || (first == 30 && to.day == 31) {
            30
        } else {
            to.day
        };
        360 * (to.year - from.year)
            + 30 * (i64::from(to.month) - i64::from(from.month))
            + i64::from(last)
            - i64::from(first)
    }
}

pub(super) fn days(
    solve: Target,
    start: &str,
    end: Option<String>,
    count: Option<u32>,
    basis: u16,
) -> Result<Output> {
    validate_basis(basis)?;
    let start = parse(start)?;
    match solve {
        Target::Between => Ok(Output::values(&[(
            "days",
            d(distance(start, parse(&require(end, "end")?)?, basis)),
        )])),
        Target::Before | Target::After => {
            let count = i64::from(require(count, "days")?)
                * if matches!(solve, Target::Before) {
                    -1
                } else {
                    1
                };
            let date = if count == 0 {
                start
            } else if basis == 365 {
                let z = days_from_civil(start) + count;
                if !in_range(z) {
                    return Err(invalid("days", "Date outside the supported calendar."));
                }
                civil_from_days(z)
            } else {
                // Invert the same day-count convention used by Between.
                // Some synthetic month-end offsets have no civil date.
                let (mut lo, mut hi) = (date_core::MIN_EPOCH_DAY, date_core::MAX_EPOCH_DAY);
                while lo < hi {
                    let mid = lo + (hi - lo) / 2;
                    if distance(start, civil_from_days(mid), basis) < count {
                        lo = mid + 1;
                    } else {
                        hi = mid;
                    }
                }
                let candidate = civil_from_days(lo);
                if distance(start, candidate, basis) != count {
                    return Err(invalid(
                        "days",
                        "This financial offset has no corresponding calendar date.",
                    ));
                }
                candidate
            };
            let mut out = Output::default();
            out.values.insert("date", iso(date));
            Ok(out)
        }
        _ => Err(wrong_target()),
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn bond(
    solve: Target,
    start: &str,
    end: &str,
    redemption: Dec,
    coupon: Dec,
    frequency: u16,
    basis: u16,
    rate: Option<Dec>,
    price: Option<Dec>,
) -> Result<Output> {
    validate_basis(basis)?;
    if !matches!(frequency, 1 | 2) || !redemption.is_positive() || coupon.is_negative() {
        return Err(invalid(
            "bond",
            "Choose one or two coupons per year, positive redemption and a nonnegative coupon.",
        ));
    }
    let settlement = parse(start)?;
    let maturity = parse(end)?;
    let settle_day = days_from_civil(settlement);
    if settle_day >= days_from_civil(maturity) {
        return Err(invalid("start", "Settlement must precede maturity."));
    }
    let months = 12 / i64::from(frequency);
    let end_of_month = maturity.day == days_in_month(maturity.year, maturity.month);
    let at = |k: i64| {
        let (mut c, _) = add_months(maturity, -k * months, LeapDayRule::Feb28);
        if end_of_month {
            c.day = days_in_month(c.year, c.month);
        }
        c
    };
    let mut dates = Vec::new();
    let mut k = 0;
    let previous = loop {
        let c = at(k);
        if days_from_civil(c) <= settle_day {
            break c;
        }
        if k >= 1200 {
            return Err(invalid("end", "The coupon schedule exceeds 1200 payments."));
        }
        dates.push(iso(c));
        k += 1;
    };
    dates.reverse();
    let a = distance(previous, settlement, basis);
    let period = distance(previous, at(k - 1), basis);
    let b = period - a;
    let t = d(b).div(d(period))?;
    let coupon_payment = coupon.div(d(frequency))?;
    let accrued = d(a).div(d(period))?.mul(coupon_payment)?.neg();
    let clean = |i: Dec| -> DecimalResult {
        // First coupon is a fraction of a period away. The single-coupon
        // convention uses simple discounting for the remaining fraction.
        let dirty = if k == 1 {
            redemption
                .add(coupon_payment)?
                .div(Dec::ONE.add(i.mul(t)?)?)?
        } else {
            let (g, annuity) = factors(i, d(k - 1), false)?;
            redemption
                .add(coupon_payment.mul(annuity)?)?
                .div(g)?
                .add(coupon_payment)?
                .div(Dec::ONE.add(i)?.pow(t)?)?
        };
        dirty.neg().sub(accrued)
    };
    let periodic_yield = match solve {
        Target::Price => periodic(require(rate, "rate")?, frequency, frequency)?,
        Target::Yield => {
            let price = require(price, "price")?;
            if !price.is_negative() {
                return Err(invalid(
                    "price",
                    "Enter the purchase price as a cash outflow.",
                ));
            }
            rate_root(|i| clean(i)?.sub(price))?
        }
        _ => return Err(wrong_target()),
    };
    let prc = clean(periodic_yield)?;
    let mut out = Output::values(&[
        ("price", prc),
        (
            "yield",
            periodic_yield.mul(d(frequency))?.mul(Dec::HUNDRED)?,
        ),
        ("int", accrued),
        ("cst", prc.add(accrued)?),
        ("periodDays", d(distance(settlement, maturity, basis))),
        ("coupons", d(k)),
        ("a", d(a)),
        ("b", d(b)),
        ("d", d(period)),
    ]);
    out.coupons = dates;
    Ok(out)
}

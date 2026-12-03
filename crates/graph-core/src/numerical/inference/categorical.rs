//! Pearson goodness-of-fit and independence tests without continuity correction.
use super::*;

fn check_counts(observed: &[f64], expected: &[f64]) -> Result<()> {
    if observed.len() < 2
        || observed.len() != expected.len()
        || observed
            .iter()
            .any(|v| !v.is_finite() || *v < 0.0 || v.fract() != 0.0)
        || expected.iter().any(|v| !v.is_finite() || *v <= 0.0)
    {
        return Err(domain(
            "Use nonnegative observed counts and positive expected counts of equal length.",
        ));
    }
    let observed_total = sum(observed.iter().copied())?;
    let expected_total = sum(expected.iter().copied())?;
    if (observed_total - expected_total).abs() > 1e-10 * positive(observed_total)? {
        return Err(domain(
            "Observed and expected counts must have matching totals.",
        ));
    }
    Ok(())
}

pub(super) fn run(req: &Request, out: &mut Output) -> Result<()> {
    let (observed, expected, df) = if matches!(req.kind, Kind::ChiGof) {
        let o = required(req.observed.as_ref())?;
        let e = required(req.expected.as_ref())?;
        let df = req.df.map_or(o.len().saturating_sub(1), |d| d as usize);
        if df == 0 || df >= o.len() {
            return Err(domain(
                "Degrees of freedom must be between one and the number of classes minus one.",
            ));
        }
        (o.clone(), e.clone(), df)
    } else {
        let table = required(req.table.as_ref())?;
        let n = table.len();
        let m = table.first().map_or(0, Vec::len);
        if n < 2
            || m < 2
            || n.saturating_mul(m) > MAX_N as usize
            || table.iter().any(|r| r.len() != m)
        {
            return Err(domain(
                "Use a rectangular contingency table with at least two rows and columns.",
            ));
        }
        let rows: Vec<_> = table
            .iter()
            .map(|r| sum(r.iter().copied()))
            .collect::<Result<_>>()?;
        let cols: Vec<_> = (0..m)
            .map(|j| sum(table.iter().map(|r| r[j])))
            .collect::<Result<_>>()?;
        let total = positive(sum(rows.iter().copied())?)?;
        out.expected = rows
            .iter()
            .map(|r| cols.iter().map(|c| (r / total) * c).collect())
            .collect();
        (
            table.iter().flatten().copied().collect(),
            out.expected.iter().flatten().copied().collect(),
            (n - 1) * (m - 1),
        )
    };
    check_counts(&observed, &expected)?;
    let entries: Vec<_> = observed
        .iter()
        .zip(&expected)
        .map(|(o, e)| {
            let delta = (o - e) / libm::sqrt(*e);
            delta * delta
        })
        .collect();
    let statistic = sum(entries.iter().copied())?;
    if matches!(req.kind, Kind::ChiGof) {
        out.contributions = entries;
    }
    let df = df as f64;
    out.df = Some(df);
    test(
        out,
        Family::ChiSquare { df },
        Alternative::Greater,
        statistic,
    )
}

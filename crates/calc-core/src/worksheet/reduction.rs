//! Scalar results from explicit lists or list memories. Frequencies are
//! replication counts, never an allocation size.
use super::{check_length, invalid, Assurance, Dec, Output, Result};
use calc_num::SampleMoments;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Reduction {
    Sum,
    Mean,
    Min,
    Max,
    Median,
    StdDev,
    Dim,
    Prod,
}

fn median(values: &[Dec], frequency: Option<&[u32]>, count: u32) -> Result<(Dec, bool)> {
    let mut pairs: Vec<_> = values
        .iter()
        .enumerate()
        .map(|(i, &value)| (value, frequency.map_or(1, |f| f[i])))
        .collect();
    pairs.sort_unstable_by_key(|p| p.0);
    let mut left = None;
    let mut end = 0;
    for (x, n) in pairs {
        end += n;
        if end > (count - 1) / 2 {
            let first = *left.get_or_insert(x);
            if end > count / 2 {
                return if first == x {
                    Ok((x, true))
                } else {
                    Dec::list_total(&[first, x], true)
                };
            }
        }
    }
    Err(invalid("At least one observed value is required."))
}

pub(super) fn reduce(
    operation: Reduction,
    values: &[Dec],
    frequency: Option<&[u32]>,
) -> Result<Output> {
    check_length(values)?;
    let count = if let Some(f) = frequency {
        if !matches!(operation, Reduction::Median | Reduction::StdDev) || f.len() != values.len() {
            return Err(invalid(
                "Supply one frequency per observation for median or standard deviation.",
            ));
        }
        f.iter()
            .try_fold(0u32, |total, &n| total.checked_add(n))
            .filter(|&n| n > 0)
            .ok_or_else(|| invalid("The total frequency must be between 1 and 4294967295."))?
    } else {
        values.len() as u32
    };
    let (method, (value, exact)) = match operation {
        Reduction::Sum => ("list_decimal_sum", Dec::list_total(values, false)?),
        Reduction::Mean => ("list_decimal_mean", Dec::list_total(values, true)?),
        Reduction::Prod => ("list_decimal_product", Dec::list_product(values)?),
        Reduction::Dim => ("list_dimension", (Dec::from_u64(u64::from(count)), true)),
        Reduction::Min | Reduction::Max => {
            let minimum = matches!(operation, Reduction::Min);
            let selected = if minimum {
                values.iter().min()
            } else {
                values.iter().max()
            };
            (
                if minimum { "list_min" } else { "list_max" },
                (
                    *selected.ok_or_else(|| invalid("An empty list has no extrema."))?,
                    true,
                ),
            )
        }
        Reduction::Median => ("list_median", median(values, frequency, count)?),
        Reduction::StdDev => {
            let sd = SampleMoments::from_values(values, frequency)?
                .sample_sd()
                .ok_or_else(|| invalid("Sample deviation needs at least two observations."))?;
            ("list_sample_deviation", (sd, sd.is_zero()))
        }
    };
    let domain =
        "1 to 999 Decimal34 values. Sample deviation uses n-1. Frequencies are integer counts.";
    let assurance = if exact {
        Assurance::exact(method, domain)
    } else {
        Assurance::decimal(method, domain)
    };
    Ok(Output::Reduced { value, assurance })
}

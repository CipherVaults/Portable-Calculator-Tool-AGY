//! Numerical geometry for the one-variable Statistics charts.
use super::distribution::{evaluate, Family, Probability, Query};
use super::typed_decimal::{Ranked, TypedDecimal};
use super::{
    domain, finite, models::frequencies, summary_typed, summary_weighted, QuartileMode, Result,
    Summary,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Box,
    Histogram,
    BrokenLine,
    Pie,
    Bar,
    Qq,
    Density,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub kind: Kind,
    pub values: Vec<f64>,
    #[serde(default, alias = "freq")]
    pub frequency: Option<Vec<u64>>,
    pub outliers: Option<bool>,
    /// How a box plot finds Q1 and Q3. The outlier fence follows from them.
    #[serde(default, alias = "q1q3")]
    pub quartile_mode: QuartileMode,
    pub start: Option<f64>,
    pub width: Option<f64>,
    #[serde(default)]
    pub overlay: bool,
    #[serde(default)]
    pub series: Vec<Vec<f64>>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chart {
    points: Vec<[f64; 2]>,
    bins: Vec<[f64; 3]>,
    box_plot: Option<[f64; 5]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quartile_mode: Option<QuartileMode>,
    outliers: Vec<f64>,
    outlier_frequencies: Vec<usize>,
    excluded_rows: Vec<usize>,
    overlay: Vec<[f64; 2]>,
    series: Vec<Vec<[f64; 2]>>,
}

fn density(s: &Summary, multiplier: f64) -> Result<Vec<[f64; 2]>> {
    let std = s
        .sample_std
        .filter(|v| *v > 0.)
        .ok_or_else(|| domain("A density curve needs a positive sample standard deviation."))?;
    (0..=128)
        .map(|i| {
            let z = (i as f64 - 64.) / 16.;
            let x = finite(s.mean + std * z)?;
            let y = finite(
                multiplier * libm::exp(-0.5 * z * z) / (std * libm::sqrt(core::f64::consts::TAU)),
            )?;
            Ok([x, y])
        })
        .collect()
}

fn bin_data(
    data: &[f64],
    weights: &[f64],
    start: Option<f64>,
    width: Option<f64>,
    s: &Summary,
) -> Result<(Vec<[f64; 3]>, f64)> {
    let start = finite(start.unwrap_or(s.min))?;
    let default_width = if s.max == s.min {
        1.
    } else {
        (s.max - s.min) / libm::ceil(libm::sqrt(s.n)).min(510.)
    };
    let width = finite(width.unwrap_or(default_width))?;
    if width <= 0. || start > s.max {
        return Err(domain(
            "Use a positive bin width and a start no greater than the maximum.",
        ));
    }
    let last = libm::floor((s.max - start) / width);
    if !(0.0..512.0).contains(&last) {
        return Err(domain("Specify a width giving at most 512 bins."));
    }
    let mut bins = (0..=last as usize)
        .map(|i| {
            let l = finite(start + i as f64 * width)?;
            let r = finite(start + (i + 1) as f64 * width)?;
            if l >= r {
                return Err(domain("Adjacent bin edges coincide at this precision."));
            }
            Ok([l, r, 0.])
        })
        .collect::<Result<Vec<_>>>()?;
    for (&v, &w) in data.iter().zip(weights).filter(|(v, _)| **v >= start) {
        // Compare against the represented edges, including any rounded
        // boundary that disagrees with floor((v-start)/width).
        let i = bins.partition_point(|bin| bin[0] <= v).saturating_sub(1);
        bins[i][2] += w;
    }
    if bins.last().is_some_and(|bin| s.max >= bin[1]) {
        let left = start + (last + 1.) * width;
        let right = finite(start + (last + 2.) * width)?;
        if bins.len() >= 512 || right <= left {
            return Err(domain("The last bin is outside the supported range."));
        }
        let count = data
            .iter()
            .zip(weights)
            .filter(|(v, _)| **v >= left)
            .map(|(_, w)| *w)
            .sum::<f64>();
        if let Some(bin) = bins.last_mut() {
            bin[2] -= count;
        }
        bins.push([left, right, count]);
    }
    Ok((bins, width))
}

/// Finds the five numbers and the outliers on the exact places of the
/// observations. Only the drawn numbers are binary64.
fn box_plot(
    out: &mut Chart,
    ranked: &Ranked,
    weights: &[f64],
    quartile_mode: QuartileMode,
    outliers: bool,
) -> Result<()> {
    let (s, _) = summary_typed(&ranked.places, Some(weights), quartile_mode, &ranked.typed)?;
    let (mut low, mut high) = (s.min, s.max);
    // The axis extends past both ends, so it needs room there.
    finite(4. * ranked.drawn(low).abs().max(ranked.drawn(high).abs()))?;
    if outliers {
        let [q1, q3] = s.quartile_rows;
        let within = ranked.typed.within_fences(q1, q3);
        let mut tails = Vec::new();
        (low, high) = (s.max, s.min);
        for (&place, &w) in ranked.places.iter().zip(weights) {
            if within(place) {
                (low, high) = (low.min(place), high.max(place));
            } else {
                tails.push((place, w));
            }
        }
        tails.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (place, w) in tails {
            let v = ranked.drawn(place);
            // Preserve v1 array multiplicities for its supported frequencies.
            if s.n <= 4096. {
                out.outliers.extend(std::iter::repeat_n(v, w as usize));
                out.outlier_frequencies
                    .extend(std::iter::repeat_n(1, w as usize));
            } else {
                out.outliers.push(v);
                out.outlier_frequencies.push(w as usize);
            }
        }
    }
    out.box_plot = Some([ranked.drawn(low), s.q1, s.median, s.q3, ranked.drawn(high)]);
    out.quartile_mode = Some(s.quartile_mode);
    Ok(())
}

pub fn chart(req: Request) -> Result<Chart> {
    chart_typed(req, None)
}

/// The same chart when the typed digits of each observation are known. A box
/// plot uses them. Without them, a number stands for its shortest decimal.
pub fn chart_typed(req: Request, typed: Option<&[TypedDecimal]>) -> Result<Chart> {
    use Kind::*;
    if req.frequency.is_some() && matches!(req.kind, Pie | Bar | Qq) {
        return Err(domain("Supply individual chart data for this chart type."));
    }
    if !req.series.is_empty() && req.kind != Bar {
        return Err(domain(
            "Additional data series are available for bar graphs.",
        ));
    }
    let freq = frequencies(req.values.len(), req.frequency.as_deref())?;
    let mut out = Chart::default();
    let (mut data, mut weights) = (Vec::new(), Vec::new());
    let mut decimals = Vec::new();
    for (i, (&v, &w)) in req.values.iter().zip(&freq).enumerate() {
        if w == 0. {
            out.excluded_rows.push(i);
        } else {
            data.push(finite(v)?);
            weights.push(w);
            if req.kind == Box {
                let digits = typed.and_then(|t| t.get(i)).copied();
                decimals.push(digits.unwrap_or_else(|| TypedDecimal::shortest(v)));
            }
        }
    }
    let categories = |v: &[f64]| {
        v.iter()
            .enumerate()
            .map(|(i, &v)| [(i + 1) as f64, v])
            .collect::<Vec<_>>()
    };
    match req.kind {
        Pie => {
            if data.len() > 20 || data.iter().any(|&v| v < 0.) {
                return Err(domain("Supply up to 20 nonnegative pie sectors."));
            }
            // Scale before summing so that valid relative areas survive large values.
            let largest = data.iter().copied().fold(0., f64::max);
            if largest == 0. {
                return Err(domain("At least one pie sector must be positive."));
            }
            let total = data.iter().map(|v| v / largest).sum::<f64>();
            out.points = categories(&data);
            for p in &mut out.points {
                p[1] = p[1] / largest / total;
            }
        }
        Bar => {
            if req.series.len() > 2
                || req
                    .series
                    .iter()
                    .any(|s| s.len() != data.len() || s.iter().any(|v| !v.is_finite()))
            {
                return Err(domain(
                    "Supply at most three equally sized finite bar series.",
                ));
            }
            out.points = categories(&data);
            out.series = std::iter::once(&data)
                .chain(&req.series)
                .map(|s| categories(s))
                .collect();
        }
        Qq => {
            let mut sorted = data;
            sorted.sort_by(f64::total_cmp);
            // Blom order-statistic plotting positions keep endpoints finite.
            for (i, &v) in sorted.iter().enumerate() {
                let p = (i as f64 + 0.625) / (sorted.len() as f64 + 0.25);
                let score = evaluate(
                    Family::Normal {
                        mean: 0.,
                        sigma: 1.,
                    },
                    Query::Inverse { p },
                )?;
                if let Probability::Finite { value } = score {
                    out.points.push([value, v]);
                } else {
                    return Err(domain("The normal score is outside the finite range."));
                }
            }
        }
        Box => box_plot(
            &mut out,
            &Ranked::new(&data, &decimals),
            &weights,
            req.quartile_mode,
            req.outliers.unwrap_or(false),
        )?,
        _ => {
            let (s, _) = summary_weighted(&data, Some(&weights), req.quartile_mode)?;
            match req.kind {
                Density => out.points = density(&s, 1.)?,
                Histogram | BrokenLine => {
                    let (bins, width) = bin_data(&data, &weights, req.start, req.width, &s)?;
                    if req.overlay {
                        out.overlay = density(&s, width * s.n)?;
                    }
                    out.points = bins
                        .iter()
                        .map(|&[l, r, n]| [l * 0.5 + r * 0.5, n])
                        .collect();
                    out.bins = bins;
                }
                _ => {}
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(kind: Kind, values: Vec<f64>) -> Request {
        Request {
            kind,
            values,
            frequency: None,
            outliers: None,
            quartile_mode: QuartileMode::Standard,
            start: None,
            width: None,
            overlay: false,
            series: vec![],
        }
    }
    #[test]
    fn tukey_fences_keep_boundary_values_and_skip_zero_frequency() {
        let mut r = request(Kind::Box, vec![-12., 0., 1., 2., 3., 4., 5., 6., 7., 99.]);
        r.frequency = Some(vec![0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
        r.outliers = Some(true);
        let result = chart(r).unwrap();
        assert_eq!(result.box_plot, Some([0., 1.5, 4., 6.5, 7.]));
        assert_eq!(result.outliers, [99.]);
        let mut fence = request(Kind::Box, vec![0., 0., 0., 1., 2., 2., 5.]);
        fence.outliers = Some(true);
        assert!(chart(fence).unwrap().outliers.is_empty());
    }
    #[test]
    fn histograms_use_left_closed_bins_and_frequency_polygon_midpoints() {
        let mut r = request(Kind::BrokenLine, vec![-1., 1., 2., 4.]);
        r.start = Some(0.);
        r.width = Some(2.);
        r.frequency = Some(vec![1, 3, 1, 2]);
        let out = chart(r).unwrap();
        assert_eq!(out.bins, [[0., 2., 3.], [2., 4., 1.], [4., 6., 2.]]);
        assert_eq!(out.points, [[1., 3.], [3., 1.], [5., 2.]]);
    }
    #[test]
    fn undefined_densities_and_oversized_bins_are_rejected() {
        assert!(chart(request(Kind::Density, vec![3., 3.])).is_err());
        assert!(chart(request(Kind::Pie, vec![-1., 2.])).is_err());
        let mut hist = request(Kind::Histogram, vec![1., 5.]);
        hist.width = Some(1e-12);
        assert!(chart(hist).is_err());
        let mut bars = request(Kind::Bar, vec![1., 2.]);
        bars.series = vec![vec![1.]];
        assert!(chart(bars).is_err());
    }
}

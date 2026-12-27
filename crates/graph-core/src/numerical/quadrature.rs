use super::{domain, finite, CompiledProgram, Number, Result, SumAccumulator, QUADRATURE};

const BUDGET: usize = 16_384;
const POLE: &str = "The interval contains a possible pole.";
const SAMPLED: &str =
    "The error estimate is heuristic. Finite samples can miss narrow peaks or interior singularities.";

fn tolerance(requested: Option<f64>) -> Result<f64> {
    let t = requested.unwrap_or(1e-11);
    if !t.is_finite() || t <= 0.0 {
        return Err(domain("Integration tolerance must be finite and positive."));
    }
    Ok(t)
}

fn result(
    value: f64,
    method: &'static str,
    error: Option<f64>,
    evals: usize,
    status: &'static str,
) -> Result<Number> {
    let mut out = Number::binary64(finite(value)?, method);
    out.assurance.limitations = &[SAMPLED];
    out.assurance.error_estimate = error;
    out.assurance.convergence = if status == "converged" {
        "converged"
    } else {
        "not_converged"
    };
    if status != "converged" {
        out.assurance.exactness = "inconclusive";
    }
    out.status = Some(status);
    out.evaluations = Some(evals);
    Ok(out)
}

/// Kronrod nodes in increasing order with the weights of barycentric
/// interpolation through them (mpmath 1.4.1, 40 digits; signs alternate).
const NODES: [(f64, f64); 15] = [
    (-0.991_455_371_120_812_6, 0.110_013_657_742_513_61),
    (-0.949_107_912_342_758_5, -0.318_466_113_651_962_7),
    (-0.864_864_423_359_769_1, 0.502_645_322_578_599),
    (-0.741_531_185_599_394_5, -0.666_990_139_763_523_7),
    (-0.586_087_235_467_691_1, 0.810_663_488_606_082),
    (-0.405_845_151_377_397_2, -0.918_467_904_487_983_7),
    (-0.207_784_955_007_898_48, 0.980_601_688_976_275_6),
    (0.0, -1.0),
    (0.207_784_955_007_898_48, 0.980_601_688_976_275_6),
    (0.405_845_151_377_397_2, -0.918_467_904_487_983_7),
    (0.586_087_235_467_691_1, 0.810_663_488_606_082),
    (0.741_531_185_599_394_5, -0.666_990_139_763_523_7),
    (0.864_864_423_359_769_1, 0.502_645_322_578_599),
    (0.949_107_912_342_758_5, -0.318_466_113_651_962_7),
    (0.991_455_371_120_812_6, 0.110_013_657_742_513_61),
];

/// A panel's part outside its outermost node, relative to its half width.
const GAP: f64 = 1.0 - NODES[14].0;

/// Kronrod weights in the order of `NODES`.
const KRONROD: [f64; 15] = {
    let mut weights = [0.209_482_141_084_727_82; 15];
    let mut i = 0;
    while i < 7 {
        // QUADRATURE runs from the outermost node inwards.
        weights[i] = QUADRATURE[i].1;
        weights[14 - i] = QUADRATURE[i].1;
        i += 1;
    }
    weights
};

/// Weights that give the Legendre coefficients 11 to 14 of the polynomial
/// through a panel's samples: the first eight nodes, with the other half
/// mirrored (odd orders with the sign turned). From the inverse of the
/// matrix P_n(t_i), mpmath 1.4.1, 60 digits.
#[rustfmt::skip]
const LEGENDRE: [[f64; 8]; 4] = [
    [
        -0.131_684_349_320_223_2, 0.283_856_945_720_696_2, -0.191_460_765_558_030_68, -0.101_948_702_373_330_15,
        0.417_911_598_786_363_9, -0.545_359_295_524_501_6, 0.378_914_831_693_857_1, 0.0,
    ],
    [
        0.116_194_729_351_826_98, -0.291_799_457_836_421_3, 0.329_773_577_099_905_46, -0.212_600_497_626_119_6,
        -0.026_450_124_095_825_52, 0.309_559_436_824_265_3, -0.533_418_125_181_995, 0.617_480_922_928_727_5,
    ],
    [
        -0.096_570_714_334_696_47, 0.267_611_327_075_807_9, -0.384_888_865_700_437_07, 0.437_899_554_807_784_8,
        -0.420_657_412_237_561_76, 0.330_027_413_794_407_75, -0.180_398_285_284_409_88, 0.0,
    ],
    [
        0.050_505_252_367_027_825, -0.146_201_951_379_381_88, 0.230_755_247_928_894_24, -0.306_202_939_037_978_6,
        0.372_160_738_193_176_97, -0.421_651_768_144_555_7, 0.450_176_248_927_154_35, -0.459_081_657_708_674_26,
    ],
];

/// Rounding errors with independent signs: their sum and sum of squares.
#[derive(Clone, Copy, Default)]
struct Scatter {
    sum: f64,
    squares: f64,
}

impl Scatter {
    fn add(&mut self, other: Self) {
        self.sum += other.sum;
        self.squares += other.squares;
    }

    /// Three times the root sum of squares of worst cases, or about five
    /// standard deviations of errors spread evenly up to them, but never
    /// more than if all signs agreed.
    fn total(self) -> f64 {
        self.sum.min(3.0 * libm::sqrt(self.squares))
    }
}

/// How to look for a feature between a panel's end and its first node.
#[derive(Clone, Copy, PartialEq)]
enum Probe {
    /// At the end itself only.
    End,
    /// At distances shrinking towards the end: a landmark or a limit.
    Near,
    /// The same at a removable point, where values may be rounding noise.
    Removable,
    /// The same with fewer probes: a zero of a wave.
    Wave,
}

struct Panel {
    left: f64,
    right: f64,
    value: f64,
    error: f64,
    /// Bound on the rounding error of `value`: the part whose signs may
    /// all agree, and the sum of squares of the rest.
    noise: f64,
    scatter: Scatter,
    /// The error estimate that rounding alone can produce: errors spread
    /// evenly up to their bounds exceed it about once in a hundred.
    floor: f64,
    /// Integral of the absolute value.
    size: f64,
    peak: f64,
    constant: Option<f64>,
    probed: [Probe; 2],
    /// Where to split when the error sits at one end, not in the middle.
    cut: Option<f64>,
    evaluations: usize,
}

// The rounded abscissa alone can lose most of a tiny distance x-c.
// Carry the addition and multiplication remainders to a shifted integrand.
fn add_parts(a: f64, b: f64) -> (f64, f64) {
    let sum = a + b;
    let part = sum - a;
    (sum, (a - (sum - part)) + (b - part))
}

fn ulp(x: f64) -> f64 {
    let m = x.abs().max(f64::MIN_POSITIVE);
    libm::nextafter(m, f64::INFINITY) - m
}

/// The polynomial through the 15 samples, at t in [-1, 1] off the nodes.
fn interpolate(samples: &[(f64, f64); 15], t: f64) -> f64 {
    let (mut top, mut bottom) = (0.0, 0.0);
    for (&(node, weight), &(v, _)) in NODES.iter().zip(samples) {
        let w = weight / (t - node);
        top += w * v;
        bottom += w;
    }
    top / bottom
}

/// Gauss-Kronrod value of one panel. `eval` returns the integrand and a
/// bound on its rounding error. The error estimate is the largest of
/// 1. the Gauss-Kronrod difference;
/// 2. the size of the Legendre coefficients 11 to 14. A corner or a
///    half-seen lobe leaves all four of similar size, so one difference that
///    is small by chance no longer looks like convergence (compare the null
///    rules of Berntsen and Espelid, ACM TOMS 17, 1991);
/// 3. what may hide between each end and the first node. There the panel's
///    own polynomial predicts the integrand. Next to a landmark and at the
///    limits of integration (`probed`) it is compared at distances shrinking
///    by thirds down to a few units in the last place; elsewhere at the end
///    itself. Any departure beyond rounding error counts over its distance.
///    A wide panel beside a narrow peak must not lose the peak's tail.
fn panel(
    eval: &impl Fn(f64, f64) -> (f64, f64),
    left: f64,
    right: f64,
    probed: [Probe; 2],
) -> Result<Panel> {
    let known = |x: f64, low: f64| {
        let (v, e) = eval(x, low);
        finite(v).map(|v| (v, e))
    };
    let (length, err) = add_parts(right, -left);
    let half = 0.5 * length;
    let (mid, low) = add_parts(left, half);
    let mut samples = [(0.0, 0.0); 15];
    for (slot, &(t, _)) in samples.iter_mut().zip(&NODES) {
        let offset = half * t;
        let (hi, residual) = add_parts(mid, offset);
        let lo = low + residual + libm::fma(half, t, -offset) + 0.5 * err * (1.0 + t);
        *slot = known(hi, lo)?;
    }
    let center = samples[7].0;
    let mut gauss = 0.417_959_183_673_469_4 * center;
    let mut kronrod = 0.209_482_141_084_727_82 * center;
    let mut absolute = kronrod.abs();
    for (i, &(_, kw, gw)) in QUADRATURE.iter().enumerate() {
        let ((l, _), (r, _)) = (samples[i], samples[14 - i]);
        kronrod += kw * (l + r);
        gauss += gw * (l + r);
        absolute += kw * (l.abs() + r.abs());
    }
    let value = finite(kronrod * half)?;
    let (mut min, mut max) = (center, center);
    let mut doubt: f64 = 0.0;
    for &(v, e) in &samples {
        min = min.min(v);
        max = max.max(v);
        doubt = doubt.max(e);
    }
    // Rounding errors at well separated nodes have independent signs. Not so
    // where one intermediate rounds the same way at every node: a large
    // relative error, or a panel only some thousand numbers wide.
    let (mut noise, mut scatter) = (0.0, Scatter::default());
    let loose = length > 16_384.0 * ulp(left.abs().max(right.abs()));
    let size = min.abs().max(max.abs());
    for (i, &(_, e)) in samples.iter().enumerate() {
        let share = half * KRONROD[i] * e;
        if loose && e <= 1e-6 * size {
            scatter.add(Scatter {
                sum: share,
                squares: share * share,
            });
        } else {
            noise += share;
        }
    }

    let mut terms = [0.0; 4];
    // Largest variance that rounding gives one of these terms.
    let mut blur: f64 = 0.0;
    for (n, (a, row)) in terms.iter_mut().zip(&LEGENDRE).enumerate() {
        let mirror = if n % 2 == 0 { -1.0 } else { 1.0 };
        let mut squares = (row[7] * samples[7].1) * (row[7] * samples[7].1);
        for (i, w) in row.iter().enumerate().take(7) {
            let ((l, el), (r, er)) = (samples[i], samples[14 - i]);
            *a += w * (l + mirror * r);
            squares += w * w * (el * el + er * er);
        }
        blur = blur.max(squares);
        *a = f64::abs(*a + row[7] * center);
    }
    let (inner, outer) = (terms[0].max(terms[1]), terms[2].max(terms[3]));
    // Falling fast, the terms left out are far below the Gauss-Kronrod
    // difference, which measures the last of these. At 0.03 the estimate
    // stays above the true error for one isolated corner, cusp or jump in
    // the panel; at 0.1 a corner near t = 0.926 gets through.
    let rest = if outer < 0.03 * inner {
        0.0
    } else {
        inner.max(outer)
    };
    let interior = ((kronrod - gauss) * half).abs().max(half * rest);

    let mut evaluations = 17;
    let gap = half * GAP;
    let mut edges = 0.0;
    let mut cut = None;
    let mut worst = 0.0;
    for (side, x) in [left, right].into_iter().enumerate() {
        let sign = if side == 0 { 1.0 } else { -1.0 };
        let (v, e) = known(x, 0.0)?;
        min = min.min(v);
        max = max.max(v);
        let step = (v - interpolate(&samples, -sign)).abs() - 2.0 * e - 4.0 * doubt;
        let (hidden, reach) = if probed[side] != Probe::End {
            // Look down to a few units in the last place, but no further than
            // 2^-60 of the way, unless that is still a long way in the units
            // of x: with limits like 0 and 1e30 the whole integrand can sit
            // beside a limit. Then take larger steps, not more of them.
            let fine = 4.0 * ulp(x);
            let floor = fine.max(libm::scalbn(gap, -60).min(libm::scalbn(1.0, -10)));
            let least = if probed[side] == Probe::Wave {
                9.0
            } else {
                3.0
            };
            let ratio = libm::pow(gap / floor, 1.0 / 38.0).max(least);
            // Times a distance, the length that its probe stands for and
            // almost a third more: 1.5 for a ratio of 3.
            let share = 1.3 * (libm::sqrt(ratio) - 1.0 / libm::sqrt(ratio));
            let (mut hidden, mut top, mut reach) = (0.0, 0.0, 0.0);
            let mut d = gap / ratio;
            while d >= floor {
                let (at, rest) = add_parts(x, sign * d);
                let (v, e) = known(at, rest)?;
                evaluations += 1;
                min = min.min(v);
                max = max.max(v);
                let expected = interpolate(&samples, -sign * (1.0 - d / half));
                let miss = (v - expected).abs();
                // Interpolation up to the end magnifies errors by less than 4.
                let mass = share * (miss - 2.0 * e - 4.0 * doubt).max(0.0) * d;
                hidden += mass;
                // Split just outside the largest contribution.
                if mass > top {
                    top = mass;
                    reach = d;
                }
                // A miss that rounding can explain still moves the area where
                // it is no small part of the value, as for a jump whose place
                // is only known to 1e-10.
                if probed[side] != Probe::Removable && e > 1e-6 * size {
                    noise += share * miss.min(2.0 * e) * d;
                }
                d /= ratio;
            }
            // Left between the end and the last probe: a jump at a landmark
            // lies up to about a unit in the last place from the number that
            // stands for it, but on a very wide panel this may be anything.
            if floor > fine {
                let mass = step.max(0.0) * ratio * d;
                hidden += mass;
                if mass > top {
                    reach = ratio * d;
                }
            } else {
                noise += step.max(0.0) * ulp(x);
            }
            (hidden, 8.0 * reach)
        } else {
            (step.max(0.0) * gap, length / 64.0)
        };
        if hidden > worst {
            worst = hidden;
            let at = x + sign * reach.min(0.5 * length);
            cut = (left < at && at < right).then_some(at);
        }
        edges += hidden;
    }
    Ok(Panel {
        left,
        right,
        value,
        error: finite(interior.max(edges))?,
        noise: finite(noise)?,
        scatter,
        floor: (1.5 * half * libm::sqrt(blur)).max(noise + scatter.total()),
        size: finite(absolute * half)?,
        peak: min.abs().max(max.abs()),
        constant: (min == max).then_some(min),
        probed,
        cut: cut.filter(|_| edges > interior),
        evaluations,
    })
}

/// Removable points of `p` among `candidates`: no value there, but a limit
/// (see `CompiledProgram::removable_at`).
fn removable_points(p: &CompiledProgram, candidates: impl IntoIterator<Item = f64>) -> Vec<f64> {
    candidates
        .into_iter()
        .filter(|&x| !p.eval(x).is_finite() && p.removable_at(x))
        .collect()
}

/// At or next to a removable point the 0/0 form can round to a non-finite
/// value. Use the value 2^-24 away on the same side instead; anywhere else
/// a non-finite value is returned unchanged and refused as before.
fn near_removable<T>(removable: &[f64], x: f64, v: T, ok: bool, eval: impl Fn(f64) -> T) -> T {
    if ok {
        return v;
    }
    removable
        .iter()
        .find(|&&r| (x - r).abs() <= 1e-6 * r.abs().max(1.0))
        .map_or(v, |&r| {
            let side = if x < r { -1.0 } else { 1.0 };
            eval(r + side * libm::scalbn(r.abs().max(1.0), -24))
        })
}

pub(super) fn compiled(
    p: &CompiledProgram,
    a: f64,
    b: f64,
    target: Option<f64>,
    breaks: Vec<f64>,
) -> Result<Outcome> {
    let mut points = Vec::new();
    let integrand = p.for_integration([a.min(b), a.max(b)], &mut points);
    // Only offer a change of method on an endpoint failure. Keep the
    // ordinary integral strict, including breakpoint and tolerance errors.
    let review = breaks.is_empty()
        && a != b
        && (b - a).is_finite()
        && target.is_none_or(|t| t.is_finite() && t > 0.0);
    let removable = removable_points(p, points.iter().chain(&breaks).copied().chain([a, b]));
    // Next to a removable point a sum's sign changes can be rounding noise,
    // as in (x - sin(x))/x^3. A knot there would draw samples into it.
    let mut index = 0;
    let mut single = integrand.single;
    points.retain(|&x| {
        let near = removable
            .iter()
            .any(|&r| x != r && (x - r).abs() <= libm::scalbn(r.abs().max(1.0), -10));
        let (v, e) = if near {
            integrand.eval_bounded(x, 0.0)
        } else {
            (0.0, 0.0)
        };
        let keep = v.is_finite() && e <= 1e-6 * (1.0 + v.abs());
        if !keep && index < integrand.single {
            single -= 1;
        }
        index += 1;
        keep
    });
    let out = adaptive(
        &|x, low| {
            let r = integrand.eval_bounded(x, low);
            near_removable(&removable, x, r, r.0.is_finite(), |y| {
                integrand.eval_bounded(y, 0.0)
            })
        },
        a,
        b,
        target,
        breaks,
        (&points, single, &removable),
        p.may_have_flat_tail(),
    )
    .map_err(|mut error| {
        if review && error.code == "domain_error" {
            let end = [("a", a), ("b", b)]
                .into_iter()
                .find(|(_, x)| !p.eval(*x).is_finite());
            if let Some((field, _)) = end {
                if integrand.possible_pole {
                    return domain(POLE);
                }
                if (1..8).all(|i| p.eval(a + (b - a) * (f64::from(i) / 8.0)).is_finite()) {
                    error.field = Some(field.to_owned());
                    error.message = "No finite value at an integration endpoint.".to_owned();
                }
            }
        }
        error
    })?;
    let settled = |number| {
        Ok(Outcome {
            number,
            miss: Miss::Other,
        })
    };
    let answer = &out.number;
    if a != b && integrand.unresolved() {
        let mut uncertain = result(
            answer.value,
            "gaussKronrod15",
            None,
            answer.evaluations.unwrap_or_default(),
            "unresolved_narrow_feature",
        )?;
        if integrand.possible_pole {
            uncertain.assurance.limitations = &[POLE, SAMPLED];
        }
        return settled(uncertain);
    }
    // A constant expression or a structural cancellation can establish
    // zero when a page of identical samples alone cannot.
    if answer.status == Some("unresolved_narrow_feature") && answer.value == 0.0 {
        use crate::OpCode::*;
        if p.constant() == Some(0.0)
            || matches!(
                p.ops(),
                [PushX, PushX, Sub] | [PushConst(0.0), PushX, Mul] | [PushX, PushConst(0.0), Mul]
            )
        {
            return settled(result(
                0.0,
                "gaussKronrod15",
                Some(0.0),
                answer.evaluations.unwrap_or_default(),
                "converged",
            )?);
        }
    }
    Ok(out)
}

/// The most one split can cost: two panels of 17 samples and up to 39 probes
/// at each probed end.
const SPLIT: usize = 2 * (17 + 39);
/// Panels start at most this many landmarks, in the order given.
const LANDMARKS: usize = 200;
/// Landmarks and explicit breakpoints whose two sides are probed.
const PROBED: usize = 64;
/// The zeros of periodic terms looked at, nine samples each.
const WAVES: usize = 400;

/// How near an answer that missed its goal still came. One that may miss a
/// feature is not `Near`, however small its error estimate.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Miss {
    /// Converged, or not known to be near.
    Other,
    /// Rounding is all that is in the way, and six digits are left.
    Rounding,
    /// Within 1e-10, or within the rounding of the parts that cancel.
    Near,
}

pub(super) struct Outcome {
    pub(super) number: Number,
    pub(super) miss: Miss,
}

/// Globally adaptive Gauss-Kronrod quadrature of an integrand that comes
/// with a bound on its rounding error. That bound, summed over the panels,
/// belongs to the error estimate, and a panel already down to its rounding
/// error is not split further: closer samples would only read more noise.
pub(super) fn adaptive(
    eval: &impl Fn(f64, f64) -> (f64, f64),
    a: f64,
    b: f64,
    target: Option<f64>,
    mut breaks: Vec<f64>,
    (points, single, removable): (&[f64], usize, &[f64]),
    check_flat_tail: bool,
) -> Result<Outcome> {
    let target = tolerance(target)?;
    let (lo, hi) = (a.min(b), a.max(b));
    let width = finite(hi - lo)?;
    if breaks.len() > 200 || breaks.iter().any(|&x| !x.is_finite() || x <= lo || x >= hi) {
        return Err(domain(
            "Supply at most 200 breakpoints strictly inside the integration interval.",
        ));
    }
    if a == b {
        return Ok(Outcome {
            number: result(0.0, "gaussKronrod15", Some(0.0), 0, "converged")?,
            miss: Miss::Other,
        });
    }
    // Automatic knots are separate from the 200 explicit breakpoints.
    // A finite budget bounds both the initial panels and later refinements.
    // Those after `single` belong to periodic terms, mostly smooth waves
    // whose zeros need no knot. When there are many, keep a zero only if the
    // integrand bends or steps within a small part of the average distance
    // between them, as at every pulse of exp(-1e6 sin(50x)^2).
    let mut evaluations = 0;
    let waves = points.len().saturating_sub(single).min(WAVES);
    let step = width / (32.0 * waves.max(1) as f64);
    let narrow = |x: f64| {
        let f = |t: f64| eval(t.clamp(lo, hi), 0.0).0;
        let m = f(x);
        let pairs = [8.0, 1.0, 1.0 / 64.0, 1.0 / 4096.0].map(|k| {
            let d = (k * step).max(64.0 * ulp(x));
            [f(x - d), f(x + d)]
        });
        let all = pairs.iter().flatten();
        let top = all.clone().fold(m, |a, &b| a.max(b));
        let bottom = all.fold(m, |a, &b| a.min(b));
        pairs[1..].iter().any(|&[l, r]| {
            let bend = (m - 0.5 * (l + r)).abs();
            let rise = (r - l).abs();
            bend.is_nan() || bend > 0.05 * (top - bottom) || rise > 0.25 * (top - bottom)
        })
    };
    let mut full = false;
    let mut landmarks: Vec<f64> = Vec::new();
    let mut probes = breaks.clone();
    let mut coarse: Vec<f64> = Vec::new();
    for (i, &x) in points.iter().take(single + WAVES).enumerate() {
        if landmarks.len() == LANDMARKS {
            full = true;
            break;
        }
        // One feature can be found twice, a rounding error apart.
        if x <= lo || x >= hi || landmarks.iter().any(|&y| (x - y).abs() <= 2.0 * ulp(x)) {
            continue;
        }
        if i < single {
            probes.push(x);
        } else if waves <= PROBED {
            coarse.push(x);
        } else {
            evaluations += 9;
            if !narrow(x) {
                continue;
            }
        }
        landmarks.push(x);
    }
    probes.truncate(PROBED);
    probes.extend([lo, hi]);
    breaks.extend(landmarks);
    for i in 1..16 {
        let x = lo + (f64::from(i) / 16.0) * width;
        let distance = breaks
            .iter()
            .fold(f64::INFINITY, |d, &k| d.min((x - k).abs()));
        // A grid line right beside a knot would cut its feature in two: leave
        // it out within a few numbers, and probe it like the knot nearby.
        if distance <= 16.0 * ulp(x) {
            continue;
        }
        if distance <= width / 1024.0 {
            probes.push(x);
        }
        breaks.push(x);
    }
    breaks.push(lo);
    breaks.push(hi);
    breaks.sort_by(f64::total_cmp);
    breaks.dedup();
    probes.sort_by(f64::total_cmp);
    let probed = |x: f64| {
        if probes.binary_search_by(|p| p.total_cmp(&x)).is_err() {
            if coarse.contains(&x) {
                Probe::Wave
            } else {
                Probe::End
            }
        } else if removable.contains(&x) {
            Probe::Removable
        } else {
            Probe::Near
        }
    };
    let mut panels = breaks
        .windows(2)
        .map(|w| panel(eval, w[0], w[1], [probed(w[0]), probed(w[1])]))
        .collect::<Result<Vec<_>>>()?;
    // An exponential can underflow at every probe. A constant offset
    // must not turn that absence of information into a convergence claim.
    let no_variation = check_flat_tail
        && panels
            .first()
            .and_then(|p| p.constant)
            .is_some_and(|v| panels.iter().all(|p| p.constant == Some(v)));
    evaluations += panels.iter().map(|p| p.evaluations).sum::<usize>();
    loop {
        let mut sum = SumAccumulator::default();
        let mut error = SumAccumulator::default();
        let mut noise = SumAccumulator::default();
        let mut scatter = Scatter::default();
        let mut size = SumAccumulator::default();
        let mut peak: f64 = 0.0;
        for p in &panels {
            size.add(p.size);
            sum.add(p.value);
            error.add(p.error);
            noise.add(p.noise);
            scatter.add(p.scatter);
            peak = peak.max(p.peak);
        }
        let value = finite(if a > b { -sum.value() } else { sum.value() })?;
        let error = finite(error.value())?;
        let noise = finite(noise.value() + scatter.total())?;
        let goal = target * (1.0 + value.abs());
        // The panel to split: the largest error above its own rounding.
        let split = panels
            .iter()
            .enumerate()
            .filter(|(_, p)| p.error > p.floor)
            .max_by(|(_, a), (_, b)| a.error.total_cmp(&b.error))
            .map(|(index, p)| {
                let mid = p.left + 0.5 * (p.right - p.left);
                (index, p.left, p.cut.unwrap_or(mid), p.right, p.probed)
            });
        let status = if peak == 0.0 || no_variation {
            Some("unresolved_narrow_feature")
        } else if error + noise <= goal {
            Some(if full {
                "unresolved_narrow_feature"
            } else {
                "converged"
            })
        } else if error <= goal.max(noise) && noise >= goal {
            // Rounding alone exceeds the goal: more samples cannot help.
            Some("unresolved_narrow_feature")
        } else if evaluations + SPLIT > BUDGET {
            Some("budget_exhausted")
        } else if split.is_none_or(|(_, l, m, r, _)| m <= l || m >= r) {
            Some("unresolved_narrow_feature")
        } else {
            None
        };
        if let (None, Some((index, left, mid, right, probed))) = (status, split) {
            let first = panel(eval, left, mid, [probed[0], Probe::End])?;
            let second = panel(eval, mid, right, [Probe::End, probed[1]])?;
            evaluations += first.evaluations + second.evaluations;
            panels[index] = first;
            panels.push(second);
            continue;
        }
        // Compare with the answer, or with the parts that cancel in it: x^3
        // from -100 to 100 is 0 to within 1e-8, of 5e7.
        let estimate = finite(error + noise)?;
        let (scale, size) = (1.0 + value.abs(), size.value());
        let rounding = split.is_none() || (error <= 4.0 * noise && noise >= 0.25 * goal);
        let settled = status == Some("budget_exhausted")
            || (status == Some("unresolved_narrow_feature") && rounding);
        let miss = if peak == 0.0 || no_variation || full || !settled {
            Miss::Other
        } else if estimate <= (1e-10 * scale).max(1e-14 * size) {
            Miss::Near
        } else if rounding && estimate <= 1e-6 * scale.max(size) {
            Miss::Rounding
        } else {
            Miss::Other
        };
        // More samples or breakpoints would not help here.
        let status = if rounding && miss != Miss::Other {
            Some("rounding_limited")
        } else {
            status
        };
        return Ok(Outcome {
            number: result(
                value,
                "gaussKronrod15",
                (peak > 0.0 && !no_variation).then_some(estimate),
                evaluations,
                status.unwrap_or("unresolved_narrow_feature"),
            )?,
            miss,
        });
    }
}

// The trapezoid grids are nested. At double resolution the even nodes
// already contributed half their old weight. Only sample the odd nodes.
struct OpenPiece {
    left: f64,
    right: f64,
    value: f64,
    tail: f64,
    extent: u32,
}

impl OpenPiece {
    fn new(left: f64, right: f64, eval: &impl Fn(f64, f64) -> f64) -> Result<Self> {
        let (width, rem) = add_parts(right, -left);
        let (x, low) = add_parts(left, 0.5 * width);
        let center = finite(eval(x, low + 0.5 * rem))?;
        let value = finite((center * core::f64::consts::FRAC_PI_4) * width)?;
        // Use the furthest whole step whose distance is still a normal
        // number. Underflow is not evidence that the tail has decayed.
        let extent = (3..=6u32)
            .rev()
            .find(|&k| {
                let q = libm::exp(-core::f64::consts::PI * libm::sinh(f64::from(k)));
                (width * (q / (1.0 + q))).is_normal()
            })
            .ok_or_else(|| domain("Insufficient resolution near an integration endpoint."))?;
        Ok(Self {
            left,
            right,
            extent,
            value,
            tail: 0.0,
        })
    }

    fn refine(&mut self, divisions: u32, eval: &impl Fn(f64, f64) -> f64) -> Result<f64> {
        let width = self.right - self.left;
        let first = divisions == 1;
        let h = 1.0 / f64::from(divisions);
        let mut sum = SumAccumulator::default();
        sum.add(if first { self.value } else { self.value * 0.5 });
        let mut prior = [0.0; 2];
        for i in (1..=self.extent * divisions).step_by(if first { 1 } else { 2 }) {
            let t = f64::from(i) * h;
            let q = libm::exp(-core::f64::consts::PI * libm::sinh(t));
            let offset = width * (q / (1.0 + q));
            let weight =
                width * (core::f64::consts::PI * libm::cosh(t) * q / ((1.0 + q) * (1.0 + q)));
            let nodes = [add_parts(self.left, offset), add_parts(self.right, -offset)];
            for (side, (x, low)) in nodes.into_iter().enumerate() {
                let term = finite(eval(x, low) * weight)?;
                sum.add(term * h);
                // The same terminal nodes occur on every grid. Require
                // decay separately on each side even for tiny numerators.
                if first && i == self.extent - 1 {
                    prior[side] = term.abs();
                }
                if first && i == self.extent {
                    if term != 0.0 && term.abs() >= 0.5 * prior[side] {
                        return Err(domain(
                            "The transformed integrand does not decay at an endpoint.",
                        ));
                    }
                    self.tail = self.tail.max(term.abs());
                }
            }
        }
        let next = finite(sum.value())?;
        let error = (next - self.value).abs().max(self.tail);
        self.value = next;
        Ok(error)
    }
}

/// Double exponential change of variables on a bounded open interval.
/// Keep each distance from its own endpoint. Even when the rounded
/// coordinate equals that endpoint its low part is still significant.
pub(super) fn improper(p: &CompiledProgram, a: f64, b: f64, target: Option<f64>) -> Result<Number> {
    let target = tolerance(target)?;
    if a == b {
        return Err(domain(
            "An improper integral requires distinct finite endpoints.",
        ));
    }
    let (lo, hi) = (a.min(b), a.max(b));
    finite(hi - lo)?;
    let mut points = Vec::new();
    let integrand = p.for_integration([lo, hi], &mut points);
    if integrand.possible_pole {
        return Err(domain(POLE));
    }
    points.retain(|&x| lo < x && x < hi);
    points.sort_by(f64::total_cmp);
    points.dedup();
    if points.len() > 32 {
        return Err(domain("Too many interior features. Use shorter intervals."));
    }
    // A break introduced by the rule must be finite. Never erase a
    // singularity by treating it as two independent open endpoints.
    // The pole check examined both endpoints of the original program.
    let mut evaluations = 2usize;
    let (lo, hi) = (a.min(b), a.max(b));
    let removable = removable_points(p, points.iter().copied());
    for &x in &points {
        // A removable point (sin(x)/x at 0) may split the interval; any
        // other non-finite break is a singularity and stays refused.
        if !removable.contains(&x) {
            finite(p.eval(x))?;
        }
        evaluations += 1;
    }
    let integrand_eval = |x: f64, low: f64| {
        let v = integrand.eval_pair(x, low);
        near_removable(&removable, x, v, v.is_finite(), |y| p.eval(y))
    };
    points.insert(0, lo);
    points.push(hi);
    let mut pieces = Vec::new();
    for pair in points.windows(2) {
        pieces.push(OpenPiece::new(pair[0], pair[1], &integrand_eval)?);
        evaluations += 1;
    }
    let mut stable = 0;
    for level in 0..=10 {
        let divisions = 1u32 << level;
        let increment =
            divisions.max(2) as usize * pieces.iter().map(|p| p.extent as usize).sum::<usize>();
        if evaluations + increment > BUDGET {
            break;
        }
        let mut total = SumAccumulator::default();
        let mut error = 0.0;
        for piece in &mut pieces {
            // Compare refinements before summing. Cancellation between
            // neighbouring pieces must not conceal their separate errors.
            error += piece.refine(divisions, &integrand_eval)?;
            total.add(piece.value);
        }
        evaluations += increment;
        let value = finite(total.value())?;
        if level > 0 && error <= target * (1.0 + value.abs()) {
            stable += 1;
            if stable >= 2 && !integrand.unresolved() {
                return result(
                    if a > b { -value } else { value },
                    "tanhSinh",
                    Some(error),
                    evaluations,
                    "converged",
                );
            }
        } else {
            stable = 0;
        }
    }
    Err(domain(
        "Improper integral diverges or its transformed tails did not converge within tolerance.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn unresolved_oscillation_returns_the_estimate_used_and_exact_work_count() {
        let count = Cell::new(0);
        let r = adaptive(
            &|x, _| {
                count.set(count.get() + 1);
                (libm::sin(12_345.0 * x), 0.0)
            },
            0.0,
            1.0,
            Some(1e-16),
            vec![],
            (&[], 0, &[]),
            false,
        )
        .unwrap()
        .number;
        assert_eq!(r.evaluations, Some(count.get()));
        assert!(count.get() <= BUDGET);
        assert_eq!(r.status, Some("budget_exhausted"));
        assert!(r.assurance.error_estimate.is_some_and(|e| e > 1e-16));
        assert_eq!(r.assurance.rigorous_bound, None);
    }

    #[test]
    fn one_corner_cusp_or_jump_never_hides_from_the_panel_estimate() {
        for i in 0..=4000 {
            let c = -1.0 + f64::from(i) / 2000.0;
            let corner = |x: f64, _: f64| ((x - c).max(0.0), 0.0);
            let cusp = |x: f64, _: f64| (libm::sqrt((x - c).abs()), 0.0);
            let jump = |x: f64, _: f64| (f64::from(x > c), 0.0);
            let root = |t: f64| t * libm::sqrt(t) / 1.5;
            let end = [Probe::End; 2];
            for (p, exact) in [
                (panel(&corner, -1.0, 1.0, end), 0.5 * (1.0 - c) * (1.0 - c)),
                (panel(&cusp, -1.0, 1.0, end), root(1.0 - c) + root(1.0 + c)),
                (panel(&jump, -1.0, 1.0, end), 1.0 - c),
            ] {
                let p = p.unwrap();
                assert!(
                    (p.value - exact).abs() <= p.error + 1e-14,
                    "{c}: {} {}",
                    p.value,
                    p.error
                );
            }
        }
    }

    #[test]
    fn panel_tables_reproduce_polynomials() {
        // Legendre polynomials 0 to 14 at 0.3 and 1 by recurrence.
        let legendre = |n: usize, t: f64| {
            let (mut p, mut q) = (1.0, t);
            for k in 1..n.max(1) {
                let k = k as f64;
                (p, q) = (q, ((2.0 * k + 1.0) * t * q - k * p) / (k + 1.0));
            }
            if n == 0 {
                1.0
            } else {
                q
            }
        };
        for n in 0..=14 {
            let samples = NODES.map(|(t, _)| (legendre(n, t), 0.0));
            for t in [-1.0, -0.999, 0.3, 1.0] {
                assert!(
                    (interpolate(&samples, t) - legendre(n, t)).abs() < 1e-14,
                    "{n}"
                );
            }
            for (row, order) in LEGENDRE.iter().zip(11..) {
                let mirror = if order % 2 == 1 { -1.0 } else { 1.0 };
                let mut a = row[7] * samples[7].0;
                for i in 0..7 {
                    a += row[i] * (samples[i].0 + mirror * samples[14 - i].0);
                }
                let expected = f64::from(n == order);
                assert!((a - expected).abs() < 1e-14, "{n} {order}: {a}");
            }
        }
        assert!((KRONROD.iter().sum::<f64>() - 2.0).abs() < 1e-15);
    }
}

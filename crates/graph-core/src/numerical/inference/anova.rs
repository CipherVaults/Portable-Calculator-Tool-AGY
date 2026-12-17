//! Fixed-effects ANOVA. For unequal replication, use sequential sums of squares
//! in the declared order A, B, A×B. A complete cross with one observation per
//! cell instead tests the additive model, using its residual as error.
use super::*;

#[derive(Serialize)]
pub(super) struct Row {
    source: &'static str,
    ss: f64,
    df: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    f: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    p: Option<f64>,
}

// A decimal adapter may supply distinct labels whose binary64 projections
// coincide. Only the ranks enter the linear algebra. Restore the exact keys
// in the same order as the cells, keeping numeric API responses unchanged.
#[derive(Serialize)]
#[serde(untagged)]
enum Levels {
    Numeric(Vec<f64>),
    Decimal(Vec<String>),
}

impl Levels {
    fn restore(&mut self, labels: Option<Vec<String>>) -> Result<()> {
        let Some(labels) = labels else { return Ok(()) };
        let Self::Numeric(ranks) = self else {
            return Err(domain("Factor labels are already assigned."));
        };
        if ranks.len() != labels.len()
            || !ranks.iter().enumerate().all(|(i, &rank)| rank == i as f64)
        {
            return Err(domain("Factor labels must match the interaction grid."));
        }
        *self = Self::Decimal(labels);
        Ok(())
    }
}

impl Output {
    /// Attach sorted factor names to the axes of a zero-based coded ANOVA.
    pub fn with_factor_labels(
        mut self,
        a: Option<Vec<String>>,
        b: Option<Vec<String>>,
    ) -> Result<Self> {
        if let Some(grid) = &mut self.interaction {
            grid.levels_a.restore(a)?;
            grid.levels_b.restore(b)?;
        }
        Ok(self)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Interaction {
    levels_a: Levels,
    levels_b: Levels,
    pub(super) means: Vec<Vec<f64>>,
}

#[derive(Clone, Copy, Default)]
struct Cell {
    n: u32,
    mean: f64,
    m2: f64,
}

impl Cell {
    fn push(&mut self, x: f64) {
        self.n += 1;
        let delta = x - self.mean;
        self.mean += delta / f64::from(self.n);
        self.m2 += delta * (x - self.mean);
    }
}

fn labels(v: &[f64]) -> Vec<f64> {
    let mut levels = v.to_vec();
    levels.sort_by(f64::total_cmp);
    levels.dedup();
    levels
}
fn index(levels: &[f64], label: f64) -> Result<usize> {
    levels
        .binary_search_by(|x| x.partial_cmp(&label).unwrap_or(core::cmp::Ordering::Equal))
        .map_err(|_| domain("Invalid factor level."))
}
fn squared(x: f64) -> f64 {
    x * x
}

fn finish(
    out: &mut Output,
    effects: &[(&'static str, u32, f64)],
    error_df: u32,
    error_ss: f64,
    total: Cell,
) -> Result<()> {
    if error_df == 0 {
        return Err(domain("The design has no residual degrees of freedom."));
    }
    let error_ms = positive(error_ss / f64::from(error_df))?;
    for &(source, df, ss) in effects {
        let ms = finite(ss / f64::from(df))?;
        let f = finite(ms / error_ms)?;
        let family = Family::F {
            df1: f64::from(df),
            df2: f64::from(error_df),
        };
        let p = probability(family, Query::Survival { x: f })?;
        if out.rows.is_empty() {
            out.df = Some(f64::from(df));
            out.df2 = Some(f64::from(error_df));
            test(out, family, Alternative::Greater, f)?;
        }
        out.rows.push(Row {
            source,
            ss,
            df,
            ms: Some(ms),
            f: Some(f),
            p: Some(p),
        });
    }
    out.rows.push(Row {
        source: "error",
        ss: error_ss,
        df: error_df,
        ms: Some(error_ms),
        f: None,
        p: None,
    });
    out.rows.push(Row {
        source: "total",
        ss: finite(total.m2)?,
        df: total.n - 1,
        ms: None,
        f: None,
        p: None,
    });
    Ok(())
}

/// Fit the reduced additive model to centered cell means by alternating weighted
/// least squares. Complete crossing guarantees identifiability up to an intercept.
fn additive(
    cells: &[Cell],
    a_len: usize,
    b_len: usize,
    rows: &[Cell],
    cols: &[Cell],
) -> Result<(Vec<f64>, Vec<f64>)> {
    let mut a: Vec<_> = rows.iter().map(|r| r.mean).collect();
    let mut b = vec![0.0; b_len];
    let scale = cells.iter().map(|c| c.mean.abs()).fold(0.0, f64::max);
    for _ in 0..512 {
        let mut delta = 0.0_f64;
        for j in 0..b_len {
            let value = sum((0..a_len).map(|i| {
                let c = cells[i * b_len + j];
                f64::from(c.n) * (c.mean - a[i])
            }))? / f64::from(cols[j].n);
            delta = delta.max((b[j] - value).abs());
            b[j] = value;
        }
        for i in 0..a_len {
            let value = sum((0..b_len).map(|j| {
                let c = cells[i * b_len + j];
                f64::from(c.n) * (c.mean - b[j])
            }))? / f64::from(rows[i].n);
            delta = delta.max((a[i] - value).abs());
            a[i] = value;
        }
        if delta <= 64.0 * f64::EPSILON * scale || delta == 0.0 {
            return Ok((a, b));
        }
    }
    Err(domain("The weighted additive model did not converge."))
}

/// Welch's one-way F test with Satterthwaite denominator degrees of freedom.
fn welch(rows: &[Cell], out: &mut Output) -> Result<()> {
    let vars = rows.iter().map(|c| {
        if c.n < 2 || c.m2 <= 0. {
            return Err(domain("Welch ANOVA requires at least two observations and positive variance in every group."));
        }
        let n = f64::from(c.n);
        positive(c.m2 / (n-1.) / n)
    }).collect::<Result<Vec<_>>>()?;
    // Relative inverse variances avoid overflowing a reciprocal.
    let scale = vars.iter().copied().fold(f64::INFINITY, f64::min);
    let weights: Vec<_> = vars.iter().map(|v| scale / v).collect();
    let total = sum(weights.iter().copied())?;
    let origin = rows[0].mean;
    let offset = sum(rows
        .iter()
        .zip(&weights)
        .map(|(c, w)| (c.mean - origin) * (w / total)))?;
    let k = rows.len() as f64;
    let correction = sum(rows
        .iter()
        .zip(&weights)
        .map(|(c, w)| squared(1. - w / total) / f64::from(c.n - 1)))?;
    let df1 = k - 1.;
    let df2 = (k * k - 1.) / (3. * correction);
    let numerator = sum(rows
        .iter()
        .zip(&vars)
        .map(|(c, v)| squared(((c.mean - origin) - offset) / libm::sqrt(*v))))?
        / df1;
    let f = numerator / (1. + 2. * (k - 2.) * correction / (k * k - 1.));
    out.df = Some(df1);
    out.df2 = Some(df2);
    test(out, Family::F { df1, df2 }, Alternative::Greater, f)
}

pub(super) fn run(req: &Request, out: &mut Output) -> Result<()> {
    let factors = required(req.factor_a.as_deref())?;
    let data = required(req.values.as_deref())?;
    if data.len() < 3 || data.len() > MAX_N as usize || data.len() != factors.len() {
        return Err(domain("Supply one factor level for each response."));
    }
    let levels_a = labels(factors);
    if levels_a.len() < 2 {
        return Err(domain("Factor A needs at least two levels."));
    }
    let mut rows = vec![Cell::default(); levels_a.len()];
    let mut total = Cell::default();
    let origin = data[0]; // center before accumulating, including data with common leading digits
    for (&a, &v) in factors.iter().zip(data) {
        rows[index(&levels_a, a)?].push(v - origin);
        total.push(v - origin);
    }
    if req.welch {
        return welch(&rows, out);
    }
    let ss_a = sum(rows
        .iter()
        .map(|c| f64::from(c.n) * squared(c.mean - total.mean)))?;
    let a_len = levels_a.len();
    let df_a = a_len as u32 - 1;
    if matches!(req.kind, Kind::Anova1) {
        let ss_error = sum(rows.iter().map(|c| c.m2))?;
        return finish(
            out,
            &[("factorA", df_a, ss_a)],
            total.n - a_len as u32,
            ss_error,
            total,
        );
    }
    let second = required(req.factor_b.as_deref())?;
    if second.len() != data.len() {
        return Err(domain("Supply one Factor B level for every response."));
    }
    let levels_b = labels(second);
    let b_len = levels_b.len();
    let cell_count = a_len.saturating_mul(b_len);
    if b_len < 2 || cell_count > data.len() {
        return Err(domain(
            "Use at least two levels per factor and fill all cells.",
        ));
    }
    let mut cells = vec![Cell::default(); cell_count];
    let mut cols = vec![Cell::default(); b_len];
    for ((&a, &b), &v) in factors.iter().zip(second).zip(data) {
        let j = index(&levels_b, b)?;
        cells[index(&levels_a, a)? * b_len + j].push(v - origin);
        cols[j].push(v - origin);
    }
    if cells.iter().any(|c| c.n == 0) {
        return Err(domain("Two-way ANOVA needs every factor combination."));
    }
    let (a, b) = additive(&cells, a_len, b_len, &rows, &cols)?;
    let ss_b = sum(cells.iter().enumerate().map(|(k, c)| {
        let i = k / b_len;
        f64::from(c.n) * squared(a[i] + b[k % b_len] - rows[i].mean)
    }))?;
    let ss_ab = sum(cells
        .iter()
        .enumerate()
        .map(|(k, c)| f64::from(c.n) * squared(c.mean - a[k / b_len] - b[k % b_len])))?;
    let df_b = b_len as u32 - 1;
    let df_ab = df_a * df_b;
    let mut effects = vec![("factorA", df_a, ss_a), ("factorB", df_b, ss_b)];
    let (error_df, error_ss) = if cell_count == data.len() {
        out.method_metadata.sums_of_squares = Some("unreplicated_additive");
        out.assumptions
            .push("Unreplicated additive model: interaction is confounded with residual error.");
        (df_ab, ss_ab)
    } else {
        out.method_metadata.sums_of_squares = Some("type_i_sequential");
        out.assumptions
            .push("Type I sequential sums of squares in order A, B, A x B.");
        effects.push(("interaction", df_ab, ss_ab));
        (
            total.n - cell_count as u32,
            sum(cells.iter().map(|c| c.m2))?,
        )
    };
    let means = (0..b_len)
        .map(|j| {
            (0..a_len)
                .map(|i| finite(cells[i * b_len + j].mean + origin))
                .collect()
        })
        .collect::<Result<_>>()?;
    out.interaction = Some(Interaction {
        levels_a: Levels::Numeric(levels_a),
        levels_b: Levels::Numeric(levels_b),
        means,
    });
    finish(out, &effects, error_df, error_ss, total)
}

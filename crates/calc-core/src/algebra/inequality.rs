//! Polynomial sign charts. Exact rational remainders certify the distinct real
//! root count before decimal endpoints are exposed. Infinite bounds serialize as null.
use super::*;
use crate::fraction::Fraction;

type Poly = Vec<Fraction>;
fn limit() -> NumError {
    domain("Polynomial exceeds the exact rational certification budget.")
}
fn trim(poly: &mut Poly) {
    while poly.last().is_some_and(|c| c.num == 0) {
        poly.pop();
    }
}
fn remainder(mut a: Poly, b: &Poly) -> Result<(Poly, Poly)> {
    let lead = b.last().ok_or_else(limit)?;
    let inv = Fraction::new(lead.den, lead.num).ok_or_else(limit)?;
    let zero = Fraction { num: 0, den: 1 };
    let mut quotient = vec![zero; a.len().saturating_sub(b.len()) + 1];
    while a.len() >= b.len() {
        let shift = a.len() - b.len();
        let f = a[a.len() - 1].mul(inv).ok_or_else(limit)?;
        quotient[shift] = f;
        for (i, &v) in b.iter().enumerate() {
            let d = f.mul(v).ok_or_else(limit)?;
            a[i + shift] = a[i + shift]
                .add(Fraction {
                    num: -d.num,
                    den: d.den,
                })
                .ok_or_else(limit)?;
        }
        trim(&mut a);
    }
    trim(&mut quotient);
    Ok((quotient, a))
}
fn derivative(p: &Poly) -> Result<Poly> {
    p.iter()
        .enumerate()
        .skip(1)
        .map(|(i, v)| {
            v.mul(Fraction {
                num: i as i128,
                den: 1,
            })
            .ok_or_else(limit)
        })
        .collect()
}
fn chain(p: &Poly) -> Result<Vec<Poly>> {
    let mut seq = vec![p.clone(), derivative(p)?];
    while seq.last().is_some_and(|x| !x.is_empty()) {
        let n = seq.len();
        let (_, mut r) = remainder(seq[n - 2].clone(), &seq[n - 1])?;
        for f in &mut r {
            f.num = -f.num;
        }
        seq.push(r);
    }
    seq.pop();
    Ok(seq)
}
fn variations(seq: &[Poly], negative: bool) -> usize {
    let signs: Vec<_> = seq
        .iter()
        .filter_map(|p| {
            p.last()
                .map(|v| (v.num < 0) ^ (negative && p.len().is_multiple_of(2)))
        })
        .collect();
    signs.windows(2).filter(|s| s[0] != s[1]).count()
}
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Relation {
    Lt,
    Le,
    Gt,
    Ge,
}
impl Relation {
    fn accepts(self, sign: i8) -> bool {
        match self {
            Self::Lt => sign < 0,
            Self::Le => sign <= 0,
            Self::Gt => sign > 0,
            Self::Ge => sign >= 0,
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    coefficients: Vec<Dec>,
    relation: Relation,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Interval {
    lo: Option<Dec>,
    hi: Option<Dec>,
    lo_closed: bool,
    hi_closed: bool,
}
#[derive(Serialize)]
pub struct Output {
    intervals: Vec<Interval>,
    points: Vec<Dec>,
    coverage: &'static str,
}

pub fn solve(req: Request) -> Result<Output> {
    if req.coefficients.is_empty() || req.coefficients.len() > 5 {
        return Err(domain("Use a polynomial of degree at most four."));
    }
    let coeffs: Vec<_> = req
        .coefficients
        .into_iter()
        .skip_while(|x| x.is_zero())
        .collect();
    let zero = req.relation.accepts(0);
    let mut out = Output {
        intervals: Vec::new(),
        points: Vec::new(),
        coverage: "certifiedRealRootCount",
    };
    if coeffs.len() < 2 {
        let sign = coeffs
            .first()
            .map_or(0, |x| if x.is_negative() { -1 } else { 1 });
        if req.relation.accepts(sign) {
            out.intervals.push(Interval {
                lo: None,
                hi: None,
                lo_closed: false,
                hi_closed: false,
            });
        }
        return Ok(out);
    }
    let p = coeffs
        .iter()
        .rev()
        .map(|c| Fraction::literal(&c.to_canonical_string()).ok_or_else(limit))
        .collect::<Result<Poly>>()?;
    let seq = chain(&p)?;
    let gcd = seq.last().ok_or_else(limit)?;
    let (simple, _) = remainder(p, gcd)?;
    let co = simple
        .iter()
        .rev()
        .map(|f| Dec::parse(&f.num.to_string())?.div(Dec::parse(&f.den.to_string())?))
        .collect::<Result<Vec<_>>>()?;
    let roots = if co.len() == 2 {
        vec![co[1].neg().div(co[0])?]
    } else {
        polynomial(&co)?
            .into_iter()
            .filter(|z| z.im.is_zero())
            .map(|z| z.re)
            .collect()
    };
    let count = variations(&seq, true)
        .checked_sub(variations(&seq, false))
        .ok_or_else(limit)?;
    if roots.len() != count || roots.windows(2).any(|r| r[0] >= r[1]) {
        return Err(domain("Real root isolation was inconclusive."));
    }
    let mut selected = Vec::new();
    for i in 0..=roots.len() {
        let lo = i.checked_sub(1).and_then(|k| roots.get(k)).copied();
        let hi = roots.get(i).copied();
        let negative = match (lo, hi) {
            (Some(a), Some(b)) => {
                let x = a.mul(Dec::HALF)?.add(b.mul(Dec::HALF)?)?;
                let y = coeffs.iter().try_fold(Dec::ZERO, |v, &c| horner(x, v, c))?;
                if y.is_zero() {
                    return Err(domain("Root spacing exceeds working precision."));
                }
                y.is_negative()
            }
            (None, Some(_)) => coeffs[0].is_negative() ^ coeffs.len().is_multiple_of(2),
            _ => coeffs[0].is_negative(),
        };
        let include = req.relation.accepts(if negative { -1 } else { 1 });
        selected.push(include);
        if include {
            if let Some(last) = out.intervals.last_mut() {
                if zero && last.hi == lo {
                    last.hi = hi;
                    last.hi_closed = hi.is_some();
                    continue;
                }
            }
            out.intervals.push(Interval {
                lo,
                hi,
                lo_closed: lo.is_some() && zero,
                hi_closed: hi.is_some() && zero,
            });
        }
    }
    if zero {
        for (i, &v) in roots.iter().enumerate() {
            if !selected[i] && !selected[i + 1] {
                out.points.push(v);
            }
        }
    }
    Ok(out)
}

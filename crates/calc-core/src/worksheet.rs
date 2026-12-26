//! Exact list arithmetic and bounded, reproducible worksheet commands.
mod random;
mod reduction;
use crate::algebra::{self, solver, Complex};
use crate::assurance::Assurance;
use crate::formula::{invalid, parse_bound, Context, Expr, Result};
use calc_num::{AngleUnit, Dec};
pub use reduction::Reduction;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Reduce {
        operation: Reduction,
        values: Vec<Dec>,
        frequency: Option<Vec<u32>>,
    },
    Solver(solver::SolverRequest),
    MatrixBank(Box<crate::matrix_bank::Request>),
    Constant {
        key: String,
    },
    Pol {
        x: Dec,
        y: Dec,
        #[serde(default, rename = "angleUnit")]
        angle_unit: AngleUnit,
    },
    Rec {
        r: Dec,
        theta: Dec,
        #[serde(default, rename = "angleUnit")]
        angle_unit: AngleUnit,
    },
    RanInt {
        #[serde(with = "random::counter")]
        seed: u64,
        min: i64,
        max: i64,
        #[serde(default = "one")]
        count: usize,
    },
    RanNorm {
        #[serde(with = "random::counter")]
        seed: u64,
        mean: Dec,
        sigma: Dec,
        #[serde(default = "one")]
        count: usize,
    },
    RanBin {
        #[serde(with = "random::counter")]
        seed: u64,
        n: u32,
        p: Dec,
        #[serde(default = "one")]
        count: usize,
    },
    RanList {
        #[serde(with = "random::counter")]
        seed: u64,
        count: usize,
    },
    RanStream {
        #[serde(rename = "streamId")]
        stream_id: u8,
        #[serde(with = "random::counter")]
        step: u64,
    },
    RanStreamList {
        #[serde(rename = "streamId")]
        stream_id: u8,
        #[serde(with = "random::counter")]
        step: u64,
        count: usize,
    },
    Factor {
        value: u64,
    },
    Simplify {
        numerator: i64,
        denominator: i64,
        divisor: Option<u64>,
    },
    Map {
        function: crate::scientific::ListFunction,
        values: Vec<Dec>,
        #[serde(default, rename = "angleUnit")]
        angle_unit: AngleUnit,
    },
    List {
        operation: ListOp,
        values: Vec<Dec>,
        operand: Option<Operand>,
    },
    Seq {
        expression: String,
        variable: String,
        start: Dec,
        end: Dec,
        step: Dec,
        #[serde(default, rename = "angleUnit")]
        angle_unit: AngleUnit,
    },
    Random {
        seed: u32,
    },
    Sample {
        seed: u32,
        values: Vec<Dec>,
        count: usize,
        replacement: bool,
    },
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListOp {
    Add,
    Subtract,
    Multiply,
    Divide,
    Power,
    Cuml,
    Min,
    Max,
    Percent,
    Delta,
}
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Operand {
    Scalar(Dec),
    List(Vec<Dec>),
    // Keep the scalar parser's exact exponent. Quoted integers preserve
    // denominators outside the range of exact JavaScript numbers.
    Ratio {
        numerator: String,
        denominator: String,
    },
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum Output {
    Reduced {
        value: Dec,
        #[serde(flatten)]
        assurance: Assurance,
    },
    Solver(solver::SolverOutput),
    MatrixBank(crate::matrix_bank::Output),
    Constant(crate::database::Constant),
    Pol {
        r: Dec,
        theta: Dec,
        #[serde(rename = "angleUnit")]
        angle_unit: AngleUnit,
        #[serde(flatten)]
        assurance: Assurance,
    },
    Rec {
        x: Dec,
        y: Dec,
        #[serde(rename = "angleUnit")]
        angle_unit: AngleUnit,
        #[serde(flatten)]
        assurance: Assurance,
    },
    Draws(random::Draws),
    Stream(random::Stream),
    StreamList(random::StreamList),
    Factors {
        factors: Vec<(u64, u32)>,
    },
    Fraction {
        numerator: i64,
        denominator: i64,
        divisor: u64,
    },
    List {
        values: Vec<Dec>,
    },
    Mapped {
        values: Vec<Dec>,
        #[serde(rename = "angleUnit")]
        angle_unit: AngleUnit,
        #[serde(flatten)]
        assurance: Assurance,
    },
    Random {
        value: Dec,
        seed: u32,
    },
    Sample {
        values: Vec<Dec>,
        seed: u32,
    },
}
fn one() -> usize {
    1
}
fn factors(mut value: u64) -> Result<Vec<(u64, u32)>> {
    if !(2..=999_999_999_999).contains(&value) {
        return Err(invalid(
            "Factorization accepts integers from 2 through 999999999999.",
        ));
    }
    let mut output = Vec::new();
    let mut p = 2;
    while p <= value / p {
        let mut exponent = 0;
        while value.is_multiple_of(p) {
            value /= p;
            exponent += 1;
        }
        if exponent > 0 {
            output.push((p, exponent));
        }
        p = if p == 2 { 3 } else { p + 2 };
    }
    if value > 1 {
        output.push((value, 1));
    }
    Ok(output)
}
struct Index<'a>(&'a str, Dec, AngleUnit);
impl Context for Index<'_> {
    fn name(&self, name: &str) -> Result<Dec> {
        if name == self.0 {
            Ok(self.1)
        } else {
            Err(invalid("Unknown sequence variable."))
        }
    }
    fn call(&self, _: &str, _: &[Expr]) -> Result<Dec> {
        Err(invalid("Unknown sequence function."))
    }
    fn angle(&self) -> AngleUnit {
        self.2
    }
}
fn next(seed: &mut u32) -> u32 {
    *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
    *seed
}
/// Errors point to the zero-based item within the request, independent
/// of locale or the chunk size chosen by a caller. No partial result escapes.
#[derive(Debug)]
pub struct WorksheetError {
    pub index: Option<usize>,
    pub cause: calc_num::NumError,
}

impl From<calc_num::NumError> for WorksheetError {
    fn from(cause: calc_num::NumError) -> Self {
        Self { index: None, cause }
    }
}

fn each<T>(
    items: impl Iterator<Item = T>,
    mut apply: impl FnMut(T) -> Result<Dec>,
) -> std::result::Result<Vec<Dec>, WorksheetError> {
    items
        .enumerate()
        .map(|(i, item)| {
            apply(item).map_err(|cause| WorksheetError {
                index: Some(i),
                cause,
            })
        })
        .collect()
}

fn check_length(values: &[Dec]) -> Result<()> {
    if values.is_empty() || values.len() > 999 {
        return Err(invalid("A list holds 1 to 999 entries."));
    }
    Ok(())
}

fn list(
    op: ListOp,
    values: &[Dec],
    operand: Option<Operand>,
) -> std::result::Result<Vec<Dec>, WorksheetError> {
    check_length(values)?;
    if let Some(Operand::Ratio {
        numerator,
        denominator,
    }) = &operand
    {
        if !matches!(op, ListOp::Power) {
            return Err(invalid("A ratio operand requires a power.").into());
        }
        let n = numerator
            .parse::<i128>()
            .map_err(|_| invalid("Invalid numerator."))?;
        let d = denominator
            .parse::<i128>()
            .map_err(|_| invalid("Invalid denominator."))?;
        if d <= 0 {
            return Err(invalid("A denominator must be positive.").into());
        }
        return each(values.iter(), |x| x.pow_rational(n, d));
    }
    match op {
        ListOp::Delta if values.len() < 2 => Err(invalid("A difference needs two entries.").into()),
        ListOp::Delta => each(values.windows(2), |w| w[1].sub(w[0])),
        ListOp::Percent => {
            let total = values.iter().try_fold(Dec::ZERO, |a, b| a.add(*b))?;
            each(values.iter(), |v| v.div(total)?.mul(Dec::HUNDRED))
        }
        ListOp::Cuml => {
            let mut sum = Dec::ZERO;
            each(values.iter(), |v| {
                sum = sum.add(*v)?;
                Ok(sum)
            })
        }
        _ => {
            let rhs = match operand {
                Some(Operand::Scalar(x)) => vec![x; values.len()],
                Some(Operand::List(x)) if x.len() == values.len() => x,
                _ => return Err(invalid("List dimensions must agree.").into()),
            };
            each(values.iter().zip(rhs), |(a, b)| match op {
                ListOp::Add => a.add(b),
                ListOp::Subtract => a.sub(b),
                ListOp::Multiply => a.mul(b),
                ListOp::Min => Ok((*a).min(b)),
                ListOp::Max => Ok((*a).max(b)),
                ListOp::Power => crate::scientific::list_power(*a, b),
                _ => a.div(b),
            })
        }
    }
}

pub fn run(request: Request) -> Result<Output> {
    run_detailed(request).map_err(|error| error.cause)
}

pub fn run_detailed(request: Request) -> std::result::Result<Output, WorksheetError> {
    Ok(match request {
        Request::Reduce {
            operation,
            values,
            frequency,
        } => reduction::reduce(operation, &values, frequency.as_deref())?,
        Request::Solver(req) => Output::Solver(solver::solve(req)?),
        Request::MatrixBank(req) => Output::MatrixBank(crate::matrix_bank::apply(*req)?),
        Request::Constant { key } => Output::Constant(crate::database::lookup(&key)?),
        Request::Pol { x, y, angle_unit } => Output::Pol {
            r: algebra::norm(&[x, y])?,
            theta: Complex { re: x, im: y }.arg(angle_unit)?,
            angle_unit,
            assurance: Assurance::decimal(
                "scaled_norm_atan2",
                "Real coordinates excluding the origin.",
            ),
        },
        Request::Rec {
            r,
            theta,
            angle_unit,
        } => {
            let z = Complex::polar(r, theta, angle_unit)?;
            Output::Rec {
                x: z.re,
                y: z.im,
                angle_unit,
                assurance: Assurance::decimal(
                    "polar_projection",
                    "Nonnegative radius and finite angle.",
                ),
            }
        }
        Request::RanInt {
            seed,
            min,
            max,
            count,
        } => Output::Draws(random::integers(seed, min, max, count)?),
        Request::RanNorm {
            seed,
            mean,
            sigma,
            count,
        } => Output::Draws(random::normal(seed, mean, sigma, count)?),
        Request::RanBin { seed, n, p, count } => {
            Output::Draws(random::binomial(seed, n, p, count)?)
        }
        Request::RanList { seed, count } => Output::Draws(random::list(seed, count)?),
        Request::RanStream { stream_id, step } => Output::Stream(random::stream(stream_id, step)?),
        Request::RanStreamList {
            stream_id,
            step,
            count,
        } => Output::StreamList(random::stream_list(stream_id, step, count)?),
        Request::Factor { value } => Output::Factors {
            factors: factors(value)?,
        },
        Request::Simplify {
            numerator,
            denominator,
            divisor,
        } => {
            if denominator == 0 {
                return Err(invalid("Zero denominator.").into());
            }
            let (mut a, mut b) = (numerator.unsigned_abs(), denominator.unsigned_abs());
            while b != 0 {
                (a, b) = (b, a % b);
            }
            let d = match divisor {
                Some(d) if d > 1 && a.is_multiple_of(d) => d,
                None if a == 1 => 1,
                None => {
                    factors(a)?
                        .first()
                        .ok_or_else(|| invalid("Missing common factor."))?
                        .0
                }
                _ => return Err(invalid("The divisor must divide both terms.").into()),
            };
            let factor =
                i64::try_from(d).map_err(|_| invalid("Divisor exceeds the supported range."))?;
            Output::Fraction {
                numerator: numerator / factor,
                denominator: denominator / factor,
                divisor: d,
            }
        }
        Request::Map {
            function,
            values,
            angle_unit,
        } => {
            check_length(&values)?;
            let values = each(values.into_iter(), |x| function.apply(x, angle_unit))?;
            Output::Mapped {
                values,
                angle_unit,
                assurance: Assurance::decimal(
                    "elementwise",
                    "Real entries within the domain of the selected function.",
                ),
            }
        }
        Request::List {
            operation,
            values,
            operand,
        } => Output::List {
            values: list(operation, &values, operand)?,
        },
        Request::Seq {
            expression,
            variable,
            start,
            end,
            step,
            angle_unit,
        } => {
            if variable.len() != 1
                || !variable.bytes().all(|b| b.is_ascii_alphabetic())
                || step.is_zero()
                || (start != end && (start > end) != step.is_negative())
            {
                return Err(invalid("Invalid sequence bounds or variable.").into());
            }
            let var = variable.to_ascii_uppercase();
            let rule = parse_bound(&expression, true, &[var.as_str()])?;
            let mut values = Vec::new();
            let mut x = start;
            while if step.is_negative() {
                x >= end
            } else {
                x <= end
            } {
                if values.len() == 999 {
                    return Err(invalid("Sequence exceeds 999 entries.").into());
                }
                values.push(rule.evaluate(&Index(&var, x, angle_unit))?);
                if x == end {
                    break;
                }
                x = x.add(step)?;
            }
            Output::List { values }
        }
        Request::Random { mut seed } => {
            let value = Dec::from_u64(u64::from(next(&mut seed))).div(Dec::from_u64(1u64 << 32))?;
            Output::Random { value, seed }
        }
        Request::Sample {
            mut seed,
            mut values,
            count,
            replacement,
        } => {
            if count == 0
                || count > 999
                || values.is_empty()
                || values.len() > 999
                || (!replacement && count > values.len())
            {
                return Err(invalid("Invalid sample size.").into());
            }
            let mut sample = Vec::with_capacity(count);
            for _ in 0..count {
                let n = values.len() as u64;
                let limit = (1u64 << 32) / n * n;
                let index = loop {
                    let draw = u64::from(next(&mut seed));
                    if draw < limit {
                        break (draw % n) as usize;
                    }
                };
                sample.push(if replacement {
                    values[index]
                } else {
                    values.swap_remove(index)
                });
            }
            Output::Sample {
                values: sample,
                seed,
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap()
    }

    #[test]
    fn polar_and_rectangular_coordinates() {
        let Output::Pol {
            r,
            theta,
            assurance,
            ..
        } = run(Request::Pol {
            x: d("3"),
            y: d("4"),
            angle_unit: AngleUnit::Deg,
        })
        .unwrap()
        else {
            panic!("expected polar coordinates");
        };
        assert_eq!(
            (r, theta),
            (d("5"), d("53.13010235415597870314438744090659"))
        );
        assert_eq!(assurance.rigorous_bound, None);
        let Output::Rec { x, y, .. } = run(Request::Rec {
            r: d("2"),
            theta: d("60"),
            angle_unit: AngleUnit::Deg,
        })
        .unwrap() else {
            panic!("expected rectangular coordinates");
        };
        assert_eq!((x, y), (Dec::ONE, d("1.732050807568877293527446341505872")));
        assert!(run(Request::Pol {
            x: Dec::ZERO,
            y: Dec::ZERO,
            angle_unit: AngleUnit::Rad
        })
        .is_err());
        assert!(run(Request::Rec {
            r: Dec::NEG_ONE,
            theta: Dec::ZERO,
            angle_unit: AngleUnit::Grad
        })
        .is_err());
    }

    #[test]
    fn numbered_lists_seek_without_skipping_or_rounding_positions() {
        for id in 1..=9 {
            let first = random::stream_list(id, 0, 999).unwrap();
            assert_eq!(first.next_step, 999);
            assert_eq!(
                first.values,
                random::list(u64::from(id), 999).unwrap().values
            );
            for pos in [0, 1, 47, 998] {
                assert_eq!(
                    first.values[pos as usize],
                    random::stream(id, pos).unwrap().value
                );
            }
            let offset = (1_u64 << 53) + 13;
            let one = random::stream_list(id, offset, 1).unwrap();
            let tail = random::stream_list(id, one.next_step, 2).unwrap();
            let combined = random::stream_list(id, offset, 3).unwrap();
            assert_eq!(one.values, [random::stream(id, offset).unwrap().value]);
            assert_eq!(one.values, &combined.values[..1]);
            assert_eq!(tail.values, &combined.values[1..]);
            assert_eq!(combined.next_step, tail.next_step);
        }
        let end = random::stream_list(9, u64::MAX - 2, 2).unwrap();
        assert_eq!(end.next_step, u64::MAX);
        for (id, pos, n) in [
            (0, 0, 1),
            (10, 0, 1),
            (1, 0, 0),
            (1, 0, 1000),
            (1, u64::MAX - 1, 2),
            (1, u64::MAX, 1),
        ] {
            assert!(random::stream_list(id, pos, n).is_err());
        }
    }

    #[test]
    fn seeded_samplers_replay_and_respect_domains() {
        let int = random::integers(1, 1, 6, 5).unwrap();
        assert_eq!(int.values, [6, 2, 1, 6, 4].map(Dec::from_i64));
        assert_eq!(int.rng_algorithm, "splitmix64-v1");
        assert_eq!(int.seed, 1);
        assert_eq!(int.assurance.condition_estimate, None);
        let list = random::list(1, 4).unwrap();
        assert_eq!(list.values[0], d("0.5665615751722809616806354748863583"));
        let stream = random::stream(1, 3).unwrap();
        assert_eq!(stream.value, list.values[3]);
        assert_eq!(stream.next_step, 4);
        assert_ne!(stream.value, random::stream(2, 3).unwrap().value);
        assert_eq!(
            random::list(list.next_seed, 1).unwrap().values[0],
            random::stream(1, 4).unwrap().value
        );
        let samples = random::normal(2, d("5"), d("1.75"), 4).unwrap().values;
        assert_eq!(
            samples,
            random::normal(2, d("5"), d("1.75"), 4).unwrap().values
        );
        assert_ne!(samples[0], samples[1]);
        for probability in ["0", "1", "0.5", "0.333333333333333333333", "1e-100"] {
            let result = random::binomial(22, 100, d(probability), 3).unwrap().values;
            assert_eq!(
                result,
                random::binomial(22, 100, d(probability), 3).unwrap().values
            );
            assert!(result
                .iter()
                .all(|v| v.is_integer() && *v >= Dec::ZERO && *v <= d("100")));
            if probability == "0" {
                assert_eq!(result, vec![Dec::ZERO; 3]);
            }
            if probability == "1" {
                assert_eq!(result, vec![d("100"); 3]);
            }
        }
        assert_eq!(random::list(1, 999).unwrap().values.len(), 999);
        for count in [0, 1000] {
            assert!(random::list(1, count).is_err());
        }
        for (lo, hi) in [
            (1, 1),
            (1, 0),
            (i64::MIN, i64::MAX),
            (-5_000_000_000, 5_000_000_000),
        ] {
            assert!(random::integers(1, lo, hi, 1).is_err());
        }
        assert!(random::normal(1, Dec::ZERO, Dec::ZERO, 1).is_err());
        assert!(random::binomial(1, 0, d("0.5"), 1).is_err());
        assert!(random::binomial(1, 100001, d("0.5"), 1).is_err());
        assert!(random::binomial(1, 1, d("1.1"), 1).is_err());
        for id in [0, 10] {
            assert!(random::stream(id, 1).is_err());
        }
        assert!(random::stream(1, u64::MAX).is_err());
    }

    #[test]
    fn num25_seq_respects_explicit_angle_unit() {
        let deg_out = run(Request::Seq {
            expression: "sin(k)".to_string(),
            variable: "k".to_string(),
            start: d("30"),
            end: d("30"),
            step: d("1"),
            angle_unit: AngleUnit::Deg,
        })
        .unwrap();
        let Output::List { values } = deg_out else {
            panic!("expected list output");
        };
        assert_eq!(values, vec![d("0.5")]);

        let rad_out = run(Request::Seq {
            expression: "sin(k)".to_string(),
            variable: "k".to_string(),
            start: d("30"),
            end: d("30"),
            step: d("1"),
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        let Output::List { values: rad_vals } = rad_out else {
            panic!("expected list output");
        };
        assert_eq!(rad_vals, vec![d("30").sin(AngleUnit::Rad).unwrap()]);

        let grad_out = run(Request::Seq {
            expression: "sin(k)".to_string(),
            variable: "k".to_string(),
            start: d("100"),
            end: d("100"),
            step: d("1"),
            angle_unit: AngleUnit::Grad,
        })
        .unwrap();
        let Output::List { values: grad_vals } = grad_out else {
            panic!("expected list output");
        };
        assert_eq!(grad_vals, vec![d("1")]);
    }
}

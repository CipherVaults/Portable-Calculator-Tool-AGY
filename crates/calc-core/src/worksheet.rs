//! Exact list arithmetic and bounded, reproducible worksheet commands.
use crate::formula::{invalid, parse_mode, Context, Expr, Result};
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Factor {
        value: u64,
    },
    Simplify {
        numerator: i64,
        denominator: i64,
        divisor: Option<u64>,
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
    Cuml,
    Percent,
    Delta,
}
#[derive(Deserialize)]
#[serde(untagged)]
pub enum Operand {
    Scalar(Dec),
    List(Vec<Dec>),
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum Output {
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
    Random {
        value: Dec,
        seed: u32,
    },
    Sample {
        values: Vec<Dec>,
        seed: u32,
    },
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
fn list(op: ListOp, values: &[Dec], operand: Option<Operand>) -> Result<Vec<Dec>> {
    if values.is_empty() || values.len() > 999 {
        return Err(invalid("A list holds 1 to 999 entries."));
    }
    match op {
        ListOp::Delta => values.windows(2).map(|w| w[1].sub(w[0])).collect(),
        ListOp::Percent => {
            let total = values.iter().try_fold(Dec::ZERO, |a, b| a.add(*b))?;
            values
                .iter()
                .map(|v| v.div(total)?.mul(Dec::HUNDRED))
                .collect()
        }
        ListOp::Cuml => {
            let mut sum = Dec::ZERO;
            values
                .iter()
                .map(|v| {
                    sum = sum.add(*v)?;
                    Ok(sum)
                })
                .collect()
        }
        _ => {
            let rhs = match operand {
                Some(Operand::Scalar(x)) => vec![x; values.len()],
                Some(Operand::List(x)) if x.len() == values.len() => x,
                _ => return Err(invalid("List dimensions must agree.")),
            };
            values
                .iter()
                .zip(rhs)
                .map(|(a, b)| match op {
                    ListOp::Add => a.add(b),
                    ListOp::Subtract => a.sub(b),
                    ListOp::Multiply => a.mul(b),
                    _ => a.div(b),
                })
                .collect()
        }
    }
}
pub fn run(request: Request) -> Result<Output> {
    Ok(match request {
        Request::Factor { value } => Output::Factors {
            factors: factors(value)?,
        },
        Request::Simplify {
            numerator,
            denominator,
            divisor,
        } => {
            if denominator == 0 {
                return Err(invalid("Zero denominator."));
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
                _ => return Err(invalid("The divisor must divide both terms.")),
            };
            let factor =
                i64::try_from(d).map_err(|_| invalid("Divisor exceeds the supported range."))?;
            Output::Fraction {
                numerator: numerator / factor,
                denominator: denominator / factor,
                divisor: d,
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
                return Err(invalid("Invalid sequence bounds or variable."));
            }
            let rule = parse_mode(&expression, true)?;
            let var = variable.to_ascii_uppercase();
            let mut values = Vec::new();
            let mut x = start;
            while if step.is_negative() {
                x >= end
            } else {
                x <= end
            } {
                if values.len() == 999 {
                    return Err(invalid("Sequence exceeds 999 entries."));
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
                return Err(invalid("Invalid sample size."));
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

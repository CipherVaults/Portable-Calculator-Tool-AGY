//! Reproducible experiments. The state is explicit and each integer is sampled
//! by rejection from the full 32-bit LCG period, without modulo bias.
use crate::numerical::domain;
use crate::GraphError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Coin,
    Dice,
    Spinner,
    Marble,
    Card,
    Integer,
}
fn one() -> u32 {
    1
}
fn yes() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    kind: Kind,
    seed: u32,
    trials: u32,
    #[serde(default = "one")]
    draws: u32,
    sides: Option<u32>,
    weights: Option<Vec<u32>>,
    #[serde(default)]
    probabilities: Option<Vec<f64>>,
    #[serde(default)]
    pool: Option<Vec<u32>>,
    #[serde(default = "yes")]
    replacement: bool,
    #[serde(default = "one")]
    decks: u32,
    min: Option<i32>,
    max: Option<i32>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    pub trials: Vec<Vec<i32>>,
    pub outcomes: Vec<i32>,
    pub frequencies: BTreeMap<i32, u32>,
    pub next_seed: u32,
    pub remaining_pool: Vec<u32>,
    pub columns: BTreeMap<String, Vec<i32>>,
    pub seed: u32,
    pub rng_algorithm: &'static str,
    #[serde(flatten)]
    pub assurance: crate::assurance::Assurance,
}

// Quantize only exact (to binary64 roundoff) four-decimal probabilities.
fn probability_weights(values: &[f64], sides: usize) -> Result<Vec<u32>, GraphError> {
    let mut weights = Vec::with_capacity(sides);
    if values.len() != sides {
        return Err(domain("Provide one probability for each outcome."));
    }
    for &p in values {
        let mass = libm::round(p * 10_000.0);
        if !(0.0..=1.0).contains(&p) || (mass - p * 10_000.0).abs() > f64::EPSILON * mass {
            return Err(domain("Use probabilities with up to four decimal places."));
        }
        weights.push(mass as u32);
    }
    if weights.iter().sum::<u32>() != 10_000 {
        return Err(domain("Outcome probabilities must sum to one."));
    }
    Ok(weights)
}

fn export_columns(
    kind: Kind,
    trials: &[Vec<i32>],
    draws: u32,
    sides: u32,
) -> BTreeMap<String, Vec<i32>> {
    let mut columns = BTreeMap::new();
    for i in 0..draws as usize {
        columns.insert(
            format!("draw{}", i + 1),
            trials.iter().map(|row| row[i]).collect(),
        );
    }
    // Integer experiments can contain up to six full-range signed values.
    // Keep their individual draws even when a signed 32-bit sum is unrepresentable.
    let sums: Option<Vec<i32>> = trials
        .iter()
        .map(|row| i32::try_from(row.iter().map(|&n| i64::from(n)).sum::<i64>()).ok())
        .collect();
    if let Some(sums) = sums {
        columns.insert("sum".into(), sums);
    }
    if draws == 1 {
        let outcomes: Vec<_> = trials.iter().map(|row| row[0]).collect();
        if matches!(kind, Kind::Card) {
            let ranks = (sides / 4) as i32;
            columns.insert(
                "rank".into(),
                outcomes
                    .iter()
                    .map(|&face| {
                        let index = (face - 1) % ranks;
                        if ranks == 8 {
                            (index + 6) % 13 + 1
                        } else {
                            index + 1
                        }
                    })
                    .collect(),
            );
            columns.insert(
                "suit".into(),
                outcomes
                    .iter()
                    .map(|&face| (face - 1) / ranks + 1)
                    .collect(),
            );
            columns.insert("card".into(), outcomes);
        } else {
            if matches!(kind, Kind::Coin) {
                columns.insert(
                    "cumulativeHeads".into(),
                    outcomes
                        .iter()
                        .scan(0, |n, &v| {
                            *n += v;
                            Some(*n)
                        })
                        .collect(),
                );
            }
            columns.insert("outcome".into(), outcomes);
        }
    }
    columns
}
fn sample_weight(state: &mut u32, total: u32) -> u32 {
    let discard = total.wrapping_neg() % total;
    loop {
        *state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let scaled = u64::from(*state) * u64::from(total);
        if scaled as u32 >= discard {
            return (scaled >> 32) as u32;
        }
    }
}
pub fn simulate(req: Request) -> Result<Output, GraphError> {
    let (first, sides, draw_limit) = match req.kind {
        Kind::Coin => (0, 2, 3),
        Kind::Dice => (1, req.sides.unwrap_or(6), 3),
        Kind::Spinner => (1, req.sides.unwrap_or(4), 1),
        Kind::Marble => (1, req.sides.unwrap_or(3), 1),
        Kind::Card => (1, req.sides.unwrap_or(52), 1),
        Kind::Integer => {
            let (lo, hi) = (req.min.unwrap_or(1), req.max.unwrap_or(40));
            let n = i64::from(hi) - i64::from(lo) + 1;
            if !(1..=1000).contains(&n) {
                return Err(domain("Select a range of 1 to 1000 integers."));
            }
            (lo, n as u32, 6)
        }
    };
    let supported = match req.kind {
        Kind::Dice => (4..=20).contains(&sides),
        Kind::Spinner => (2..=8).contains(&sides),
        Kind::Marble => (2..=5).contains(&sides),
        Kind::Card => matches!(sides, 32 | 52) && (1..=3).contains(&req.decks),
        _ => true,
    };
    if !supported || !(1..=999).contains(&req.trials) || !(1..=draw_limit).contains(&req.draws) {
        return Err(domain("Invalid experiment dimensions or trial count."));
    }
    let unit_weight = match req.kind {
        Kind::Marble => 10,
        Kind::Card => req.decks,
        _ => 1,
    };
    let persistent = !req.replacement && matches!(req.kind, Kind::Marble | Kind::Card);
    let base = if let Some(probs) = req.probabilities {
        if req.weights.is_some() || !req.replacement {
            return Err(domain(
                "Probability bias requires replacement and a single weighting scheme.",
            ));
        }
        probability_weights(&probs, sides as usize)?
    } else if let Some(weights) = &req.weights {
        if weights.len() != sides as usize || weights.iter().any(|v| *v > 999) {
            return Err(domain("Provide a weight from 0 to 999 for each outcome."));
        }
        weights.clone()
    } else {
        vec![unit_weight; sides as usize]
    };
    let mut pool = if let Some(pool) = req.pool {
        if !persistent || pool.len() != base.len() || pool.iter().zip(&base).any(|(n, max)| n > max)
        {
            return Err(domain("Invalid remaining inventory for this experiment."));
        }
        pool
    } else {
        base.clone()
    };
    let mut total: u32 = pool.iter().sum();
    if total == 0
        || (persistent && req.trials * req.draws > total)
        || (!req.replacement
            && matches!(req.kind, Kind::Integer)
            && req.draws as usize > base.iter().filter(|n| **n > 0).count())
    {
        return Err(domain(
            "There are too few available outcomes for these draws.",
        ));
    }
    let mut state = req.seed;
    let mut trials = Vec::new();
    let mut outcomes = Vec::new();
    let mut frequencies = BTreeMap::new();
    for _ in 0..req.trials {
        let mut trial = Vec::new();
        for _ in 0..req.draws {
            let mut pick = sample_weight(&mut state, total);
            let index = pool
                .iter()
                .position(|w| {
                    if pick < *w {
                        true
                    } else {
                        pick -= *w;
                        false
                    }
                })
                .ok_or_else(|| domain("Weight sum is inconsistent."))?;
            let face = first + index as i32;
            trial.push(face);
            if persistent {
                pool[index] -= 1;
                total -= 1;
            } else if !req.replacement && matches!(req.kind, Kind::Integer) {
                total -= pool[index];
                pool[index] = 0;
            }
        }
        if matches!(req.kind, Kind::Integer) {
            for &face in &trial {
                outcomes.push(face);
                *frequencies.entry(face).or_default() += 1;
            }
            if !req.replacement {
                pool.clone_from(&base);
                total = pool.iter().sum();
            }
        } else {
            let aggregate = trial.iter().sum();
            outcomes.push(aggregate);
            *frequencies.entry(aggregate).or_default() += 1;
        }
        trials.push(trial);
    }
    let columns = export_columns(req.kind, &trials, req.draws, sides);
    let limits: &[&str] = if columns.contains_key("sum") {
        &["Seeded pseudorandom trials. Observed frequencies are sample counts."]
    } else {
        &["The sum column exceeds signed 32-bit range. Individual integer draws are retained."]
    };
    let mut assurance = crate::assurance::Assurance::new("weightedRejectionSampling", limits);
    assurance.arithmetic_tier = "exact";
    assurance.exactness = "exact";
    assurance.convergence = "not_applicable";
    Ok(Output {
        trials,
        outcomes,
        frequencies,
        next_seed: state,
        remaining_pool: if persistent { pool } else { Vec::new() },
        columns,
        seed: req.seed,
        rng_algorithm: "lcg32-1664525-1013904223-multiply-high-rejection-v1",
        assurance,
    })
}

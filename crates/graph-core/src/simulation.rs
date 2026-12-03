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
    let base = req
        .weights
        .unwrap_or_else(|| vec![unit_weight; sides as usize]);
    if base.len() != sides as usize || base.iter().any(|v| *v > 999) {
        return Err(domain("Provide a weight from 0 to 999 for each outcome."));
    }
    let mut pool = base.clone();
    let mut total: u32 = base.iter().sum();
    let persistent = !req.replacement && matches!(req.kind, Kind::Marble | Kind::Card);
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
    Ok(Output {
        trials,
        outcomes,
        frequencies,
        next_seed: state,
    })
}

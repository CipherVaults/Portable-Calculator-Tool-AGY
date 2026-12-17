//! Stateless seeded samplers. A stream position can be addressed in constant time.
use crate::assurance::Assurance;
use crate::formula::{invalid, Result};
use calc_num::{AngleUnit, Dec};
use serde::Serialize;

const ALGORITHM: &str = "splitmix64-v1";
const INCREMENT: u64 = 0x9e37_79b9_7f4a_7c15;

/// Large stream positions and replay seeds survive JSON clients that parse
/// numbers as binary64. Both canonical strings and native integers are accepted.
pub(super) mod counter {
    use serde::{de::Error, Deserialize, Deserializer, Serialize, Serializer};

    #[derive(Serialize, Deserialize)]
    #[serde(untagged)]
    pub(super) enum Counter {
        Number(u64),
        Text(String),
    }

    impl From<u64> for Counter {
        fn from(value: u64) -> Self {
            if value < 1_u64 << 53 {
                Self::Number(value)
            } else {
                Self::Text(value.to_string())
            }
        }
    }

    pub fn serialize<S: Serializer>(value: &u64, serializer: S) -> Result<S::Ok, S::Error> {
        Counter::from(*value).serialize(serializer)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
        match Counter::deserialize(deserializer)? {
            Counter::Number(n) => Ok(n),
            Counter::Text(s)
                if s == "0"
                    || (s.len() <= 20
                        && !s.starts_with('0')
                        && s.bytes().all(|b| b.is_ascii_digit())) =>
            {
                s.parse().map_err(D::Error::custom)
            }
            _ => Err(D::Error::custom(
                "Expected a canonical unsigned 64-bit decimal integer.",
            )),
        }
    }
}

struct Generator(u64);

impl Generator {
    fn word(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(INCREMENT);
        let mut x = self.0;
        x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        x ^ (x >> 31)
    }
    fn uniform(&mut self) -> Result<Dec> {
        Dec::from_u64(self.word()).div(Dec::from_parts(false, 1_u128 << 64, 0)?)
    }
    fn below(&mut self, width: u64) -> u64 {
        // The accepted interval contains a whole number of complete residue cycles.
        let reject = width.wrapping_neg() % width;
        loop {
            let x = self.word();
            if x >= reject {
                return x % width;
            }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draws {
    pub values: Vec<Dec>,
    #[serde(with = "counter")]
    pub seed: u64,
    #[serde(with = "counter")]
    pub next_seed: u64,
    pub rng_algorithm: &'static str,
    #[serde(flatten)]
    pub assurance: Assurance,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stream {
    pub value: Dec,
    pub stream_id: u8,
    pub seed: u64,
    #[serde(with = "counter")]
    pub next_step: u64,
    pub rng_algorithm: &'static str,
    #[serde(flatten)]
    pub assurance: Assurance,
}

fn draw(
    seed: u64,
    count: usize,
    assurance: Assurance,
    mut sampler: impl FnMut(&mut Generator) -> Result<Dec>,
) -> Result<Draws> {
    if !(1..=999).contains(&count) {
        return Err(invalid("Sample count must be 1 to 999."));
    }
    let mut rng = Generator(seed);
    let values = (0..count)
        .map(|_| sampler(&mut rng))
        .collect::<Result<_>>()?;
    Ok(Draws {
        values,
        seed,
        next_seed: rng.0,
        rng_algorithm: ALGORITHM,
        assurance,
    })
}

pub(super) fn integers(seed: u64, min: i64, max: i64, count: usize) -> Result<Draws> {
    let width = max
        .checked_sub(min)
        .filter(|d| (1..10_000_000_000).contains(d));
    let Some(width) = width else {
        return Err(invalid("Invalid random integer interval."));
    };
    if min.unsigned_abs().max(max.unsigned_abs()) >= 10_000_000_000 {
        return Err(invalid("Integer endpoint exceeds the supported range."));
    }
    draw(
        seed,
        count,
        Assurance::exact("uniform_integer_rejection", "Inclusive integer interval."),
        |rng| Ok(Dec::from_i64(min + rng.below(width as u64 + 1) as i64)),
    )
}

pub(super) fn list(seed: u64, count: usize) -> Result<Draws> {
    draw(
        seed,
        count,
        Assurance::decimal("uniform_64_bit_grid", "Uniform draws on [0,1)."),
        Generator::uniform,
    )
}

pub(super) fn normal(seed: u64, mean: Dec, sigma: Dec, count: usize) -> Result<Draws> {
    if !sigma.is_positive() {
        return Err(invalid("Standard deviation must be positive."));
    }
    let mut assurance =
        Assurance::decimal("box_muller", "Finite mean and positive standard deviation.");
    assurance
        .limitations
        .push("Finite uniform resolution limits the sampled normal tails.");
    draw(seed, count, assurance, |rng| {
        let u = Dec::ONE.sub(rng.uniform()?)?;
        let radius = u.ln()?.mul(Dec::TWO.neg())?.sqrt()?;
        let phase = rng.uniform()?.mul(Dec::from_i64(360))?;
        mean.add(sigma.mul(radius.mul(phase.cos(AngleUnit::Deg)?)?)?)
    })
}

pub(super) fn binomial(seed: u64, trials: u32, p: Dec, count: usize) -> Result<Draws> {
    if !(1..=100_000).contains(&trials) || !(Dec::ZERO..=Dec::ONE).contains(&p) {
        return Err(invalid(
            "Binomial requires 1 to 100000 trials and a probability in [0,1].",
        ));
    }
    // Compare independent uniform decimal digit blocks against p. Only an equal
    // prefix needs another word, even for probabilities below a 64-bit grid.
    const BASE: u64 = 1_000_000_000;
    let mut blocks = Vec::new();
    let mut fraction = p;
    while !fraction.is_zero() && fraction != Dec::ONE {
        let shifted = fraction.mul(Dec::from_u64(BASE))?;
        let integer = shifted.trunc();
        blocks.push(
            integer
                .to_u64_exact()
                .ok_or_else(|| invalid("Invalid probability digits."))?,
        );
        fraction = shifted.sub(integer)?;
    }
    draw(
        seed,
        count,
        Assurance::exact(
            "bernoulli_trial_count",
            "Integer trials and a decimal probability in [0,1].",
        ),
        |rng| {
            let successes = if p.is_zero() {
                0
            } else if p == Dec::ONE {
                trials
            } else if p == Dec::HALF {
                let full = (0..trials / 64)
                    .map(|_| rng.word().count_ones())
                    .sum::<u32>();
                let tail = trials % 64;
                full + if tail == 0 {
                    0
                } else {
                    (rng.word() >> (64 - tail)).count_ones()
                }
            } else {
                (0..trials)
                    .filter(|_| {
                        for &block in &blocks {
                            let word = rng.below(BASE);
                            if word != block {
                                return word < block;
                            }
                        }
                        false
                    })
                    .count() as u32
            };
            Ok(Dec::from_u64(u64::from(successes)))
        },
    )
}

fn seek(stream_id: u8, step: u64, count: u64) -> Result<(Generator, u64)> {
    if !(1..=9).contains(&stream_id) {
        return Err(invalid("Stream ID must be 1 to 9."));
    }
    // The generator's internal word wraps, but a saved position must not.
    let next_step = step
        .checked_add(count)
        .ok_or_else(|| invalid("Stream step limit reached."))?;
    let start = u64::from(stream_id).wrapping_add(step.wrapping_mul(INCREMENT));
    Ok((Generator(start), next_step))
}

pub(super) fn stream(stream_id: u8, step: u64) -> Result<Stream> {
    let (mut rng, next_step) = seek(stream_id, step, 1)?;
    Ok(Stream {
        value: rng.uniform()?,
        stream_id,
        seed: u64::from(stream_id),
        next_step,
        rng_algorithm: ALGORITHM,
        assurance: Assurance::decimal(
            "indexed_uniform_64_bit_grid",
            "Zero-based position in the identified stream.",
        ),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamList {
    pub values: Vec<Dec>,
    pub stream_id: u8,
    pub seed: u64,
    #[serde(with = "counter")]
    pub next_step: u64,
    pub rng_algorithm: &'static str,
    #[serde(flatten)]
    pub assurance: Assurance,
}

pub(super) fn stream_list(stream_id: u8, step: u64, count: usize) -> Result<StreamList> {
    if !(1..=999).contains(&count) {
        return Err(invalid("Sample count must be 1 to 999."));
    }
    let (mut rng, next_step) = seek(stream_id, step, count as u64)?;
    let values = (0..count).map(|_| rng.uniform()).collect::<Result<_>>()?;
    Ok(StreamList {
        values,
        stream_id,
        seed: u64::from(stream_id),
        next_step,
        rng_algorithm: ALGORITHM,
        assurance: Assurance::decimal(
            "indexed_uniform_64_bit_grid",
            "Consecutive values from a zero-based position in the identified stream.",
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::counter::{deserialize, Counter};
    use serde::de::value::{Error, StrDeserializer};
    #[test]
    fn preserves_unsigned_replay_counters() {
        let boundary = 1_u64 << 53;
        assert!(matches!(Counter::from(boundary - 1), Counter::Number(n) if n == boundary - 1));
        for n in [boundary, boundary + 1, u64::MAX] {
            let Counter::Text(text) = Counter::from(n) else {
                panic!("expected exact text");
            };
            assert_eq!(
                deserialize(StrDeserializer::<Error>::new(&text)).unwrap(),
                n
            );
        }
        for text in ["", "+5", "05", "18446744073709551616", "1e3"] {
            assert!(deserialize(StrDeserializer::<Error>::new(text)).is_err());
        }
    }
}

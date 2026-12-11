// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! xoshiro256** 1.0 (Blackman and Vigna), seeded by SplitMix64, and Box-Muller normals.
//! Pure integer arithmetic plus libm, so native and WASM builds give identical streams.

/// SplitMix64 step: returns the next output and advances `state`.
pub fn splitmix64(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// The xoshiro256** generator.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rng {
    s: [u64; 4],
    spare: Option<u64>,
}

const TWO_POW_53: f64 = 9_007_199_254_740_992.0;

impl Rng {
    /// Start from an explicit state (must not be all zero; an all-zero state is replaced by seed 0).
    pub fn from_state(s: [u64; 4]) -> Self {
        if s == [0; 4] {
            return Self::from_seed(0);
        }
        Self { s, spare: None }
    }

    /// Seed with four successive SplitMix64 outputs of `seed`.
    pub fn from_seed(seed: u64) -> Self {
        let mut sm = seed;
        let s = [
            splitmix64(&mut sm),
            splitmix64(&mut sm),
            splitmix64(&mut sm),
            splitmix64(&mut sm),
        ];
        Self { s, spare: None }
    }

    pub fn state(&self) -> [u64; 4] {
        self.s
    }

    pub fn next_u64(&mut self) -> u64 {
        let result = self.s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
        let t = self.s[1] << 17;
        self.s[2] ^= self.s[0];
        self.s[3] ^= self.s[1];
        self.s[1] ^= self.s[2];
        self.s[0] ^= self.s[3];
        self.s[2] ^= t;
        self.s[3] = self.s[3].rotate_left(45);
        result
    }

    /// The top 53 bits as an integer `k` in `[0, 2^53)`.
    pub fn next_k53(&mut self) -> u64 {
        self.next_u64() >> 11
    }

    /// Uniform in `[0, 1)`: `k / 2^53`, exact in binary64.
    pub fn uniform53(&mut self) -> f64 {
        self.next_k53() as f64 / TWO_POW_53
    }

    /// One Box-Muller pair from two draws: `u1 = (k1 + 1) / 2^53` (never 0), `u2 = k2 / 2^53`.
    pub fn normal_pair(&mut self) -> (f64, f64) {
        let u1 = (self.next_k53() + 1) as f64 / TWO_POW_53;
        let u2 = self.next_k53() as f64 / TWO_POW_53;
        let r = libm::sqrt(-2.0 * libm::log(u1));
        let theta = 2.0 * core::f64::consts::PI * u2;
        (r * libm::cos(theta), r * libm::sin(theta))
    }

    /// Standard normal draws, both halves of each pair used in order.
    pub fn normal(&mut self) -> f64 {
        if let Some(bits) = self.spare.take() {
            return f64::from_bits(bits);
        }
        let (z0, z1) = self.normal_pair();
        self.spare = Some(z1.to_bits());
        z0
    }
}

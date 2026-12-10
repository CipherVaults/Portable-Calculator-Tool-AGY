//! Method and evidence accompanying one scientific result.
use serde::Serialize;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provenance {
    pub engine: &'static str,
    pub version: &'static str,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assurance {
    pub method: &'static str,
    pub arithmetic_tier: &'static str,
    pub exactness: &'static str,
    pub convergence: &'static str,
    pub limitations: &'static [&'static str],
    pub provenance: Provenance,
    pub residual: Option<f64>,
    pub error_estimate: Option<f64>,
    pub rigorous_bound: Option<f64>,
    pub condition_estimate: Option<f64>,
}

impl Assurance {
    pub const fn new(method: &'static str, limitations: &'static [&'static str]) -> Self {
        Self {
            method,
            arithmetic_tier: "binary64",
            exactness: "approximate",
            convergence: "unknown",
            limitations,
            provenance: Provenance {
                engine: "graph-core",
                version: crate::ENGINE_VERSION,
            },
            residual: None,
            error_estimate: None,
            rigorous_bound: None,
            condition_estimate: None,
        }
    }
}

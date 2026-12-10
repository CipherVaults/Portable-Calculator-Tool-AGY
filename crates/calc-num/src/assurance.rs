//! Numerical method and diagnostics accompanying an individual calculation.
use crate::Dec;
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assurance {
    pub method: &'static str,
    pub arithmetic_tier: &'static str,
    pub exactness: &'static str,
    pub domain_policy: &'static str,
    pub convergence: &'static str,
    /// Applies to null diagnostic fields independently of the iteration outcome.
    pub missing_diagnostic_status: &'static str,
    pub tolerance: Option<Dec>,
    pub residual: Option<Dec>,
    pub condition_estimate: Option<Dec>,
    pub error_estimate: Option<Dec>,
    pub rigorous_bound: Option<Dec>,
    pub limitations: Vec<&'static str>,
    pub warnings: Vec<&'static str>,
}

impl Assurance {
    pub fn decimal(method: &'static str, domain: &'static str) -> Self {
        Self {
            method,
            arithmetic_tier: "decimal34",
            exactness: "approximate",
            domain_policy: domain,
            convergence: "not_applicable",
            missing_diagnostic_status: "unknown",
            tolerance: None,
            residual: None,
            condition_estimate: None,
            error_estimate: None,
            rigorous_bound: None,
            limitations: Vec::new(),
            warnings: Vec::new(),
        }
    }

    pub fn exact(method: &'static str, domain: &'static str) -> Self {
        Self {
            arithmetic_tier: "exact",
            exactness: "exact",
            ..Self::decimal(method, domain)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uncomputed_diagnostics_have_unknown_status() {
        for m in [
            Assurance::exact("transfer", "Typed values"),
            Assurance::decimal("sum", "Finite decimals"),
        ] {
            assert_eq!(m.missing_diagnostic_status, "unknown");
            assert_eq!(m.convergence, "not_applicable");
            assert_eq!(
                (
                    m.residual,
                    m.condition_estimate,
                    m.error_estimate,
                    m.rigorous_bound
                ),
                (None, None, None, None)
            );
        }
    }
}

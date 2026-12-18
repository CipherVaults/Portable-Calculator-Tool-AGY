//! Look up a decimal value and its provenance in the archived CODATA adjustment.
use crate::assurance::Assurance;
use calc_num::NumError;
use serde::Serialize;

pub const CONSTANTS_EDITION: &str = "NIST-CODATA-2022";
// Share the archive used to build the offline reference table.
const CONSTANTS: &str = include_str!("../../pcalc-api/data/constants-2022.tsv");

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Constant {
    pub name: &'static str,
    pub value: &'static str,
    pub unit: &'static str,
    pub definition_exact: bool,
    pub standard_uncertainty: &'static str,
    pub constants_edition: &'static str,
    pub reference: &'static str,
    #[serde(flatten)]
    pub assurance: Assurance,
}

/// Precision of the archived decimal, separate from the definition and the
/// printed NIST prefix. Ten abbreviated expressions terminate within 34 digits.
/// scripts/codata_oracle.py derives these from SI at two working precisions.
pub fn value_status(name: &str, uncertainty: &str, reference: &str) -> &'static str {
    if uncertainty != "(exact)" {
        return "measured";
    }
    if !reference.contains("...")
        || matches!(
            name,
            "conventional value of ampere-90"
                | "conventional value of coulomb-90"
                | "conventional value of watt-90"
                | "Faraday constant"
                | "first radiation constant for spectral radiance"
                | "inverse meter-joule relationship"
                | "kilogram-joule relationship"
                | "molar gas constant"
                | "molar Planck constant"
                | "molar volume of ideal gas (273.15 K, 100 kPa)"
        )
    {
        "exact"
    } else {
        "rounded"
    }
}

/// Names ignore ASCII case. Physical symbols are case-sensitive in both APIs.
pub fn matches_key(key: &str, name: &str, symbol: &str) -> bool {
    key.eq_ignore_ascii_case(name)
        || (symbol != "-" && key == symbol)
        || (name == "speed of light in vacuum" && key.eq_ignore_ascii_case("speed_of_light_vacuum"))
}

pub fn lookup(key: &str) -> Result<Constant, NumError> {
    let mut matches = CONSTANTS.lines().filter_map(|line| {
        let mut fields = line.split('\t');
        let (name, value, unit, uncertainty, symbol, _category, reference) = (
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next()?,
        );
        if !matches_key(key, name, symbol) {
            return None;
        }
        let definition_exact = uncertainty == "(exact)";
        let domain = "Archived CODATA 2022 constants in their stated units.";
        let assurance = if value_status(name, uncertainty, reference) == "exact" {
            Assurance::exact("catalog_lookup", domain)
        } else {
            let mut metadata = Assurance::decimal("catalog_lookup", domain);
            metadata.limitations.push(if definition_exact {
                "The definition is exact. The displayed expansion is rounded."
            } else {
                "Standard uncertainty is a measurement uncertainty in the stated unit."
            });
            metadata
        };
        Some(Constant {
            name,
            value,
            unit: if name == "speed of light in vacuum" {
                "m/s"
            } else {
                unit
            },
            definition_exact,
            standard_uncertainty: if definition_exact { "0" } else { uncertainty },
            constants_edition: CONSTANTS_EDITION,
            reference,
            assurance,
        })
    });
    let first = matches
        .next()
        .ok_or_else(|| NumError::Domain("Unknown physical constant.".into()))?;
    if matches.next().is_some() {
        return Err(NumError::Domain(
            "Ambiguous symbol. Use the full constant name.".into(),
        ));
    }
    Ok(first)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sa_ex_04_and_measured_uncertainty() {
        let c = lookup("speed_of_light_vacuum").unwrap();
        assert_eq!(
            (c.value, c.unit, c.definition_exact, c.standard_uncertainty),
            ("299792458", "m/s", true, "0")
        );
        assert_eq!(c.constants_edition, "NIST-CODATA-2022");
        let g = lookup("Newtonian constant of gravitation").unwrap();
        assert_eq!(
            (g.value, g.definition_exact, g.standard_uncertainty),
            ("6.67430e-11", false, "0.00015e-11")
        );
        assert_eq!(g.assurance.error_estimate, None);
        assert_eq!(g.assurance.rigorous_bound, None);
        let gas = lookup("molar gas constant").unwrap();
        assert_eq!(gas.value, "8.31446261815324");
        assert!(gas.reference.contains("..."));
        assert_eq!(gas.assurance.exactness, "exact");
        assert!(gas.assurance.limitations.is_empty());
        let reduced = lookup("reduced Planck constant").unwrap();
        assert!(reduced.definition_exact);
        assert_eq!(reduced.assurance.exactness, "approximate");
        assert!(lookup("missing").is_err());
    }

    #[test]
    fn every_archived_name_has_a_value_and_declared_uncertainty() {
        let mut exact = 0;
        let mut measured = 0;
        for row in CONSTANTS.lines() {
            let name = row.split('\t').next().unwrap();
            let record = lookup(name).unwrap();
            assert!(calc_num::Dec::parse(record.value).is_ok(), "{name}");
            if record.definition_exact {
                assert_eq!(record.standard_uncertainty, "0");
                exact += 1;
            } else {
                assert!(
                    calc_num::Dec::parse(record.standard_uncertainty)
                        .unwrap()
                        .is_positive(),
                    "{name}"
                );
                measured += 1;
            }
        }
        assert_eq!((exact, measured), (81, 274));
    }
}

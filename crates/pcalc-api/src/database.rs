//! Offline reference tables. Atomic weights use the 2021 recommendations and
//! bracketed nuclide numbers in the 4 May 2022 IUPAC periodic table.
//! https://iupac.qmul.ac.uk/AtWt/AtWt21.html
//! https://iupac.org/wp-content/uploads/2022/05/IUPAC_Periodic_Table-04May22.pdf
//! Configurations and series: https://pubchem.ncbi.nlm.nih.gov/rest/pug/periodictable/JSON
//! Constants: https://physics.nist.gov/cuu/Constants/Table/allascii.txt (2022).
//! Keep assigned values, uncertainty and usable decimals separate. Exact
//! derived constants with nonterminating expansions are rounded to 34 digits.
use crate::ApiError;
use serde::{Deserialize, Serialize};

#[path = "database_packed.rs"]
mod packed;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Library {
    Elements,
    Constants,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    library: Library,
    key: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct Output {
    /// Columns are listed explicitly so a compact response can include every
    /// record without repeating field names for each item.
    columns: &'static [&'static str],
    rows: Vec<Vec<&'static str>>,
    /// A single identified constant has the same provenance as its worksheet value.
    #[serde(flatten)]
    constant: Option<calc_core::database::Constant>,
}

pub(crate) fn lookup(req: Request) -> Result<Output, ApiError> {
    let (elements, constants) = packed::tables()
        .ok_or_else(|| ApiError::new("reference_data", None, "Invalid built-in reference data"))?;
    let (source, columns): (&str, &[&str]) = match req.library {
        Library::Elements => (
            elements,
            &[
                "number",
                "symbol",
                "name",
                "value",
                "reference",
                "configuration",
                "category",
                "low",
                "high",
            ],
        ),
        Library::Constants => (
            constants,
            &[
                "name",
                "value",
                "unit",
                "uncertainty",
                "symbol",
                "category",
                "reference",
                "valueStatus",
            ],
        ),
    };
    let mut rows = Vec::new();
    for line in source.lines() {
        let mut row: Vec<_> = line.split('\t').collect();
        match req.library {
            Library::Elements => {
                if let Some(key) = req.key.as_deref() {
                    // Atomic number, element symbol or name.
                    if !row.iter().take(3).any(|s| s.eq_ignore_ascii_case(key)) {
                        continue;
                    }
                }
            }
            Library::Constants => {
                let [name, _, _, uncertainty, symbol, _, reference] = row.as_slice() else {
                    return Err(ApiError::new(
                        "reference_data",
                        None,
                        "Invalid constant row",
                    ));
                };
                if req
                    .key
                    .as_deref()
                    .is_some_and(|key| !calc_core::database::matches_key(key, name, symbol))
                {
                    continue;
                }
                row.push(calc_core::database::value_status(
                    name,
                    uncertainty,
                    reference,
                ));
            }
        }
        rows.push(row);
    }
    if rows.is_empty() {
        return Err(ApiError::new(
            "not_found",
            Some("key".into()),
            "Unknown reference entry",
        ));
    }
    let constant = match (req.library, req.key, rows.as_slice()) {
        (Library::Constants, Some(_), [row]) => row
            .first()
            .map(|name| calc_core::database::lookup(name))
            .transpose()?,
        _ => None,
    };
    Ok(Output {
        columns,
        rows,
        constant,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn complete_archived_editions_have_consistent_columns() {
        for (library, expected) in [(Library::Elements, 118), (Library::Constants, 355)] {
            let out = lookup(Request { library, key: None }).unwrap();
            assert_eq!(out.rows.len(), expected);
            assert!(out.rows.iter().all(|r| r.len() == out.columns.len()));
        }
    }
    #[test]
    fn constant_symbols_have_the_same_case_and_meaning_as_in_worksheets() {
        let fetch = |key: &str| {
            lookup(Request {
                library: Library::Constants,
                key: Some(key.into()),
            })
        };
        let mut symbols = 0;
        for line in include_str!("../data/constants-2022.tsv").lines() {
            let fields: Vec<_> = line.split('\t').collect();
            let (name, symbol) = (fields[0], fields[4]);
            if symbol == "-" {
                continue;
            }
            symbols += 1;
            let direct = fetch(symbol).unwrap();
            let worksheet = calc_core::database::lookup(symbol).unwrap();
            assert_eq!(direct.rows.len(), 1, "{symbol}");
            assert_eq!(direct.constant.unwrap().name, name);
            assert_eq!(worksheet.name, name);
            for other in [symbol.to_lowercase(), symbol.to_uppercase()] {
                if other != symbol {
                    assert!(fetch(&other).is_err(), "{other} selected {symbol}");
                    assert!(calc_core::database::lookup(&other).is_err(), "{other}");
                }
            }
        }
        assert_eq!(symbols, 32);
        assert_eq!(fetch("MOLAR GAS CONSTANT").unwrap().rows[0][4], "R");
        assert_eq!(
            lookup(Request {
                library: Library::Elements,
                key: Some("au".into())
            })
            .unwrap()
            .rows[0][1],
            "Au"
        );
        assert!(fetch("-").is_err());
    }

    #[test]
    fn published_values_closed_shells_and_bracketed_isotopes() {
        for (sym, expected) in [
            ("Au", "196.966570"),
            ("F", "18.998403162"),
            ("Zr", "91.224"),
            ("Mt", "277"),
            ("Rg", "282"),
        ] {
            let row = lookup(Request {
                library: Library::Elements,
                key: Some(sym.into()),
            })
            .unwrap()
            .rows;
            assert_eq!(row[0][3], expected);
        }
        let hydrogen = lookup(Request {
            library: Library::Elements,
            key: Some("1".into()),
        })
        .unwrap()
        .rows;
        assert_eq!(
            &hydrogen[0][5..],
            &["1s1", "nonmetal", "1.00784", "1.00811"]
        );
        let gas = lookup(Request {
            library: Library::Constants,
            key: Some("molar gas constant".into()),
        })
        .unwrap()
        .rows;
        assert_eq!(
            &gas[0][1..4],
            &["8.31446261815324", "J mol^-1 K^-1", "(exact)"]
        );
    }
}

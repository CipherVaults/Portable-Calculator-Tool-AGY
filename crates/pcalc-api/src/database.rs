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
    let (source, columns, keys): (&str, &[&str], &[usize]) = match req.library {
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
            &[0, 1, 2],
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
            ],
            &[0, 4],
        ),
    };
    let mut rows = Vec::new();
    for line in source.lines() {
        let row: Vec<_> = line.split('\t').collect();
        if req.key.as_ref().is_none_or(|lookup| {
            keys.iter().filter_map(|&col| row.get(col)).any(|value| {
                !lookup.is_empty() && *value != "-" && value.eq_ignore_ascii_case(lookup)
            })
        }) {
            rows.push(row);
        }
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

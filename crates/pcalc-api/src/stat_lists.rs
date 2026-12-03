//! File-wide list transformations. A successful response can replace one whole
//! file atomically, so invalid rows never leave a partially sorted/imported file.
use crate::ApiError;
use calc_num::Dec;
use serde::{Deserialize, Serialize};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct List {
    name: String,
    values: Vec<String>,
    colors: Vec<u8>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Sort {
        lists: Vec<List>,
        ids: Vec<usize>,
        descending: bool,
    },
    Export {
        lists: Vec<List>,
        #[serde(default)]
        format: CsvFormat,
    },
    Import {
        csv: String,
    },
}

#[derive(Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CsvFormat {
    #[default]
    Comma,
    Semicolon,
    DecimalComma,
}

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum Output {
    Lists { lists: Vec<List> },
    Imported { lists: Vec<List>, columns: usize },
    Csv { csv: String },
}

fn invalid() -> ApiError {
    ApiError::new(
        "invalid_list",
        None,
        "Check list dimensions, names, numeric cells and color tags.",
    )
}

fn numeric(s: &str) -> Result<Dec, ApiError> {
    if s.is_empty() || s.len() > 192 || s.trim() != s {
        return Err(invalid());
    }
    Dec::parse(s).map_err(|_| invalid())
}

fn validate(lists: &[List]) -> Result<(), ApiError> {
    if lists.len() != 26 {
        return Err(invalid());
    }
    for list in lists {
        if list.name.chars().count() > 8
            || list.name.chars().any(char::is_control)
            || list.values.len() > 999
            || list.colors.len() != list.values.len()
            || list.colors.iter().any(|c| *c > 3)
        {
            return Err(invalid());
        }
        for value in &list.values {
            numeric(value)?;
        }
    }
    Ok(())
}

// The CSV body is an ordinary ragged numeric table. Generated column headings
// always start with 'List', including when the sub-name starts with '='.
// Optional trailing tag records describe the small number of annotated cells.
fn export(lists: Vec<List>, format: CsvFormat) -> Result<Output, ApiError> {
    validate(&lists)?;
    let delimiter = if format == CsvFormat::Comma { ',' } else { ';' };
    let mut csv = lists
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let label = if l.name.is_empty() {
                format!("List {}", i + 1)
            } else {
                format!("List {}: {}", i + 1, l.name)
            };
            if label.contains([',', ';', '"']) {
                format!("\"{}\"", label.replace('"', "\"\""))
            } else {
                label
            }
        })
        .collect::<Vec<_>>()
        .join(&delimiter.to_string());
    csv.push_str("\r\n");
    for r in 0..lists.iter().map(|l| l.values.len()).max().unwrap_or(0) {
        for (col, list) in lists.iter().enumerate() {
            if col > 0 {
                csv.push(delimiter);
            }
            if let Some(v) = list.values.get(r) {
                if format == CsvFormat::DecimalComma {
                    csv.push_str(&v.replace('.', ","));
                } else {
                    csv.push_str(v);
                }
            }
        }
        csv.push_str("\r\n");
    }
    for (col, list) in lists.iter().enumerate() {
        for (row, color) in list.colors.iter().enumerate().filter(|(_, c)| **c != 0) {
            csv.push_str(&format!(
                "#PCT-color{delimiter}{}{delimiter}{}{delimiter}{color}\r\n",
                col + 1,
                row + 1
            ));
        }
    }
    Ok(Output::Csv { csv })
}

fn fields(line: &str, delimiter: char) -> Result<Vec<String>, ApiError> {
    let mut cells = Vec::new();
    let mut chars = line.chars().peekable();
    loop {
        let mut field = String::new();
        if chars.peek() == Some(&'"') {
            chars.next();
            loop {
                let c = chars.next().ok_or_else(invalid)?;
                if c == '"' {
                    if chars.peek() != Some(&'"') {
                        break;
                    }
                    chars.next();
                }
                field.push(c);
            }
        } else {
            while let Some(&c) = chars.peek() {
                if c == delimiter {
                    break;
                }
                if c == '"' {
                    return Err(invalid());
                }
                field.push(c);
                chars.next();
            }
        }
        cells.push(field);
        if cells.len() > 26 {
            return Err(invalid());
        }
        match chars.next() {
            None => return Ok(cells),
            Some(c) if c == delimiter => (),
            _ => return Err(invalid()),
        }
    }
}

fn import(csv: &str) -> Result<Output, ApiError> {
    let mut lists = vec![List::default(); 26];
    let csv = csv.replace("\r\n", "\n").replace('\r', "\n");
    let mut rows = csv.trim_start_matches('\u{feff}').lines();
    let line = rows.next().ok_or_else(invalid)?;
    let mut quoted = false;
    let mut delimiter = ',';
    for c in line.chars() {
        if c == '"' {
            quoted = !quoted;
        }
        if !quoted && c == ';' {
            delimiter = ';';
            break;
        }
    }
    let decimal = |value: &str| {
        if delimiter == ';' {
            value.trim().replace(',', ".")
        } else {
            value.trim().to_owned()
        }
    };
    let first = fields(line, delimiter)?;
    let mut columns = first.len();
    let header = first.iter().any(|s| !s.trim().is_empty())
        && first
            .iter()
            .filter(|s| !s.trim().is_empty())
            .all(|s| numeric(&decimal(s)).is_err());
    if header {
        for (i, name) in first.iter().enumerate() {
            let prefix = format!("List {}", i + 1);
            lists[i].name = if *name == prefix {
                String::new()
            } else {
                name.strip_prefix(&format!("{prefix}: "))
                    .unwrap_or(name)
                    .to_owned()
            };
        }
    }
    let data = (!header)
        .then_some(Ok(first))
        .into_iter()
        .chain(rows.map(|line| fields(line, delimiter)));
    let mut row = 0;
    let mut annotations = false;
    for cells in data {
        let cells = cells?;
        if cells.first().is_some_and(|s| s == "#PCT-color") {
            annotations = true;
            if cells.len() != 4 {
                return Err(invalid());
            }
            let index = |s: &str| {
                s.parse::<usize>()
                    .ok()
                    .and_then(|n| n.checked_sub(1))
                    .ok_or_else(invalid)
            };
            let cell = lists
                .get_mut(index(&cells[1])?)
                .and_then(|l| l.colors.get_mut(index(&cells[2]).ok()?))
                .ok_or_else(invalid)?;
            *cell = cells[3].parse().map_err(|_| invalid())?;
            continue;
        }
        if row >= 999 || annotations {
            return Err(invalid());
        }
        columns = columns.max(cells.len());
        for (i, v) in cells.into_iter().enumerate() {
            let v = decimal(&v);
            if v.is_empty() {
                continue;
            }
            if lists[i].values.len() != row {
                return Err(invalid());
            }
            numeric(&v)?;
            lists[i].values.push(v);
            lists[i].colors.push(0);
        }
        row += 1;
    }
    validate(&lists)?;
    Ok(Output::Imported { lists, columns })
}

pub(crate) fn transform(req: Request) -> Result<Output, ApiError> {
    match req {
        Request::Import { csv } => import(&csv),
        Request::Export { lists, format } => export(lists, format),
        Request::Sort {
            mut lists,
            ids,
            descending,
        } => {
            validate(&lists)?;
            if ids.is_empty()
                || ids.len() > 6
                || ids
                    .iter()
                    .enumerate()
                    .any(|(i, id)| !(1..=26).contains(id) || ids[..i].contains(id))
            {
                return Err(invalid());
            }
            let keys: Vec<_> = lists[ids[0] - 1]
                .values
                .iter()
                .map(|s| numeric(s))
                .collect::<Result<_, _>>()?;
            let mut order: Vec<_> = (0..keys.len()).collect();
            order.sort_by(|&a, &b| {
                if descending {
                    keys[b].cmp(&keys[a])
                } else {
                    keys[a].cmp(&keys[b])
                }
            });
            for id in ids {
                let l = &mut lists[id - 1];
                if l.values.len() != order.len() {
                    return Err(invalid());
                }
                l.values = order.iter().map(|&i| l.values[i].clone()).collect();
                l.colors = order.iter().map(|&i| l.colors[i]).collect();
            }
            Ok(Output::Lists { lists })
        }
    }
}

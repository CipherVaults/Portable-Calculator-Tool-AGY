// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Parameter sweeps: evaluate a model over a grid of 1 to 3 axes.
//!
//! Rules:
//! - linear points are the exact rationals `start + i (stop - start) / (count - 1)`;
//!   log10 points are `start (stop/start)^(i/(count-1))`, exact whenever that power is
//!   rational (for example decades); otherwise `start * 10^n * 10^x` with the whole decades
//!   `n` exact and `10^x` (0 <= x < 2) a 34-digit power that can be off by about a unit in
//!   the last digit, then rounded to the 34 digits shown, which is the value used;
//!   endpoints are always exact; each point is shown rounded once to 34 digits;
//! - rows are in row-major order, the first axis outermost (`index = i_a * count_b + i_b`);
//! - a failing point keeps its row with a status and no value; nothing is dropped;
//! - more than [`MAX_POINTS`] points in total is refused with `grid_too_large`, never truncated;
//! - the progress callback can cancel; a cancelled sweep returns `cancelled` and no rows.

use crate::error::ScienceError;
use crate::jet::EvalError;
use crate::model::Model;
use crate::quantity::Ty;
use crate::rational::Rat;
use crate::units::{parse_unit, UnitSpec};
use calc_num::Dec;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Most points one sweep may evaluate (all axes multiplied).
pub const MAX_POINTS: u64 = 100_000;
/// Most axes in one sweep.
pub const MAX_AXES: usize = 3;

/// One axis grid.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Grid {
    Linear {
        start: String,
        stop: String,
        count: u64,
    },
    Log10 {
        start: String,
        stop: String,
        count: u64,
    },
    List {
        values: Vec<String>,
    },
}

/// One sweep axis: an input name, its grid and an optional unit for the grid values.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Axis {
    pub name: String,
    pub grid: Grid,
    #[serde(default)]
    pub unit: Option<String>,
}

/// A sweep request (schema `sweep_request`).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SweepRequest {
    #[serde(default)]
    pub schema_version: Option<String>,
    pub model: String,
    pub axes: Vec<Axis>,
    /// Other model inputs held at a fixed, dimensionless value.
    #[serde(default)]
    pub fixed: BTreeMap<String, String>,
}

/// One grid point.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GridPoint {
    pub value: Rat,
    pub exact: bool,
}

/// One evaluated row.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepRow {
    pub index: u64,
    /// The position on each axis.
    pub indices: Vec<u64>,
    /// The axis values as given (in each axis's unit), rounded once to 34 digits.
    pub inputs: Vec<String>,
    /// `ok` or the failure code of this point.
    pub status: &'static str,
    /// The result in coherent SI units, or null for a failed point.
    pub y: Option<String>,
}

/// A finished sweep.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepResult {
    /// `completed` or `completed_with_failures`.
    pub status: &'static str,
    pub axis_names: Vec<String>,
    pub unit: String,
    pub rows: Vec<SweepRow>,
    pub ok_count: u64,
    pub failed_count: u64,
    /// False when any grid point or value needed a rounded (transcendental) step.
    pub exact: bool,
    pub unit_table: crate::units::UnitTableRef,
}

fn grid_err(field: &str, msg: &str) -> ScienceError {
    ScienceError::new("invalid_grid", field, msg)
}

fn too_large(field: &str) -> ScienceError {
    ScienceError::new(
        "grid_too_large",
        field,
        format!("A sweep may have at most {MAX_POINTS} points; make the grid coarser or split it."),
    )
    .with_limit(MAX_POINTS)
}

fn bound(s: &str, field: &str) -> Result<Rat, ScienceError> {
    let v = Rat::parse_strict(s, true).ok_or_else(|| grid_err(field, "Not a decimal number."))?;
    // Every given value must be showable, so no row ever carries an empty input.
    v.to_dec().map_err(|e| ScienceError::from_num(&e, field))?;
    Ok(v)
}

fn check_count(count: u64, field: &str) -> Result<(), ScienceError> {
    if count < 2 {
        return Err(grid_err(field, "A grid needs at least 2 points."));
    }
    if count > MAX_POINTS {
        return Err(too_large(field));
    }
    Ok(())
}

fn gcd(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// `floor(r)` for a rational that fits in `i64`.
fn floor_i64(r: &Rat) -> Option<i64> {
    let (qt, rem) = r.numerator().divrem(r.denominator())?;
    let qt = i64::try_from(qt.to_u128()?).ok()?;
    Some(if r.is_negative() {
        if rem.is_zero() {
            -qt
        } else {
            -qt - 1
        }
    } else {
        qt
    })
}

/// `q^(p/r)` exactly when the `r`-th root of `q` is rational.
fn rational_power(q: &Rat, p: u64, r: u64) -> Option<Rat> {
    let a = q.numerator().exact_root(r)?;
    let b = q.denominator().exact_root(r)?;
    let base = Rat::from_parts(false, a, b);
    base.pow_int(i64::try_from(p).ok()?).ok()
}

/// The points of one grid. `prefix` names the grid in errors (for example `axes[0].grid`).
pub fn grid_points(grid: &Grid, prefix: &str) -> Result<Vec<GridPoint>, ScienceError> {
    let f = |k: &str| format!("{prefix}.{k}");
    match grid {
        Grid::List { values } => {
            if values.is_empty() {
                return Err(grid_err(
                    &f("values"),
                    "A list grid needs at least one value.",
                ));
            }
            if values.len() as u64 > MAX_POINTS {
                return Err(too_large(&f("values")));
            }
            values
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    bound(s, &format!("{prefix}.values[{i}]"))
                        .map(|value| GridPoint { value, exact: true })
                })
                .collect()
        }
        Grid::Linear { start, stop, count } => {
            check_count(*count, &f("count"))?;
            let a = bound(start, &f("start"))?;
            let b = bound(stop, &f("stop"))?;
            if a == b {
                return Err(grid_err(
                    &f("stop"),
                    "The start and stop of a grid must differ.",
                ));
            }
            let step = b
                .sub(&a)
                .div(&Rat::from_i64(i64::try_from(count - 1).unwrap_or(1)))
                .unwrap_or_else(Rat::zero);
            Ok((0..*count)
                .map(|i| {
                    let value = if i + 1 == *count {
                        b.clone()
                    } else {
                        a.add(&step.mul(&Rat::from_i64(i64::try_from(i).unwrap_or(0))))
                    };
                    GridPoint { value, exact: true }
                })
                .collect())
        }
        Grid::Log10 { start, stop, count } => {
            check_count(*count, &f("count"))?;
            let a = bound(start, &f("start"))?;
            let b = bound(stop, &f("stop"))?;
            if a.signum() <= 0 {
                return Err(grid_err(&f("start"), "A log10 grid needs positive bounds."));
            }
            if b.signum() <= 0 {
                return Err(grid_err(&f("stop"), "A log10 grid needs positive bounds."));
            }
            if a == b {
                return Err(grid_err(
                    &f("stop"),
                    "The start and stop of a grid must differ.",
                ));
            }
            let q = b.div(&a).unwrap_or_else(Rat::one);
            // b/a = m * 10^k with m in [1, 10) exactly. A point is then
            // a * 10^n * 10^x with n = floor(e k) exact and x = frac(e k) + e log10(m) in a
            // small range, so even 1e-5000..1e5000 keeps 34-digit accuracy and decades
            // stay exact.
            let k = q
                .floor_log10()
                .ok_or_else(|| grid_err(&f("stop"), "The grid range is too wide."))?;
            let ten = Rat::from_i64(10);
            let m = ten
                .pow_int(k)
                .ok()
                .and_then(|tk| q.div(&tk))
                .ok_or_else(|| grid_err(&f("stop"), "The grid range is too wide."))?;
            let log10_m = if m == Rat::one() {
                Rat::zero()
            } else {
                m.to_dec()
                    .and_then(|d| d.log10())
                    .map(Rat::from_dec)
                    .map_err(|e| ScienceError::from_num(&e, &f("stop")))?
            };
            // Exact roots are tried only on small ratios: the root search grows with the
            // size of the numbers, and a huge range must not stall before cancellation.
            let try_exact = q.size_bits() <= 2048;
            let n1 = count - 1;
            let mut out = Vec::with_capacity(usize::try_from(*count).unwrap_or(0));
            for i in 0..*count {
                let g = gcd(i, n1).max(1);
                let (p, r) = (i / g, n1 / g);
                let point = if i == 0 {
                    GridPoint {
                        value: a.clone(),
                        exact: true,
                    }
                } else if i == n1 {
                    GridPoint {
                        value: b.clone(),
                        exact: true,
                    }
                } else if let Some(v) = try_exact.then(|| rational_power(&q, p, r)).flatten() {
                    GridPoint {
                        value: a.mul(&v),
                        exact: true,
                    }
                } else {
                    // Not rounded once in every case: 10^x comes from a 34-digit power,
                    // which can be off by about a unit in the last digit. The point is then
                    // rounded to the 34 digits shown, and that shown value is the one used.
                    let e = Rat::from_i64(i64::try_from(p).unwrap_or(0))
                        .div(&Rat::from_i64(i64::try_from(r).unwrap_or(1)))
                        .unwrap_or_else(Rat::zero);
                    let ek = e.mul(&Rat::from_i64(k));
                    let n = floor_i64(&ek)
                        .ok_or_else(|| grid_err(&f("stop"), "The grid range is too wide."))?;
                    let x = ek.sub(&Rat::from_i64(n)).add(&e.mul(&log10_m));
                    let (tenx, exact) = if x.is_zero() {
                        (Rat::one(), true)
                    } else {
                        let d = x
                            .to_dec()
                            .and_then(|xd| Dec::TEN.pow(xd))
                            .map_err(|e| ScienceError::from_num(&e, &f("stop")))?;
                        (Rat::from_dec(d), false)
                    };
                    let v = ten
                        .pow_int(n)
                        .map(|tn| a.mul(&tn).mul(&tenx))
                        .map_err(|e| ScienceError::from_num(&e, &f("stop")))?;
                    if exact {
                        GridPoint {
                            value: v,
                            exact: true,
                        }
                    } else {
                        // Round to the shown 34 digits so the point used is the point shown.
                        let shown = v
                            .to_dec()
                            .map_err(|e| ScienceError::from_num(&e, &f("stop")))?;
                        GridPoint {
                            value: Rat::from_dec(shown),
                            exact: false,
                        }
                    }
                };
                out.push(point);
            }
            Ok(out)
        }
    }
}

#[cfg(test)]
fn show(r: &Rat) -> String {
    r.to_dec().map(Dec::to_canonical_string).unwrap_or_default()
}

/// Run a sweep. `progress(done, total)` is called after each row; returning `false` cancels.
pub fn run(
    req: &SweepRequest,
    progress: &mut dyn FnMut(u64, u64) -> bool,
) -> Result<SweepResult, ScienceError> {
    if req.axes.is_empty() || req.axes.len() > MAX_AXES {
        return Err(ScienceError::new(
            "invalid_input",
            "axes",
            "A sweep needs 1 to 3 axes.",
        ));
    }
    let mut names: Vec<String> = Vec::new();
    let mut points: Vec<Vec<GridPoint>> = Vec::new();
    let mut specs: Vec<UnitSpec> = Vec::new();
    let mut total: u64 = 1;
    for (i, axis) in req.axes.iter().enumerate() {
        let valid = !axis.name.is_empty()
            && axis.name.len() <= 32
            && axis
                .name
                .bytes()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic() || c == b'_')
            && axis
                .name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_');
        if !valid || names.contains(&axis.name) {
            return Err(ScienceError::new(
                "invalid_input",
                format!("axes[{i}].name").as_str(),
                "Each axis needs a unique name of letters, digits and _ (up to 32).",
            ));
        }
        let pts = grid_points(&axis.grid, &format!("axes[{i}].grid"))?;
        total = total
            .checked_mul(pts.len() as u64)
            .filter(|t| *t <= MAX_POINTS)
            .ok_or_else(|| too_large("axes"))?;
        let spec = match axis.unit.as_deref() {
            None | Some("") => UnitSpec::dimensionless(),
            Some(u) => parse_unit(u).map_err(|e| e.with_field(format!("axes[{i}].unit")))?,
        };
        names.push(axis.name.clone());
        points.push(pts);
        specs.push(spec);
    }
    let mut fixed_vals = Vec::new();
    for (k, v) in &req.fixed {
        if names.contains(k) {
            return Err(ScienceError::new(
                "invalid_input",
                format!("fixed.{k}").as_str(),
                "This name is also an axis.",
            ));
        }
        let r = Rat::parse_strict(v, true).ok_or_else(|| {
            ScienceError::new(
                "invalid_number",
                format!("fixed.{k}").as_str(),
                "Not a decimal number.",
            )
        })?;
        names.push(k.clone());
        fixed_vals.push(r);
    }
    let model = Model::parse(&req.model, &names)?;
    let mut tys: Vec<Ty> = specs.iter().map(Ty::from_unit).collect();
    tys.extend(fixed_vals.iter().map(|_| Ty::dimensionless()));
    let out_ty = model.type_of(&tys)?;
    let unit = UnitSpec::coherent(out_ty.dim, out_ty.temp).symbol;

    let mut rows = Vec::with_capacity(usize::try_from(total).unwrap_or(0));
    let mut idx = vec![0u64; points.len()];
    let (mut ok_count, mut failed_count) = (0u64, 0u64);
    let mut exact = points.iter().flatten().all(|p| p.exact);
    for n in 0..total {
        // Row-major: the last axis varies fastest.
        let mut rem = n;
        for (slot, pts) in idx.iter_mut().zip(&points).rev() {
            let len = pts.len() as u64;
            *slot = rem % len;
            rem /= len;
        }
        let mut shown = Vec::with_capacity(points.len());
        let mut shown_err: Option<EvalError> = None;
        let mut si = Vec::with_capacity(names.len());
        for ((k, pts), spec) in idx.iter().zip(&points).zip(&specs) {
            let p = pts
                .get(usize::try_from(*k).unwrap_or(0))
                .map(|p| p.value.clone())
                .unwrap_or_else(Rat::zero);
            match p.to_dec() {
                Ok(d) => shown.push(d.to_canonical_string()),
                Err(e) => {
                    // An interior linear point can underflow (e.g. next to zero): the row
                    // fails with that code instead of showing an empty input.
                    shown_err.get_or_insert(EvalError::Num(e));
                    shown.push(String::new());
                }
            }
            si.push(spec.to_si(&p));
        }
        si.extend(fixed_vals.iter().cloned());
        let (status, y) = match shown_err.map_or_else(|| model.eval(&si), Err) {
            Ok((v, ex)) => match v.to_dec() {
                Ok(d) => {
                    exact &= ex;
                    ok_count += 1;
                    ("ok", Some(d.to_canonical_string()))
                }
                Err(e) => {
                    failed_count += 1;
                    (e.code(), None)
                }
            },
            Err(e) => {
                failed_count += 1;
                (e.code(), None)
            }
        };
        rows.push(SweepRow {
            index: n,
            indices: idx.clone(),
            inputs: shown,
            status,
            y,
        });
        if !progress(n + 1, total) {
            return Err(ScienceError::new(
                "cancelled",
                "",
                "The sweep was cancelled; no partial result is kept.",
            ));
        }
    }
    Ok(SweepResult {
        status: if failed_count == 0 {
            "completed"
        } else {
            "completed_with_failures"
        },
        axis_names: req.axes.iter().map(|a| a.name.clone()).collect(),
        unit,
        rows,
        ok_count,
        failed_count,
        unit_table: crate::units::table_ref(),
        exact,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lin(a: &str, b: &str, n: u64) -> Grid {
        Grid::Linear {
            start: a.into(),
            stop: b.into(),
            count: n,
        }
    }

    fn shown(g: &Grid) -> Vec<String> {
        grid_points(g, "grid")
            .unwrap()
            .iter()
            .map(|p| show(&p.value))
            .collect()
    }

    #[test]
    fn log10_points_are_exact_on_rational_powers() {
        let g = Grid::Log10 {
            start: "1".into(),
            stop: "100".into(),
            count: 5,
        };
        let pts = grid_points(&g, "grid").unwrap();
        assert_eq!(show(&pts[2].value), "10");
        assert!(pts[2].exact);
        assert!(!pts[1].exact, "sqrt(10) is irrational");
        let sqrt10 = Rat::from_i64(10)
            .sqrt_to_dec()
            .unwrap()
            .to_canonical_string();
        assert_eq!(show(&pts[1].value), sqrt10);
        let g = Grid::Log10 {
            start: "0.25".into(),
            stop: "4".into(),
            count: 3,
        };
        assert_eq!(shown(&g), ["0.25", "1", "4"]);
    }

    #[test]
    fn caps_and_cancel() {
        assert_eq!(
            grid_points(&lin("0", "1", 100_000), "g").unwrap().len(),
            100_000
        );
        let e = grid_points(&lin("0", "1", 100_001), "g").unwrap_err();
        assert_eq!((e.code, e.limit), ("grid_too_large", Some(100_000)));
        let req = SweepRequest {
            model: "a*b".into(),
            axes: vec![
                Axis {
                    name: "a".into(),
                    grid: lin("0", "1", 1000),
                    unit: None,
                },
                Axis {
                    name: "b".into(),
                    grid: lin("0", "1", 101),
                    unit: None,
                },
            ],
            ..Default::default()
        };
        let e = run(&req, &mut |_, _| true).unwrap_err();
        assert_eq!((e.code, e.limit), ("grid_too_large", Some(100_000)));
        let req = SweepRequest {
            model: "a".into(),
            axes: vec![Axis {
                name: "a".into(),
                grid: lin("0", "1", 10),
                unit: None,
            }],
            ..Default::default()
        };
        let mut seen = 0;
        let e = run(&req, &mut |done, _| {
            seen = done;
            done < 4
        })
        .unwrap_err();
        assert_eq!((e.code, seen), ("cancelled", 4));
    }

    #[test]
    fn units_and_fixed_inputs() {
        let mut fixed = BTreeMap::new();
        fixed.insert("k".to_string(), "2".to_string());
        let req = SweepRequest {
            model: "k*L^2".into(),
            axes: vec![Axis {
                name: "L".into(),
                grid: lin("100", "200", 2),
                unit: Some("cm".into()),
            }],
            fixed,
            ..Default::default()
        };
        let r = run(&req, &mut |_, _| true).unwrap();
        assert_eq!(r.unit, "m^2");
        assert_eq!(
            r.rows
                .iter()
                .map(|r| r.y.clone().unwrap())
                .collect::<Vec<_>>(),
            ["2", "8"]
        );
        assert_eq!(r.rows[1].inputs, ["200"]);
        assert!(r.exact);
    }
}

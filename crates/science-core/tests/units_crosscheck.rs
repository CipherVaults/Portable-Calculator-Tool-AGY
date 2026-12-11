// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The science unit table must agree exactly with the app's existing unit catalog
//! (`units-core`), which has its own reviewed factors. A disagreement here means one
//! of the two tables is wrong.

#![forbid(unsafe_code)]

use calc_num::Dec;
use science_core::rational::Rat;
use science_core::units::parse_unit;

/// (science symbol, units-core id, units-core SI id)
const PAIRS: &[(&str, &str, &str)] = &[
    ("km", "km", "m"),
    ("cm", "cm", "m"),
    ("mm", "mm", "m"),
    ("um", "um", "m"),
    ("nm", "nm", "m"),
    ("in", "in", "m"),
    ("ft", "ft", "m"),
    ("yd", "yd", "m"),
    ("mi", "mi", "m"),
    ("nmi", "nmi", "m"),
    ("g", "g", "kg"),
    ("mg", "mg", "kg"),
    ("ug", "ug", "kg"),
    ("t", "t", "kg"),
    ("lb", "lb", "kg"),
    ("oz", "oz", "kg"),
    ("ms", "ms", "s"),
    ("us", "us", "s"),
    ("ns", "ns", "s"),
    ("min", "min", "s"),
    ("h", "h", "s"),
    ("d", "d", "s"),
    ("kJ", "kJ", "J"),
    ("MJ", "MJ", "J"),
    ("Wh", "Wh", "J"),
    ("kWh", "kWh", "J"),
    ("cal", "cal_th", "J"),
    ("kcal", "kcal_th", "J"),
    ("eV", "eV", "J"),
    ("kW", "kW", "W"),
    ("MW", "MW", "W"),
    ("kPa", "kPa", "Pa"),
    ("MPa", "MPa", "Pa"),
    ("bar", "bar", "Pa"),
    ("mbar", "mbar", "Pa"),
    ("atm", "atm", "Pa"),
    ("psi", "psi", "Pa"),
    ("L", "L", "m3"),
    ("mL", "mL", "m3"),
    ("ha", "ha", "m2"),
    ("km_h", "km_h", "m_s"),
];

#[test]
fn linear_factors_match_units_core() {
    for &(ours, theirs, base) in PAIRS {
        let spec = parse_unit(ours).unwrap_or_else(|e| panic!("{ours}: {e:?}"));
        let our_si = spec.to_si(&Rat::one()).to_dec().expect("in range");
        let their_si = units_core::convert_symbols(Dec::ONE, theirs, base)
            .unwrap_or_else(|e| panic!("{theirs}: {e:?}"));
        assert_eq!(
            our_si.to_canonical_string(),
            their_si.to_canonical_string(),
            "{ours} vs units-core {theirs}"
        );
    }
}

#[test]
fn temperatures_match_units_core() {
    // Absolute scales (offsets) and differences.
    let cases: &[(&str, &str, &str, &str)] = &[
        ("37", "degC_abs", "C", "K"),
        ("98.6", "degF_abs", "F", "K"),
        ("500", "degR_abs", "R", "K"),
        ("10", "degF_diff", "degF_difference", "K_difference"),
        ("10", "degR_diff", "degR_difference", "K_difference"),
    ];
    for &(v, ours, theirs, base) in cases {
        let spec = parse_unit(ours).expect("unit");
        let our = spec
            .to_si(&Rat::parse_decimal(v).expect("v"))
            .to_dec()
            .expect("dec");
        let their = units_core::convert_symbols(Dec::parse(v).expect("v"), theirs, base)
            .expect("units-core");
        assert_eq!(
            our.to_canonical_string(),
            their.to_canonical_string(),
            "{v} {ours}"
        );
    }
}

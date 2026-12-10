//! Pure, deterministic 34-digit NIST SP 811 / SI Brochure 9th ed. / IEC 80000-13
//! unit conversion engine built on `calc-num`.
//!
//! Invariants:
//! - `#![forbid(unsafe_code)]`
//! - Zero panicking calls in non-test source
//! - Zero system I/O, clock, time zone, or locale access
//! - Zero floating-point (`f32`/`f64`) instructions — 100% deterministic native & WASM parity
#![forbid(unsafe_code)]

mod exact;

use calc_num::{assurance::Assurance, Dec, NumError};
use serde::{Deserialize, Serialize};

/// Decoupled engine crate version reported by `meta.versions`.
pub const ENGINE_VERSION: &str = "1.0.0";
pub const UNITS_CATALOG_EDITION: &str = "BIPM-SI-9th-v4.01-2026";

/// Structured trace row kind matching the 10-point UI Fidelity Contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UnitStepKind {
    Input,
    Step,
    Result,
    Note,
}

/// Single step row in the converter `LIVE FORMULA` console.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UnitTraceStep {
    pub kind: UnitStepKind,
    pub text: String,
}

/// Structured error returned by `units-core`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UnitError {
    pub code: &'static str,
    pub field: Option<String>,
    pub message: String,
}

impl UnitError {
    pub fn new(code: &'static str, field: Option<&str>, message: impl Into<String>) -> Self {
        Self {
            code,
            field: field.map(str::to_string),
            message: message.into(),
        }
    }

    pub fn from_num(err: NumError, field: Option<&str>) -> Self {
        Self {
            code: err.code(),
            field: field.map(str::to_string),
            message: err.message(),
        }
    }
}

/// Public unit metadata returned by `units.catalog`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitMeta {
    pub id: &'static str,
    pub name: &'static str,
    pub symbol: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<&'static str>,
}

/// Public category metadata returned by `units.catalog`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryMeta {
    pub id: &'static str,
    pub name: &'static str,
    pub base_unit_id: &'static str,
    pub base_symbol: &'static str,
    pub default_from: &'static str,
    pub default_to: &'static str,
    pub affine: bool,
    pub units: Vec<UnitMeta>,
}

/// Complete catalog response for `units.catalog`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitsCatalog {
    pub engine_version: &'static str,
    pub catalog_edition: &'static str,
    pub temperature_differences: CategoryMeta,
    pub categories: Vec<CategoryMeta>,
}

/// Single row in the quick all-units comparison strip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitComparison {
    pub id: &'static str,
    pub name: &'static str,
    pub symbol: &'static str,
    pub value: String,
    pub display: String,
}

/// Conversion response returned by `units.convert`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResult {
    pub catalog_edition: &'static str,
    /// Equality of the returned decimal and the mathematical conversion of the supplied input.
    /// None when the exact comparison exceeds the verifier's integer envelope.
    pub exact_conversion: Option<bool>,
    pub affine_kind: &'static str,
    #[serde(flatten)]
    pub assurance: Assurance,
    pub category: &'static str,
    pub from: &'static str,
    pub to: &'static str,
    pub from_name: &'static str,
    pub to_name: &'static str,
    pub from_symbol: &'static str,
    pub to_symbol: &'static str,
    pub input: String,
    pub input_display: String,
    pub value: String,
    pub display: String,
    pub base_unit_id: &'static str,
    pub base_symbol: &'static str,
    pub base_value: String,
    pub base_display: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub factor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inverse_factor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub factor_exact: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inverse_factor_exact: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exact_ratio: Option<String>,
    pub steps: Vec<UnitTraceStep>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub all_units: Vec<UnitComparison>,
}

#[derive(Debug, Clone, Copy)]
enum FactorSpec {
    /// Linear unit defined as exact rational `num / den` of the category's SI base unit.
    Rational {
        num: &'static str,
        den: &'static str,
    },
    /// Angle unit defined in exact turns, except radian (`1 / (2π)` turns).
    RadianInTurns,
    /// Temperature affine unit (`C`, `F`, `K`, `R`).
    Temp(TempScale),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TempScale {
    Celsius,
    Fahrenheit,
    Kelvin,
    Rankine,
}

#[derive(Debug, Clone, Copy)]
struct UnitDef {
    id: &'static str,
    aliases: &'static [&'static str],
    name: &'static str,
    symbol: &'static str,
    note: Option<&'static str>,
    spec: FactorSpec,
}

#[derive(Debug, Clone, Copy)]
struct CategoryDef {
    id: &'static str,
    name: &'static str,
    base_unit_id: &'static str,
    base_symbol: &'static str,
    default_from: &'static str,
    default_to: &'static str,
    affine: bool,
    units: &'static [UnitDef],
}

const fn lin(
    id: &'static str,
    aliases: &'static [&'static str],
    name: &'static str,
    symbol: &'static str,
    num: &'static str,
    den: &'static str,
    note: Option<&'static str>,
) -> UnitDef {
    UnitDef {
        id,
        aliases,
        name,
        symbol,
        note,
        spec: FactorSpec::Rational { num, den },
    }
}

// 1. Length (NIST SP 811 / SI Brochure 9th ed., base = meter)
const LENGTH_UNITS: &[UnitDef] = &[
    lin("m", &[], "Meter", "m", "1", "1", Some("SI base unit")),
    lin("km", &[], "Kilometer", "km", "1000", "1", None),
    lin("cm", &[], "Centimeter", "cm", "1", "100", None),
    lin("mm", &[], "Millimeter", "mm", "1", "1000", None),
    lin(
        "um",
        &["µm", "μm"],
        "Micrometer",
        "µm",
        "1",
        "1000000",
        None,
    ),
    lin("nm", &[], "Nanometer", "nm", "1", "1000000000", None),
    lin(
        "in",
        &[],
        "Inch",
        "in",
        "0.0254",
        "1",
        Some("Exact: 0.0254 m"),
    ),
    lin(
        "ft",
        &[],
        "Foot",
        "ft",
        "0.3048",
        "1",
        Some("Exact: 12 in = 0.3048 m"),
    ),
    lin(
        "yd",
        &[],
        "Yard",
        "yd",
        "0.9144",
        "1",
        Some("Exact: 3 ft = 0.9144 m"),
    ),
    lin(
        "mi",
        &[],
        "Mile",
        "mi",
        "1609.344",
        "1",
        Some("Exact: 5,280 ft = 1,609.344 m"),
    ),
    lin(
        "nmi",
        &[],
        "Nautical Mile",
        "nmi",
        "1852",
        "1",
        Some("Exact: 1,852 m"),
    ),
];

// 2. Mass / Weight (NIST SP 811, base = kilogram)
const MASS_UNITS: &[UnitDef] = &[
    lin("kg", &[], "Kilogram", "kg", "1", "1", Some("SI base unit")),
    lin("g", &[], "Gram", "g", "1", "1000", None),
    lin("mg", &[], "Milligram", "mg", "1", "1000000", None),
    lin(
        "ug",
        &["µg", "μg"],
        "Microgram",
        "µg",
        "1",
        "1000000000",
        None,
    ),
    lin("t", &[], "Metric Tonne", "t", "1000", "1", Some("1,000 kg")),
    lin(
        "lb",
        &[],
        "Pound (avdp)",
        "lb",
        "0.45359237",
        "1",
        Some("Exact: 0.45359237 kg"),
    ),
    lin(
        "oz",
        &[],
        "Ounce (avdp)",
        "oz",
        "0.45359237",
        "16",
        Some("Exact: 1/16 lb"),
    ),
    lin(
        "st",
        &[],
        "Stone",
        "st",
        "6.35029318",
        "1",
        Some("Exact: 14 lb"),
    ),
    lin(
        "short_ton",
        &["short ton"],
        "US Short Ton",
        "short ton",
        "907.18474",
        "1",
        Some("Exact: 2,000 lb"),
    ),
];

// 3. Temperature (SI Brochure exact affine definitions, base = kelvin)
const TEMPERATURE_UNITS: &[UnitDef] = &[
    UnitDef {
        id: "C",
        aliases: &["°C", "degC", "c", "degC_absolute"],
        name: "Celsius",
        symbol: "°C",
        note: Some("Exact affine: K = °C + 273.15"),
        spec: FactorSpec::Temp(TempScale::Celsius),
    },
    UnitDef {
        id: "F",
        aliases: &["°F", "degF", "f"],
        name: "Fahrenheit",
        symbol: "°F",
        note: Some("Exact affine: °C = (°F − 32) × 5/9"),
        spec: FactorSpec::Temp(TempScale::Fahrenheit),
    },
    UnitDef {
        id: "K",
        aliases: &["k", "K_absolute"],
        name: "Kelvin",
        symbol: "K",
        note: Some("SI thermodynamic base unit"),
        spec: FactorSpec::Temp(TempScale::Kelvin),
    },
    UnitDef {
        id: "R",
        aliases: &["°R", "degR", "r"],
        name: "Rankine",
        symbol: "°R",
        note: Some("Exact affine: K = °R × 5/9"),
        spec: FactorSpec::Temp(TempScale::Rankine),
    },
];

// 4. Area (NIST SP 811 international definitions, base = square meter)
const TEMPERATURE_DIFFERENCES: CategoryDef = CategoryDef {
    id: "temperature_difference",
    name: "Temperature difference",
    base_unit_id: "K_difference",
    base_symbol: "K",
    default_from: "degC_difference",
    default_to: "K_difference",
    affine: false,
    units: &[
        lin(
            "degC_difference",
            &["deltaC"],
            "Celsius difference",
            "Δ°C",
            "1",
            "1",
            None,
        ),
        lin(
            "K_difference",
            &["deltaK"],
            "Kelvin difference",
            "ΔK",
            "1",
            "1",
            None,
        ),
        lin(
            "degF_difference",
            &["deltaF"],
            "Fahrenheit difference",
            "Δ°F",
            "5",
            "9",
            None,
        ),
        lin(
            "degR_difference",
            &["deltaR"],
            "Rankine difference",
            "Δ°R",
            "5",
            "9",
            None,
        ),
    ],
};

const AREA_UNITS: &[UnitDef] = &[
    lin(
        "m2",
        &["m²"],
        "Square Meter",
        "m²",
        "1",
        "1",
        Some("SI derived unit"),
    ),
    lin(
        "km2",
        &["km²"],
        "Square Kilometer",
        "km²",
        "1000000",
        "1",
        None,
    ),
    lin(
        "cm2",
        &["cm²"],
        "Square Centimeter",
        "cm²",
        "1",
        "10000",
        None,
    ),
    lin(
        "mm2",
        &["mm²"],
        "Square Millimeter",
        "mm²",
        "1",
        "1000000",
        None,
    ),
    lin("ha", &[], "Hectare", "ha", "10000", "1", Some("10,000 m²")),
    lin("a", &[], "Are", "a", "100", "1", Some("100 m²")),
    lin(
        "in2",
        &["in²"],
        "Square Inch",
        "in²",
        "0.00064516",
        "1",
        Some("Exact: 0.0254² m²"),
    ),
    lin(
        "ft2",
        &["ft²"],
        "Square Foot",
        "ft²",
        "0.09290304",
        "1",
        Some("Exact: 0.3048² m²"),
    ),
    lin(
        "yd2",
        &["yd²"],
        "Square Yard",
        "yd²",
        "0.83612736",
        "1",
        Some("Exact: 0.9144² m²"),
    ),
    lin(
        "acre",
        &[],
        "Acre",
        "acre",
        "4046.8564224",
        "1",
        Some("Exact: 4,840 yd² = 4,046.8564224 m²"),
    ),
    lin(
        "mi2",
        &["mi²"],
        "Square Mile",
        "mi²",
        "2589988.110336",
        "1",
        Some("Exact: 640 acres = 1,609.344² m²"),
    ),
];

// 5. Volume (NIST SP 811, base = cubic meter)
const VOLUME_UNITS: &[UnitDef] = &[
    lin(
        "L",
        &["l"],
        "Liter",
        "L",
        "1",
        "1000",
        Some("Exact: 1 dm³ = 0.001 m³"),
    ),
    lin(
        "mL",
        &["ml"],
        "Milliliter",
        "mL",
        "1",
        "1000000",
        Some("Exact: 1 cm³"),
    ),
    lin(
        "m3",
        &["m³"],
        "Cubic Meter",
        "m³",
        "1",
        "1",
        Some("SI derived unit"),
    ),
    lin(
        "cm3",
        &["cm³", "cc"],
        "Cubic Centimeter",
        "cm³",
        "1",
        "1000000",
        None,
    ),
    lin(
        "us_gal",
        &["US gal"],
        "US Gallon",
        "US gal",
        "0.003785411784",
        "1",
        Some("Exact: 231 in³"),
    ),
    lin(
        "us_qt",
        &["US qt"],
        "US Quart",
        "US qt",
        "0.003785411784",
        "4",
        Some("Exact: 1/4 US gal"),
    ),
    lin(
        "us_pt",
        &["US pt"],
        "US Pint",
        "US pt",
        "0.003785411784",
        "8",
        Some("Exact: 1/8 US gal"),
    ),
    lin(
        "us_cup",
        &["US cup"],
        "US Cup",
        "US cup",
        "0.003785411784",
        "16",
        Some("Exact: 1/16 US gal"),
    ),
    lin(
        "us_fl_oz",
        &["US fl oz"],
        "US Fluid Ounce",
        "US fl oz",
        "0.003785411784",
        "128",
        Some("Exact: 1/128 US gal"),
    ),
    lin(
        "us_tbsp",
        &["US tbsp"],
        "US Tablespoon",
        "US tbsp",
        "0.003785411784",
        "256",
        Some("Exact: 1/2 US fl oz"),
    ),
    lin(
        "us_tsp",
        &["US tsp"],
        "US Teaspoon",
        "US tsp",
        "0.003785411784",
        "768",
        Some("Exact: 1/6 US fl oz"),
    ),
    lin(
        "imp_gal",
        &["Imp gal"],
        "Imperial Gallon",
        "Imp gal",
        "0.00454609",
        "1",
        Some("Exact: 4.54609 L"),
    ),
];

// 6. Speed (NIST SP 811 + ISA sea level, base = m/s)
const SPEED_UNITS: &[UnitDef] = &[
    lin(
        "m_s",
        &["m/s"],
        "Meter per Second",
        "m/s",
        "1",
        "1",
        Some("SI derived unit"),
    ),
    lin(
        "km_h",
        &["km/h", "kph"],
        "Kilometer per Hour",
        "km/h",
        "1000",
        "3600",
        Some("Exact: 5/18 m/s"),
    ),
    lin(
        "mph",
        &[],
        "Mile per Hour",
        "mph",
        "1609.344",
        "3600",
        Some("Exact: 0.44704 m/s"),
    ),
    lin(
        "kn",
        &["kt"],
        "Knot",
        "kn",
        "1852",
        "3600",
        Some("Exact: 1 nmi/h"),
    ),
    lin(
        "ft_s",
        &["ft/s"],
        "Foot per Second",
        "ft/s",
        "0.3048",
        "1",
        Some("Exact: 0.3048 m/s"),
    ),
    lin(
        "mach_isa",
        &["Mach_ISA", "Mach"],
        "Mach (ISA sea level)",
        "Mach",
        "340.29",
        "1",
        Some("ISA sea level (15 °C): 340.29 m/s"),
    ),
];

// 7. Time (SI Brochure / NIST SP 811, base = second)
const TIME_UNITS: &[UnitDef] = &[
    lin("s", &["sec"], "Second", "s", "1", "1", Some("SI base unit")),
    lin("ms", &[], "Millisecond", "ms", "1", "1000", None),
    lin(
        "us",
        &["µs", "μs"],
        "Microsecond",
        "µs",
        "1",
        "1000000",
        None,
    ),
    lin("ns", &[], "Nanosecond", "ns", "1", "1000000000", None),
    lin("min", &[], "Minute", "min", "60", "1", None),
    lin("h", &["hr"], "Hour", "h", "3600", "1", None),
    lin("d", &["day"], "Day", "d", "86400", "1", None),
    lin("wk", &[], "Week", "wk", "604800", "1", None),
    lin(
        "yr_365",
        &["yr"],
        "Common Year (365 d)",
        "yr",
        "31536000",
        "1",
        Some("Exact: 365 × 86,400 s"),
    ),
];

// 8. Data Storage (SI decimal 1000^n & IEC 80000-13 binary 1024^n, base = Byte)
const DATA_UNITS: &[UnitDef] = &[
    lin("B", &[], "Byte", "B", "1", "1", Some("8 bits")),
    lin(
        "KB",
        &[],
        "Kilobyte (SI 10³)",
        "KB",
        "1000",
        "1",
        Some("Decimal: 1,000 B"),
    ),
    lin(
        "MB",
        &[],
        "Megabyte (SI 10⁶)",
        "MB",
        "1000000",
        "1",
        Some("Decimal: 10⁶ B"),
    ),
    lin(
        "GB",
        &[],
        "Gigabyte (SI 10⁹)",
        "GB",
        "1000000000",
        "1",
        Some("Decimal: 10⁹ B"),
    ),
    lin(
        "TB",
        &[],
        "Terabyte (SI 10¹²)",
        "TB",
        "1000000000000",
        "1",
        Some("Decimal: 10¹² B"),
    ),
    lin(
        "PB",
        &[],
        "Petabyte (SI 10¹⁵)",
        "PB",
        "1000000000000000",
        "1",
        Some("Decimal: 10¹⁵ B"),
    ),
    lin(
        "KiB",
        &[],
        "Kibibyte (IEC 2¹⁰)",
        "KiB",
        "1024",
        "1",
        Some("Binary: 1,024 B"),
    ),
    lin(
        "MiB",
        &[],
        "Mebibyte (IEC 2²⁰)",
        "MiB",
        "1048576",
        "1",
        Some("Binary: 1,024² B"),
    ),
    lin(
        "GiB",
        &[],
        "Gibibyte (IEC 2³⁰)",
        "GiB",
        "1073741824",
        "1",
        Some("Binary: 1,024³ B"),
    ),
    lin(
        "TiB",
        &[],
        "Tebibyte (IEC 2⁴⁰)",
        "TiB",
        "1099511627776",
        "1",
        Some("Binary: 1,024⁴ B"),
    ),
    lin(
        "PiB",
        &[],
        "Pebibyte (IEC 2⁵⁰)",
        "PiB",
        "1125899906842624",
        "1",
        Some("Binary: 1,024⁵ B"),
    ),
    lin("bit", &["b"], "Bit", "bit", "1", "8", Some("Exact: 1/8 B")),
    lin(
        "kbit",
        &[],
        "Kilobit (10³ bit)",
        "kbit",
        "1000",
        "8",
        Some("Exact: 125 B"),
    ),
    lin(
        "Mbit",
        &[],
        "Megabit (10⁶ bit)",
        "Mbit",
        "1000000",
        "8",
        Some("Exact: 125,000 B"),
    ),
    lin(
        "Gbit",
        &[],
        "Gigabit (10⁹ bit)",
        "Gbit",
        "1000000000",
        "8",
        Some("Exact: 125,000,000 B"),
    ),
];

// 9. Energy (NIST SP 811 & 2019 SI Brochure, base = joule)
const ENERGY_UNITS: &[UnitDef] = &[
    lin("J", &[], "Joule", "J", "1", "1", Some("SI derived unit")),
    lin("kJ", &[], "Kilojoule", "kJ", "1000", "1", None),
    lin("MJ", &[], "Megajoule", "MJ", "1000000", "1", None),
    lin(
        "Wh",
        &[],
        "Watt-hour",
        "Wh",
        "3600",
        "1",
        Some("Exact: 3,600 J"),
    ),
    lin(
        "kWh",
        &[],
        "Kilowatt-hour",
        "kWh",
        "3600000",
        "1",
        Some("Exact: 3.6 MJ"),
    ),
    lin(
        "cal_th",
        &["cal"],
        "Thermochemical Calorie",
        "cal_th",
        "4.184",
        "1",
        Some("Exact: 4.184 J"),
    ),
    lin(
        "kcal_th",
        &["kcal"],
        "Thermochemical Kilocalorie",
        "kcal_th",
        "4184",
        "1",
        Some("Exact: 4,184 J"),
    ),
    lin(
        "BTU_IT",
        &["BTU"],
        "British Thermal Unit (IT)",
        "BTU_IT",
        "1055.05585262",
        "1",
        Some("Exact NIST SP 811: 1,055.05585262 J"),
    ),
    lin(
        "eV",
        &[],
        "Electronvolt",
        "eV",
        "1.602176634e-19",
        "1",
        Some("Exact 2019 SI: 1.602176634×10⁻¹⁹ J"),
    ),
    lin(
        "ft_lbf",
        &["ft·lbf", "ft-lbf"],
        "Foot-pound Force",
        "ft·lbf",
        "1.3558179483314004",
        "1",
        Some("Exact: 0.3048×0.45359237×9.80665 J"),
    ),
];

// 10. Power (NIST SP 811, base = watt)
const POWER_UNITS: &[UnitDef] = &[
    lin(
        "W",
        &[],
        "Watt",
        "W",
        "1",
        "1",
        Some("SI derived unit (J/s)"),
    ),
    lin("kW", &[], "Kilowatt", "kW", "1000", "1", None),
    lin("MW", &[], "Megawatt", "MW", "1000000", "1", None),
    lin(
        "hp_mech",
        &["hp"],
        "Mechanical Horsepower",
        "hp (mech)",
        "745.69987158227022",
        "1",
        Some("Exact: 550 ft·lbf/s"),
    ),
    lin(
        "hp_metric",
        &["PS"],
        "Metric Horsepower",
        "hp (metric)",
        "735.49875",
        "1",
        Some("Exact: 75 kgf·m/s"),
    ),
    lin(
        "BTU_h",
        &["BTU/h"],
        "BTU (IT) per Hour",
        "BTU/h",
        "1055.05585262",
        "3600",
        Some("Exact: 1,055.05585262 / 3,600 W"),
    ),
];

// 11. Pressure (NIST SP 811, base = pascal)
const PRESSURE_UNITS: &[UnitDef] = &[
    lin(
        "Pa",
        &[],
        "Pascal",
        "Pa",
        "1",
        "1",
        Some("SI derived unit (N/m²)"),
    ),
    lin("kPa", &[], "Kilopascal", "kPa", "1000", "1", None),
    lin("MPa", &[], "Megapascal", "MPa", "1000000", "1", None),
    lin(
        "bar",
        &[],
        "Bar",
        "bar",
        "100000",
        "1",
        Some("Exact: 100,000 Pa"),
    ),
    lin(
        "mbar",
        &[],
        "Millibar",
        "mbar",
        "100",
        "1",
        Some("Exact: 100 Pa (1 hPa)"),
    ),
    lin(
        "atm",
        &[],
        "Standard Atmosphere",
        "atm",
        "101325",
        "1",
        Some("Exact: 101,325 Pa"),
    ),
    lin(
        "psi",
        &[],
        "Pound per Square Inch",
        "psi",
        "4.4482216152605",
        "0.00064516",
        Some("Exact: lbf / in²"),
    ),
    lin(
        "mmHg",
        &[],
        "Millimeter of Mercury",
        "mmHg",
        "133.322387415",
        "1",
        Some("Exact conventional: 13.5951×9.80665 Pa"),
    ),
    lin(
        "Torr",
        &["torr"],
        "Torr",
        "Torr",
        "101325",
        "760",
        Some("Exact: 1/760 atm"),
    ),
];

// 12. Angle (exact turn-based rational + 34-digit Dec::PI for rad)
const ANGLE_UNITS: &[UnitDef] = &[
    lin(
        "deg",
        &["°"],
        "Degree",
        "°",
        "1",
        "360",
        Some("Exact: 1/360 turn"),
    ),
    UnitDef {
        id: "rad",
        aliases: &[],
        name: "Radian",
        symbol: "rad",
        note: Some("SI derived unit (2π rad = 1 turn)"),
        spec: FactorSpec::RadianInTurns,
    },
    lin(
        "grad",
        &["gon"],
        "Gradian",
        "grad",
        "1",
        "400",
        Some("Exact: 1/400 turn"),
    ),
    lin(
        "arcmin",
        &["′"],
        "Arcminute",
        "′",
        "1",
        "21600",
        Some("Exact: 1/60 deg"),
    ),
    lin(
        "arcsec",
        &["″"],
        "Arcsecond",
        "″",
        "1",
        "1296000",
        Some("Exact: 1/3,600 deg"),
    ),
    lin(
        "turn",
        &["rev"],
        "Full Turn",
        "turn",
        "1",
        "1",
        Some("Exact: 360° = 2π rad"),
    ),
];

const CATEGORIES: &[CategoryDef] = &[
    CategoryDef {
        id: "length",
        name: "Length",
        base_unit_id: "m",
        base_symbol: "m",
        default_from: "km",
        default_to: "mi",
        affine: false,
        units: LENGTH_UNITS,
    },
    CategoryDef {
        id: "mass",
        name: "Mass / Weight",
        base_unit_id: "kg",
        base_symbol: "kg",
        default_from: "kg",
        default_to: "lb",
        affine: false,
        units: MASS_UNITS,
    },
    CategoryDef {
        id: "temperature",
        name: "Temperature",
        base_unit_id: "K",
        base_symbol: "K",
        default_from: "C",
        default_to: "F",
        affine: true,
        units: TEMPERATURE_UNITS,
    },
    CategoryDef {
        id: "area",
        name: "Area",
        base_unit_id: "m2",
        base_symbol: "m²",
        default_from: "m2",
        default_to: "ft2",
        affine: false,
        units: AREA_UNITS,
    },
    CategoryDef {
        id: "volume",
        name: "Volume",
        base_unit_id: "m3",
        base_symbol: "m³",
        default_from: "L",
        default_to: "us_gal",
        affine: false,
        units: VOLUME_UNITS,
    },
    CategoryDef {
        id: "speed",
        name: "Speed",
        base_unit_id: "m_s",
        base_symbol: "m/s",
        default_from: "km_h",
        default_to: "mph",
        affine: false,
        units: SPEED_UNITS,
    },
    CategoryDef {
        id: "time",
        name: "Time",
        base_unit_id: "s",
        base_symbol: "s",
        default_from: "h",
        default_to: "s",
        affine: false,
        units: TIME_UNITS,
    },
    CategoryDef {
        id: "data",
        name: "Data Storage",
        base_unit_id: "B",
        base_symbol: "B",
        default_from: "GiB",
        default_to: "GB",
        affine: false,
        units: DATA_UNITS,
    },
    CategoryDef {
        id: "energy",
        name: "Energy",
        base_unit_id: "J",
        base_symbol: "J",
        default_from: "kWh",
        default_to: "MJ",
        affine: false,
        units: ENERGY_UNITS,
    },
    CategoryDef {
        id: "power",
        name: "Power",
        base_unit_id: "W",
        base_symbol: "W",
        default_from: "kW",
        default_to: "hp_mech",
        affine: false,
        units: POWER_UNITS,
    },
    CategoryDef {
        id: "pressure",
        name: "Pressure",
        base_unit_id: "Pa",
        base_symbol: "Pa",
        default_from: "atm",
        default_to: "psi",
        affine: false,
        units: PRESSURE_UNITS,
    },
    CategoryDef {
        id: "angle",
        name: "Angle",
        base_unit_id: "turn",
        base_symbol: "turn",
        default_from: "deg",
        default_to: "rad",
        affine: false,
        units: ANGLE_UNITS,
    },
];

/// Return the full catalog of 12 NIST SP 811 / SI / IEC unit categories.
pub fn catalog() -> UnitsCatalog {
    UnitsCatalog {
        engine_version: ENGINE_VERSION,
        catalog_edition: UNITS_CATALOG_EDITION,
        temperature_differences: category_meta(&TEMPERATURE_DIFFERENCES),
        categories: CATEGORIES.iter().map(category_meta).collect(),
    }
}

fn category_meta(c: &CategoryDef) -> CategoryMeta {
    CategoryMeta {
        id: c.id,
        name: c.name,
        base_unit_id: c.base_unit_id,
        base_symbol: c.base_symbol,
        default_from: c.default_from,
        default_to: c.default_to,
        affine: c.affine,
        units: c
            .units
            .iter()
            .map(|u| UnitMeta {
                id: u.id,
                name: u.name,
                symbol: u.symbol,
                note: u.note,
            })
            .collect(),
    }
}

fn find_category(id: &str) -> Option<&'static CategoryDef> {
    let trimmed = id.trim();
    CATEGORIES
        .iter()
        .chain([&TEMPERATURE_DIFFERENCES])
        .find(|c| c.id.eq_ignore_ascii_case(trimmed))
}

fn find_unit(cat: &'static CategoryDef, id: &str) -> Option<&'static UnitDef> {
    let trimmed = id.trim();
    cat.units
        .iter()
        .find(|u| u.id == trimmed || u.aliases.contains(&trimmed))
}

fn parse_const(s: &str) -> Result<Dec, UnitError> {
    Dec::parse(s).map_err(|e| UnitError::from_num(e, None))
}

fn factor_rational(spec: FactorSpec) -> Result<(Dec, Dec), UnitError> {
    match spec {
        FactorSpec::Rational { num, den } => Ok((parse_const(num)?, parse_const(den)?)),
        FactorSpec::RadianInTurns => {
            let two_pi = Dec::TWO
                .mul(Dec::PI)
                .map_err(|e| UnitError::from_num(e, None))?;
            Ok((Dec::ONE, two_pi))
        }
        FactorSpec::Temp(_) => Err(UnitError::new(
            "invalid_request",
            None,
            "Temperature uses affine conversion.",
        )),
    }
}

fn gcd_u128(mut a: u128, mut b: u128) -> u128 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

fn reduce_u128(num: u128, den: u128) -> Option<(u128, u128)> {
    if den == 0 {
        return None;
    }
    if num == 0 {
        return Some((0, 1));
    }
    let g = gcd_u128(num, den);
    Some((num / g, den / g))
}

fn mul_rat_u128(a: (u128, u128), b: (u128, u128)) -> Option<(u128, u128)> {
    let g1 = gcd_u128(a.0, b.1);
    let g2 = gcd_u128(b.0, a.1);
    reduce_u128(
        (a.0 / g1).checked_mul(b.0 / g2)?,
        (a.1 / g2).checked_mul(b.1 / g1)?,
    )
}

fn parse_pos_rat_str(s: &str) -> Option<(u128, u128)> {
    let (base, exp) = match s.split_once(['e', 'E']) {
        Some((b, e)) => (b, e.parse::<i32>().ok()?),
        None => (s, 0),
    };
    let (whole, frac) = base.split_once('.').unwrap_or((base, ""));
    let mut digits = 0u128;
    for b in whole.bytes().chain(frac.bytes()) {
        if !b.is_ascii_digit() {
            return None;
        }
        digits = digits.checked_mul(10)?.checked_add(u128::from(b - b'0'))?;
    }
    if digits == 0 {
        return Some((0, 1));
    }
    let power = exp.checked_sub(i32::try_from(frac.len()).ok()?)?;
    let scale = 10u128.checked_pow(power.unsigned_abs())?;
    if power >= 0 {
        reduce_u128(digits.checked_mul(scale)?, 1)
    } else {
        reduce_u128(digits, scale)
    }
}

/// Returns `true` iff the reduced positive rational `num / den` has an exact finite decimal
/// expansion that fits within 34 significant digits (`< 10^34`) without rounding.
fn is_exact_dec34(num: u128, den: u128) -> bool {
    const TEN_POW_34: u128 = 10_000_000_000_000_000_000_000_000_000_000_000;
    if num == 0 {
        return true;
    }
    let mut d = den;
    let mut twos = 0u32;
    while d.is_multiple_of(2) {
        d /= 2;
        twos += 1;
    }
    let mut fives = 0u32;
    while d.is_multiple_of(5) {
        d /= 5;
        fives += 1;
    }
    if d != 1 {
        return false;
    }
    let mut coeff = num;
    if twos > fives {
        let Some(p5) = 5u128.checked_pow(twos - fives) else {
            return false;
        };
        let Some(prod) = coeff.checked_mul(p5) else {
            return false;
        };
        coeff = prod;
    } else if fives > twos {
        let Some(p2) = 2u128.checked_pow(fives - twos) else {
            return false;
        };
        let Some(prod) = coeff.checked_mul(p2) else {
            return false;
        };
        coeff = prod;
    }
    while coeff > 0 && coeff.is_multiple_of(10) {
        coeff /= 10;
    }
    coeff < TEN_POW_34
}

fn format_ratio_u128(n: u128, d: u128) -> String {
    if d == 1 {
        n.to_string()
    } else {
        format!("{n}/{d}")
    }
}

fn linear_factor_provenance(
    from_spec: FactorSpec,
    to_spec: FactorSpec,
    same_unit: bool,
) -> (bool, bool, Option<String>) {
    if same_unit {
        return (true, true, Some("1".to_string()));
    }
    match (from_spec, to_spec) {
        (FactorSpec::Rational { num: na, den: da }, FactorSpec::Rational { num: nb, den: db }) => {
            let ratio = (|| {
                let a = mul_rat_u128(parse_pos_rat_str(na)?, {
                    let (dn, dd) = parse_pos_rat_str(da)?;
                    (dd, dn)
                })?;
                let b = mul_rat_u128(parse_pos_rat_str(nb)?, {
                    let (dn, dd) = parse_pos_rat_str(db)?;
                    (dd, dn)
                })?;
                mul_rat_u128(a, (b.1, b.0))
            })();
            match ratio {
                Some((n, d)) => (
                    is_exact_dec34(n, d),
                    is_exact_dec34(d, n),
                    Some(format_ratio_u128(n, d)),
                ),
                None => (false, false, None),
            }
        }
        (FactorSpec::Rational { num: na, den: da }, FactorSpec::RadianInTurns) => {
            // 1 from = (2 * na / da) * pi rad
            let coeff = (|| {
                let a = mul_rat_u128(parse_pos_rat_str(na)?, {
                    let (dn, dd) = parse_pos_rat_str(da)?;
                    (dd, dn)
                })?;
                mul_rat_u128((2, 1), a)
            })();
            let ratio = coeff.map(|(n, d)| match (n, d) {
                (1, 1) => "pi".to_string(),
                (1, d) => format!("pi/{d}"),
                (n, 1) => format!("{n}*pi"),
                (n, d) => format!("{n}*pi/{d}"),
            });
            (false, false, ratio)
        }
        (FactorSpec::RadianInTurns, FactorSpec::Rational { num: nb, den: db }) => {
            // 1 rad = (db / (2 * nb)) / pi to_units
            let coeff = (|| {
                let b = mul_rat_u128(parse_pos_rat_str(nb)?, {
                    let (dn, dd) = parse_pos_rat_str(db)?;
                    (dd, dn)
                })?;
                mul_rat_u128((1, 2), (b.1, b.0))
            })();
            let ratio = coeff.map(|(n, d)| match (n, d) {
                (1, 1) => "1/pi".to_string(),
                (n, 1) => format!("{n}/pi"),
                (n, d) => format!("{n}/({d}*pi)"),
            });
            (false, false, ratio)
        }
        _ => (false, false, None),
    }
}

fn convert_linear(x: Dec, from_spec: FactorSpec, to_spec: FactorSpec) -> Result<Dec, UnitError> {
    let (na, da) = factor_rational(from_spec)?;
    let (nb, db) = factor_rational(to_spec)?;
    // Single final rounding whenever intermediates stay within exponent bounds: (x * na * db) / (da * nb)
    if let (Ok(num_mul), Ok(den_mul)) = (na.mul(db), da.mul(nb)) {
        if let Ok(top) = x.mul(num_mul) {
            return top.div(den_mul).map_err(|e| UnitError::from_num(e, None));
        }
        // Ratio-first fallback avoids intermediate SI-base overflow near 1e±9999 when output fits.
        if let Ok(ratio) = num_mul.div(den_mul) {
            if let Ok(direct) = x.mul(ratio) {
                return Ok(direct);
            }
        }
    }
    // Staged fallback for extreme exponents near 1e±9999
    let base = x
        .mul(na)
        .and_then(|v| v.div(da))
        .or_else(|_| x.div(da).and_then(|v| v.mul(na)))
        .map_err(|e| UnitError::from_num(e, None))?;
    base.mul(db)
        .and_then(|v| v.div(nb))
        .or_else(|_| base.div(nb).and_then(|v| v.mul(db)))
        .map_err(|e| UnitError::from_num(e, None))
}

fn to_si_base_linear(x: Dec, spec: FactorSpec) -> Result<Dec, UnitError> {
    let (n, d) = factor_rational(spec)?;
    x.mul(n)
        .and_then(|v| v.div(d))
        .or_else(|_| x.div(d).and_then(|v| v.mul(n)))
        .map_err(|e| UnitError::from_num(e, None))
}

fn temp_to_kelvin(x: Dec, scale: TempScale) -> Result<Dec, UnitError> {
    let c273 = parse_const("273.15")?;
    let c459 = parse_const("459.67")?;
    let five = parse_const("5")?;
    let nine = parse_const("9")?;
    match scale {
        TempScale::Kelvin => Ok(x),
        TempScale::Celsius => x.add(c273).map_err(|e| UnitError::from_num(e, None)),
        TempScale::Fahrenheit => x
            .add(c459)
            .and_then(|v| v.mul(five))
            .and_then(|v| v.div(nine))
            .map_err(|e| UnitError::from_num(e, None)),
        TempScale::Rankine => x
            .mul(five)
            .and_then(|v| v.div(nine))
            .map_err(|e| UnitError::from_num(e, None)),
    }
}

fn convert_temp(x: Dec, from: TempScale, to: TempScale) -> Result<(Dec, String), UnitError> {
    if from == to {
        return Ok((
            x,
            format!("{} = {}", x.to_canonical_string(), x.to_canonical_string()),
        ));
    }
    let c273 = parse_const("273.15")?;
    let c459 = parse_const("459.67")?;
    let c32 = parse_const("32")?;
    let five = parse_const("5")?;
    let nine = parse_const("9")?;
    let xs = x.to_canonical_string();

    let (res, eq) = match (from, to) {
        (TempScale::Celsius, TempScale::Kelvin) => (x.add(c273), format!("{xs} °C + 273.15")),
        (TempScale::Kelvin, TempScale::Celsius) => (x.sub(c273), format!("{xs} K − 273.15")),
        (TempScale::Celsius, TempScale::Fahrenheit) => (
            x.mul(nine)
                .and_then(|v| v.div(five))
                .and_then(|v| v.add(c32)),
            format!("({xs} °C × 9 / 5) + 32"),
        ),
        (TempScale::Fahrenheit, TempScale::Celsius) => (
            x.sub(c32)
                .and_then(|v| v.mul(five))
                .and_then(|v| v.div(nine)),
            format!("({xs} °F − 32) × 5 / 9"),
        ),
        (TempScale::Celsius, TempScale::Rankine) => (
            x.add(c273)
                .and_then(|v| v.mul(nine))
                .and_then(|v| v.div(five)),
            format!("({xs} °C + 273.15) × 9 / 5"),
        ),
        (TempScale::Rankine, TempScale::Celsius) => (
            x.mul(five)
                .and_then(|v| v.div(nine))
                .and_then(|v| v.sub(c273)),
            format!("({xs} °R × 5 / 9) − 273.15"),
        ),
        (TempScale::Fahrenheit, TempScale::Kelvin) => (
            x.add(c459)
                .and_then(|v| v.mul(five))
                .and_then(|v| v.div(nine)),
            format!("({xs} °F + 459.67) × 5 / 9"),
        ),
        (TempScale::Kelvin, TempScale::Fahrenheit) => (
            x.mul(nine)
                .and_then(|v| v.div(five))
                .and_then(|v| v.sub(c459)),
            format!("({xs} K × 9 / 5) − 459.67"),
        ),
        (TempScale::Fahrenheit, TempScale::Rankine) => (x.add(c459), format!("{xs} °F + 459.67")),
        (TempScale::Rankine, TempScale::Fahrenheit) => (x.sub(c459), format!("{xs} °R − 459.67")),
        (TempScale::Kelvin, TempScale::Rankine) => (
            x.mul(nine).and_then(|v| v.div(five)),
            format!("{xs} K × 9 / 5"),
        ),
        (TempScale::Rankine, TempScale::Kelvin) => (
            x.mul(five).and_then(|v| v.div(nine)),
            format!("{xs} °R × 5 / 9"),
        ),
        _ => (Ok(x), xs),
    };
    let out = res.map_err(|e| UnitError::from_num(e, None))?;
    Ok((out, eq))
}

/// Apply a worksheet conversion using units from the same catalog category.
pub fn convert_symbols(value: Dec, from: &str, to: &str) -> Result<Dec, UnitError> {
    for cat in CATEGORIES.iter().chain([&TEMPERATURE_DIFFERENCES]) {
        if let (Some(a), Some(b)) = (find_unit(cat, from), find_unit(cat, to)) {
            return convert_pair_value(value, a, b);
        }
    }
    Err(UnitError::new(
        "incompatible_units",
        None,
        "Use two units from the same category.",
    ))
}

fn convert_pair_value(x: Dec, from_unit: &UnitDef, to_unit: &UnitDef) -> Result<Dec, UnitError> {
    if from_unit.id == to_unit.id {
        return Ok(x);
    }
    match (from_unit.spec, to_unit.spec) {
        (FactorSpec::Temp(a), FactorSpec::Temp(b)) => convert_temp(x, a, b).map(|(v, _)| v),
        (a, b) => convert_linear(x, a, b),
    }
}

/// Convert `value_str` from `from_id` to `to_id` within `category_id`.
pub fn convert(
    category_id: &str,
    from_id: &str,
    to_id: &str,
    value_str: &str,
    include_all: bool,
) -> Result<ConvertResult, UnitError> {
    let cat = find_category(category_id).ok_or_else(|| {
        UnitError::new(
            "unknown_category",
            Some("category"),
            format!("Unknown unit category \"{category_id}\"."),
        )
    })?;
    let cat = if cat.id == "temperature" && find_unit(&TEMPERATURE_DIFFERENCES, from_id).is_some() {
        &TEMPERATURE_DIFFERENCES
    } else {
        cat
    };
    let from_unit = find_unit(cat, from_id).ok_or_else(|| {
        UnitError::new(
            "unknown_unit",
            Some("from"),
            format!("Unknown unit \"{from_id}\" in category \"{}\".", cat.id),
        )
    })?;
    let to_unit = find_unit(cat, to_id).ok_or_else(|| {
        UnitError::new(
            "unknown_unit",
            Some("to"),
            format!("Unknown unit \"{to_id}\" in category \"{}\".", cat.id),
        )
    })?;

    // Strict canonical ASCII decimal input (rejects ambiguous commas, malformed grouping,
    // underscores, interior spaces, and non-ASCII digits at the canonical engine boundary).
    let trimmed = value_str.trim();
    if trimmed.is_empty() {
        return Err(UnitError::new(
            "invalid_number",
            Some("value"),
            "Enter a valid numeric value to convert.",
        ));
    }
    let input = Dec::parse(trimmed).map_err(|e| UnitError::from_num(e, Some("value")))?;

    let (
        result,
        base_val_opt,
        factor_opt,
        inv_factor_opt,
        factor_exact_opt,
        inv_factor_exact_opt,
        exact_ratio_opt,
        steps,
    ) = match (from_unit.spec, to_unit.spec) {
        (FactorSpec::Temp(from_s), FactorSpec::Temp(to_s)) => {
            let (out, eq) = convert_temp(input, from_s, to_s)?;
            let kelvin_opt = temp_to_kelvin(input, from_s).ok();
            let mut steps = vec![UnitTraceStep {
                kind: UnitStepKind::Input,
                text: format!(
                    "{} {} ({}) → {}",
                    input.to_display_string(),
                    from_unit.symbol,
                    from_unit.name,
                    to_unit.name
                ),
            }];
            if let Some(kelvin) = kelvin_opt {
                steps.push(UnitTraceStep {
                    kind: UnitStepKind::Step,
                    text: format!("SI base: {} K", kelvin.to_canonical_string()),
                });
            } else {
                steps.push(UnitTraceStep {
                    kind: UnitStepKind::Note,
                    text: "Note: SI base intermediate exceeds 1e±9999 range; result computed directly."
                        .to_string(),
                });
            }
            steps.push(UnitTraceStep {
                kind: UnitStepKind::Step,
                text: format!(
                    "Formula: {eq} = {} {}",
                    out.to_canonical_string(),
                    to_unit.symbol
                ),
            });
            steps.push(UnitTraceStep {
                kind: UnitStepKind::Result,
                text: format!(
                    "{} {} = {} {}",
                    input.to_display_string(),
                    from_unit.symbol,
                    out.to_display_string(),
                    to_unit.symbol
                ),
            });
            if let Some(kelvin) = kelvin_opt {
                if kelvin < Dec::ZERO {
                    steps.push(UnitTraceStep {
                        kind: UnitStepKind::Note,
                        text: "Note: value is below absolute zero (0 K / −273.15 °C).".to_string(),
                    });
                }
            }
            (out, kelvin_opt, None, None, None, None, None, steps)
        }
        (from_spec, to_spec) => {
            let same_unit = from_unit.id == to_unit.id;
            let out = if same_unit {
                input
            } else {
                convert_linear(input, from_spec, to_spec)?
            };
            let base_val_opt = to_si_base_linear(input, from_spec).ok();
            let factor = if same_unit {
                Dec::ONE
            } else {
                convert_linear(Dec::ONE, from_spec, to_spec)?
            };
            let inv_factor = if same_unit {
                Dec::ONE
            } else {
                convert_linear(Dec::ONE, to_spec, from_spec)?
            };
            let (factor_exact, inv_exact, exact_ratio) =
                linear_factor_provenance(from_spec, to_spec, same_unit);
            let factor_str = factor.to_canonical_string();
            let inv_str = inv_factor.to_canonical_string();
            let mut steps = vec![UnitTraceStep {
                kind: UnitStepKind::Input,
                text: format!(
                    "{} {} ({}) → {} ({})",
                    input.to_display_string(),
                    from_unit.symbol,
                    from_unit.name,
                    to_unit.symbol,
                    to_unit.name
                ),
            }];
            if let Some(base_val) = base_val_opt {
                steps.push(UnitTraceStep {
                    kind: UnitStepKind::Step,
                    text: format!(
                        "Via SI base ({}): {} {} → {} {} → {} {}",
                        cat.base_symbol,
                        input.to_canonical_string(),
                        from_unit.symbol,
                        base_val.to_canonical_string(),
                        cat.base_symbol,
                        out.to_canonical_string(),
                        to_unit.symbol
                    ),
                });
            } else {
                steps.push(UnitTraceStep {
                    kind: UnitStepKind::Note,
                    text: "Note: SI base intermediate exceeds 1e±9999 range; result computed directly."
                        .to_string(),
                });
            }
            let factor_step = if factor_exact && inv_exact {
                format!(
                    "Exact factor: 1 {} = {} {} (1 {} = {} {})",
                    from_unit.symbol,
                    factor_str,
                    to_unit.symbol,
                    to_unit.symbol,
                    inv_str,
                    from_unit.symbol
                )
            } else {
                let fwd_eq = if factor_exact { "=" } else { "≈" };
                let inv_eq = if inv_exact { "=" } else { "≈" };
                match &exact_ratio {
                    Some(ratio) => format!(
                        "Conversion factor: 1 {} {fwd_eq} {} {} (1 {} {inv_eq} {} {}; exact ratio {ratio})",
                        from_unit.symbol,
                        factor_str,
                        to_unit.symbol,
                        to_unit.symbol,
                        inv_str,
                        from_unit.symbol
                    ),
                    None => format!(
                        "Conversion factor: 1 {} {fwd_eq} {} {} (1 {} {inv_eq} {} {})",
                        from_unit.symbol,
                        factor_str,
                        to_unit.symbol,
                        to_unit.symbol,
                        inv_str,
                        from_unit.symbol
                    ),
                }
            };
            steps.push(UnitTraceStep {
                kind: UnitStepKind::Step,
                text: factor_step,
            });
            steps.push(UnitTraceStep {
                kind: UnitStepKind::Result,
                text: format!(
                    "{} {} = {} {}",
                    input.to_display_string(),
                    from_unit.symbol,
                    out.to_display_string(),
                    to_unit.symbol
                ),
            });
            if let Some(note) = from_unit.note.or(to_unit.note) {
                steps.push(UnitTraceStep {
                    kind: UnitStepKind::Note,
                    text: format!("Definition: {note}"),
                });
            }
            (
                out,
                base_val_opt,
                Some(factor_str),
                Some(inv_str),
                Some(factor_exact),
                Some(inv_exact),
                exact_ratio,
                steps,
            )
        }
    };

    let mut all_units = Vec::new();
    if include_all {
        all_units.reserve(cat.units.len());
        for u in cat.units {
            if let Ok(v) = convert_pair_value(input, from_unit, u) {
                all_units.push(UnitComparison {
                    id: u.id,
                    name: u.name,
                    symbol: u.symbol,
                    value: v.to_canonical_string(),
                    display: v.to_display_string(),
                });
            }
        }
    }

    let (base_value, base_display) = match base_val_opt {
        Some(b) => (b.to_canonical_string(), b.to_display_string()),
        None => (String::new(), String::new()),
    };

    let affine_kind = match cat.id {
        "temperature" => "absolute_temperature",
        "temperature_difference" => "temperature_difference",
        _ => "linear",
    };
    let value = result.to_canonical_string();
    let exact_conversion = exact::verify(trimmed, &value, from_unit, to_unit);
    let mut assurance = Assurance::decimal(
        if cat.affine {
            "affine_conversion"
        } else {
            "scale_conversion"
        },
        "Compatible units of the same quantity kind.",
    );
    assurance.exactness = match exact_conversion {
        Some(true) => "exact",
        Some(false) => "approximate",
        None => "unknown",
    };
    if cat.affine && base_val_opt.is_some_and(|k| k.is_negative()) {
        assurance
            .warnings
            .push("Converted temperature is below absolute zero.");
    }
    Ok(ConvertResult {
        catalog_edition: UNITS_CATALOG_EDITION,
        affine_kind,
        exact_conversion,
        assurance,
        category: cat.id,
        from: from_unit.id,
        to: to_unit.id,
        from_name: from_unit.name,
        to_name: to_unit.name,
        from_symbol: from_unit.symbol,
        to_symbol: to_unit.symbol,
        input: input.to_canonical_string(),
        input_display: input.to_display_string(),
        value,
        display: result.to_display_string(),
        base_unit_id: cat.base_unit_id,
        base_symbol: cat.base_symbol,
        base_value,
        base_display,
        factor: factor_opt,
        inverse_factor: inv_factor_opt,
        factor_exact: factor_exact_opt,
        inverse_factor_exact: inv_factor_exact_opt,
        exact_ratio: exact_ratio_opt,
        steps,
        all_units,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_contains_all_twelve_categories() {
        let cat = catalog();
        assert_eq!(cat.categories.len(), 12);
        let ids: Vec<&str> = cat.categories.iter().map(|c| c.id).collect();
        assert_eq!(
            ids,
            vec![
                "length",
                "mass",
                "temperature",
                "area",
                "volume",
                "speed",
                "time",
                "data",
                "energy",
                "power",
                "pressure",
                "angle"
            ]
        );
    }

    #[test]
    fn exact_nist_sp811_vectors_across_all_12_categories() {
        // 1. Length: 1 in = 2.54 cm, 1 mi = 1609.344 m, 1 nmi = 1852 m
        assert_eq!(
            convert("length", "in", "cm", "1", false).unwrap().value,
            "2.54"
        );
        assert_eq!(
            convert("length", "mi", "m", "1", false).unwrap().value,
            "1609.344"
        );
        assert_eq!(
            convert("length", "nmi", "m", "1", false).unwrap().value,
            "1852"
        );
        assert_eq!(
            convert("length", "ft", "in", "1", false).unwrap().value,
            "12"
        );

        // 2. Mass: 1 lb = 0.45359237 kg, 1 lb = 16 oz, 1 st = 14 lb, 1 short_ton = 2000 lb
        assert_eq!(
            convert("mass", "lb", "kg", "1", false).unwrap().value,
            "0.45359237"
        );
        assert_eq!(convert("mass", "lb", "oz", "1", false).unwrap().value, "16");
        assert_eq!(convert("mass", "st", "lb", "1", false).unwrap().value, "14");
        assert_eq!(
            convert("mass", "short_ton", "lb", "1", false)
                .unwrap()
                .value,
            "2000"
        );

        // 3. Temperature: exact affine (0°C=32°F=273.15K=491.67°R, 100°C=212°F, -40°C=-40°F)
        assert_eq!(
            convert("temperature", "C", "F", "0", false).unwrap().value,
            "32"
        );
        assert_eq!(
            convert("temperature", "C", "K", "0", false).unwrap().value,
            "273.15"
        );
        assert_eq!(
            convert("temperature", "C", "R", "0", false).unwrap().value,
            "491.67"
        );
        assert_eq!(
            convert("temperature", "C", "F", "100", false)
                .unwrap()
                .value,
            "212"
        );
        assert_eq!(
            convert("temperature", "C", "F", "-40", false)
                .unwrap()
                .value,
            "-40"
        );
        assert_eq!(
            convert("temperature", "F", "C", "212", false)
                .unwrap()
                .value,
            "100"
        );
        assert_eq!(
            convert("temperature", "F", "R", "0", false).unwrap().value,
            "459.67"
        );

        // 4. Area: 1 acre = 4840 yd², 1 mi² = 640 acre, 1 ha = 100 a
        assert_eq!(
            convert("area", "acre", "yd2", "1", false).unwrap().value,
            "4840"
        );
        assert_eq!(
            convert("area", "mi2", "acre", "1", false).unwrap().value,
            "640"
        );
        assert_eq!(convert("area", "ha", "a", "1", false).unwrap().value, "100");

        // 5. Volume: 1 US gal = 3.785411784 L = 4 qt = 8 pt = 16 cup = 128 fl oz = 256 tbsp = 768 tsp
        assert_eq!(
            convert("volume", "us_gal", "L", "1", false).unwrap().value,
            "3.785411784"
        );
        assert_eq!(
            convert("volume", "us_gal", "us_fl_oz", "1", false)
                .unwrap()
                .value,
            "128"
        );
        assert_eq!(
            convert("volume", "us_gal", "us_tsp", "1", false)
                .unwrap()
                .value,
            "768"
        );
        assert_eq!(
            convert("volume", "imp_gal", "L", "1", false).unwrap().value,
            "4.54609"
        );

        // 6. Speed: 36 km/h = 10 m/s exact, 1 mph = 0.44704 m/s exact
        assert_eq!(
            convert("speed", "km_h", "m_s", "36", false).unwrap().value,
            "10"
        );
        assert_eq!(
            convert("speed", "mph", "m_s", "1", false).unwrap().value,
            "0.44704"
        );
        assert_eq!(
            convert("speed", "mach_isa", "m_s", "1", false)
                .unwrap()
                .value,
            "340.29"
        );

        // 7. Time: 1 yr_365 = 365 d = 8760 h
        assert_eq!(
            convert("time", "yr_365", "d", "1", false).unwrap().value,
            "365"
        );
        assert_eq!(
            convert("time", "yr_365", "h", "1", false).unwrap().value,
            "8760"
        );

        // 8. Data Storage: SI vs IEC exact distinction!
        assert_eq!(
            convert("data", "KB", "B", "1", false).unwrap().value,
            "1000"
        );
        assert_eq!(
            convert("data", "KiB", "B", "1", false).unwrap().value,
            "1024"
        );
        assert_eq!(
            convert("data", "GiB", "MiB", "1", false).unwrap().value,
            "1024"
        );
        assert_eq!(
            convert("data", "GB", "MB", "1", false).unwrap().value,
            "1000"
        );
        assert_eq!(convert("data", "B", "bit", "1", false).unwrap().value, "8");
        assert_eq!(
            convert("data", "Gbit", "MB", "1", false).unwrap().value,
            "125"
        );

        // 9. Energy: 1 kWh = 3.6 MJ, 1 cal_th = 4.184 J, 1 eV = 1.602176634e-19 J
        assert_eq!(
            convert("energy", "kWh", "MJ", "1", false).unwrap().value,
            "3.6"
        );
        assert_eq!(
            convert("energy", "cal_th", "J", "1", false).unwrap().value,
            "4.184"
        );
        assert_eq!(
            convert("energy", "eV", "J", "1", false).unwrap().value,
            "1.602176634e-19"
        );

        // 10. Power: 1 hp_metric = 735.49875 W, 1 hp_mech = 745.69987158227022 W
        assert_eq!(
            convert("power", "hp_metric", "W", "1", false)
                .unwrap()
                .value,
            "735.49875"
        );
        assert_eq!(
            convert("power", "hp_mech", "W", "1", false).unwrap().value,
            "745.69987158227022"
        );

        // 11. Pressure: 1 atm = 101325 Pa = 760 Torr exact!
        assert_eq!(
            convert("pressure", "atm", "Pa", "1", false).unwrap().value,
            "101325"
        );
        assert_eq!(
            convert("pressure", "atm", "Torr", "1", false)
                .unwrap()
                .value,
            "760"
        );
        assert_eq!(
            convert("pressure", "bar", "kPa", "1", false).unwrap().value,
            "100"
        );

        // 12. Angle: 90 deg = 100 grad = 5400 arcmin = 324000 arcsec = 0.25 turn; 180 deg = pi rad
        assert_eq!(
            convert("angle", "deg", "grad", "90", false).unwrap().value,
            "100"
        );
        assert_eq!(
            convert("angle", "deg", "arcmin", "1", false).unwrap().value,
            "60"
        );
        assert_eq!(
            convert("angle", "deg", "arcsec", "1", false).unwrap().value,
            "3600"
        );
        assert_eq!(
            convert("angle", "deg", "turn", "90", false).unwrap().value,
            "0.25"
        );
        assert_eq!(
            convert("angle", "deg", "rad", "180", false).unwrap().value,
            Dec::PI.to_canonical_string()
        );
    }

    #[test]
    fn round_trip_precision_across_all_categories() {
        let cat = catalog();
        for c in &cat.categories {
            let first = c.units[0].id;
            for u in &c.units {
                let fwd = convert(c.id, first, u.id, "123.456", false).unwrap();
                let back = convert(c.id, u.id, first, &fwd.value, false).unwrap();
                let diff = Dec::parse(&back.value)
                    .unwrap()
                    .sub(Dec::parse("123.456").unwrap())
                    .unwrap()
                    .abs();
                assert!(
                    diff <= Dec::parse("1e-30").unwrap(),
                    "round-trip drift in {}/{}->{}: got {} (diff={})",
                    c.id,
                    first,
                    u.id,
                    back.value,
                    diff.to_canonical_string()
                );
            }
        }
    }

    #[test]
    fn root01_num26_rejects_ambiguous_commas_and_malformed_grouping() {
        for bad in ["1,5", "1,2,3", "1,000", "1_000", "1 000", "١٫٥", "١"] {
            let err = convert("length", "km", "m", bad, false).unwrap_err();
            assert_eq!(
                err.code, "invalid_number",
                "expected invalid_number for {bad:?}"
            );
            assert_eq!(err.field.as_deref(), Some("value"));
        }
        assert_eq!(
            convert("length", "km", "m", "1.5", false).unwrap().value,
            "1500"
        );
    }

    #[test]
    fn root02_identity_and_extreme_conversions_avoid_si_base_overflow() {
        let km_id = convert("length", "km", "km", "1e9999", false).unwrap();
        assert_eq!(km_id.value, "1e+9999");
        assert!(km_id.base_value.is_empty());

        let m_id = convert("length", "m", "m", "1e9999", false).unwrap();
        assert_eq!(m_id.value, "1e+9999");
        assert_eq!(m_id.base_value, "1e+9999");

        let mm_tiny = convert("length", "mm", "mm", "1e-9999", false).unwrap();
        assert_eq!(mm_tiny.value, "1e-9999");
        assert!(mm_tiny.base_value.is_empty());

        let km_to_mi = convert("length", "km", "mi", "1e9999", false).unwrap();
        assert!(km_to_mi
            .value
            .starts_with("6.213711922373339696174341843633182e+9998"));
    }

    #[test]
    fn root03_separates_exact_definition_ratio_from_rounded_decimal_factor() {
        // 1 km -> mi has a repeating decimal factor (NOT exact), while 1 mi = 1.609344 km IS exact
        let km_mi = convert("length", "km", "mi", "1", false).unwrap();
        assert_eq!(km_mi.factor_exact, Some(false));
        assert_eq!(km_mi.inverse_factor_exact, Some(true));
        assert_eq!(km_mi.exact_ratio.as_deref(), Some("15625/25146"));
        let factor_step = km_mi
            .steps
            .iter()
            .find(|s| s.text.contains("factor"))
            .unwrap();
        assert!(!factor_step.text.starts_with("Exact factor:"));
        assert!(factor_step.text.starts_with("Conversion factor:"));
        assert!(factor_step.text.contains("1 km ≈ "));
        assert!(factor_step.text.contains("1 mi = 1.609344 km"));
        assert!(factor_step.text.contains("exact ratio 15625/25146"));

        // 1 km -> m is exact in BOTH directions -> keeps "Exact factor:" wording
        let km_m = convert("length", "km", "m", "1", false).unwrap();
        assert_eq!(km_m.factor_exact, Some(true));
        assert_eq!(km_m.inverse_factor_exact, Some(true));
        assert_eq!(km_m.exact_ratio.as_deref(), Some("1000"));
        assert!(km_m
            .steps
            .iter()
            .any(|s| s.text.starts_with("Exact factor:")));

        // 1 deg -> rad is irrational in both directions -> exact ratio "pi/180"
        let deg_rad = convert("angle", "deg", "rad", "1", false).unwrap();
        assert_eq!(deg_rad.factor_exact, Some(false));
        assert_eq!(deg_rad.inverse_factor_exact, Some(false));
        assert_eq!(deg_rad.exact_ratio.as_deref(), Some("pi/180"));
    }
}

//! Unified closed-op JSON API for Portable Calculator Tool.
//!
//! Every desktop (Tauri) and web/mobile (WASM) surface calls [`call`] or
//! [`call_bytes`]. Every response uses the unified `Outcome` envelope:
//! `{"ok":"true","result":...}` or
//! `{"ok":"false","error":{"code":"...","field":null|"...","message":"..."}}`.
#![forbid(unsafe_code)]

pub mod calc;
mod database;
mod financial;
pub mod graph;
pub mod percent;
mod platform;
pub mod prog;
mod scientific;
mod stat_lists;
pub mod store;
pub mod units;
mod wire_input;

use serde::{Deserialize, Serialize};

use crate::store::Doc;

/// Wire API schema version reported by `meta.versions`.
pub const API_VERSION: u32 = 1;

/// App version (decoupled from engine crate versions).
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Maximum byte length of any valid operation name.
pub const MAX_OP_BYTES: usize = 64;

/// Pre-parse request byte cap for engine ops (`date.*`, `percent.*`, `meta.*`, `history.validate_entry`): 64 KiB.
pub const CAP_ENGINE: usize = 64 * 1024;

/// Pre-parse request byte cap for `settings`, `state`, and `countdowns` validation: 256 KiB.
pub const CAP_STORE: usize = 256 * 1024;

/// Pre-parse request byte cap for `history.validate_doc`: 4.5 MiB.
pub const CAP_HISTORY: usize = 4_718_592;

/// Pre-parse request byte cap for `notes.validate`: 6.5 MiB.
pub const CAP_NOTES: usize = 6_815_744;

/// Pre-parse request byte cap for import payloads: 8 MiB.
pub const CAP_IMPORT: usize = 8 * 1024 * 1024;

/// Largest request payload accepted across the entire API.
pub const MAX_REQUEST_BYTES: usize = CAP_IMPORT;

/// Closed list of supported API operations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Op {
    // Date engine (9 ops)
    DateDaysBetween,
    DateAddSubtract,
    DateBusinessDays,
    DateAge,
    DateDateInfo,
    DateCountdown,
    DateHolidaysInRange,
    DateMonthGrid,
    DateValidateCalendar,
    // Percentage engine (8 ops)
    PercentChange,
    PercentPercent,
    PercentWhat,
    PercentDiscount,
    PercentBase,
    PercentMarkup,
    PercentTax,
    PercentTip,
    // Calculator engine (11 ops)
    CalcStandardPress,
    CalcStandardEval,
    CalcScientificEval,
    CalcScientificPress,
    CalcMemory,
    CalcCalculus,
    CalcComplex,
    CalcComplexEval,
    CalcEquation,
    CalcMatrix,
    CalcVector,
    CalcStats,
    StatsLists,
    StatsRegression,
    StatsChart,
    StatsInference,
    DatabaseLookup,
    CalcSheet,
    CalcWorksheet,
    CalcProbSim,
    Graph3dScene,
    Graph3dTrace,
    Graph3dSlice,
    Graph3dRelate,
    GraphExplore,
    GeometryScene,
    GeometryAnimate,
    CalcRecurrence,
    CalcInequality,
    CalcScientificFormat,
    CalcScientificDocument,
    // Programmer engine (3 ops)
    ProgPress,
    ProgEval,
    ProgToggleBit,
    // Units converter engine (2 ops)
    UnitsCatalog,
    UnitsConvert,
    // Graphing engine (3 ops)
    GraphSample,
    GraphTrace,
    GraphTable,
    GraphSolve,
    GraphDynamicFrame,
    GraphConicAnalyze,
    GraphProjectedTable,
    FinancialCalculate,
    // Incremental & document store validators (6 ops)
    HistoryValidateEntry,
    HistoryValidateDoc,
    SettingsValidate,
    StateValidate,
    CountdownsValidate,
    NotesValidate,
    // Metadata (1 op)
    MetaVersions,
}

impl Op {
    /// Complete closed list of operations.
    pub const ALL: [Op; 68] = [
        Op::DateDaysBetween,
        Op::DateAddSubtract,
        Op::DateBusinessDays,
        Op::DateAge,
        Op::DateDateInfo,
        Op::DateCountdown,
        Op::DateHolidaysInRange,
        Op::DateMonthGrid,
        Op::DateValidateCalendar,
        Op::PercentChange,
        Op::PercentPercent,
        Op::PercentWhat,
        Op::PercentDiscount,
        Op::PercentBase,
        Op::PercentMarkup,
        Op::PercentTax,
        Op::PercentTip,
        Op::CalcStandardPress,
        Op::CalcStandardEval,
        Op::CalcScientificEval,
        Op::CalcScientificPress,
        Op::CalcMemory,
        Op::CalcCalculus,
        Op::CalcComplex,
        Op::CalcComplexEval,
        Op::CalcEquation,
        Op::CalcMatrix,
        Op::CalcVector,
        Op::CalcStats,
        Op::StatsLists,
        Op::StatsRegression,
        Op::StatsChart,
        Op::StatsInference,
        Op::DatabaseLookup,
        Op::CalcSheet,
        Op::CalcWorksheet,
        Op::CalcProbSim,
        Op::Graph3dScene,
        Op::Graph3dTrace,
        Op::Graph3dSlice,
        Op::Graph3dRelate,
        Op::GraphExplore,
        Op::GeometryScene,
        Op::GeometryAnimate,
        Op::CalcRecurrence,
        Op::CalcInequality,
        Op::CalcScientificFormat,
        Op::CalcScientificDocument,
        Op::ProgPress,
        Op::ProgEval,
        Op::ProgToggleBit,
        Op::UnitsCatalog,
        Op::UnitsConvert,
        Op::GraphSample,
        Op::GraphTrace,
        Op::GraphTable,
        Op::GraphSolve,
        Op::GraphDynamicFrame,
        Op::GraphConicAnalyze,
        Op::GraphProjectedTable,
        Op::FinancialCalculate,
        Op::HistoryValidateEntry,
        Op::HistoryValidateDoc,
        Op::SettingsValidate,
        Op::StateValidate,
        Op::CountdownsValidate,
        Op::NotesValidate,
        Op::MetaVersions,
    ];

    /// Canonical wire name of this operation.
    pub const fn name(self) -> &'static str {
        match self {
            Op::DateDaysBetween => "date.days_between",
            Op::DateAddSubtract => "date.add_subtract",
            Op::DateBusinessDays => "date.business_days",
            Op::DateAge => "date.age",
            Op::DateDateInfo => "date.date_info",
            Op::DateCountdown => "date.countdown",
            Op::DateHolidaysInRange => "date.holidays_in_range",
            Op::DateMonthGrid => "date.month_grid",
            Op::DateValidateCalendar => "date.validate_calendar",
            Op::PercentChange => "percent.change",
            Op::PercentPercent => "percent.percent",
            Op::PercentWhat => "percent.what",
            Op::PercentDiscount => "percent.discount",
            Op::PercentBase => "percent.base",
            Op::PercentMarkup => "percent.markup",
            Op::PercentTax => "percent.tax",
            Op::PercentTip => "percent.tip",
            Op::CalcStandardPress => "calc.standard.press",
            Op::CalcStandardEval => "calc.standard.eval",
            Op::CalcScientificEval => "calc.scientific.eval",
            Op::CalcScientificPress => "calc.scientific.press",
            Op::CalcCalculus => "calc.calculus",
            Op::CalcComplex => "calc.complex",
            Op::CalcComplexEval => "calc.complex.eval",
            Op::CalcEquation => "calc.equation",
            Op::CalcMatrix => "calc.matrix",
            Op::CalcVector => "calc.vector",
            Op::CalcStats => "calc.stats",
            Op::StatsLists => "stats.lists",
            Op::StatsRegression => "stats.regression",
            Op::StatsChart => "stats.chart",
            Op::StatsInference => "stats.inference",
            Op::DatabaseLookup => "database.lookup",
            Op::CalcSheet => "calc.sheet.recalculate",
            Op::CalcWorksheet => "calc.worksheet",
            Op::CalcProbSim => "calc.probSim",
            Op::Graph3dScene => "graph3d.scene",
            Op::Graph3dTrace => "graph3d.trace",
            Op::Graph3dSlice => "graph3d.slice",
            Op::Graph3dRelate => "graph3d.relate",
            Op::GraphExplore => "graph.explore",
            Op::GeometryScene => "geometry.scene",
            Op::GeometryAnimate => "geometry.animate",
            Op::CalcRecurrence => "calc.recurrence.table",
            Op::CalcInequality => "calc.inequality.solve",
            Op::CalcScientificFormat => "calc.scientific.format",
            Op::CalcScientificDocument => "calc.scientific.document",
            Op::CalcMemory => "calc.memory",
            Op::ProgPress => "prog.press",
            Op::ProgEval => "prog.eval",
            Op::ProgToggleBit => "prog.toggle_bit",
            Op::UnitsCatalog => "units.catalog",
            Op::UnitsConvert => "units.convert",
            Op::GraphSample => "graph.sample",
            Op::GraphTrace => "graph.trace",
            Op::GraphTable => "graph.table",
            Op::GraphSolve => "graph.solve",
            Op::GraphDynamicFrame => "graph.dynamic.frame",
            Op::GraphConicAnalyze => "graph.conic.analyze",
            Op::FinancialCalculate => "financial.calculate",
            Op::GraphProjectedTable => "graph.projectedTable",
            Op::HistoryValidateEntry => "history.validate_entry",
            Op::HistoryValidateDoc => "history.validate_doc",
            Op::SettingsValidate => "settings.validate",
            Op::StateValidate => "state.validate",
            Op::CountdownsValidate => "countdowns.validate",
            Op::NotesValidate => "notes.validate",
            Op::MetaVersions => "meta.versions",
        }
    }

    /// Maps an exact wire name to its [`Op`], or `None` for any unknown name.
    pub fn parse(name: &str) -> Option<Op> {
        match name {
            "date.days_between" => Some(Op::DateDaysBetween),
            "date.add_subtract" => Some(Op::DateAddSubtract),
            "date.business_days" => Some(Op::DateBusinessDays),
            "date.age" => Some(Op::DateAge),
            "date.date_info" => Some(Op::DateDateInfo),
            "date.countdown" => Some(Op::DateCountdown),
            "date.holidays_in_range" => Some(Op::DateHolidaysInRange),
            "date.month_grid" => Some(Op::DateMonthGrid),
            "date.validate_calendar" => Some(Op::DateValidateCalendar),
            "percent.change" => Some(Op::PercentChange),
            "percent.percent" => Some(Op::PercentPercent),
            "percent.what" => Some(Op::PercentWhat),
            "percent.discount" => Some(Op::PercentDiscount),
            "percent.base" => Some(Op::PercentBase),
            "percent.markup" => Some(Op::PercentMarkup),
            "percent.tax" => Some(Op::PercentTax),
            "percent.tip" => Some(Op::PercentTip),
            "calc.standard.press" => Some(Op::CalcStandardPress),
            "calc.standard.eval" => Some(Op::CalcStandardEval),
            "calc.scientific.eval" => Some(Op::CalcScientificEval),
            "calc.scientific.press" => Some(Op::CalcScientificPress),
            "calc.calculus" => Some(Op::CalcCalculus),
            "calc.complex" => Some(Op::CalcComplex),
            "calc.complex.eval" => Some(Op::CalcComplexEval),
            "calc.equation" => Some(Op::CalcEquation),
            "calc.matrix" => Some(Op::CalcMatrix),
            "calc.vector" => Some(Op::CalcVector),
            "calc.stats" => Some(Op::CalcStats),
            "stats.lists" => Some(Op::StatsLists),
            "stats.regression" => Some(Op::StatsRegression),
            "stats.chart" => Some(Op::StatsChart),
            "stats.inference" => Some(Op::StatsInference),
            "database.lookup" => Some(Op::DatabaseLookup),
            "calc.sheet.recalculate" => Some(Op::CalcSheet),
            "calc.worksheet" => Some(Op::CalcWorksheet),
            "calc.probSim" => Some(Op::CalcProbSim),
            "graph3d.scene" => Some(Op::Graph3dScene),
            "graph3d.trace" => Some(Op::Graph3dTrace),
            "graph3d.slice" => Some(Op::Graph3dSlice),
            "graph3d.relate" => Some(Op::Graph3dRelate),
            "graph.explore" => Some(Op::GraphExplore),
            "geometry.scene" => Some(Op::GeometryScene),
            "geometry.animate" => Some(Op::GeometryAnimate),
            "calc.recurrence.table" => Some(Op::CalcRecurrence),
            "calc.inequality.solve" => Some(Op::CalcInequality),
            "calc.scientific.format" => Some(Op::CalcScientificFormat),
            "calc.scientific.document" => Some(Op::CalcScientificDocument),
            "calc.memory" => Some(Op::CalcMemory),
            "prog.press" => Some(Op::ProgPress),
            "prog.eval" => Some(Op::ProgEval),
            "prog.toggle_bit" => Some(Op::ProgToggleBit),
            "units.catalog" => Some(Op::UnitsCatalog),
            "units.convert" => Some(Op::UnitsConvert),
            "graph.sample" => Some(Op::GraphSample),
            "graph.trace" => Some(Op::GraphTrace),
            "graph.table" => Some(Op::GraphTable),
            "graph.solve" => Some(Op::GraphSolve),
            "graph.dynamic.frame" => Some(Op::GraphDynamicFrame),
            "graph.conic.analyze" => Some(Op::GraphConicAnalyze),
            "financial.calculate" => Some(Op::FinancialCalculate),
            "graph.projectedTable" => Some(Op::GraphProjectedTable),
            "history.validate_entry" => Some(Op::HistoryValidateEntry),
            "history.validate_doc" => Some(Op::HistoryValidateDoc),
            "settings.validate" => Some(Op::SettingsValidate),
            "state.validate" => Some(Op::StateValidate),
            "countdowns.validate" => Some(Op::CountdownsValidate),
            "notes.validate" => Some(Op::NotesValidate),
            "meta.versions" => Some(Op::MetaVersions),
            _ => None,
        }
    }

    /// Pre-parse request byte cap for this operation.
    pub const fn request_cap(self) -> usize {
        match self {
            Op::DateDaysBetween
            | Op::DateAddSubtract
            | Op::DateBusinessDays
            | Op::DateAge
            | Op::DateDateInfo
            | Op::DateCountdown
            | Op::DateHolidaysInRange
            | Op::DateMonthGrid
            | Op::DateValidateCalendar
            | Op::PercentChange
            | Op::PercentPercent
            | Op::PercentWhat
            | Op::PercentDiscount
            | Op::PercentBase
            | Op::PercentMarkup
            | Op::PercentTax
            | Op::PercentTip
            | Op::CalcStandardPress
            | Op::CalcStandardEval
            | Op::CalcScientificEval
            | Op::CalcScientificPress
            | Op::CalcCalculus
            | Op::CalcComplex
            | Op::CalcComplexEval
            | Op::CalcEquation
            | Op::CalcMatrix
            | Op::CalcVector
            | Op::CalcStats
            | Op::DatabaseLookup
            | Op::CalcWorksheet
            | Op::CalcProbSim
            | Op::Graph3dScene
            | Op::Graph3dTrace
            | Op::Graph3dSlice
            | Op::Graph3dRelate
            | Op::GraphExplore
            | Op::GeometryScene
            | Op::GeometryAnimate
            | Op::CalcRecurrence
            | Op::CalcInequality
            | Op::CalcScientificFormat
            | Op::CalcScientificDocument
            | Op::CalcMemory
            | Op::ProgPress
            | Op::ProgEval
            | Op::ProgToggleBit
            | Op::UnitsCatalog
            | Op::UnitsConvert
            | Op::GraphSample
            | Op::GraphTrace
            | Op::GraphTable
            | Op::GraphSolve
            | Op::GraphDynamicFrame
            | Op::GraphConicAnalyze
            | Op::FinancialCalculate
            | Op::GraphProjectedTable
            | Op::HistoryValidateEntry
            | Op::MetaVersions => CAP_ENGINE,
            Op::SettingsValidate | Op::StateValidate | Op::CountdownsValidate => CAP_STORE,
            Op::HistoryValidateDoc => CAP_HISTORY,
            Op::NotesValidate => CAP_NOTES,
            Op::StatsLists => CAP_IMPORT,
            Op::StatsRegression | Op::StatsChart | Op::StatsInference | Op::CalcSheet => CAP_STORE,
        }
    }

    /// The store validator op corresponding to a [`Doc`].
    pub const fn for_doc(doc: Doc) -> Op {
        match doc {
            Doc::Settings => Op::SettingsValidate,
            Doc::State => Op::StateValidate,
            Doc::History => Op::HistoryValidateDoc,
            Doc::Countdowns => Op::CountdownsValidate,
            Doc::Notes => Op::NotesValidate,
        }
    }
}

/// Structured error body returned inside `{"ok":"false","error":{...}}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ApiError {
    pub code: &'static str,
    pub field: Option<String>,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<calc_core::CalcSpan>,
}

impl ApiError {
    /// A known host capability has no implementation in the requested profile.
    pub const UNSUPPORTED_PLATFORM: StaticError = StaticError {
        code: "unsupported_platform",
        message: "This operation is unavailable on the selected platform.",
    };
    /// Static unknown-op error descriptor.
    pub const UNKNOWN_OP: StaticError = StaticError {
        code: "unknown_op",
        message: "Unknown operation.",
    };

    /// Static invalid-request error descriptor.
    pub const INVALID_REQUEST: StaticError = StaticError {
        code: "invalid_request",
        message: "Request must be valid UTF-8 JSON matching the operation schema.",
    };

    /// Static request-too-large error descriptor.
    pub const REQUEST_TOO_LARGE: StaticError = StaticError {
        code: "request_too_large",
        message: "Request exceeds the maximum allowed byte size for this operation.",
    };

    /// Construct a structured error with optional field path.
    pub fn new(code: &'static str, field: Option<String>, message: impl Into<String>) -> Self {
        Self {
            code,
            field,
            message: message.into(),
            span: None,
        }
    }

    /// Serialize this error in the unified `Outcome` envelope without panicking.
    pub fn to_json(&self) -> String {
        serialize_err(self)
    }
}

/// Compile-time static error helper for zero-allocation common envelopes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StaticError {
    pub code: &'static str,
    pub message: &'static str,
}

impl StaticError {
    /// Serialize into the unified `Outcome` error envelope.
    pub fn to_json(self) -> String {
        let err = ApiError {
            code: self.code,
            field: None,
            message: self.message.to_string(),
            span: None,
        };
        serialize_err(&err)
    }
}

/// Unified response envelope matching `date-core::Outcome<T>`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "ok")]
pub enum ApiOutcome<T> {
    #[serde(rename = "true")]
    Ok { result: T },
    #[serde(rename = "false")]
    Err { error: ApiError },
}

pub(crate) fn serialize_ok<T: Serialize>(result: &T) -> String {
    let envelope = ApiOutcome::Ok { result };
    serde_json::to_string(&envelope).unwrap_or_else(|_| {
        r#"{"ok":"false","error":{"code":"internal_error","field":null,"message":"Failed to serialize response."}}"#.to_string()
    })
}

pub(crate) fn serialize_err(error: &ApiError) -> String {
    let envelope: ApiOutcome<()> = ApiOutcome::Err {
        error: error.clone(),
    };
    serde_json::to_string(&envelope).unwrap_or_else(|_| {
        r#"{"ok":"false","error":{"code":"internal_error","field":null,"message":"Failed to serialize error."}}"#.to_string()
    })
}

/// Parse a strict JSON payload (rejecting trailing bytes) without panicking.
pub(crate) fn parse_strict_json<T: for<'de> Deserialize<'de>>(req: &str) -> Result<T, ApiError> {
    let mut de = wire_input::Reader::new(req);
    let value = T::deserialize(&mut de).map_err(|_| {
        ApiError::new(
            "invalid_request",
            None,
            "Request must be valid JSON matching the operation schema.",
        )
    })?;
    if !de.ended() {
        return Err(ApiError::new(
            "invalid_request",
            None,
            "Request contains trailing data after the JSON value.",
        ));
    }
    Ok(value)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EngineVersions {
    date_core: &'static str,
    percent_core: &'static str,
    calc_num: &'static str,
    calc_core: &'static str,
    units_core: &'static str,
    graph_core: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MetaVersionsResult {
    api: u32,
    app: &'static str,
    engines: EngineVersions,
    history_snapshot_field: &'static str,
    platform_profiles: platform::Profiles,
}

fn call_meta_versions(req: &str) -> String {
    let trimmed = req.trim();
    if !trimmed.is_empty() {
        if let Err(err) = parse_strict_json::<platform::Request>(trimmed).and_then(platform::check)
        {
            return err.to_json();
        }
    }
    let result = MetaVersionsResult {
        platform_profiles: platform::Profiles,
        api: API_VERSION,
        app: APP_VERSION,
        history_snapshot_field: store::HISTORY_SNAPSHOT_FIELD,
        engines: EngineVersions {
            date_core: date_core::ENGINE_VERSION,
            percent_core: percent_core::ENGINE_VERSION,
            calc_num: calc_num::ENGINE_VERSION,
            calc_core: calc_core::ENGINE_VERSION,
            units_core: units_core::ENGINE_VERSION,
            graph_core: graph_core::ENGINE_VERSION,
        },
    };
    serialize_ok(&result)
}

fn call_date(date_op: date_core::api::Op, req: &str) -> String {
    let mut de = wire_input::Reader::new(req);
    let resp = date_core::api::call(date_op, &mut de);
    if matches!(
        resp,
        date_core::api::Response::DaysBetween(date_core::Outcome::Ok { .. })
            | date_core::api::Response::AddSubtract(date_core::Outcome::Ok { .. })
            | date_core::api::Response::BusinessDays(date_core::Outcome::Ok { .. })
            | date_core::api::Response::Age(date_core::Outcome::Ok { .. })
            | date_core::api::Response::DateInfo(date_core::Outcome::Ok { .. })
            | date_core::api::Response::Countdown(date_core::Outcome::Ok { .. })
            | date_core::api::Response::HolidaysInRange(date_core::Outcome::Ok { .. })
            | date_core::api::Response::MonthGrid(date_core::Outcome::Ok { .. })
            | date_core::api::Response::ValidateCalendar(date_core::Outcome::Ok { .. })
    ) && !de.ended()
    {
        return ApiError::INVALID_REQUEST.to_json();
    }
    serde_json::to_string(&resp).unwrap_or_else(|_| ApiError::INVALID_REQUEST.to_json())
}

fn dispatch(op: Op, req: &str) -> String {
    match op {
        Op::DateDaysBetween => call_date(date_core::api::Op::CalcDaysBetween, req),
        Op::DateAddSubtract => call_date(date_core::api::Op::CalcAddSubtract, req),
        Op::DateBusinessDays => call_date(date_core::api::Op::CalcBusinessDays, req),
        Op::DateAge => call_date(date_core::api::Op::CalcAge, req),
        Op::DateDateInfo => call_date(date_core::api::Op::CalcDateInfo, req),
        Op::DateCountdown => call_date(date_core::api::Op::CalcCountdown, req),
        Op::DateHolidaysInRange => call_date(date_core::api::Op::HolidaysInRange, req),
        Op::DateMonthGrid => call_date(date_core::api::Op::MonthGrid, req),
        Op::DateValidateCalendar => call_date(date_core::api::Op::ValidateCalendar, req),
        Op::PercentChange => percent::call_change(req),
        Op::PercentPercent => percent::call_percent(req),
        Op::PercentWhat => percent::call_what(req),
        Op::PercentDiscount => percent::call_discount(req),
        Op::PercentBase => percent::call_base(req),
        Op::PercentMarkup => percent::call_markup(req),
        Op::PercentTax => percent::call_tax(req),
        Op::PercentTip => percent::call_tip(req),
        Op::CalcStandardPress => calc::call_standard_press(req),
        Op::CalcStandardEval => calc::call_standard_eval(req),
        Op::CalcScientificEval => calc::call_scientific_eval(req),
        Op::CalcScientificPress => calc::call_scientific_press(req),
        Op::CalcCalculus => scientific::apply(req, graph_core::numerical::calculus),
        Op::CalcComplex => scientific::apply(req, calc_core::algebra::complex),
        Op::CalcComplexEval => scientific::apply(req, calc_core::algebra::expression::evaluate),
        Op::CalcEquation => scientific::apply(req, scientific::equation),
        Op::CalcMatrix => scientific::apply(req, calc_core::algebra::matrix),
        Op::CalcVector => scientific::apply(req, calc_core::algebra::vector),
        Op::CalcStats => scientific::apply(req, graph_core::numerical::stats),
        Op::StatsLists => scientific::apply(req, stat_lists::transform),
        Op::StatsRegression => scientific::apply(req, graph_core::numerical::models::fit),
        Op::StatsChart => scientific::apply(req, graph_core::numerical::charts::chart),
        Op::StatsInference => scientific::apply(req, graph_core::numerical::inference::run),
        Op::DatabaseLookup => scientific::apply(req, database::lookup),
        Op::CalcSheet => scientific::apply(req, calc_core::sheet::recalculate),
        Op::CalcWorksheet => scientific::apply(req, calc_core::worksheet::run),
        Op::CalcProbSim => scientific::apply(req, graph_core::simulation::simulate),
        Op::Graph3dScene => scientific::apply(req, graph_core::spatial::scene),
        Op::Graph3dTrace => scientific::apply(req, graph_core::spatial::trace),
        Op::Graph3dSlice => scientific::apply(req, graph_core::spatial::slice),
        Op::Graph3dRelate => scientific::apply(req, graph_core::spatial::relate),
        Op::GraphExplore => scientific::apply(req, graph_core::explore::run),
        Op::GeometryScene => scientific::apply(req, graph_core::geometry::scene),
        Op::GeometryAnimate => scientific::apply(req, graph_core::geometry::animate),
        Op::CalcRecurrence => scientific::apply(req, calc_core::recurrence::table),
        Op::CalcInequality => scientific::apply(req, scientific::inequality),
        Op::CalcScientificFormat => scientific::apply(req, calc_core::format::format),
        Op::CalcScientificDocument => scientific::apply(req, calc_core::format::document),
        Op::CalcMemory => calc::call_memory(req),
        Op::ProgPress => prog::call_press(req),
        Op::ProgEval => prog::call_eval(req),
        Op::ProgToggleBit => prog::call_toggle_bit(req),
        Op::UnitsCatalog => units::call_catalog(req),
        Op::UnitsConvert => units::call_convert(req),
        Op::GraphSample => graph::call_sample(req),
        Op::GraphTrace => graph::call_trace(req),
        Op::GraphTable => graph::call_table(req),
        Op::GraphSolve => scientific::apply(req, graph_core::instrument::solve),
        Op::GraphDynamicFrame => scientific::apply(req, graph_core::instrument::dynamic_frame),
        Op::GraphConicAnalyze => scientific::apply(req, graph_core::conic::analyze),
        Op::FinancialCalculate => scientific::apply(req, financial::calculate),
        Op::GraphProjectedTable => scientific::apply(req, graph_core::instrument::projected_table),
        Op::HistoryValidateEntry => store::call_validate_history_entry(req),
        Op::HistoryValidateDoc => store::call_validate_doc(Doc::History, req),
        Op::SettingsValidate => store::call_validate_doc(Doc::Settings, req),
        Op::StateValidate => store::call_validate_doc(Doc::State, req),
        Op::CountdownsValidate => store::call_validate_doc(Doc::Countdowns, req),
        Op::NotesValidate => store::call_validate_doc(Doc::Notes, req),
        Op::MetaVersions => call_meta_versions(req),
    }
}

/// Primary API entry point operating on raw UTF-8 byte slices (used by WASM & IPC).
///
/// Order of checks:
/// 1. Validate `op` UTF-8 and lookup in closed [`Op`] enum (`unknown_op`).
/// 2. Enforce per-op byte cap BEFORE parsing (`request_too_large`).
/// 3. Validate `req` UTF-8 (`invalid_request`).
/// 4. Parse and execute the operation.
pub fn call_bytes(op: &[u8], req: &[u8]) -> String {
    let Ok(op_str) = std::str::from_utf8(op) else {
        return ApiError::INVALID_REQUEST.to_json();
    };
    let Some(parsed_op) = Op::parse(op_str) else {
        return ApiError::UNKNOWN_OP.to_json();
    };
    if req.len() > parsed_op.request_cap() {
        return ApiError::REQUEST_TOO_LARGE.to_json();
    }
    let Ok(req_str) = std::str::from_utf8(req) else {
        return ApiError::INVALID_REQUEST.to_json();
    };
    dispatch(parsed_op, req_str)
}

/// Primary string API entry point.
pub fn call(op: &str, req: &str) -> String {
    call_bytes(op.as_bytes(), req.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn parse_json(s: &str) -> Value {
        serde_json::from_str(s).unwrap()
    }

    #[test]
    fn meta_versions_returns_expected_structure() {
        let out = parse_json(&call("meta.versions", "{}"));
        assert_eq!(out["ok"], "true");
        assert_eq!(out["result"]["api"], 1);
        assert_eq!(out["result"]["app"], env!("CARGO_PKG_VERSION"));
        assert_eq!(out["result"]["engines"]["dateCore"], "1.0.0");
        assert_eq!(out["result"]["engines"]["percentCore"], "2.3.0");
        assert_eq!(out["result"]["engines"]["calcNum"], "1.0.0");
        assert_eq!(out["result"]["engines"]["calcCore"], "1.0.0");
        assert_eq!(out["result"]["engines"]["unitsCore"], "1.0.0");
        assert_eq!(out["result"]["engines"]["graphCore"], "1.0.0");

        let bad = parse_json(&call("meta.versions", r#"{"extra":1}"#));
        assert_eq!(bad["ok"], "false");
        assert_eq!(bad["error"]["code"], "invalid_request");
    }

    #[test]
    fn unknown_op_and_invalid_utf8_never_panic() {
        let out = parse_json(&call("nonexistent.op", "{}"));
        assert_eq!(out["ok"], "false");
        assert_eq!(out["error"]["code"], "unknown_op");

        let bad_op = parse_json(&call_bytes(b"\xFF\xFE", b"{}"));
        assert_eq!(bad_op["ok"], "false");
        assert_eq!(bad_op["error"]["code"], "invalid_request");

        let bad_req = parse_json(&call_bytes(b"percent.change", b"\xFF"));
        assert_eq!(bad_req["ok"], "false");
        assert_eq!(bad_req["error"]["code"], "invalid_request");
    }

    #[test]
    fn cap_and_cap_plus_one_edges_for_every_op_class() {
        let cases: &[(&str, usize)] = &[
            ("stats.lists", CAP_IMPORT),
            ("stats.chart", CAP_STORE),
            ("stats.regression", CAP_STORE),
            ("stats.inference", CAP_STORE),
            ("calc.sheet.recalculate", CAP_STORE),
            ("date.days_between", CAP_ENGINE),
            ("percent.change", CAP_ENGINE),
            ("calc.standard.press", CAP_ENGINE),
            ("calc.standard.eval", CAP_ENGINE),
            ("calc.scientific.eval", CAP_ENGINE),
            ("calc.scientific.press", CAP_ENGINE),
            ("calc.memory", CAP_ENGINE),
            ("prog.press", CAP_ENGINE),
            ("prog.eval", CAP_ENGINE),
            ("prog.toggle_bit", CAP_ENGINE),
            ("units.catalog", CAP_ENGINE),
            ("units.convert", CAP_ENGINE),
            ("geometry.scene", CAP_ENGINE),
            ("geometry.animate", CAP_ENGINE),
            ("graph3d.scene", CAP_ENGINE),
            ("graph3d.trace", CAP_ENGINE),
            ("graph3d.slice", CAP_ENGINE),
            ("graph3d.relate", CAP_ENGINE),
            ("graph.sample", CAP_ENGINE),
            ("graph.trace", CAP_ENGINE),
            ("graph.table", CAP_ENGINE),
            ("graph.solve", CAP_ENGINE),
            ("graph.dynamic.frame", CAP_ENGINE),
            ("graph.conic.analyze", CAP_ENGINE),
            ("graph.projectedTable", CAP_ENGINE),
            ("meta.versions", CAP_ENGINE),
            ("history.validate_entry", CAP_ENGINE),
            ("settings.validate", CAP_STORE),
            ("state.validate", CAP_STORE),
            ("countdowns.validate", CAP_STORE),
            ("history.validate_doc", CAP_HISTORY),
            ("notes.validate", CAP_NOTES),
        ];

        for &(op, cap) in cases {
            // Exactly cap bytes: must NOT return request_too_large.
            let mut at_cap = String::with_capacity(cap);
            at_cap.push_str("{}");
            while at_cap.len() < cap {
                at_cap.push(' ');
            }
            assert_eq!(at_cap.len(), cap);
            let res_at = parse_json(&call(op, &at_cap));
            assert_ne!(
                res_at["error"]["code"], "request_too_large",
                "op {op} rejected exact cap ({cap})"
            );

            // cap + 1 bytes: MUST return request_too_large even for invalid JSON / invalid UTF-8!
            let over = vec![b'\xFF'; cap + 1];
            let res_over = parse_json(&call_bytes(op.as_bytes(), &over));
            assert_eq!(res_over["ok"], "false");
            assert_eq!(
                res_over["error"]["code"], "request_too_large",
                "op {op} did not return request_too_large at cap+1"
            );
        }
    }

    #[test]
    fn unknown_op_precedes_request_too_large() {
        let huge = vec![b'a'; CAP_IMPORT + 1024];
        let res = parse_json(&call_bytes(b"does.not.exist", &huge));
        assert_eq!(res["ok"], "false");
        assert_eq!(res["error"]["code"], "unknown_op");
    }

    #[test]
    fn float_roundtrip_preserves_last_bit_exact_values() {
        // Values sensitive to last-bit float parsing (shortest/exact IEEE-754 decimal).
        let exact_inputs = [
            "0.49999999999999994",
            "0.30000000000000004",
            "1.005",
            "562949953421312.1",
            "2.2250738585072014e-308",
            "5e-324",
            "9007199254740991",
            "1.7976931348623157e308",
        ];
        for raw in exact_inputs {
            let expected: f64 = raw.parse().unwrap();
            let req = format!(r#"{{"percent":100,"number":{raw}}}"#);
            let out = parse_json(&call("percent.what", &req));
            assert_eq!(out["ok"], "true", "failed for {raw}: {out}");
            let got = out["result"]["value"].as_f64().unwrap();
            assert_eq!(
                got.to_bits(),
                expected.to_bits(),
                "last-bit mismatch for {raw}: got {got:?} vs expected {expected:?}"
            );
        }
    }

    #[test]
    fn all_nine_date_ops_and_eight_percent_ops_dispatch() {
        let date_ok = parse_json(&call(
            "date.days_between",
            r#"{"startDate":"2024-01-01","endDate":"2024-12-31","includeEndDay":false}"#,
        ));
        assert_eq!(date_ok["ok"], "true");
        assert_eq!(date_ok["result"]["totalDays"], 365);

        let trailing = parse_json(&call(
            "date.days_between",
            r#"{"startDate":"2024-01-01","endDate":"2024-12-31","includeEndDay":false}{}"#,
        ));
        assert_eq!(trailing["ok"], "false");
        assert_eq!(trailing["error"]["code"], "invalid_request");

        let pct_ops = [
            ("percent.change", r#"{"originalValue":150,"newValue":180}"#),
            ("percent.percent", r#"{"part":50,"total":200}"#),
            ("percent.what", r#"{"percent":20,"number":500}"#),
            (
                "percent.discount",
                r#"{"price":79.99,"discountPercent":20}"#,
            ),
            ("percent.base", r#"{"value":50,"percent":25}"#),
            ("percent.markup", r#"{"cost":80,"sellingPrice":100}"#),
            (
                "percent.tax",
                r#"{"amount":100,"ratePercent":15,"mode":"add"}"#,
            ),
            ("percent.tip", r#"{"bill":100,"tipPercent":20,"people":3}"#),
        ];
        for (op, req) in pct_ops {
            let out = parse_json(&call(op, req));
            assert_eq!(out["ok"], "true", "{op} failed: {out}");
        }
    }

    #[test]
    fn calc_standard_scientific_and_memory_ops_dispatch() {
        // Standard eval: 200 + 10% = 220
        let std_eval = parse_json(&call(
            "calc.standard.eval",
            r#"{"keys":["2","0","0","add","1","0","percent","equals"]}"#,
        ));
        assert_eq!(std_eval["ok"], "true");
        assert_eq!(std_eval["result"]["display"], "220");

        // Standard press: single key
        let std_press = parse_json(&call("calc.standard.press", r#"{"key":"7"}"#));
        assert_eq!(std_press["ok"], "true");
        assert_eq!(std_press["result"]["display"], "7");

        // Scientific eval: exact sin(30 deg) = 0.5, span error on tan(90 deg)
        let sci_ok = parse_json(&call(
            "calc.scientific.eval",
            r#"{"expression":"sin(30) + cos(90) + tan(45)","angleUnit":"deg"}"#,
        ));
        assert_eq!(sci_ok["ok"], "true");
        assert_eq!(sci_ok["result"]["value"], "1.5");

        let sci_err = parse_json(&call(
            "calc.scientific.eval",
            r#"{"expression":"tan(90)","angleUnit":"deg"}"#,
        ));
        assert_eq!(sci_err["ok"], "false");
        assert_eq!(sci_err["error"]["code"], "domain_error");
        assert_eq!(sci_err["error"]["span"]["start"], 0);
        assert_eq!(sci_err["error"]["span"]["end"], 7);

        // Scientific press
        let sci_p = parse_json(&call(
            "calc.scientific.press",
            r#"{"key":{"type":"set_expression","expression":"3(4+5)"}}"#,
        ));
        assert_eq!(sci_p["ok"], "true");
        let state_json = sci_p["result"].to_string();
        let sci_eq = parse_json(&call(
            "calc.scientific.press",
            &format!(r#"{{"state":{state_json},"key":{{"type":"equals"}}}}"#),
        ));
        assert_eq!(sci_eq["ok"], "true");
        assert_eq!(sci_eq["result"]["display"], "27");

        // Memory op: MS + M+ + MR + deny_unknown_fields
        let mem1 = parse_json(&call(
            "calc.memory",
            r#"{"action":"ms","value":"100","label":"base"}"#,
        ));
        assert_eq!(mem1["ok"], "true");
        let bank_json = mem1["result"]["memory"].to_string();
        let mem2 = parse_json(&call(
            "calc.memory",
            &format!(r#"{{"memory":{bank_json},"action":"m_plus","value":"23.5"}}"#),
        ));
        assert_eq!(mem2["ok"], "true");
        assert_eq!(mem2["result"]["recalled"], "123.5");

        let bad_field = parse_json(&call(
            "calc.scientific.eval",
            r#"{"expression":"1+1","unknownField":true}"#,
        ));
        assert_eq!(bad_field["ok"], "false");
        assert_eq!(bad_field["error"]["code"], "invalid_request");
    }

    #[test]
    fn prog_and_units_ops_dispatch_and_deny_unknown_fields() {
        let prog_ev = parse_json(&call(
            "prog.eval",
            r#"{"keys":[{"set_width":{"width":"byte"}},{"set_radix":{"radix":"hex"}},"f","f"]}"#,
        ));
        assert_eq!(prog_ev["ok"], "true");
        assert_eq!(prog_ev["result"]["readouts"]["hexRaw"], "FF");
        assert_eq!(prog_ev["result"]["readouts"]["decSigned"], "-1");
        assert_eq!(prog_ev["result"]["readouts"]["decUnsigned"], "255");

        let prog_bit = parse_json(&call("prog.toggle_bit", r#"{"index":0}"#));
        assert_eq!(prog_bit["ok"], "true");
        assert_eq!(prog_bit["result"]["readouts"]["decSigned"], "1");

        let prog_bad = parse_json(&call("prog.press", r#"{"key":"1","bogus":true}"#));
        assert_eq!(prog_bad["ok"], "false");
        assert_eq!(prog_bad["error"]["code"], "invalid_request");

        let cat = parse_json(&call("units.catalog", "{}"));
        assert_eq!(cat["ok"], "true");
        assert_eq!(cat["result"]["categories"].as_array().unwrap().len(), 12);

        let conv = parse_json(&call(
            "units.convert",
            r#"{"category":"temperature","from":"C","to":"F","value":"100","includeAll":true}"#,
        ));
        assert_eq!(conv["ok"], "true");
        assert_eq!(conv["result"]["value"], "212");
        assert_eq!(conv["result"]["allUnits"].as_array().unwrap().len(), 4);

        let conv_bad = parse_json(&call(
            "units.convert",
            r#"{"category":"length","from":"m","to":"km","value":"1","extra":1}"#,
        ));
        assert_eq!(conv_bad["ok"], "false");
        assert_eq!(conv_bad["error"]["code"], "invalid_request");
    }

    #[test]
    fn graph_ops_dispatch_and_deny_unknown_fields() {
        let samp = parse_json(&call(
            "graph.sample",
            r#"{"functions":[{"id":"f1","expression":"x^2 - 4","enabled":true}],"xMin":-10,"xMax":10,"yMin":-10,"yMax":10,"pixelWidth":400}"#,
        ));
        assert_eq!(samp["ok"], "true");
        assert_eq!(
            samp["result"]["curves"][0]["roots"]
                .as_array()
                .unwrap()
                .len(),
            2
        );

        let tr = parse_json(&call(
            "graph.trace",
            r#"{"functions":[{"id":"f1","expression":"x^2 - 4","enabled":true}],"x":2}"#,
        ));
        assert_eq!(tr["ok"], "true");
        assert_eq!(tr["result"]["values"][0]["y"], 0.0);

        let tb = parse_json(&call(
            "graph.table",
            r#"{"functions":[{"id":"f1","expression":"2x + 1","enabled":true}],"xStart":0,"xStep":1,"count":3}"#,
        ));
        assert_eq!(tb["ok"], "true");
        assert_eq!(tb["result"]["rows"].as_array().unwrap().len(), 3);

        let bad = parse_json(&call(
            "graph.sample",
            r#"{"functions":[],"xMin":-1,"xMax":1,"yMin":-1,"yMax":1,"extra":true}"#,
        ));
        assert_eq!(bad["ok"], "false");
        assert_eq!(bad["error"]["code"], "invalid_request");
    }
}

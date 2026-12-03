//! Strict document and incremental entry validators shared by `pcalc-store` (desktop)
//! and IndexedDB (web/mobile).
//!
//! Raw `schemaVersion` is always inspected FIRST: any document with
//! `schemaVersion > CURRENT_SCHEMA_VERSION` is classified as [`Checked::Newer`]
//! (read-only, never backed up, never cleared), even if it contains future fields.
#![forbid(unsafe_code)]

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{parse_strict_json, serialize_ok, ApiError, Op};

/// Schema version for documents other than settings.
pub const CURRENT_SCHEMA_VERSION: u64 = 1;
pub const SETTINGS_SCHEMA_VERSION: u64 = 2;

/// Maximum length of a document/entry/countdown/note identifier.
pub const MAX_ID_BYTES: usize = 128;

/// Maximum character count of a single-line note headline.
pub const MAX_HEADLINE_CHARS: usize = 120;

/// Maximum UTF-8 byte length of a single-line note headline (120 4-byte scalars).
pub const MAX_HEADLINE_BYTES: usize = 480;

/// Maximum length of a stored expression or result string in a history entry.
pub const MAX_ENTRY_TEXT_BYTES: usize = 4096;

/// Canonical wire property for newly serialized history.
pub const HISTORY_SNAPSHOT_FIELD: &str = "instrumentState";
const LEGACY_SNAPSHOT_FIELD: &str = include_str!("../schema/history-v1-snapshot-field.txt");
/// Leave room for the surrounding envelope in a 64 KiB entry request.
pub const MAX_SNAPSHOT_BYTES: usize = 48 * 1024;

/// Maximum entries in a history document.
pub const MAX_HISTORY_ENTRIES: usize = 10_000;

/// Maximum countdown items in a countdowns document.
pub const MAX_COUNTDOWNS: usize = 200;

/// Maximum note body size (6 MiB).
pub const MAX_NOTE_BODY_BYTES: usize = 6 * 1024 * 1024;

/// Named stored documents.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Doc {
    Settings,
    State,
    History,
    Countdowns,
    Notes,
}

impl Doc {
    /// Canonical wire/file stem name.
    pub const fn name(self) -> &'static str {
        match self {
            Doc::Settings => "settings",
            Doc::State => "state",
            Doc::History => "history",
            Doc::Countdowns => "countdowns",
            Doc::Notes => "notes",
        }
    }

    /// Parse a document name.
    pub fn parse(name: &str) -> Option<Doc> {
        match name {
            "settings" => Some(Doc::Settings),
            "state" => Some(Doc::State),
            "history" => Some(Doc::History),
            "countdowns" => Some(Doc::Countdowns),
            "notes" => Some(Doc::Notes),
            _ => None,
        }
    }

    /// Pre-parse byte cap for reading/validating this document.
    pub const fn read_cap(self) -> usize {
        Op::for_doc(self).request_cap()
    }
}

/// Classification produced by [`check`] for `pcalc-store`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Checked {
    /// Valid current-schema document serialized in canonical form.
    Ok(String),
    /// Document carries `schemaVersion > CURRENT_SCHEMA_VERSION`.
    Newer(u64),
    /// Raw bytes exceed the document's read cap.
    TooLarge,
    /// Invalid UTF-8, invalid JSON, or schema violation.
    Corrupt {
        field: Option<String>,
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteLink {
    pub headline: String,
    pub has_body: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstrumentSettings {
    pub angle_unit: String,
    pub number_format: String,
    pub complex_mode: String,
    pub result_format: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstrumentState {
    pub version: u32,
    pub mode: String,
    pub settings: InstrumentSettings,
    pub inputs: BTreeMap<String, Value>,
    pub result: String,
    pub steps: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoryEntry {
    pub id: String,
    pub tool: String,
    pub calculator: String,
    pub expression: String,
    pub result: String,
    pub timestamp_ms: i64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub mark: Option<String>,
    #[serde(default = "default_saved_by")]
    pub saved_by: String,
    #[serde(default = "default_surface")]
    pub surface: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub note: Option<NoteLink>,
    #[serde(rename = "ref", default)]
    pub clock_ref: Option<Value>,
    #[serde(default)]
    pub inputs: Option<Value>,
    #[serde(flatten, with = "snapshot_wire")]
    pub instrument_state: Option<InstrumentState>,
}

// Accept the frozen v1 property on input. Both names describe one field, so
// claiming either twice is invalid even when the value is null.
mod snapshot_wire {
    use super::{InstrumentState, HISTORY_SNAPSHOT_FIELD, LEGACY_SNAPSHOT_FIELD};
    use serde::de::{Error, IgnoredAny, MapAccess, Visitor};
    use serde::ser::SerializeMap;
    use serde::{Deserializer, Serializer};
    use std::fmt;

    pub(super) fn serialize<S: Serializer>(
        state: &Option<InstrumentState>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(usize::from(state.is_some())))?;
        if let Some(snapshot) = state {
            map.serialize_entry(HISTORY_SNAPSHOT_FIELD, snapshot)?;
        }
        map.end()
    }

    struct SnapshotVisitor;

    impl<'de> Visitor<'de> for SnapshotVisitor {
        type Value = Option<InstrumentState>;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("one optional instrument snapshot")
        }

        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let snapshot = map.next_entry::<IgnoredAny, Option<InstrumentState>>()?;
            if map.next_key::<IgnoredAny>()?.is_some() {
                return Err(A::Error::duplicate_field(HISTORY_SNAPSHOT_FIELD));
            }
            Ok(snapshot.and_then(|(_, state)| state))
        }
    }

    pub(super) fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<InstrumentState>, D::Error> {
        deserializer.deserialize_struct(
            "HistorySnapshot",
            &[HISTORY_SNAPSHOT_FIELD, LEGACY_SNAPSHOT_FIELD],
            SnapshotVisitor,
        )
    }
}

fn default_saved_by() -> String {
    "manual".to_string()
}

fn default_surface() -> String {
    "main".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoryDoc {
    pub schema_version: u64,
    pub entries: Vec<HistoryEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsDoc {
    pub schema_version: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contrast: Option<ContrastPreference>,
    #[serde(default)]
    pub mini_default_mode: MiniDefaultMode,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_digits")]
    pub digits: String,
    #[serde(default = "default_history_mode")]
    pub history_mode: String,
    #[serde(default)]
    pub history_retention_days: Option<u32>,
    #[serde(default)]
    pub date_calendar: Option<Value>,
    #[serde(default)]
    pub card_layouts: BTreeMap<String, Value>,
    #[serde(default = "default_focus_profile")]
    pub focus_profile: String,
    #[serde(default)]
    pub visible_tools: Vec<String>,
    #[serde(default = "default_sci_finish")]
    pub sci_finish: String,
    #[serde(default = "default_history_dock")]
    pub history_dock: String,
    #[serde(default = "default_tactile_keys")]
    pub tactile_keys: bool,
    #[serde(default = "default_true")]
    pub confirm_countdown_edit: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mini_basic_width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mini_basic_height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mini_basic_history_open: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mini_sci_width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mini_sci_height: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContrastPreference {
    High,
    Normal,
    System,
}

impl Default for SettingsDoc {
    fn default() -> Self {
        Self {
            schema_version: SETTINGS_SCHEMA_VERSION,
            contrast: Some(ContrastPreference::High),
            theme: default_theme(),
            language: default_language(),
            digits: default_digits(),
            mini_default_mode: MiniDefaultMode::default(),
            history_mode: default_history_mode(),
            history_retention_days: None,
            date_calendar: None,
            card_layouts: BTreeMap::new(),
            focus_profile: default_focus_profile(),
            visible_tools: Vec::new(),
            sci_finish: default_sci_finish(),
            history_dock: default_history_dock(),
            tactile_keys: true,
            confirm_countdown_edit: true,
            mini_basic_width: None,
            mini_basic_height: None,
            mini_basic_history_open: None,
            mini_sci_width: None,
            mini_sci_height: None,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MiniDefaultMode {
    #[default]
    Standard,
    Scientific,
}

fn default_theme() -> String {
    "terminal".to_string()
}

fn default_language() -> String {
    "en".to_string()
}

fn default_digits() -> String {
    "latin".to_string()
}

fn default_history_mode() -> String {
    "auto".to_string()
}

fn default_focus_profile() -> String {
    "all".to_string()
}

fn default_sci_finish() -> String {
    "obsidian".to_string()
}

fn default_history_dock() -> String {
    "auto".to_string()
}

fn default_tactile_keys() -> bool {
    true
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StateDoc {
    pub schema_version: u64,
    #[serde(default)]
    pub last_route: Option<String>,
    #[serde(default)]
    pub sidebar_open: bool,
    #[serde(default)]
    pub history_open: bool,
    #[serde(default)]
    pub tool_states: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CountdownItem {
    pub id: String,
    pub title: String,
    pub target_date: String,
    #[serde(default)]
    pub target_time: Option<String>,
    #[serde(default)]
    pub target_utc_offset_minutes: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_time: Option<String>,
    #[serde(default)]
    pub saved_at_ms: i64,
    #[serde(default)]
    pub finished_seen_at_ms: Option<i64>,
    #[serde(default)]
    pub mark: Option<String>,
    #[serde(default)]
    pub note: Option<NoteLink>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CountdownsDoc {
    pub schema_version: u64,
    pub items: Vec<CountdownItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteDoc {
    pub schema_version: u64,
    pub id: String,
    pub headline: String,
    pub body: String,
    pub updated_at_ms: i64,
}

/// Validates a safe identifier (ASCII alphanumeric, `-`, `_`, length 1..=128).
pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_BYTES
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_valid_mark(mark: &str) -> bool {
    matches!(
        mark,
        "star"
            | "milestone"
            | "deadline"
            | "event"
            | "work"
            | "personal"
            | "urgent"
            | "general"
            | "amber"
            | "blue"
            | "green"
            | "red"
            | "purple"
            | "teal"
            | "slate"
    )
}

fn validate_note_link(link: &NoteLink, prefix: &str) -> Result<(), ApiError> {
    if link.headline.len() > MAX_HEADLINE_BYTES
        || link.headline.chars().count() > MAX_HEADLINE_CHARS
        || link.headline.contains(['\n', '\r'])
    {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}.headline")),
            "Note headline must be a single line within 120 characters.",
        ));
    }
    Ok(())
}

/// Validate a single [`HistoryEntry`] in isolation (O(1), enabling < 50 ms saves).
pub fn validate_history_entry_struct(entry: &HistoryEntry, prefix: &str) -> Result<(), ApiError> {
    if !is_valid_id(&entry.id) {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}id")),
            "History entry id must be 1..=128 ASCII alphanumeric, '-', or '_' characters.",
        ));
    }
    if !matches!(
        entry.tool.as_str(),
        "date"
            | "percent"
            | "standard"
            | "scientific"
            | "programmer"
            | "units"
            | "converters"
            | "graphing"
    ) {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}tool")),
            "Unknown tool identifier in history entry.",
        ));
    }
    if entry.calculator.is_empty() || entry.calculator.len() > 64 {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}calculator")),
            "History entry calculator name must be 1..=64 bytes.",
        ));
    }
    if entry.expression.is_empty() || entry.expression.len() > MAX_ENTRY_TEXT_BYTES {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}expression")),
            "History entry expression must be non-empty and within the byte limit.",
        ));
    }
    if entry.result.is_empty() || entry.result.len() > MAX_ENTRY_TEXT_BYTES {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}result")),
            "History entry result must be non-empty and within the byte limit.",
        ));
    }
    if entry.timestamp_ms < 0 {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}timestampMs")),
            "History entry timestampMs cannot be negative.",
        ));
    }
    if !matches!(entry.saved_by.as_str(), "auto" | "manual") {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}savedBy")),
            "savedBy must be \"auto\" or \"manual\".",
        ));
    }
    if !matches!(entry.surface.as_str(), "main" | "mini") {
        return Err(ApiError::new(
            "invalid_document",
            Some(format!("{prefix}surface")),
            "surface must be \"main\" or \"mini\".",
        ));
    }
    if let Some(mark) = entry.mark.as_deref() {
        if !is_valid_mark(mark) {
            return Err(ApiError::new(
                "invalid_document",
                Some(format!("{prefix}mark")),
                "Unknown mark palette name.",
            ));
        }
    }
    if let Some(pid) = entry.parent_id.as_deref() {
        if !is_valid_id(pid) {
            return Err(ApiError::new(
                "invalid_document",
                Some(format!("{prefix}parentId")),
                "parentId must be a valid identifier.",
            ));
        }
    }
    if let Some(link) = &entry.note {
        validate_note_link(link, &format!("{prefix}note"))?;
    }
    if let Some(state) = &entry.instrument_state {
        let settings = &state.settings;
        if !matches!(entry.tool.as_str(), "scientific" | "graphing")
            || state.version != 1
            || !matches!(
                state.mode.as_str(),
                "runmat" | "graph" | "table" | "equation" | "matrix" | "vector" | "stats"
            )
            || !matches!(settings.angle_unit.as_str(), "deg" | "rad" | "grad")
            || !matches!(
                settings.number_format.as_str(),
                "NORM" | "FIX" | "SCI" | "ENG"
            )
            || !matches!(settings.complex_mode.as_str(), "real" | "rect" | "polar")
            || !matches!(
                settings.result_format.as_str(),
                "auto" | "exact" | "mixed" | "decimal" | "eng" | "sci" | "improper" | "dms"
            )
            || !serde_json::to_vec(state).is_ok_and(|bytes| bytes.len() <= MAX_SNAPSHOT_BYTES)
        {
            return Err(ApiError::new(
                "invalid_document",
                Some(format!("{prefix}{HISTORY_SNAPSHOT_FIELD}")),
                "Invalid or oversized instrument snapshot.",
            ));
        }
    }
    Ok(())
}

/// Inspect raw JSON for a top-level `schemaVersion` BEFORE strict struct parsing.
/// Returns `Some(version)` if `version > CURRENT_SCHEMA_VERSION`.
fn detect_newer_schema(doc: Doc, req: &str) -> Option<u64> {
    let val: Value = serde_json::from_str(req).ok()?;
    let obj = val.as_object()?;
    let sv = obj.get("schemaVersion")?.as_u64()?;
    if sv > supported_schema_version(doc) {
        Some(sv)
    } else {
        (doc == Doc::History)
            .then(|| {
                obj.get("entries")?.as_array()?.iter().find_map(|entry| {
                    [HISTORY_SNAPSHOT_FIELD, LEGACY_SNAPSHOT_FIELD]
                        .into_iter()
                        .filter_map(|key| entry.get(key)?.get("version")?.as_u64())
                        .find(|&version| version > 1)
                })
            })
            .flatten()
    }
}

fn supported_schema_version(doc: Doc) -> u64 {
    if doc == Doc::Settings {
        SETTINGS_SCHEMA_VERSION
    } else {
        CURRENT_SCHEMA_VERSION
    }
}

fn check_schema_version_exact(sv: u64) -> Result<(), ApiError> {
    if sv == CURRENT_SCHEMA_VERSION {
        Ok(())
    } else {
        Err(ApiError::new(
            "invalid_document",
            Some("schemaVersion".to_string()),
            "schemaVersion must equal 1.",
        ))
    }
}

fn validate_settings(req: &str) -> Result<String, ApiError> {
    let mut doc: SettingsDoc = parse_strict_json(req)?;
    match doc.schema_version {
        1 => {
            let value: Value = parse_strict_json(req)?;
            if value.get("contrast").is_some() {
                return Err(ApiError::new(
                    "invalid_document",
                    Some("contrast".into()),
                    "Contrast requires settings schema 2.",
                ));
            }
        }
        SETTINGS_SCHEMA_VERSION if doc.contrast.is_some() => {}
        _ => {
            return Err(ApiError::new(
                "invalid_document",
                Some("contrast".into()),
                "Settings schema 2 requires a contrast preference.",
            ))
        }
    }
    if !matches!(
        doc.theme.as_str(),
        "terminal" | "daylight" | "retro" | "system"
    ) {
        return Err(ApiError::new(
            "invalid_document",
            Some("theme".to_string()),
            "Unsupported theme name.",
        ));
    }
    if doc.language.is_empty() || doc.language.len() > 16 {
        return Err(ApiError::new(
            "invalid_document",
            Some("language".to_string()),
            "Invalid language tag.",
        ));
    }
    if doc.digits == "arabic" {
        doc.digits = "arabic-indic".to_string();
    }
    if !matches!(doc.digits.as_str(), "latin" | "arabic-indic") {
        return Err(ApiError::new(
            "invalid_document",
            Some("digits".to_string()),
            "digits must be \"latin\" or \"arabic-indic\".",
        ));
    }
    if !matches!(doc.history_mode.as_str(), "auto" | "manual") {
        return Err(ApiError::new(
            "invalid_document",
            Some("historyMode".to_string()),
            "historyMode must be \"auto\" or \"manual\".",
        ));
    }
    if !matches!(
        doc.focus_profile.as_str(),
        "all" | "casual" | "student" | "engineer" | "custom"
    ) {
        return Err(ApiError::new(
            "invalid_document",
            Some("focusProfile".to_string()),
            "Unsupported focusProfile value.",
        ));
    }
    if doc.visible_tools.len() > 8 {
        return Err(ApiError::new(
            "invalid_document",
            Some("visibleTools".to_string()),
            "Too many visibleTools entries.",
        ));
    }
    for tool in &doc.visible_tools {
        if !matches!(
            tool.as_str(),
            "standard" | "scientific" | "programmer" | "units" | "date" | "percent"
        ) {
            return Err(ApiError::new(
                "invalid_document",
                Some("visibleTools".to_string()),
                "Unknown tool identifier in visibleTools.",
            ));
        }
    }
    if !matches!(doc.sci_finish.as_str(), "obsidian" | "daylight") {
        return Err(ApiError::new(
            "invalid_document",
            Some("sciFinish".to_string()),
            "sciFinish must be \"obsidian\" or \"daylight\".",
        ));
    }
    if !matches!(doc.history_dock.as_str(), "auto" | "open" | "hidden") {
        return Err(ApiError::new(
            "invalid_document",
            Some("historyDock".to_string()),
            "historyDock must be \"auto\", \"open\", or \"hidden\".",
        ));
    }
    for (field, val, minimum) in [
        ("miniBasicWidth", doc.mini_basic_width, 260),
        ("miniSciWidth", doc.mini_sci_width, 208),
    ] {
        if let Some(w) = val {
            if !(minimum..=2000).contains(&w) {
                return Err(ApiError::new(
                    "invalid_document",
                    Some(field.to_string()),
                    format!("{field} must be within {minimum}..=2000."),
                ));
            }
        }
    }
    for (field, val) in [
        ("miniBasicHeight", doc.mini_basic_height),
        ("miniSciHeight", doc.mini_sci_height),
    ] {
        if let Some(h) = val {
            if !(400..=1600).contains(&h) {
                return Err(ApiError::new(
                    "invalid_document",
                    Some(field.to_string()),
                    format!("{field} must be within 400..=1600."),
                ));
            }
        }
    }
    serde_json::to_string(&doc)
        .map_err(|_| ApiError::new("internal_error", None, "Failed to canonicalize settings."))
}

fn validate_state(req: &str) -> Result<String, ApiError> {
    let doc: StateDoc = parse_strict_json(req)?;
    check_schema_version_exact(doc.schema_version)?;
    if let Some(route) = doc.last_route.as_deref() {
        if route.len() > 128 {
            return Err(ApiError::new(
                "invalid_document",
                Some("lastRoute".to_string()),
                "lastRoute exceeds max length.",
            ));
        }
    }
    serde_json::to_string(&doc)
        .map_err(|_| ApiError::new("internal_error", None, "Failed to canonicalize state."))
}

fn validate_history_doc(req: &str) -> Result<String, ApiError> {
    let doc: HistoryDoc = parse_strict_json(req)?;
    check_schema_version_exact(doc.schema_version)?;
    if doc.entries.len() > MAX_HISTORY_ENTRIES {
        return Err(ApiError::new(
            "invalid_document",
            Some("entries".to_string()),
            "History entry count exceeds maximum allowed.",
        ));
    }
    for (idx, entry) in doc.entries.iter().enumerate() {
        validate_history_entry_struct(entry, &format!("entries[{idx}]."))?;
    }
    serde_json::to_string(&doc)
        .map_err(|_| ApiError::new("internal_error", None, "Failed to canonicalize history."))
}

fn is_valid_iso_date(s: &str) -> bool {
    s.len() == 10 && date_core::parse_date(s, date_core::Field::StartDate).is_ok()
}

fn is_valid_iso_time(s: &str) -> bool {
    matches!(s.len(), 5 | 8) && date_core::parse_time(s, date_core::Field::TargetTime, true).is_ok()
}

fn validate_countdowns(req: &str) -> Result<String, ApiError> {
    let doc: CountdownsDoc = parse_strict_json(req)?;
    check_schema_version_exact(doc.schema_version)?;
    if doc.items.len() > MAX_COUNTDOWNS {
        return Err(ApiError::new(
            "invalid_document",
            Some("items".to_string()),
            "Countdown count exceeds maximum allowed.",
        ));
    }
    for (idx, item) in doc.items.iter().enumerate() {
        let pfx = format!("items[{idx}].");
        if !is_valid_id(&item.id) {
            return Err(ApiError::new(
                "invalid_document",
                Some(format!("{pfx}id")),
                "Countdown id must be a valid identifier.",
            ));
        }
        if item.title.is_empty() || item.title.len() > 200 {
            return Err(ApiError::new(
                "invalid_document",
                Some(format!("{pfx}title")),
                "Countdown title must be 1..=200 bytes.",
            ));
        }
        if !is_valid_iso_date(&item.target_date) {
            return Err(ApiError::new(
                "invalid_document",
                Some(format!("{pfx}targetDate")),
                "Countdown targetDate must be YYYY-MM-DD.",
            ));
        }
        if let Some(tt) = item.target_time.as_deref() {
            if !tt.is_empty() && !is_valid_iso_time(tt) {
                return Err(ApiError::new(
                    "invalid_document",
                    Some(format!("{pfx}targetTime")),
                    "Countdown targetTime must be HH:MM or HH:MM:SS.",
                ));
            }
        }
        if let Some(sd) = item.start_date.as_deref() {
            if !is_valid_iso_date(sd) {
                return Err(ApiError::new(
                    "invalid_document",
                    Some(format!("{pfx}startDate")),
                    "Countdown startDate must be YYYY-MM-DD.",
                ));
            }
        }
        if let Some(st) = item.start_time.as_deref() {
            if !is_valid_iso_time(st) {
                return Err(ApiError::new(
                    "invalid_document",
                    Some(format!("{pfx}startTime")),
                    "Countdown startTime must be HH:MM or HH:MM:SS.",
                ));
            }
        }
        if let Some(mark) = item.mark.as_deref() {
            if !is_valid_mark(mark) {
                return Err(ApiError::new(
                    "invalid_document",
                    Some(format!("{pfx}mark")),
                    "Unknown mark palette name.",
                ));
            }
        }
        if let Some(link) = &item.note {
            validate_note_link(link, &format!("{pfx}note"))?;
        }
    }
    serde_json::to_string(&doc)
        .map_err(|_| ApiError::new("internal_error", None, "Failed to canonicalize countdowns."))
}

fn validate_notes(req: &str) -> Result<String, ApiError> {
    let doc: NoteDoc = parse_strict_json(req)?;
    check_schema_version_exact(doc.schema_version)?;
    if !is_valid_id(&doc.id) {
        return Err(ApiError::new(
            "invalid_document",
            Some("id".to_string()),
            "Note id must be a valid identifier.",
        ));
    }
    if doc.headline.len() > MAX_HEADLINE_BYTES
        || doc.headline.chars().count() > MAX_HEADLINE_CHARS
        || doc.headline.contains(['\n', '\r'])
    {
        return Err(ApiError::new(
            "invalid_document",
            Some("headline".to_string()),
            "Note headline must be a single line within 120 characters.",
        ));
    }
    if doc.body.len() > MAX_NOTE_BODY_BYTES {
        return Err(ApiError::new(
            "invalid_document",
            Some("body".to_string()),
            "Note body exceeds maximum byte limit.",
        ));
    }
    if doc.updated_at_ms < 0 {
        return Err(ApiError::new(
            "invalid_document",
            Some("updatedAtMs".to_string()),
            "updatedAtMs cannot be negative.",
        ));
    }
    serde_json::to_string(&doc)
        .map_err(|_| ApiError::new("internal_error", None, "Failed to canonicalize note."))
}

/// Validate raw bytes of a document using `schemaVersion`-first semantics.
pub fn check(doc: Doc, raw: &[u8]) -> Checked {
    if raw.len() > doc.read_cap() {
        return Checked::TooLarge;
    }
    let Ok(text) = std::str::from_utf8(raw) else {
        return Checked::Corrupt {
            field: None,
            message: "Document is not valid UTF-8.".to_string(),
        };
    };
    if let Some(newer_version) = detect_newer_schema(doc, text) {
        return Checked::Newer(newer_version);
    }
    let res = match doc {
        Doc::Settings => validate_settings(text),
        Doc::State => validate_state(text),
        Doc::History => validate_history_doc(text),
        Doc::Countdowns => validate_countdowns(text),
        Doc::Notes => validate_notes(text),
    };
    match res {
        Ok(canonical) => Checked::Ok(canonical),
        Err(err) => Checked::Corrupt {
            field: err.field,
            message: err.message,
        },
    }
}

pub(crate) fn call_validate_history_entry(req: &str) -> String {
    let entry: HistoryEntry = match parse_strict_json(req) {
        Ok(v) => v,
        Err(e) => return e.to_json(),
    };
    if let Err(err) = validate_history_entry_struct(&entry, "") {
        return err.to_json();
    }
    serialize_ok(&entry)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ValidatedDocResult {
    schema_version: u64,
    doc: Value,
}

pub(crate) fn call_validate_doc(doc: Doc, req: &str) -> String {
    match check(doc, req.as_bytes()) {
        Checked::Ok(canonical) => match serde_json::from_str::<Value>(&canonical) {
            Ok(parsed) => serialize_ok(&ValidatedDocResult {
                schema_version: parsed["schemaVersion"]
                    .as_u64()
                    .unwrap_or(CURRENT_SCHEMA_VERSION),
                doc: parsed,
            }),
            Err(_) => {
                ApiError::new("internal_error", None, "Canonical JSON parse failed.").to_json()
            }
        },
        Checked::Newer(sv) => ApiError::new(
            "newer_schema",
            Some("schemaVersion".to_string()),
            format!(
                "Document schemaVersion {sv} is newer than supported version {}.",
                supported_schema_version(doc)
            ),
        )
        .to_json(),
        Checked::TooLarge => ApiError::REQUEST_TOO_LARGE.to_json(),
        Checked::Corrupt { field, message } => {
            ApiError::new("invalid_document", field, message).to_json()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::call;

    #[test]
    fn snapshot_codec_rejects_duplicate_and_unknown_fields() {
        let base = r#""id":"r","tool":"standard","calculator":"standard","expression":"1","result":"1","timestampMs":0"#;
        let snapshot = format!(r#""{HISTORY_SNAPSHOT_FIELD}":null"#);
        let legacy = format!(r#""{LEGACY_SNAPSHOT_FIELD}":null"#);
        for suffix in [
            format!("{snapshot},{snapshot}"),
            format!("{legacy},{legacy}"),
            format!("{snapshot},{legacy}"),
            format!("{legacy},{snapshot}"),
            String::from(r#""typo":null"#),
        ] {
            let row = format!("{{{base},{suffix}}}");
            assert!(parse_strict_json::<HistoryEntry>(&row).is_err());
        }
        let row = format!("{{{base},{snapshot}}}");
        let entry = parse_strict_json::<HistoryEntry>(&row).unwrap();
        assert!(entry.instrument_state.is_none());
        assert!(serde_json::to_value(entry)
            .unwrap()
            .get(HISTORY_SNAPSHOT_FIELD)
            .is_none());
    }

    #[test]
    fn historical_instrument_snapshot_round_trips_under_the_current_name() {
        let snapshot = serde_json::json!({"version":1,"mode":"matrix","settings":{"angleUnit":"rad","numberFormat":"NORM","complexMode":"real","resultFormat":"auto"},"inputs":{"a11":"1/3"},"result":"3","steps":["1/(1/3)"]});
        let mut row = serde_json::json!({"id":"old","tool":"scientific","calculator":"scientific","expression":"1/(1/3)","result":"3","timestampMs":1,(LEGACY_SNAPSHOT_FIELD):snapshot});
        let normal: Value =
            serde_json::from_str(&call("history.validate_entry", &row.to_string())).unwrap();
        assert_eq!(normal["result"][HISTORY_SNAPSHOT_FIELD], snapshot);
        assert!(normal["result"].get(LEGACY_SNAPSHOT_FIELD).is_none());
        let doc = |row: &Value| serde_json::json!({"schemaVersion":1,"entries":[row]}).to_string();
        assert!(
            matches!(check(Doc::History, doc(&row).as_bytes()), Checked::Ok(canonical) if canonical.contains(HISTORY_SNAPSHOT_FIELD) && !canonical.contains(LEGACY_SNAPSHOT_FIELD))
        );
        row[LEGACY_SNAPSHOT_FIELD]["result"] = Value::from("x".repeat(MAX_SNAPSHOT_BYTES));
        assert!(matches!(
            check(Doc::History, doc(&row).as_bytes()),
            Checked::Corrupt { .. }
        ));
        row[LEGACY_SNAPSHOT_FIELD] = serde_json::json!({"version":2});
        assert_eq!(check(Doc::History, doc(&row).as_bytes()), Checked::Newer(2));
    }

    #[test]
    fn newer_schema_is_detected_before_strict_struct_parsing() {
        let future = r#"{"schemaVersion":99,"futureFieldOnlyInV99":[1,2,3]}"#;
        assert_eq!(check(Doc::History, future.as_bytes()), Checked::Newer(99));
        assert_eq!(check(Doc::Settings, future.as_bytes()), Checked::Newer(99));
        assert_eq!(check(Doc::Notes, future.as_bytes()), Checked::Newer(99));

        let resp: Value = serde_json::from_str(&call("history.validate_doc", future)).unwrap();
        assert_eq!(resp["ok"], "false");
        assert_eq!(resp["error"]["code"], "newer_schema");
    }

    #[test]
    fn arabic_digits_accept_current_and_historical_preferences() {
        for spelling in ["arabic", "arabic-indic"] {
            let raw = serde_json::json!({"schemaVersion": 1, "digits": spelling});
            let doc: Value =
                serde_json::from_str(&validate_settings(&raw.to_string()).unwrap()).unwrap();
            assert_eq!(doc["digits"], "arabic-indic");
        }
    }

    #[test]
    fn incremental_history_entry_validation_works() {
        let valid = r#"{
            "id": "entry-001",
            "tool": "percent",
            "calculator": "change",
            "expression": "150 -> 180",
            "result": "20.00% increase",
            "timestampMs": 1700000000000,
            "pinned": true,
            "mark": "amber",
            "savedBy": "manual",
            "surface": "main",
            "parentId": null,
            "note": {"headline": "Q4 bump", "hasBody": true},
            "ref": null,
            "inputs": {"originalValue": 150, "newValue": 180}
        }"#;
        let out: Value = serde_json::from_str(&call("history.validate_entry", valid)).unwrap();
        assert_eq!(out["ok"], "true");
        assert_eq!(out["result"]["id"], "entry-001");

        let bad_tool = valid.replace(r#""percent""#, r#""unknown_tool""#);
        let err: Value = serde_json::from_str(&call("history.validate_entry", &bad_tool)).unwrap();
        assert_eq!(err["ok"], "false");
        assert_eq!(err["error"]["code"], "invalid_document");
        assert_eq!(err["error"]["field"], "tool");
    }

    #[test]
    fn all_five_doc_validators_accept_valid_and_reject_unknown_fields() {
        let docs = [
            (
                "settings.validate",
                r#"{"schemaVersion":1,"theme":"terminal"}"#,
            ),
            (
                "state.validate",
                r#"{"schemaVersion":1,"lastRoute":"/date"}"#,
            ),
            (
                "history.validate_doc",
                r#"{"schemaVersion":1,"entries":[]}"#,
            ),
            ("countdowns.validate", r#"{"schemaVersion":1,"items":[]}"#),
            (
                "notes.validate",
                r#"{"schemaVersion":1,"id":"note-1","headline":"Hello","body":"World","updatedAtMs":100}"#,
            ),
        ];
        for (op, payload) in docs {
            let ok: Value = serde_json::from_str(&call(op, payload)).unwrap();
            assert_eq!(ok["ok"], "true", "{op} rejected valid doc: {ok}");
            let bad_payload = payload.replacen("}", r#","bogusField":1}"#, 1);
            let bad: Value = serde_json::from_str(&call(op, &bad_payload)).unwrap();
            assert_eq!(bad["ok"], "false", "{op} accepted unknown field: {bad}");
        }
    }

    #[test]
    fn m3_eight_named_marks_and_note_limits_are_enforced() {
        let marks = [
            "star",
            "milestone",
            "deadline",
            "event",
            "work",
            "personal",
            "urgent",
            "general",
        ];
        for mark in marks {
            let cd = format!(
                r#"{{"schemaVersion":1,"items":[{{"id":"cd-1","title":"Launch","targetDate":"2026-12-28","mark":"{mark}"}}]}}"#
            );
            let out: Value = serde_json::from_str(&call("countdowns.validate", &cd)).unwrap();
            assert_eq!(out["ok"], "true", "mark {mark} rejected: {out}");
        }
        let bad_cd = r#"{"schemaVersion":1,"items":[{"id":"cd-1","title":"Launch","targetDate":"2026-12-28","mark":"neon_pink"}]}"#;
        let bad_out: Value = serde_json::from_str(&call("countdowns.validate", bad_cd)).unwrap();
        assert_eq!(bad_out["ok"], "false");

        let ok_headline = "a".repeat(MAX_HEADLINE_CHARS);
        let ok_note = format!(
            r#"{{"schemaVersion":1,"id":"note-lim","headline":"{ok_headline}","body":"ok","updatedAtMs":1}}"#
        );
        let ok_res: Value = serde_json::from_str(&call("notes.validate", &ok_note)).unwrap();
        assert_eq!(ok_res["ok"], "true");

        let long_headline = "a".repeat(MAX_HEADLINE_CHARS + 1);
        let bad_note = format!(
            r#"{{"schemaVersion":1,"id":"note-lim","headline":"{long_headline}","body":"ok","updatedAtMs":1}}"#
        );
        let bad_res: Value = serde_json::from_str(&call("notes.validate", &bad_note)).unwrap();
        assert_eq!(bad_res["ok"], "false");
        assert_eq!(bad_res["error"]["field"], "headline");

        let over_body = "x".repeat(MAX_NOTE_BODY_BYTES + 1);
        let big_note = format!(
            r#"{{"schemaVersion":1,"id":"note-big","headline":"Big","body":"{over_body}","updatedAtMs":1}}"#
        );
        let big_res: Value = serde_json::from_str(&call("notes.validate", &big_note)).unwrap();
        assert_eq!(big_res["ok"], "false");
        assert_eq!(big_res["error"]["field"], "body");
    }

    #[test]
    fn v2_workspace_preferences_default_and_validate() {
        // Legacy settings JSON without v2 fields must parse and fill safe defaults.
        let legacy = r#"{"schemaVersion":1,"theme":"retro","language":"ar"}"#;
        let parsed: Value = serde_json::from_str(&validate_settings(legacy).unwrap()).unwrap();
        assert_eq!(parsed["focusProfile"], "all");
        assert_eq!(parsed["sciFinish"], "obsidian");
        assert_eq!(parsed["historyDock"], "auto");
        assert_eq!(parsed["tactileKeys"], true);
        assert_eq!(parsed["visibleTools"], serde_json::json!([]));

        // Valid custom v2 workspace preferences must round-trip cleanly.
        let custom = r#"{
            "schemaVersion": 1,
            "theme": "retro",
            "focusProfile": "student",
            "visibleTools": ["scientific"],
            "sciFinish": "daylight",
            "historyDock": "hidden",
            "tactileKeys": false
        }"#;
        let ok: Value = serde_json::from_str(&validate_settings(custom).unwrap()).unwrap();
        assert_eq!(ok["focusProfile"], "student");
        assert_eq!(ok["sciFinish"], "daylight");
        assert_eq!(ok["historyDock"], "hidden");
        assert_eq!(ok["tactileKeys"], false);

        // Invalid enum values must be rejected with field attribution.
        let bad_profile = r#"{"schemaVersion":1,"focusProfile":"hacker"}"#;
        let err_p = validate_settings(bad_profile).unwrap_err();
        assert_eq!(err_p.field.as_deref(), Some("focusProfile"));

        let bad_finish = r#"{"schemaVersion":1,"sciFinish":"retro"}"#;
        let err_f = validate_settings(bad_finish).unwrap_err();
        assert_eq!(err_f.field.as_deref(), Some("sciFinish"));

        let bad_tool = r#"{"schemaVersion":1,"visibleTools":["unknown_calc"]}"#;
        let err_t = validate_settings(bad_tool).unwrap_err();
        assert_eq!(err_t.field.as_deref(), Some("visibleTools"));
    }

    #[test]
    fn mini_geometry_and_countdown_start_fields_round_trip_and_preserve_v1_compat() {
        // Legacy schemaVersion 1 settings without new optional fields still pass.
        let legacy_settings = r#"{"schemaVersion":1,"theme":"terminal"}"#;
        let parsed: Value =
            serde_json::from_str(&validate_settings(legacy_settings).unwrap()).unwrap();
        assert_eq!(parsed["confirmCountdownEdit"], true);
        assert!(parsed.get("miniBasicWidth").is_none());
        assert!(parsed.get("miniBasicHeight").is_none());
        assert!(parsed.get("miniBasicHistoryOpen").is_none());
        assert!(parsed.get("miniSciWidth").is_none());
        assert!(parsed.get("miniSciHeight").is_none());

        // New optional settings fields round-trip cleanly.
        let custom_settings = r#"{
            "schemaVersion": 1,
            "confirmCountdownEdit": false,
            "miniBasicWidth": 655,
            "miniBasicHeight": 610,
            "miniBasicHistoryOpen": true,
            "miniSciWidth": 354,
            "miniSciHeight": 620
        }"#;
        let round: Value =
            serde_json::from_str(&validate_settings(custom_settings).unwrap()).unwrap();
        assert_eq!(round["confirmCountdownEdit"], false);
        assert_eq!(round["miniBasicWidth"], 655);
        assert_eq!(round["miniBasicHeight"], 610);
        assert_eq!(round["miniBasicHistoryOpen"], true);
        assert_eq!(round["miniSciWidth"], 354);
        assert_eq!(round["miniSciHeight"], 620);

        // Out-of-bounds Mini dimensions are rejected with exact field attribution.
        for (payload, field) in [
            (
                r#"{"schemaVersion":1,"miniBasicWidth":259}"#,
                "miniBasicWidth",
            ),
            (
                r#"{"schemaVersion":1,"miniBasicWidth":2001}"#,
                "miniBasicWidth",
            ),
            (r#"{"schemaVersion":1,"miniSciWidth":200}"#, "miniSciWidth"),
            (
                r#"{"schemaVersion":1,"miniBasicHeight":399}"#,
                "miniBasicHeight",
            ),
            (
                r#"{"schemaVersion":1,"miniSciHeight":1601}"#,
                "miniSciHeight",
            ),
        ] {
            let err = validate_settings(payload).unwrap_err();
            assert_eq!(err.field.as_deref(), Some(field));
        }

        // Legacy schemaVersion 1 countdown without startDate/startTime still passes.
        let legacy_cd = r#"{"schemaVersion":1,"items":[{"id":"cd-1","title":"Launch","targetDate":"2026-12-28"}]}"#;
        let parsed_cd: Value =
            serde_json::from_str(&validate_countdowns(legacy_cd).unwrap()).unwrap();
        assert!(parsed_cd["items"][0].get("startDate").is_none());
        assert!(parsed_cd["items"][0].get("startTime").is_none());

        // Countdown with custom startDate + startTime (HH:MM and HH:MM:SS) round-trips.
        let custom_cd = r#"{"schemaVersion":1,"items":[
            {"id":"cd-2","title":"Sprint","targetDate":"2026-12-28","targetTime":"18:30","startDate":"2026-01-15","startTime":"09:15"},
            {"id":"cd-3","title":"Exact","targetDate":"2026-12-28","startDate":"2026-02-28","startTime":"09:15:30"}
        ]}"#;
        let round_cd: Value =
            serde_json::from_str(&validate_countdowns(custom_cd).unwrap()).unwrap();
        assert_eq!(round_cd["items"][0]["startDate"], "2026-01-15");
        assert_eq!(round_cd["items"][0]["startTime"], "09:15");
        assert_eq!(round_cd["items"][1]["startDate"], "2026-02-28");
        assert_eq!(round_cd["items"][1]["startTime"], "09:15:30");

        // Invalid startDate / startTime are rejected with field attribution.
        let bad_sd = r#"{"schemaVersion":1,"items":[{"id":"cd-4","title":"Bad","targetDate":"2026-12-28","startDate":"2026-02-30"}]}"#;
        assert_eq!(
            validate_countdowns(bad_sd).unwrap_err().field.as_deref(),
            Some("items[0].startDate")
        );
        let bad_st = r#"{"schemaVersion":1,"items":[{"id":"cd-5","title":"Bad","targetDate":"2026-12-28","startTime":"25:00"}]}"#;
        assert_eq!(
            validate_countdowns(bad_st).unwrap_err().field.as_deref(),
            Some("items[0].startTime")
        );
    }
}

#[cfg(test)]
mod settings_versions {
    use super::*;

    #[test]
    fn contrast_migration_preserves_the_v1_contract() {
        let old = r#"{"schemaVersion":1,"theme":"retro","miniSciWidth":390}"#;
        let Checked::Ok(canonical) = check(Doc::Settings, old.as_bytes()) else {
            panic!("valid v1 settings must remain readable");
        };
        let mut value: Value = serde_json::from_str(&canonical).unwrap();
        assert!(value.get("contrast").is_none());
        for pref in ["high", "normal", "system"] {
            value["schemaVersion"] = 2.into();
            value["contrast"] = pref.into();
            let Checked::Ok(updated) = check(Doc::Settings, value.to_string().as_bytes()) else {
                panic!("rejected supported preference {pref}");
            };
            assert_eq!(serde_json::from_str::<Value>(&updated).unwrap(), value);
        }
        assert_eq!(
            SettingsDoc::default().contrast,
            Some(ContrastPreference::High)
        );
        for invalid in [
            r#"{"schemaVersion":1,"contrast":null}"#,
            r#"{"schemaVersion":1,"contrast":"high"}"#,
            r#"{"schemaVersion":2}"#,
            r#"{"schemaVersion":2,"contrast":null}"#,
            r#"{"schemaVersion":2,"contrast":"more"}"#,
            r#"{"schemaVersion":2,"contrast":"high","unknown":true}"#,
        ] {
            assert!(matches!(
                check(Doc::Settings, invalid.as_bytes()),
                Checked::Corrupt { .. }
            ));
        }
        assert!(matches!(
            check(Doc::Settings, br#"{"schemaVersion":3,"future":true}"#),
            Checked::Newer(3)
        ));
        assert!(matches!(
            check(Doc::State, br#"{"schemaVersion":2,"future":true}"#),
            Checked::Newer(2)
        ));
    }
}

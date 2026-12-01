//! Thin Tauri IPC command layer exposing `pcalc-api`, `pcalc-store`, Mini pop-out,
//! Windows AppKey 18, and `--smoke-test`.
#![forbid(unsafe_code)]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use pcalc_api::store::{Doc, MiniDefaultMode, SettingsDoc};
use pcalc_store::{DocStore, LoadOutcome, StoreError};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::appkey::{self, AppKeyStatus};

/// Sentinel string identifying a Portable Calculator smoke-test run.
pub const SMOKE_SENTINEL: &str = "portable-calc-smoke-test";
const MINI_LIMIT: usize = 50;

/// Shared application state injected into Tauri commands.
pub struct AppState {
    pub store: DocStore,
    pub smoke_test: bool,
    pub smoke_reported: Arc<AtomicBool>,
    pub initial_view: Option<String>,
    pub initial_theme: Option<String>,
    pub initial_lang: Option<String>,
    pub initial_scale: Option<String>,
    pub initial_contrast: Option<String>,
    opening_minis: Mutex<[bool; MINI_LIMIT]>,
}

/// Display preferences requested on the command line (`--theme`, `--lang`, `--scale`, `--contrast`).
#[derive(Debug, Clone, Default)]
pub struct LaunchPrefs {
    pub view: Option<String>,
    pub theme: Option<String>,
    pub lang: Option<String>,
    pub scale: Option<String>,
    pub contrast: Option<String>,
}

impl AppState {
    pub fn new(store: DocStore, smoke_test: bool, prefs: LaunchPrefs) -> Self {
        Self {
            store,
            smoke_test,
            smoke_reported: Arc::new(AtomicBool::new(false)),
            initial_view: prefs.view,
            initial_theme: prefs.theme,
            initial_lang: prefs.lang,
            initial_scale: prefs.scale,
            initial_contrast: prefs.contrast,
            opening_minis: Mutex::new([false; MINI_LIMIT]),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchConfig {
    pub mini: bool,
    pub view: Option<String>,
    pub theme: Option<String>,
    pub lang: Option<String>,
    pub scale: Option<String>,
    pub contrast: Option<String>,
    pub always_on_top: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreMutationOutcome {
    pub ok: bool,
    pub doc: Option<String>,
    pub backup: Option<String>,
    pub error: Option<&'static str>,
}

impl StoreMutationOutcome {
    fn ok_doc(doc: String) -> Self {
        Self {
            ok: true,
            doc: Some(doc),
            backup: None,
            error: None,
        }
    }

    fn ok_backup(backup: Option<String>) -> Self {
        Self {
            ok: true,
            doc: None,
            backup,
            error: None,
        }
    }

    fn err(err: StoreError) -> Self {
        Self {
            ok: false,
            doc: None,
            backup: None,
            error: Some(err.code()),
        }
    }
}

/// Validates an optional `--view=<tool>` argument against the closed tool list.
pub fn parse_valid_view(raw: &str) -> Option<String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "standard" => Some("standard".to_string()),
        "scientific" => Some("scientific".to_string()),
        "programmer" => Some("programmer".to_string()),
        "units" => Some("units".to_string()),
        "graphing" => Some("graphing".to_string()),
        "date" => Some("date".to_string()),
        "percent" => Some("percent".to_string()),
        _ => None,
    }
}

/// Validates an optional `--theme=<theme>` argument against the closed theme list.
pub fn parse_valid_theme(raw: &str) -> Option<String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "terminal" => Some("terminal".to_string()),
        "daylight" => Some("daylight".to_string()),
        "retro" => Some("retro".to_string()),
        "system" => Some("system".to_string()),
        _ => None,
    }
}

/// Validates an optional `--lang=<locale>` argument against the 12 built-in + 2 pseudo locales.
pub fn parse_valid_lang(raw: &str) -> Option<String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "en" => Some("en".to_string()),
        "ar" => Some("ar".to_string()),
        "es" => Some("es".to_string()),
        "fr" => Some("fr".to_string()),
        "de" => Some("de".to_string()),
        "pt-br" => Some("pt-BR".to_string()),
        "it" => Some("it".to_string()),
        "ru" => Some("ru".to_string()),
        "tr" => Some("tr".to_string()),
        "zh-hans" => Some("zh-Hans".to_string()),
        "ja" => Some("ja".to_string()),
        "ko" => Some("ko".to_string()),
        "en-xa" => Some("en-XA".to_string()),
        "ar-xb" => Some("ar-XB".to_string()),
        _ => None,
    }
}

/// Validates an optional `--scale=<percent>` text-size argument (100, 115, 130 or 150).
pub fn parse_valid_scale(raw: &str) -> Option<String> {
    match raw.trim().trim_end_matches('%') {
        "100" => Some("100".to_string()),
        "115" => Some("115".to_string()),
        "130" => Some("130".to_string()),
        "150" => Some("150".to_string()),
        _ => None,
    }
}

/// Validates an optional `--contrast=<system|normal|more>` argument.
pub fn parse_valid_contrast(raw: &str) -> Option<String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "system" => Some("system".to_string()),
        "normal" | "standard" => Some("normal".to_string()),
        "more" | "high" | "aaa" => Some("more".to_string()),
        _ => None,
    }
}

/// Appends validated display preferences as query parameters so pre-paint applies them
/// before the first frame. Every value passes through a closed-list parser first.
fn append_display_query(
    path: &mut String,
    theme: Option<&str>,
    lang: Option<&str>,
    scale: Option<&str>,
    contrast: Option<&str>,
) {
    let pairs = [
        ("theme", theme.and_then(parse_valid_theme)),
        ("lang", lang.and_then(parse_valid_lang)),
        ("scale", scale.and_then(parse_valid_scale)),
        ("contrast", contrast.and_then(parse_valid_contrast)),
    ];
    for (key, value) in pairs {
        if let Some(value) = value {
            path.push(if path.contains('?') { '&' } else { '?' });
            path.push_str(key);
            path.push('=');
            path.push_str(&value);
        }
    }
}

/// Reserve labels while WebView2 is starting. Never hold the mutex across a GUI operation.
fn reserve_mini_slot(
    opening: &mut [bool; MINI_LIMIT],
    live: impl Fn(&str) -> bool,
) -> Result<usize, &'static str> {
    let slot = (0..MINI_LIMIT)
        .find(|i| !opening[*i] && !live(&format!("mini-{}", i + 1)))
        .ok_or("mini_limit")?;
    opening[slot] = true;
    Ok(slot)
}

pub fn launch_mini_window(
    app: &AppHandle,
    theme: Option<&str>,
    lang: Option<&str>,
    view: Option<&str>,
    new_window: bool,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    let slot = {
        let mut opening = state.opening_minis.lock().map_err(|_| "mini_unavailable")?;
        let windows = app.webview_windows();
        if !new_window {
            if let Some(win) = (1..=MINI_LIMIT).find_map(|n| windows.get(&format!("mini-{n}"))) {
                drop(opening);
                return win
                    .unminimize()
                    .and_then(|()| win.show())
                    .and_then(|()| win.set_focus())
                    .map_err(|_| "mini_unavailable".to_string());
            }
            if opening.contains(&true) {
                return Ok(());
            }
        }
        reserve_mini_slot(&mut opening, |label| windows.contains_key(label))?
    };
    let mode = match view {
        Some("standard") => MiniDefaultMode::Standard,
        Some("scientific") => MiniDefaultMode::Scientific,
        _ => state
            .store
            .load(Doc::Settings)
            .ok()
            .and_then(|v| v.doc)
            .and_then(|json| serde_json::from_str::<SettingsDoc>(&json).ok())
            .map(|settings| settings.mini_default_mode)
            .unwrap_or_default(),
    };
    let (route, width, height) = match mode {
        MiniDefaultMode::Standard => ("standard", 380.0, 590.0),
        MiniDefaultMode::Scientific => ("scientific", 436.0, 790.0),
    };
    let number = slot + 1;
    let mut path = format!("index.html?mini=1&slot={number}&view={route}");
    append_display_query(
        &mut path,
        theme,
        lang,
        state.initial_scale.as_deref(),
        state.initial_contrast.as_deref(),
    );
    let title = if number == 1 {
        "Portable Calculator — Mini".to_string()
    } else {
        format!("Portable Calculator — Mini {number}")
    };
    let builder =
        WebviewWindowBuilder::new(app, format!("mini-{number}"), WebviewUrl::App(path.into()))
            .title(title)
            .decorations(false)
            .inner_size(width, height)
            .min_inner_size(356.0, 540.0)
            .resizable(true)
            .always_on_top(false);
    let built = with_app_icon(app, builder).and_then(|builder| builder.build());
    state.opening_minis.lock().map_err(|_| "mini_unavailable")?[slot] = false;
    built.map(|_| ()).map_err(|_| "mini_unavailable".into())
}

fn with_app_icon<'a>(
    app: &'a AppHandle,
    builder: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) -> tauri::Result<WebviewWindowBuilder<'a, tauri::Wry, AppHandle>> {
    match app.default_window_icon() {
        Some(icon) => builder.icon(icon.clone()),
        None => Ok(builder),
    }
}

/// Helper to create or focus the full desktop main window.
pub fn open_or_focus_main_window(app: &AppHandle, smoke_test: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        return win
            .unminimize()
            .and_then(|()| win.show())
            .and_then(|()| win.set_focus())
            .map_err(|e| format!("failed to focus main window: {e}"));
    }
    let title = if smoke_test {
        format!("Portable Calculator Tool ({SMOKE_SENTINEL})")
    } else {
        "Portable Calculator Tool".to_string()
    };
    let state = app.state::<AppState>();
    let mut path = String::from("index.html");
    append_display_query(
        &mut path,
        state.initial_theme.as_deref(),
        state.initial_lang.as_deref(),
        state.initial_scale.as_deref(),
        state.initial_contrast.as_deref(),
    );
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App(path.into()))
        .title(title)
        .decorations(false)
        .inner_size(1320.0, 820.0)
        .min_inner_size(360.0, 560.0)
        .visible(!smoke_test);
    with_app_icon(app, builder)
        .and_then(|builder| builder.build())
        .map_err(|e| format!("failed to open main window: {e}"))?;
    Ok(())
}

/// Executes any closed-list operation in `pcalc-api`.
#[tauri::command]
pub fn engine_call(op: String, req: String) -> String {
    pcalc_api::call(&op, &req)
}

#[tauri::command]
pub fn get_launch_config(window: WebviewWindow, state: State<'_, AppState>) -> LaunchConfig {
    LaunchConfig {
        mini: window.label() == "mini" || window.label().starts_with("mini-"),
        view: state.initial_view.clone(),
        theme: state.initial_theme.clone(),
        lang: state.initial_lang.clone(),
        scale: state.initial_scale.clone(),
        contrast: state.initial_contrast.clone(),
        always_on_top: window.is_always_on_top().unwrap_or(false),
    }
}

#[tauri::command]
pub async fn open_mini_window(
    app: AppHandle,
    theme: Option<String>,
    lang: Option<String>,
    view: Option<String>,
) -> Result<(), String> {
    let view = view.as_deref().and_then(parse_mini_view);
    launch_mini_window(&app, theme.as_deref(), lang.as_deref(), view, false)
}

#[tauri::command]
pub async fn open_new_mini_window(
    app: AppHandle,
    theme: Option<String>,
    lang: Option<String>,
    view: Option<String>,
) -> Result<(), String> {
    let view = view.as_deref().and_then(parse_mini_view);
    launch_mini_window(&app, theme.as_deref(), lang.as_deref(), view, true)
}

/// A Mini opens only as Basic (`standard`) or Scientific Pro (`scientific`).
fn parse_mini_view(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "standard" => Some("standard"),
        "scientific" => Some("scientific"),
        _ => None,
    }
}

#[tauri::command]
pub async fn open_manual_window(
    app: AppHandle,
    theme: Option<String>,
    lang: Option<String>,
    contrast: Option<String>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("manual") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    let mut query = Vec::new();
    if let Some(th) = theme.as_deref().and_then(parse_valid_theme) {
        query.push(format!("theme={th}"));
    }
    if let Some(lg) = lang.as_deref().and_then(parse_valid_lang) {
        query.push(format!("lang={lg}"));
    }
    if contrast.as_deref() == Some("more") {
        query.push("contrast=more".to_string());
    }
    let url = if query.is_empty() {
        "manual/index.html".to_string()
    } else {
        format!("manual/index.html?{}", query.join("&"))
    };
    WebviewWindowBuilder::new(&app, "manual", WebviewUrl::App(url.into()))
        .title("Portable Calculator Tool — User Manual")
        .inner_size(1020.0, 740.0)
        .min_inner_size(640.0, 520.0)
        .resizable(true)
        .build()
        .map_err(|_| "manual_window_failed".to_string())?;
    Ok(())
}

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|_| "window_unavailable".into())
}

#[tauri::command]
pub fn window_toggle_maximize(window: WebviewWindow) -> Result<bool, String> {
    let currently_max = window.is_maximized().unwrap_or(false);
    if currently_max {
        window.unmaximize().map_err(|_| "window_unavailable")?;
        Ok(false)
    } else {
        window.maximize().map_err(|_| "window_unavailable")?;
        Ok(true)
    }
}

#[tauri::command]
pub fn window_is_maximized(window: WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
pub fn window_close(window: WebviewWindow) -> Result<(), String> {
    window.close().map_err(|_| "window_unavailable".into())
}

#[tauri::command]
pub fn window_start_dragging(window: WebviewWindow) -> Result<(), String> {
    window
        .start_dragging()
        .map_err(|_| "window_unavailable".into())
}

#[tauri::command]
pub fn window_resize_mini(window: WebviewWindow, mode: String) -> Result<(), String> {
    if !window.label().starts_with("mini-") {
        return Err("mini_unavailable".into());
    }
    let size = match mode.trim().to_ascii_lowercase().as_str() {
        "scientific" => tauri::LogicalSize::new(436.0, 790.0),
        "standard-wide" => tauri::LogicalSize::new(670.0, 590.0),
        "standard" => tauri::LogicalSize::new(380.0, 590.0),
        _ => return Err("invalid_mini_mode".into()),
    };
    window
        .set_size(tauri::Size::Logical(size))
        .map_err(|_| "window_unavailable".into())
}

#[tauri::command]
pub async fn open_main_window(app: AppHandle) -> Result<(), String> {
    open_or_focus_main_window(&app, false)
}

#[tauri::command]
pub async fn close_mini_window(window: WebviewWindow) -> Result<(), String> {
    if !window.label().starts_with("mini-") {
        return Err("mini_unavailable".into());
    }
    window.close().map_err(|_| "mini_unavailable".into())
}

#[tauri::command]
pub fn set_always_on_top(window: WebviewWindow, on_top: bool) -> Result<bool, String> {
    window
        .set_always_on_top(on_top)
        .map_err(|e| format!("failed to set always-on-top: {e}"))?;
    Ok(on_top)
}

#[tauri::command]
pub fn appkey_status() -> AppKeyStatus {
    appkey::current_status()
}

#[tauri::command]
pub fn appkey_set_enabled(enabled: bool) -> Result<AppKeyStatus, String> {
    appkey::set_enabled(enabled)
}

#[tauri::command]
pub fn store_load(state: State<'_, AppState>, name: String) -> Result<LoadOutcome, &'static str> {
    let doc = Doc::parse(&name).ok_or(StoreError::UnknownDoc.code())?;
    state.store.load(doc).map_err(StoreError::code)
}

#[tauri::command]
pub fn store_save(state: State<'_, AppState>, name: String, json: String) -> StoreMutationOutcome {
    let Some(doc) = Doc::parse(&name) else {
        return StoreMutationOutcome::err(StoreError::UnknownDoc);
    };
    match state.store.save(doc, &json) {
        Ok(canonical) => StoreMutationOutcome::ok_doc(canonical),
        Err(err) => StoreMutationOutcome::err(err),
    }
}

#[tauri::command]
pub fn store_save_if(
    state: State<'_, AppState>,
    name: String,
    expected: Option<String>,
    json: String,
) -> StoreMutationOutcome {
    let Some(doc) = Doc::parse(&name) else {
        return StoreMutationOutcome::err(StoreError::UnknownDoc);
    };
    match state.store.save_if(doc, expected.as_deref(), &json) {
        Ok(canonical) => StoreMutationOutcome::ok_doc(canonical),
        Err(err) => StoreMutationOutcome::err(err),
    }
}

#[tauri::command]
pub fn store_clear(state: State<'_, AppState>, name: String) -> StoreMutationOutcome {
    let Some(doc) = Doc::parse(&name) else {
        return StoreMutationOutcome::err(StoreError::UnknownDoc);
    };
    match state.store.clear(doc) {
        Ok(backup) => StoreMutationOutcome::ok_backup(backup),
        Err(err) => StoreMutationOutcome::err(err),
    }
}

#[tauri::command]
pub fn note_load(state: State<'_, AppState>, id: String) -> Result<LoadOutcome, &'static str> {
    state.store.load_note(&id).map_err(StoreError::code)
}

#[tauri::command]
pub fn note_save(state: State<'_, AppState>, id: String, json: String) -> StoreMutationOutcome {
    match state.store.save_note(&id, &json) {
        Ok(canonical) => StoreMutationOutcome::ok_doc(canonical),
        Err(err) => StoreMutationOutcome::err(err),
    }
}

#[tauri::command]
pub fn note_delete(state: State<'_, AppState>, id: String) -> StoreMutationOutcome {
    match state.store.delete_note(&id) {
        Ok(()) => StoreMutationOutcome::ok_backup(None),
        Err(err) => StoreMutationOutcome::err(err),
    }
}

#[tauri::command]
pub fn note_list(state: State<'_, AppState>) -> Result<Vec<String>, &'static str> {
    state.store.list_notes().map_err(StoreError::code)
}

#[tauri::command]
pub fn is_smoke_test(state: State<'_, AppState>) -> Option<&'static str> {
    state.smoke_test.then_some(SMOKE_SENTINEL)
}

#[tauri::command]
pub fn report_smoke_result(app: AppHandle, state: State<'_, AppState>, ok: bool, detail: String) {
    if !state.smoke_test {
        return;
    }
    if state.smoke_reported.swap(true, Ordering::SeqCst) {
        return;
    }
    if ok {
        println!("SMOKE_TEST_OK {SMOKE_SENTINEL} {detail}");
        app.exit(0);
    } else {
        eprintln!("SMOKE_TEST_FAIL {SMOKE_SENTINEL} {detail}");
        app.exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn fifty_minis_include_pending_windows_and_reuse_closed_slots() {
        let mut opening = [false; MINI_LIMIT];
        let mut live = std::collections::HashSet::new();
        for slot in 0..MINI_LIMIT {
            assert_eq!(
                reserve_mini_slot(&mut opening, |label| live.contains(label)),
                Ok(slot)
            );
            if slot % 2 == 0 {
                live.insert(format!("mini-{}", slot + 1));
                opening[slot] = false;
            }
        }
        assert_eq!(
            reserve_mini_slot(&mut opening, |label| live.contains(label)),
            Err("mini_limit")
        );
        live.remove("mini-7");
        assert_eq!(
            reserve_mini_slot(&mut opening, |label| live.contains(label)),
            Ok(6)
        );
    }

    #[test]
    fn engine_call_dispatches_date_percent_calc_and_meta() {
        let meta: Value =
            serde_json::from_str(&engine_call("meta.versions".to_string(), "{}".to_string()))
                .unwrap();
        assert_eq!(meta["ok"], "true");
        assert_eq!(meta["result"]["app"], env!("CARGO_PKG_VERSION"));

        let pct: Value = serde_json::from_str(&engine_call(
            "percent.change".to_string(),
            r#"{"originalValue":100,"newValue":125}"#.to_string(),
        ))
        .unwrap();
        assert_eq!(pct["ok"], "true");
        assert_eq!(pct["result"]["label"], "25.00% increase");

        let sci: Value = serde_json::from_str(&engine_call(
            "calc.scientific.eval".to_string(),
            r#"{"expression":"sin(30)+cos(60)","angleUnit":"deg"}"#.to_string(),
        ))
        .unwrap();
        assert_eq!(sci["ok"], "true");
        assert_eq!(sci["result"]["value"], "1");
    }

    #[test]
    fn smoke_sentinel_and_view_parser_match_contract() {
        assert_eq!(SMOKE_SENTINEL, "portable-calc-smoke-test");
        assert_eq!(parse_valid_view("standard").as_deref(), Some("standard"));
        assert_eq!(
            parse_valid_view("SCIENTIFIC").as_deref(),
            Some("scientific")
        );
        assert_eq!(parse_valid_view("date").as_deref(), Some("date"));
        assert_eq!(parse_valid_view("percent").as_deref(), Some("percent"));
        assert_eq!(
            parse_valid_view("programmer").as_deref(),
            Some("programmer")
        );
        assert_eq!(parse_valid_view("units").as_deref(), Some("units"));
        assert_eq!(parse_valid_view("graphing").as_deref(), Some("graphing"));
        assert_eq!(parse_valid_view("../evil"), None);

        assert_eq!(parse_valid_theme("terminal").as_deref(), Some("terminal"));
        assert_eq!(parse_valid_theme("DAYLIGHT").as_deref(), Some("daylight"));
        assert_eq!(parse_valid_theme("retro").as_deref(), Some("retro"));
        assert_eq!(parse_valid_theme("system").as_deref(), Some("system"));
        assert_eq!(parse_valid_theme("neon"), None);

        assert_eq!(parse_valid_lang("en").as_deref(), Some("en"));
        assert_eq!(parse_valid_lang("AR").as_deref(), Some("ar"));
        assert_eq!(parse_valid_lang("pt-br").as_deref(), Some("pt-BR"));
        assert_eq!(parse_valid_lang("zh-hans").as_deref(), Some("zh-Hans"));
        assert_eq!(parse_valid_lang("en-xa").as_deref(), Some("en-XA"));
        assert_eq!(parse_valid_lang("ar-xb").as_deref(), Some("ar-XB"));
        assert_eq!(parse_valid_lang("xx-ZZ"), None);

        assert_eq!(parse_valid_scale("150").as_deref(), Some("150"));
        assert_eq!(parse_valid_scale("115%").as_deref(), Some("115"));
        assert_eq!(parse_valid_scale("200"), None);
        assert_eq!(parse_valid_scale("constructor"), None);
        assert_eq!(parse_valid_contrast("MORE").as_deref(), Some("more"));
        assert_eq!(parse_valid_contrast("aaa").as_deref(), Some("more"));
        assert_eq!(parse_valid_contrast("system").as_deref(), Some("system"));
        assert_eq!(parse_valid_contrast("normal").as_deref(), Some("normal"));
        assert_eq!(parse_valid_contrast("__proto__"), None);
        assert_eq!(parse_mini_view("Scientific"), Some("scientific"));
        assert_eq!(parse_mini_view("units"), None);
    }

    #[test]
    fn display_query_only_carries_closed_list_values() {
        let mut path = String::from("index.html");
        append_display_query(&mut path, Some("retro"), Some("ar"), Some("150"), Some("more"));
        assert_eq!(path, "index.html?theme=retro&lang=ar&scale=150&contrast=more");

        let mut mini = String::from("index.html?mini=1&slot=1&view=standard");
        append_display_query(&mut mini, Some("neon&x=1"), Some("en"), Some("999"), Some("high"));
        assert_eq!(mini, "index.html?mini=1&slot=1&view=standard&lang=en&contrast=more");

        let mut plain = String::from("index.html");
        append_display_query(&mut plain, None, None, None, None);
        assert_eq!(plain, "index.html");
    }
}

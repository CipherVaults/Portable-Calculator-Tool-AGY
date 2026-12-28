//! Thin Tauri IPC command layer exposing `pcalc-api`, `pcalc-store`, Mini pop-out,
//! Windows AppKey 18, and `--smoke-test`.
#![forbid(unsafe_code)]

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use pcalc_api::store::{ContrastPreference, Doc, MiniDefaultMode, SettingsDoc};
use pcalc_store::{DocStore, LoadOutcome, StoreError};
use serde::Serialize;
use tauri::window::Color;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::appkey::{self, AppKeyStatus};

/// Sentinel string identifying a Portable Calculator smoke-test run.
pub const SMOKE_SENTINEL: &str = "portable-calc-smoke-test";
pub(crate) const MINI_LIMIT: usize = 50;
const MINI_MIN_WIDTH: f64 = 290.0;
const MINI_MIN_HEIGHT: f64 = 500.0;
const MINI_RESIZE_MIN_HEIGHT: f64 = 480.0;
const MINI_RESIZE_MAX_WIDTH: f64 = 1600.0;
const MINI_RESIZE_MAX_HEIGHT: f64 = 1400.0;
const MINI_BASIC_DEFAULT_WIDTH: f64 = 380.0;
const MINI_BASIC_WIDE_WIDTH: f64 = 655.0;
const MINI_BASIC_DEFAULT_HEIGHT: f64 = 590.0;
const MINI_SCI_DEFAULT_WIDTH: f64 = 336.0;
const MINI_SCI_TITLE: f64 = 36.0;
const MINI_SCI_RISE: f64 = 187.5 / 88.0;
/// Last resort if a WebView cannot send its ready signal.
const REVEAL_TIMEOUT: Duration = Duration::from_secs(5);
/// The first standby Mini is prepared after the opening window has settled.
pub const MINI_STANDBY_FIRST_DELAY: Duration = Duration::from_millis(2000);
/// A promoted standby is replaced after the promoted window has painted.
const MINI_STANDBY_REFILL_DELAY: Duration = Duration::from_millis(1200);
/// Hidden standby windows carry a title the Mini and Main window scans never match.
const MINI_STANDBY_TITLE: &str = "Portable Calculator standby";
/// Every window shares one WebView2 browser process, so all pass the same switches:
/// wry's defaults, plus no native-occlusion throttling. A Mini that painted while
/// hidden then presents that frame the moment it is shown, not a stale one.
const WEBVIEW_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion";

/// Route a promoted standby Mini receives in place of the cold-start query.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniPromotion {
    pub route: String,
}

/// The single pre-warmed, hidden Mini that a Mini request promotes.
struct StandbyMini {
    label: String,
    promote: mpsc::Sender<MiniPromotion>,
}

/// Native Mini bookkeeping. Window labels are not slot numbers: a promoted
/// standby keeps its label and occupies whichever slot it was promoted into.
struct MiniRegistry {
    opening: [bool; MINI_LIMIT],
    slots: [Option<String>; MINI_LIMIT],
    /// Hidden windows, with a separate ticket for each reuse of the main label.
    awaiting_paint: HashMap<String, u64>,
    standby: Option<StandbyMini>,
    /// Promotion receivers, taken by the standby page's `mini_standby_wait`.
    standby_inbox: HashMap<String, mpsc::Receiver<MiniPromotion>>,
    standby_building: bool,
    window_seq: u64,
    /// Set once the last visible window has closed, so no new standby starts.
    exiting: bool,
}

impl MiniRegistry {
    fn new() -> Self {
        Self {
            opening: [false; MINI_LIMIT],
            slots: std::array::from_fn(|_| None),
            awaiting_paint: HashMap::new(),
            standby: None,
            standby_inbox: HashMap::new(),
            standby_building: false,
            window_seq: 0,
            exiting: false,
        }
    }

    // Labels never repeat within a process. A pending reveal timer or late
    // Destroyed event cannot act on the next occupant of a reused slot.
    fn next_label(&mut self, kind: &str) -> String {
        self.window_seq += 1;
        format!("mini-{kind}-{}", self.window_seq)
    }

    fn wait_for_paint(&mut self, label: String) {
        self.window_seq += 1;
        self.awaiting_paint.insert(label, self.window_seq);
    }

    // A waiting manual or main window must never absorb the Calculator key.
    fn mini_opening(&self) -> bool {
        self.opening.contains(&true)
            || self
                .awaiting_paint
                .keys()
                .any(|label| label.starts_with("mini-"))
    }

    fn take_awaiting(&mut self, label: &str) -> bool {
        self.awaiting_paint.remove(label).is_some()
    }

    fn take_timeout(&mut self, label: &str, ticket: u64) -> bool {
        self.awaiting_paint.get(label) == Some(&ticket) && self.take_awaiting(label)
    }

    fn forget(&mut self, label: &str) {
        self.take_awaiting(label);
        for slot in &mut self.slots {
            if slot.as_deref() == Some(label) {
                *slot = None;
            }
        }
        self.standby_inbox.remove(label);
        if self.standby.as_ref().is_some_and(|s| s.label == label) {
            self.standby = None;
        }
    }
}

/// Shared application state injected into Tauri commands.
pub struct AppState {
    pub store: DocStore,
    #[cfg(windows)]
    pub(crate) launcher: Mutex<crate::desktop::Launcher>,
    pub smoke_test: bool,
    pub smoke_reported: Arc<AtomicBool>,
    pub initial_view: Option<String>,
    pub initial_theme: Option<String>,
    pub initial_lang: Option<String>,
    pub initial_scale: Option<String>,
    pub initial_contrast: Option<String>,
    // A WebView2 build can re-enter the native event loop. Serialize builders
    // separately from Mini bookkeeping so ready, close and paint can still run.
    window_launch: Mutex<()>,
    minis: Mutex<MiniRegistry>,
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
            #[cfg(windows)]
            launcher: Mutex::new(crate::desktop::Launcher::from_settings(
                load_settings_doc(&store).as_ref(),
                system_prefers_light,
            )),
            store,
            smoke_test,
            smoke_reported: Arc::new(AtomicBool::new(false)),
            initial_view: prefs.view,
            initial_theme: prefs.theme,
            initial_lang: prefs.lang,
            initial_scale: prefs.scale,
            initial_contrast: prefs.contrast,
            window_launch: Mutex::new(()),
            minis: Mutex::new(MiniRegistry::new()),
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
    #[cfg(windows)]
    pub desktop_tray: bool,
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

/// Reserve slots while WebView2 is starting. Never hold the mutex across a GUI operation.
fn reserve_mini_slot(
    opening: &mut [bool; MINI_LIMIT],
    occupied: impl Fn(usize) -> bool,
) -> Result<usize, &'static str> {
    let slot = (0..MINI_LIMIT)
        .find(|i| !opening[*i] && !occupied(*i))
        .ok_or("mini_limit")?;
    opening[slot] = true;
    Ok(slot)
}

/// Native window and WebView2 surface painted before the first web frame:
/// the `--bg-canvas` token of the theme and contrast the Mini will render.
fn theme_surface(theme: &str, high_contrast: bool) -> Color {
    let (r, g, b) = match (theme, high_contrast) {
        ("daylight", false) => (0xF4, 0xF1, 0xEA),
        ("daylight", true) => (0xFB, 0xF8, 0xF1),
        ("retro", false) => (0xC0, 0xC0, 0xC0),
        ("retro", true) => (0xD4, 0xD0, 0xC8),
        (_, false) => (0x0E, 0x0F, 0x12),
        (_, true) => (0x00, 0x00, 0x00),
    };
    Color(r, g, b, 255)
}

/// Resolve the surface color from the requested theme, else the stored one.
/// `system` follows the Windows app theme, as `prefers-color-scheme` does.
fn launch_surface(
    theme: Option<&str>,
    contrast: Option<&str>,
    settings: Option<&SettingsDoc>,
) -> Color {
    let pref = theme
        .and_then(parse_valid_theme)
        .or_else(|| settings.and_then(|s| parse_valid_theme(&s.theme)))
        .unwrap_or_else(|| "terminal".to_string());
    let resolved = if pref == "system" {
        if system_prefers_light() {
            "daylight".to_string()
        } else {
            "terminal".to_string()
        }
    } else {
        pref
    };
    let high_contrast = match contrast.and_then(parse_valid_contrast).as_deref() {
        Some("more") => true,
        Some(_) => false,
        None => !matches!(
            settings.and_then(|s| s.contrast),
            Some(ContrastPreference::Normal | ContrastPreference::System)
        ),
    };
    theme_surface(&resolved, high_contrast)
}

/// Windows app theme, which WebView2 reports as `prefers-color-scheme`.
#[cfg(windows)]
pub(crate) fn system_prefers_light() -> bool {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    winreg::RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            KEY_READ,
        )
        .and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme"))
        .is_ok_and(|value| value != 0)
}

#[cfg(not(windows))]
fn system_prefers_light() -> bool {
    false
}

/// Compute logical height of a monitor from its physical pixels and DPI scale factor.
fn monitor_logical_height(monitor: Option<tauri::Monitor>, work_area: bool) -> Option<f64> {
    monitor.map(|mon| {
        let scale = mon.scale_factor();
        let phys_h = f64::from(if work_area {
            mon.work_area().size.height
        } else {
            mon.size().height
        });
        if scale.is_finite() && scale > 0.0 {
            phys_h / scale
        } else {
            phys_h
        }
    })
}

/// Minimize squared distance to the face aspect line on a corner drag.
/// Saved rectangles from older versions instead inscribe the complete face.
fn scientific_mini_size(
    width: Option<f64>,
    height: Option<f64>,
    max_height: f64,
    dragged: bool,
) -> (f64, f64) {
    let requested = match (width, height) {
        // Fractional DPI can round each observed WebView dimension separately.
        // Project near-proportional saved sizes back to their original client.
        (Some(w), Some(h))
            if dragged || (w - (h - MINI_SCI_TITLE) / MINI_SCI_RISE).abs() <= 1.5 =>
        {
            (w + MINI_SCI_RISE * (h - MINI_SCI_TITLE)) / (1.0 + MINI_SCI_RISE.powi(2))
        }
        (Some(w), Some(h)) => w.min(((h - MINI_SCI_TITLE + 0.499) / MINI_SCI_RISE).floor()),
        (Some(w), None) => w,
        (None, Some(h)) => (h - MINI_SCI_TITLE) / MINI_SCI_RISE,
        (None, None) => MINI_SCI_DEFAULT_WIDTH,
    };
    let max_width = ((max_height.min(MINI_RESIZE_MAX_HEIGHT) - MINI_SCI_TITLE + 0.499)
        / MINI_SCI_RISE)
        .floor()
        .max(1.0);
    let width = requested
        .round()
        .clamp(MINI_MIN_WIDTH.min(max_width), max_width);
    (width, MINI_SCI_TITLE + (width * MINI_SCI_RISE).round())
}

/// Resolve initial logical `(width, height, hist_open)` for a launching Mini window.
fn resolve_mini_launch_size(
    mode: MiniDefaultMode,
    settings: Option<&SettingsDoc>,
    monitor_logical_height: Option<f64>,
) -> (f64, f64, bool) {
    match mode {
        MiniDefaultMode::Standard => {
            let hist_open = settings
                .and_then(|s| s.mini_basic_history_open)
                .unwrap_or(false);
            let default_w = if hist_open {
                MINI_BASIC_WIDE_WIDTH
            } else {
                MINI_BASIC_DEFAULT_WIDTH
            };
            let width = settings
                .and_then(|s| s.mini_basic_width)
                .map(f64::from)
                .unwrap_or(default_w)
                .clamp(MINI_MIN_WIDTH, MINI_RESIZE_MAX_WIDTH);
            let height = settings
                .and_then(|s| s.mini_basic_height)
                .map(f64::from)
                .unwrap_or(MINI_BASIC_DEFAULT_HEIGHT)
                .clamp(MINI_MIN_HEIGHT, MINI_RESIZE_MAX_HEIGHT);
            (width, height, hist_open)
        }
        MiniDefaultMode::Scientific => {
            let (width, height) = scientific_mini_size(
                settings.and_then(|s| s.mini_sci_width).map(f64::from),
                settings.and_then(|s| s.mini_sci_height).map(f64::from),
                monitor_logical_height.map_or(MINI_RESIZE_MAX_HEIGHT, |h| (h * 0.82).floor()),
                false,
            );
            (width, height, false)
        }
    }
}

/// Resolve target logical `(width, height)` for programmatic Mini window resizing.
fn resolve_mini_resize_size(
    mode: Option<&str>,
    width: Option<f64>,
    height: Option<f64>,
    settings: Option<&SettingsDoc>,
    monitor_logical_height: Option<f64>,
) -> Result<(f64, f64), &'static str> {
    let explicit_w = width.filter(|v| v.is_finite() && *v > 0.0);
    let explicit_h = height.filter(|v| v.is_finite() && *v > 0.0);
    let normalized = mode.map(|m| m.trim().to_ascii_lowercase());
    let (fallback_w, fallback_h) = match normalized.as_deref() {
        Some(mode @ ("scientific" | "scientific-drag")) => {
            let dragged = mode == "scientific-drag";
            let maximum = monitor_logical_height.map_or(MINI_RESIZE_MAX_HEIGHT, |h| {
                if dragged {
                    h.floor()
                } else {
                    (h * 0.82).floor()
                }
            });
            let (w, h) = if explicit_w.is_some() || explicit_h.is_some() {
                (explicit_w, explicit_h)
            } else {
                (
                    settings.and_then(|s| s.mini_sci_width).map(f64::from),
                    settings.and_then(|s| s.mini_sci_height).map(f64::from),
                )
            };
            return Ok(scientific_mini_size(w, h, maximum, dragged));
        }
        Some("standard-wide") => (
            settings
                .and_then(|s| s.mini_basic_width)
                .filter(|&w| w >= 540)
                .map(f64::from)
                .unwrap_or(MINI_BASIC_WIDE_WIDTH),
            settings
                .and_then(|s| s.mini_basic_height)
                .map(f64::from)
                .unwrap_or(MINI_BASIC_DEFAULT_HEIGHT),
        ),
        Some("standard") => (
            settings
                .and_then(|s| s.mini_basic_width)
                .filter(|&w| w < 540)
                .map(f64::from)
                .unwrap_or(MINI_BASIC_DEFAULT_WIDTH),
            settings
                .and_then(|s| s.mini_basic_height)
                .map(f64::from)
                .unwrap_or(MINI_BASIC_DEFAULT_HEIGHT),
        ),
        Some("custom") | None => match (explicit_w, explicit_h) {
            (Some(w), Some(h)) => (w, h),
            _ => return Err("invalid_mini_mode"),
        },
        Some(_) => return Err("invalid_mini_mode"),
    };
    let final_w = explicit_w
        .unwrap_or(fallback_w)
        .clamp(MINI_MIN_WIDTH, MINI_RESIZE_MAX_WIDTH);
    let final_h = explicit_h
        .unwrap_or(fallback_h)
        .clamp(MINI_RESIZE_MIN_HEIGHT, MINI_RESIZE_MAX_HEIGHT);
    Ok((final_w, final_h))
}

fn load_settings_doc(store: &DocStore) -> Option<SettingsDoc> {
    store
        .load(Doc::Settings)
        .ok()
        .and_then(|v| v.doc)
        .and_then(|json| serde_json::from_str::<SettingsDoc>(&json).ok())
}

/// Seed pre-paint from the checked native document without turning it into a CLI override.
fn append_stored_contrast(path: &mut String, settings: Option<&SettingsDoc>) {
    let pref = match settings.and_then(|s| s.contrast) {
        Some(ContrastPreference::High) => "high",
        Some(ContrastPreference::Normal) => "normal",
        Some(ContrastPreference::System) => "system",
        None => return,
    };
    path.push(if path.contains('?') { '&' } else { '?' });
    path.push_str("storedContrast=");
    path.push_str(pref);
}

fn lock_minis(state: &AppState) -> Result<std::sync::MutexGuard<'_, MiniRegistry>, String> {
    state
        .minis
        .lock()
        .map_err(|_| "mini_unavailable".to_string())
}

/// Opens a Mini without a white or half-booted frame. The window stays hidden on a
/// theme-colored native surface until its page reports a painted frame. A warm
/// standby Mini is promoted when one is ready; otherwise a new window starts hidden.
pub fn launch_mini_window(
    app: &AppHandle,
    theme: Option<&str>,
    lang: Option<&str>,
    view: Option<&str>,
    new_window: bool,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _launch = state.window_launch.lock().map_err(|_| "mini_unavailable")?;
    let windows = app.webview_windows();
    let (slot, standby) = {
        let mut reg = lock_minis(&state)?;
        reg.exiting = false;
        if !new_window {
            let shown = reg.slots.iter().flatten().find(|label| {
                windows.contains_key(label.as_str())
                    && !reg.awaiting_paint.contains_key(label.as_str())
            });
            if let Some(win) = shown.and_then(|label| windows.get(label)) {
                drop(reg);
                return win
                    .unminimize()
                    .and_then(|()| win.show())
                    .and_then(|()| win.set_focus())
                    .map_err(|_| "mini_unavailable".to_string());
            }
            if reg.mini_opening() {
                return Ok(());
            }
        }
        let slots = reg.slots.clone();
        let slot = reserve_mini_slot(&mut reg.opening, |i| {
            slots[i]
                .as_deref()
                .is_some_and(|label| windows.contains_key(label))
        })?;
        let standby = reg
            .standby
            .take()
            .filter(|s| windows.contains_key(s.label.as_str()));
        (slot, standby)
    };
    let settings = load_settings_doc(&state.store);
    let mode = match view {
        Some("standard") => MiniDefaultMode::Standard,
        Some("scientific") => MiniDefaultMode::Scientific,
        _ => settings
            .as_ref()
            .map(|s| s.mini_default_mode)
            .unwrap_or_default(),
    };
    let mon_h = monitor_logical_height(app.primary_monitor().ok().flatten(), false);
    let (width, height, hist_open) = resolve_mini_launch_size(mode, settings.as_ref(), mon_h);
    let view_route = match mode {
        MiniDefaultMode::Standard => "standard",
        MiniDefaultMode::Scientific => "scientific",
    };
    let number = slot + 1;
    let mut route = format!("?mini=1&slot={number}&view={view_route}");
    if hist_open {
        route.push_str("&hist=1");
    }
    append_display_query(
        &mut route,
        theme,
        lang,
        state.initial_scale.as_deref(),
        state.initial_contrast.as_deref(),
    );
    append_stored_contrast(&mut route, settings.as_ref());
    let title = if number == 1 {
        "Portable Calculator — Mini".to_string()
    } else {
        format!("Portable Calculator — Mini {number}")
    };
    let surface = launch_surface(theme, state.initial_contrast.as_deref(), settings.as_ref());
    let min_size = tauri::LogicalSize::new(MINI_MIN_WIDTH.min(width), MINI_MIN_HEIGHT.min(height));

    if let Some(standby) = standby {
        if let Some(win) = app.get_webview_window(&standby.label) {
            {
                let mut reg = lock_minis(&state)?;
                reg.opening[slot] = false;
                reg.slots[slot] = Some(standby.label.clone());
                reg.wait_for_paint(standby.label.clone());
            }
            let _ = win.set_title(&title);
            let _ = win.set_background_color(Some(surface));
            let _ = win.set_min_size(Some(min_size));
            let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(width, height)));
            if standby
                .promote
                .send(MiniPromotion {
                    route: route.clone(),
                })
                .is_ok()
            {
                schedule_reveal(app, standby.label);
                schedule_standby(app, MINI_STANDBY_REFILL_DELAY);
                return Ok(());
            }
            // The parked page is gone: retire it and open a fresh window instead.
            {
                let mut reg = lock_minis(&state)?;
                reg.forget(&standby.label);
                reg.opening[slot] = true;
            }
            let _ = win.destroy();
        }
    }

    let label = {
        let mut reg = lock_minis(&state)?;
        let label = reg.next_label("window");
        reg.wait_for_paint(label.clone());
        label
    };
    let builder = WebviewWindowBuilder::new(
        app,
        label.clone(),
        WebviewUrl::App(format!("index.html{route}").into()),
    )
    .title(title)
    .additional_browser_args(WEBVIEW_ARGS)
    .decorations(false)
    .inner_size(width, height)
    .min_inner_size(min_size.width, min_size.height)
    .resizable(true)
    .always_on_top(false)
    .visible(false)
    .background_color(surface);
    let built = build_window(app, builder);
    {
        let mut reg = lock_minis(&state)?;
        reg.opening[slot] = false;
        if built.is_ok() {
            reg.slots[slot] = Some(label.clone());
        } else {
            reg.take_awaiting(&label);
        }
    }
    built.map_err(|_| "mini_unavailable".to_string())?;
    schedule_reveal(app, label);
    schedule_standby(app, MINI_STANDBY_REFILL_DELAY);
    Ok(())
}

// Fit each axis in physical pixels. A window prepared at the Basic size may
// be much taller after promotion to Scientific. The OS cascade can also put
// the bottom row behind the taskbar. Never assume a zero or positive origin.
fn fit_axis(start: i32, size: u32, origin: i32, span: u32, gap: u32) -> (i32, u32) {
    if span == 0 || size == 0 {
        return (start, size);
    }
    let length = if size > span && span > gap.saturating_mul(2) {
        span - 2 * gap
    } else {
        size.min(span)
    };
    let margin = gap.min((span - length) / 2);
    let lower = origin.saturating_add_unsigned(margin);
    let upper = origin.saturating_add_unsigned(span - length - margin);
    (start.clamp(lower, upper), length)
}

fn fit_work_area(win: &WebviewWindow) {
    let Ok(Some(mon)) = win.current_monitor() else {
        return;
    };
    let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) else {
        return;
    };
    let area = mon.work_area();
    let gap = (8.0 * mon.scale_factor()).round() as u32;
    let (x, width) = fit_axis(pos.x, size.width, area.position.x, area.size.width, gap);
    let (y, height) = fit_axis(pos.y, size.height, area.position.y, area.size.height, gap);
    // Even a frameless resizable window can have invisible Windows borders.
    // set_size changes the client. Do not grow the other axis by the frame.
    if width != size.width || height != size.height {
        if let Ok(inner) = win.inner_size() {
            let w = inner.width.saturating_sub(size.width - width).max(1);
            let h = inner.height.saturating_sub(size.height - height).max(1);
            let _ = win.set_size(tauri::PhysicalSize::new(w, h));
        }
    }
    if x != pos.x || y != pos.y {
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    }
}

fn reveal_window(win: &WebviewWindow) {
    fit_work_area(win);
    let _ = win.show();
    let _ = win.set_focus();
}

/// A timer left behind by a closed window must not reveal its replacement.
fn schedule_reveal(app: &AppHandle, label: String) {
    let ticket = lock_minis(&app.state::<AppState>())
        .ok()
        .and_then(|reg| reg.awaiting_paint.get(&label).copied());
    let Some(ticket) = ticket else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(REVEAL_TIMEOUT);
        let state = app.state::<AppState>();
        let due = state
            .minis
            .lock()
            .map(|mut reg| reg.take_timeout(&label, ticket))
            .unwrap_or(false);
        if due {
            if let Some(win) = app.get_webview_window(&label) {
                reveal_window(&win);
            }
        }
    });
}

/// Prepare the standby Mini after `delay`, off the caller's thread.
pub fn schedule_standby(app: &AppHandle, delay: Duration) {
    if app.state::<AppState>().smoke_test {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(delay);
        prepare_standby_mini(&app);
    });
}

/// True while any window other than `except` is shown or about to be. The hidden
/// standby never counts; a promoted one counts from promotion on.
fn app_in_use(app: &AppHandle, except: &str) -> bool {
    let awaiting = match app.state::<AppState>().minis.lock() {
        Ok(reg) => reg.awaiting_paint.clone(),
        Err(_) => return true,
    };
    app.webview_windows().iter().any(|(label, win)| {
        label != except && (awaiting.contains_key(label) || win.is_visible().unwrap_or(false))
    })
}

/// Build the single hidden standby Mini. It loads and parks before reading any
/// stored data, so promotion boots it on current settings, history and session.
fn prepare_standby_mini(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(_launch) = state.window_launch.lock() else {
        return;
    };
    let (label, promote) = {
        let Ok(mut reg) = state.minis.lock() else {
            return;
        };
        if state.smoke_test || reg.exiting || reg.standby.is_some() || reg.standby_building {
            return;
        }
        reg.standby_building = true;
        let label = reg.next_label("standby");
        let (promote, receiver) = mpsc::channel();
        // Register the receiver first: the page may ask for it before build() returns.
        reg.standby_inbox.insert(label.clone(), receiver);
        (label, promote)
    };
    let finish = |standby: Option<StandbyMini>| -> bool {
        let Ok(mut reg) = state.minis.lock() else {
            return false;
        };
        reg.standby_building = false;
        match standby {
            Some(standby) if !reg.exiting => {
                reg.standby = Some(standby);
                true
            }
            Some(standby) => {
                reg.standby_inbox.remove(&standby.label);
                false
            }
            None => false,
        }
    };
    if !keep_in_tray(app) && !app_in_use(app, "") {
        if let Ok(mut reg) = state.minis.lock() {
            reg.standby_inbox.remove(&label);
        }
        finish(None);
        return;
    }
    let settings = load_settings_doc(&state.store);
    let mode = settings
        .as_ref()
        .map(|s| s.mini_default_mode)
        .unwrap_or_default();
    let mon_h = monitor_logical_height(app.primary_monitor().ok().flatten(), false);
    let (width, height, _) = resolve_mini_launch_size(mode, settings.as_ref(), mon_h);
    let builder = WebviewWindowBuilder::new(
        app,
        label.clone(),
        WebviewUrl::App("index.html?standby=1".into()),
    )
    .title(MINI_STANDBY_TITLE)
    .additional_browser_args(WEBVIEW_ARGS)
    .decorations(false)
    .inner_size(width, height)
    .min_inner_size(MINI_MIN_WIDTH.min(width), MINI_MIN_HEIGHT.min(height))
    .resizable(true)
    .always_on_top(false)
    .visible(false)
    .focused(false)
    .background_color(launch_surface(
        None,
        state.initial_contrast.as_deref(),
        settings.as_ref(),
    ));
    match build_window(app, builder) {
        Ok(win) => {
            let kept = finish(Some(StandbyMini {
                label: label.clone(),
                promote,
            }));
            if !kept {
                let _ = win.destroy();
            }
        }
        Err(_) => {
            if let Ok(mut reg) = state.minis.lock() {
                reg.standby_inbox.remove(&label);
            }
            finish(None);
        }
    }
}

#[cfg(windows)]
fn keep_in_tray(app: &AppHandle) -> bool {
    crate::desktop::resident(app)
}

#[cfg(not(windows))]
fn keep_in_tray(_: &AppHandle) -> bool {
    false
}

/// Retire the parked Mini on final close unless the tray owns the session.
/// A closed calculator is always destroyed, including its active document.
pub fn on_window_destroyed(app: &AppHandle, label: &str) {
    let in_use = keep_in_tray(app) || app_in_use(app, label);
    let state = app.state::<AppState>();
    let retire = {
        let Ok(mut reg) = state.minis.lock() else {
            return;
        };
        reg.forget(label);
        if in_use {
            None
        } else {
            reg.exiting = true;
            reg.standby_inbox.clear();
            reg.standby.take()
        }
    };
    if let Some(standby) = retire {
        if let Some(win) = app.get_webview_window(&standby.label) {
            let _ = win.destroy();
        }
    }
}

/// Reveal only the caller, once. A smoke window is never registered here.
#[tauri::command]
pub fn window_ready(window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    let pending = lock_minis(&state)?.take_awaiting(window.label());
    if pending {
        reveal_window(&window);
    }
    Ok(())
}

/// A standby page parks here before reading stored data. `None` means this
/// window is not a standby and boots normally; an error means it was retired.
#[tauri::command]
pub async fn mini_standby_wait(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<MiniPromotion>, String> {
    let receiver = lock_minis(&state)?.standby_inbox.remove(window.label());
    let Some(receiver) = receiver else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || receiver.recv())
        .await
        .map_err(|_| "mini_retired".to_string())?
        .map(Some)
        .map_err(|_| "mini_retired".to_string())
}

fn build_window<'a>(
    app: &'a AppHandle,
    builder: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) -> tauri::Result<WebviewWindow> {
    #[cfg(windows)]
    {
        let mark = crate::desktop::window_mark(app);
        let window = builder.icon(mark.image())?.build()?;
        // WebView2 creation pumps messages. A settings write can update the
        // other windows before this new (often parked) one is registered.
        let latest = crate::desktop::window_mark(app);
        if latest != mark {
            let _ = window.set_icon(latest.image());
        }
        Ok(window)
    }
    #[cfg(not(windows))]
    match app.default_window_icon() {
        Some(icon) => builder.icon(icon.clone())?.build(),
        None => builder.build(),
    }
}

/// Helper to create or focus the full desktop main window.
pub fn open_or_focus_main_window(app: &AppHandle, smoke_test: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _launch = state
        .window_launch
        .lock()
        .map_err(|_| "window_unavailable")?;
    if let Some(win) = app.get_webview_window("main") {
        if lock_minis(&state)?.awaiting_paint.contains_key("main") {
            return Ok(());
        }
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
    let mut path = String::from("index.html");
    append_display_query(
        &mut path,
        state.initial_theme.as_deref(),
        state.initial_lang.as_deref(),
        state.initial_scale.as_deref(),
        state.initial_contrast.as_deref(),
    );
    let settings = load_settings_doc(&state.store);
    append_stored_contrast(&mut path, settings.as_ref());
    let surface = launch_surface(
        state.initial_theme.as_deref(),
        state.initial_contrast.as_deref(),
        settings.as_ref(),
    );
    let wait_for_frame = cfg!(windows) && !smoke_test;
    if wait_for_frame {
        lock_minis(&state)?.wait_for_paint("main".into());
    }
    // Choose the main viewport before the first layout. Leave space for the
    // taskbar and the invisible resize frame at laptop DPI settings.
    let (width, height) = if wait_for_frame {
        app.primary_monitor()
            .ok()
            .flatten()
            .map(|mon| {
                let size = mon.work_area().size.to_logical::<f64>(mon.scale_factor());
                (
                    (size.width - 32.0).clamp(360.0, 1320.0),
                    (size.height - 32.0).clamp(560.0, 820.0),
                )
            })
            .unwrap_or((1320.0, 820.0))
    } else {
        (1320.0, 820.0)
    };
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App(path.into()))
        .title(title)
        .additional_browser_args(WEBVIEW_ARGS)
        .decorations(false)
        .inner_size(width, height)
        .min_inner_size(360.0, 560.0)
        .background_color(surface)
        .visible(!smoke_test && !wait_for_frame);
    if let Err(e) = build_window(app, builder) {
        lock_minis(&state)?.take_awaiting("main");
        return Err(format!("failed to open main window: {e}"));
    }
    if wait_for_frame {
        schedule_reveal(app, "main".into());
    }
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
        #[cfg(windows)]
        desktop_tray: crate::desktop::available(window.app_handle()),
    }
}

// Do not tie up the async executor waiting on a build, the launch lock or a
// WebView message. The parked page still needs it to accept its promotion.
async fn window_task<F>(task: F) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| "window_unavailable".to_string())?
}

#[tauri::command]
pub async fn open_mini_window(
    app: AppHandle,
    theme: Option<String>,
    lang: Option<String>,
    view: Option<String>,
) -> Result<(), String> {
    let view = view.as_deref().and_then(parse_mini_view);
    window_task(move || launch_mini_window(&app, theme.as_deref(), lang.as_deref(), view, false))
        .await
}

#[tauri::command]
pub async fn open_new_mini_window(
    app: AppHandle,
    theme: Option<String>,
    lang: Option<String>,
    view: Option<String>,
) -> Result<(), String> {
    let view = view.as_deref().and_then(parse_mini_view);
    window_task(move || launch_mini_window(&app, theme.as_deref(), lang.as_deref(), view, true))
        .await
}

/// A Mini opens only as Basic (`standard`) or Scientific Pro (`scientific`).
fn parse_mini_view(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "standard" => Some("standard"),
        "scientific" => Some("scientific"),
        _ => None,
    }
}

// The contents, reading column and outline fit together from 76 rem.
// Work in logical units so a high-DPI laptop uses the two-column layout
// when the full width would leave no room for the window frame.
fn manual_viewport(width: f64, height: f64) -> (f64, f64) {
    (
        (width - 40.0).clamp(480.0, 1480.0),
        (height - 76.0).clamp(420.0, 940.0),
    )
}

#[tauri::command]
pub async fn open_manual_window(
    app: AppHandle,
    window: WebviewWindow,
    theme: Option<String>,
    lang: Option<String>,
    scale: Option<String>,
    contrast: Option<String>,
) -> Result<(), String> {
    window_task(move || {
        let state = app.state::<AppState>();
        let _launch = state
            .window_launch
            .lock()
            .map_err(|_| "manual_window_failed")?;
        if let Some(existing) = app.get_webview_window("manual") {
            if lock_minis(&state)?.awaiting_paint.contains_key("manual") {
                return Ok(());
            }
            let _ = existing.unminimize();
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(());
        }
        let mut url = "manual/index.html".to_string();
        append_display_query(
            &mut url,
            theme.as_deref(),
            lang.as_deref(),
            scale.as_deref(),
            contrast.as_deref(),
        );
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| app.primary_monitor().ok().flatten());
        let (width, height) = monitor
            .as_ref()
            .map(|mon| {
                let size = mon.work_area().size.to_logical::<f64>(mon.scale_factor());
                manual_viewport(size.width, size.height)
            })
            .unwrap_or((1020.0, 740.0));
        let builder = WebviewWindowBuilder::new(&app, "manual", WebviewUrl::App(url.into()))
            .title("Portable Calculator Tool — User Manual")
            .additional_browser_args(WEBVIEW_ARGS)
            .inner_size(width, height)
            .min_inner_size(480.0, 420.0)
            .background_color(launch_surface(theme.as_deref(), contrast.as_deref(), None))
            .visible(false)
            // A hidden WebView can otherwise take input from the calculator
            // while the reader is still preparing its first frame.
            .focused(false)
            .resizable(true);
        // Use the same first-frame handoff as the main window on Windows.
        // Register before creation, which can pump the WebView event loop.
        if cfg!(windows) {
            lock_minis(&state)?.wait_for_paint("manual".into());
        }
        let reader = match build_window(&app, builder) {
            Ok(reader) => reader,
            Err(_) => {
                lock_minis(&state)?.take_awaiting("manual");
                return Err("manual_window_failed".into());
            }
        };
        if let (Some(mon), Ok(frame)) = (monitor, reader.outer_size()) {
            let area = mon.work_area();
            let x = area.position.x + (area.size.width.saturating_sub(frame.width) / 2) as i32;
            let y = area.position.y + (area.size.height.saturating_sub(frame.height) / 2) as i32;
            let _ = reader.set_position(tauri::PhysicalPosition::new(x, y));
        }
        if cfg!(windows) {
            schedule_reveal(&app, "manual".into());
        } else {
            reveal_window(&reader);
        }
        Ok(())
    })
    .await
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
pub fn window_resize_mini(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    mode: Option<String>,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    if !window.label().starts_with("mini-") {
        return Err("mini_unavailable".into());
    }
    let settings = load_settings_doc(&state.store);
    let mon = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());
    let mon_h = monitor_logical_height(mon, mode.as_deref() == Some("scientific-drag"));
    let (w, h) = resolve_mini_resize_size(mode.as_deref(), width, height, settings.as_ref(), mon_h)
        .map_err(String::from)?;
    window
        .set_min_size(Some(tauri::LogicalSize::new(
            MINI_MIN_WIDTH.min(w),
            MINI_MIN_HEIGHT.min(h),
        )))
        .map_err(|_| "window_unavailable")?;
    window
        .set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, h)))
        .map_err(|_| "window_unavailable".to_string())?;
    if mode.as_deref() != Some("scientific-drag") {
        fit_work_area(&window);
    }
    Ok(())
}

#[tauri::command]
pub async fn open_main_window(app: AppHandle) -> Result<(), String> {
    window_task(move || open_or_focus_main_window(&app, false)).await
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

#[cfg(windows)]
fn saved_icon(app: &AppHandle, doc: Doc, json: Option<&str>) {
    if doc != Doc::Settings {
        return;
    }
    let settings = json.and_then(|s| serde_json::from_str::<SettingsDoc>(s).ok());
    let choice = crate::desktop::Launcher::from_settings(settings.as_ref(), system_prefers_light);
    crate::desktop::update_icon(app, Some(choice));
}

#[tauri::command]
pub fn store_save(
    _app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    json: String,
) -> StoreMutationOutcome {
    let Some(doc) = Doc::parse(&name) else {
        return StoreMutationOutcome::err(StoreError::UnknownDoc);
    };
    match state.store.save(doc, &json) {
        Ok(canonical) => {
            #[cfg(windows)]
            saved_icon(&_app, doc, Some(&canonical));
            StoreMutationOutcome::ok_doc(canonical)
        }
        Err(err) => StoreMutationOutcome::err(err),
    }
}

#[tauri::command]
pub fn store_save_if(
    _app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    expected: Option<String>,
    json: String,
) -> StoreMutationOutcome {
    let Some(doc) = Doc::parse(&name) else {
        return StoreMutationOutcome::err(StoreError::UnknownDoc);
    };
    match state.store.save_if(doc, expected.as_deref(), &json) {
        Ok(canonical) => {
            #[cfg(windows)]
            saved_icon(&_app, doc, Some(&canonical));
            StoreMutationOutcome::ok_doc(canonical)
        }
        Err(err) => StoreMutationOutcome::err(err),
    }
}

/// The automatic History clean-up only: saves the history if it is unchanged and the settings
/// document still holds the text its period was read from (see
/// `DocStore::save_history_if_settings`).
#[tauri::command]
pub fn store_save_history_if_settings(
    state: State<'_, AppState>,
    expected: Option<String>,
    json: String,
    settings: String,
) -> StoreMutationOutcome {
    match state
        .store
        .save_history_if_settings(expected.as_deref(), &json, &settings)
    {
        Ok(canonical) => StoreMutationOutcome::ok_doc(canonical),
        Err(err) => StoreMutationOutcome::err(err),
    }
}

#[tauri::command]
pub fn store_clear(
    _app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> StoreMutationOutcome {
    let Some(doc) = Doc::parse(&name) else {
        return StoreMutationOutcome::err(StoreError::UnknownDoc);
    };
    match state.store.clear(doc) {
        Ok(backup) => {
            #[cfg(windows)]
            saved_icon(&_app, doc, None);
            StoreMutationOutcome::ok_backup(backup)
        }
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

/// Saves a note only if the stored one still equals `expected` (`None`: only if there is none).
#[tauri::command]
pub fn note_save_if(
    state: State<'_, AppState>,
    id: String,
    expected: Option<String>,
    json: String,
) -> StoreMutationOutcome {
    match state.store.save_note_if(&id, expected.as_deref(), &json) {
        Ok(canonical) => StoreMutationOutcome::ok_doc(canonical),
        Err(err) => StoreMutationOutcome::err(err),
    }
}

/// Deletes a note only if the stored one still equals `expected`.
#[tauri::command]
pub fn note_delete_if(
    state: State<'_, AppState>,
    id: String,
    expected: String,
) -> StoreMutationOutcome {
    match state.store.delete_note_if(&id, &expected) {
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
        // Closing the last window lets WebView2 release its child windows before the event loop exits.
        if let Some(window) = app.get_webview_window("main") {
            if window.close().is_ok() {
                return;
            }
        }
        eprintln!("SMOKE_TEST_FAIL {SMOKE_SENTINEL} could not close the smoke window");
        app.exit(1);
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
    fn manual_uses_available_desktop_width_with_room_for_the_title_bar() {
        assert_eq!(manual_viewport(1920.0, 1040.0), (1480.0, 940.0));
        assert_eq!(manual_viewport(1366.0, 728.0), (1326.0, 652.0));
        assert_eq!(manual_viewport(1280.0, 680.0), (1240.0, 604.0));
        assert_eq!(manual_viewport(1024.0, 544.0), (984.0, 468.0));
        assert_eq!(manual_viewport(760.0, 1140.0), (720.0, 940.0));
    }

    #[test]
    fn placement_respects_scaled_taskbars_and_negative_origins() {
        assert_eq!(fit_axis(225, 884, 0, 1020, 10), (126, 884));
        assert_eq!(fit_axis(46, 1025, 0, 1020, 10), (10, 1000));
        assert_eq!(fit_axis(-2000, 410, -1920, 1920, 12), (-1908, 410));
        assert_eq!(fit_axis(-350, 410, -1920, 1920, 12), (-422, 410));
        assert_eq!(fit_axis(20, 1000, 48, 1003, 10), (49, 1000));
        assert_eq!(fit_axis(316, 400, 0, 800, 8), (316, 400));
        assert_eq!(fit_axis(22, 400, 100, 0, 8), (22, 400));
    }

    #[test]
    fn a_reopened_main_window_ignores_the_previous_reveal_timeout() {
        let mut reg = MiniRegistry::new();
        reg.wait_for_paint("main".into());
        let old = reg.awaiting_paint["main"];
        reg.forget("main");
        reg.wait_for_paint("main".into());
        assert!(!reg.take_timeout("main", old));
        assert!(reg.take_awaiting("main"));
        assert!(!reg.take_awaiting("main"));
    }

    #[test]
    fn a_pending_manual_does_not_block_minis_or_reveal_a_later_reader() {
        let mut reg = MiniRegistry::new();
        reg.wait_for_paint("main".into());
        reg.wait_for_paint("manual".into());
        let old = reg.awaiting_paint["manual"];
        assert!(!reg.mini_opening());
        reg.forget("manual");
        reg.wait_for_paint("manual".into());
        assert!(!reg.take_timeout("manual", old));
        for kind in ["window", "standby"] {
            let label = reg.next_label(kind);
            reg.wait_for_paint(label.clone());
            assert!(reg.mini_opening());
            assert!(reg.take_awaiting(&label));
            assert!(!reg.mini_opening());
        }
        assert!(reg.take_awaiting("manual"));
        assert!(!reg.take_awaiting("manual"));
        assert!(reg.take_awaiting("main"));
    }

    #[test]
    fn fifty_minis_include_pending_windows_and_reuse_closed_slots() {
        let mut opening = [false; MINI_LIMIT];
        let mut live = std::collections::HashSet::new();
        for slot in 0..MINI_LIMIT {
            assert_eq!(
                reserve_mini_slot(&mut opening, |i| live.contains(&i)),
                Ok(slot)
            );
            if slot % 2 == 0 {
                live.insert(slot);
                opening[slot] = false;
            }
        }
        assert_eq!(
            reserve_mini_slot(&mut opening, |i| live.contains(&i)),
            Err("mini_limit")
        );
        live.remove(&6);
        assert_eq!(
            reserve_mini_slot(&mut opening, |i| live.contains(&i)),
            Ok(6)
        );
    }

    #[test]
    fn late_reveal_and_close_do_not_touch_a_reused_slot() {
        let mut reg = MiniRegistry::new();
        let first = reg.next_label("window");
        reg.slots[0] = Some(first.clone());
        reg.wait_for_paint(first.clone());
        reg.forget(&first);
        let second = reg.next_label("window");
        reg.slots[0] = Some(second.clone());
        reg.wait_for_paint(second.clone());
        assert!(!reg.take_awaiting(&first));
        reg.forget(&first);
        assert_eq!(reg.slots[0].as_ref(), Some(&second));
        assert!(reg.take_awaiting(&second));
    }

    #[test]
    fn promoted_standby_keeps_its_label_in_the_reused_slot() {
        let mut reg = MiniRegistry::new();
        let (promote, receiver) = mpsc::channel();
        reg.standby_inbox
            .insert("mini-standby-1".to_string(), receiver);
        reg.standby = Some(StandbyMini {
            label: "mini-standby-1".to_string(),
            promote,
        });
        reg.slots[1] = Some("mini-standby-1".to_string());
        reg.wait_for_paint("mini-standby-1".to_string());
        assert!(reg.take_awaiting("mini-standby-1"));
        assert!(!reg.take_awaiting("mini-standby-1"));
        reg.forget("mini-standby-1");
        assert!(reg.slots.iter().all(Option::is_none));
        assert!(reg.standby.is_none() && reg.standby_inbox.is_empty());
    }

    #[test]
    fn native_surfaces_match_theme_canvas_tokens() {
        assert_eq!(
            theme_surface("terminal", false),
            Color(0x0E, 0x0F, 0x12, 255)
        );
        assert_eq!(theme_surface("terminal", true), Color(0, 0, 0, 255));
        assert_eq!(
            theme_surface("daylight", false),
            Color(0xF4, 0xF1, 0xEA, 255)
        );
        assert_eq!(theme_surface("retro", true), Color(0xD4, 0xD0, 0xC8, 255));
        let normal: SettingsDoc =
            serde_json::from_str(r#"{"schemaVersion":2,"contrast":"normal","theme":"retro"}"#)
                .unwrap();
        assert_eq!(
            launch_surface(None, None, Some(&normal)),
            Color(0xC0, 0xC0, 0xC0, 255)
        );
        assert_eq!(
            launch_surface(Some("daylight"), Some("more"), Some(&normal)),
            Color(0xFB, 0xF8, 0xF1, 255)
        );
        assert_eq!(launch_surface(None, None, None), Color(0, 0, 0, 255));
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
        append_display_query(
            &mut path,
            Some("retro"),
            Some("ar"),
            Some("150"),
            Some("more"),
        );
        assert_eq!(
            path,
            "index.html?theme=retro&lang=ar&scale=150&contrast=more"
        );

        let mut mini = String::from("index.html?mini=1&slot=1&view=standard");
        append_display_query(
            &mut mini,
            Some("neon&x=1"),
            Some("en"),
            Some("999"),
            Some("high"),
        );
        assert_eq!(
            mini,
            "index.html?mini=1&slot=1&view=standard&lang=en&contrast=more"
        );

        let mut plain = String::from("index.html");
        append_display_query(&mut plain, None, None, None, None);
        assert_eq!(plain, "index.html");
    }

    #[test]
    fn mini_launch_and_resize_sizes_respect_monitor_and_saved_prefs() {
        // Default Scientific Pro Mini fits pocket-hardware proportions on standard displays
        // and clamps cleanly to <= 0.82 * monitor logical height on tight DPI displays.
        for (monitor, expected) in [
            (None, (336.0, 752.0, false)),
            (Some(1080.0), (336.0, 752.0, false)),
            (Some(864.0), (315.0, 707.0, false)),
            (Some(768.0), (278.0, 628.0, false)),
            (Some(720.0), (260.0, 590.0, false)),
            (Some(614.4), (219.0, 503.0, false)),
        ] {
            assert_eq!(
                resolve_mini_launch_size(MiniDefaultMode::Scientific, None, monitor),
                expected
            );
        }

        // Empty settings (fresh install / ephemeral visual QA store) use clean defaults.
        assert_eq!(
            resolve_mini_launch_size(MiniDefaultMode::Standard, None, Some(1080.0)),
            (380.0, 590.0, false)
        );
        assert_eq!(
            resolve_mini_launch_size(MiniDefaultMode::Scientific, None, Some(1080.0)),
            (336.0, 752.0, false)
        );

        // Basic Mini with remembered History open widens automatically when no width is saved.
        let hist_only: SettingsDoc =
            serde_json::from_str(r#"{"schemaVersion":1,"miniBasicHistoryOpen":true}"#).unwrap();
        assert_eq!(
            resolve_mini_launch_size(MiniDefaultMode::Standard, Some(&hist_only), Some(1080.0)),
            (655.0, 590.0, true)
        );

        // A legacy rectangle inscribes the face, then applies the monitor cap.
        let saved: SettingsDoc = serde_json::from_str(
            r#"{"schemaVersion":1,"miniBasicWidth":700,"miniBasicHeight":640,"miniBasicHistoryOpen":true,"miniSciWidth":390,"miniSciHeight":680}"#,
        )
        .unwrap();
        assert_eq!(
            resolve_mini_launch_size(MiniDefaultMode::Standard, Some(&saved), Some(1080.0)),
            (700.0, 640.0, true)
        );
        assert_eq!(
            resolve_mini_launch_size(MiniDefaultMode::Scientific, Some(&saved), Some(720.0)),
            (260.0, 590.0, false)
        );

        // Programmatic resize preserves bounds and validates mode names.
        assert_eq!(
            scientific_mini_size(Some(292.0), Some(656.0), 1080.0, false),
            scientific_mini_size(Some(292.0), Some(655.0), 1080.0, true)
        );
        assert_eq!(
            resolve_mini_resize_size(Some("standard"), None, None, Some(&saved), Some(1080.0)),
            Ok((380.0, 640.0))
        );
        assert_eq!(
            resolve_mini_resize_size(
                Some("standard-wide"),
                None,
                None,
                Some(&saved),
                Some(1080.0)
            ),
            Ok((700.0, 640.0))
        );
        assert_eq!(
            resolve_mini_resize_size(Some("scientific"), None, None, Some(&saved), Some(1080.0)),
            Ok((302.0, 679.0))
        );
        for (w, h) in [(409.0, 810.0), (350.0, 945.0), (700.0, 1600.0)] {
            let (width, height) = resolve_mini_resize_size(
                Some("scientific-drag"),
                Some(w),
                Some(h),
                None,
                Some(1080.0),
            )
            .unwrap();
            assert!((height - MINI_SCI_TITLE - width * MINI_SCI_RISE).abs() <= 0.5);
            assert!(height <= 1080.0);
            assert_eq!(
                scientific_mini_size(Some(width), Some(height), 1080.0, true),
                (width, height)
            );
        }
        assert_eq!(
            resolve_mini_resize_size(Some("custom"), Some(200.0), Some(2000.0), None, None),
            Ok((290.0, 1400.0))
        );
        assert_eq!(
            resolve_mini_resize_size(Some("invalid"), None, None, None, None),
            Err("invalid_mini_mode")
        );
    }
}

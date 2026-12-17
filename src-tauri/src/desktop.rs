//! Windows-only tray and last-window policy. A parked WebView has no channel
//! and cannot become a calculator until the normal Mini promotion path runs.
#![forbid(unsafe_code)]

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    ipc::Channel,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WebviewWindow, Wry,
};

use crate::commands::{
    launch_mini_window, open_or_focus_main_window, parse_valid_lang, system_prefers_light, AppState,
};
use pcalc_api::store::SettingsDoc;

const ICON: &str = "pcalc-tray";
const OPEN: &str = "pcalc-open";
const BASIC: &str = "pcalc-basic";
const SCIENTIFIC: &str = "pcalc-scientific";
const QUIT: &str = "pcalc-quit";

// Native menu text stays available after the last document is gone. Neither
// a stored file nor an IPC payload can supply a label or an action to Windows.
fn labels(lang: &str) -> [&'static str; 4] {
    match lang {
        "ar" | "ar-XB" => [
            "فتح الحاسبة",
            "حاسبة أساسية مصغّرة جديدة",
            "حاسبة علمية مصغّرة جديدة",
            "إنهاء التطبيق بالكامل",
        ],
        "de" => [
            "Rechner öffnen",
            "Neuer Standard-Mini",
            "Neuer wissenschaftlicher Mini",
            "Vollständig beenden",
        ],
        "es" => [
            "Abrir la calculadora",
            "Nueva mini básica",
            "Nueva mini científica",
            "Salir por completo",
        ],
        "fr" => [
            "Ouvrir la calculatrice",
            "Nouvelle mini-calculatrice simple",
            "Nouvelle mini-calculatrice scientifique",
            "Quitter complètement",
        ],
        "it" => [
            "Apri la calcolatrice",
            "Nuova mini calcolatrice di base",
            "Nuova mini calcolatrice scientifica",
            "Esci completamente",
        ],
        "pt-BR" => [
            "Abrir calculadora",
            "Nova mini calculadora básica",
            "Nova mini calculadora científica",
            "Sair completamente",
        ],
        "ru" => [
            "Открыть калькулятор",
            "Новый обычный мини-калькулятор",
            "Новый научный мини-калькулятор",
            "Полностью выйти",
        ],
        "tr" => [
            "Hesap makinesini aç",
            "Yeni temel mini hesap makinesi",
            "Yeni bilimsel mini hesap makinesi",
            "Tamamen çık",
        ],
        "zh-Hans" => [
            "打开计算器",
            "新建基础迷你计算器",
            "新建科学迷你计算器",
            "完全退出",
        ],
        "ja" => [
            "電卓を開く",
            "標準ミニ電卓を開く",
            "関数ミニ電卓を開く",
            "完全に終了",
        ],
        "ko" => [
            "계산기 열기",
            "새 기본 미니 계산기",
            "새 공학용 미니 계산기",
            "완전히 종료",
        ],
        _ => [
            "Open calculator",
            "New Basic Mini",
            "New Scientific Mini",
            "Quit completely",
        ],
    }
}

struct Desktop {
    items: [MenuItem<Wry>; 4],
    session: Mutex<Session>,
}

impl Desktop {
    fn localize(&self, lang: &str) {
        for (item, text) in self.items.iter().zip(labels(lang)) {
            let _ = item.set_text(text);
        }
    }
}

// The executable and its shortcuts retain the gold application identity. Only
// trusted, built-in RGBA images can reach the live taskbar and tray APIs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Mark {
    #[default]
    Gold,
    Daylight,
    Retro,
}

impl Mark {
    pub(crate) fn image(self) -> tauri::image::Image<'static> {
        match self {
            Self::Gold => tauri::include_image!("../web/src/install-icons/192x192.png"),
            Self::Daylight => {
                tauri::include_image!("../web/src/install-icons/daylight/192x192.png")
            }
            Self::Retro => tauri::include_image!("../web/src/install-icons/retro/192x192.png"),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Launcher {
    mark: Mark,
    follows_system: bool,
}

impl Launcher {
    pub(crate) fn from_settings(doc: Option<&SettingsDoc>, light: impl FnOnce() -> bool) -> Self {
        let Some(doc) = doc else {
            return Self::default();
        };
        let choice = doc
            .card_layouts
            .get("appearance")
            .and_then(|value| value.get("launcher"))
            .and_then(|value| value.as_str());
        let requested = match choice {
            Some("auto") => doc.theme.as_str(),
            Some("daylight") => "daylight",
            Some("retro") => "retro",
            _ => "obsidian",
        };
        let mark = match requested {
            "daylight" => Mark::Daylight,
            "retro" => Mark::Retro,
            "system" if light() => Mark::Daylight,
            _ => Mark::Gold,
        };
        Self {
            mark,
            follows_system: requested == "system",
        }
    }
}

pub(crate) fn window_mark(app: &AppHandle) -> Mark {
    let state = app.state::<AppState>();
    state
        .launcher
        .lock()
        .map(|launch| launch.mark)
        .unwrap_or_default()
}

// Successful document writes and OS notifications can arrive even without
// the tray enabled. Never hold a lock across a call into the window system.
pub(crate) fn update_icon(app: &AppHandle, saved: Option<Launcher>) {
    let state = app.state::<AppState>();
    let mark = {
        let Ok(mut current) = state.launcher.lock() else {
            return;
        };
        let previous = current.mark;
        if let Some(next) = saved {
            *current = next;
        } else if current.follows_system {
            current.mark = if system_prefers_light() {
                Mark::Daylight
            } else {
                Mark::Gold
            };
        }
        if previous == current.mark {
            return;
        }
        current.mark
    };
    let icon = mark.image();
    for window in app.webview_windows().into_values() {
        let _ = window.set_icon(icon.clone());
    }
    if let Some(tray) = app.tray_by_id(ICON) {
        let _ = tray.set_icon(Some(icon));
    }
}

pub fn install(app: &AppHandle, lang: &str, qa: bool) -> tauri::Result<()> {
    let icon = window_mark(app).image();
    let texts = labels(lang);
    let make = |id, index: usize| MenuItem::with_id(app, id, texts[index], true, None::<&str>);
    let items = [
        make(OPEN, 0)?,
        make(BASIC, 1)?,
        make(SCIENTIFIC, 2)?,
        make(QUIT, 3)?,
    ];
    let line = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&items[0], &items[1], &items[2], &line, &items[3]])?;
    TrayIconBuilder::with_id(ICON)
        .icon(icon)
        .tooltip(if qa {
            "PCT Tray QA"
        } else {
            "Portable Calculator Tool"
        })
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| dispatch(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                dispatch(tray.app_handle(), OPEN);
            }
        })
        .build(app)?;
    app.manage(Desktop {
        items,
        session: Mutex::default(),
    });
    Ok(())
}

fn dispatch(app: &AppHandle, action: &str) {
    let mode = match action {
        OPEN => None,
        BASIC => Some("standard"),
        SCIENTIFIC => Some("scientific"),
        QUIT => return quit(app),
        _ => return,
    };
    let app = app.clone();
    // Like forwarded Calculator-key launches, never build in a window procedure.
    tauri::async_runtime::spawn_blocking(move || {
        if quitting(&app) {
            return;
        }
        if let Some(view) = mode {
            if launch_mini_window(&app, None, None, Some(view), true).is_ok() {
                return;
            }
        }
        let _ = open_or_focus_main_window(&app, false);
    });
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Signal {
    Ask,
    Flush,
    Quit,
    Resume,
    Keep,
    Stop,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Reply {
    Review,
    Cancel,
    Ready,
    Quit,
}

#[derive(Default, PartialEq, Eq)]
enum Phase {
    #[default]
    Open,
    Asking,
    Closing,
    Saved,
}

struct Peer {
    events: Channel<Signal>,
    phase: Phase,
}

type Notice = (Channel<Signal>, Signal);

#[derive(Default)]
struct Session {
    // None means the first last-window explanation has not been answered.
    keep: Option<bool>,
    peers: HashMap<String, Peer>,
    quitting: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Outcome {
    Wait,
    Close,
    Exit,
}

impl Session {
    fn begin(&mut self, label: &str) -> Option<Notice> {
        // A visible first-close prompt still owns the decision if a new
        // Mini opens and closes before the user replies. Windows that are
        // only saving their work do not count as an open calculator.
        let last = !self
            .peers
            .iter()
            .any(|(key, p)| key != label && matches!(p.phase, Phase::Open | Phase::Asking));
        let peer = self.peers.get_mut(label)?;
        if self.quitting {
            return Some((peer.events.clone(), Signal::Quit));
        }
        let signal = match peer.phase {
            Phase::Open if last && self.keep.is_none() => {
                peer.phase = Phase::Asking;
                Signal::Ask
            }
            Phase::Asking => Signal::Ask,
            Phase::Open => {
                peer.phase = Phase::Closing;
                Signal::Flush
            }
            Phase::Closing | Phase::Saved => Signal::Flush,
        };
        Some((peer.events.clone(), signal))
    }

    fn request_quit(&mut self) -> Vec<Notice> {
        self.quitting = true;
        self.peers
            .values_mut()
            .map(|p| {
                p.phase = Phase::Closing;
                (p.events.clone(), Signal::Quit)
            })
            .collect()
    }

    fn cancel(&mut self, label: &str) -> Vec<Notice> {
        if self.quitting {
            self.quitting = false;
            return self
                .peers
                .values_mut()
                .map(|peer| {
                    peer.phase = Phase::Open;
                    (peer.events.clone(), Signal::Resume)
                })
                .collect();
        }
        if let Some(peer) = self.peers.get_mut(label) {
            peer.phase = Phase::Open;
        }
        Vec::new()
    }

    fn ready(&mut self, label: &str) -> Outcome {
        let Some(peer) = self.peers.get_mut(label) else {
            return Outcome::Wait;
        };
        if !matches!(peer.phase, Phase::Closing | Phase::Asking) {
            return Outcome::Wait;
        }
        peer.phase = Phase::Saved;
        if !self.quitting {
            return Outcome::Close;
        }
        if self.peers.values().all(|p| p.phase == Phase::Saved) {
            Outcome::Exit
        } else {
            Outcome::Wait
        }
    }

    fn notices(&self, keep: bool) -> Vec<Notice> {
        let signal = if keep { Signal::Keep } else { Signal::Stop };
        self.peers
            .values()
            .map(|p| (p.events.clone(), signal))
            .collect()
    }
}

// Never send to WebView2, build a window or drop its last IPC channel under
// the policy mutex. Each of those actions can dispatch another native event.
fn notify(notices: Vec<Notice>) {
    for (events, signal) in notices {
        let _ = events.send(signal);
    }
}

fn calculator(label: &str) -> bool {
    label == "main" || label.starts_with("mini-")
}

pub fn available(app: &AppHandle) -> bool {
    app.try_state::<Desktop>().is_some()
}

pub fn resident(app: &AppHandle) -> bool {
    app.try_state::<Desktop>().is_some_and(|d| {
        d.session
            .lock()
            .is_ok_and(|s| s.keep == Some(true) && !s.quitting)
    })
}

pub fn quitting(app: &AppHandle) -> bool {
    app.try_state::<Desktop>()
        .is_some_and(|d| d.session.lock().is_ok_and(|s| s.quitting))
}

pub fn close_requested(app: &AppHandle, label: &str) -> bool {
    let Some(desktop) = app.try_state::<Desktop>() else {
        return false;
    };
    let notice = desktop
        .session
        .lock()
        .ok()
        .and_then(|mut session| session.begin(label));
    notice.is_some_and(|(events, signal)| events.send(signal).is_ok())
}

pub fn destroyed(app: &AppHandle, label: &str) {
    let Some(desktop) = app.try_state::<Desktop>() else {
        return;
    };
    let Ok(mut session) = desktop.session.lock() else {
        return;
    };
    let peer = session.peers.remove(label);
    let done = session.quitting
        && peer.as_ref().is_some_and(|p| p.phase != Phase::Saved)
        && session.peers.values().all(|p| p.phase == Phase::Saved);
    drop(session);
    drop(peer);
    if done {
        app.exit(0);
    }
}

fn quit(app: &AppHandle) {
    let Some(desktop) = app.try_state::<Desktop>() else {
        return;
    };
    let notices = {
        let Ok(mut session) = desktop.session.lock() else {
            return;
        };
        if session.quitting {
            return;
        }
        session.request_quit()
    };
    if notices.is_empty() {
        // No calculator is open. Exit also retires the spare and any manual.
        app.exit(0);
    } else {
        notify(notices);
    }
}

#[derive(Serialize)]
pub struct Preference {
    keep: Option<bool>,
}

fn show_icon(app: &AppHandle, keep: bool) -> Result<(), &'static str> {
    app.tray_by_id(ICON)
        .ok_or("tray_unavailable")?
        .set_visible(keep)
        .map_err(|_| "tray_unavailable")
}

#[tauri::command]
pub fn desktop_attach(
    window: WebviewWindow,
    events: Channel<Signal>,
    keep: Option<bool>,
    lang: String,
) -> Option<Preference> {
    let app = window.app_handle();
    let desktop = app.try_state::<Desktop>()?;
    let label = window.label();
    if !calculator(label) {
        return None;
    }
    let lang = parse_valid_lang(&lang)?;
    let mut session = desktop.session.lock().ok()?;
    if session.quitting {
        return None;
    }
    if session.keep.is_none() {
        session.keep = keep;
    }
    let preference = Preference { keep: session.keep };
    let old = session.peers.insert(
        label.to_string(),
        Peer {
            events,
            phase: Phase::Open,
        },
    );
    drop(session);
    drop(old);
    desktop.localize(&lang);
    if preference.keep == Some(false) {
        let _ = show_icon(app, false);
    }
    Some(preference)
}

#[tauri::command]
pub fn desktop_preference(
    window: WebviewWindow,
    keep: Option<bool>,
    lang: Option<String>,
) -> Result<(), &'static str> {
    let app = window.app_handle();
    let desktop = app.try_state::<Desktop>().ok_or("tray_unavailable")?;
    {
        let session = desktop.session.lock().map_err(|_| "tray_unavailable")?;
        if !session.peers.contains_key(window.label()) || session.quitting {
            return Err("tray_unavailable");
        }
    }
    if let Some(lang) = lang {
        desktop.localize(&parse_valid_lang(&lang).ok_or("tray_unavailable")?);
    }
    if let Some(keep) = keep {
        show_icon(app, keep)?;
        let notices = {
            let mut session = desktop.session.lock().map_err(|_| "tray_unavailable")?;
            session.keep = Some(keep);
            session.notices(keep)
        };
        notify(notices);
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_reply(window: WebviewWindow, reply: Reply) -> Result<(), &'static str> {
    let app = window.app_handle();
    let desktop = app.try_state::<Desktop>().ok_or("tray_unavailable")?;
    let label = window.label();
    let mut session = desktop.session.lock().map_err(|_| "tray_unavailable")?;
    if !session.peers.contains_key(label) {
        return Err("tray_unavailable");
    }
    match reply {
        Reply::Review => {
            // A minimized editor must be reachable when it holds up a quit.
            if session
                .peers
                .get(label)
                .is_some_and(|p| matches!(p.phase, Phase::Closing | Phase::Asking))
            {
                drop(session);
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
        Reply::Cancel => {
            let notices = session.cancel(label);
            drop(session);
            notify(notices);
        }
        Reply::Quit => {
            drop(session);
            quit(app);
        }
        Reply::Ready => {
            let outcome = session.ready(label);
            drop(session);
            match outcome {
                Outcome::Wait => (),
                Outcome::Close => window.destroy().map_err(|_| "tray_unavailable")?,
                Outcome::Exit => app.exit(0),
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launcher_uses_only_checked_preferences_and_ignores_the_instrument_finish() {
        let read = |theme: &str, value: serde_json::Value, light| {
            let doc: SettingsDoc = serde_json::from_value(serde_json::json!({
                "schemaVersion":2, "theme":theme, "sciFinish":"retro",
                "cardLayouts":{ "appearance":{ "launcher":value } }
            }))
            .unwrap();
            Launcher::from_settings(Some(&doc), || light)
        };
        let auto = serde_json::json!("auto");
        assert_eq!(Launcher::from_settings(None, || true), Launcher::default());
        for v in [
            serde_json::json!("system"),
            serde_json::json!(null),
            serde_json::json!([]),
            serde_json::json!("obsidian"),
        ] {
            assert_eq!(read("daylight", v, true), Launcher::default());
        }
        assert_eq!(
            read("retro", serde_json::json!("daylight"), false).mark,
            Mark::Daylight
        );
        assert_eq!(
            read("terminal", serde_json::json!("retro"), true).mark,
            Mark::Retro
        );
        assert_eq!(read("retro", auto.clone(), false).mark, Mark::Retro);
        assert_eq!(read("terminal", auto.clone(), true).mark, Mark::Gold);
        for light in [false, true] {
            let choice = read("system", auto.clone(), light);
            assert!(choice.follows_system);
            assert_eq!(choice.mark, if light { Mark::Daylight } else { Mark::Gold });
        }
    }

    #[test]
    fn embedded_marks_are_distinct_rgba_images() {
        let images = [Mark::Gold, Mark::Daylight, Mark::Retro].map(Mark::image);
        for (i, image) in images.iter().enumerate() {
            assert_eq!(
                (image.width(), image.height(), image.rgba().len()),
                (192, 192, 192 * 192 * 4)
            );
            assert_ne!(image.rgba(), images[(i + 1) % images.len()].rgba());
        }
    }

    fn session(labels: &[&str]) -> Session {
        let mut state = Session::default();
        for label in labels {
            state.peers.insert(
                (*label).to_string(),
                Peer {
                    events: Channel::new(|_| Ok(())),
                    phase: Phase::Open,
                },
            );
        }
        state
    }

    #[test]
    fn last_calculator_asks_once_even_when_two_close_together() {
        let mut s = session(&["main", "mini-standby-2"]);
        assert!(s.begin("manual").is_none());
        assert_eq!(s.begin("main").unwrap().1, Signal::Flush);
        assert_eq!(s.begin("mini-standby-2").unwrap().1, Signal::Ask);
        s.cancel("mini-standby-2");
        assert_eq!(s.ready("main"), Outcome::Close);
        assert_eq!(s.ready("mini-standby-2"), Outcome::Wait);
        assert_eq!(s.begin("mini-standby-2").unwrap().1, Signal::Ask);
        s.keep = Some(true);
        assert_eq!(s.ready("mini-standby-2"), Outcome::Close);
    }

    #[test]
    fn a_new_mini_cannot_duplicate_a_pending_tray_question() {
        let mut s = session(&["main"]);
        assert_eq!(s.begin("main").unwrap().1, Signal::Ask);
        s.peers.extend(session(&["mini-window-1"]).peers);
        assert_eq!(s.begin("main").unwrap().1, Signal::Ask);
        assert_eq!(s.begin("mini-window-1").unwrap().1, Signal::Flush);
        assert_eq!(s.begin("mini-window-1").unwrap().1, Signal::Flush);
        assert_eq!(s.ready("mini-window-1"), Outcome::Close);
        assert_eq!(s.ready("mini-window-1"), Outcome::Wait);
        s.cancel("main");
        assert_eq!(s.ready("main"), Outcome::Wait);
        assert_eq!(s.begin("main").unwrap().1, Signal::Ask);
        s.keep = Some(true);
        assert_eq!(s.ready("main"), Outcome::Close);
    }

    #[test]
    fn known_choices_flush_and_do_not_prompt_again() {
        for keep in [false, true] {
            let mut s = session(&["main"]);
            s.keep = Some(keep);
            assert_eq!(s.begin("main").unwrap().1, Signal::Flush);
            assert_eq!(s.ready("main"), Outcome::Close);
            assert_eq!(s.ready("main"), Outcome::Wait);
        }
    }

    #[test]
    fn explicit_quit_waits_for_every_peer_and_cancel_ignores_late_replies() {
        let mut s = session(&["main", "mini-window-1"]);
        s.keep = Some(true);
        let requests = s.request_quit();
        assert_eq!(requests.len(), 2);
        assert!(requests.iter().all(|(_, signal)| *signal == Signal::Quit));
        assert_eq!(s.ready("main"), Outcome::Wait);
        assert_eq!(s.begin("main").unwrap().1, Signal::Quit);
        let resumes = s.cancel("mini-window-1");
        assert_eq!(resumes.len(), 2);
        assert!(resumes.iter().all(|(_, signal)| *signal == Signal::Resume));
        assert!(!s.quitting);
        assert_eq!(s.ready("mini-window-1"), Outcome::Wait);
        assert_eq!(s.request_quit().len(), 2);
        assert_eq!(s.ready("mini-window-1"), Outcome::Wait);
        assert_eq!(s.ready("main"), Outcome::Exit);
        assert!(session(&[]).request_quit().is_empty());
    }

    #[test]
    fn native_actions_are_translated_and_restricted_to_calculators() {
        for lang in [
            "ar", "de", "es", "fr", "it", "pt-BR", "ru", "tr", "zh-Hans", "ja", "ko",
        ] {
            let texts = labels(lang);
            assert!(texts
                .iter()
                .zip(labels("en"))
                .all(|(a, b)| !a.is_empty() && *a != b));
        }
        assert!(calculator("main"));
        assert!(calculator("mini-window-5"));
        assert!(calculator("mini-standby-3"));
        assert!(!calculator("manual"));
    }
}

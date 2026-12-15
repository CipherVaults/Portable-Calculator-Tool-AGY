//! Coarse local abnormal-exit evidence. No panic payload, arbitrary path,
//! exception text, backtrace, environment or document is copied to the marker.
use pcalc_store::diagnostics::{Interruption, Journal, Module, Site};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::{Manager, State};

type Shared = Arc<Mutex<Option<Journal>>>;
pub struct DesktopLog(Shared);

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Inspect,
    Enable,
    Disable,
    Clear,
}

#[derive(Serialize)]
pub struct Snapshot {
    enabled: bool,
    previous: Option<Interruption>,
}

fn version() -> [u16; 3] {
    [
        env!("CARGO_PKG_VERSION_MAJOR"),
        env!("CARGO_PKG_VERSION_MINOR"),
        env!("CARGO_PKG_VERSION_PATCH"),
    ]
    .map(|field| field.parse().unwrap_or_default())
}

fn category(source: &str) -> Module {
    // Take only a fixed enum. A build root or dependency can contain a user name.
    let mut parts = source.rsplit(['/', '\\']);
    let file = parts.next();
    let _ = parts.next();
    let project = parts.next();
    match (project, file) {
        (Some("src-tauri"), Some("main.rs")) => Module::Application,
        (Some("src-tauri"), Some("commands.rs" | "desktop.rs" | "appkey.rs")) => Module::Window,
        (Some("pcalc-store"), _) => Module::Store,
        (
            Some(
                "date-core" | "percent-core" | "calc-core" | "calc-num" | "units-core"
                | "graph-core" | "pcalc-api",
            ),
            _,
        ) => Module::Calculation,
        _ => Module::Other,
    }
}

impl DesktopLog {
    pub fn open(dir: Option<&Path>) -> Self {
        let journal = match dir {
            Some(path) => Journal::open(path, version()).ok(),
            None => Some(Journal::memory(version())),
        };
        let shared = Arc::new(Mutex::new(journal));
        if dir.is_some() {
            let weak = Arc::downgrade(&shared);
            let existing = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                // Never block a panic on another thread or on this same mutex.
                if let Some(log) = weak.upgrade() {
                    if let Ok(mut guard) = log.try_lock() {
                        if let Some(journal) = guard.as_mut() {
                            let site = info.location().map_or(
                                Site {
                                    module: Module::Other,
                                    line: 0,
                                },
                                |loc| Site {
                                    module: category(loc.file()),
                                    line: loc.line(),
                                },
                            );
                            let _ = journal.note_panic(site);
                        }
                    }
                }
                existing(info);
            }));
        }
        Self(shared)
    }

    fn command(&self, action: Action) -> Result<Snapshot, &'static str> {
        let mut locked = self.0.lock().map_err(|_| "unavailable")?;
        let journal = locked.as_mut().ok_or("unavailable")?;
        match action {
            Action::Inspect => Ok(()),
            Action::Enable if journal.enabled() => Ok(()),
            Action::Enable => journal.reset(true),
            Action::Disable => journal.reset(false),
            Action::Clear => journal.reset(journal.enabled()),
        }
        .map_err(|_| "unavailable")?;
        Ok(Snapshot {
            enabled: journal.enabled(),
            previous: journal.previous(),
        })
    }

    fn lifecycle(&self, exiting: bool) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(journal) = guard.as_mut() {
                // Never prevent opening or closing because of a diagnostic failure.
                let _ = if exiting {
                    journal.close()
                } else {
                    journal.ready()
                };
            }
        }
    }
}

pub fn on_event(app: &tauri::AppHandle, event: &tauri::RunEvent) {
    // ExitRequested is cancellable. Closing a window to the tray is not exit.
    if matches!(event, tauri::RunEvent::Ready | tauri::RunEvent::Exit) {
        if let Some(log) = app.try_state::<DesktopLog>() {
            log.lifecycle(matches!(event, tauri::RunEvent::Exit));
        }
    }
}

#[tauri::command]
pub fn desktop_diagnostics(
    log: State<'_, DesktopLog>,
    action: Action,
) -> Result<Snapshot, &'static str> {
    log.command(action)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_coarse_site_enums_and_closed_commands() {
        assert_eq!(
            category(r"private\build\src-tauri\src\commands.rs"),
            Module::Window
        );
        assert_eq!(category("root/graph-core/src/fit.rs"), Module::Calculation);
        assert_eq!(category("vendor/private/src/commands.rs"), Module::Other);
        assert!(serde_json::from_str::<Action>("\"file\"").is_err());
        let state = DesktopLog::open(None);
        state.lifecycle(false);
        assert!(state.command(Action::Inspect).unwrap().enabled);
        assert!(!state.command(Action::Disable).unwrap().enabled);
        assert!(!state.command(Action::Clear).unwrap().enabled);
        assert!(state.command(Action::Enable).unwrap().enabled);
        state.lifecycle(true);
    }
}

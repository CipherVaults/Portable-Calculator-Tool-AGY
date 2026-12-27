#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

mod appkey;
mod commands;
#[cfg(windows)]
mod desktop;
mod diagnostics;
mod project_links;

use std::sync::atomic::Ordering;
use std::time::Duration;

use commands::{
    appkey_set_enabled, appkey_status, close_mini_window, engine_call, get_launch_config,
    is_smoke_test, launch_mini_window, mini_standby_wait, note_delete, note_delete_if, note_list,
    note_load, note_save, note_save_if, on_window_destroyed, open_main_window, open_manual_window,
    open_mini_window, open_new_mini_window, open_or_focus_main_window, parse_valid_contrast,
    parse_valid_lang, parse_valid_scale, parse_valid_theme, parse_valid_view, report_smoke_result,
    schedule_standby, set_always_on_top, store_clear, store_load, store_save,
    store_save_history_if_settings, store_save_if, window_close, window_is_maximized,
    window_minimize, window_ready, window_resize_mini, window_start_dragging,
    window_toggle_maximize, AppState, LaunchPrefs, MINI_STANDBY_FIRST_DELAY, SMOKE_SENTINEL,
};
use pcalc_store::DocStore;
use tauri::Manager;

struct CliFlags {
    smoke_test: bool,
    visual_qa: bool,
    mini: bool,
    view: Option<String>,
    theme: Option<String>,
    lang: Option<String>,
    scale: Option<String>,
    contrast: Option<String>,
    no_single_instance: bool,
    uninstall_restore_appkey: bool,
}

fn parse_cli_flags(args: &[String]) -> CliFlags {
    let mut flags = CliFlags {
        smoke_test: false,
        visual_qa: false,
        mini: false,
        view: None,
        theme: None,
        lang: None,
        scale: None,
        contrast: None,
        no_single_instance: false,
        uninstall_restore_appkey: false,
    };
    let mut i = 1usize;
    while i < args.len() {
        let arg = args[i].as_str();
        if arg == "--smoke-test" {
            flags.smoke_test = true;
        } else if arg == "--visual-qa" {
            flags.visual_qa = true;
        } else if arg == "--mini" {
            flags.mini = true;
        } else if arg == "--no-single-instance" {
            flags.no_single_instance = true;
        } else if arg == "--uninstall-restore-appkey" {
            flags.uninstall_restore_appkey = true;
        } else if let Some(val) = arg.strip_prefix("--view=") {
            flags.view = parse_valid_view(val);
        } else if arg == "--view" && i + 1 < args.len() {
            flags.view = parse_valid_view(&args[i + 1]);
            i += 1;
        } else if let Some(val) = arg.strip_prefix("--theme=") {
            flags.theme = parse_valid_theme(val);
        } else if arg == "--theme" && i + 1 < args.len() {
            flags.theme = parse_valid_theme(&args[i + 1]);
            i += 1;
        } else if let Some(val) = arg.strip_prefix("--lang=") {
            flags.lang = parse_valid_lang(val);
        } else if arg == "--lang" && i + 1 < args.len() {
            flags.lang = parse_valid_lang(&args[i + 1]);
            i += 1;
        } else if let Some(val) = arg.strip_prefix("--scale=") {
            flags.scale = parse_valid_scale(val);
        } else if arg == "--scale" && i + 1 < args.len() {
            flags.scale = parse_valid_scale(&args[i + 1]);
            i += 1;
        } else if let Some(val) = arg.strip_prefix("--contrast=") {
            flags.contrast = parse_valid_contrast(val);
        } else if arg == "--contrast" && i + 1 < args.len() {
            flags.contrast = parse_valid_contrast(&args[i + 1]);
            i += 1;
        }
        i += 1;
    }
    flags
}

fn main() {
    let raw_args: Vec<String> = std::env::args().collect();
    let flags = parse_cli_flags(&raw_args);

    if flags.uninstall_restore_appkey {
        let _ = appkey::set_enabled(false);
        return;
    }

    let smoke_test = flags.smoke_test;
    let ephemeral_store = smoke_test || flags.visual_qa;
    let track_process = !ephemeral_store && !flags.no_single_instance;
    #[cfg(windows)]
    let tray_qa = flags.visual_qa && raw_args.iter().any(|a| a == "--tray-qa");
    #[cfg(windows)]
    let enable_tray = !flags.no_single_instance && !smoke_test && (!flags.visual_qa || tray_qa);
    let start_mini = flags.mini && !smoke_test;
    let prefs = LaunchPrefs {
        view: flags.view.clone(),
        theme: flags.theme.clone(),
        lang: flags.lang.clone(),
        scale: flags.scale.clone(),
        contrast: flags.contrast.clone(),
    };

    let mut builder = tauri::Builder::default().invoke_system(include_str!("ipc.js"));

    // The Windows single-instance callback runs in the window procedure. A
    // WebView2 build pumps messages and can re-enter it during standby refill.
    // Return immediately, even when a launch arrives before setup finishes.
    let mut forwarded = None;
    if !smoke_test && !flags.no_single_instance {
        let (send, receive) = std::sync::mpsc::sync_channel(commands::MINI_LIMIT + 1);
        forwarded = Some(receive);
        builder = builder.plugin(tauri_plugin_single_instance::init(
            move |app, argv, _cwd| {
                let _ = send.try_send((app.clone(), parse_cli_flags(&argv)));
            },
        ));
    }

    let mut context = tauri::generate_context!();
    if flags.visual_qa {
        // Exercise Calculator-key forwarding between QA windows in a separate
        // single-instance namespace, with the same isolated in-memory store.
        context.config_mut().identifier.push_str(".visual-qa");
        #[cfg(windows)]
        if tray_qa {
            context.config_mut().identifier.push_str(".tray");
        }
    }
    builder
        .setup(move |app| {
            let (store, journal) = if ephemeral_store {
                (DocStore::memory(), diagnostics::DesktopLog::open(None))
            } else {
                let data_dir = app
                    .path()
                    .app_data_dir()
                    .map_err(|err| format!("failed to resolve app data dir: {err}"))?;
                let log =
                    diagnostics::DesktopLog::open(track_process.then_some(data_dir.as_path()));
                (DocStore::in_dir(data_dir), log)
            };
            app.manage(journal);

            let state = AppState::new(store, smoke_test, prefs.clone());
            let reported = state.smoke_reported.clone();
            app.manage(state);
            #[cfg(windows)]
            if enable_tray {
                // A missing icon must never strand an invisible process.
                let _ =
                    desktop::install(app.handle(), prefs.lang.as_deref().unwrap_or("en"), tray_qa);
            }

            if start_mini {
                launch_mini_window(
                    app.handle(),
                    prefs.theme.as_deref(),
                    prefs.lang.as_deref(),
                    prefs.view.as_deref(),
                    false,
                )?;
            } else {
                open_or_focus_main_window(app.handle(), smoke_test)?;
            }

            if let Some(requests) = forwarded {
                std::thread::Builder::new()
                    .name("window-launch".into())
                    .spawn(move || {
                        for (handle, second) in requests {
                            #[cfg(windows)]
                            if desktop::quitting(&handle) {
                                continue;
                            }
                            if second.mini {
                                let _ = launch_mini_window(
                                    &handle,
                                    second.theme.as_deref(),
                                    second.lang.as_deref(),
                                    second.view.as_deref(),
                                    true,
                                );
                            } else {
                                let _ = open_or_focus_main_window(&handle, false);
                            }
                        }
                    })?;
            }

            // A hidden standby Mini makes the next Mini open at once (never in smoke tests).
            schedule_standby(app.handle(), MINI_STANDBY_FIRST_DELAY);

            if smoke_test {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(30));
                    if !reported.swap(true, Ordering::SeqCst) {
                        eprintln!("SMOKE_TEST_TIMEOUT {SMOKE_SENTINEL}");
                        handle.exit(2);
                    }
                });
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if let tauri::WindowEvent::ThemeChanged(_) = event {
                desktop::update_icon(window.app_handle(), None);
            }
            #[cfg(windows)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if desktop::close_requested(window.app_handle(), window.label()) {
                    api.prevent_close();
                }
            }
            if let tauri::WindowEvent::Destroyed = event {
                #[cfg(windows)]
                desktop::destroyed(window.app_handle(), window.label());
                on_window_destroyed(window.app_handle(), window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            engine_call,
            diagnostics::desktop_diagnostics,
            #[cfg(windows)]
            desktop::desktop_attach,
            #[cfg(windows)]
            desktop::desktop_preference,
            #[cfg(windows)]
            desktop::desktop_reply,
            project_links::open_project_link,
            get_launch_config,
            open_mini_window,
            open_new_mini_window,
            close_mini_window,
            window_ready,
            mini_standby_wait,
            open_main_window,
            open_manual_window,
            set_always_on_top,
            window_minimize,
            window_toggle_maximize,
            window_is_maximized,
            window_close,
            window_start_dragging,
            window_resize_mini,
            appkey_status,
            appkey_set_enabled,
            store_load,
            store_save,
            store_save_if,
            store_save_history_if_settings,
            store_clear,
            note_load,
            note_save,
            note_delete,
            note_save_if,
            note_delete_if,
            note_list,
            is_smoke_test,
            report_smoke_result,
        ])
        .build(context)
        .unwrap_or_else(|err| {
            eprintln!("error while running Portable Calculator Tool: {err}");
            std::process::exit(1);
        })
        .run(|app, event| {
            diagnostics::on_event(app, &event);
            #[cfg(windows)]
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                if desktop::resident(app) {
                    api.prevent_exit();
                }
            }
        });
}

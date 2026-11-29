#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

mod commands;

use std::sync::atomic::Ordering;
use std::time::Duration;

use commands::{
    engine_call, is_smoke_test, note_delete, note_list, note_load, note_save, report_smoke_result,
    store_clear, store_load, store_save, store_save_if, AppState, SMOKE_SENTINEL,
};
use pcalc_store::DocStore;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn main() {
    let smoke_test = std::env::args().any(|arg| arg == "--smoke-test");

    tauri::Builder::default()
        .setup(move |app| {
            let store = if smoke_test {
                DocStore::memory()
            } else {
                let data_dir = app
                    .path()
                    .app_data_dir()
                    .map_err(|err| format!("failed to resolve app data dir: {err}"))?;
                DocStore::in_dir(data_dir)
            };

            let state = AppState::new(store, smoke_test);
            let reported = state.smoke_reported.clone();
            app.manage(state);

            let title = if smoke_test {
                format!("Portable Calculator Tool ({SMOKE_SENTINEL})")
            } else {
                "Portable Calculator Tool".to_string()
            };

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(title)
                .inner_size(1120.0, 860.0)
                .min_inner_size(360.0, 560.0)
                .visible(!smoke_test)
                .build()?;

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
        .invoke_handler(tauri::generate_handler![
            engine_call,
            store_load,
            store_save,
            store_save_if,
            store_clear,
            note_load,
            note_save,
            note_delete,
            note_list,
            is_smoke_test,
            report_smoke_result,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|err| {
            eprintln!("error while running Portable Calculator Tool: {err}");
            std::process::exit(1);
        });
}

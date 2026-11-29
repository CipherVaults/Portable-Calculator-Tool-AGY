//! Thin Tauri IPC command layer exposing `pcalc-api`, `pcalc-store`, and `--smoke-test`.
#![forbid(unsafe_code)]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use pcalc_api::store::Doc;
use pcalc_store::{DocStore, LoadOutcome, StoreError};
use serde::Serialize;
use tauri::{AppHandle, State};

/// Sentinel string identifying a Portable Calculator smoke-test run.
pub const SMOKE_SENTINEL: &str = "portable-calc-smoke-test";

/// Shared application state injected into Tauri commands.
pub struct AppState {
    pub store: DocStore,
    pub smoke_test: bool,
    pub smoke_reported: Arc<AtomicBool>,
}

impl AppState {
    pub fn new(store: DocStore, smoke_test: bool) -> Self {
        Self {
            store,
            smoke_test,
            smoke_reported: Arc::new(AtomicBool::new(false)),
        }
    }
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

/// Executes any closed-list operation in `pcalc-api`.
#[tauri::command]
pub fn engine_call(op: String, req: String) -> String {
    pcalc_api::call(&op, &req)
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
    fn engine_call_dispatches_date_percent_and_meta() {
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
    }

    #[test]
    fn smoke_sentinel_constant_matches_contract() {
        assert_eq!(SMOKE_SENTINEL, "portable-calc-smoke-test");
    }
}

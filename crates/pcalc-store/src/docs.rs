//! Atomic durable document store (`settings`, `state`, `history`, `countdowns`)
//! and per-note files (`notes/<id>.json`).
#![forbid(unsafe_code)]

use std::collections::HashMap;
use std::fs::File;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use pcalc_api::store::{check, is_valid_id, Checked, Doc};
use serde::{Deserialize, Serialize};

use crate::fs::{
    acquire_exclusive_lock, ensure_private_dir, move_aside, path_is_missing,
    read_regular_file_limited, remove_leftover_temps, write_atomic_private, ReadError,
};

/// Cross-process lock file inside the store directory.
pub const LOCK_FILE: &str = "docs.lock";

/// Subdirectory holding per-note files (`notes/<id>.json`).
pub const NOTES_DIR: &str = "notes";

/// Maximum number of timestamped `.bak` files kept per document.
pub const BACKUPS_KEPT: usize = 3;

/// Maximum bytes written per document.
pub const fn write_cap(doc: Doc) -> usize {
    match doc {
        Doc::Settings | Doc::Countdowns => 64 * 1024,
        Doc::State => pcalc_api::CAP_STORE,
        Doc::History => 4 * 1024 * 1024,
        Doc::Notes => pcalc_api::CAP_NOTES,
    }
}

/// Maximum bytes read per document (matches `pcalc-api` validator cap).
pub const fn read_cap(doc: Doc) -> usize {
    doc.read_cap()
}

/// Outcome status of a load operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Empty,
    Ok,
    Newer,
    Corrupt,
    Unreadable,
    TooLarge,
}

/// Result returned by [`DocStore::load`] and [`DocStore::load_note`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadOutcome {
    pub name: String,
    pub status: Status,
    pub read_only: bool,
    pub doc: Option<String>,
    pub schema_version: Option<u64>,
    pub backup: Option<String>,
    pub field: Option<String>,
}

/// Structured error codes for store mutations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StoreError {
    UnknownDoc,
    InvalidId,
    ReadOnly,
    Invalid,
    TooLarge,
    WriteFailed,
    Conflict,
    Recovered,
}

impl StoreError {
    pub const fn code(self) -> &'static str {
        match self {
            StoreError::UnknownDoc => "unknown_doc",
            StoreError::InvalidId => "invalid_id",
            StoreError::ReadOnly => "read_only",
            StoreError::Invalid => "invalid",
            StoreError::TooLarge => "too_large",
            StoreError::WriteFailed => "write_failed",
            StoreError::Conflict => "conflict",
            StoreError::Recovered => "recovered",
        }
    }
}

enum Raw {
    Missing,
    Bytes(Vec<u8>),
    TooLarge,
    Unreadable,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SchemaHeader {
    schema_version: u64,
}

enum Backend {
    Dir(PathBuf),
    Memory(Mutex<HashMap<String, Vec<u8>>>),
}

struct DirLock(#[allow(dead_code)] Option<File>);

/// Thread-safe, cross-process-locked document and notes store.
pub struct DocStore {
    backend: Backend,
    read_only: Mutex<HashMap<String, Status>>,
    writes: Mutex<()>,
    clock: fn() -> u64,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Formats `secs` since Unix epoch as UTC `yyyymmdd-hhmmss`.
pub fn stamp(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}{m:02}{d:02}-{:02}{:02}{:02}",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// Parses `<stem>.<yyyymmdd-hhmmss>[-n].bak` into a sortable key.
pub(crate) fn backup_key(stem: &str, file: &str) -> Option<(String, u32)> {
    let rest = file
        .strip_prefix(stem)?
        .strip_prefix('.')?
        .strip_suffix(".bak")?;
    let (ts, seq) = match rest.split_once('-') {
        Some((date, tail)) => match tail.split_once('-') {
            Some((time, n)) => (format!("{date}-{time}"), n.parse::<u32>().ok()?),
            None => (format!("{date}-{tail}"), 0),
        },
        None => return None,
    };
    let b = ts.as_bytes();
    let valid = b.len() == 15
        && b.iter().enumerate().all(|(i, c)| {
            if i == 8 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        });
    valid.then_some((ts, seq))
}

impl DocStore {
    /// Disk-backed store in `dir`.
    pub fn in_dir(dir: impl Into<PathBuf>) -> Self {
        Self {
            backend: Backend::Dir(dir.into()),
            read_only: Mutex::new(HashMap::new()),
            writes: Mutex::new(()),
            clock: now_secs,
        }
    }

    /// In-memory store (used by `--smoke-test` so real user AppData is never touched).
    pub fn memory() -> Self {
        Self {
            backend: Backend::Memory(Mutex::new(HashMap::new())),
            read_only: Mutex::new(HashMap::new()),
            writes: Mutex::new(()),
            clock: now_secs,
        }
    }

    /// Test helper: override UTC clock provider.
    #[cfg(test)]
    pub(crate) fn with_clock(mut self, clock: fn() -> u64) -> Self {
        self.clock = clock;
        self
    }

    fn acquire_dir_lock(&self) -> Result<DirLock, StoreError> {
        match &self.backend {
            Backend::Memory(_) => Ok(DirLock(None)),
            Backend::Dir(dir) => {
                let lock_path = dir.join(LOCK_FILE);
                let file =
                    acquire_exclusive_lock(&lock_path).map_err(|_| StoreError::WriteFailed)?;
                Ok(DirLock(Some(file)))
            }
        }
    }

    fn doc_file_name(doc: Doc) -> String {
        format!("{}.json", doc.name())
    }

    fn note_rel_key(id: &str) -> String {
        format!("{NOTES_DIR}/{id}.json")
    }

    fn read_raw(&self, rel_key: &str, max_bytes: usize) -> Raw {
        match &self.backend {
            Backend::Memory(map) => {
                let Ok(guard) = map.lock() else {
                    return Raw::Unreadable;
                };
                match guard.get(rel_key) {
                    None => Raw::Missing,
                    Some(bytes) if bytes.len() > max_bytes => Raw::TooLarge,
                    Some(bytes) => Raw::Bytes(bytes.clone()),
                }
            }
            Backend::Dir(dir) => {
                let path = dir.join(rel_key);
                match read_regular_file_limited(&path, max_bytes, rel_key) {
                    Ok(bytes) => Raw::Bytes(bytes),
                    Err(ReadError::NotFound) => Raw::Missing,
                    Err(ReadError::TooLarge) => Raw::TooLarge,
                    Err(ReadError::Other(_)) => Raw::Unreadable,
                }
            }
        }
    }

    /// Replaces a document. The caller holds `docs.lock`.
    fn write_raw(&self, rel_key: &str, data: &[u8]) -> Result<(), StoreError> {
        match &self.backend {
            Backend::Memory(map) => {
                let mut guard = map.lock().map_err(|_| StoreError::WriteFailed)?;
                guard.insert(rel_key.to_string(), data.to_vec());
                Ok(())
            }
            Backend::Dir(dir) => {
                let path = dir.join(rel_key);
                remove_leftover_temps(&path);
                write_atomic_private(&path, data).map_err(|_| StoreError::WriteFailed)
            }
        }
    }

    fn can_keep_existing_file(&self, rel_key: &str) -> bool {
        let Backend::Dir(dir) = &self.backend else {
            return true;
        };
        let Ok(metadata) = std::fs::symlink_metadata(dir.join(rel_key)) else {
            return false;
        };
        if !metadata.is_file() || metadata.permissions().readonly() {
            return false;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            // An atomic replacement would give this document its own private inode.
            metadata.mode() & 0o7777 == 0o600 && metadata.nlink() == 1
        }
        #[cfg(not(unix))]
        {
            true
        }
    }

    fn remove_raw(&self, rel_key: &str) -> Result<(), StoreError> {
        match &self.backend {
            Backend::Memory(map) => {
                let mut guard = map.lock().map_err(|_| StoreError::WriteFailed)?;
                guard.remove(rel_key);
                Ok(())
            }
            Backend::Dir(dir) => {
                let path = dir.join(rel_key);
                match std::fs::remove_file(&path) {
                    Ok(()) => Ok(()),
                    Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    Err(_) => Err(StoreError::WriteFailed),
                }
            }
        }
    }

    /// Writes a timestamped `.bak` copy of `bytes` under `dir_prefix` ("" for root docs, "notes" for notes),
    /// deduplicating against existing kept backups and pruning to [`BACKUPS_KEPT`] while
    /// **never** pruning the backup just created (FI-05 clock-setback protection).
    fn write_backup(
        &self,
        dir_prefix: &str,
        stem: &str,
        bytes: &[u8],
        max_bytes: usize,
    ) -> Option<String> {
        let ts = stamp((self.clock)());
        match &self.backend {
            Backend::Memory(map) => {
                let mut guard = map.lock().ok()?;
                let key_prefix = if dir_prefix.is_empty() {
                    String::new()
                } else {
                    format!("{dir_prefix}/")
                };
                // Deduplicate against existing backups for this stem
                let mut existing: Vec<(String, (String, u32))> = guard
                    .keys()
                    .filter_map(|k| {
                        let fname = k.strip_prefix(&key_prefix)?;
                        if fname.contains('/') {
                            return None;
                        }
                        let bk = backup_key(stem, fname)?;
                        Some((fname.to_string(), bk))
                    })
                    .collect();
                for (fname, _) in &existing {
                    let full = format!("{key_prefix}{fname}");
                    if guard.get(&full).is_some_and(|b| b.as_slice() == bytes) {
                        return Some(full);
                    }
                }
                let chosen = (0..1000u32).find_map(|seq| {
                    let fname = if seq == 0 {
                        format!("{stem}.{ts}.bak")
                    } else {
                        format!("{stem}.{ts}-{seq}.bak")
                    };
                    let full = format!("{key_prefix}{fname}");
                    (!guard.contains_key(&full)).then_some((fname, full))
                })?;
                guard.insert(chosen.1.clone(), bytes.to_vec());
                if let Some(bk) = backup_key(stem, &chosen.0) {
                    existing.push((chosen.0.clone(), bk));
                }
                // Prune oldest backups beyond BACKUPS_KEPT, NEVER pruning chosen.0 (FI-05).
                existing.sort_by(|a, b| a.1.cmp(&b.1));
                let mut to_remove = existing.len().saturating_sub(BACKUPS_KEPT);
                for (fname, _) in existing {
                    if to_remove == 0 {
                        break;
                    }
                    if fname == chosen.0 {
                        continue;
                    }
                    guard.remove(&format!("{key_prefix}{fname}"));
                    to_remove -= 1;
                }
                Some(chosen.1)
            }
            Backend::Dir(root) => {
                let dir = if dir_prefix.is_empty() {
                    root.clone()
                } else {
                    root.join(dir_prefix)
                };
                if ensure_private_dir(&dir).is_err() {
                    return None;
                }
                let mut existing: Vec<(String, (String, u32))> = std::fs::read_dir(&dir)
                    .ok()?
                    .filter_map(Result::ok)
                    .filter_map(|entry| {
                        let fname = entry.file_name().to_str()?.to_string();
                        let bk = backup_key(stem, &fname)?;
                        Some((fname, bk))
                    })
                    .collect();

                for (fname, _) in &existing {
                    let p = dir.join(fname);
                    if let Ok(prev) = read_regular_file_limited(&p, max_bytes, fname) {
                        if prev == bytes {
                            return Some(if dir_prefix.is_empty() {
                                fname.clone()
                            } else {
                                format!("{dir_prefix}/{fname}")
                            });
                        }
                    }
                }

                let chosen_name = (0..1000u32).find_map(|seq| {
                    let fname = if seq == 0 {
                        format!("{stem}.{ts}.bak")
                    } else {
                        format!("{stem}.{ts}-{seq}.bak")
                    };
                    path_is_missing(&dir.join(&fname)).then_some(fname)
                })?;

                let chosen_path = dir.join(&chosen_name);
                write_atomic_private(&chosen_path, bytes).ok()?;

                if let Some(bk) = backup_key(stem, &chosen_name) {
                    existing.push((chosen_name.clone(), bk));
                }
                // Sort oldest-first; prune strictly older ones while NEVER pruning chosen_name (FI-05).
                existing.sort_by(|a, b| a.1.cmp(&b.1));
                let mut to_remove = existing.len().saturating_sub(BACKUPS_KEPT);
                for (fname, _) in existing {
                    if to_remove == 0 {
                        break;
                    }
                    if fname == chosen_name {
                        continue;
                    }
                    let _ = std::fs::remove_file(dir.join(&fname));
                    to_remove -= 1;
                }

                Some(if dir_prefix.is_empty() {
                    chosen_name
                } else {
                    format!("{dir_prefix}/{chosen_name}")
                })
            }
        }
    }

    fn verify_backup_bytes(&self, rel_backup: &str, expected: &[u8], max_bytes: usize) -> bool {
        match self.read_raw(rel_backup, max_bytes) {
            Raw::Bytes(actual) => actual == expected,
            _ => false,
        }
    }

    fn set_state(&self, key: &str, ro: Option<Status>) {
        if let Ok(mut map) = self.read_only.lock() {
            match ro {
                Some(status) => {
                    map.insert(key.to_string(), status);
                }
                None => {
                    map.remove(key);
                }
            }
        }
    }

    fn load_inner(&self, doc: Doc, rel_key: &str, dir_prefix: &str, stem: &str) -> LoadOutcome {
        self.inspect_raw(
            doc,
            rel_key,
            dir_prefix,
            stem,
            self.read_raw(rel_key, read_cap(doc)),
        )
    }

    fn inspect_raw(
        &self,
        doc: Doc,
        rel_key: &str,
        dir_prefix: &str,
        stem: &str,
        raw: Raw,
    ) -> LoadOutcome {
        let cap = read_cap(doc);
        match raw {
            Raw::Missing => {
                self.set_state(rel_key, None);
                LoadOutcome {
                    name: stem.to_string(),
                    status: Status::Empty,
                    read_only: false,
                    doc: None,
                    schema_version: None,
                    backup: None,
                    field: None,
                }
            }
            Raw::Unreadable => {
                self.set_state(rel_key, Some(Status::Unreadable));
                LoadOutcome {
                    name: stem.to_string(),
                    status: Status::Unreadable,
                    read_only: true,
                    doc: None,
                    schema_version: None,
                    backup: None,
                    field: None,
                }
            }
            Raw::TooLarge => {
                self.set_state(rel_key, Some(Status::TooLarge));
                LoadOutcome {
                    name: stem.to_string(),
                    status: Status::TooLarge,
                    read_only: true,
                    doc: None,
                    schema_version: None,
                    backup: None,
                    field: None,
                }
            }
            Raw::Bytes(bytes) => match check(doc, &bytes) {
                Checked::Ok(canonical) => {
                    self.set_state(rel_key, None);
                    LoadOutcome {
                        name: stem.to_string(),
                        status: Status::Ok,
                        read_only: false,
                        schema_version: serde_json::from_str::<SchemaHeader>(&canonical)
                            .ok()
                            .map(|header| header.schema_version),
                        doc: Some(canonical),
                        backup: None,
                        field: None,
                    }
                }
                Checked::Newer(sv) => {
                    // Newer schema: read-only, untouched, NEVER backed up.
                    self.set_state(rel_key, Some(Status::Newer));
                    LoadOutcome {
                        name: stem.to_string(),
                        status: Status::Newer,
                        read_only: true,
                        doc: None,
                        schema_version: Some(sv),
                        backup: None,
                        field: None,
                    }
                }
                Checked::TooLarge => {
                    self.set_state(rel_key, Some(Status::TooLarge));
                    LoadOutcome {
                        name: stem.to_string(),
                        status: Status::TooLarge,
                        read_only: true,
                        doc: None,
                        schema_version: None,
                        backup: None,
                        field: None,
                    }
                }
                Checked::Corrupt { field, .. } => {
                    let backup = self.write_backup(dir_prefix, stem, &bytes, cap);
                    self.set_state(rel_key, Some(Status::Corrupt));
                    LoadOutcome {
                        name: stem.to_string(),
                        status: Status::Corrupt,
                        read_only: true,
                        doc: None,
                        schema_version: None,
                        backup,
                        field,
                    }
                }
            },
        }
    }

    /// Loads and validates one of the four root documents (`settings`, `state`, `history`, `countdowns`).
    pub fn load(&self, doc: Doc) -> Result<LoadOutcome, StoreError> {
        if doc == Doc::Notes {
            return Err(StoreError::UnknownDoc);
        }
        let rel = Self::doc_file_name(doc);
        Ok(self.load_inner(doc, &rel, "", doc.name()))
    }

    /// Saves a root document atomically under the process and cross-process locks.
    pub fn save(&self, doc: Doc, json: &str) -> Result<String, StoreError> {
        if doc == Doc::Notes {
            return Err(StoreError::UnknownDoc);
        }
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        self.save_locked(doc, &Self::doc_file_name(doc), "", doc.name(), json, None)
    }

    /// Compare-and-save for multi-window / multi-process concurrency (FI-12):
    /// writes `next_json` only if the current stored canonical document equals `expected`.
    pub fn save_if(
        &self,
        doc: Doc,
        expected: Option<&str>,
        next_json: &str,
    ) -> Result<String, StoreError> {
        if doc == Doc::Notes {
            return Err(StoreError::UnknownDoc);
        }
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        self.save_locked(
            doc,
            &Self::doc_file_name(doc),
            "",
            doc.name(),
            next_json,
            Some(expected),
        )
    }

    /// Compare-and-save of `history` that also requires the stored `settings` document to be
    /// exactly `settings`, the canonical text that [`DocStore::load`] returned for it. The
    /// settings check, the history compare and the write happen under the same process and
    /// cross-process locks, so a settings save from another window or process lands either
    /// before the check (nothing is written: [`StoreError::Conflict`]) or after the write.
    /// The automatic History clean-up reads its period from settings and saves through this,
    /// so that it never deletes rows under a period that has just been changed elsewhere.
    /// Settings that are missing, unreadable, too large, newer or damaged never match. Settings
    /// is only read here: it is never written, backed up or marked read-only.
    pub fn save_history_if_settings(
        &self,
        expected: Option<&str>,
        history_json: &str,
        settings: &str,
    ) -> Result<String, StoreError> {
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        if !self.stored_canonical_is(Doc::Settings, settings) {
            return Err(StoreError::Conflict);
        }
        #[cfg(test)]
        tests::between_checks();
        self.save_locked(
            Doc::History,
            &Self::doc_file_name(Doc::History),
            "",
            Doc::History.name(),
            history_json,
            Some(expected),
        )
    }

    /// True only if `doc` is stored and its canonical form is exactly `expected`. It only reads:
    /// no backup and no read-only mark. The caller holds the locks.
    fn stored_canonical_is(&self, doc: Doc, expected: &str) -> bool {
        match self.read_raw(&Self::doc_file_name(doc), read_cap(doc)) {
            Raw::Bytes(bytes) => {
                matches!(check(doc, &bytes), Checked::Ok(canonical) if canonical == expected)
            }
            Raw::Missing | Raw::TooLarge | Raw::Unreadable => false,
        }
    }

    fn save_locked(
        &self,
        doc: Doc,
        rel_key: &str,
        dir_prefix: &str,
        stem: &str,
        json: &str,
        compare_expected: Option<Option<&str>>,
    ) -> Result<String, StoreError> {
        if self
            .read_only
            .lock()
            .map(|m| m.contains_key(rel_key))
            .unwrap_or(true)
        {
            return Err(StoreError::ReadOnly);
        }

        // Another process may have replaced a previously writable file. Check the
        // current bytes once while holding docs.lock, including unconditional saves.
        let raw = self.read_raw(rel_key, read_cap(doc));
        let same_bytes = matches!(&raw, Raw::Bytes(bytes) if bytes.as_slice() == json.as_bytes());
        let current = self.inspect_raw(doc, rel_key, dir_prefix, stem, raw);
        if current.read_only {
            return Err(StoreError::ReadOnly);
        }
        if compare_expected.is_some_and(|expected| current.doc.as_deref() != expected) {
            return Err(StoreError::Conflict);
        }
        if same_bytes && json.len() <= write_cap(doc) && self.can_keep_existing_file(rel_key) {
            if let Some(canonical) = current.doc.filter(|canonical| canonical == json) {
                return Ok(canonical);
            }
        }

        let canonical = match check(doc, json.as_bytes()) {
            Checked::Ok(c) => c,
            Checked::TooLarge => return Err(StoreError::TooLarge),
            Checked::Newer(_) | Checked::Corrupt { .. } => return Err(StoreError::Invalid),
        };
        if canonical.len() > write_cap(doc) {
            return Err(StoreError::TooLarge);
        }

        self.write_raw(rel_key, canonical.as_bytes())?;
        self.set_state(rel_key, None);
        Ok(canonical)
    }

    /// Explicitly clears a broken document ("Start fresh") with FI-05 and FI-13 protections:
    /// - Re-reads and re-validates on disk under lock.
    /// - Refuses newer schemas (`StoreError::ReadOnly`).
    /// - Refuses documents that now validate cleanly (`StoreError::Recovered`, FI-13).
    /// - For corrupt files, writes backup and reads it back byte-for-byte before removing.
    pub fn clear(&self, doc: Doc) -> Result<Option<String>, StoreError> {
        if doc == Doc::Notes {
            return Err(StoreError::UnknownDoc);
        }
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        self.clear_locked(doc, &Self::doc_file_name(doc), "", doc.name())
    }

    fn clear_locked(
        &self,
        doc: Doc,
        rel_key: &str,
        dir_prefix: &str,
        stem: &str,
    ) -> Result<Option<String>, StoreError> {
        let cap = read_cap(doc);
        match self.read_raw(rel_key, cap) {
            Raw::Missing => {
                self.set_state(rel_key, None);
                Ok(None)
            }
            Raw::Bytes(bytes) => match check(doc, &bytes) {
                Checked::Newer(_) => {
                    self.set_state(rel_key, Some(Status::Newer));
                    Err(StoreError::ReadOnly)
                }
                Checked::Ok(_) => {
                    // FI-13: document became valid again; refuse wipe!
                    self.set_state(rel_key, None);
                    Err(StoreError::Recovered)
                }
                Checked::TooLarge => {
                    self.set_state(rel_key, Some(Status::TooLarge));
                    Err(StoreError::ReadOnly)
                }
                Checked::Corrupt { .. } => {
                    let backup = self
                        .write_backup(dir_prefix, stem, &bytes, cap)
                        .ok_or(StoreError::WriteFailed)?;
                    // FI-05: confirm backup exists and matches byte-for-byte before removal.
                    if !self.verify_backup_bytes(&backup, &bytes, cap) {
                        return Err(StoreError::WriteFailed);
                    }
                    self.remove_raw(rel_key)?;
                    self.set_state(rel_key, None);
                    Ok(Some(backup))
                }
            },
            Raw::TooLarge => {
                // Never delete an oversized document automatically without moving aside cleanly
                // or keep it read-only.
                self.set_state(rel_key, Some(Status::TooLarge));
                Err(StoreError::ReadOnly)
            }
            Raw::Unreadable => match &self.backend {
                Backend::Dir(root) => {
                    let path = root.join(rel_key);
                    let moved = move_aside(&path).map_err(|_| StoreError::WriteFailed)?;
                    let name = moved
                        .file_name()
                        .and_then(|s| s.to_str())
                        .map(str::to_string);
                    self.set_state(rel_key, None);
                    Ok(name)
                }
                Backend::Memory(_) => Err(StoreError::WriteFailed),
            },
        }
    }

    /// Loads a single note from `notes/<id>.json`.
    pub fn load_note(&self, id: &str) -> Result<LoadOutcome, StoreError> {
        if !is_valid_id(id) {
            return Err(StoreError::InvalidId);
        }
        let rel = Self::note_rel_key(id);
        Ok(self.load_inner(Doc::Notes, &rel, NOTES_DIR, id))
    }

    /// Saves a single note atomically to `notes/<id>.json`.
    pub fn save_note(&self, id: &str, json: &str) -> Result<String, StoreError> {
        if !is_valid_id(id) {
            return Err(StoreError::InvalidId);
        }
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        let rel = Self::note_rel_key(id);
        self.save_locked(Doc::Notes, &rel, NOTES_DIR, id, json, None)
    }

    /// The canonical text of a note that a caller has read, for comparing it with the stored one.
    fn expected_note(expected: &str) -> Result<String, StoreError> {
        match check(Doc::Notes, expected.as_bytes()) {
            Checked::Ok(canonical) => Ok(canonical),
            Checked::TooLarge => Err(StoreError::TooLarge),
            Checked::Newer(_) | Checked::Corrupt { .. } => Err(StoreError::Invalid),
        }
    }

    /// Saves a note only if the stored one still equals `expected` as a whole, or, for `None`,
    /// only if none is stored. The compare and the write happen under the same process and
    /// cross-process locks, so a note that another window or process saved in the meantime is
    /// never replaced ([`StoreError::Conflict`]). Newer, damaged, too large and unreadable notes
    /// are refused as in [`DocStore::save_if`].
    pub fn save_note_if(
        &self,
        id: &str,
        expected: Option<&str>,
        json: &str,
    ) -> Result<String, StoreError> {
        if !is_valid_id(id) {
            return Err(StoreError::InvalidId);
        }
        let expected = expected.map(Self::expected_note).transpose()?;
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        let rel = Self::note_rel_key(id);
        self.save_locked(
            Doc::Notes,
            &rel,
            NOTES_DIR,
            id,
            json,
            Some(expected.as_deref()),
        )
    }

    /// Deletes a note only if the stored one still equals `expected` as a whole, checked and
    /// deleted under the same locks. A missing note is a [`StoreError::Conflict`] too. Unlike
    /// [`DocStore::delete_note`], it leaves every note it cannot compare in place.
    pub fn delete_note_if(&self, id: &str, expected: &str) -> Result<(), StoreError> {
        if !is_valid_id(id) {
            return Err(StoreError::InvalidId);
        }
        let expected = Self::expected_note(expected)?;
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        let rel = Self::note_rel_key(id);
        let raw = self.read_raw(&rel, read_cap(Doc::Notes));
        let current = self.inspect_raw(Doc::Notes, &rel, NOTES_DIR, id, raw);
        if current.read_only {
            return Err(StoreError::ReadOnly);
        }
        if current.doc.as_deref() != Some(expected.as_str()) {
            return Err(StoreError::Conflict);
        }
        self.remove_raw(&rel)
    }

    /// Deletes a note file `notes/<id>.json` under lock (refusing `Newer` notes).
    pub fn delete_note(&self, id: &str) -> Result<(), StoreError> {
        if !is_valid_id(id) {
            return Err(StoreError::InvalidId);
        }
        let _w = self.writes.lock().map_err(|_| StoreError::WriteFailed)?;
        let _dir_lock = self.acquire_dir_lock()?;
        let rel = Self::note_rel_key(id);
        if let Raw::Bytes(bytes) = self.read_raw(&rel, read_cap(Doc::Notes)) {
            if matches!(check(Doc::Notes, &bytes), Checked::Newer(_)) {
                self.set_state(&rel, Some(Status::Newer));
                return Err(StoreError::ReadOnly);
            }
        }
        self.remove_raw(&rel)?;
        self.set_state(&rel, None);
        Ok(())
    }

    /// Lists valid note IDs present in `notes/`.
    pub fn list_notes(&self) -> Result<Vec<String>, StoreError> {
        match &self.backend {
            Backend::Memory(map) => {
                let guard = map.lock().map_err(|_| StoreError::WriteFailed)?;
                let prefix = format!("{NOTES_DIR}/");
                let mut ids: Vec<String> = guard
                    .keys()
                    .filter_map(|k| {
                        let rest = k.strip_prefix(&prefix)?;
                        let id = rest.strip_suffix(".json")?;
                        is_valid_id(id).then(|| id.to_string())
                    })
                    .collect();
                ids.sort();
                Ok(ids)
            }
            Backend::Dir(root) => {
                let notes_dir = root.join(NOTES_DIR);
                if path_is_missing(&notes_dir) {
                    return Ok(Vec::new());
                }
                let entries = std::fs::read_dir(&notes_dir).map_err(|_| StoreError::WriteFailed)?;
                let mut ids: Vec<String> = entries
                    .filter_map(Result::ok)
                    .filter_map(|e| {
                        let name = e.file_name().to_str()?.to_string();
                        let id = name.strip_suffix(".json")?;
                        is_valid_id(id).then(|| id.to_string())
                    })
                    .collect();
                ids.sort();
                Ok(ids)
            }
        }
    }
}

/// Inspects a directory's non-hidden files for tests.
#[cfg(test)]
pub(crate) fn list_bak_files(dir: &std::path::Path, stem: &str) -> Vec<String> {
    let mut out: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_str()?.to_string();
            backup_key(stem, &name).map(|_| name)
        })
        .collect();
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TestDir(PathBuf);

    impl TestDir {
        fn new(tag: &str) -> Self {
            static COUNTER: AtomicU64 = AtomicU64::new(0);
            let n = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir =
                std::env::temp_dir().join(format!("pcalc-store-{tag}-{}-{n}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> &std::path::Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    static FAKE_CLOCK: AtomicU64 = AtomicU64::new(1_700_000_000);

    fn mock_clock() -> u64 {
        FAKE_CLOCK.load(Ordering::SeqCst)
    }

    #[test]
    fn a_clock_set_back_never_prunes_the_new_backup() {
        let dir = TestDir::new("clock-setback");
        let store = DocStore::in_dir(dir.path()).with_clock(mock_clock);
        let target = dir.path().join("history.json");

        // Create 3 distinct backups at timestamps T+100, T+200, T+300.
        for (i, ts) in [1_700_000_100u64, 1_700_000_200, 1_700_000_300]
            .into_iter()
            .enumerate()
        {
            FAKE_CLOCK.store(ts, Ordering::SeqCst);
            std::fs::write(&target, format!("corrupt-{i}")).unwrap();
            let out = store.load(Doc::History).unwrap();
            assert_eq!(out.status, Status::Corrupt);
            assert!(out.backup.is_some());
        }
        assert_eq!(list_bak_files(dir.path(), "history").len(), 3);

        // Now set the clock BACKWARDS to year 2001 (far earlier than all 3 existing backups)!
        FAKE_CLOCK.store(1_000_000_000, Ordering::SeqCst);
        let fresh_corrupt = b"corrupt-after-clock-setback";
        std::fs::write(&target, fresh_corrupt).unwrap();
        let cleared_backup = store.clear(Doc::History).unwrap().unwrap();

        // The just-written backup MUST still exist and match byte-for-byte!
        let baks = list_bak_files(dir.path(), "history");
        assert_eq!(baks.len(), 3);
        assert!(
            baks.contains(&cleared_backup),
            "new backup {cleared_backup} was pruned! remaining: {baks:?}"
        );
        assert_eq!(
            std::fs::read(dir.path().join(&cleared_backup)).unwrap(),
            fresh_corrupt
        );
        assert!(!target.exists());
    }

    #[test]
    fn identical_canonical_save_preserves_file_timestamp_and_still_checks_conflicts() {
        let dir = TestDir::new("identical-save");
        let store = DocStore::in_dir(dir.path());
        let json = store
            .save(Doc::History, r#"{"schemaVersion":1,"entries":[]}"#)
            .unwrap();
        let path = dir.path().join("history.json");
        let file = File::options().write(true).open(&path).unwrap();
        file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(946684800))
            .unwrap();
        drop(file);
        let before = std::fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(
            store.save_if(Doc::History, None, &json),
            Err(StoreError::Conflict)
        );
        assert_eq!(
            store.save_if(Doc::History, Some(&json), &json).unwrap(),
            json
        );
        assert_eq!(std::fs::metadata(path).unwrap().modified().unwrap(), before);
    }

    #[test]
    #[cfg(unix)]
    fn identical_save_repairs_shared_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new("identical-permissions");
        let store = DocStore::in_dir(dir.path());
        let json = store
            .save(Doc::History, r#"{"schemaVersion":1,"entries":[]}"#)
            .unwrap();
        let path = dir.path().join("history.json");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(store.save(Doc::History, &json).unwrap(), json);
        assert_eq!(
            std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[test]
    fn stale_writable_handle_preserves_a_replaced_future_document() {
        let dir = TestDir::new("future-after-load");
        let store = DocStore::in_dir(dir.path());
        let valid = r#"{"schemaVersion":1,"entries":[]}"#;
        store.save(Doc::History, valid).unwrap();
        let path = dir.path().join("history.json");
        let future = br#"{"schemaVersion":77,"extra":true}"#;
        std::fs::write(&path, future).unwrap();
        assert_eq!(store.save(Doc::History, valid), Err(StoreError::ReadOnly));
        assert_eq!(std::fs::read(path).unwrap(), future);
        assert!(list_bak_files(dir.path(), "history").is_empty());
    }

    #[test]
    fn a_newer_document_is_never_cleared() {
        let dir = TestDir::new("newer-schema");
        let store = DocStore::in_dir(dir.path());
        let target = dir.path().join("history.json");
        let future_bytes = br#"{"schemaVersion":99,"futureFeature":true}"#;
        std::fs::write(&target, future_bytes).unwrap();

        // Load detects Newer, read-only, ZERO backups created.
        let out = store.load(Doc::History).unwrap();
        assert_eq!(out.status, Status::Newer);
        assert!(out.read_only);
        assert_eq!(out.schema_version, Some(99));
        assert!(out.backup.is_none());
        assert!(list_bak_files(dir.path(), "history").is_empty());

        // Save refused.
        assert_eq!(
            store.save(Doc::History, r#"{"schemaVersion":1,"entries":[]}"#),
            Err(StoreError::ReadOnly)
        );
        // Clear refused; file remains untouched.
        assert_eq!(store.clear(Doc::History), Err(StoreError::ReadOnly));
        assert_eq!(std::fs::read(&target).unwrap(), future_bytes);
        assert!(list_bak_files(dir.path(), "history").is_empty());
    }

    #[test]
    fn a_valid_recovered_document_is_never_cleared() {
        let dir = TestDir::new("fi13-recovered");
        let store = DocStore::in_dir(dir.path());
        let target = dir.path().join("settings.json");

        // First load sees corrupt file -> read-only banner shown.
        std::fs::write(&target, b"{bad").unwrap();
        let out = store.load(Doc::Settings).unwrap();
        assert_eq!(out.status, Status::Corrupt);
        assert!(out.read_only);

        // Another window or transient recovery restores a valid file on disk.
        let good = r#"{"schemaVersion":1,"theme":"terminal"}"#;
        std::fs::write(&target, good).unwrap();

        // User clicks stale "Start fresh" -> clear() MUST re-validate and return Recovered!
        assert_eq!(store.clear(Doc::Settings), Err(StoreError::Recovered));
        assert!(target.exists());
        let reloaded = store.load(Doc::Settings).unwrap();
        assert_eq!(reloaded.status, Status::Ok);
        assert!(!reloaded.read_only);
    }

    #[test]
    fn instrument_history_round_trips_and_enforces_the_byte_boundary() {
        use pcalc_api::store::{HISTORY_SNAPSHOT_FIELD, MAX_SNAPSHOT_BYTES};
        use serde_json::{json, Value};

        let dir = TestDir::new("instrument-history");
        let store = DocStore::in_dir(dir.path());
        let mut snapshot = json!({
            "version": 1, "mode": "matrix",
            "settings": { "angleUnit": "grad", "numberFormat": "FIX", "complexMode": "rect", "resultFormat": "mixed" },
            "inputs": { "fields": { "a11": "1/3", "a12": "-2", "a21": "0", "a22": "3" } },
            "result": "1", "steps": ["det(A)"]
        });
        let padding = MAX_SNAPSHOT_BYTES - snapshot.to_string().len();
        snapshot["result"] = json!("x".repeat(1 + padding));
        let mut doc = json!({"schemaVersion":1,"entries":[{
            "id":"mat", "tool":"scientific", "calculator":"scientific", "expression":"det(A)",
            "result":"1", "timestampMs": 10, (HISTORY_SNAPSHOT_FIELD):snapshot
        }]});
        let canonical = store.save_if(Doc::History, None, &doc.to_string()).unwrap();
        let loaded = DocStore::in_dir(dir.path()).load(Doc::History).unwrap();
        let value: Value = serde_json::from_str(&loaded.doc.unwrap()).unwrap();
        assert_eq!(value["entries"][0][HISTORY_SNAPSHOT_FIELD], snapshot);

        doc["entries"][0][HISTORY_SNAPSHOT_FIELD]["result"] = json!("x".repeat(2 + padding));
        assert_eq!(
            store.save(Doc::History, &doc.to_string()),
            Err(StoreError::Invalid)
        );
        assert_eq!(
            store.load(Doc::History).unwrap().doc.as_deref(),
            Some(canonical.as_str())
        );

        doc["entries"][0][HISTORY_SNAPSHOT_FIELD] = json!({ "version": 2 });
        std::fs::write(dir.path().join("history.json"), doc.to_string()).unwrap();
        let future = store.load(Doc::History).unwrap();
        assert_eq!(future.status, Status::Newer);
        assert!(future.read_only);
        assert!(future.backup.is_none());
    }

    #[test]
    fn compare_and_save_detects_concurrent_conflict() {
        let dir = TestDir::new("save-if");
        let store = DocStore::in_dir(dir.path());

        let v1 = store
            .save_if(Doc::History, None, r#"{"schemaVersion":1,"entries":[]}"#)
            .unwrap();
        // Stale caller still expecting None must receive Conflict.
        assert_eq!(
            store.save_if(Doc::History, None, r#"{"schemaVersion":1,"entries":[]}"#),
            Err(StoreError::Conflict)
        );
        // Caller passing exact v1 succeeds.
        assert!(store
            .save_if(
                Doc::History,
                Some(&v1),
                r#"{"schemaVersion":1,"entries":[]}"#
            )
            .is_ok());
    }

    #[test]
    fn save_before_load_never_overwrites_unseen_corrupt_or_newer() {
        let dir = TestDir::new("save-before-load");
        let target = dir.path().join("settings.json");
        std::fs::write(&target, b"corrupt-unseen").unwrap();

        let store = DocStore::in_dir(dir.path());
        assert_eq!(
            store.save(Doc::Settings, r#"{"schemaVersion":1,"theme":"daylight"}"#),
            Err(StoreError::ReadOnly)
        );
        assert_eq!(std::fs::read(&target).unwrap(), b"corrupt-unseen");
    }

    #[test]
    fn too_large_document_is_read_only_and_never_backed_up() {
        let dir = TestDir::new("too-large");
        let target = dir.path().join("settings.json");
        std::fs::write(&target, vec![b' '; read_cap(Doc::Settings) + 1]).unwrap();

        let store = DocStore::in_dir(dir.path());
        let out = store.load(Doc::Settings).unwrap();
        assert_eq!(out.status, Status::TooLarge);
        assert!(out.read_only);
        assert!(out.backup.is_none());
        assert!(list_bak_files(dir.path(), "settings").is_empty());
    }

    #[test]
    fn directory_target_is_unreadable_and_refuses_overwrite() {
        let dir = TestDir::new("dir-target");
        std::fs::create_dir(dir.path().join("state.json")).unwrap();
        let store = DocStore::in_dir(dir.path());
        let out = store.load(Doc::State).unwrap();
        assert_eq!(out.status, Status::Unreadable);
        assert!(out.read_only);
        assert_eq!(
            store.save(Doc::State, r#"{"schemaVersion":1}"#),
            Err(StoreError::ReadOnly)
        );
    }

    #[test]
    fn notes_dir_crud_and_path_traversal_refusal() {
        let dir = TestDir::new("notes-crud");
        let store = DocStore::in_dir(dir.path());

        // Path traversal rejected immediately
        assert_eq!(store.load_note("../escape"), Err(StoreError::InvalidId));
        assert_eq!(store.save_note("a/b", "{}"), Err(StoreError::InvalidId));
        assert_eq!(store.delete_note(""), Err(StoreError::InvalidId));

        let note_json = r#"{"schemaVersion":1,"id":"note-1","headline":"Budget","body":"Line 1\nLine 2","updatedAtMs":42}"#;
        let saved = store.save_note("note-1", note_json).unwrap();
        assert!(dir.path().join("notes").join("note-1.json").is_file());
        assert_eq!(store.list_notes().unwrap(), vec!["note-1".to_string()]);

        let loaded = store.load_note("note-1").unwrap();
        assert_eq!(loaded.status, Status::Ok);
        assert_eq!(loaded.doc.as_deref(), Some(saved.as_str()));

        store.delete_note("note-1").unwrap();
        assert!(store.list_notes().unwrap().is_empty());
    }

    #[test]
    fn docs_lock_file_is_created_and_enforces_exclusivity() {
        let dir = TestDir::new("docs-lock");
        let store = DocStore::in_dir(dir.path());
        store
            .save(Doc::State, r#"{"schemaVersion":1,"lastRoute":"/date"}"#)
            .unwrap();
        let lock_path = dir.path().join(LOCK_FILE);
        assert!(lock_path.is_file());

        // Hold an exclusive lock on docs.lock directly and confirm a second try_lock fails.
        let held = acquire_exclusive_lock(&lock_path).unwrap();
        let second = File::options()
            .read(true)
            .write(true)
            .open(&lock_path)
            .unwrap();
        assert!(second.try_lock().is_err());
        drop(held);
        assert!(second.try_lock().is_ok());
    }

    #[test]
    fn leftovers_of_a_killed_save_neither_block_nor_pile_up() {
        let dir = TestDir::new("leftover-temp");
        let pid = std::process::id();
        let json = r#"{"schemaVersion":1,"entries":[]}"#;
        // Every name this process could pick next is taken, as after a crash
        // in a sandbox that hands out the same process id again.
        let next = crate::fs::TEMP_COUNTER.load(Ordering::Relaxed);
        for seq in next..next + 60 {
            let taken = dir.path().join(format!("history.json.{pid}.{seq}.tmp"));
            std::fs::write(taken, b"half a file").unwrap();
        }
        let other = [
            "history.json.note.1.tmp",
            "state.json.1.1.tmp",
            "history.20200101-000000.bak",
        ];
        for name in other {
            std::fs::write(dir.path().join(name), b"keep").unwrap();
        }
        crate::fs::write_atomic_private(&dir.path().join("history.json"), json.as_bytes()).unwrap();
        let store = DocStore::in_dir(dir.path());
        store
            .save(Doc::History, r#"{"schemaVersion":1,"entries":[] }"#)
            .unwrap();
        let mut names: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        let mut expected = vec!["docs.lock", "history.json"];
        expected.extend(other);
        expected.sort_unstable();
        assert_eq!(names, expected);
    }

    #[test]
    fn memory_store_supports_smoke_test_without_disk() {
        let store = DocStore::memory();
        let empty = store.load(Doc::History).unwrap();
        assert_eq!(empty.status, Status::Empty);
        let saved = store
            .save(Doc::History, r#"{"schemaVersion":1,"entries":[]}"#)
            .unwrap();
        let loaded = store.load(Doc::History).unwrap();
        assert_eq!(loaded.status, Status::Ok);
        assert_eq!(loaded.doc.as_deref(), Some(saved.as_str()));
    }

    type BetweenChecks = Option<Box<dyn FnMut()>>;
    thread_local! {
        static BETWEEN_CHECKS: std::cell::RefCell<BetweenChecks> = const { std::cell::RefCell::new(None) };
    }

    /// Runs inside `save_history_if_settings`, after the settings check and before the history
    /// compare-and-save, on the calling thread.
    pub(super) fn between_checks() {
        BETWEEN_CHECKS.with(|hook| {
            if let Some(run) = hook.borrow_mut().as_mut() {
                run();
            }
        });
    }

    const SETTINGS_30: &str = r#"{"schemaVersion":2,"contrast":"high","historyRetentionDays":30}"#;
    const SETTINGS_FOREVER: &str = r#"{"schemaVersion":2,"contrast":"high"}"#;
    const HISTORY_A: &str = r#"{"schemaVersion":1,"entries":[]}"#;
    const HISTORY_B: &str = r#"{"schemaVersion":1,"entries":[{"id":"b","tool":"percent","calculator":"change","expression":"1 -> 2","result":"100%","timestampMs":5}]}"#;
    const HISTORY_C: &str = r#"{"schemaVersion":1,"entries":[{"id":"c","tool":"percent","calculator":"change","expression":"2 -> 3","result":"50%","timestampMs":6}]}"#;

    /// Settings and history as a window reads them: (settings, history) canonical texts.
    fn seeded(store: &DocStore, settings: &str) -> (String, String) {
        store.save(Doc::Settings, settings).unwrap();
        store.save(Doc::History, HISTORY_A).unwrap();
        (
            store.load(Doc::Settings).unwrap().doc.unwrap(),
            store.load(Doc::History).unwrap().doc.unwrap(),
        )
    }

    #[test]
    fn history_save_goes_ahead_only_while_settings_are_unchanged() {
        let dir = TestDir::new("guard-settings");
        let store = DocStore::in_dir(dir.path());
        let (settings, history) = seeded(&store, SETTINGS_30);

        let saved = store
            .save_history_if_settings(Some(&history), HISTORY_B, &settings)
            .unwrap();
        assert_eq!(
            store.load(Doc::History).unwrap().doc.as_deref(),
            Some(saved.as_str())
        );

        // Another window chooses Forever. The period read before no longer holds.
        store.save(Doc::Settings, SETTINGS_FOREVER).unwrap();
        assert_eq!(
            store.save_history_if_settings(Some(&saved), HISTORY_C, &settings),
            Err(StoreError::Conflict)
        );
        assert_eq!(
            store.load(Doc::History).unwrap().doc.as_deref(),
            Some(saved.as_str())
        );

        // Read again, it goes ahead; settings themselves were never written by these calls.
        let fresh = store.load(Doc::Settings).unwrap().doc.unwrap();
        assert!(store
            .save_history_if_settings(Some(&saved), HISTORY_C, &fresh)
            .is_ok());
        assert_eq!(store.load(Doc::Settings).unwrap().doc, Some(fresh));
    }

    #[test]
    fn history_save_still_compares_the_history() {
        let dir = TestDir::new("guard-history");
        let store = DocStore::in_dir(dir.path());
        let (settings, history) = seeded(&store, SETTINGS_30);
        let other = store.save(Doc::History, HISTORY_B).unwrap();
        assert_eq!(
            store.save_history_if_settings(Some(&history), HISTORY_C, &settings),
            Err(StoreError::Conflict)
        );
        assert_eq!(store.load(Doc::History).unwrap().doc, Some(other));
    }

    #[test]
    fn history_save_never_matches_missing_newer_or_damaged_settings_and_leaves_them_alone() {
        let dir = TestDir::new("guard-unusual");
        let store = DocStore::in_dir(dir.path());
        let (settings, history) = seeded(&store, SETTINGS_30);
        let target = dir.path().join("settings.json");
        let cases: [Option<&[u8]>; 4] = [
            None,
            Some(br#"{"schemaVersion":99,"futureFeature":true}"#),
            Some(b"{bad"),
            Some(b""),
        ];
        for bytes in cases {
            match bytes {
                None => std::fs::remove_file(&target).unwrap(),
                Some(bytes) => std::fs::write(&target, bytes).unwrap(),
            }
            assert_eq!(
                store.save_history_if_settings(Some(&history), HISTORY_B, &settings),
                Err(StoreError::Conflict)
            );
            match bytes {
                None => assert!(path_is_missing(&target)),
                Some(bytes) => assert_eq!(std::fs::read(&target).unwrap(), bytes),
            }
            assert!(list_bak_files(dir.path(), "settings").is_empty());
            assert_eq!(
                store.load(Doc::History).unwrap().doc.as_deref(),
                Some(history.as_str())
            );
        }
        // An empty expected text matches nothing either.
        std::fs::write(&target, SETTINGS_30).unwrap();
        assert_eq!(
            store.save_history_if_settings(Some(&history), HISTORY_B, ""),
            Err(StoreError::Conflict)
        );
    }

    #[test]
    fn history_save_refuses_newer_history_untouched() {
        let dir = TestDir::new("guard-newer-history");
        let store = DocStore::in_dir(dir.path());
        let (settings, history) = seeded(&store, SETTINGS_30);
        let target = dir.path().join("history.json");
        let future = br#"{"schemaVersion":99,"entries":[]}"#;
        std::fs::write(&target, future).unwrap();
        assert_eq!(
            store.save_history_if_settings(Some(&history), HISTORY_B, &settings),
            Err(StoreError::ReadOnly)
        );
        assert_eq!(std::fs::read(&target).unwrap(), future);
        assert!(list_bak_files(dir.path(), "history").is_empty());
    }

    #[test]
    fn history_save_accepts_older_settings_in_the_form_load_returns() {
        let dir = TestDir::new("guard-older-settings");
        let store = DocStore::in_dir(dir.path());
        std::fs::write(
            dir.path().join("settings.json"),
            r#"{"schemaVersion":1,"theme":"daylight","historyRetentionDays":90}"#,
        )
        .unwrap();
        store.save(Doc::History, HISTORY_A).unwrap();
        let settings = store.load(Doc::Settings).unwrap();
        assert_eq!(settings.status, Status::Ok);
        let history = store.load(Doc::History).unwrap().doc.unwrap();
        assert!(store
            .save_history_if_settings(Some(&history), HISTORY_B, settings.doc.as_deref().unwrap())
            .is_ok());
    }

    #[test]
    fn history_save_holds_the_store_lock_from_the_settings_check_to_the_write() {
        let dir = TestDir::new("guard-lock");
        let store = DocStore::in_dir(dir.path());
        let (settings, history) = seeded(&store, SETTINGS_30);
        let lock_path = dir.path().join(LOCK_FILE);
        let held = std::rc::Rc::new(std::cell::Cell::new(None));
        let seen = held.clone();
        BETWEEN_CHECKS.with(|hook| {
            *hook.borrow_mut() = Some(Box::new(move || {
                let other = File::options()
                    .read(true)
                    .write(true)
                    .open(&lock_path)
                    .unwrap();
                seen.set(Some(other.try_lock().is_err()));
            }));
        });
        let saved = store.save_history_if_settings(Some(&history), HISTORY_B, &settings);
        BETWEEN_CHECKS.with(|hook| *hook.borrow_mut() = None);
        assert!(saved.is_ok());
        assert_eq!(
            held.get(),
            Some(true),
            "docs.lock was free between the two checks"
        );
    }

    #[test]
    fn history_save_sees_a_settings_save_made_while_it_waited_for_the_lock() {
        for change_settings in [true, false] {
            let dir = TestDir::new("guard-wait");
            let (settings, history) = seeded(&DocStore::in_dir(dir.path()), SETTINGS_30);
            // Another process holds docs.lock, as during its own save.
            let held = acquire_exclusive_lock(&dir.path().join(LOCK_FILE)).unwrap();
            let path = dir.path().to_path_buf();
            let waiting = std::thread::spawn(move || {
                DocStore::in_dir(path).save_history_if_settings(
                    Some(&history),
                    HISTORY_B,
                    &settings,
                )
            });
            std::thread::sleep(std::time::Duration::from_millis(200));
            if change_settings {
                // That process now saves a new period, still under its lock.
                let canonical = match check(Doc::Settings, SETTINGS_FOREVER.as_bytes()) {
                    Checked::Ok(canonical) => canonical,
                    _ => panic!("test settings must be valid"),
                };
                write_atomic_private(&dir.path().join("settings.json"), canonical.as_bytes())
                    .unwrap();
            }
            drop(held);
            let outcome = waiting.join().unwrap();
            if change_settings {
                assert_eq!(outcome, Err(StoreError::Conflict));
                let stored = DocStore::in_dir(dir.path()).load(Doc::History).unwrap();
                assert_eq!(
                    stored.doc.as_deref().map(|doc| doc.contains("\"b\"")),
                    Some(false)
                );
            } else {
                assert!(outcome.is_ok());
            }
        }
    }

    fn note(headline: &str, body: &str, at: u64) -> String {
        format!(
            r#"{{"schemaVersion":1,"id":"n1","headline":"{headline}","body":"{body}","updatedAtMs":{at}}}"#
        )
    }

    fn stored_note(store: &DocStore) -> Option<String> {
        store.load_note("n1").unwrap().doc
    }

    #[test]
    fn note_compare_looks_at_the_whole_note() {
        let dir = TestDir::new("note-if");
        for store in [DocStore::memory(), DocStore::in_dir(dir.path())] {
            let old = store.save_note("n1", &note("h", "old", 5)).unwrap();
            // The same headline or date says nothing about the body, and the other way round.
            for other in [
                note("h", "new", 5),
                note("x", "old", 5),
                note("h", "old", 6),
                note("x", "new", 6),
            ] {
                assert_eq!(
                    store.delete_note_if("n1", &other),
                    Err(StoreError::Conflict)
                );
                assert_eq!(
                    store.save_note_if("n1", Some(&other), &note("mine", "mine", 7)),
                    Err(StoreError::Conflict)
                );
            }
            assert_eq!(
                store.save_note_if("n1", None, &note("mine", "mine", 7)),
                Err(StoreError::Conflict)
            );
            assert_eq!(stored_note(&store).as_deref(), Some(old.as_str()));

            // Another order of the fields and other spacing is the same note.
            let spaced = r#"{ "updatedAtMs": 5, "body": "old", "headline": "h", "id": "n1", "schemaVersion": 1 }"#;
            let new = store
                .save_note_if("n1", Some(spaced), &note("h", "new", 5))
                .unwrap();
            assert_eq!(stored_note(&store).as_deref(), Some(new.as_str()));
            assert_eq!(store.delete_note_if("n1", &old), Err(StoreError::Conflict));
            assert_eq!(store.delete_note_if("n1", &new), Ok(()));
            assert_eq!(stored_note(&store), None);

            // Nothing stored: a delete or a compared save has nothing to match, a first save does.
            assert_eq!(store.delete_note_if("n1", &new), Err(StoreError::Conflict));
            assert_eq!(
                store.save_note_if("n1", Some(&new), &old),
                Err(StoreError::Conflict)
            );
            assert!(store.save_note_if("n1", None, &old).is_ok());
            assert_eq!(stored_note(&store).as_deref(), Some(old.as_str()));

            assert_eq!(
                store.delete_note_if("../n1", &old),
                Err(StoreError::InvalidId)
            );
            assert_eq!(
                store.save_note_if("../n1", None, &old),
                Err(StoreError::InvalidId)
            );
            assert_eq!(store.delete_note_if("n1", "{}"), Err(StoreError::Invalid));
            assert_eq!(stored_note(&store).as_deref(), Some(old.as_str()));
        }
    }

    #[test]
    fn note_compare_never_touches_newer_or_damaged_notes() {
        let dir = TestDir::new("note-if-ro");
        let store = DocStore::in_dir(dir.path());
        store.save_note("n1", &note("h", "old", 5)).unwrap();
        let path = dir.path().join(NOTES_DIR).join("n1.json");
        for raw in [
            r#"{"schemaVersion":999,"id":"n1","headline":"h","body":"old","updatedAtMs":5}"#,
            "not json",
        ] {
            std::fs::write(&path, raw).unwrap();
            assert_eq!(
                store.delete_note_if("n1", &note("h", "old", 5)),
                Err(StoreError::ReadOnly)
            );
            for expected in [None, Some(note("h", "old", 5))] {
                assert_eq!(
                    store.save_note_if("n1", expected.as_deref(), &note("mine", "mine", 7)),
                    Err(StoreError::ReadOnly)
                );
            }
            assert_eq!(std::fs::read_to_string(&path).unwrap(), raw);
        }
    }

    #[test]
    fn note_compare_sees_what_another_process_saved_while_it_waited() {
        for delete in [true, false] {
            let dir = TestDir::new("note-if-wait");
            let old = note("h", "old", 5);
            DocStore::in_dir(dir.path()).save_note("n1", &old).unwrap();
            // Another process holds docs.lock, as during its own save.
            let held = acquire_exclusive_lock(&dir.path().join(LOCK_FILE)).unwrap();
            let (path, expected) = (dir.path().to_path_buf(), old.clone());
            let waiting = std::thread::spawn(move || {
                let store = DocStore::in_dir(path);
                if delete {
                    store.delete_note_if("n1", &expected)
                } else {
                    store
                        .save_note_if("n1", Some(&expected), &note("mine", "mine", 7))
                        .map(|_| ())
                }
            });
            std::thread::sleep(std::time::Duration::from_millis(200));
            write_atomic_private(
                &dir.path().join(NOTES_DIR).join("n1.json"),
                note("h", "new", 5).as_bytes(),
            )
            .unwrap();
            drop(held);
            assert_eq!(waiting.join().unwrap(), Err(StoreError::Conflict));
            let stored = stored_note(&DocStore::in_dir(dir.path())).unwrap();
            assert!(stored.contains(r#""body":"new""#), "{stored}");
        }
    }
}

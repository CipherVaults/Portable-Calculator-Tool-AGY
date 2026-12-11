// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The desktop file writer (A4-046, A4-047): writes only inside the granted folder, refuses
//! links and existing files, and on disk full, permission denied or cancel leaves no manifest
//! and no temporary file behind.
#![cfg(not(target_arch = "wasm32"))]

use std::cell::Cell as StdCell;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use export_core::fs_sink::{
    EntryKind, FsSink, GrantedFolder, RealFs, SafeFileName, StagedFile, StagingFs,
    WRITE_CHUNK_BYTES,
};
use export_core::grant::{deliver, GrantId, GrantLedger, GrantOrigin, SinkError};
use export_core::{
    export, sha256_hex, Cell, Column, ExportError, ExportOptions, ExportOutcome, ExportRequest,
    ExportTable, Format, Scope,
};

const REV: &str = "sha256:4444444444444444444444444444444444444444444444444444444444444444";

static DIR_COUNTER: AtomicUsize = AtomicUsize::new(0);

/// A fresh empty folder under the system temp folder, removed on drop.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> TempDir {
        let n = DIR_COUNTER.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!(
            "agy-export-core-test-{}-{tag}-{n}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        TempDir(p)
    }

    fn path(&self) -> &Path {
        &self.0
    }

    /// Every entry name in the folder, sorted.
    fn names(&self) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(&self.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn outcome(rows: usize) -> ExportOutcome {
    let t = ExportTable::new(
        None,
        vec![Column::new("note", None)],
        (0..rows)
            .map(|i| vec![Cell::Text(format!("row {i} {}", "x".repeat(40)))])
            .collect(),
        vec![],
    )
    .unwrap();
    let r = ExportRequest::new(
        "p",
        REV,
        Scope::project(),
        Format::Csv,
        ExportOptions::default(),
    )
    .unwrap();
    export(&r, &t).unwrap()
}

/// Write `out` through `sink` with a fresh person grant.
fn save<F: StagingFs>(sink: &mut FsSink<F>, out: &ExportOutcome) -> Result<(), ExportError> {
    let mut ledger = GrantLedger::new();
    let id = GrantId::new("grant-0000000000000001").unwrap();
    ledger
        .issue(
            id.clone(),
            Format::Csv,
            out.artifact.bytes.len(),
            GrantOrigin::PersonInHostDialog,
        )
        .unwrap();
    deliver(&mut ledger, sink, &id, out).map(|_| ())
}

fn real_sink(dir: &TempDir, name: &str, replace: bool) -> FsSink<RealFs> {
    FsSink::new(
        GrantedFolder::new(dir.path()).unwrap(),
        SafeFileName::new(name, Format::Csv).unwrap(),
        replace,
        Arc::new(AtomicBool::new(false)),
    )
}

fn grant_err(reason: &'static str) -> Result<(), ExportError> {
    Err(ExportError::Grant { reason })
}

#[test]
fn writes_artifact_then_manifest_and_nothing_else() {
    let dir = TempDir::new("ok");
    let out = outcome(5);
    let mut sink = real_sink(&dir, "results.csv", false);
    save(&mut sink, &out).unwrap();
    assert_eq!(dir.names(), ["results.csv", "results.csv.manifest.json"]);
    let art = fs::read(dir.path().join("results.csv")).unwrap();
    assert_eq!(art, out.artifact.bytes);
    assert_eq!(sha256_hex(&art), out.manifest.artifacts[0].sha256);
    let man = fs::read_to_string(dir.path().join("results.csv.manifest.json")).unwrap();
    assert_eq!(man, out.manifest_json);
}

#[test]
fn existing_file_is_never_touched_without_permission() {
    let dir = TempDir::new("exists");
    fs::write(dir.path().join("results.csv"), b"keep me").unwrap();
    let mut sink = real_sink(&dir, "results.csv", false);
    assert_eq!(save(&mut sink, &outcome(2)), grant_err("already_exists"));
    assert_eq!(
        fs::read(dir.path().join("results.csv")).unwrap(),
        b"keep me"
    );
    assert_eq!(dir.names(), ["results.csv"]);

    // An existing manifest alone also blocks a write without permission.
    let dir2 = TempDir::new("exists-manifest");
    fs::write(dir2.path().join("results.csv.manifest.json"), b"{}").unwrap();
    let mut sink = real_sink(&dir2, "results.csv", false);
    assert_eq!(save(&mut sink, &outcome(2)), grant_err("already_exists"));
    assert_eq!(dir2.names(), ["results.csv.manifest.json"]);
}

#[test]
fn replace_swaps_both_files() {
    let dir = TempDir::new("replace");
    fs::write(dir.path().join("results.csv"), b"old").unwrap();
    fs::write(
        dir.path().join("results.csv.manifest.json"),
        b"old manifest",
    )
    .unwrap();
    let out = outcome(3);
    let mut sink = real_sink(&dir, "results.csv", true);
    save(&mut sink, &out).unwrap();
    assert_eq!(
        fs::read(dir.path().join("results.csv")).unwrap(),
        out.artifact.bytes
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("results.csv.manifest.json")).unwrap(),
        out.manifest_json
    );
    assert_eq!(dir.names(), ["results.csv", "results.csv.manifest.json"]);
}

#[test]
fn a_folder_in_the_way_is_refused_even_with_replace() {
    let dir = TempDir::new("dir-in-way");
    fs::create_dir(dir.path().join("results.csv")).unwrap();
    let mut sink = real_sink(&dir, "results.csv", true);
    assert_eq!(save(&mut sink, &outcome(2)), grant_err("already_exists"));
    assert_eq!(dir.names(), ["results.csv"]);
}

#[cfg(unix)]
mod links {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn link_destination_is_refused() {
        let dir = TempDir::new("link-dest");
        let outside = TempDir::new("link-target");
        let target = outside.path().join("victim.txt");
        fs::write(&target, b"do not overwrite").unwrap();
        symlink(&target, dir.path().join("results.csv")).unwrap();
        for replace in [false, true] {
            let mut sink = real_sink(&dir, "results.csv", replace);
            assert_eq!(save(&mut sink, &outcome(2)), grant_err("symlink_refused"));
            assert_eq!(fs::read(&target).unwrap(), b"do not overwrite");
        }
        assert_eq!(dir.names(), ["results.csv"]);
        // A dangling link is refused too.
        let dir2 = TempDir::new("dangling");
        symlink(
            outside.path().join("nothing"),
            dir2.path().join("results.csv"),
        )
        .unwrap();
        let mut sink = real_sink(&dir2, "results.csv", false);
        assert_eq!(save(&mut sink, &outcome(2)), grant_err("symlink_refused"));
        assert!(!outside.path().join("nothing").exists());
    }

    #[test]
    fn link_as_manifest_destination_is_refused() {
        let dir = TempDir::new("link-manifest");
        let outside = TempDir::new("link-manifest-target");
        let target = outside.path().join("victim.json");
        fs::write(&target, b"keep").unwrap();
        symlink(&target, dir.path().join("results.csv.manifest.json")).unwrap();
        let mut sink = real_sink(&dir, "results.csv", true);
        assert_eq!(save(&mut sink, &outcome(2)), grant_err("symlink_refused"));
        assert_eq!(fs::read(&target).unwrap(), b"keep");
        assert_eq!(dir.names(), ["results.csv.manifest.json"]);
    }

    #[test]
    fn linked_folder_is_refused_at_grant_time() {
        let real = TempDir::new("real-folder");
        let parent = TempDir::new("link-parent");
        let link = parent.path().join("folder-link");
        symlink(real.path(), &link).unwrap();
        assert_eq!(GrantedFolder::new(&link), Err(SinkError::SymlinkRefused));
    }

    #[test]
    fn linked_folder_with_a_trailing_slash_or_dot_is_refused() {
        let real = TempDir::new("real-folder-2");
        let parent = TempDir::new("link-parent-2");
        let link = parent.path().join("folder-link");
        symlink(real.path(), &link).unwrap();
        let s = link.to_string_lossy().into_owned();
        for p in [
            format!("{s}/"),
            format!("{s}/."),
            format!("{s}//"),
            format!("{s}/./"),
        ] {
            assert!(GrantedFolder::new(Path::new(&p)).is_err(), "{p}");
        }
        // A plain path to a real folder still works.
        assert!(GrantedFolder::new(real.path()).is_ok());
    }

    #[test]
    fn folder_swapped_for_a_link_after_staging_is_refused() {
        // The folder is swapped for a link while the files are being checked, after both
        // temporary files exist: the last check before anything visible catches it.
        let parent = TempDir::new("late-swap-parent");
        let chosen = parent.path().join("chosen");
        let moved = parent.path().join("moved");
        fs::create_dir(&chosen).unwrap();
        let (c, m) = (chosen.clone(), moved.clone());
        let faults = Faults {
            after_read: Some((
                1,
                Rc::new(move || {
                    fs::rename(&c, &m).unwrap();
                    symlink(&m, &c).unwrap();
                }),
            )),
            ..Faults::default()
        };
        let mut sink = FsSink::with_fs(
            GrantedFolder::new(&chosen).unwrap(),
            SafeFileName::new("results.csv", Format::Csv).unwrap(),
            false,
            Arc::new(AtomicBool::new(false)),
            FaultyFs::new(faults),
        );
        assert_eq!(save(&mut sink, &outcome(2)), grant_err("symlink_refused"));
        let left: Vec<_> = fs::read_dir(&moved)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| !n.ends_with(".agy-partial"))
            .collect();
        assert!(left.is_empty(), "{left:?}");
    }

    #[test]
    fn folder_swapped_for_a_link_after_the_grant_is_refused() {
        let parent = TempDir::new("swap-parent");
        let elsewhere = TempDir::new("swap-elsewhere");
        let chosen = parent.path().join("chosen");
        fs::create_dir(&chosen).unwrap();
        let folder = GrantedFolder::new(&chosen).unwrap();
        fs::remove_dir(&chosen).unwrap();
        symlink(elsewhere.path(), &chosen).unwrap();
        let mut sink = FsSink::new(
            folder,
            SafeFileName::new("results.csv", Format::Csv).unwrap(),
            false,
            Arc::new(AtomicBool::new(false)),
        );
        assert_eq!(save(&mut sink, &outcome(2)), grant_err("symlink_refused"));
        assert!(fs::read_dir(elsewhere.path()).unwrap().next().is_none());
    }

    #[test]
    fn folder_renamed_and_replaced_after_the_grant_writes_into_the_folder_now_at_that_path() {
        let parent = TempDir::new("rename-parent");
        let chosen = parent.path().join("chosen");
        fs::create_dir(&chosen).unwrap();
        let folder = GrantedFolder::new(&chosen).unwrap();
        // The granted folder moves away; a different real folder takes its name.
        fs::rename(&chosen, parent.path().join("moved")).unwrap();
        fs::create_dir(&chosen).unwrap();
        let mut sink = FsSink::new(
            folder,
            SafeFileName::new("results.csv", Format::Csv).unwrap(),
            false,
            Arc::new(AtomicBool::new(false)),
        );
        // Same path, same canonical name: the write lands in the folder now at that name,
        // which is still inside the person's chosen path. Recorded as a known limit (no handles).
        assert!(save(&mut sink, &outcome(2)).is_ok());
    }
}

#[test]
fn file_names_that_leave_the_folder_are_refused() {
    for bad in [
        "../results.csv",
        "..\\results.csv",
        "sub/results.csv",
        "/etc/results.csv",
        "C:\\results.csv",
        "results.csv/",
        "..",
        ".",
    ] {
        assert_eq!(
            SafeFileName::new(bad, Format::Csv),
            Err(SinkError::BadFileName),
            "{bad}"
        );
    }
}

#[test]
fn a_name_for_another_format_is_refused_at_write_time() {
    let dir = TempDir::new("wrong-format");
    let out = outcome(2);
    let mut sink = FsSink::new(
        GrantedFolder::new(dir.path()).unwrap(),
        SafeFileName::new("results.json", Format::Json).unwrap(),
        false,
        Arc::new(AtomicBool::new(false)),
    );
    assert_eq!(save(&mut sink, &out), grant_err("bad_file_name"));
    assert!(dir.names().is_empty());
}

#[test]
fn missing_folder_is_refused() {
    let dir = TempDir::new("gone");
    let gone = dir.path().join("not-here");
    assert_eq!(GrantedFolder::new(&gone), Err(SinkError::Gone));
    let file = dir.path().join("a-file");
    fs::write(&file, b"x").unwrap();
    assert_eq!(GrantedFolder::new(&file), Err(SinkError::Gone));
}

// ------------------------------------------------------------------ fault injection

/// When and how the faulty file system fails.
#[derive(Clone, Default)]
struct Faults {
    /// Fail `create_new` for the n-th temporary file (0 = artifact, 1 = manifest).
    create_fails: Option<(usize, io::ErrorKind)>,
    /// Fail a write once this many bytes have gone into the n-th temporary file.
    write_fails_after: Option<(usize, usize, io::ErrorKind)>,
    /// Set the cancel flag once this many bytes have gone into the n-th temporary file.
    cancel_after: Option<(usize, usize, Arc<AtomicBool>)>,
    /// Flip one byte while writing the n-th temporary file (the disk "lies").
    corrupt: Option<usize>,
    /// Fail the n-th move into place (link or rename).
    commit_fails: Option<(usize, io::ErrorKind)>,
    sync_dir_fails: bool,
    /// Fail only the n-th folder flush (0 = the check before anything visible changes).
    sync_dir_fails_at: Option<usize>,
    /// Fail every removal of a file with exactly this name.
    remove_fails_name: Option<&'static str>,
    /// Removing a file with exactly this name finds it already gone (another program removed it).
    remove_finds_gone_name: Option<&'static str>,
    /// Just before the n-th move into place, another program creates the destination.
    late_file_at_commit: Option<usize>,
    /// Run this just after the n-th file is opened for reading back.
    after_read: Option<(usize, Rc<dyn Fn()>)>,
    /// Every hard link fails with this error (as on file systems without hard links, which
    /// report it in different ways).
    link_error: Option<io::ErrorKind>,
    /// Counts every move attempt (link or rename).
    moves: Option<Rc<StdCell<usize>>>,
    /// File systems without hard links.
    no_hard_links: bool,
}

struct FaultyFs {
    real: RealFs,
    faults: Faults,
    creates: usize,
    commits: usize,
    syncs: usize,
    reads: usize,
    /// A destination whose move failed: the same move by rename fails too, so a fault means
    /// "this file cannot be moved there", not just "the hard link failed".
    failed_to: Option<(PathBuf, io::ErrorKind)>,
}

impl FaultyFs {
    fn new(faults: Faults) -> FaultyFs {
        FaultyFs {
            real: RealFs,
            faults,
            creates: 0,
            commits: 0,
            syncs: 0,
            reads: 0,
            failed_to: None,
        }
    }

    fn commit_fault(&mut self, to: &Path) -> io::Result<()> {
        if let Some(m) = &self.faults.moves {
            m.set(m.get() + 1);
        }
        let n = self.commits;
        self.commits += 1;
        if self.faults.late_file_at_commit == Some(n) {
            fs::write(to, b"late").unwrap();
        }
        match self.faults.commit_fails {
            Some((at, kind)) if at == n => {
                self.failed_to = Some((to.to_path_buf(), kind));
                Err(io::Error::from(kind))
            }
            _ => Ok(()),
        }
    }
}

struct FaultyFile {
    inner: Box<dyn StagedFile>,
    written: Rc<StdCell<usize>>,
    fail_after: Option<(usize, io::ErrorKind)>,
    cancel_after: Option<(usize, Arc<AtomicBool>)>,
    corrupt: bool,
}

impl StagedFile for FaultyFile {
    fn write_all(&mut self, buf: &[u8]) -> io::Result<()> {
        if let Some((limit, kind)) = self.fail_after {
            if self.written.get() + buf.len() > limit {
                return Err(io::Error::from(kind));
            }
        }
        let mut data = buf.to_vec();
        if self.corrupt && self.written.get() == 0 && !data.is_empty() {
            data[0] ^= 0x20;
        }
        self.inner.write_all(&data)?;
        self.written.set(self.written.get() + buf.len());
        if let Some((limit, flag)) = &self.cancel_after {
            if self.written.get() >= *limit {
                flag.store(true, Ordering::SeqCst);
            }
        }
        Ok(())
    }

    fn sync_all(&mut self) -> io::Result<()> {
        self.inner.sync_all()
    }
}

impl StagingFs for FaultyFs {
    fn create_new(&mut self, path: &Path) -> io::Result<Box<dyn StagedFile>> {
        let n = self.creates;
        self.creates += 1;
        if let Some((at, kind)) = self.faults.create_fails {
            if at == n {
                return Err(io::Error::from(kind));
            }
        }
        let inner = self.real.create_new(path)?;
        Ok(Box::new(FaultyFile {
            inner,
            written: Rc::new(StdCell::new(0)),
            fail_after: self
                .faults
                .write_fails_after
                .filter(|(at, _, _)| *at == n)
                .map(|(_, limit, kind)| (limit, kind)),
            cancel_after: self
                .faults
                .cancel_after
                .clone()
                .filter(|(at, _, _)| *at == n)
                .map(|(_, limit, flag)| (limit, flag)),
            corrupt: self.faults.corrupt == Some(n),
        }))
    }

    fn open_read(&mut self, path: &Path) -> io::Result<Box<dyn Read>> {
        let n = self.reads;
        self.reads += 1;
        let file = self.real.open_read(path)?;
        if let Some((at, hook)) = &self.faults.after_read {
            if *at == n {
                hook();
            }
        }
        Ok(file)
    }

    fn link_no_clobber(&mut self, from: &Path, to: &Path) -> io::Result<()> {
        if self.faults.no_hard_links {
            // Counted as a move attempt too, so `late_file_at_commit` lands before the
            // fallback's own check.
            self.commit_fault(to)?;
            self.commits -= 1;
            return Err(io::Error::from(io::ErrorKind::Unsupported));
        }
        self.commit_fault(to)?;
        if let Some(kind) = self.faults.link_error {
            return Err(io::Error::from(kind));
        }
        self.real.link_no_clobber(from, to)
    }

    fn rename(&mut self, from: &Path, to: &Path) -> io::Result<()> {
        if let Some((path, kind)) = self.failed_to.take() {
            if path == to {
                return Err(io::Error::from(kind));
            }
        }
        self.commit_fault(to)?;
        self.real.rename(from, to)
    }

    fn remove_file(&mut self, path: &Path) -> io::Result<()> {
        if let Some(name) = self.faults.remove_fails_name {
            if path.file_name().and_then(|n| n.to_str()) == Some(name) {
                return Err(io::Error::from(io::ErrorKind::PermissionDenied));
            }
        }
        if let Some(name) = self.faults.remove_finds_gone_name {
            if path.file_name().and_then(|n| n.to_str()) == Some(name) {
                self.real.remove_file(path)?;
                return Err(io::Error::from(io::ErrorKind::NotFound));
            }
        }
        self.real.remove_file(path)
    }

    fn entry_kind(&mut self, path: &Path) -> io::Result<EntryKind> {
        self.real.entry_kind(path)
    }

    fn canonicalize(&mut self, path: &Path) -> io::Result<PathBuf> {
        self.real.canonicalize(path)
    }

    fn sync_dir(&mut self, dir: &Path) -> io::Result<()> {
        let n = self.syncs;
        self.syncs += 1;
        if self.faults.sync_dir_fails || self.faults.sync_dir_fails_at == Some(n) {
            return Err(io::Error::other("sync failed"));
        }
        self.real.sync_dir(dir)
    }
}

fn faulty_sink(
    dir: &TempDir,
    replace: bool,
    cancel: Arc<AtomicBool>,
    faults: Faults,
) -> FsSink<FaultyFs> {
    FsSink::with_fs(
        GrantedFolder::new(dir.path()).unwrap(),
        SafeFileName::new("results.csv", Format::Csv).unwrap(),
        replace,
        cancel,
        FaultyFs::new(faults),
    )
}

/// A table bigger than several write pieces, so faults can land mid-file.
fn big() -> ExportOutcome {
    let out = outcome(8_000);
    assert!(out.artifact.bytes.len() > 4 * WRITE_CHUNK_BYTES);
    out
}

#[test]
fn disk_full_mid_artifact_leaves_nothing() {
    let dir = TempDir::new("full-art");
    let faults = Faults {
        write_fails_after: Some((0, 2 * WRITE_CHUNK_BYTES, io::ErrorKind::StorageFull)),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &big()), grant_err("disk_full"));
    assert!(dir.names().is_empty(), "{:?}", dir.names());
}

#[test]
fn disk_full_on_manifest_leaves_nothing() {
    let dir = TempDir::new("full-man");
    let faults = Faults {
        write_fails_after: Some((1, 10, io::ErrorKind::QuotaExceeded)),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &big()), grant_err("disk_full"));
    assert!(dir.names().is_empty(), "{:?}", dir.names());
}

#[test]
fn permission_denied_leaves_nothing() {
    for at in [0, 1] {
        let dir = TempDir::new("perm");
        let faults = Faults {
            create_fails: Some((at, io::ErrorKind::PermissionDenied)),
            ..Faults::default()
        };
        let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
        assert_eq!(save(&mut sink, &big()), grant_err("permission_denied"));
        assert!(dir.names().is_empty(), "at {at}: {:?}", dir.names());
    }
}

#[test]
fn read_only_folder_reports_permission_denied() {
    let dir = TempDir::new("ro");
    let faults = Faults {
        create_fails: Some((0, io::ErrorKind::ReadOnlyFilesystem)),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(2)), grant_err("permission_denied"));
    assert!(dir.names().is_empty());
}

#[test]
fn cancel_mid_write_stops_at_the_next_piece_and_leaves_nothing() {
    let dir = TempDir::new("cancel");
    let cancel = Arc::new(AtomicBool::new(false));
    let faults = Faults {
        cancel_after: Some((0, WRITE_CHUNK_BYTES, cancel.clone())),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, cancel.clone(), faults);
    assert_eq!(save(&mut sink, &big()), grant_err("cancelled"));
    assert!(cancel.load(Ordering::SeqCst));
    assert!(dir.names().is_empty(), "{:?}", dir.names());
}

#[test]
fn cancel_before_the_write_writes_nothing() {
    let dir = TempDir::new("cancel-early");
    let cancel = Arc::new(AtomicBool::new(true));
    let mut sink = faulty_sink(&dir, false, cancel, Faults::default());
    assert_eq!(save(&mut sink, &outcome(2)), grant_err("cancelled"));
    assert!(dir.names().is_empty());
}

#[test]
fn bytes_that_read_back_wrong_are_never_moved_into_place() {
    for at in [0, 1] {
        let dir = TempDir::new("corrupt");
        let faults = Faults {
            corrupt: Some(at),
            ..Faults::default()
        };
        let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
        assert_eq!(save(&mut sink, &big()), grant_err("verify_failed"));
        assert!(dir.names().is_empty(), "at {at}: {:?}", dir.names());
    }
}

#[test]
fn failure_moving_the_manifest_removes_the_new_artifact() {
    let dir = TempDir::new("commit-man");
    let faults = Faults {
        commit_fails: Some((1, io::ErrorKind::Other)),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("write_failed"));
    assert!(dir.names().is_empty(), "{:?}", dir.names());
}

#[test]
fn failure_moving_the_artifact_leaves_nothing() {
    let dir = TempDir::new("commit-art");
    let faults = Faults {
        commit_fails: Some((0, io::ErrorKind::StorageFull)),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("disk_full"));
    assert!(dir.names().is_empty(), "{:?}", dir.names());
}

#[test]
fn replace_never_leaves_an_old_manifest_beside_a_new_file() {
    let dir = TempDir::new("replace-fail");
    fs::write(dir.path().join("results.csv"), b"old").unwrap();
    fs::write(
        dir.path().join("results.csv.manifest.json"),
        b"old manifest",
    )
    .unwrap();
    // Moves: old manifest aside (0), old artifact aside (1), new artifact in (2), new
    // manifest in (3).
    let faults = Faults {
        commit_fails: Some((3, io::ErrorKind::Other)),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, true, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("write_failed"));
    // The new artifact was in place when the manifest move failed: the write is undone and the
    // old pair is put back exactly, with no hidden leftovers.
    assert_eq!(dir.names(), ["results.csv", "results.csv.manifest.json"]);
    assert_eq!(fs::read(dir.path().join("results.csv")).unwrap(), b"old");
    assert_eq!(
        fs::read(dir.path().join("results.csv.manifest.json")).unwrap(),
        b"old manifest"
    );
}

#[test]
fn a_folder_that_cannot_be_flushed_is_refused_before_any_file_appears() {
    // A write-only "drop box" folder cannot be opened to flush. That is found out by the check
    // before anything visible changes, so no file, not even the artifact, is left.
    let dir = TempDir::new("sync-dir");
    let faults = Faults {
        sync_dir_fails: true,
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("write_failed"));
    assert!(dir.names().is_empty(), "{:?}", dir.names());
    // Refused before any move: nothing was ever visible, not even for a moment.
    let moves = Rc::new(StdCell::new(0));
    let faults = Faults {
        sync_dir_fails_at: Some(0),
        moves: Some(moves.clone()),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("write_failed"));
    assert_eq!(moves.get(), 0);
}

#[test]
fn a_flush_failing_after_a_file_is_in_place_undoes_the_write() {
    // Flush 1 follows the artifact, flush 2 follows the manifest.
    for at in [1, 2] {
        let dir = TempDir::new("sync-late");
        let faults = Faults {
            sync_dir_fails_at: Some(at),
            ..Faults::default()
        };
        let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
        assert_eq!(save(&mut sink, &outcome(3)), grant_err("write_failed"));
        assert!(dir.names().is_empty(), "at {at}: {:?}", dir.names());
    }
}

/// Moves during a replace, in order: old manifest aside (0), old artifact aside (1), new
/// artifact in (2), new manifest in (3). A failure at any of them puts the old pair back.
#[test]
fn a_failed_replace_puts_the_old_pair_back_exactly() {
    let failures = (0..4)
        .map(|at| Faults {
            commit_fails: Some((at, io::ErrorKind::Other)),
            ..Faults::default()
        })
        .chain((1..3).map(|at| Faults {
            sync_dir_fails_at: Some(at),
            ..Faults::default()
        }));
    for (i, faults) in failures.enumerate() {
        let dir = TempDir::new("replace-undo");
        fs::write(dir.path().join("results.csv"), b"old").unwrap();
        fs::write(
            dir.path().join("results.csv.manifest.json"),
            b"old manifest",
        )
        .unwrap();
        let mut sink = faulty_sink(&dir, true, Arc::new(AtomicBool::new(false)), faults);
        assert_eq!(
            save(&mut sink, &outcome(3)),
            grant_err("write_failed"),
            "case {i}"
        );
        assert_eq!(
            dir.names(),
            ["results.csv", "results.csv.manifest.json"],
            "case {i}"
        );
        assert_eq!(fs::read(dir.path().join("results.csv")).unwrap(), b"old");
        assert_eq!(
            fs::read(dir.path().join("results.csv.manifest.json")).unwrap(),
            b"old manifest"
        );
    }
}

#[test]
fn a_replace_that_succeeds_leaves_no_old_copies() {
    let dir = TempDir::new("replace-tidy");
    fs::write(dir.path().join("results.csv"), b"old").unwrap();
    fs::write(
        dir.path().join("results.csv.manifest.json"),
        b"old manifest",
    )
    .unwrap();
    let mut sink = faulty_sink(
        &dir,
        true,
        Arc::new(AtomicBool::new(false)),
        Faults::default(),
    );
    save(&mut sink, &outcome(3)).unwrap();
    assert_eq!(dir.names(), ["results.csv", "results.csv.manifest.json"]);
}

#[test]
fn an_undo_that_cannot_finish_says_so() {
    // The artifact is in place, the next flush fails, and the new artifact cannot be removed:
    // the person is told the folder may not be as it was, not just "could not save".
    let dir = TempDir::new("cleanup");
    let faults = Faults {
        sync_dir_fails_at: Some(1),
        remove_fails_name: Some("results.csv"),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("cleanup_failed"));
    // Above all, no manifest claims the leftover file is a finished export.
    assert_eq!(dir.names(), ["results.csv"]);
}

#[test]
fn a_file_that_appears_at_the_last_moment_is_never_overwritten() {
    for no_hard_links in [false, true] {
        for at in [0, 1] {
            let dir = TempDir::new("late");
            let faults = Faults {
                late_file_at_commit: Some(at),
                no_hard_links,
                ..Faults::default()
            };
            let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
            assert_eq!(
                save(&mut sink, &outcome(3)),
                grant_err("already_exists"),
                "links {no_hard_links} at {at}"
            );
            // Only the other program's file is left, untouched.
            let late = if at == 0 {
                "results.csv"
            } else {
                "results.csv.manifest.json"
            };
            assert_eq!(dir.names(), [late], "links {no_hard_links} at {at}");
            assert_eq!(fs::read(dir.path().join(late)).unwrap(), b"late");
        }
    }
}

#[test]
fn a_manifest_that_differs_from_its_digest_is_never_written() {
    use export_core::grant::{ArtifactSink, Delivery};
    let dir = TempDir::new("digest");
    let out = outcome(3);
    let mut sink = real_sink(&dir, "results.csv", false);
    let delivery = Delivery {
        grant: GrantId::new("grant-0000000000000002").unwrap(),
        format: Format::Csv,
        media_type: out.artifact.media_type,
        sha256: out.artifact.sha256.clone(),
        bytes: out.artifact.bytes.len(),
        manifest_digest: out.manifest_digest.clone(),
    };
    let mut other = out.manifest_json.clone().into_bytes();
    let last = other.len() - 2;
    other[last] ^= 1;
    assert_eq!(
        sink.write_export(&delivery, &out.artifact.bytes, &other),
        Err(SinkError::VerifyFailed)
    );
    assert!(dir.names().is_empty());
    // The same delivery with the real manifest is written.
    sink.write_export(&delivery, &out.artifact.bytes, out.manifest_json.as_bytes())
        .unwrap();
}

#[test]
fn without_hard_links_it_still_refuses_to_overwrite() {
    let dir = TempDir::new("no-links");
    let out = outcome(3);
    let faults = Faults {
        no_hard_links: true,
        ..Faults::default()
    };
    let mut sink = faulty_sink(
        &dir,
        false,
        Arc::new(AtomicBool::new(false)),
        faults.clone(),
    );
    save(&mut sink, &out).unwrap();
    assert_eq!(
        fs::read(dir.path().join("results.csv")).unwrap(),
        out.artifact.bytes
    );
    let mut again = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut again, &outcome(4)), grant_err("already_exists"));
    assert_eq!(
        fs::read(dir.path().join("results.csv")).unwrap(),
        out.artifact.bytes
    );
}

#[test]
fn errors_never_carry_a_path() {
    let dir = TempDir::new("no-path-in-errors");
    fs::write(dir.path().join("results.csv"), b"x").unwrap();
    let mut sink = real_sink(&dir, "results.csv", false);
    let e = save(&mut sink, &outcome(2)).unwrap_err();
    let text = e.to_string();
    assert!(
        !text.contains(dir.path().to_string_lossy().as_ref()),
        "{text}"
    );
    assert!(!text.contains("results.csv"), "{text}");
}

#[test]
fn file_names_with_invisible_or_direction_characters_are_refused() {
    for bad in [
        "results\u{202e}vsc.csv",
        "res\u{200b}ults.csv",
        "res\u{00ad}ults.csv",
        "\u{feff}results.csv",
        "res\u{2060}ults.csv",
        "res\u{200f}ults.csv",
        "res\u{e0041}ults.csv",
        "res\u{206a}ults.csv",
        "res\u{fff9}ults.csv",
        "res\u{1bca0}ults.csv",
        "res\u{fff0}ults.csv",
        "res\u{e0080}ults.csv",
        "res\u{3164}ults.csv",
        "res\u{034f}ults.csv",
        "res\u{2800}ults.csv",
    ] {
        assert_eq!(
            SafeFileName::new(bad, Format::Csv),
            Err(SinkError::BadFileName),
            "{bad:?}"
        );
    }
    assert!(SafeFileName::new("نتائج.csv", Format::Csv).is_ok());
    assert!(SafeFileName::new("結果.csv", Format::Csv).is_ok());
    // Persian needs the zero-width non-joiner inside ordinary words.
    assert!(SafeFileName::new("نامه\u{200c}ها.csv", Format::Csv).is_ok());
    // Emoji, Japanese name variants and traditional Mongolian need variation selectors.
    for name in [
        "\u{2764}\u{fe0f} notes.csv",
        "\u{845b}\u{e0100}\u{98fe}.csv",
        "\u{182c}\u{1820}\u{1837}\u{180e}\u{1820}.csv",
        "\u{1828}\u{180b}.csv",
    ] {
        assert!(SafeFileName::new(name, Format::Csv).is_ok(), "{name:?}");
    }
}

fn visible(dir: &TempDir) -> Vec<String> {
    dir.names()
        .into_iter()
        .filter(|n| !n.starts_with('.'))
        .collect()
}

fn hidden_old(dir: &TempDir) -> Vec<Vec<u8>> {
    let mut v: Vec<Vec<u8>> = dir
        .names()
        .into_iter()
        .filter(|n| n.ends_with(".agy-old"))
        .map(|n| fs::read(dir.path().join(n)).unwrap())
        .collect();
    v.sort();
    v
}

fn old_pair(dir: &TempDir) {
    fs::write(dir.path().join("results.csv"), b"old").unwrap();
    fs::write(
        dir.path().join("results.csv.manifest.json"),
        b"old manifest",
    )
    .unwrap();
}

/// Two failures in a row: the last flush fails, then the new manifest cannot be removed. The
/// undo stops there, so the new pair stays whole rather than leaving a manifest alone.
#[test]
fn an_undo_that_cannot_remove_the_new_manifest_keeps_the_new_pair_whole() {
    let dir = TempDir::new("undo-e4");
    let out = outcome(3);
    let faults = Faults {
        sync_dir_fails_at: Some(2),
        remove_fails_name: Some("results.csv.manifest.json"),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &out), grant_err("cleanup_failed"));
    assert_eq!(dir.names(), ["results.csv", "results.csv.manifest.json"]);
    assert_eq!(
        fs::read(dir.path().join("results.csv")).unwrap(),
        out.artifact.bytes
    );
}

/// A new file that is already gone when the undo removes it counts as removed: its name is free,
/// so the old pair is put back and the folder is as it was.
#[test]
fn an_undo_that_finds_a_new_file_already_gone_still_restores_the_old_pair() {
    for name in ["results.csv", "results.csv.manifest.json"] {
        let dir = TempDir::new("undo-gone");
        old_pair(&dir);
        let faults = Faults {
            sync_dir_fails_at: Some(2),
            remove_finds_gone_name: Some(name),
            ..Faults::default()
        };
        let mut sink = faulty_sink(&dir, true, Arc::new(AtomicBool::new(false)), faults);
        let err = save(&mut sink, &outcome(3));
        assert!(
            err.is_err() && err != grant_err("cleanup_failed"),
            "{name}: {err:?}"
        );
        assert_eq!(visible(&dir), ["results.csv", "results.csv.manifest.json"]);
        assert_eq!(fs::read(dir.path().join("results.csv")).unwrap(), b"old");
        assert_eq!(
            fs::read(dir.path().join("results.csv.manifest.json")).unwrap(),
            b"old manifest"
        );
        assert!(hidden_old(&dir).is_empty(), "{name}");
    }
}

/// Replace, then two failures: the last flush fails and the old artifact cannot be put back.
/// The old manifest then stays hidden too, so no manifest stands beside a missing artifact.
#[test]
fn an_undo_that_cannot_restore_the_old_artifact_keeps_the_old_manifest_hidden() {
    let dir = TempDir::new("undo-e5");
    old_pair(&dir);
    // Moves: 0 and 1 set the old pair aside, 2 and 3 put the new pair in, 4 is the first
    // move back (the old artifact).
    let faults = Faults {
        sync_dir_fails_at: Some(2),
        commit_fails: Some((4, io::ErrorKind::Other)),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, true, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("cleanup_failed"));
    assert!(visible(&dir).is_empty(), "{:?}", dir.names());
    assert_eq!(
        hidden_old(&dir),
        [b"old".to_vec(), b"old manifest".to_vec()]
    );
}

/// Replace, the new manifest's move fails, and the new artifact cannot be removed: neither old
/// file comes back, so the old manifest never describes the new artifact.
#[test]
fn an_undo_that_cannot_remove_the_new_artifact_leaves_no_manifest_beside_it() {
    let dir = TempDir::new("undo-e8");
    old_pair(&dir);
    let out = outcome(3);
    let faults = Faults {
        commit_fails: Some((3, io::ErrorKind::Other)),
        remove_fails_name: Some("results.csv"),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, true, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &out), grant_err("cleanup_failed"));
    assert_eq!(visible(&dir), ["results.csv"]);
    assert_eq!(
        fs::read(dir.path().join("results.csv")).unwrap(),
        out.artifact.bytes
    );
    assert_eq!(
        hidden_old(&dir),
        [b"old".to_vec(), b"old manifest".to_vec()]
    );
}

/// An old copy is put back without overwriting: a file another program made at that name in
/// the meantime is kept, and the old copy stays hidden.
#[test]
fn putting_an_old_file_back_never_overwrites_a_new_one() {
    let dir = TempDir::new("undo-e3");
    old_pair(&dir);
    // Move 4 is the old artifact coming back; another program creates the name just before.
    let faults = Faults {
        sync_dir_fails_at: Some(2),
        late_file_at_commit: Some(4),
        ..Faults::default()
    };
    let mut sink = faulty_sink(&dir, true, Arc::new(AtomicBool::new(false)), faults);
    assert_eq!(save(&mut sink, &outcome(3)), grant_err("cleanup_failed"));
    assert_eq!(visible(&dir), ["results.csv"]);
    assert_eq!(fs::read(dir.path().join("results.csv")).unwrap(), b"late");
    assert_eq!(
        hidden_old(&dir),
        [b"old".to_vec(), b"old manifest".to_vec()]
    );
}

/// FAT and exFAT drives on Windows refuse hard links with errors that are neither
/// "unsupported" nor "permission denied"; saving still works there, still without overwriting.
#[test]
fn any_hard_link_failure_falls_back_to_a_checked_rename() {
    for kind in [
        io::ErrorKind::Other,
        io::ErrorKind::Unsupported,
        io::ErrorKind::PermissionDenied,
    ] {
        let dir = TempDir::new("link-other");
        let out = outcome(3);
        let faults = Faults {
            link_error: Some(kind),
            ..Faults::default()
        };
        let mut sink = faulty_sink(
            &dir,
            false,
            Arc::new(AtomicBool::new(false)),
            faults.clone(),
        );
        save(&mut sink, &out).unwrap();
        assert_eq!(
            dir.names(),
            ["results.csv", "results.csv.manifest.json"],
            "{kind:?}"
        );
        assert_eq!(
            fs::read(dir.path().join("results.csv")).unwrap(),
            out.artifact.bytes
        );
        let mut again = faulty_sink(&dir, false, Arc::new(AtomicBool::new(false)), faults);
        assert_eq!(save(&mut again, &outcome(4)), grant_err("already_exists"));
        assert_eq!(
            fs::read(dir.path().join("results.csv")).unwrap(),
            out.artifact.bytes
        );
        // Replace works the same way.
        let mut replace = faulty_sink(
            &dir,
            true,
            Arc::new(AtomicBool::new(false)),
            Faults {
                link_error: Some(kind),
                ..Faults::default()
            },
        );
        let newer = outcome(5);
        save(&mut replace, &newer).unwrap();
        assert_eq!(
            fs::read(dir.path().join("results.csv")).unwrap(),
            newer.artifact.bytes
        );
        assert_eq!(
            dir.names(),
            ["results.csv", "results.csv.manifest.json"],
            "{kind:?}"
        );
    }
}

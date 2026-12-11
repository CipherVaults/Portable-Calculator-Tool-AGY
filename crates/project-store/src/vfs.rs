// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The small filesystem surface the store needs, so the same commit protocol runs on the
//! real disk ([`RealFs`]), on a crash-injecting wrapper ([`FaultFs`]) and on an in-memory
//! power-loss model ([`crate::simfs::SimFs`]).
//!
//! Durability contract the store relies on (and that [`crate::simfs::SimFs`] models):
//! a file's bytes survive power loss only after [`Vfs::sync_file`]; a directory entry change
//! (create, rename, remove) survives power loss only after [`Vfs::sync_dir`] on that area.
//!
//! Platform notes:
//! - Unix: `sync_dir` opens the directory and calls `fsync` on it.
//! - Windows: std offers no safe way to flush a directory handle, so `sync_dir` is a no-op and
//!   `rename` re-opens the renamed file and flushes it (`FlushFileBuffers`). Whether that makes
//!   the rename itself durable on NTFS is NOT verified here; see the crate README.

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// The fixed directories of a project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Area {
    Root,
    Blobs,
    Revisions,
    Idem,
}

impl Area {
    pub const ALL: [Area; 4] = [Area::Root, Area::Blobs, Area::Revisions, Area::Idem];

    pub const fn dir_name(self) -> Option<&'static str> {
        match self {
            Area::Root => None,
            Area::Blobs => Some("blobs"),
            Area::Revisions => Some("revisions"),
            Area::Idem => Some("idem"),
        }
    }
}

/// The seven commit phases of DESIGN.md section 2.4, in order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Phase {
    Validate,
    WriteBlobs,
    FsyncBlobs,
    WriteRevision,
    FsyncRevision,
    SwapHead,
    FsyncDir,
}

impl Phase {
    pub const ALL: [Phase; 7] = [
        Phase::Validate,
        Phase::WriteBlobs,
        Phase::FsyncBlobs,
        Phase::WriteRevision,
        Phase::FsyncRevision,
        Phase::SwapHead,
        Phase::FsyncDir,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Phase::Validate => "validate",
            Phase::WriteBlobs => "write_blobs",
            Phase::FsyncBlobs => "fsync_blobs",
            Phase::WriteRevision => "write_revision",
            Phase::FsyncRevision => "fsync_revision",
            Phase::SwapHead => "swap_head",
            Phase::FsyncDir => "fsync_dir",
        }
    }
}

/// Held while a writer owns the project.
pub trait WriterLock: Send {}

/// Filesystem operations used by the store. Names are plain file names inside an [`Area`];
/// the store only ever passes names it built itself (hex stems plus fixed suffixes).
pub trait Vfs: Send + Sync {
    /// Creates every area directory that is missing and makes the creation durable.
    fn ensure_layout(&self) -> io::Result<()>;
    /// Reads a regular file of at most `max` bytes. `Ok(None)` if it does not exist.
    /// A larger file is `ErrorKind::FileTooLarge`; a symlink or non-regular file is refused.
    fn read(&self, area: Area, name: &str, max: usize) -> io::Result<Option<Vec<u8>>>;
    /// Size of a regular file, `Ok(None)` if missing.
    fn len(&self, area: Area, name: &str) -> io::Result<Option<u64>>;
    /// Creates a new file (fails if the name exists) and writes `data` (not yet durable).
    fn write_new(&self, area: Area, name: &str, data: &[u8]) -> io::Result<()>;
    /// Makes the file's bytes durable.
    fn sync_file(&self, area: Area, name: &str) -> io::Result<()>;
    /// Atomically replaces `to` with `from` inside one area.
    fn rename(&self, area: Area, from: &str, to: &str) -> io::Result<()>;
    /// Makes directory-entry changes in `area` durable.
    fn sync_dir(&self, area: Area) -> io::Result<()>;
    /// Removes a file (missing is not an error).
    fn remove(&self, area: Area, name: &str) -> io::Result<()>;
    /// Lists file names in `area`.
    fn list(&self, area: Area) -> io::Result<Vec<String>>;
    /// Takes the cross-process writer lock, blocking until it is free.
    fn lock(&self) -> io::Result<Box<dyn WriterLock>>;
    /// Commit-phase notification. Real filesystems ignore it; test filesystems may stop here.
    fn phase(&self, _phase: Phase) -> io::Result<()> {
        Ok(())
    }
}

// ------------------------------------------------------------------------------- real disk

/// The real filesystem, rooted at a project directory.
pub struct RealFs {
    root: PathBuf,
}

struct FileLock(#[allow(dead_code)] File);
impl WriterLock for FileLock {}

/// Name of the cross-process lock file in the project root.
pub const LOCK_FILE: &str = "project.lock";

impl RealFs {
    /// Uses `root` as the project directory. Refuses a symlinked or non-directory root
    /// if it already exists.
    pub fn new(root: impl Into<PathBuf>) -> io::Result<Self> {
        let root = root.into();
        if let Ok(meta) = std::fs::symlink_metadata(&root) {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "project root is a symlink or not a directory",
                ));
            }
        }
        Ok(Self { root })
    }

    fn dir(&self, area: Area) -> PathBuf {
        match area.dir_name() {
            Some(d) => self.root.join(d),
            None => self.root.clone(),
        }
    }

    fn path(&self, area: Area, name: &str) -> PathBuf {
        self.dir(area).join(name)
    }
}

fn private_dir(dir: &Path) -> io::Result<bool> {
    match std::fs::symlink_metadata(dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "store directory is a symlink or not a directory",
                ));
            }
            Ok(false)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            std::fs::create_dir(dir)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
            }
            Ok(true)
        }
        Err(e) => Err(e),
    }
}

#[cfg(unix)]
fn fsync_dir_path(dir: &Path) -> io::Result<()> {
    File::open(dir)?.sync_all()
}

#[cfg(not(unix))]
fn fsync_dir_path(_dir: &Path) -> io::Result<()> {
    // No safe std API flushes a directory handle on this platform; see module docs.
    Ok(())
}

fn regular_meta(path: &Path) -> io::Result<Option<std::fs::Metadata>> {
    match std::fs::symlink_metadata(path) {
        Ok(m) => {
            if m.file_type().is_symlink() || !m.is_file() {
                Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "refusing symlinked or non-regular store file",
                ))
            } else {
                Ok(Some(m))
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

impl Vfs for RealFs {
    fn ensure_layout(&self) -> io::Result<()> {
        let mut created_root = false;
        if let Some(parent) = self.root.parent() {
            if !parent.as_os_str().is_empty() {
                // Folders that do not exist yet, outermost first. Each new folder's entry
                // lives in its own parent, so that parent is synced once the folder exists.
                let mut missing = Vec::new();
                let mut cur = Some(parent);
                while let Some(dir) = cur.filter(|d| !d.as_os_str().is_empty()) {
                    if std::fs::symlink_metadata(dir).is_ok() {
                        break;
                    }
                    missing.push(dir.to_path_buf());
                    cur = dir.parent();
                }
                std::fs::create_dir_all(parent)?;
                for dir in missing.iter().rev() {
                    if let Some(up) = dir.parent().filter(|u| !u.as_os_str().is_empty()) {
                        fsync_dir_path(up)?;
                    }
                }
            }
            created_root = private_dir(&self.root)?;
            if created_root && !parent.as_os_str().is_empty() {
                fsync_dir_path(parent)?;
            }
        } else {
            private_dir(&self.root)?;
        }
        let mut created_any = created_root;
        for area in [Area::Blobs, Area::Revisions, Area::Idem] {
            created_any |= private_dir(&self.dir(area))?;
        }
        if created_any {
            fsync_dir_path(&self.root)?;
        }
        Ok(())
    }

    fn read(&self, area: Area, name: &str, max: usize) -> io::Result<Option<Vec<u8>>> {
        let path = self.path(area, name);
        let Some(meta) = regular_meta(&path)? else {
            return Ok(None);
        };
        if meta.len() > max as u64 {
            return Err(io::Error::from(io::ErrorKind::FileTooLarge));
        }
        let file = match File::open(&path) {
            Ok(f) => f,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        if !file.metadata()?.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "refusing non-regular store file",
            ));
        }
        let mut buf = Vec::new();
        file.take(max as u64 + 1).read_to_end(&mut buf)?;
        if buf.len() > max {
            return Err(io::Error::from(io::ErrorKind::FileTooLarge));
        }
        Ok(Some(buf))
    }

    fn len(&self, area: Area, name: &str) -> io::Result<Option<u64>> {
        Ok(regular_meta(&self.path(area, name))?.map(|m| m.len()))
    }

    fn write_new(&self, area: Area, name: &str, data: &[u8]) -> io::Result<()> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(self.path(area, name))?;
        f.write_all(data)?;
        f.flush()
    }

    fn sync_file(&self, area: Area, name: &str) -> io::Result<()> {
        let path = self.path(area, name);
        if regular_meta(&path)?.is_none() {
            return Err(io::Error::from(io::ErrorKind::NotFound));
        }
        // Write access is required for FlushFileBuffers on Windows; harmless on Unix.
        OpenOptions::new().write(true).open(path)?.sync_all()
    }

    fn rename(&self, area: Area, from: &str, to: &str) -> io::Result<()> {
        let target = self.path(area, to);
        if let Ok(m) = std::fs::symlink_metadata(&target) {
            if m.file_type().is_symlink() || !m.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "refusing to replace a symlinked or non-regular store file",
                ));
            }
        }
        std::fs::rename(self.path(area, from), &target)?;
        #[cfg(not(unix))]
        {
            OpenOptions::new().write(true).open(&target)?.sync_all()?;
        }
        Ok(())
    }

    fn sync_dir(&self, area: Area) -> io::Result<()> {
        fsync_dir_path(&self.dir(area))
    }

    fn remove(&self, area: Area, name: &str) -> io::Result<()> {
        let path = self.path(area, name);
        match std::fs::symlink_metadata(&path) {
            Ok(m) if m.is_dir() => Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "refusing to remove a directory",
            )),
            Ok(_) => std::fs::remove_file(path),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    }

    fn list(&self, area: Area) -> io::Result<Vec<String>> {
        let mut names = Vec::new();
        for entry in std::fs::read_dir(self.dir(area))? {
            let entry = entry?;
            if entry.file_type()?.is_dir() {
                continue;
            }
            // Names the store did not write (non-UTF-8) are left alone.
            if let Ok(n) = entry.file_name().into_string() {
                if n != LOCK_FILE {
                    names.push(n);
                }
            }
        }
        names.sort();
        Ok(names)
    }

    fn lock(&self) -> io::Result<Box<dyn WriterLock>> {
        let path = self.root.join(LOCK_FILE);
        if let Ok(m) = std::fs::symlink_metadata(&path) {
            if m.file_type().is_symlink() || !m.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "refusing symlinked or non-regular lock file",
                ));
            }
        }
        let mut opts = OpenOptions::new();
        opts.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let f = opts.open(path)?;
        f.lock()?;
        Ok(Box::new(FileLock(f)))
    }
}

// ------------------------------------------------------------------- crash-injecting wrapper

/// Where a [`FaultFs`] stops.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FaultPoint {
    /// Stop before the n-th mutating operation (0-based). A `write_new` stopped this way
    /// leaves a torn file holding the first half of its bytes, like a crash mid-write.
    Op(usize),
    /// Stop at the start of a commit phase.
    Phase(Phase),
}

/// Wraps a [`Vfs`] and fails every call from a chosen point on, emulating a process that
/// dies there: nothing after the point happens, nothing before it is undone.
pub struct FaultFs<F> {
    inner: F,
    point: Mutex<Option<FaultPoint>>,
    ops: AtomicUsize,
    dead: Mutex<bool>,
}

impl<F: Vfs> FaultFs<F> {
    pub fn new(inner: F, point: Option<FaultPoint>) -> Self {
        Self {
            inner,
            point: Mutex::new(point),
            ops: AtomicUsize::new(0),
            dead: Mutex::new(false),
        }
    }

    /// Number of mutating operations seen so far.
    pub fn ops(&self) -> usize {
        self.ops.load(Ordering::SeqCst)
    }

    /// True once the fault fired.
    pub fn fired(&self) -> bool {
        self.dead.lock().map(|d| *d).unwrap_or(true)
    }

    pub fn into_inner(self) -> F {
        self.inner
    }

    fn check_alive(&self) -> io::Result<()> {
        if self.fired() {
            Err(io::Error::other("injected crash: process is dead"))
        } else {
            Ok(())
        }
    }

    fn die(&self) -> io::Error {
        if let Ok(mut d) = self.dead.lock() {
            *d = true;
        }
        io::Error::other("injected crash")
    }

    /// Returns `Some(torn)` when the fault fires on this mutating op.
    fn tick(&self) -> io::Result<bool> {
        self.check_alive()?;
        let n = self.ops.fetch_add(1, Ordering::SeqCst);
        let hit = matches!(
            self.point.lock().map(|p| *p),
            Ok(Some(FaultPoint::Op(k))) if k == n
        );
        Ok(hit)
    }
}

impl<F: Vfs> Vfs for FaultFs<F> {
    fn ensure_layout(&self) -> io::Result<()> {
        self.check_alive()?;
        self.inner.ensure_layout()
    }
    fn read(&self, area: Area, name: &str, max: usize) -> io::Result<Option<Vec<u8>>> {
        self.check_alive()?;
        self.inner.read(area, name, max)
    }
    fn len(&self, area: Area, name: &str) -> io::Result<Option<u64>> {
        self.check_alive()?;
        self.inner.len(area, name)
    }
    fn write_new(&self, area: Area, name: &str, data: &[u8]) -> io::Result<()> {
        if self.tick()? {
            let _ = self.inner.write_new(area, name, &data[..data.len() / 2]);
            return Err(self.die());
        }
        self.inner.write_new(area, name, data)
    }
    fn sync_file(&self, area: Area, name: &str) -> io::Result<()> {
        if self.tick()? {
            return Err(self.die());
        }
        self.inner.sync_file(area, name)
    }
    fn rename(&self, area: Area, from: &str, to: &str) -> io::Result<()> {
        if self.tick()? {
            return Err(self.die());
        }
        self.inner.rename(area, from, to)
    }
    fn sync_dir(&self, area: Area) -> io::Result<()> {
        if self.tick()? {
            return Err(self.die());
        }
        self.inner.sync_dir(area)
    }
    fn remove(&self, area: Area, name: &str) -> io::Result<()> {
        if self.tick()? {
            return Err(self.die());
        }
        self.inner.remove(area, name)
    }
    fn list(&self, area: Area) -> io::Result<Vec<String>> {
        self.check_alive()?;
        self.inner.list(area)
    }
    fn lock(&self) -> io::Result<Box<dyn WriterLock>> {
        self.check_alive()?;
        self.inner.lock()
    }
    fn phase(&self, phase: Phase) -> io::Result<()> {
        self.check_alive()?;
        let hit = matches!(
            self.point.lock().map(|p| *p),
            Ok(Some(FaultPoint::Phase(p))) if p == phase
        );
        if hit {
            return Err(self.die());
        }
        self.inner.phase(phase)
    }
}

/// Shares one filesystem between several store handles (tests use this to keep a crashed
/// filesystem after the store that crashed on it is dropped).
impl<T: Vfs + ?Sized> Vfs for std::sync::Arc<T> {
    fn ensure_layout(&self) -> io::Result<()> {
        (**self).ensure_layout()
    }
    fn read(&self, area: Area, name: &str, max: usize) -> io::Result<Option<Vec<u8>>> {
        (**self).read(area, name, max)
    }
    fn len(&self, area: Area, name: &str) -> io::Result<Option<u64>> {
        (**self).len(area, name)
    }
    fn write_new(&self, area: Area, name: &str, data: &[u8]) -> io::Result<()> {
        (**self).write_new(area, name, data)
    }
    fn sync_file(&self, area: Area, name: &str) -> io::Result<()> {
        (**self).sync_file(area, name)
    }
    fn rename(&self, area: Area, from: &str, to: &str) -> io::Result<()> {
        (**self).rename(area, from, to)
    }
    fn sync_dir(&self, area: Area) -> io::Result<()> {
        (**self).sync_dir(area)
    }
    fn remove(&self, area: Area, name: &str) -> io::Result<()> {
        (**self).remove(area, name)
    }
    fn list(&self, area: Area) -> io::Result<Vec<String>> {
        (**self).list(area)
    }
    fn lock(&self) -> io::Result<Box<dyn WriterLock>> {
        (**self).lock()
    }
    fn phase(&self, phase: Phase) -> io::Result<()> {
        (**self).phase(phase)
    }
}

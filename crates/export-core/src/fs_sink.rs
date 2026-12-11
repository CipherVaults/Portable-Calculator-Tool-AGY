// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Desktop file writer for a folder a person granted (A4-046, A4-047).
//!
//! Built only for native targets (`cfg(not(target_arch = "wasm32"))`); the web and phone app
//! save through the browser's own download and never get this module.
//!
//! How one export is written:
//!
//! 1. The host builds a [`GrantedFolder`] from the folder the person picked. A folder that is a
//!    symbolic link or junction is refused, and its real (canonical) path is recorded.
//! 2. The file name the person typed becomes a [`SafeFileName`]: one plain name, no folders, no
//!    `..`, no characters or names that some supported system treats specially, and the
//!    extension of the export format. The manifest goes next to it as `<name>.manifest.json`.
//! 3. [`FsSink::write_export`] checks that the folder is still the same real folder and that
//!    neither destination is a link, then writes each file to a new hidden temporary file in
//!    that folder in 64 KiB pieces, checking for cancel between pieces, flushes it to disk,
//!    reads it back and compares its SHA-256 with the manifest.
//! 4. The folder is flushed once before anything visible changes, so a folder that cannot be
//!    flushed is refused with nothing written. With permission to replace, old files are moved
//!    aside to hidden names (never deleted yet). Then the files are moved into place without
//!    overwriting anything: the artifact first, the folder flushed, the manifest last, the
//!    folder flushed again. Without permission to replace, an existing file is never touched.
//! 5. Any failure or cancel undoes the write: temporary files are removed, files this write
//!    created are removed, and old files are put back under their own names, so no new manifest
//!    remains and nothing the person had is lost. Only if that undo itself fails is
//!    [`SinkError::CleanupFailed`] returned, so the person knows to look. On success the hidden
//!    old copies are removed. Errors carry a reason code and never a path.
//!
//! Known limits, recorded in the lane handoff: checks, moves and removals use paths, not open
//! folder handles, so a program running as the same user could still swap the folder between
//! the check and the move or removal; Windows junction handling is unverified on real Windows; a file system without
//! hard links falls back to "check it is absent, then rename".

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use sha2::{Digest, Sha256};

use crate::escape::{is_bidi_control, is_invisible_format_char};
use crate::grant::{ArtifactSink, Delivery, SinkError};
use crate::manifest::{tagged_sha256_hex, MANIFEST_TAG};
use crate::request::Format;
use crate::sha256_hex;

/// Bytes written between two cancel checks.
pub const WRITE_CHUNK_BYTES: usize = 64 * 1024;
/// Longest file name accepted, in bytes (leaves room for the manifest suffix under 255).
pub const MAX_FILE_NAME_BYTES: usize = 200;
/// Suffix added to the artifact name for its manifest.
pub const MANIFEST_SUFFIX: &str = ".manifest.json";
const TEMP_ATTEMPTS: u64 = 64;
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// What is at a path, without following a final link.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    Missing,
    File,
    Dir,
    /// A symbolic link, or on Windows a junction or other name-surrogate reparse point.
    Link,
    Other,
}

/// A temporary file being written.
pub trait StagedFile {
    fn write_all(&mut self, buf: &[u8]) -> io::Result<()>;
    fn sync_all(&mut self) -> io::Result<()>;
}

impl StagedFile for File {
    fn write_all(&mut self, buf: &[u8]) -> io::Result<()> {
        Write::write_all(self, buf)
    }

    fn sync_all(&mut self) -> io::Result<()> {
        File::sync_all(self)
    }
}

/// The file-system calls the writer makes. [`RealFs`] is the real one; tests wrap it to inject
/// disk-full, permission and cancel faults at exact points.
pub trait StagingFs {
    /// Create a new file; fail if anything (including a link) is already there.
    fn create_new(&mut self, path: &Path) -> io::Result<Box<dyn StagedFile>>;
    fn open_read(&mut self, path: &Path) -> io::Result<Box<dyn Read>>;
    /// Make `to` name the same file as `from`; fail with `AlreadyExists` if `to` exists.
    fn link_no_clobber(&mut self, from: &Path, to: &Path) -> io::Result<()>;
    fn rename(&mut self, from: &Path, to: &Path) -> io::Result<()>;
    fn remove_file(&mut self, path: &Path) -> io::Result<()>;
    fn entry_kind(&mut self, path: &Path) -> io::Result<EntryKind>;
    fn canonicalize(&mut self, path: &Path) -> io::Result<PathBuf>;
    /// Flush the folder's own entry list to disk where the system supports it.
    fn sync_dir(&mut self, dir: &Path) -> io::Result<()>;
}

/// The real file system.
#[derive(Debug, Default, Clone, Copy)]
pub struct RealFs;

impl StagingFs for RealFs {
    fn create_new(&mut self, path: &Path) -> io::Result<Box<dyn StagedFile>> {
        let f = OpenOptions::new().write(true).create_new(true).open(path)?;
        Ok(Box::new(f))
    }

    fn open_read(&mut self, path: &Path) -> io::Result<Box<dyn Read>> {
        Ok(Box::new(File::open(path)?))
    }

    fn link_no_clobber(&mut self, from: &Path, to: &Path) -> io::Result<()> {
        fs::hard_link(from, to)
    }

    fn rename(&mut self, from: &Path, to: &Path) -> io::Result<()> {
        fs::rename(from, to)
    }

    fn remove_file(&mut self, path: &Path) -> io::Result<()> {
        fs::remove_file(path)
    }

    fn entry_kind(&mut self, path: &Path) -> io::Result<EntryKind> {
        match fs::symlink_metadata(path) {
            Ok(m) => {
                let t = m.file_type();
                Ok(if t.is_symlink() {
                    EntryKind::Link
                } else if t.is_file() {
                    EntryKind::File
                } else if t.is_dir() {
                    EntryKind::Dir
                } else {
                    EntryKind::Other
                })
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(EntryKind::Missing),
            Err(e) => Err(e),
        }
    }

    fn canonicalize(&mut self, path: &Path) -> io::Result<PathBuf> {
        fs::canonicalize(path)
    }

    #[cfg(unix)]
    fn sync_dir(&mut self, dir: &Path) -> io::Result<()> {
        File::open(dir)?.sync_all()
    }

    #[cfg(not(unix))]
    fn sync_dir(&mut self, _dir: &Path) -> io::Result<()> {
        // Windows has no portable way to open a folder for flushing; NTFS journals the rename.
        Ok(())
    }
}

/// Map an I/O failure to a reason code. The `io::Error` text (which may hold a path) is dropped.
pub fn sink_error_from_io(e: &io::Error) -> SinkError {
    use io::ErrorKind as K;
    match e.kind() {
        K::StorageFull | K::QuotaExceeded | K::FileTooLarge => SinkError::DiskFull,
        K::PermissionDenied | K::ReadOnlyFilesystem => SinkError::PermissionDenied,
        K::NotFound | K::NotADirectory => SinkError::Gone,
        K::AlreadyExists => SinkError::AlreadyExists,
        _ => SinkError::WriteFailed,
    }
}

/// A folder a person picked in the host's save dialog.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GrantedFolder {
    chosen: PathBuf,
    root: PathBuf,
}

impl GrantedFolder {
    /// Record the folder. Refused when it is a link or junction, is not a folder, or is not
    /// written in plain form (a trailing separator, `.` or `..` would make the system follow a
    /// link that the link check looks at by name).
    pub fn new(chosen: &Path) -> Result<GrantedFolder, SinkError> {
        GrantedFolder::with_fs(chosen, &mut RealFs)
    }

    /// As [`GrantedFolder::new`], through `fs`.
    pub fn with_fs(chosen: &Path, fs: &mut dyn StagingFs) -> Result<GrantedFolder, SinkError> {
        if !is_plain_folder_path(chosen) {
            return Err(SinkError::OutsideGrant);
        }
        match fs.entry_kind(chosen).map_err(|e| sink_error_from_io(&e))? {
            EntryKind::Dir => {}
            EntryKind::Link => return Err(SinkError::SymlinkRefused),
            _ => return Err(SinkError::Gone),
        }
        let root = fs
            .canonicalize(chosen)
            .map_err(|e| sink_error_from_io(&e))?;
        Ok(GrantedFolder {
            chosen: chosen.to_path_buf(),
            root,
        })
    }

    /// The folder's real path, recorded when it was granted.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Still the same real folder, and not a link.
    fn check(&self, fs: &mut dyn StagingFs) -> Result<(), SinkError> {
        match fs
            .entry_kind(&self.chosen)
            .map_err(|e| sink_error_from_io(&e))?
        {
            EntryKind::Dir => {}
            EntryKind::Link => return Err(SinkError::SymlinkRefused),
            _ => return Err(SinkError::Gone),
        }
        match fs
            .entry_kind(&self.root)
            .map_err(|e| sink_error_from_io(&e))?
        {
            EntryKind::Dir => {}
            EntryKind::Link => return Err(SinkError::SymlinkRefused),
            _ => return Err(SinkError::Gone),
        }
        let now = fs
            .canonicalize(&self.chosen)
            .map_err(|e| sink_error_from_io(&e))?;
        if now != self.root {
            return Err(SinkError::OutsideGrant);
        }
        Ok(())
    }
}

/// True when `path` is written exactly as its own components put back together (no trailing
/// separator, no `.`, no doubled separators) and ends in a plain name, or is a bare root such as
/// `/` or `C:\`.
fn is_plain_folder_path(path: &Path) -> bool {
    use std::path::Component;
    let rebuilt: PathBuf = path.components().collect();
    if rebuilt.as_os_str() != path.as_os_str() {
        return false;
    }
    if path
        .components()
        .any(|c| c == Component::ParentDir || c == Component::CurDir)
    {
        return false;
    }
    matches!(
        path.components().next_back(),
        Some(Component::Normal(_) | Component::RootDir)
    )
}

/// A single plain file name that is safe on Windows, macOS, Linux, Android and iOS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SafeFileName {
    name: String,
    format: Format,
}

const WINDOWS_RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];

fn is_windows_reserved(stem: &str) -> bool {
    let upper = stem.trim_end_matches([' ', '.']).to_ascii_uppercase();
    if WINDOWS_RESERVED.contains(&upper.as_str()) || upper == "CONIN$" || upper == "CONOUT$" {
        return true;
    }
    for prefix in ["COM", "LPT"] {
        if let Some(rest) = upper.strip_prefix(prefix) {
            let mut chars = rest.chars();
            if let (Some(c), None) = (chars.next(), chars.next()) {
                if c.is_ascii_digit() || matches!(c, '\u{b9}' | '\u{b2}' | '\u{b3}') {
                    return true;
                }
            }
        }
    }
    false
}

impl SafeFileName {
    /// Check `name` for `format`. The extension must be the format's own, in any letter case.
    pub fn new(name: &str, format: Format) -> Result<SafeFileName, SinkError> {
        let bad = || SinkError::BadFileName;
        if name.is_empty() || name.len() > MAX_FILE_NAME_BYTES {
            return Err(bad());
        }
        if name.starts_with('.') || name.starts_with(' ') || name.ends_with(['.', ' ']) {
            return Err(bad());
        }
        if name.chars().any(|c| {
            c.is_control()
                || is_bidi_control(c)
                || is_invisible_format_char(c)
                || matches!(
                    c,
                    '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\u{feff}'
                )
        }) {
            return Err(bad());
        }
        let Some((stem, ext)) = name.rsplit_once('.') else {
            return Err(bad());
        };
        if stem.is_empty() || !ext.eq_ignore_ascii_case(format.extension()) {
            return Err(bad());
        }
        let first = name.split('.').next().unwrap_or(name);
        if is_windows_reserved(first) || is_windows_reserved(stem) {
            return Err(bad());
        }
        if !format.is_built() {
            return Err(bad());
        }
        Ok(SafeFileName {
            name: name.to_string(),
            format,
        })
    }

    /// The artifact's file name.
    pub fn as_str(&self) -> &str {
        &self.name
    }

    /// The manifest's file name, next to the artifact.
    pub fn manifest_name(&self) -> String {
        format!("{}{MANIFEST_SUFFIX}", self.name)
    }

    /// The format the name was checked for.
    pub fn format(&self) -> Format {
        self.format
    }
}

/// Writes one export into a granted folder.
pub struct FsSink<F: StagingFs = RealFs> {
    folder: GrantedFolder,
    name: SafeFileName,
    allow_replace: bool,
    cancel: Arc<AtomicBool>,
    fs: F,
}

impl FsSink<RealFs> {
    /// A writer on the real file system. Setting `cancel` to true stops the write at the next
    /// 64 KiB piece and removes what was written.
    pub fn new(
        folder: GrantedFolder,
        name: SafeFileName,
        allow_replace: bool,
        cancel: Arc<AtomicBool>,
    ) -> FsSink<RealFs> {
        FsSink::with_fs(folder, name, allow_replace, cancel, RealFs)
    }
}

/// A temporary file this writer created and must remove unless it was moved into place.
struct Temp(PathBuf);

impl<F: StagingFs> FsSink<F> {
    /// A writer through `fs` (tests use this to inject faults).
    pub fn with_fs(
        folder: GrantedFolder,
        name: SafeFileName,
        allow_replace: bool,
        cancel: Arc<AtomicBool>,
        fs: F,
    ) -> FsSink<F> {
        FsSink {
            folder,
            name,
            allow_replace,
            cancel,
            fs,
        }
    }

    /// The file system the writer uses.
    pub fn fs(&self) -> &F {
        &self.fs
    }

    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    /// Refuse a destination that is a link, a folder or (without permission) an existing file.
    fn check_dest(&mut self, dest: &Path) -> Result<EntryKind, SinkError> {
        let kind = self
            .fs
            .entry_kind(dest)
            .map_err(|e| sink_error_from_io(&e))?;
        match kind {
            EntryKind::Missing => Ok(kind),
            EntryKind::File if self.allow_replace => Ok(kind),
            EntryKind::Link => Err(SinkError::SymlinkRefused),
            _ => Err(SinkError::AlreadyExists),
        }
    }

    fn new_temp(&mut self, for_name: &str) -> Result<(Temp, Box<dyn StagedFile>), SinkError> {
        let pid = std::process::id();
        for _ in 0..TEMP_ATTEMPTS {
            let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = self
                .folder
                .root
                .join(format!(".{for_name}.{pid}-{n}.agy-partial"));
            match self.fs.create_new(&path) {
                Ok(f) => return Ok((Temp(path), f)),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(sink_error_from_io(&e)),
            }
        }
        Err(SinkError::WriteFailed)
    }

    fn discard(&mut self, temps: &[&Temp]) {
        for t in temps {
            // Best effort: the original failure is what the person needs to hear about.
            let _ = self.fs.remove_file(&t.0);
        }
    }

    fn hash_file(&mut self, path: &Path) -> io::Result<String> {
        let mut r = self.fs.open_read(path)?;
        let mut h = Sha256::new();
        let mut buf = vec![0u8; WRITE_CHUNK_BYTES];
        loop {
            let n = r.read(&mut buf)?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
        }
        let mut out = String::with_capacity(64);
        for b in h.finalize().iter() {
            out.push_str(&format!("{b:02x}"));
        }
        Ok(out)
    }

    /// Write `bytes` to a new temporary file, flush it, read it back and check its hash.
    fn stage(&mut self, for_name: &str, bytes: &[u8], sha256: &str) -> Result<Temp, SinkError> {
        let (temp, mut file) = self.new_temp(for_name)?;
        let result = (|| {
            for chunk in bytes.chunks(WRITE_CHUNK_BYTES) {
                if self.cancelled() {
                    return Err(SinkError::Cancelled);
                }
                file.write_all(chunk).map_err(|e| sink_error_from_io(&e))?;
            }
            if self.cancelled() {
                return Err(SinkError::Cancelled);
            }
            file.sync_all().map_err(|e| sink_error_from_io(&e))?;
            Ok(())
        })();
        drop(file);
        let result = result.and_then(|()| match self.hash_file(&temp.0) {
            Ok(h) if h == sha256 => Ok(()),
            Ok(_) => Err(SinkError::VerifyFailed),
            Err(e) => Err(sink_error_from_io(&e)),
        });
        match result {
            Ok(()) => Ok(temp),
            Err(e) => {
                self.discard(&[&temp]);
                Err(e)
            }
        }
    }

    /// Move `from` to `dest`, which must not exist. An existing file is never overwritten: a
    /// hard link fails with "already exists" if `dest` appeared meanwhile. Any other link failure
    /// falls back to "check it is absent, then rename": file systems without hard links report it
    /// in many ways (FAT and exFAT on Windows give "incorrect function" or "not supported", some
    /// shares "unsupported", Linux EPERM), and a real problem shows up again on the rename.
    fn move_no_clobber(&mut self, from: &Path, dest: &Path) -> Result<(), SinkError> {
        match self.fs.link_no_clobber(from, dest) {
            Ok(()) => {
                // The data now has its final name; the old name is just removed. If that fails
                // a hidden `.agy-partial` or `.agy-old` name stays; it is never taken for an
                // export.
                let _ = self.fs.remove_file(from);
                Ok(())
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => match self.fs.entry_kind(dest) {
                Ok(EntryKind::Link) => Err(SinkError::SymlinkRefused),
                _ => Err(SinkError::AlreadyExists),
            },
            Err(_) => {
                match self
                    .fs
                    .entry_kind(dest)
                    .map_err(|e| sink_error_from_io(&e))?
                {
                    EntryKind::Missing => {}
                    EntryKind::Link => return Err(SinkError::SymlinkRefused),
                    _ => return Err(SinkError::AlreadyExists),
                }
                self.fs
                    .rename(from, dest)
                    .map_err(|e| sink_error_from_io(&e))
            }
        }
    }

    fn commit(&mut self, temp: &Temp, dest: &Path) -> Result<(), SinkError> {
        self.move_no_clobber(&temp.0, dest)
    }

    /// A fresh hidden name for an old file moved aside during a replace.
    fn aside_name(&mut self, for_name: &str) -> Result<PathBuf, SinkError> {
        let pid = std::process::id();
        for _ in 0..TEMP_ATTEMPTS {
            let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = self
                .folder
                .root
                .join(format!(".{for_name}.{pid}-{n}.agy-old"));
            if self
                .fs
                .entry_kind(&path)
                .map_err(|e| sink_error_from_io(&e))?
                == EntryKind::Missing
            {
                return Ok(path);
            }
        }
        Err(SinkError::WriteFailed)
    }

    /// Undo a failed write: remove what this write created and put old files back. Returns the
    /// original error, or [`SinkError::CleanupFailed`] if the folder could not be restored.
    ///
    /// The steps run in an order that never leaves a manifest beside the wrong artifact, and
    /// stop before any step that would: the new manifest goes first (if it cannot be removed,
    /// the new pair stays whole and the old copies stay hidden), then the new artifact, then the
    /// old artifact comes back, and the old manifest comes back only when the artifact name
    /// holds the old artifact again (or there was none and the name is free). Old copies are put
    /// back without overwriting, so a file another program created meanwhile is kept and the old
    /// copy stays hidden.
    fn roll_back(&mut self, err: SinkError, plan: &mut Plan) -> SinkError {
        for t in plan.temps.drain(..) {
            // A leftover hidden temp file is untidy but harmless; it is never an export.
            let _ = self.fs.remove_file(&t.0);
        }
        // A file already gone is as good as removed: its name is free.
        let removed =
            |r: io::Result<()>| r.is_ok() || r.is_err_and(|e| e.kind() == io::ErrorKind::NotFound);
        if let Some(man) = plan.new_manifest.take() {
            if !removed(self.fs.remove_file(&man)) {
                return SinkError::CleanupFailed;
            }
        }
        let mut artifact_ok = match plan.new_artifact.take() {
            Some(art) => removed(self.fs.remove_file(&art)),
            None => true,
        };
        if let Some((aside, dest)) = plan.old_artifact.take() {
            artifact_ok = artifact_ok && self.move_no_clobber(&aside, &dest).is_ok();
        }
        let mut clean = artifact_ok;
        if let Some((aside, dest)) = plan.old_manifest.take() {
            clean = artifact_ok && self.move_no_clobber(&aside, &dest).is_ok();
        }
        if clean {
            err
        } else {
            SinkError::CleanupFailed
        }
    }
}

/// What one write has changed so far, so a failure can undo it.
#[derive(Default)]
struct Plan {
    /// Temporary files not yet moved into place: the artifact's, then the manifest's.
    temps: Vec<Temp>,
    /// Final names this write created.
    new_artifact: Option<PathBuf>,
    new_manifest: Option<PathBuf>,
    /// Old files moved aside for a replace: (hidden name, original name).
    old_artifact: Option<(PathBuf, PathBuf)>,
    old_manifest: Option<(PathBuf, PathBuf)>,
}

impl<F: StagingFs> ArtifactSink for FsSink<F> {
    fn write_export(
        &mut self,
        delivery: &Delivery,
        artifact: &[u8],
        manifest_json: &[u8],
    ) -> Result<(), SinkError> {
        if delivery.format != self.name.format {
            return Err(SinkError::BadFileName);
        }
        if artifact.len() != delivery.bytes || sha256_hex(artifact) != delivery.sha256 {
            return Err(SinkError::VerifyFailed);
        }
        self.folder.check(&mut self.fs)?;
        let art_name = self.name.as_str().to_string();
        let man_name = self.name.manifest_name();
        let art_dest = self.folder.root.join(&art_name);
        let man_dest = self.folder.root.join(&man_name);
        // Both joins are one plain name under the real folder; check that anyway.
        if art_dest.parent() != Some(self.folder.root.as_path())
            || man_dest.parent() != Some(self.folder.root.as_path())
        {
            return Err(SinkError::OutsideGrant);
        }
        if tagged_sha256_hex(MANIFEST_TAG, manifest_json) != delivery.manifest_digest {
            return Err(SinkError::VerifyFailed);
        }
        let old_artifact = self.check_dest(&art_dest)?;
        let old_manifest = self.check_dest(&man_dest)?;

        let mut plan = Plan::default();
        let art_tmp = self.stage(&art_name, artifact, &delivery.sha256)?;
        plan.temps.push(art_tmp);
        let man_sha = sha256_hex(manifest_json);
        match self.stage(&man_name, manifest_json, &man_sha) {
            Ok(t) => plan.temps.push(t),
            Err(e) => return Err(self.roll_back(e, &mut plan)),
        }
        // Last checks before anything visible changes. Flushing the folder once now also finds
        // out early whether it can be flushed at all (a write-only "drop box" folder cannot be
        // opened to flush), so that case is refused before any file appears.
        let ready = if self.cancelled() {
            Err(SinkError::Cancelled)
        } else {
            self.folder.check(&mut self.fs).and_then(|()| {
                let root = self.folder.root.clone();
                self.fs.sync_dir(&root).map_err(|e| sink_error_from_io(&e))
            })
        };
        if let Err(e) = ready {
            return Err(self.roll_back(e, &mut plan));
        }

        // Replace: move old files aside rather than delete them, so a failure can put them back.
        for (old, dest, name, is_manifest) in [
            (old_manifest, &man_dest, &man_name, true),
            (old_artifact, &art_dest, &art_name, false),
        ] {
            if old != EntryKind::File {
                continue;
            }
            let aside = match self.aside_name(name) {
                Ok(a) => a,
                Err(e) => return Err(self.roll_back(e, &mut plan)),
            };
            if let Err(e) = self.fs.rename(dest, &aside) {
                return Err(self.roll_back(sink_error_from_io(&e), &mut plan));
            }
            let moved = Some((aside, dest.clone()));
            if is_manifest {
                plan.old_manifest = moved;
            } else {
                plan.old_artifact = moved;
            }
        }

        // Artifact first, flushed, then the manifest, flushed: a manifest on disk always has its
        // artifact next to it, even after a crash.
        // `plan.temps` holds the artifact's temp, then the manifest's; each leaves the plan only
        // once it is in place, so a failure still removes every temp not yet moved.
        let root = self.folder.root.clone();
        for (dest, is_manifest) in [(&art_dest, false), (&man_dest, true)] {
            let tmp = plan.temps.remove(0);
            match self.commit(&tmp, dest) {
                Ok(()) if is_manifest => plan.new_manifest = Some(dest.clone()),
                Ok(()) => plan.new_artifact = Some(dest.clone()),
                Err(e) => {
                    plan.temps.insert(0, tmp);
                    return Err(self.roll_back(e, &mut plan));
                }
            }
            if let Err(e) = self.fs.sync_dir(&root) {
                return Err(self.roll_back(sink_error_from_io(&e), &mut plan));
            }
        }
        // Done. Old copies moved aside are removed; if that fails a hidden `.agy-old` file stays
        // next to a complete export.
        for (aside, _) in [plan.old_manifest.take(), plan.old_artifact.take()]
            .into_iter()
            .flatten()
        {
            let _ = self.fs.remove_file(&aside);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_names() {
        for good in [
            "results.csv",
            "Results 2026.CSV",
            "a.b.csv",
            "résultats.csv",
        ] {
            assert!(SafeFileName::new(good, Format::Csv).is_ok(), "{good}");
        }
        for bad in [
            "",
            ".csv",
            ".hidden.csv",
            "../x.csv",
            "a/b.csv",
            "a\\b.csv",
            "c:x.csv",
            "x.csv.",
            "x.csv ",
            " x.csv",
            "x.json",
            "x",
            "con.csv",
            "CON.backup.csv",
            "Com1.csv",
            "lpt\u{b9}.csv",
            "nul .csv",
            "a\u{202e}vsc.exe.csv",
            "a\nb.csv",
            "a\u{0}.csv",
            "a?.csv",
            "a|b.csv",
        ] {
            assert_eq!(
                SafeFileName::new(bad, Format::Csv),
                Err(SinkError::BadFileName),
                "{bad:?}"
            );
        }
        assert!(SafeFileName::new(&"a".repeat(197), Format::Csv).is_err());
        assert!(SafeFileName::new(&format!("{}.csv", "a".repeat(196)), Format::Csv).is_ok());
        assert_eq!(
            SafeFileName::new("x.png", Format::Png),
            Err(SinkError::BadFileName)
        );
        assert!(SafeFileName::new("notes.tex", Format::Latex).is_ok());
        assert!(SafeFileName::new("console.csv", Format::Csv).is_ok());
        assert!(SafeFileName::new("com10.csv", Format::Csv).is_ok());
    }

    #[test]
    fn io_errors_map_without_detail() {
        use io::ErrorKind as K;
        let cases = [
            (K::StorageFull, SinkError::DiskFull),
            (K::QuotaExceeded, SinkError::DiskFull),
            (K::PermissionDenied, SinkError::PermissionDenied),
            (K::ReadOnlyFilesystem, SinkError::PermissionDenied),
            (K::NotFound, SinkError::Gone),
            (K::AlreadyExists, SinkError::AlreadyExists),
            (K::Other, SinkError::WriteFailed),
        ];
        for (k, want) in cases {
            assert_eq!(sink_error_from_io(&io::Error::from(k)), want, "{k:?}");
        }
    }
}

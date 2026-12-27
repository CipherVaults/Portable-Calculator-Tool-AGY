//! Hardened cross-platform file I/O primitives (Windows + Linux).
#![forbid(unsafe_code)]

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Distinguishes missing files from oversized files and other unreadable errors.
#[derive(Debug)]
pub enum ReadError {
    NotFound,
    TooLarge,
    Other(String),
}

/// Reads a regular file of at most `max_bytes`.
/// Refuses symlinks, directories, FIFOs, and non-regular files.
pub fn read_regular_file_limited(
    path: &Path,
    max_bytes: usize,
    label: &str,
) -> Result<Vec<u8>, ReadError> {
    let lstat = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Err(ReadError::NotFound),
        Err(err) => return Err(ReadError::Other(format!("failed to stat {label}: {err}"))),
    };
    if lstat.file_type().is_symlink() || !lstat.file_type().is_file() {
        return Err(ReadError::Other(format!(
            "refusing to read non-regular or symlinked {label}"
        )));
    }
    if lstat.len() > max_bytes as u64 {
        return Err(ReadError::TooLarge);
    }

    let file = match File::open(path) {
        Ok(f) => f,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Err(ReadError::NotFound),
        Err(err) => return Err(ReadError::Other(format!("failed to open {label}: {err}"))),
    };
    let fstat = file
        .metadata()
        .map_err(|err| ReadError::Other(format!("failed to inspect opened {label}: {err}")))?;
    if !fstat.is_file() {
        return Err(ReadError::Other(format!(
            "refusing to read non-regular {label}"
        )));
    }
    if fstat.len() > max_bytes as u64 {
        return Err(ReadError::TooLarge);
    }

    let mut bytes = Vec::with_capacity((fstat.len() as usize).min(max_bytes));
    file.take((max_bytes + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|err| ReadError::Other(format!("failed to read {label}: {err}")))?;
    if bytes.len() > max_bytes {
        return Err(ReadError::TooLarge);
    }
    Ok(bytes)
}

/// Creates `dir` (0700 on Unix when created) and refuses symlinks/non-directories.
pub fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    #[cfg(unix)]
    let created = !dir.exists();
    std::fs::create_dir_all(dir).map_err(|err| format!("failed to create directory: {err}"))?;
    let meta = std::fs::symlink_metadata(dir)
        .map_err(|err| format!("failed to inspect directory: {err}"))?;
    if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
        return Err("target directory path is a symlink or not a directory".to_string());
    }
    #[cfg(unix)]
    if created {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

/// Writes `data` atomically to `path` via a unique `create_new` sibling temp file,
/// `sync_all`, Unix `0o600` permissions, and atomic rename. Refuses symlink/non-regular targets.
pub fn write_atomic_private(path: &Path, data: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "file path has no parent directory".to_string())?;
    ensure_private_dir(parent)?;

    if let Ok(existing) = std::fs::symlink_metadata(path) {
        if existing.file_type().is_symlink() || !existing.file_type().is_file() {
            return Err("refusing to overwrite non-regular or symlinked file".to_string());
        }
    }

    let pid = std::process::id();
    let stem = path.file_name().and_then(|n| n.to_str()).unwrap_or("data");

    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }

    // A killed save leaves its temporary file behind, and a later process can get
    // the same id. That name is then taken, so move on to the next one.
    let mut attempts = 0;
    let (mut file, tmp_path) = loop {
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp_path = parent.join(format!("{stem}.{pid}.{seq}.tmp"));
        match opts.open(&tmp_path) {
            Ok(file) => break (file, tmp_path),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists && attempts < 100 => {
                attempts += 1;
            }
            Err(err) => return Err(format!("failed to create temporary file: {err}")),
        }
    };

    let write_res = (|| -> Result<(), String> {
        file.write_all(data)
            .map_err(|err| format!("failed to write temporary file: {err}"))?;
        file.sync_all()
            .map_err(|err| format!("failed to flush temporary file: {err}"))?;
        Ok(())
    })();

    drop(file);
    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = std::fs::rename(&tmp_path, path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("failed to commit file: {err}"));
    }
    // The rename itself must reach the disk too. Without this a power cut can
    // bring the old file back after the app reported the new one saved.
    #[cfg(unix)]
    let _ = File::open(parent).and_then(|dir| dir.sync_all());
    Ok(())
}

/// Removes temporary files that killed saves of `path` left behind.
/// The caller must hold the lock that every writer of `path` takes.
pub(crate) fn remove_leftover_temps(path: &Path) {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str()))
    else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(parent) else {
        return;
    };
    let number = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    for entry in entries.filter_map(Result::ok) {
        let file_name = entry.file_name();
        let leftover = file_name
            .to_str()
            .and_then(|f| {
                f.strip_prefix(name)?
                    .strip_prefix('.')?
                    .strip_suffix(".tmp")
            })
            .and_then(|ids| ids.split_once('.'))
            .is_some_and(|(pid, seq)| number(pid) && number(seq));
        if leftover && entry.file_type().is_ok_and(|kind| kind.is_file()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Acquires an exclusive cross-process OS lock on `lock_path`.
pub fn acquire_exclusive_lock(lock_path: &Path) -> Result<File, String> {
    let file = open_lock(lock_path)?;
    file.lock()
        .map_err(|err| format!("failed to lock store: {err}"))?;
    Ok(file)
}

// The run marker needs a nonblocking process lease. Document writes still
// take the blocking lock above, with exactly the same file validation.
pub(crate) fn open_lock(lock_path: &Path) -> Result<File, String> {
    let parent = lock_path
        .parent()
        .ok_or_else(|| "lock path has no parent directory".to_string())?;
    ensure_private_dir(parent)?;

    if let Ok(existing) = std::fs::symlink_metadata(lock_path) {
        if existing.file_type().is_symlink() || !existing.file_type().is_file() {
            return Err("refusing to lock symlink or non-regular lock file".to_string());
        }
    }

    let mut opts = OpenOptions::new();
    opts.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }

    opts.open(lock_path)
        .map_err(|err| format!("failed to open lock file: {err}"))
}

/// Returns true only when `path` does not exist.
pub fn path_is_missing(path: &Path) -> bool {
    matches!(
        std::fs::symlink_metadata(path),
        Err(ref err) if err.kind() == io::ErrorKind::NotFound
    )
}

/// Moves an unreadable or symlinked file aside without touching symlink targets.
pub fn move_aside(path: &Path) -> Result<PathBuf, String> {
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "path has no valid file name".to_string())?;
    let parent = path
        .parent()
        .ok_or_else(|| "path has no parent directory".to_string())?;
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    for seq in 0..100u32 {
        let candidate = if seq == 0 {
            parent.join(format!("{file_name}.aside-{ms}.bak"))
        } else {
            parent.join(format!("{file_name}.aside-{ms}-{seq}.bak"))
        };
        if path_is_missing(&candidate) {
            std::fs::rename(path, &candidate)
                .map_err(|err| format!("failed to move file aside: {err}"))?;
            return Ok(candidate);
        }
    }
    Err("no free backup name available".to_string())
}

//! A single bounded desktop run marker. It contains no error messages, arguments,
//! timestamps, document fields, user or machine identifiers. A missing exit can
//! also mean a power loss, an OS shutdown or a forced quit.
#![forbid(unsafe_code)]

use crate::fs::{
    ensure_private_dir, open_lock, read_regular_file_limited, write_atomic_private, ReadError,
};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::path::{Path, PathBuf};

const MARKER: &str = "run-v1.json";
const LIMIT: usize = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Starting,
    Running,
    Closed,
    Disabled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Module {
    Application,
    Window,
    Calculation,
    Store,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Site {
    pub module: Module,
    pub line: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Interruption {
    pub version: [u16; 3],
    pub phase: Phase,
    pub panic: Option<Site>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    schema_version: u8,
    version: [u16; 3],
    phase: Phase,
    previous: Option<Interruption>,
    panic: Option<Site>,
}

impl Record {
    fn interrupted(self) -> Option<Interruption> {
        match self.phase {
            Phase::Starting | Phase::Running => Some(Interruption {
                phase: self.phase,
                version: self.version,
                panic: self.panic,
            }),
            Phase::Closed => self.previous,
            Phase::Disabled => None,
        }
    }

    fn valid(self) -> bool {
        self.schema_version == 1
            && self
                .previous
                .is_none_or(|i| matches!(i.phase, Phase::Starting | Phase::Running))
            && (self.phase != Phase::Disabled || (self.previous.is_none() && self.panic.is_none()))
    }
}

/// Deliberately coarse so no OS strings or paths can reach a report.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JournalError {
    Unavailable,
    Incompatible,
}

/// Only this process can update this marker. Unrelated documents and their
/// locks, backup rotation and migration are never involved.
pub struct Journal {
    file: Option<(PathBuf, File)>,
    expected: Option<Vec<u8>>,
    current: Record,
    ready: bool,
}

impl Drop for Journal {
    fn drop(&mut self) {
        if let Some((_, lock)) = &self.file {
            // Closing our handle alone may leave the lease held by a
            // duplicate, for example while another thread spawns a child.
            // Release the lease here, never on a failed acquisition.
            let _ = lock.unlock();
        }
    }
}

impl Journal {
    pub fn memory(version: [u16; 3]) -> Self {
        Self {
            file: None,
            expected: None,
            current: Record {
                schema_version: 1,
                phase: Phase::Starting,
                version,
                panic: None,
                previous: None,
            },
            ready: false,
        }
    }

    pub fn open(root: &Path, version: [u16; 3]) -> Result<Self, JournalError> {
        ensure_private_dir(root).map_err(|_| JournalError::Unavailable)?;
        let dir = root.join("diagnostics");
        let lock = open_lock(&dir.join("run.lock")).map_err(|_| JournalError::Unavailable)?;
        lock.try_lock().map_err(|_| JournalError::Unavailable)?;
        let path = dir.join(MARKER);
        let mut journal = Self::memory(version);
        // Own the lease before any fallible read or validation.
        journal.file = Some((path.clone(), lock));
        match read_regular_file_limited(&path, LIMIT, "diagnostics") {
            Ok(bytes) => {
                let saved: Record =
                    serde_json::from_slice(&bytes).map_err(|_| JournalError::Incompatible)?;
                if !saved.valid() {
                    return Err(JournalError::Incompatible);
                }
                journal.expected = Some(bytes);
                journal.current.previous = saved.interrupted();
                if saved.phase == Phase::Disabled {
                    journal.current.phase = Phase::Disabled;
                }
            }
            Err(ReadError::NotFound) => {}
            Err(ReadError::TooLarge) => return Err(JournalError::Incompatible),
            Err(ReadError::Other(_)) => return Err(JournalError::Unavailable),
        }
        if journal.enabled() {
            journal.commit(journal.current)?;
        }
        Ok(journal)
    }

    fn commit(&mut self, next: Record) -> Result<(), JournalError> {
        if let Some((path, _)) = &self.file {
            let bytes = serde_json::to_vec(&next).map_err(|_| JournalError::Unavailable)?;
            if bytes.len() > LIMIT {
                return Err(JournalError::Unavailable);
            }
            // A copy, upgrade or restore may have replaced the file while
            // this process held the advisory lock. Leave that file alone.
            let current = match read_regular_file_limited(path, LIMIT, "diagnostics") {
                Ok(data) => Some(data),
                Err(ReadError::NotFound) => None,
                Err(ReadError::TooLarge) => return Err(JournalError::Incompatible),
                Err(ReadError::Other(_)) => return Err(JournalError::Unavailable),
            };
            if self.expected != current {
                return Err(JournalError::Incompatible);
            }
            write_atomic_private(path, &bytes).map_err(|_| JournalError::Unavailable)?;
            self.expected = Some(bytes);
        }
        self.current = next;
        Ok(())
    }

    pub fn enabled(&self) -> bool {
        self.current.phase != Phase::Disabled
    }

    pub fn previous(&self) -> Option<Interruption> {
        self.current.previous
    }

    pub fn phase(&self) -> Phase {
        self.current.phase
    }

    /// Disabling removes recorded incidents. Opening while disabled does not
    /// replace the file. Clearing never re-enables a disabled journal.
    pub fn reset(&mut self, enabled: bool) -> Result<(), JournalError> {
        let phase = if !enabled {
            Phase::Disabled
        } else if self.ready {
            Phase::Running
        } else {
            Phase::Starting
        };
        self.commit(Record {
            phase,
            panic: None,
            previous: None,
            ..self.current
        })
    }

    pub fn ready(&mut self) -> Result<(), JournalError> {
        self.ready = true;
        if self.current.phase == Phase::Starting {
            self.commit(Record {
                phase: Phase::Running,
                ..self.current
            })?;
        }
        Ok(())
    }

    /// A caught panic does not by itself mean the process crashed. Only
    /// report it on a subsequent open if there was no clean exit.
    pub fn note_panic(&mut self, site: Site) -> Result<(), JournalError> {
        if matches!(self.current.phase, Phase::Starting | Phase::Running) {
            self.commit(Record {
                panic: Some(site),
                ..self.current
            })?;
        }
        Ok(())
    }

    pub fn close(&mut self) -> Result<(), JournalError> {
        if matches!(self.current.phase, Phase::Starting | Phase::Running) {
            self.commit(Record {
                phase: Phase::Closed,
                panic: None,
                ..self.current
            })?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const VERSION: [u16; 3] = [3, 0, 0];
    const SITE: Site = Site {
        module: Module::Calculation,
        line: 41,
    };

    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            static N: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "pct-journal-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> PathBuf {
            self.0.join("diagnostics").join(MARKER)
        }
        fn start(&self) -> Journal {
            Journal::open(&self.0, VERSION).unwrap()
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn same_child_opens_a_real_lease_or_exits_without_cleanup() {
        // This worker is run by the parent below. Accept only a test-owned
        // sentinel in the inherited temporary working directory.
        if std::env::var_os("PCT_JOURNAL_WORKER").is_none() {
            return;
        }
        let root = std::env::current_dir().unwrap();
        assert!(root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("pct-journal-"));
        let mut run = match Journal::open(&root, VERSION) {
            Ok(journal) => journal,
            Err(JournalError::Unavailable) => std::process::exit(34),
            Err(other) => panic!("unexpected marker state: {other:?}"),
        };
        run.ready().unwrap();
        run.note_panic(SITE).unwrap();
        std::process::exit(35);
    }

    #[test]
    fn another_process_is_refused_and_interrupted_exit_is_detected() {
        let dir = Scratch::new();
        let start = || {
            std::process::Command::new(std::env::current_exe().unwrap())
                .arg("--exact")
                .arg("diagnostics::tests::same_child_opens_a_real_lease_or_exits_without_cleanup")
                .env("PCT_JOURNAL_WORKER", "1")
                .current_dir(&dir.0)
                .output()
                .unwrap()
                .status
                .code()
        };
        let mut held = dir.start();
        assert_eq!(start(), Some(34));
        held.close().unwrap();
        drop(held);
        assert_eq!(start(), Some(35));
        assert_eq!(
            dir.start().previous(),
            Some(Interruption {
                phase: Phase::Running,
                version: VERSION,
                panic: Some(SITE)
            })
        );
    }

    #[test]
    fn guarded_and_clean_launches_do_not_raise_false_alarms() {
        let dir = Scratch::new();
        let mut first = dir.start();
        assert!(matches!(
            Journal::open(&dir.0, VERSION),
            Err(JournalError::Unavailable)
        ));
        first.ready().unwrap();
        first.note_panic(SITE).unwrap();
        first.close().unwrap();
        drop(first);
        assert_eq!(dir.start().previous(), None);
    }

    #[test]
    fn startup_failure_and_later_failure_preserve_the_right_build() {
        let dir = Scratch::new();
        drop(dir.start());
        let mut second = dir.start();
        assert_eq!(
            second.previous(),
            Some(Interruption {
                phase: Phase::Starting,
                version: VERSION,
                panic: None
            })
        );
        second.ready().unwrap();
        second.note_panic(SITE).unwrap();
        drop(second);
        let mut third = Journal::open(&dir.0, [3, 0, 1]).unwrap();
        let expected = Some(Interruption {
            phase: Phase::Running,
            version: VERSION,
            panic: Some(SITE),
        });
        assert_eq!(third.previous(), expected);
        third.close().unwrap();
        drop(third);
        let mut next = dir.start();
        assert_eq!(next.previous(), expected);
        next.reset(true).unwrap();
        assert_eq!(next.previous(), None);
        next.close().unwrap();
        drop(next);
        assert_eq!(dir.start().previous(), None);
        assert!(fs::metadata(dir.path()).unwrap().len() < LIMIT as u64);
    }

    #[test]
    fn duplicated_handle_does_not_extend_the_journal_lease() {
        let dir = Scratch::new();
        let mut first = dir.start();
        // Model a descriptor that exists in a child between fork and exec.
        // The child need not know that it inherited an exclusive lease.
        let duplicate = first.file.as_ref().unwrap().1.try_clone().unwrap();
        first.ready().unwrap();
        first.note_panic(SITE).unwrap();
        assert!(matches!(
            Journal::open(&dir.0, VERSION),
            Err(JournalError::Unavailable)
        ));
        drop(first);
        let mut second = dir.start();
        assert_eq!(second.previous().unwrap().panic, Some(SITE));
        drop(duplicate);
        // Closing a stale descriptor must not release the new owner's lock.
        assert!(matches!(
            Journal::open(&dir.0, VERSION),
            Err(JournalError::Unavailable)
        ));
        second.reset(false).unwrap();
        drop(second);
        assert!(!dir.start().enabled());
    }

    #[test]
    fn disable_erases_previous_and_does_not_track_further_runs() {
        let dir = Scratch::new();
        drop(dir.start());
        let mut current = dir.start();
        assert!(current.previous().is_some());
        current.reset(false).unwrap();
        let bytes = fs::read(dir.path()).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("starting"));
        assert!(current.previous().is_none());
        drop(current);
        let mut next = Journal::open(&dir.0, [4, 0, 0]).unwrap();
        assert!(!next.enabled());
        next.ready().unwrap();
        next.note_panic(SITE).unwrap();
        next.close().unwrap();
        assert_eq!(bytes, fs::read(dir.path()).unwrap());
        next.reset(true).unwrap();
        assert_eq!(next.phase(), Phase::Running);
    }

    #[test]
    fn never_replace_invalid_overlarge_or_newer_receipts() {
        let dir = Scratch::new();
        drop(dir.start());
        let first = fs::read_to_string(dir.path()).unwrap();
        for bad in [
            first.replace("\"schemaVersion\":1", "\"schemaVersion\":2"),
            first.replace("\"starting\"", "\"unknown\""),
            first.replacen('{', "{\"note\":\"sensitive\",", 1),
            "X".repeat(LIMIT + 1),
        ] {
            assert_ne!(bad, first);
            fs::write(dir.path(), &bad).unwrap();
            assert!(matches!(
                Journal::open(&dir.0, VERSION),
                Err(JournalError::Incompatible)
            ));
            assert_eq!(fs::read_to_string(dir.path()).unwrap(), bad);
        }
    }

    #[test]
    fn restored_receipt_survives_panic_clear_and_exit_of_an_older_process() {
        let dir = Scratch::new();
        let mut log = dir.start();
        log.ready().unwrap();
        let restored = br#"{"schemaVersion":2,"added":true}"#;
        fs::write(dir.path(), restored).unwrap();
        assert_eq!(
            log.note_panic(Site {
                module: Module::Application,
                line: 34
            }),
            Err(JournalError::Incompatible)
        );
        assert_eq!(log.reset(false), Err(JournalError::Incompatible));
        assert_eq!(log.close(), Err(JournalError::Incompatible));
        assert_eq!(fs::read(dir.path()).unwrap(), restored);
    }

    #[test]
    fn refuse_non_regular_markers_even_for_clear() {
        let dir = Scratch::new();
        let mut journal = dir.start();
        fs::remove_file(dir.path()).unwrap();
        fs::create_dir(dir.path()).unwrap();
        assert_eq!(journal.reset(false), Err(JournalError::Unavailable));
        assert!(journal.enabled());
        drop(journal);
        assert!(matches!(
            Journal::open(&dir.0, VERSION),
            Err(JournalError::Unavailable)
        ));
        assert!(dir.path().is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn marker_is_private_and_symlinks_are_refused() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = Scratch::new();
        drop(dir.start());
        assert_eq!(
            fs::metadata(dir.path()).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let linked_root = dir.0.join("alias");
        symlink(&dir.0, &linked_root).unwrap();
        assert!(matches!(
            Journal::open(&linked_root, VERSION),
            Err(JournalError::Unavailable)
        ));
        let user = dir.0.join("document");
        fs::write(&user, "unchanged").unwrap();
        fs::remove_file(dir.path()).unwrap();
        symlink(&user, dir.path()).unwrap();
        assert!(matches!(
            Journal::open(&dir.0, VERSION),
            Err(JournalError::Unavailable)
        ));
        assert_eq!(fs::read_to_string(&user).unwrap(), "unchanged");
    }
}

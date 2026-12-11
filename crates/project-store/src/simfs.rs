// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! In-memory filesystem with an explicit power-loss model, used to prove the commit protocol.
//!
//! Model (deliberately weaker than real journaling filesystems, so passing it is a strong
//! result for the protocol, not for any particular disk):
//! - every file write is volatile until `sync_file`; after power loss a file holds exactly the
//!   bytes of its last `sync_file` (an unsynced new file is empty);
//! - every directory-entry change (create, rename, remove) is volatile until `sync_dir` on its
//!   area; after power loss ANY subset of the unsynced changes may have reached the disk,
//!   applied in their original order;
//! - a process kill loses nothing that already happened, but makes nothing durable either.
//!
//! This is a model, not a disk. It proves the protocol's ordering argument; it does not
//! prove how a specific filesystem or drive behaves.

use std::collections::BTreeMap;
use std::io;
use std::sync::Mutex;

use crate::vfs::{Area, Phase, Vfs, WriterLock};

#[derive(Debug, Clone)]
struct Inode {
    data: Vec<u8>,
    synced: Vec<u8>,
}

#[derive(Debug, Clone)]
enum DirOp {
    Link {
        name: String,
        ino: usize,
    },
    Unlink {
        name: String,
    },
    Rename {
        from: String,
        to: String,
        ino: usize,
    },
}

#[derive(Debug, Clone, Default)]
struct DirState {
    cur: BTreeMap<String, usize>,
    durable: BTreeMap<String, usize>,
    pending: Vec<DirOp>,
}

#[derive(Debug, Clone, Default)]
struct State {
    inodes: Vec<Inode>,
    dirs: BTreeMap<Area, DirState>,
    layout: bool,
    ops: usize,
    crash_at_op: Option<usize>,
    crash_at_phase: Option<Phase>,
    crashed: bool,
    log: Vec<String>,
}

/// In-memory filesystem with crash and power-loss simulation.
#[derive(Debug, Default)]
pub struct SimFs {
    st: Mutex<State>,
}

struct NoLock;
impl WriterLock for NoLock {}

fn dead() -> io::Error {
    io::Error::other("simulated crash")
}

impl SimFs {
    pub fn new() -> Self {
        Self::default()
    }

    fn with<T>(&self, f: impl FnOnce(&mut State) -> io::Result<T>) -> io::Result<T> {
        let mut st = self.st.lock().map_err(|_| io::Error::other("poisoned"))?;
        if st.crashed {
            return Err(dead());
        }
        f(&mut st)
    }

    /// Stops before the n-th mutating operation (0-based); a `write_new` stopped this way
    /// leaves a torn, unsynced file holding the first half of its bytes.
    pub fn crash_before_op(&self, n: usize) {
        if let Ok(mut st) = self.st.lock() {
            st.crash_at_op = Some(n);
        }
    }

    /// Stops at the start of a commit phase.
    pub fn crash_at_phase(&self, p: Phase) {
        if let Ok(mut st) = self.st.lock() {
            st.crash_at_phase = Some(p);
        }
    }

    /// Mutating operations performed so far.
    pub fn ops(&self) -> usize {
        self.st.lock().map(|s| s.ops).unwrap_or(0)
    }

    pub fn crashed(&self) -> bool {
        self.st.lock().map(|s| s.crashed).unwrap_or(true)
    }

    /// Human-readable list of mutating operations (for test diagnostics).
    pub fn log(&self) -> Vec<String> {
        self.st.lock().map(|s| s.log.clone()).unwrap_or_default()
    }

    /// Number of not-yet-durable directory changes per area.
    pub fn pending(&self) -> Vec<(Area, usize)> {
        self.st
            .lock()
            .map(|s| s.dirs.iter().map(|(a, d)| (*a, d.pending.len())).collect())
            .unwrap_or_default()
    }

    /// The machine after a process kill: everything that happened is still there (and still
    /// volatile), the process can start again.
    pub fn after_process_kill(&self) -> SimFs {
        let mut st = self.st.lock().map(|s| s.clone()).unwrap_or_default();
        st.crashed = false;
        st.crash_at_op = None;
        st.crash_at_phase = None;
        SimFs { st: Mutex::new(st) }
    }

    /// The machine after power loss. `keep(area, i)` decides whether the i-th unsynced
    /// directory change of `area` reached the disk. File bytes revert to their last sync.
    pub fn after_power_loss(&self, mut keep: impl FnMut(Area, usize) -> bool) -> SimFs {
        let old = self.st.lock().map(|s| s.clone()).unwrap_or_default();
        let mut st = State {
            inodes: old
                .inodes
                .iter()
                .map(|i| Inode {
                    data: i.synced.clone(),
                    synced: i.synced.clone(),
                })
                .collect(),
            layout: old.layout,
            ..State::default()
        };
        for (area, d) in &old.dirs {
            let mut map = d.durable.clone();
            for (i, op) in d.pending.iter().enumerate() {
                if !keep(*area, i) {
                    continue;
                }
                match op {
                    DirOp::Link { name, ino } => {
                        map.insert(name.clone(), *ino);
                    }
                    DirOp::Unlink { name } => {
                        map.remove(name);
                    }
                    DirOp::Rename { from, to, ino } => {
                        map.remove(from);
                        map.insert(to.clone(), *ino);
                    }
                }
            }
            st.dirs.insert(
                *area,
                DirState {
                    cur: map.clone(),
                    durable: map,
                    pending: Vec::new(),
                },
            );
        }
        SimFs { st: Mutex::new(st) }
    }

    /// Every visible file and its bytes (for assertions).
    pub fn files(&self) -> BTreeMap<(Area, String), Vec<u8>> {
        let mut out = BTreeMap::new();
        if let Ok(st) = self.st.lock() {
            for (area, d) in &st.dirs {
                for (name, ino) in &d.cur {
                    if let Some(i) = st.inodes.get(*ino) {
                        out.insert((*area, name.clone()), i.data.clone());
                    }
                }
            }
        }
        out
    }

    /// Overwrites a visible file's bytes in place, durably (to simulate bit rot in tests).
    pub fn corrupt(&self, area: Area, name: &str, data: &[u8]) -> bool {
        let Ok(mut st) = self.st.lock() else {
            return false;
        };
        let Some(ino) = st.dirs.get(&area).and_then(|d| d.cur.get(name)).copied() else {
            return false;
        };
        match st.inodes.get_mut(ino) {
            Some(i) => {
                i.data = data.to_vec();
                i.synced = data.to_vec();
                true
            }
            None => false,
        }
    }
}

/// Counts a mutating op; returns true when the configured crash fires on it.
fn tick(st: &mut State, what: String) -> bool {
    let n = st.ops;
    st.ops += 1;
    st.log.push(what);
    if st.crash_at_op == Some(n) {
        st.crashed = true;
        true
    } else {
        false
    }
}

fn dir_mut(st: &mut State, area: Area) -> io::Result<&mut DirState> {
    if !st.layout {
        return Err(io::Error::from(io::ErrorKind::NotFound));
    }
    st.dirs
        .get_mut(&area)
        .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))
}

fn inode(st: &State, ino: usize) -> io::Result<&Inode> {
    st.inodes
        .get(ino)
        .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))
}

impl Vfs for SimFs {
    fn ensure_layout(&self) -> io::Result<()> {
        self.with(|st| {
            if !st.layout {
                st.layout = true;
                for a in Area::ALL {
                    st.dirs.entry(a).or_default();
                }
            }
            Ok(())
        })
    }

    fn read(&self, area: Area, name: &str, max: usize) -> io::Result<Option<Vec<u8>>> {
        self.with(|st| {
            let ino = match dir_mut(st, area)?.cur.get(name) {
                Some(i) => *i,
                None => return Ok(None),
            };
            let data = &inode(st, ino)?.data;
            if data.len() > max {
                return Err(io::Error::from(io::ErrorKind::FileTooLarge));
            }
            Ok(Some(data.clone()))
        })
    }

    fn len(&self, area: Area, name: &str) -> io::Result<Option<u64>> {
        self.with(|st| {
            let ino = dir_mut(st, area)?.cur.get(name).copied();
            match ino {
                Some(i) => Ok(Some(inode(st, i)?.data.len() as u64)),
                None => Ok(None),
            }
        })
    }

    fn write_new(&self, area: Area, name: &str, data: &[u8]) -> io::Result<()> {
        self.with(|st| {
            if dir_mut(st, area)?.cur.contains_key(name) {
                return Err(io::Error::from(io::ErrorKind::AlreadyExists));
            }
            let torn = tick(st, format!("write_new {area:?}/{name}"));
            let bytes = if torn { &data[..data.len() / 2] } else { data };
            let ino = st.inodes.len();
            st.inodes.push(Inode {
                data: bytes.to_vec(),
                synced: Vec::new(),
            });
            let d = dir_mut(st, area)?;
            d.cur.insert(name.to_string(), ino);
            d.pending.push(DirOp::Link {
                name: name.to_string(),
                ino,
            });
            if torn {
                Err(dead())
            } else {
                Ok(())
            }
        })
    }

    fn sync_file(&self, area: Area, name: &str) -> io::Result<()> {
        self.with(|st| {
            let ino = dir_mut(st, area)?
                .cur
                .get(name)
                .copied()
                .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
            if tick(st, format!("sync_file {area:?}/{name}")) {
                return Err(dead());
            }
            let i = st
                .inodes
                .get_mut(ino)
                .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
            i.synced = i.data.clone();
            Ok(())
        })
    }

    fn rename(&self, area: Area, from: &str, to: &str) -> io::Result<()> {
        self.with(|st| {
            if !dir_mut(st, area)?.cur.contains_key(from) {
                return Err(io::Error::from(io::ErrorKind::NotFound));
            }
            if tick(st, format!("rename {area:?}/{from} -> {to}")) {
                return Err(dead());
            }
            let d = dir_mut(st, area)?;
            let ino = d
                .cur
                .remove(from)
                .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
            d.cur.insert(to.to_string(), ino);
            d.pending.push(DirOp::Rename {
                from: from.to_string(),
                to: to.to_string(),
                ino,
            });
            Ok(())
        })
    }

    fn sync_dir(&self, area: Area) -> io::Result<()> {
        self.with(|st| {
            dir_mut(st, area)?;
            if tick(st, format!("sync_dir {area:?}")) {
                return Err(dead());
            }
            let d = dir_mut(st, area)?;
            d.durable = d.cur.clone();
            d.pending.clear();
            Ok(())
        })
    }

    fn remove(&self, area: Area, name: &str) -> io::Result<()> {
        self.with(|st| {
            if !dir_mut(st, area)?.cur.contains_key(name) {
                return Ok(());
            }
            if tick(st, format!("remove {area:?}/{name}")) {
                return Err(dead());
            }
            let d = dir_mut(st, area)?;
            d.cur.remove(name);
            d.pending.push(DirOp::Unlink {
                name: name.to_string(),
            });
            Ok(())
        })
    }

    fn list(&self, area: Area) -> io::Result<Vec<String>> {
        self.with(|st| Ok(dir_mut(st, area)?.cur.keys().cloned().collect()))
    }

    fn lock(&self) -> io::Result<Box<dyn WriterLock>> {
        self.with(|_| Ok(Box::new(NoLock) as Box<dyn WriterLock>))
    }

    fn phase(&self, phase: Phase) -> io::Result<()> {
        self.with(|st| {
            if st.crash_at_phase == Some(phase) {
                st.crashed = true;
                return Err(dead());
            }
            Ok(())
        })
    }
}

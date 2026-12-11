// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Test filesystem that returns operating-system errors (disk full, quota, permission)
//! instead of crashing. The process stays alive, so the store must answer honestly and the
//! project must stay usable once the problem goes away.

#![allow(dead_code)]

use std::io;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use project_store::simfs::SimFs;
use project_store::vfs::WriterLock;
use project_store::{Area, Phase, Vfs};

/// Which mutating operations fail, and how.
#[derive(Debug, Clone, Copy)]
pub struct Fault {
    /// 0-based index of the first mutating operation that fails.
    pub at: usize,
    pub kind: io::ErrorKind,
    /// `false`: only that one operation fails (space freed right after).
    /// `true`: every mutating operation from `at` on fails until `clear`.
    pub stays: bool,
    /// The failing operation still happens, then reports the error (a platform that does
    /// the rename and fails the flush after it).
    pub late: bool,
}

pub struct ErrFs {
    pub inner: Arc<SimFs>,
    ops: AtomicUsize,
    fault: Mutex<Option<Fault>>,
    fired: AtomicUsize,
}

impl ErrFs {
    pub fn new(inner: Arc<SimFs>) -> Self {
        Self {
            inner,
            ops: AtomicUsize::new(0),
            fault: Mutex::new(None),
            fired: AtomicUsize::new(0),
        }
    }

    /// Arms a fault counted from now.
    pub fn arm(&self, at: usize, kind: io::ErrorKind, stays: bool) {
        self.ops.store(0, Ordering::SeqCst);
        self.fired.store(0, Ordering::SeqCst);
        *self.fault.lock().expect("fault") = Some(Fault {
            at,
            kind,
            stays,
            late: false,
        });
    }

    /// Arms a fault where operation `at` takes effect and then reports `kind`.
    pub fn arm_late(&self, at: usize, kind: io::ErrorKind) {
        self.arm(at, kind, false);
        if let Some(f) = self.fault.lock().expect("fault").as_mut() {
            f.late = true;
        }
    }

    pub fn clear(&self) {
        *self.fault.lock().expect("fault") = None;
    }

    pub fn ops(&self) -> usize {
        self.ops.load(Ordering::SeqCst)
    }

    pub fn fired(&self) -> usize {
        self.fired.load(Ordering::SeqCst)
    }

    /// Runs one mutating operation under the armed fault.
    fn step(&self, op: impl FnOnce() -> io::Result<()>) -> io::Result<()> {
        let n = self.ops.fetch_add(1, Ordering::SeqCst);
        let f = *self.fault.lock().expect("fault");
        if let Some(f) = f {
            if n == f.at || (f.stays && n > f.at) {
                self.fired.fetch_add(1, Ordering::SeqCst);
                if f.late {
                    op()?;
                }
                return Err(io::Error::from(f.kind));
            }
        }
        op()
    }
}

impl Vfs for ErrFs {
    fn ensure_layout(&self) -> io::Result<()> {
        self.inner.ensure_layout()
    }
    fn read(&self, area: Area, name: &str, max: usize) -> io::Result<Option<Vec<u8>>> {
        self.inner.read(area, name, max)
    }
    fn len(&self, area: Area, name: &str) -> io::Result<Option<u64>> {
        self.inner.len(area, name)
    }
    fn write_new(&self, area: Area, name: &str, data: &[u8]) -> io::Result<()> {
        self.step(|| self.inner.write_new(area, name, data))
    }
    fn sync_file(&self, area: Area, name: &str) -> io::Result<()> {
        self.step(|| self.inner.sync_file(area, name))
    }
    fn rename(&self, area: Area, from: &str, to: &str) -> io::Result<()> {
        self.step(|| self.inner.rename(area, from, to))
    }
    fn sync_dir(&self, area: Area) -> io::Result<()> {
        self.step(|| self.inner.sync_dir(area))
    }
    fn remove(&self, area: Area, name: &str) -> io::Result<()> {
        self.step(|| self.inner.remove(area, name))
    }
    fn list(&self, area: Area) -> io::Result<Vec<String>> {
        self.inner.list(area)
    }
    fn lock(&self) -> io::Result<Box<dyn WriterLock>> {
        self.inner.lock()
    }
    fn phase(&self, p: Phase) -> io::Result<()> {
        self.inner.phase(p)
    }
}

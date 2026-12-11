// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! V4-03 revisioned project store (DESIGN.md section 2).
//!
//! On-disk layout (per project root):
//! ```text
//! project.json            {"format":"agy.project.v1","projectId":"..."}
//! HEAD                    "sha256:<hex>\n" of the current revision (absent = empty project)
//! revisions/<hex>.json    immutable canonical revision objects
//! blobs/<hex>.json        immutable canonical object bodies (content-addressed)
//! idem/<hex>.json         idempotency records, written before the head moves
//! project.lock            cross-process writer lock
//! ```
//!
//! Single commit point: the rename of `HEAD` made durable by the root directory sync.
//! Everything a revision needs is durable before `HEAD` can name it, so after any crash the
//! head names either the old or the new revision, never a mixture.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use crate::canon::{digest_hex, tagged_sha256_hex, Value, TAG_OBJECT, TAG_REVISION};
use crate::error::StoreError;
use crate::ids::{IdempotencyKey, ObjectId, ObjectKey, ProjectId, RevisionId};
use crate::vfs::{Area, Phase, RealFs, Vfs};

/// Largest canonical object body: 40 MiB. A v2 note body may hold 6 MiB of text, and JSON
/// escaping can grow control characters up to six times, so one imported note must fit.
pub const MAX_OBJECT_BYTES: usize = 40 * 1024 * 1024;
/// Most objects in one revision.
pub const MAX_OBJECTS_PER_REVISION: usize = 10_000;
/// Largest logical project (sum of canonical object bodies in one revision): 128 MiB, the
/// agreed bundle cap.
pub const MAX_PROJECT_LOGICAL_BYTES: u64 = 128 * 1024 * 1024;
/// Largest revision file accepted on read.
pub const MAX_REVISION_FILE_BYTES: usize = 4 * 1024 * 1024;
/// Most changes in one commit request.
pub const MAX_CHANGES_PER_COMMIT: usize = MAX_OBJECTS_PER_REVISION;
/// Idempotency records are honoured for at least this many later commits.
pub const IDEMPOTENCY_WINDOW: u64 = 1024;
/// Longest agent session label, in bytes.
pub const MAX_SESSION_BYTES: usize = 128;

const HEAD: &str = "HEAD";
const PROJECT_FILE: &str = "project.json";
const PROJECT_FORMAT: &str = "agy.project.v1";
const IDEM_FORMAT: &str = "agy.idem.v1";
const TAG_REQUEST: &str = "agy.request.v1";
const MAX_SMALL_FILE: usize = 64 * 1024;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Who made a revision.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Actor {
    Human,
    Agent,
    Import,
}

impl Actor {
    pub const fn as_str(self) -> &'static str {
        match self {
            Actor::Human => "human",
            Actor::Agent => "agent",
            Actor::Import => "import",
        }
    }

    fn parse(s: &str) -> Option<Actor> {
        match s {
            "human" => Some(Actor::Human),
            "agent" => Some(Actor::Agent),
            "import" => Some(Actor::Import),
            _ => None,
        }
    }
}

/// One edit in a commit request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    Put { key: ObjectKey, body: Value },
    Delete { key: ObjectKey },
}

impl Change {
    fn key(&self) -> &ObjectKey {
        match self {
            Change::Put { key, .. } | Change::Delete { key } => key,
        }
    }
}

/// A request to move the head forward (DESIGN.md 2.3).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitRequest {
    pub scope: ProjectId,
    pub idempotency_key: Option<IdempotencyKey>,
    /// The head the writer read. `None` means "the project must still be empty".
    pub expected_head: Option<RevisionId>,
    pub changes: Vec<Change>,
    pub actor: Actor,
    /// Optional agent session label (`[A-Za-z0-9._-]`, at most 128 bytes).
    pub session: Option<String>,
}

/// Result of a successful commit or an idempotent replay.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommitOutcome {
    Committed {
        head: RevisionId,
        number: u64,
    },
    /// Same idempotency key and same request as an earlier commit: nothing new was written,
    /// and this is that commit's original result.
    Replayed {
        head: RevisionId,
        number: u64,
    },
}

impl CommitOutcome {
    pub fn head(&self) -> &RevisionId {
        match self {
            CommitOutcome::Committed { head, .. } | CommitOutcome::Replayed { head, .. } => head,
        }
    }

    pub fn number(&self) -> u64 {
        match self {
            CommitOutcome::Committed { number, .. } | CommitOutcome::Replayed { number, .. } => {
                *number
            }
        }
    }
}

/// A revision as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Revision {
    pub id: RevisionId,
    pub parent: Option<RevisionId>,
    pub number: u64,
    pub objects: BTreeMap<ObjectKey, ObjectId>,
    pub actor: Actor,
    pub session: Option<String>,
}

/// What `gc` removed.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GcReport {
    pub removed_blobs: Vec<ObjectId>,
    pub removed_revisions: Vec<RevisionId>,
    pub removed_idempotency_records: usize,
    pub removed_temp_files: usize,
}

/// What `verify` checked.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct VerifyReport {
    pub revisions: usize,
    pub blobs: usize,
}

enum Entry {
    New { id: ObjectId, bytes: Vec<u8> },
    Existing(ObjectId),
}

impl Entry {
    fn id(&self) -> &ObjectId {
        match self {
            Entry::New { id, .. } | Entry::Existing(id) => id,
        }
    }
}

/// Crash-safe, revisioned, content-addressed project store.
pub struct ProjectStore<F: Vfs = RealFs> {
    fs: F,
    project: ProjectId,
    writer: Mutex<()>,
}

impl ProjectStore<RealFs> {
    /// Creates a new project in directory `root` (created if missing).
    pub fn create_dir(root: impl Into<PathBuf>, project: ProjectId) -> Result<Self, StoreError> {
        let fs = RealFs::new(root).map_err(StoreError::io("open_root"))?;
        Self::create(fs, project)
    }

    /// Opens the existing project in directory `root`.
    pub fn open_dir(root: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let fs = RealFs::new(root).map_err(StoreError::io("open_root"))?;
        Self::open(fs)
    }
}

fn temp_name(stem: &str, attempt: u64) -> String {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{stem}.{}.{seq}.{attempt}.tmp", process_tag())
}

/// The process id where the platform has one. On wasm `std::process::id` is unsupported (it
/// panics), and there is only one process, so 0 is used; exclusive create still keeps names
/// from colliding.
fn process_tag() -> u32 {
    #[cfg(target_family = "wasm")]
    {
        0
    }
    #[cfg(not(target_family = "wasm"))]
    {
        std::process::id()
    }
}

fn blob_name(id: &ObjectId) -> String {
    format!("{}.json", id.hex())
}

fn revision_name(id: &RevisionId) -> String {
    format!("{}.json", id.hex())
}

/// `<64 hex>.json` file stems written by the store.
fn content_stem(name: &str) -> Option<&str> {
    let stem = name.strip_suffix(".json")?;
    (stem.len() == 64 && stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .then_some(stem)
}

fn valid_session(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_SESSION_BYTES
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn opt_id(id: Option<&RevisionId>) -> Value {
    match id {
        Some(r) => Value::str(r.as_str()),
        None => Value::Null,
    }
}

impl<F: Vfs> ProjectStore<F> {
    /// Creates a new, empty project on `fs`.
    pub fn create(fs: F, project: ProjectId) -> Result<Self, StoreError> {
        fs.ensure_layout()
            .map_err(StoreError::io("create_layout"))?;
        let _lock = fs.lock().map_err(StoreError::io("lock"))?;
        if fs
            .len(Area::Root, PROJECT_FILE)
            .map_err(StoreError::io("read_project"))?
            .is_some()
        {
            return Err(StoreError::AlreadyExists);
        }
        let body = Value::object([
            ("format", Value::str(PROJECT_FORMAT)),
            ("projectId", Value::str(project.as_str())),
        ])?;
        let store = Self {
            fs,
            project,
            writer: Mutex::new(()),
        };
        store.install(
            Area::Root,
            PROJECT_FILE,
            &body.to_canonical()?,
            "write_project",
        )?;
        store
            .fs
            .sync_dir(Area::Root)
            .map_err(StoreError::io("sync_project"))?;
        Ok(store)
    }

    /// Opens an existing project on `fs`.
    pub fn open(fs: F) -> Result<Self, StoreError> {
        let raw = fs
            .read(Area::Root, PROJECT_FILE, MAX_SMALL_FILE)
            .map_err(StoreError::io("read_project"))?
            .ok_or(StoreError::NotFound { what: "project" })?;
        let text =
            std::str::from_utf8(&raw).map_err(|_| StoreError::Corrupt { what: "project" })?;
        let v = Value::parse(text).map_err(|_| StoreError::Corrupt { what: "project" })?;
        let obj = v.as_obj().ok_or(StoreError::Corrupt { what: "project" })?;
        let format = obj.get("format").and_then(Value::as_str);
        if format != Some(PROJECT_FORMAT) {
            if format.is_some_and(is_newer_project_format) {
                return Err(StoreError::Unsupported {
                    what: "project_format",
                });
            }
            return Err(StoreError::Corrupt { what: "project" });
        }
        if obj.len() != 2 {
            return Err(StoreError::Corrupt { what: "project" });
        }
        let id = obj
            .get("projectId")
            .and_then(Value::as_str)
            .ok_or(StoreError::Corrupt { what: "project" })?;
        let project = ProjectId::new(id).map_err(|_| StoreError::Corrupt { what: "project" })?;
        fs.ensure_layout().map_err(StoreError::io("open_layout"))?;
        Ok(Self {
            fs,
            project,
            writer: Mutex::new(()),
        })
    }

    pub fn project_id(&self) -> &ProjectId {
        &self.project
    }

    /// The underlying filesystem (tests use it to inspect state).
    pub fn fs(&self) -> &F {
        &self.fs
    }

    /// Current head, `None` for an empty project.
    pub fn head(&self) -> Result<Option<RevisionId>, StoreError> {
        let Some(raw) = self
            .fs
            .read(Area::Root, HEAD, 128)
            .map_err(StoreError::io("read_head"))?
        else {
            return self.no_head();
        };
        let text = std::str::from_utf8(&raw).map_err(|_| StoreError::Corrupt { what: "head" })?;
        let line = text
            .strip_suffix('\n')
            .ok_or(StoreError::Corrupt { what: "head" })?;
        RevisionId::parse(line)
            .map(Some)
            .map_err(|_| StoreError::Corrupt { what: "head" })
    }

    /// HEAD is absent. That is a fresh project, or a first commit that died before moving the
    /// head. The store never deletes HEAD, so a revision that has a parent means HEAD was
    /// lost: refuse instead of reading the project as empty (which would let `gc` delete the
    /// whole history and a new first commit start over).
    fn no_head(&self) -> Result<Option<RevisionId>, StoreError> {
        for name in self
            .fs
            .list(Area::Revisions)
            .map_err(StoreError::io("list_revisions"))?
        {
            let Some(stem) = content_stem(&name) else {
                continue;
            };
            let id = RevisionId::from_hex(stem.to_string());
            if let Ok(r) = self.read_revision(&id) {
                if r.parent.is_some() {
                    return Err(StoreError::Corrupt { what: "head" });
                }
            }
        }
        Ok(None)
    }

    /// Reads and integrity-checks one revision.
    pub fn read_revision(&self, id: &RevisionId) -> Result<Revision, StoreError> {
        let raw = match self
            .fs
            .read(Area::Revisions, &revision_name(id), MAX_REVISION_FILE_BYTES)
        {
            Ok(Some(r)) => r,
            Ok(None) => return Err(StoreError::NotFound { what: "revision" }),
            Err(e) if e.kind() == std::io::ErrorKind::FileTooLarge => {
                return Err(StoreError::Corrupt { what: "revision" })
            }
            Err(e) => return Err(StoreError::io("read_revision")(e)),
        };
        if tagged_sha256_hex(TAG_REVISION, &raw) != id.hex() {
            return Err(StoreError::Corrupt { what: "revision" });
        }
        let bad = || StoreError::Corrupt { what: "revision" };
        let text = std::str::from_utf8(&raw).map_err(|_| bad())?;
        let v = Value::parse(text).map_err(|_| bad())?;
        let obj = v.as_obj().ok_or_else(bad)?;
        for k in obj.keys() {
            if !matches!(
                k.as_str(),
                "parent" | "number" | "objects" | "actor" | "session"
            ) {
                return Err(bad());
            }
        }
        let parent = match obj.get("parent") {
            Some(Value::Null) => None,
            Some(Value::Str(s)) => Some(RevisionId::parse(s).map_err(|_| bad())?),
            _ => return Err(bad()),
        };
        let number = obj
            .get("number")
            .and_then(Value::as_int)
            .filter(|n| *n >= 1)
            .ok_or_else(bad)? as u64;
        if (number == 1) != parent.is_none() {
            return Err(bad());
        }
        let actor = obj
            .get("actor")
            .and_then(Value::as_str)
            .and_then(Actor::parse)
            .ok_or_else(bad)?;
        let session = match obj.get("session") {
            None => None,
            Some(Value::Str(s)) if valid_session(s) => Some(s.clone()),
            _ => return Err(bad()),
        };
        let mut objects = BTreeMap::new();
        for (k, val) in obj.get("objects").and_then(Value::as_obj).ok_or_else(bad)? {
            let key = ObjectKey::new(k.clone()).map_err(|_| bad())?;
            let oid = ObjectId::parse(val.as_str().ok_or_else(bad)?).map_err(|_| bad())?;
            objects.insert(key, oid);
        }
        Ok(Revision {
            id: id.clone(),
            parent,
            number,
            objects,
            actor,
            session,
        })
    }

    /// Reads and integrity-checks one object body.
    pub fn read_object(&self, id: &ObjectId) -> Result<Value, StoreError> {
        let raw = match self.fs.read(Area::Blobs, &blob_name(id), MAX_OBJECT_BYTES) {
            Ok(Some(r)) => r,
            Ok(None) => return Err(StoreError::NotFound { what: "object" }),
            Err(e) if e.kind() == std::io::ErrorKind::FileTooLarge => {
                return Err(StoreError::Corrupt { what: "object" })
            }
            Err(e) => return Err(StoreError::io("read_object")(e)),
        };
        if tagged_sha256_hex(TAG_OBJECT, &raw) != id.hex() {
            return Err(StoreError::Corrupt { what: "object" });
        }
        let text = std::str::from_utf8(&raw).map_err(|_| StoreError::Corrupt { what: "object" })?;
        Value::parse(text).map_err(|_| StoreError::Corrupt { what: "object" })
    }

    /// Value of `key` in revision `rev`.
    pub fn get(&self, rev: &RevisionId, key: &ObjectKey) -> Result<Option<Value>, StoreError> {
        let r = self.read_revision(rev)?;
        match r.objects.get(key) {
            Some(oid) => self.read_object(oid).map(Some),
            None => Ok(None),
        }
    }

    /// Every object of revision `rev`.
    pub fn snapshot(&self, rev: &RevisionId) -> Result<BTreeMap<ObjectKey, Value>, StoreError> {
        let r = self.read_revision(rev)?;
        let mut out = BTreeMap::new();
        for (k, oid) in &r.objects {
            out.insert(k.clone(), self.read_object(oid)?);
        }
        Ok(out)
    }

    /// Up to `limit` revisions, newest first.
    pub fn history(&self, limit: usize) -> Result<Vec<Revision>, StoreError> {
        let mut out = Vec::new();
        let mut cur = self.head()?;
        while let Some(id) = cur {
            if out.len() >= limit {
                break;
            }
            let r = self.read_revision(&id)?;
            if let Some(prev) = out.last() {
                let prev: &Revision = prev;
                if prev.number != r.number + 1 {
                    return Err(StoreError::Corrupt { what: "history" });
                }
            }
            cur = r.parent.clone();
            out.push(r);
        }
        Ok(out)
    }

    /// Checks every revision reachable from the head and every object they reference.
    pub fn verify(&self) -> Result<VerifyReport, StoreError> {
        let revs = self.history(usize::MAX)?;
        let mut blobs = BTreeSet::new();
        for r in &revs {
            for oid in r.objects.values() {
                if blobs.insert(oid.clone()) {
                    self.read_object(oid)?;
                }
            }
        }
        Ok(VerifyReport {
            revisions: revs.len(),
            blobs: blobs.len(),
        })
    }

    /// Commits `req` (DESIGN.md 2.4/2.5): compare-and-swap on the head, idempotent on
    /// `(scope, idempotency_key)`, durable before it returns.
    pub fn commit(&self, req: CommitRequest) -> Result<CommitOutcome, StoreError> {
        if req.changes.len() > MAX_CHANGES_PER_COMMIT {
            return Err(StoreError::TooLarge {
                limit: "changes_per_commit",
            });
        }
        let mut seen = BTreeSet::new();
        let mut changes_v = Vec::with_capacity(req.changes.len());
        let mut puts: BTreeMap<ObjectKey, Option<Entry>> = BTreeMap::new();
        for c in &req.changes {
            if !seen.insert(c.key().clone()) {
                return Err(StoreError::Invalid("duplicate_change_key"));
            }
            match c {
                Change::Put { key, body } => {
                    let bytes = body.to_canonical()?;
                    if bytes.len() > MAX_OBJECT_BYTES {
                        return Err(StoreError::TooLarge {
                            limit: "object_bytes",
                        });
                    }
                    let id = ObjectId::from_hex(tagged_sha256_hex(TAG_OBJECT, &bytes));
                    changes_v.push(Value::object([
                        ("put", Value::str(key.as_str())),
                        ("body", body.clone()),
                    ])?);
                    puts.insert(key.clone(), Some(Entry::New { id, bytes }));
                }
                Change::Delete { key } => {
                    changes_v.push(Value::object([("delete", Value::str(key.as_str()))])?);
                    puts.insert(key.clone(), None);
                }
            }
        }
        let mut request = vec![
            ("op", Value::str("commit")),
            ("changes", Value::Arr(changes_v)),
        ];
        self.request_common(
            &req.scope,
            &req.expected_head,
            req.actor,
            &req.session,
            &mut request,
        )?;
        let request = Value::object(request)?;
        self.run_commit(
            req.idempotency_key.as_ref(),
            req.expected_head.as_ref(),
            req.actor,
            req.session.as_deref(),
            &request,
            move |_store, parent| {
                let mut map: BTreeMap<ObjectKey, Entry> = BTreeMap::new();
                if let Some(p) = parent {
                    for (k, oid) in &p.objects {
                        map.insert(k.clone(), Entry::Existing(oid.clone()));
                    }
                }
                for (k, change) in puts {
                    match change {
                        Some(entry) => {
                            map.insert(k, entry);
                        }
                        None => {
                            if map.remove(&k).is_none() {
                                return Err(StoreError::Invalid("delete_missing_key"));
                            }
                        }
                    }
                }
                Ok(map)
            },
        )
    }

    /// Undo (DESIGN.md 2.5): a new revision whose objects equal those of `target`, an earlier
    /// revision in the head's history. History is never rewritten.
    pub fn undo_to(
        &self,
        scope: &ProjectId,
        target: &RevisionId,
        expected_head: Option<&RevisionId>,
        actor: Actor,
        session: Option<String>,
        idempotency_key: Option<&IdempotencyKey>,
    ) -> Result<CommitOutcome, StoreError> {
        let expected = expected_head.cloned();
        let mut request = vec![
            ("op", Value::str("undo")),
            ("target", Value::str(target.as_str())),
        ];
        self.request_common(scope, &expected, actor, &session, &mut request)?;
        let request = Value::object(request)?;
        let target = target.clone();
        self.run_commit(
            idempotency_key,
            expected_head,
            actor,
            session.as_deref(),
            &request,
            move |store, parent| {
                let Some(mut cur) = parent.map(|p| p.id.clone()) else {
                    return Err(StoreError::NotFound {
                        what: "undo_target",
                    });
                };
                loop {
                    let r = store.read_revision(&cur)?;
                    if r.id == target {
                        return Ok(r
                            .objects
                            .into_iter()
                            .map(|(k, oid)| (k, Entry::Existing(oid)))
                            .collect());
                    }
                    match r.parent {
                        Some(p) => cur = p,
                        None => {
                            return Err(StoreError::NotFound {
                                what: "undo_target",
                            })
                        }
                    }
                }
            },
        )
    }

    fn request_common(
        &self,
        scope: &ProjectId,
        expected: &Option<RevisionId>,
        actor: Actor,
        session: &Option<String>,
        out: &mut Vec<(&'static str, Value)>,
    ) -> Result<(), StoreError> {
        if scope != &self.project {
            return Err(StoreError::Invalid("scope_mismatch"));
        }
        out.push(("scope", Value::str(scope.as_str())));
        out.push(("expectedHead", opt_id(expected.as_ref())));
        out.push(("actor", Value::str(actor.as_str())));
        if let Some(s) = session {
            if !valid_session(s) {
                return Err(StoreError::Invalid("session"));
            }
            out.push(("session", Value::str(s.clone())));
        }
        Ok(())
    }

    fn run_commit(
        &self,
        key: Option<&IdempotencyKey>,
        expected_head: Option<&RevisionId>,
        actor: Actor,
        session: Option<&str>,
        request: &Value,
        build: impl FnOnce(&Self, Option<&Revision>) -> Result<BTreeMap<ObjectKey, Entry>, StoreError>,
    ) -> Result<CommitOutcome, StoreError> {
        let request_digest = digest_hex(TAG_REQUEST, request)?;
        let _guard = self.writer.lock().unwrap_or_else(|p| p.into_inner());
        let _lock = self.fs.lock().map_err(StoreError::io("lock"))?;

        // --- phase 1: validate (no writes) -------------------------------------------------
        self.phase(Phase::Validate)?;
        let head = self.head()?;
        let head_rev = match &head {
            Some(h) => Some(self.read_revision(h)?),
            None => None,
        };
        if let Some(k) = key {
            if let Some((digest, rev, number)) = self.find_idempotent(k, head_rev.as_ref())? {
                return if digest == request_digest {
                    // A replay promises the earlier commit is durable. If that commit's writer
                    // died before its final directory sync, the revision is visible but could
                    // still vanish on power loss, so finish its syncs before answering.
                    self.sync_all_areas("sync_replay")?;
                    Ok(CommitOutcome::Replayed { head: rev, number })
                } else {
                    Err(StoreError::IdempotencyKeyReused)
                };
            }
        }
        if expected_head != head.as_ref() {
            return Err(StoreError::Conflict { current_head: head });
        }
        let objects = build(self, head_rev.as_ref())?;
        if objects.len() > MAX_OBJECTS_PER_REVISION {
            return Err(StoreError::TooLarge {
                limit: "objects_per_revision",
            });
        }
        let mut logical: u64 = 0;
        for e in objects.values() {
            logical += match e {
                Entry::New { bytes, .. } => bytes.len() as u64,
                Entry::Existing(oid) => self
                    .fs
                    .len(Area::Blobs, &blob_name(oid))
                    .map_err(StoreError::io("stat_object"))?
                    .ok_or(StoreError::Corrupt {
                        what: "object_missing",
                    })?,
            };
        }
        if logical > MAX_PROJECT_LOGICAL_BYTES {
            return Err(StoreError::TooLarge {
                limit: "project_logical_bytes",
            });
        }
        let number = head_rev.as_ref().map_or(1, |r| r.number + 1);
        let mut objs_v = BTreeMap::new();
        for (k, e) in &objects {
            objs_v.insert(k.as_str().to_string(), Value::str(e.id().as_str()));
        }
        let mut rev_fields = vec![
            ("parent", opt_id(head.as_ref())),
            ("number", Value::int(number as i64)?),
            ("objects", Value::Obj(objs_v)),
            ("actor", Value::str(actor.as_str())),
        ];
        if let Some(s) = session {
            rev_fields.push(("session", Value::str(s)));
        }
        let rev_bytes = Value::object(rev_fields)?.to_canonical()?;
        let rev_id = RevisionId::from_hex(tagged_sha256_hex(TAG_REVISION, &rev_bytes));

        // --- phase 2/3: blobs, then make the blobs directory durable ----------------------
        self.phase(Phase::WriteBlobs)?;
        for e in objects.values() {
            if let Entry::New { id, bytes } = e {
                self.install_content(Area::Blobs, &blob_name(id), bytes, TAG_OBJECT, id.hex())?;
            }
        }
        self.phase(Phase::FsyncBlobs)?;
        self.fs
            .sync_dir(Area::Blobs)
            .map_err(StoreError::io("sync_blobs"))?;

        // --- phase 4/5: revision + idempotency record, then make them durable -------------
        self.phase(Phase::WriteRevision)?;
        self.install_content(
            Area::Revisions,
            &revision_name(&rev_id),
            &rev_bytes,
            TAG_REVISION,
            rev_id.hex(),
        )?;
        if let Some(k) = key {
            let rec = Value::object([
                ("format", Value::str(IDEM_FORMAT)),
                ("scope", Value::str(self.project.as_str())),
                ("key", Value::str(k.as_str())),
                ("requestDigest", Value::str(request_digest.clone())),
                ("revision", Value::str(rev_id.as_str())),
                ("number", Value::int(number as i64)?),
            ])?;
            let name = format!("{}.json", k.record_stem(&self.project));
            self.install(Area::Idem, &name, &rec.to_canonical()?, "write_idempotency")?;
        }
        self.phase(Phase::FsyncRevision)?;
        self.fs
            .sync_dir(Area::Revisions)
            .map_err(StoreError::io("sync_revisions"))?;
        self.fs
            .sync_dir(Area::Idem)
            .map_err(StoreError::io("sync_idempotency"))?;

        // --- phase 6/7: move the head, then make the move durable (commit point) ----------
        self.phase(Phase::SwapHead)?;
        let head_line = format!("{rev_id}\n");
        if let Err(e) = self.install(Area::Root, HEAD, head_line.as_bytes(), "write_head") {
            // The rename may have happened before the failure (a platform that syncs after
            // renaming). Never report "nothing changed" when the head did move.
            return match self.head() {
                Ok(Some(h)) if h == rev_id => Err(StoreError::Unconfirmed { head: rev_id }),
                _ => Err(e),
            };
        }
        // Past the commit point: the new head is visible, so a failure here is reported as
        // Unconfirmed, never as "nothing changed".
        let durable = self.phase(Phase::FsyncDir).and_then(|()| {
            self.fs
                .sync_dir(Area::Root)
                .map_err(StoreError::io("sync_head"))
        });
        if durable.is_err() {
            return Err(StoreError::Unconfirmed { head: rev_id });
        }
        Ok(CommitOutcome::Committed {
            head: rev_id,
            number,
        })
    }

    /// Makes every visible directory entry durable, children before the head.
    fn sync_all_areas(&self, step: &'static str) -> Result<(), StoreError> {
        for area in [Area::Blobs, Area::Revisions, Area::Idem, Area::Root] {
            self.fs.sync_dir(area).map_err(StoreError::io(step))?;
        }
        Ok(())
    }

    fn phase(&self, p: Phase) -> Result<(), StoreError> {
        self.fs.phase(p).map_err(StoreError::io(p.name()))
    }

    /// Writes `bytes` to a fresh temp file, syncs it, and renames it over `name`.
    fn install(
        &self,
        area: Area,
        name: &str,
        bytes: &[u8],
        step: &'static str,
    ) -> Result<(), StoreError> {
        let mut tmp = None;
        for attempt in 0..16 {
            let candidate = temp_name(name, attempt);
            match self.fs.write_new(area, &candidate, bytes) {
                Ok(()) => {
                    tmp = Some(candidate);
                    break;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => {
                    let _ = self.fs.remove(area, &candidate);
                    return Err(StoreError::io(step)(e));
                }
            }
        }
        let tmp = tmp.ok_or(StoreError::Io {
            step,
            kind: std::io::ErrorKind::AlreadyExists,
        })?;
        let res = self
            .fs
            .sync_file(area, &tmp)
            .and_then(|()| self.fs.rename(area, &tmp, name));
        if let Err(e) = res {
            let _ = self.fs.remove(area, &tmp);
            return Err(StoreError::io(step)(e));
        }
        Ok(())
    }

    /// Like `install`, but skips the write when an intact copy already exists.
    fn install_content(
        &self,
        area: Area,
        name: &str,
        bytes: &[u8],
        tag: &str,
        hex: &str,
    ) -> Result<(), StoreError> {
        let existing = match self.fs.read(area, name, bytes.len()) {
            Ok(v) => v,
            Err(e) if e.kind() == std::io::ErrorKind::FileTooLarge => None,
            Err(e) => return Err(StoreError::io("read_existing")(e)),
        };
        if let Some(raw) = existing {
            if tagged_sha256_hex(tag, &raw) == hex {
                return Ok(());
            }
        }
        self.install(area, name, bytes, "write_content")
    }

    /// Looks up a live idempotency record: `(requestDigest, revision, number)`.
    fn find_idempotent(
        &self,
        key: &IdempotencyKey,
        head: Option<&Revision>,
    ) -> Result<Option<(String, RevisionId, u64)>, StoreError> {
        let name = format!("{}.json", key.record_stem(&self.project));
        let Some(raw) = self
            .fs
            .read(Area::Idem, &name, MAX_SMALL_FILE)
            .map_err(StoreError::io("read_idempotency"))?
        else {
            return Ok(None);
        };
        let Some((digest, rev, number)) = parse_idem(&raw, &self.project, key) else {
            // A record that cannot be read is treated as absent; gc removes it.
            return Ok(None);
        };
        if self.is_live(&rev, number, head)? {
            Ok(Some((digest, rev, number)))
        } else {
            Ok(None)
        }
    }

    /// True when `rev` (claimed number `number`) is in the head's history and inside the
    /// idempotency window. Walks back from the head; `gc` uses `live_by_number` instead.
    fn is_live(
        &self,
        rev: &RevisionId,
        number: u64,
        head: Option<&Revision>,
    ) -> Result<bool, StoreError> {
        let Some(h) = head else {
            return Ok(false);
        };
        if number > h.number || h.number - number >= IDEMPOTENCY_WINDOW {
            return Ok(false);
        }
        let mut cur = h.clone();
        while cur.number > number {
            let Some(p) = cur.parent.clone() else {
                return Ok(false);
            };
            cur = self.read_revision(&p)?;
        }
        Ok(&cur.id == rev)
    }

    /// Removes everything not reachable from the head (crash leftovers): orphan blobs and
    /// revisions, stale idempotency records and temp files. Never runs during a commit.
    pub fn gc(&self) -> Result<GcReport, StoreError> {
        let _guard = self.writer.lock().unwrap_or_else(|p| p.into_inner());
        let _lock = self.fs.lock().map_err(StoreError::io("lock"))?;
        let revs = self.history(usize::MAX)?;
        let live_revs: BTreeSet<&str> = revs.iter().map(|r| r.id.hex()).collect();
        let live_blobs: BTreeSet<&str> = revs
            .iter()
            .flat_map(|r| r.objects.values().map(ObjectId::hex))
            .collect();
        // History is newest first and numbers go down by one, so index it once (instead of
        // walking back from the head for every idempotency record).
        let head_number = revs.first().map_or(0, |r| r.number);
        let by_number: BTreeMap<u64, &RevisionId> =
            revs.iter().map(|r| (r.number, &r.id)).collect();
        let mut report = GcReport::default();

        for name in self
            .fs
            .list(Area::Blobs)
            .map_err(StoreError::io("list_blobs"))?
        {
            match content_stem(&name) {
                Some(stem) if live_blobs.contains(stem) => {}
                Some(stem) => {
                    self.remove(Area::Blobs, &name)?;
                    report
                        .removed_blobs
                        .push(ObjectId::from_hex(stem.to_string()));
                }
                None if name.ends_with(".tmp") => {
                    self.remove(Area::Blobs, &name)?;
                    report.removed_temp_files += 1;
                }
                None => {}
            }
        }
        for name in self
            .fs
            .list(Area::Revisions)
            .map_err(StoreError::io("list_revisions"))?
        {
            match content_stem(&name) {
                Some(stem) if live_revs.contains(stem) => {}
                Some(stem) => {
                    self.remove(Area::Revisions, &name)?;
                    report
                        .removed_revisions
                        .push(RevisionId::from_hex(stem.to_string()));
                }
                None if name.ends_with(".tmp") => {
                    self.remove(Area::Revisions, &name)?;
                    report.removed_temp_files += 1;
                }
                None => {}
            }
        }
        for name in self
            .fs
            .list(Area::Idem)
            .map_err(StoreError::io("list_idempotency"))?
        {
            if name.ends_with(".tmp") {
                self.remove(Area::Idem, &name)?;
                report.removed_temp_files += 1;
                continue;
            }
            if content_stem(&name).is_none() {
                continue;
            }
            let raw = self
                .fs
                .read(Area::Idem, &name, MAX_SMALL_FILE)
                .map_err(StoreError::io("read_idempotency"))?;
            let live = match raw.as_deref().and_then(parse_idem_any) {
                Some((rev, number)) => live_by_number(&by_number, head_number, &rev, number),
                None => false,
            };
            if !live {
                self.remove(Area::Idem, &name)?;
                report.removed_idempotency_records += 1;
            }
        }
        for name in self
            .fs
            .list(Area::Root)
            .map_err(StoreError::io("list_root"))?
        {
            if name.ends_with(".tmp") {
                self.remove(Area::Root, &name)?;
                report.removed_temp_files += 1;
            }
        }
        self.sync_all_areas("sync_gc")?;
        report.removed_blobs.sort();
        report.removed_revisions.sort();
        Ok(report)
    }

    fn remove(&self, area: Area, name: &str) -> Result<(), StoreError> {
        self.fs
            .remove(area, name)
            .map_err(StoreError::io("gc_remove"))
    }
}

/// The map form of `is_live`, for `gc`.
fn live_by_number(
    by_number: &BTreeMap<u64, &RevisionId>,
    head_number: u64,
    rev: &RevisionId,
    number: u64,
) -> bool {
    if number == 0 || number > head_number || head_number - number >= IDEMPOTENCY_WINDOW {
        return false;
    }
    by_number.get(&number).is_some_and(|id| *id == rev)
}

/// True for `agy.project.vN` with N above this build's version.
fn is_newer_project_format(format: &str) -> bool {
    let current = PROJECT_FORMAT
        .rsplit_once(".v")
        .and_then(|(_, n)| n.parse::<u64>().ok());
    let found = format
        .strip_prefix("agy.project.v")
        .filter(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|n| n.parse::<u64>().ok());
    matches!((current, found), (Some(c), Some(f)) if f > c)
}

fn parse_idem_fields(raw: &[u8]) -> Option<BTreeMap<String, Value>> {
    let v = Value::parse(std::str::from_utf8(raw).ok()?).ok()?;
    match v {
        Value::Obj(m) if m.get("format").and_then(Value::as_str) == Some(IDEM_FORMAT) => Some(m),
        _ => None,
    }
}

fn parse_idem_any(raw: &[u8]) -> Option<(RevisionId, u64)> {
    let m = parse_idem_fields(raw)?;
    let rev = RevisionId::parse(m.get("revision")?.as_str()?).ok()?;
    let number = u64::try_from(m.get("number")?.as_int()?).ok()?;
    Some((rev, number))
}

fn parse_idem(
    raw: &[u8],
    scope: &ProjectId,
    key: &IdempotencyKey,
) -> Option<(String, RevisionId, u64)> {
    let m = parse_idem_fields(raw)?;
    if m.get("scope")?.as_str()? != scope.as_str() || m.get("key")?.as_str()? != key.as_str() {
        return None;
    }
    let digest = m.get("requestDigest")?.as_str()?.to_string();
    let (rev, number) = parse_idem_any(raw)?;
    Some((digest, rev, number))
}

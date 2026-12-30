// The browser transactions that store many History entries or notes. There is one
// version of each, used by the page and, for a large import, by
// worker/storage-worker.js. Some browsers answer a page only once per timer tick
// for every stored row, and a worker does not have to wait for that.
import {
  CURRENT_SCHEMA_VERSION,
  MAX_HISTORY_PROTECTED,
  MAX_HISTORY_UNPROTECTED,
  inspectRawSchemaVersion,
  isProtectedEntry,
} from "./storage-core.js";

export const DB_NAME = "portable-calculator-tool-v1";
export const DB_VERSION = 2;
export const DOCS_STORE = "docs";
export const HISTORY_STORE = "history_entries";
export const NOTES_STORE = "notes";
export const BACKUPS_STORE = "backups";
export const HISTORY_META_KEY = "history_meta";
export const HISTORY_COUNTS_KEY = "history_counts";
export const IMPORT_UNDO_KEY = "import-undo";
// Small mark in the docs store while an import is not finished: { id, places }. It is
// written and removed together with the undo record, and tells every window how many
// unprotected History rows would go again if that import is undone.
export const IMPORT_OPEN_KEY = "import_open";
// Names the one storage worker that may write. The worker compares it in each of its
// transactions, so changing it shuts that worker out for good: what it wrote before is
// visible to every later read, and it can write nothing afterwards, however long it lives.
export const IMPORT_WRITER_KEY = "import_writer";

export function openIdbTx(db, stores, mode) {
  if (mode === "readwrite") {
    try {
      return db.transaction(stores, mode, { durability: "relaxed" });
    } catch {
      // Fall back to default options if durability is unsupported.
    }
  }
  return db.transaction(stores, mode);
}

export function idbReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function idbTxDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IDB transaction aborted"));
  });
}

export function abortTx(tx) {
  try { tx?.abort(); } catch { /* The failed request may already have aborted it. */ }
}

async function mustBeWriter(tx, writer) {
  if (writer !== null && await idbReq(tx.objectStore(DOCS_STORE).get(IMPORT_WRITER_KEY)) !== writer) {
    throw new Error("This worker was replaced.");
  }
}

export async function setWriter(db, writer) {
  const tx = openIdbTx(db, [DOCS_STORE], "readwrite");
  if (writer === null) tx.objectStore(DOCS_STORE).delete(IMPORT_WRITER_KEY);
  else tx.objectStore(DOCS_STORE).put(writer, IMPORT_WRITER_KEY);
  await idbTxDone(tx);
  return true;
}

// Rolls a transaction back that is not finished in time. A finished one stays.
function stopAfter(tx, ms) {
  if (ms === null) return;
  const timer = setTimeout(() => abortTx(tx), Math.max(0, ms));
  for (const end of ["complete", "abort"]) tx.addEventListener(end, () => clearTimeout(timer));
}

// A large page write normally finishes fastest as one batch. On some WebKit
// builds each queued request costs a timer tick. Time the first eight actual
// writes. If they averaged at least 4 ms, continue one request directly from
// the previous success event. Neither path leaves the current transaction.
function writePageRows(store, rows, write) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const sample = 8;
    let batch = sample;
    let failed = false;
    const fail = (error) => {
      if (failed) return;
      failed = true;
      // A synchronous exception does not roll back earlier requests by itself.
      abortTx(store.transaction);
      reject(error);
    };
    const onError = (event) => fail(event.target.error);
    const next = () => {
      try {
        let last;
        for (let n = 0; n < batch;) {
          const row = rows.next();
          if (row.done) break;
          const request = write(row.value);
          if (!request) continue;
          request.onerror = onError;
          last = request;
          n++;
        }
        if (!last) { resolve(); return; }
        last.onsuccess = () => {
          if (batch === sample) batch = performance.now() - start >= 4 * sample ? 1 : Infinity;
          next();
        };
      } catch (error) {
        fail(error);
      }
    };
    next();
  });
}

// One answer for many History rows. A row-by-row read waits for as many answers as rows.
// The page holds the whole list anyway, so reading all of it costs no new kind of memory.
export function readHistoryRows(store, ids) {
  if (ids.length <= 32) return Promise.all(ids.map((id) => idbReq(store.get(id))));
  return idbReq(store.getAll()).then((rows) => {
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => byId.get(id));
  });
}

// The stored notes among `ids`, as a Map. One note can hold megabytes, and the other
// notes are not needed, so never read them all at once: look at the keys first, then
// read at most 32 neighbours together, and only where a wanted note is among them.
export async function readNoteRows(store, ids) {
  const wanted = new Set(ids);
  const found = new Map();
  const keep = (row) => { if (row && wanted.has(row.id)) found.set(row.id, row); };
  if (ids.length <= 32) {
    (await Promise.all(ids.map((id) => idbReq(store.get(id))))).forEach(keep);
    return found;
  }
  const keys = await idbReq(store.getAllKeys());
  for (let i = 0; i < keys.length; i += 32) {
    const near = keys.slice(i, i + 32);
    const hits = near.filter((key) => wanted.has(key));
    if (hits.length > 4) (await idbReq(store.getAll(IDBKeyRange.bound(near[0], near.at(-1))))).forEach(keep);
    else (await Promise.all(hits.map((key) => idbReq(store.get(key))))).forEach(keep);
  }
  return found;
}

// Deletes many rows with one request for each run of neighbours that all go, so that clearing a
// full store is one request. The keys are read in the same transaction, in the store's order.
export async function deleteKeys(store, ids) {
  if (ids.length <= 32) {
    for (const id of ids) store.delete(id);
    return;
  }
  const gone = new Set(ids);
  let first = null;
  let last = null;
  const flush = () => { if (first !== null) store.delete(IDBKeyRange.bound(first, last)); first = null; };
  for (const key of await idbReq(store.getAllKeys())) {
    if (!gone.has(key)) flush();
    else {
      first ??= key;
      last = key;
    }
  }
  flush();
}

// Null, absent and key order differ between the browser and desktop stores.
function sameForm(value) {
  if (Array.isArray(value)) return value.map(sameForm);
  if (value === null || typeof value !== "object") return value;
  return Object.keys(value).sort().filter((key) => value[key] !== null && value[key] !== undefined)
    .map((key) => [key, sameForm(value[key])]);
}

// Tells equal from changed. Short, so a large backup is not stored twice.
export function fingerprint(value) {
  if (value === null || value === undefined) return null;
  const text = JSON.stringify(sameForm(value));
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return text.length + ":" + (a >>> 0).toString(36) + ":" + (b >>> 0).toString(36);
}

export function mustRestore(current, old, imported) {
  const now = fingerprint(current);
  return now !== fingerprint(old) && now === imported;
}

export function canonicalNote(noteDoc) {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: noteDoc.id,
    headline: String(noteDoc.headline ?? ""),
    body: String(noteDoc.body ?? ""),
    updatedAtMs: Number.isFinite(noteDoc.updatedAtMs) ? Math.floor(noteDoc.updatedAtMs) : Date.now(),
  };
}

// IndexedDB serializes overlapping readwrite transactions across the entire origin.
// Maintain the two cap counts with the rows, then evict oldest-first ONLY for unprotected
// entries (UX-07: NEVER silently evict pinned/marked/noted protected entries).
// importedNotes are notes saved just before for these entries. One that is gone by now, deleted
// in another window with the old row, is stored again with its new row.
// The third argument is for edits that only the page makes:
//   deleteIf(row, { meta, settings }) decides inside this transaction whether a stored row
//     named in deletedIds still goes; rows it refuses stay, with their counts.
//   note { read(tx), refuse(row, failure, meta), write(tx) } stores a note with its entry.
//   withNotes(tx, { changes, oldRows, counts }) may change `changes` and the notes of these rows, and
//     answers with an error to store nothing.
//   openPlaces(mark) tells how far History may go over its limit beside an unfinished import. The
//     worker only runs inside such an import, so there it is the number in the mark.
//   needsMigration(row) stops a patch on rows in an old format; the caller converts them.
// Answers { ok, error, evictedIds }. When ok is false, nothing of this was stored.
export async function commitHistoryRows(db, { entries, deletedIds, uncapped = false, importedNotes = null },
  { patchExisting = false, needsMigration = null, note = null, deleteIf = null, withNotes = null,
    openPlaces = (mark) => mark?.places ?? 0, withinMs = null, writer = null, largePageWrite = false } = {}) {
  const evictedIds = [];
  const refused = (error) => ({ ok: false, error, evictedIds: [] });
  let tx;
  try {
    // The body, its parent and both history counts must commit together.
    tx = note || withNotes || importedNotes?.length ? db.transaction([HISTORY_STORE, DOCS_STORE, NOTES_STORE], "readwrite")
      : openIdbTx(db, [HISTORY_STORE, DOCS_STORE], "readwrite");
    stopAfter(tx, withinMs);
    const store = tx.objectStore(HISTORY_STORE);
    const docs = tx.objectStore(DOCS_STORE);
    const changes = new Map(entries.map((entry) => [entry.id, entry]));
    for (const id of deletedIds) changes.set(id, null);
    const [counts, oldRows, failure, meta, storedSettings] = await Promise.all([
      idbReq(docs.get(HISTORY_COUNTS_KEY)),
      readHistoryRows(store, [...changes.keys()]),
      note && note.read(tx),
      (note || deleteIf) && idbReq(docs.get(HISTORY_META_KEY)),
      deleteIf && idbReq(docs.get("settings")),
      mustBeWriter(tx, writer),
    ]);
    if (deleteIf) {
      for (const row of oldRows) if (row && !deleteIf(row, { meta, settings: storedSettings })) changes.delete(row.id);
    }
    const refusal = withNotes && await withNotes(tx, { changes, oldRows, counts });
    if (refusal) {
      abortTx(tx);
      return refused(refusal);
    }
    if (note?.refuse(oldRows[0], failure, meta)) {
      abortTx(tx);
      return refused(null);
    }
    if (patchExisting && oldRows.some(needsMigration)) {
      await idbTxDone(tx);
      return refused("old_format");
    }
    const prevCounts = counts ?? { total: 0, protected: 0 };
    let { total, protected: protectedCount } = prevCounts;
    const prevProtectedCount = prevCounts.protected;
    for (const row of oldRows) {
      if (!row) {
        if (patchExisting) {
          tx.abort();
          return refused(null);
        }
        continue;
      }
      if (!changes.has(row.id)) continue;
      if (patchExisting) changes.set(row.id, { ...row, ...changes.get(row.id) });
      total--;
      if (isProtectedEntry(row)) protectedCount--;
    }
    let nextProtectedCount = protectedCount;
    let nextTotal = total;
    for (const entry of changes.values()) {
      if (entry) {
        nextTotal++;
        if (isProtectedEntry(entry)) nextProtectedCount++;
      }
    }
    // UX-07: Refuse adding beyond 2,000 protected entries rather than silently deleting an older protected item.
    if (!uncapped && nextProtectedCount > MAX_HISTORY_PROTECTED && nextProtectedCount > prevProtectedCount) {
      abortTx(tx);
      return refused("protected_cap_reached");
    }
    total = nextTotal;
    protectedCount = nextProtectedCount;
    if (largePageWrite) await writePageRows(store, changes.values(), entry => entry && store.put(entry));
    else for (const entry of changes.values()) if (entry) store.put(entry);
    await deleteKeys(store, [...changes].filter(([, entry]) => !entry).map(([id]) => id));
    if (importedNotes?.length) {
      const notesStore = tx.objectStore(NOTES_STORE);
      const there = new Set(await idbReq(notesStore.getAllKeys()));
      for (const saved of importedNotes) if (changes.get(saved.id) && !there.has(saved.id)) notesStore.put(canonicalNote(saved));
    }
    // Rows of an unfinished import still take up room. Do not remove older ones for them.
    const limit = uncapped || total - protectedCount <= MAX_HISTORY_UNPROTECTED ? Infinity
      : MAX_HISTORY_UNPROTECTED + openPlaces(await idbReq(docs.get(IMPORT_OPEN_KEY)));
    if (total - protectedCount > limit) {
      const cursorRequest = store.index("by_timestamp").openCursor();
      await new Promise((resolve, reject) => {
        cursorRequest.onerror = () => reject(cursorRequest.error);
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor || total - protectedCount <= limit) {
            resolve();
            return;
          }
          if (!isProtectedEntry(cursor.value)) {
            evictedIds.push(cursor.primaryKey);
            cursor.delete();
            total--;
          }
          cursor.continue();
        };
      });
    }
    docs.put({ total, protected: protectedCount }, HISTORY_COUNTS_KEY);
    note?.write(tx);
    await idbTxDone(tx);
    return { ok: true, error: null, evictedIds };
  } catch {
    // A synchronous exception while queuing the final request does not
    // by itself abort earlier writes in the same transaction.
    abortTx(tx);
    return refused("write_failed");
  }
}

// Stores all notes of an import, or puts back the notes that it replaced, in one
// transaction. `save` holds notes. `undo` holds [id, old note or null, fingerprint of
// the imported note], and touches only a note that is still the imported one.
// No newer or damaged note is replaced or removed. Answers { ok }.
export async function commitNotes(db, { save = [], undo = [] }, { withinMs = null, writer = null, largePageWrite = false } = {}) {
  let tx;
  try {
    tx = db.transaction(writer === null ? NOTES_STORE : [NOTES_STORE, DOCS_STORE], "readwrite");
    stopAfter(tx, withinMs);
    const store = tx.objectStore(NOTES_STORE);
    const write = async () => {
      await mustBeWriter(tx, writer);
      const stored = await readNoteRows(store, [...save.map((note) => note.id), ...undo.map(([id]) => id)]);
      const usable = (id) => !stored.has(id) || inspectRawSchemaVersion(stored.get(id)).status === "ok";
      if (!save.every((note) => usable(note.id))) throw new Error("A stored note is protected.");
      const put = (note) => store.put(canonicalNote(note));
      const restore = ([id, old, imported]) => {
        const now = stored.has(id) && usable(id) ? inspectRawSchemaVersion(stored.get(id)).parsed : null;
        if (!usable(id) || !mustRestore(now, old, imported)) return null;
        return old ? put(old) : store.delete(id);
      };
      if (largePageWrite && save.length) await writePageRows(store, save.values(), put);
      else for (const note of save) put(note);
      if (largePageWrite && undo.length) await writePageRows(store, undo.values(), restore);
      else for (const item of undo) restore(item);
    };
    await Promise.all([write(), idbTxDone(tx)]);
    return { ok: true };
  } catch {
    abortTx(tx);
    return { ok: false };
  }
}

// After a worker gave no answer: did it commit what it was asked to store? This only reads,
// and the read starts after an open write on the same store has ended. Each job is one
// transaction, so one row that holds the imported value instead of its old one proves all of
// it, also when another window has since changed or removed the rest.
// `items` are [id, old, fingerprint of the imported value or null] of the import.
// For its undo, nothing may be left that still has to go back.
// `shutOut` says that the worker can no longer write. Before that, a job whose result looks
// the same as no job at all proves nothing: the worker may still start it, and then put old
// values over a later edit.
export async function jobWasStored(db, { store: name, items, undo }, shutOut) {
  const store = db.transaction(name, "readonly").objectStore(name);
  const ids = items.map(([id]) => id);
  const rows = name === NOTES_STORE ? await readNoteRows(store, ids)
    : new Map((await readHistoryRows(store, ids)).filter(Boolean).map((row) => [row.id, row]));
  const now = (id) => rows.get(id) ?? null;
  if (undo) return shutOut && items.every(([id, old, imported]) => !mustRestore(now(id), old, imported));
  const news = items.filter(([, old, imported]) => imported !== null && fingerprint(old) !== imported);
  return (shutOut && news.length === 0) || news.some(([id, , imported]) => fingerprint(now(id)) === imported);
}

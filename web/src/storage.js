/* Portable Calculator Tool — Incremental Local Persistence
 * Desktop: Tauri v2 IPC -> atomic pcalc-store (docs + notes/<id>.json)
 * Web/PWA/Single-File: IndexedDB v2 with separate object stores:
 *   - `docs`            (settings, state, countdowns, history_meta)
 *   - `history_entries` (keyPath: "id" — O(1) incremental put/delete, zero blob re-serialization!)
 *   - `notes`           (keyPath: "id" — separate store up to 6 MiB/note)
 *   - `backups`         (keyPath: "key" — corrupt-doc snapshots before recovery)
 */

import {
  CURRENT_SCHEMA_VERSION,
  checkNoteLimits,
  inspectRawSchemaVersion,
} from "./storage-core.js";

const DB_NAME = "portable-calculator-tool-v1";
const DB_VERSION = 2;
const DOCS_STORE = "docs";
const HISTORY_STORE = "history_entries";
const NOTES_STORE = "notes";
const BACKUPS_STORE = "backups";
const HISTORY_META_KEY = "history_meta";
const LS_PREFIX = "pcalc:v1:";
const MAX_BACKUPS_PER_STEM = 3;

export const DEFAULT_CALENDAR = Object.freeze({
  weekend: [6, 7],
  preset: "none",
  hijriOffsetDays: 0,
  hijriOverrides: [],
  excludedHolidays: { us: [], uk: [], eg: [] },
  customHolidays: [],
  observedMode: "observed",
  schemaVersion: 1,
});

export const DEFAULT_SETTINGS = Object.freeze({
  schemaVersion: 1,
  theme: "terminal",
  language: "en",
  digits: "latin",
  historyMode: "auto",
  historyRetentionDays: null,
  dateCalendar: {
    ...DEFAULT_CALENDAR,
    firstDayOfWeek: "monday",
  },
  cardLayouts: {
    date: { order: ["countdown", "between", "add", "business", "age", "info"], collapsed: [] },
    percent: { order: ["change", "percent", "what", "discount", "base", "markup", "tax", "tip"], collapsed: [] },
  },
});

export const DEFAULT_STATE = Object.freeze({
  schemaVersion: 1,
  lastRoute: "date",
  sidebarOpen: false,
  historyOpen: true,
  toolStates: {},
});

export const DEFAULT_HISTORY = Object.freeze({
  schemaVersion: 1,
  entries: [],
});

export const DEFAULT_COUNTDOWNS = Object.freeze({
  schemaVersion: 1,
  items: [],
});

const storeStatuses = new Map();
let cachedDbPromise = null;
let desktopHistoryCache = [];
let desktopHistoryFlushTimer = null;

function getStorageTauriInvoke() {
  return window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function"
    ? window.__TAURI__.core.invoke
    : null;
}

function setStoreStatus(name, statusObj) {
  storeStatuses.set(name, {
    name,
    status: statusObj.status || "ok",
    readOnly: Boolean(statusObj.readOnly),
    schemaVersion: statusObj.schemaVersion ?? null,
    backup: statusObj.backup ?? null,
    message: statusObj.message ?? null,
  });
}

export function getStoreStatus(name) {
  return (
    storeStatuses.get(name) || {
      name,
      status: "ok",
      readOnly: false,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      backup: null,
      message: null,
    }
  );
}

export function getAllStoreStatuses() {
  return [...storeStatuses.values()];
}

export function resetStorageCacheForTest() {
  cachedDbPromise = null;
  storeStatuses.clear();
  desktopHistoryCache = [];
  if (desktopHistoryFlushTimer) {
    window.clearTimeout(desktopHistoryFlushTimer);
    desktopHistoryFlushTimer = null;
  }
}

function openIdb() {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DOCS_STORE)) {
        db.createObjectStore(DOCS_STORE);
      }
      if (!db.objectStoreNames.contains(HISTORY_STORE)) {
        const hs = db.createObjectStore(HISTORY_STORE, { keyPath: "id" });
        hs.createIndex("by_timestamp", "timestampMs", { unique: false });
        hs.createIndex("by_tool", "tool", { unique: false });
      }
      if (!db.objectStoreNames.contains(NOTES_STORE)) {
        db.createObjectStore(NOTES_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(BACKUPS_STORE)) {
        db.createObjectStore(BACKUPS_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error("IndexedDB open failed"));
    };
  });
  return cachedDbPromise;
}

function idbReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbTxDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IDB transaction aborted"));
  });
}

async function idbDocsGet(name) {
  try {
    const db = await openIdb();
    const tx = db.transaction(DOCS_STORE, "readonly");
    const res = await idbReq(tx.objectStore(DOCS_STORE).get(name));
    return res ?? null;
  } catch {
    try {
      return window.localStorage.getItem(LS_PREFIX + name);
    } catch {
      return null;
    }
  }
}

async function idbDocsSet(name, json) {
  try {
    const db = await openIdb();
    const tx = db.transaction(DOCS_STORE, "readwrite");
    tx.objectStore(DOCS_STORE).put(json, name);
    await idbTxDone(tx);
    return true;
  } catch {
    try {
      window.localStorage.setItem(LS_PREFIX + name, json);
      return true;
    } catch {
      return false;
    }
  }
}

async function idbDocsDelete(name) {
  try {
    const db = await openIdb();
    const tx = db.transaction(DOCS_STORE, "readwrite");
    tx.objectStore(DOCS_STORE).delete(name);
    await idbTxDone(tx);
  } catch {
    try {
      window.localStorage.removeItem(LS_PREFIX + name);
    } catch {
      // ignore
    }
  }
}

async function writeWebBackup(stem, rawPayload) {
  try {
    const db = await openIdb();
    const payloadStr = typeof rawPayload === "string" ? rawPayload : JSON.stringify(rawPayload);
    const now = Date.now();
    const key = stem + "." + now + ".bak";
    const tx = db.transaction(BACKUPS_STORE, "readwrite");
    const store = tx.objectStore(BACKUPS_STORE);
    const existingAll = await idbReq(store.getAll());
    const sameStem = existingAll
      .filter((b) => b && b.stem === stem)
      .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
    // Deduplicate identical corrupt payload
    const dup = sameStem.find((b) => b.raw === payloadStr);
    if (dup) {
      return dup.key;
    }
    store.put({ key, stem, createdAtMs: now, raw: payloadStr });
    // Prune strictly older backups, never pruning the newly created one (FI-05)
    let toRemove = sameStem.length + 1 - MAX_BACKUPS_PER_STEM;
    for (const old of sameStem) {
      if (toRemove <= 0) break;
      if (old.key === key) continue;
      store.delete(old.key);
      toRemove -= 1;
    }
    await idbTxDone(tx);
    return key;
  } catch {
    return null;
  }
}

export async function listCorruptBackups() {
  try {
    const db = await openIdb();
    const tx = db.transaction(BACKUPS_STORE, "readonly");
    return await idbReq(tx.objectStore(BACKUPS_STORE).getAll());
  } catch {
    return [];
  }
}

export async function loadDoc(name, fallback) {
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const outcome = await invoke("store_load", { name });
      if (outcome) {
        if (outcome.status === "ok" && typeof outcome.doc === "string") {
          setStoreStatus(name, { status: "ok", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
          return JSON.parse(outcome.doc);
        }
        if (outcome.status === "empty") {
          setStoreStatus(name, { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
          return structuredClone(fallback);
        }
        setStoreStatus(name, {
          status: outcome.status,
          readOnly: Boolean(outcome.readOnly),
          schemaVersion: outcome.schemaVersion ?? null,
          backup: outcome.backup ?? null,
        });
        return structuredClone(fallback);
      }
    } catch {
      // fall through
    }
    setStoreStatus(name, { status: "unreadable", readOnly: true });
    return structuredClone(fallback);
  }

  const raw = await idbDocsGet(name);
  if (raw === null || raw === undefined) {
    setStoreStatus(name, { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
    return structuredClone(fallback);
  }

  const check = inspectRawSchemaVersion(raw);
  if (check.status === "newer") {
    // Newer schema: read-only, untouched, NEVER backed up.
    setStoreStatus(name, {
      status: "newer",
      readOnly: true,
      schemaVersion: check.schemaVersion,
      message: "Stored " + name + " uses newer schemaVersion " + check.schemaVersion + ".",
    });
    return structuredClone(fallback);
  }
  if (check.status === "corrupt") {
    const backupKey = await writeWebBackup(name, raw);
    setStoreStatus(name, {
      status: "corrupt",
      readOnly: true,
      backup: backupKey,
      message: "Stored " + name + " is unreadable; backed up as " + (backupKey || "snapshot") + ".",
    });
    return structuredClone(fallback);
  }

  setStoreStatus(name, { status: "ok", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
  return check.parsed;
}

export async function saveDoc(name, doc) {
  if (getStoreStatus(name).readOnly) {
    return false;
  }
  const json = JSON.stringify(doc);
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const res = await invoke("store_save", { name, json });
      return Boolean(res && res.ok);
    } catch {
      return false;
    }
  }
  return idbDocsSet(name, json);
}

export async function clearCorruptDoc(name) {
  const st = getStoreStatus(name);
  if (st.status === "newer") {
    return { ok: false, error: "read_only" };
  }
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const res = await invoke("store_clear", { name });
      if (res && res.ok) {
        setStoreStatus(name, { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
        return { ok: true, backup: res.backup ?? null };
      }
      return { ok: false, error: res?.error || "clear_failed" };
    } catch {
      return { ok: false, error: "clear_failed" };
    }
  }

  // Web recovery: confirm backup exists before clearing corrupt store
  if (name === "history") {
    const metaRaw = await idbDocsGet(HISTORY_META_KEY);
    if (metaRaw !== null) {
      const mv = inspectRawSchemaVersion(metaRaw);
      if (mv.status === "newer") return { ok: false, error: "read_only" };
    }
    const legacyRaw = await idbDocsGet("history");
    if (legacyRaw !== null) {
      const lv = inspectRawSchemaVersion(legacyRaw);
      if (lv.status === "newer") return { ok: false, error: "read_only" };
      const bak = await writeWebBackup("history", legacyRaw);
      if (!bak) return { ok: false, error: "backup_failed" };
      await idbDocsDelete("history");
    }
    try {
      const db = await openIdb();
      const txRead = db.transaction(HISTORY_STORE, "readonly");
      const allRows = await idbReq(txRead.objectStore(HISTORY_STORE).getAll());
      if (allRows.length > 0) {
        await writeWebBackup("history", JSON.stringify(allRows));
      }
      const txClear = db.transaction([HISTORY_STORE, DOCS_STORE], "readwrite");
      txClear.objectStore(HISTORY_STORE).clear();
      txClear.objectStore(DOCS_STORE).put(JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION }), HISTORY_META_KEY);
      await idbTxDone(txClear);
    } catch {
      return { ok: false, error: "clear_failed" };
    }
    setStoreStatus("history", { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
    return { ok: true, backup: st.backup };
  }

  const raw = await idbDocsGet(name);
  if (raw !== null) {
    const check = inspectRawSchemaVersion(raw);
    if (check.status === "newer") return { ok: false, error: "read_only" };
    const bak = await writeWebBackup(name, raw);
    if (!bak) return { ok: false, error: "backup_failed" };
    await idbDocsDelete(name);
  }
  setStoreStatus(name, { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
  return { ok: true, backup: st.backup };
}

/* ========================================================================= */
/* INCREMENTAL HISTORY STORE (O(1) per entry in IndexedDB `history_entries`) */
/* ========================================================================= */

function isStructurallyValidHistoryRecord(rec) {
  return (
    rec &&
    typeof rec === "object" &&
    !Array.isArray(rec) &&
    typeof rec.id === "string" &&
    rec.id.length > 0 &&
    typeof rec.tool === "string" &&
    typeof rec.calculator === "string" &&
    typeof rec.expression === "string" &&
    typeof rec.result === "string" &&
    typeof rec.timestampMs === "number" &&
    Number.isFinite(rec.timestampMs)
  );
}

function scheduleDesktopHistoryFlush() {
  if (desktopHistoryFlushTimer) window.clearTimeout(desktopHistoryFlushTimer);
  desktopHistoryFlushTimer = window.setTimeout(() => {
    desktopHistoryFlushTimer = null;
    flushDesktopHistoryNow();
  }, 120);
}

async function flushDesktopHistoryNow() {
  const invoke = getStorageTauriInvoke();
  if (!invoke || getStoreStatus("history").readOnly) return false;
  try {
    const json = JSON.stringify({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      entries: desktopHistoryCache,
    });
    const res = await invoke("store_save", { name: "history", json });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

export async function loadHistoryEntries() {
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const doc = await loadDoc("history", DEFAULT_HISTORY);
    const st = getStoreStatus("history");
    const entries = Array.isArray(doc.entries) ? [...doc.entries] : [];
    entries.sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
    desktopHistoryCache = entries;
    return { entries, status: st };
  }

  // 1. Check history_meta schemaVersion FIRST (never touch newer schemas!)
  const metaRaw = await idbDocsGet(HISTORY_META_KEY);
  if (metaRaw !== null && metaRaw !== undefined) {
    const mv = inspectRawSchemaVersion(metaRaw);
    if (mv.status === "newer") {
      setStoreStatus("history", {
        status: "newer",
        readOnly: true,
        schemaVersion: mv.schemaVersion,
        message: "History store uses newer schemaVersion " + mv.schemaVersion + ".",
      });
      return { entries: [], status: getStoreStatus("history") };
    }
    if (mv.status === "corrupt") {
      const bak = await writeWebBackup("history_meta", metaRaw);
      setStoreStatus("history", {
        status: "corrupt",
        readOnly: true,
        backup: bak,
        message: "History metadata is corrupt; read-only protection active.",
      });
      return { entries: [], status: getStoreStatus("history") };
    }
  }

  // 2. Check legacy `docs["history"]` blob (migrate v1 -> incremental store; guard newer/corrupt)
  const legacyRaw = await idbDocsGet("history");
  if (legacyRaw !== null && legacyRaw !== undefined) {
    const lv = inspectRawSchemaVersion(legacyRaw);
    if (lv.status === "newer") {
      setStoreStatus("history", {
        status: "newer",
        readOnly: true,
        schemaVersion: lv.schemaVersion,
        message: "Legacy history doc uses newer schemaVersion " + lv.schemaVersion + ".",
      });
      return { entries: [], status: getStoreStatus("history") };
    }
    if (lv.status === "corrupt" || !Array.isArray(lv.parsed.entries)) {
      const bak = await writeWebBackup("history", legacyRaw);
      setStoreStatus("history", {
        status: "corrupt",
        readOnly: true,
        backup: bak,
        message: "History data is corrupt; backed up as " + (bak || "snapshot") + ".",
      });
      return { entries: [], status: getStoreStatus("history") };
    }
    // Migrate v1 entries into incremental `history_entries` object store
    try {
      const db = await openIdb();
      const tx = db.transaction([HISTORY_STORE, DOCS_STORE], "readwrite");
      const hs = tx.objectStore(HISTORY_STORE);
      for (const entry of lv.parsed.entries) {
        if (isStructurallyValidHistoryRecord(entry)) {
          hs.put(entry);
        }
      }
      tx.objectStore(DOCS_STORE).delete("history");
      tx.objectStore(DOCS_STORE).put(
        JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION }),
        HISTORY_META_KEY
      );
      await idbTxDone(tx);
    } catch {
      // ignore fallback below
    }
  }

  // 3. Load incremental records from `history_entries`
  try {
    const db = await openIdb();
    const tx = db.transaction(HISTORY_STORE, "readonly");
    const rows = await idbReq(tx.objectStore(HISTORY_STORE).getAll());
    for (const row of rows) {
      if (row && typeof row.schemaVersion === "number" && row.schemaVersion > CURRENT_SCHEMA_VERSION) {
        setStoreStatus("history", {
          status: "newer",
          readOnly: true,
          schemaVersion: row.schemaVersion,
          message: "History contains records from schemaVersion " + row.schemaVersion + ".",
        });
        return { entries: [], status: getStoreStatus("history") };
      }
      if (!isStructurallyValidHistoryRecord(row)) {
        const bak = await writeWebBackup("history", JSON.stringify(rows));
        setStoreStatus("history", {
          status: "corrupt",
          readOnly: true,
          backup: bak,
          message: "History store contains a corrupt record; read-only protection active.",
        });
        return { entries: [], status: getStoreStatus("history") };
      }
    }
    if (metaRaw === null || metaRaw === undefined) {
      await idbDocsSet(HISTORY_META_KEY, JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION }));
    }
    rows.sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
    setStoreStatus("history", {
      status: rows.length > 0 ? "ok" : "empty",
      readOnly: false,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    });
    return { entries: rows, status: getStoreStatus("history") };
  } catch {
    setStoreStatus("history", { status: "ok", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
    return { entries: [], status: getStoreStatus("history") };
  }
}

export async function putHistoryEntry(entry) {
  if (getStoreStatus("history").readOnly) return false;
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const idx = desktopHistoryCache.findIndex((e) => e.id === entry.id);
    if (idx >= 0) desktopHistoryCache[idx] = entry;
    else desktopHistoryCache.unshift(entry);
    scheduleDesktopHistoryFlush();
    return true;
  }
  try {
    const db = await openIdb();
    const tx = db.transaction(HISTORY_STORE, "readwrite");
    tx.objectStore(HISTORY_STORE).put(entry);
    await idbTxDone(tx);
    return true;
  } catch {
    return false;
  }
}

export async function putHistoryEntriesBatch(entries) {
  if (getStoreStatus("history").readOnly) return false;
  if (!Array.isArray(entries) || entries.length === 0) return true;
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const byId = new Map(desktopHistoryCache.map((e) => [e.id, e]));
    for (const e of entries) byId.set(e.id, e);
    desktopHistoryCache = [...byId.values()].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
    return flushDesktopHistoryNow();
  }
  try {
    const db = await openIdb();
    const tx = db.transaction(HISTORY_STORE, "readwrite");
    const store = tx.objectStore(HISTORY_STORE);
    for (const entry of entries) {
      store.put(entry);
    }
    await idbTxDone(tx);
    return true;
  } catch {
    return false;
  }
}

export async function deleteHistoryEntry(id) {
  return deleteHistoryEntriesBatch([id]);
}

export async function deleteHistoryEntriesBatch(ids) {
  if (getStoreStatus("history").readOnly) return false;
  if (!Array.isArray(ids) || ids.length === 0) return true;
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const drop = new Set(ids);
    desktopHistoryCache = desktopHistoryCache.filter((e) => !drop.has(e.id));
    scheduleDesktopHistoryFlush();
    return true;
  }
  try {
    const db = await openIdb();
    const tx = db.transaction(HISTORY_STORE, "readwrite");
    const store = tx.objectStore(HISTORY_STORE);
    for (const id of ids) {
      store.delete(id);
    }
    await idbTxDone(tx);
    return true;
  } catch {
    return false;
  }
}

export async function replaceAllHistoryEntries(entries) {
  if (getStoreStatus("history").readOnly) return false;
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    desktopHistoryCache = [...entries].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
    return flushDesktopHistoryNow();
  }
  try {
    const db = await openIdb();
    const tx = db.transaction(HISTORY_STORE, "readwrite");
    const store = tx.objectStore(HISTORY_STORE);
    store.clear();
    for (const entry of entries) {
      store.put(entry);
    }
    await idbTxDone(tx);
    return true;
  } catch {
    return false;
  }
}

/* ========================================================================= */
/* SEPARATE NOTES STORE (`notes` IDB object store / `pcalc-store` `notes/`)  */
/* ========================================================================= */

export async function loadNote(id) {
  if (!id) return null;
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const outcome = await invoke("note_load", { id });
      if (outcome && outcome.status === "ok" && typeof outcome.doc === "string") {
        return JSON.parse(outcome.doc);
      }
      if (outcome && outcome.status === "newer") {
        return { _readOnly: true, _status: "newer", schemaVersion: outcome.schemaVersion };
      }
    } catch {
      // ignore
    }
    return null;
  }
  try {
    const db = await openIdb();
    const tx = db.transaction(NOTES_STORE, "readonly");
    const rec = await idbReq(tx.objectStore(NOTES_STORE).get(id));
    if (!rec) return null;
    const check = inspectRawSchemaVersion(rec);
    if (check.status === "newer") {
      return { _readOnly: true, _status: "newer", schemaVersion: check.schemaVersion };
    }
    if (check.status === "corrupt") {
      await writeWebBackup("note_" + id, rec);
      return { _readOnly: true, _status: "corrupt" };
    }
    return check.parsed;
  } catch {
    return null;
  }
}

export async function saveNote(noteDoc) {
  const lim = checkNoteLimits(noteDoc.headline, noteDoc.body);
  if (!lim.ok) {
    return { ok: false, error: lim.code, field: lim.field, message: lim.message };
  }
  const canonical = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: noteDoc.id,
    headline: String(noteDoc.headline ?? ""),
    body: String(noteDoc.body ?? ""),
    updatedAtMs: Number.isFinite(noteDoc.updatedAtMs) ? Math.floor(noteDoc.updatedAtMs) : Date.now(),
  };
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const res = await invoke("note_save", { id: canonical.id, json: JSON.stringify(canonical) });
      if (res && res.ok) return { ok: true, note: canonical };
      return { ok: false, error: res?.error || "write_failed", message: "Failed to save note." };
    } catch {
      return { ok: false, error: "write_failed", message: "Failed to save note." };
    }
  }
  try {
    const existing = await loadNote(canonical.id);
    if (existing && existing._readOnly) {
      return { ok: false, error: "read_only", message: "Note is read-only due to newer or corrupt schema." };
    }
    const db = await openIdb();
    const tx = db.transaction(NOTES_STORE, "readwrite");
    tx.objectStore(NOTES_STORE).put(canonical);
    await idbTxDone(tx);
    return { ok: true, note: canonical };
  } catch {
    return { ok: false, error: "write_failed", message: "Failed to save note to local storage." };
  }
}

export async function deleteNote(id) {
  if (!id) return { ok: true };
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const res = await invoke("note_delete", { id });
      return { ok: Boolean(res && res.ok), error: res?.error || null };
    } catch {
      return { ok: false, error: "delete_failed" };
    }
  }
  try {
    const existing = await loadNote(id);
    if (existing && existing._status === "newer") {
      return { ok: false, error: "read_only" };
    }
    const db = await openIdb();
    const tx = db.transaction(NOTES_STORE, "readwrite");
    tx.objectStore(NOTES_STORE).delete(id);
    await idbTxDone(tx);
    return { ok: true };
  } catch {
    return { ok: false, error: "delete_failed" };
  }
}

export async function listNoteIds() {
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const ids = await invoke("note_list");
      return Array.isArray(ids) ? ids : [];
    } catch {
      return [];
    }
  }
  try {
    const db = await openIdb();
    const tx = db.transaction(NOTES_STORE, "readonly");
    const keys = await idbReq(tx.objectStore(NOTES_STORE).getAllKeys());
    return Array.isArray(keys) ? keys.map(String).sort() : [];
  } catch {
    return [];
  }
}

export async function loadAllNotesMap() {
  const map = new Map();
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const ids = await listNoteIds();
    for (const id of ids) {
      const note = await loadNote(id);
      if (note && !note._readOnly) map.set(id, note);
    }
    return map;
  }
  try {
    const db = await openIdb();
    const tx = db.transaction(NOTES_STORE, "readonly");
    const all = await idbReq(tx.objectStore(NOTES_STORE).getAll());
    for (const rec of all) {
      const check = inspectRawSchemaVersion(rec);
      if (check.status === "ok" && check.parsed.id) {
        map.set(check.parsed.id, check.parsed);
      }
    }
  } catch {
    // ignore
  }
  return map;
}

/* ========================================================================= */
/* CALENDAR HELPERS                                                          */
/* ========================================================================= */

export function extractCalendarSpec(settings) {
  const raw = settings?.dateCalendar || DEFAULT_CALENDAR;
  return {
    weekend: Array.isArray(raw.weekend) && raw.weekend.length > 0 ? raw.weekend : [6, 7],
    preset: raw.preset || "none",
    hijriOffsetDays: Number.isInteger(raw.hijriOffsetDays) ? raw.hijriOffsetDays : 0,
    hijriOverrides: Array.isArray(raw.hijriOverrides) ? raw.hijriOverrides : [],
    excludedHolidays: raw.excludedHolidays || { us: [], uk: [], eg: [] },
    customHolidays: Array.isArray(raw.customHolidays) ? raw.customHolidays : [],
    observedMode: raw.observedMode || "observed",
    schemaVersion: 1,
  };
}

export function formatCalendarSummary(settings) {
  const spec = extractCalendarSpec(settings);
  const names = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun" };
  const sorted = [...spec.weekend].sort((a, b) => a - b);
  let weekendText = "no weekend";
  if (sorted.join(",") === "6,7") weekendText = "Sat/Sun";
  else if (sorted.join(",") === "5,6") weekendText = "Fri/Sat";
  else if (sorted.join(",") === "5") weekendText = "Fri only";
  else if (sorted.length > 0) weekendText = sorted.map((d) => names[d] || "").join("/");

  const presetLabels = {
    none: "no holidays",
    us: "US holidays",
    uk: "UK holidays",
    eg: "Egypt holidays",
  };
  let holText = presetLabels[spec.preset] || "no holidays";
  if (spec.customHolidays.length > 0) {
    holText += " + " + spec.customHolidays.length + " custom";
  }
  return weekendText + " · " + holText;
}

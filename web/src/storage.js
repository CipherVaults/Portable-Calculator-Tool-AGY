/* Portable Calculator Tool — Incremental Local Persistence
 * Desktop: Tauri v2 IPC -> atomic pcalc-store (docs + notes/<id>.json)
 * Web/PWA/Single-File: IndexedDB v2 with separate object stores:
 *   - `docs`            (settings, state, countdowns, history_meta)
 *   - `history_entries` (keyPath: "id" — O(1) incremental put/delete, zero blob re-serialization!)
 *   - `notes`           (keyPath: "id" — separate store up to 6 MiB/note)
 *   - `backups`         (keyPath: "key" — corrupt-doc snapshots before recovery)
 */

import { engineCall, historySnapshot } from "./engine.js";
import { platformCapabilities } from "./platform-capabilities.js";
import { t } from "./i18n.js";
import {
  CURRENT_SCHEMA_VERSION,
  MAX_COUNTDOWNS,
  MAX_HISTORY_PROTECTED,
  MAX_HISTORY_UNPROTECTED,
  byteLengthUtf8,
  checkNoteLimits,
  enforceHistoryCaps,
  fitImportedHistory,
  gaveNoVerdict,
  inspectRawSchemaVersion,
  isProtectedEntry,
  setOwnEntry,
  isExpiredHistoryEntry,
  normalizeRetentionDays,
} from "./storage-core.js";
import { ImportRefusal } from "./import-reasons.js";
import { newerLocalVersion, writeLocalPart } from "./tools/instrument-session.js";
import {
  BACKUPS_STORE,
  DB_NAME,
  DB_VERSION,
  DOCS_STORE,
  HISTORY_COUNTS_KEY,
  HISTORY_META_KEY,
  HISTORY_STORE,
  IMPORT_OPEN_KEY,
  IMPORT_UNDO_KEY,
  NOTES_STORE,
  abortTx,
  canonicalNote,
  commitHistoryRows,
  commitNotes,
  deleteKeys,
  fingerprint,
  idbReq,
  idbTxDone,
  mustRestore,
  readNoteRows,
  jobWasStored,
  readHistoryRows,
  setWriter,
} from "./storage-tx.js";

const LS_PREFIX = "pcalc:v1:";
const LS_MEMORY_BANK_KEY = "pcalc:v1:memoryBank";
const GEO_FIGURE_PREFIX = "pcalc:geometry:figure:";
const MAX_BACKUPS_PER_STEM = 3;
const IMPORT_DONE_KEY = "pcalc:v1:importDone";
const IDB_USED_KEY = "pcalc:v1:indexedDb";
let lastHistoryError = null;
// What the start of this window found out about an unfinished import. See recoverInterruptedImport.
let importState = null;
const importIsOpen = () => importState === "pending" || importState === "unknown";

export function getLastHistoryError() {
  return lastHistoryError;
}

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
  schemaVersion: 2,
  contrast: "high",
  theme: "terminal",
  language: "en",
  digits: "latin",
  miniDefaultMode: "standard",
  historyMode: "auto",
  historyRetentionDays: null,
  focusProfile: "all",
  visibleTools: [],
  sciFinish: "obsidian",
  historyDock: "auto",
  tactileKeys: true,
  dateCalendar: {
    ...DEFAULT_CALENDAR,
    firstDayOfWeek: "monday",
  },
  cardLayouts: {
    date: { order: ["countdown", "between", "add", "business", "age", "info"], collapsed: [] },
    percent: { order: ["change", "percent", "what", "discount", "base", "markup", "tax", "tip"], collapsed: [] },
  },
});

// Write the new instrument preference only into a fresh settings record.
// A record from an older installation can still carry the two-color field.
const FIRST_RUN_SETTINGS = Object.freeze({
  ...DEFAULT_SETTINGS,
  cardLayouts: { ...DEFAULT_SETTINGS.cardLayouts, scientific: { finish: "obsidian" } },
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
      // The browser can close the connection itself, for example after a disk error.
      db.onclose = () => { cachedDbPromise = null; };
      try {
        if (window.localStorage.getItem(IDB_USED_KEY) === null) window.localStorage.setItem(IDB_USED_KEY, "1");
      } catch { /* Only a hint for openDocs. */ }
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error("IndexedDB open failed"));
    };
  });
  return cachedDbPromise;
}

// localStorage stands in only for a browser that has never opened IndexedDB.
// Once the documents live there, a failed open means they cannot be read right
// now. It throws, so nobody mistakes that for an empty store.
async function openDocs() {
  try {
    return await openIdb();
  } catch (err) {
    let used = false;
    try {
      used = window.localStorage.getItem(IDB_USED_KEY) !== null;
    } catch { /* Neither storage works. */ }
    if (used) throw err;
    return null;
  }
}

// Preserve any namespaced Mini documents alongside shared history. Copy
// their original IDB values in the same transaction as the source read.
export async function readLegacyMiniDocs(preserve = false) {
  const db = await openIdb();
  const tx = db.transaction(preserve ? [DOCS_STORE, BACKUPS_STORE] : [DOCS_STORE],
    preserve ? "readwrite" : "readonly");
  const done = idbTxDone(tx);
  try {
    const docs = tx.objectStore(DOCS_STORE);
    const keys = (await idbReq(docs.getAllKeys())).filter(key =>
      typeof key === "string" && /^pcalc:(?:mini(?:-|$)|instrument:mini(?:-|:|$))/.test(key)).sort();
    const entries = Object.fromEntries(await Promise.all(keys.map(async key => [key, await idbReq(docs.get(key))])));
    if (keys.length && preserve) {
      const backups = tx.objectStore(BACKUPS_STORE);
      const key = "preserved-mini:docs";
      if (await idbReq(backups.getKey(key)) === undefined) backups.add({ key, entries });
    }
    return Object.fromEntries(Object.entries(entries).map(([key, value]) => {
      try { return [key, typeof value === "string" ? value : JSON.stringify(value)]; }
      catch { return [key, null]; }
    }));
  } finally {
    await done;
  }
}

// Reads prefer IndexedDB, so a copy written to localStorage after a failed
// IndexedDB write would never be seen again, though reported as saved.
async function idbDocsGet(name) {
  const db = await openDocs();
  if (!db) {
    try {
      return window.localStorage.getItem(LS_PREFIX + name);
    } catch {
      return null;
    }
  }
  const tx = db.transaction(DOCS_STORE, "readonly");
  return (await idbReq(tx.objectStore(DOCS_STORE).get(name))) ?? null;
}

async function idbDocsWrite(change, fallback) {
  try {
    const db = await openDocs();
    if (!db) {
      fallback(window.localStorage);
      return true;
    }
    const tx = db.transaction(DOCS_STORE, "readwrite");
    change(tx.objectStore(DOCS_STORE));
    await idbTxDone(tx);
    return true;
  } catch {
    return false;
  }
}

function idbDocsSet(name, json) {
  return idbDocsWrite((docs) => docs.put(json, name), (local) => local.setItem(LS_PREFIX + name, json));
}

function idbDocsDelete(name) {
  return idbDocsWrite((docs) => docs.delete(name), (local) => local.removeItem(LS_PREFIX + name));
}

// Adds a safety copy inside the caller's transaction, so the copy and whatever
// it protects against either both happen or neither does.
async function putWebBackup(store, stem, payload) {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const now = Date.now();
  const all = await idbReq(store.getAll());
  const sameStem = all
    .filter((b) => b && b.stem === stem)
    .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
  // Deduplicate identical corrupt payload
  const dup = sameStem.find((b) => b.raw === raw);
  if (dup) return dup.key;
  // Two different copies in the same millisecond must not replace each other.
  let key = stem + "." + now + ".bak";
  for (let n = 1; all.some((b) => b.key === key); n++) key = stem + "." + now + "-" + n + ".bak";
  store.put({ key, stem, createdAtMs: now, raw });
  // Prune strictly older backups, never pruning the newly created one (FI-05)
  let toRemove = sameStem.length + 1 - MAX_BACKUPS_PER_STEM;
  for (const old of sameStem) {
    if (toRemove <= 0) break;
    store.delete(old.key);
    toRemove -= 1;
  }
  return key;
}

async function writeWebBackup(stem, rawPayload) {
  let tx;
  try {
    const db = await openIdb();
    tx = db.transaction(BACKUPS_STORE, "readwrite");
    const done = idbTxDone(tx);
    const [key] = await Promise.all([putWebBackup(tx.objectStore(BACKUPS_STORE), stem, rawPayload), done]);
    return key;
  } catch {
    abortTx(tx);
    return null;
  }
}

export async function listCorruptBackups() {
  try {
    const db = await openIdb();
    const tx = db.transaction(BACKUPS_STORE, "readonly");
    const records = await idbReq(tx.objectStore(BACKUPS_STORE).getAll());
    return records.filter(record => record.key !== "preserved-mini:docs" && record.key !== IMPORT_UNDO_KEY);
  } catch {
    return [];
  }
}

async function checkStored(op, doc) {
  const result = await engineCall(op, doc);
  if (gaveNoVerdict(result)) throw new Error("The engine did not check the stored data.");
  return result;
}

export async function loadDoc(name, fallback) {
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    try {
      const outcome = await invoke("store_load", { name });
      if (outcome) {
        if (outcome.status === "ok" && typeof outcome.doc === "string") {
          setStoreStatus(name, { status: "ok", readOnly: false, schemaVersion: outcome.schemaVersion });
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

  let raw;
  try {
    raw = await idbDocsGet(name);
  } catch {
    // A failed read is not an empty store. Never let defaults replace it.
    setStoreStatus(name, { status: "unreadable", readOnly: true });
    return structuredClone(fallback);
  }
  if (raw === null || raw === undefined) {
    setStoreStatus(name, { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
    return structuredClone(fallback);
  }

  const check = inspectRawSchemaVersion(raw, name);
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
  if (name === "settings" && check.status === "ok") {
    try {
      const valid = await checkStored("settings.validate", check.parsed);
      if (valid.ok !== "true") check.status = "corrupt";
    } catch {
      setStoreStatus(name, { status: "unreadable", readOnly: true });
      return structuredClone(fallback);
    }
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

  setStoreStatus(name, { status: "ok", readOnly: false, schemaVersion: check.schemaVersion });
  return check.parsed;
}

// Each window submits only fields it edited. Compare canonical native bytes or the exact
// IndexedDB record before replacing it, so a concurrent Mini resize survives a Settings edit.
let settingsWrites = Promise.resolve();
let legacyContrast = "high";

async function compareSettings(expected, next, invoke, db) {
  const json = JSON.stringify(next);
  if (invoke) {
    const saved = await invoke("store_save_if", { name: "settings", expected, json });
    return saved?.ok ? "ok" : saved?.error;
  }
  if (!db) {
    if (window.localStorage.getItem(LS_PREFIX + "settings") !== expected) return "conflict";
    window.localStorage.setItem(LS_PREFIX + "settings", json);
    return "ok";
  }
  const tx = db.transaction(DOCS_STORE, "readwrite");
  const docs = tx.objectStore(DOCS_STORE);
  const write = async () => {
    const current = await idbReq(docs.get("settings"));
    const matches = JSON.stringify(current ?? null) === JSON.stringify(expected);
    if (matches) docs.put(json, "settings");
    return matches ? "ok" : "conflict";
  };
  // Wait for both together. A refused write also ends the transaction, and
  // that second failure needs a listener too.
  const [result] = await Promise.all([write(), idbTxDone(tx)]);
  return result;
}

async function commitSettings(fields, { migrate = false, replace = false } = {}) {
  // One failed read may have passed. The commit below reads and checks again.
  const status = getStoreStatus("settings");
  if (status.readOnly && status.status !== "unreadable") return null;
  const invoke = getStorageTauriInvoke();
  const db = invoke ? null : await openDocs();
  async function commit() {
    for (let attempt = 0; attempt < 8; attempt++) {
      let expected;
      if (invoke) {
        const loaded = await invoke("store_load", { name: "settings" });
        if (!["empty", "ok"].includes(loaded?.status)) return null;
        expected = loaded.doc ?? null;
      } else if (db) {
        const tx = db.transaction(DOCS_STORE, "readonly");
        expected = (await idbReq(tx.objectStore(DOCS_STORE).get("settings"))) ?? null;
      } else {
        expected = window.localStorage.getItem(LS_PREFIX + "settings");
      }
      const current = typeof expected === "string" ? JSON.parse(expected) : expected;
      if (current !== null && !invoke) {
        if (inspectRawSchemaVersion(current, "settings").status !== "ok") return null;
        if ((await engineCall("settings.validate", current)).ok !== "true") return null;
      }
      if (migrate && current?.schemaVersion === 2) return current;
      const base = current || FIRST_RUN_SETTINGS;
      const next = replace ? { ...fields } : { ...base };
      if (!replace) {
        // Rerun field edits against the current document after a conflict. In
        // particular, calendar and layout edits must see the other window's work.
        if (base.schemaVersion === 1) {
          next.schemaVersion = 2;
          next.contrast = legacyContrast;
        }
        for (const [key, edit] of Object.entries(fields)) {
          next[key] = typeof edit === "function"
            ? edit(structuredClone(base[key] ?? DEFAULT_SETTINGS[key]))
            : edit;
        }
        if (typeof fields.dateCalendar === "function") {
          const calendar = await engineCall("date.validate_calendar", { calendar: extractCalendarSpec(next) });
          if (calendar.ok !== "true") return null;
        }
      }
      const valid = await engineCall("settings.validate", next);
      if (valid.ok !== "true") return null;
      const result = await compareSettings(expected, next, invoke, db);
      if (result === "ok") {
        setStoreStatus("settings", { status: "ok", schemaVersion: next.schemaVersion });
        return next;
      }
      if (result !== "conflict") return null;
    }
    return null;
  }
  // Single-file browsers without IndexedDB use the same serialized fallback across tabs.
  if (!invoke && !db && typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("pcalc-settings-write", commit);
  }
  return commit();
}

export async function initializePortableSettings(mirror) {
  legacyContrast = mirror || "high";
  let doc = await loadDoc("settings", DEFAULT_SETTINGS);
  const status = getStoreStatus("settings");
  if (!status.readOnly && (status.status === "empty" || doc.schemaVersion === 1)) {
    const fields = { schemaVersion: 2, contrast: legacyContrast };
    const upgraded = await commitSettings(fields, { migrate: true }).catch(() => null);
    if (upgraded) doc = upgraded;
    else {
      bySettingsSaveResult(false);
      // Keep the legacy document eligible for a later retry.
      return { ...doc, ...fields };
    }
  }
  return doc;
}

function bySettingsSaveResult(saved, source = null) {
  const notice = typeof document === "undefined" ? null : document.getElementById("settingsSaveError");
  if (!notice) return;
  if (!saved) notice.dispatchEvent(new CustomEvent("settings-write-failed", { detail: source }));
  notice.hidden = saved;
}

export function saveSettings(edits, { replace = false } = {}) {
  const fields = Object.fromEntries(Object.entries(edits).map(([key, edit]) =>
    [key, typeof edit === "function" ? edit : structuredClone(edit)]));
  // A different control may have focus by the time a queued write finishes.
  const source = typeof document === "undefined" ? null : document.activeElement;
  const write = async () => {
    const saved = await commitSettings(fields, { replace }).catch(() => null);
    bySettingsSaveResult(Boolean(saved), source);
    if (saved && getStorageTauriInvoke() && platformCapabilities().miniWindows === "available") {
      try {
        window.localStorage.setItem("pcalc:mini-default", saved.miniDefaultMode === "scientific" ? "scientific" : "standard");
      } catch { /* Already durable. */ }
    }
    return saved;
  };
  settingsWrites = settingsWrites.then(write, write);
  return settingsWrites;
}

export async function saveDoc(name, doc, { replace = false } = {}) {
  if (name === "settings") return Boolean(await saveSettings(doc, { replace }));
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
  try {
    return await clearCorrupt(name);
  } catch {
    return { ok: false, error: "clear_failed" };
  }
}

// Returns null when another window changed the rows meanwhile, to try again.
async function clearWebHistory(backup) {
  const db = await openIdb();
  const before = await idbReq(db.transaction(HISTORY_STORE, "readonly").objectStore(HISTORY_STORE).getAll());
  const checked = await canonicalHistoryRows(before);
  if (checked.future) return { ok: false, error: "read_only" };
  // Every step below shares one transaction. If the safety copy cannot be
  // stored, for example because storage is full, nothing is cleared.
  const tx = db.transaction([HISTORY_STORE, DOCS_STORE, BACKUPS_STORE], "readwrite");
  const rows = tx.objectStore(HISTORY_STORE);
  const docs = tx.objectStore(DOCS_STORE);
  const backups = tx.objectStore(BACKUPS_STORE);
  const clear = async () => {
    const [metaRaw, legacy, live] = await Promise.all([
      idbReq(docs.get(HISTORY_META_KEY)), idbReq(docs.get("history")), idbReq(rows.getAll()),
    ]);
    const newer = (raw) => raw != null && inspectRawSchemaVersion(raw).status === "newer";
    if (newer(metaRaw) || newer(legacy)) return { ok: false, error: "read_only" };
    if (JSON.stringify(live) !== JSON.stringify(before)) return null;
    let copy = backup;
    if (legacy != null) {
      copy = await putWebBackup(backups, "history", legacy);
      docs.delete("history");
    }
    // FI-13: valid rows stay when only another record was damaged, or when
    // another window has repaired them.
    if (checked.corrupt) {
      copy = await putWebBackup(backups, "history", live);
      rows.clear();
      docs.put({ total: 0, protected: 0 }, HISTORY_COUNTS_KEY);
    }
    docs.put(JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION }), HISTORY_META_KEY);
    return { ok: true, backup: copy };
  };
  try {
    const [result] = await Promise.all([clear(), idbTxDone(tx)]);
    // The caller loads the store again, which finds the rows that were kept.
    if (result?.ok) setStoreStatus("history", { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
    return result;
  } catch {
    abortTx(tx);
    return { ok: false, error: "clear_failed" };
  }
}

async function clearCorrupt(name) {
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
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await clearWebHistory(st.backup);
      if (result) return result;
    }
    return { ok: false, error: "clear_failed" };
  }

  const raw = await idbDocsGet(name);
  if (raw !== null) {
    const check = inspectRawSchemaVersion(raw, name);
    if (check.status === "newer") return { ok: false, error: "read_only" };
    if (check.status === "ok" && name === "settings") {
      const valid = await checkStored("settings.validate", check.parsed);
      if (valid.ok === "true") {
        setStoreStatus(name, { status: "ok", readOnly: false, schemaVersion: check.schemaVersion });
        return { ok: true, recovered: true };
      }
    }
    const bak = await writeWebBackup(name, raw);
    if (!bak) return { ok: false, error: "backup_failed" };
    if (!await idbDocsDelete(name)) return { ok: false, error: "clear_failed" };
  }
  setStoreStatus(name, { status: "empty", readOnly: false, schemaVersion: CURRENT_SCHEMA_VERSION });
  return { ok: true, backup: st.backup };
}

/* ========================================================================= */
/* INCREMENTAL HISTORY STORE (O(1) per entry in IndexedDB `history_entries`) */
/* ========================================================================= */

// Keys used in incremental IndexedDB rows. Older snapshot properties and
// unrecognized fields both go to the Rust schema validator, which alone knows
// which historical names are valid.
const browserHistoryKeys = new Set([
  "id", "tool", "calculator", "expression", "result", "timestampMs", "pinned", "mark",
  "savedBy", "surface", "parentId", "note", "ref", "inputs", "instrumentState", "schemaVersion",
]);
function needsHistoryMigration(row) {
  return row && typeof row === "object" && Object.keys(row).some((key) => !browserHistoryKeys.has(key));
}

async function canonicalHistoryRows(rows) {
  const converted = new Map();
  let corrupt = false;
  for (const row of rows) {
    const future = Math.max(row?.schemaVersion || 0, historySnapshot(row)?.version || 0);
    if (future > CURRENT_SCHEMA_VERSION) return { future };
    if (!needsHistoryMigration(row)) {
      if (!isStructurallyValidHistoryRecord(row)) corrupt = true;
      continue;
    }
    const {schemaVersion, ...wire} = row;
    const valid = await checkStored("history.validate_entry", wire);
    if (valid.ok !== "true") {
      // Document validation checks newer snapshot versions before shape or size
      // validation. A future profile must never be backed up or cleared.
      const checked = await checkStored("history.validate_doc", {schemaVersion: 1, entries: [wire]});
      if (checked.error?.code === "newer_schema") {
        const futureVersion = Math.max(2, ...Object.values(wire).map((v) => Number(v?.version) || 0));
        return { future: futureVersion };
      }
      corrupt = true;
      continue;
    }
    const current = valid.result;
    if (schemaVersion !== undefined) current.schemaVersion = schemaVersion;
    converted.set(row.id, { original: row, current });
  }
  return corrupt ? { corrupt: true } : { converted };
}

function newerHistory(version) {
  setStoreStatus("history", {
    status: "newer", readOnly: true, schemaVersion: version,
    message: "History contains records from schemaVersion " + version + ".",
  });
  return { entries: [], status: getStoreStatus("history") };
}

function isStructurallyValidHistoryRecord(rec) {
  const snapshot = historySnapshot(rec);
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
    Number.isFinite(rec.timestampMs) &&
    (snapshot == null || (
      typeof snapshot === "object" && !Array.isArray(snapshot) &&
      Object.keys(snapshot).every((key) => ["version","mode","settings","inputs","result","steps"].includes(key)) &&
      snapshot.settings && Object.keys(snapshot.settings).every((key) => ["angleUnit","numberFormat","complexMode","resultFormat"].includes(key)) &&
      ["scientific", "graphing"].includes(rec.tool) &&
      snapshot.version === 1 &&
      ["runmat", "graph", "table", "equation", "matrix", "vector", "stats"].includes(snapshot.mode) &&
      ["deg", "rad", "grad"].includes(snapshot.settings?.angleUnit) &&
      ["NORM", "FIX", "SCI", "ENG"].includes(snapshot.settings?.numberFormat) &&
      ["real", "rect", "polar"].includes(snapshot.settings?.complexMode) &&
      ["auto", "exact", "mixed", "decimal", "eng", "sci", "improper", "dms"].includes(snapshot.settings?.resultFormat) &&
      snapshot.inputs && typeof snapshot.inputs === "object" && !Array.isArray(snapshot.inputs) &&
      typeof snapshot.result === "string" &&
      Array.isArray(snapshot.steps) && snapshot.steps.every((step) => typeof step === "string") &&
      byteLengthUtf8(JSON.stringify(snapshot)) <= 48 * 1024
    ))
  );
}

// Mini and Main can save at the same time. Apply each row-level change to the
// latest canonical document and let the native lock compare the exact snapshot.
async function mutateDesktopHistory(invoke, edit, uncapped = false) {
  lastHistoryError = null;
  async function compareAndSave() {
    for (let attempt = 0; attempt <= 50; attempt++) {
      const snapshot = await invoke("store_load", { name: "history" });
      if (snapshot.status !== "ok" && snapshot.status !== "empty") {
        setStoreStatus("history", snapshot);
        return false;
      }
      const expected = snapshot.doc ?? null;
      const current = expected === null ? [] : JSON.parse(expected).entries;
      const prevProtected = current.reduce((n, row) => n + Number(isProtectedEntry(row)), 0);
      const nextRaw = await edit(current);
      let capped = uncapped ? { kept: nextRaw } : enforceHistoryCaps(nextRaw);
      // Read after the snapshot above, so a row of an unfinished import never comes without its mark.
      if (capped.evictedIds?.length) capped = await capBesideImport(nextRaw, capped);
      if (capped.protectedCapExceeded && capped.protectedCount > prevProtected) {
        lastHistoryError = "protected_cap_reached";
        return false;
      }
      const json = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, entries: capped.kept });
      const result = await invoke("store_save_if", { name: "history", expected, json });
      if (result.ok) return true;
      if (result.error !== "conflict") {
        lastHistoryError = result.error || "write_failed";
        return false;
      }
    }
    lastHistoryError = "conflict";
    return false;
  }
  try {
    if (navigator.locks) return await navigator.locks.request("pcalc-desktop-history", compareAndSave);
    return await compareAndSave();
  } catch {
    lastHistoryError = "write_failed";
    return false;
  }
}

export async function loadHistoryEntries() {
  try {
    return await readHistoryEntries();
  } catch {
    setStoreStatus("history", { status: "unreadable", readOnly: true });
    return { entries: [], status: getStoreStatus("history") };
  }
}

async function readHistoryEntries() {
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const doc = await loadDoc("history", DEFAULT_HISTORY);
    const st = getStoreStatus("history");
    const entries = Array.isArray(doc.entries) ? [...doc.entries] : [];
    entries.sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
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
    const checked = lv.status === "ok" && Array.isArray(lv.parsed.entries)
      ? await canonicalHistoryRows(lv.parsed.entries) : { corrupt: true };
    if (checked.future) return newerHistory(checked.future);
    if (checked.corrupt) {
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
      const docs = tx.objectStore(DOCS_STORE);
      const live = await idbReq(docs.get("history"));
      if (JSON.stringify(live) === JSON.stringify(legacyRaw)) {
        const existing = await Promise.all(lv.parsed.entries.map((row) => idbReq(hs.get(row.id))));
        const conflict = existing.some((current, i) => {
          if (!current) return false;
          const row = lv.parsed.entries[i];
          const persisted = JSON.stringify(current);
          return persisted !== JSON.stringify(row) && persisted !== JSON.stringify(checked.converted.get(row.id)?.current);
        });
        if (conflict) {
          await idbTxDone(tx);
          setStoreStatus("history", {status: "conflict", readOnly: true,
            message: "Two history stores contain the same record. Both originals are preserved."});
          return { entries: [], status: getStoreStatus("history") };
        }
        lv.parsed.entries.forEach((row, i) => {
          if (!existing[i]) hs.add(checked.converted.get(row.id)?.current ?? row);
        });
        docs.delete("history");
        docs.put(JSON.stringify({schemaVersion: CURRENT_SCHEMA_VERSION}), HISTORY_META_KEY);
      }
      await idbTxDone(tx);
    } catch {
      // ignore fallback below
    }
  }

  // 3. Load incremental records from `history_entries`
  try {
    const db = await openIdb();
    // Rust validation may await a worker, which would close an IndexedDB
    // transaction. Re-read under the write lock and compare any converted
    // rows so a concurrent Mini edit cannot be overwritten.
    let migrated = new Map();
    let tx, docs, rows, counts;
    for (;;) {
      tx = db.transaction([HISTORY_STORE, DOCS_STORE], "readwrite");
      docs = tx.objectStore(DOCS_STORE);
      const hs = tx.objectStore(HISTORY_STORE);
      [rows, counts] = await Promise.all([idbReq(hs.getAll()), idbReq(docs.get(HISTORY_COUNTS_KEY))]);
      const pending = rows.filter(needsHistoryMigration);
      const ready = pending.every((r) => {
        const candidate = migrated.get(r.id);
        return candidate && JSON.stringify(candidate.original) === JSON.stringify(r);
      });
      if (ready) {
        const canonical = rows.map((row) => needsHistoryMigration(row) ? migrated.get(row.id).current : row);
        const future = canonical.reduce((v,row) => Math.max(v, row?.schemaVersion || 0, historySnapshot(row)?.version || 0), 0);
        if (future > CURRENT_SCHEMA_VERSION) return newerHistory(future);
        if (canonical.every(isStructurallyValidHistoryRecord)) {
          for (const r of pending) hs.put(migrated.get(r.id).current);
          rows = canonical;
          break;
        }
      }
      await idbTxDone(tx);
      const checked = await canonicalHistoryRows(rows);
      if (checked.future) return newerHistory(checked.future);
      if (checked.corrupt) {
        const bak = await writeWebBackup("history", JSON.stringify(rows));
        setStoreStatus("history", {status: "corrupt", readOnly: true, backup: bak,
          message: "History store contains a corrupt record; read-only protection active."});
        return { entries: [], status: getStoreStatus("history") };
      }
      migrated = checked.converted;
    }
    const protectedCount = rows.reduce((n, row) => n + Number(isProtectedEntry(row)), 0);
    if (counts?.total !== rows.length || counts.protected !== protectedCount) {
      docs.put({ total: rows.length, protected: protectedCount }, HISTORY_COUNTS_KEY);
    }
    await idbTxDone(tx);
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
    setStoreStatus("history", { status: "unreadable", readOnly: true });
    return { entries: [], status: getStoreStatus("history") };
  }
}

// Inside the transaction that deletes rows: their notes go too. A note that cannot be used stops all of it.
async function removeRowNotes(tx, { changes, oldRows }, removed) {
  const notesStore = tx.objectStore(NOTES_STORE);
  const gone = oldRows.filter((row) => row && changes.get(row.id) === null).map((row) => row.id);
  const records = await readNoteRows(notesStore, gone);
  for (const id of gone) {
    if (!records.has(id)) continue;
    const checked = inspectRawSchemaVersion(records.get(id));
    if (checked.status !== "ok") return "note_read_only";
    removed.set(id, checked.parsed);
  }
  await deleteKeys(notesStore, [...records.keys()]);
  return null;
}

// Inside the transaction that undoes a delete: see `restore` of mutateWebHistory.
async function fitRestoredRows(tx, { changes, counts }, entries, restore) {
  const notesStore = tx.objectStore(NOTES_STORE);
  const store = tx.objectStore(HISTORY_STORE);
  const ids = entries.map((entry) => entry.id);
  const [rowsNow, noteRows] = await Promise.all([readHistoryRows(store, ids), readNoteRows(notesStore, ids)]);
  const notesNow = ids.map((id) => noteRows.get(id));
  const missing = [];
  for (let i = 0; i < ids.length; i++) {
    if (rowsNow[i] != null) {
      changes.delete(ids[i]);
      continue;
    }
    if (notesNow[i] != null) {
      const checked = inspectRawSchemaVersion(notesNow[i]);
      if (checked.status === "ok") changes.set(ids[i], { ...changes.get(ids[i]), note: noteLink(checked.parsed) });
    }
    missing.push(i);
  }
  // Only as many rows as fit in the free places, counted here in the write; nothing is evicted.
  const stored = counts ?? { total: 0, protected: 0 };
  const fit = fitInFreePlaces(missing.map((i) => changes.get(ids[i])), stored.total - stored.protected, stored.protected);
  for (const i of missing) {
    if (!fit.has(ids[i])) {
      changes.delete(ids[i]);
      restore.left.push(ids[i]);
      continue;
    }
    if (notesNow[i] == null && restore.notes.has(ids[i])) notesStore.put(restore.notes.get(ids[i]));
    restore.restored.push(ids[i]);
  }
  return null;
}

// The transaction itself is commitHistoryRows in storage-tx.js. A large part of an import, or of
// its undo, goes to the storage worker while one is open. It never takes an edit that needs
// the page inside the transaction. That is each of note, deleteIf, removeNotes and restore.
// removeNotes, when given (a Map), also deletes the note of each row this write deletes, in the
// same transaction, and records each removed note there by row id. A note in a newer format or
// damaged stops the whole write (lastHistoryError "note_read_only").
// restore, when given ({ notes: Map, restored: [] }), is Undo of a delete: an entry in `entries`
// that is stored again (an import) stays as it is, with its note; a missing row comes back, and
// points to a note stored meanwhile under its id instead of writing its own copy over it; the
// copy in restore.notes is written only where no note is stored. Ids put back go in
// restore.restored. All in the same transaction.
// importedNotes, when given, are notes saved just before for these entries. One that is gone by
// now, deleted in another window with the old row, is stored again with its new row.
async function mutateWebHistory(entries, deletedIds, evictedIds = [], patchExisting = false, note = null, uncapped = false, deleteIf = null, removeNotes = null, restore = null, importedNotes = null) {
  lastHistoryError = null;
  const change = { entries, deletedIds, uncapped, importedNotes };
  let result;
  try {
    const inPage = patchExisting || note || deleteIf || removeNotes || restore || entries.length + deletedIds.length <= WORKER_MINIMUM;
    result = !inPage && await storeInWorker({ history: change }, uncapped);
    result ||= await commitHistoryRows(await openIdb(), change, {
      patchExisting,
      needsMigration: needsHistoryMigration,
      deleteIf,
      withinMs: pageLimit(),
      largePageWrite: entries.length > WORKER_MINIMUM,
      openPlaces: (mark) => openImport(mark)?.places ?? 0,
      withNotes: (removeNotes || restore) && (async (tx, found) =>
        (removeNotes && await removeRowNotes(tx, found, removeNotes)) || (restore && await fitRestoredRows(tx, found, entries, restore)) || null),
      note: note && {
        read: (tx) => checkNoteSnapshot(tx, note),
        refuse: (row, failure, meta) => {
          if (failure) note.error = failure;
          else if (!row) note.error = "conflict";
          else if ((meta != null && inspectRawSchemaVersion(meta).status !== "ok") ||
              row.schemaVersion > CURRENT_SCHEMA_VERSION || historySnapshot(row)?.version > CURRENT_SCHEMA_VERSION)
            note.error = "read_only";
          return Boolean(note.error);
        },
        write: (tx) => applyNote(tx.objectStore(NOTES_STORE), note),
      },
    });
    if (result.error === "old_format") {
      const refreshed = await loadHistoryEntries();
      return !refreshed.status.readOnly && mutateWebHistory(entries, deletedIds, evictedIds, true, note);
    }
  } catch {
    result = { ok: false, error: "write_failed", evictedIds: [] };
  }
  lastHistoryError = result.error;
  evictedIds.push(...result.evictedIds);
  return result.ok;
}

export async function putHistoryEntry(entry, evictedIds) {
  return putHistoryEntriesBatch([entry], evictedIds);
}

// Follow a web Mini's change notification with a fresh read of just the affected keys.
export async function readChangedHistory(ids) {
  const db = await openIdb();
  const store = db.transaction(HISTORY_STORE).objectStore(HISTORY_STORE);
  // In the order of `ids`. After a large import that was cut off, a read per row can take half a minute.
  const rows = (await readHistoryRows(store, ids)).filter(Boolean);
  const checked = await canonicalHistoryRows(rows);
  if (!checked.converted) throw new Error("History needs a full reload");
  return rows.map((row) => checked.converted.get(row.id)?.current ?? row);
}

// A pin or note link edits only that field, even when another Mini edited the same row.
export async function patchHistoryEntry(id, fields) {
  if (getStoreStatus("history").readOnly) return false;
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    return mutateDesktopHistory(invoke, (current) =>
      current.map((row) => row.id === id ? { ...row, ...fields } : row));
  }
  return mutateWebHistory([{ id, ...fields }], [], [], true);
}

// `importedNotes`: the notes that an import has just saved for these entries.
export async function putHistoryEntriesBatch(entries, evictedIds, importedNotes = null) {
  if (getStoreStatus("history").readOnly) return false;
  if (!Array.isArray(entries) || entries.length === 0) return true;
  if (entries.some(needsHistoryMigration)) {
    const checked = await canonicalHistoryRows(entries);
    if (!checked.converted) return false;
    entries = entries.map((row) => checked.converted.get(row.id)?.current ?? row);
  }
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    return mutateDesktopHistory(invoke, (current) => {
      const byId = new Map(current.map((e) => [e.id, e]));
      for (const entry of entries) byId.set(entry.id, entry);
      return [...byId.values()];
    });
  }
  return mutateWebHistory(entries, [], evictedIds, false, null, false, null, null, null, importedNotes);
}

// Undo of an import. The rows fitted before it, so the limits do not apply.
async function restoreHistory(items) {
  if (items.length === 0) return true;
  const wanted = (find) => items.filter(([id, old, imported]) => mustRestore(find(id), old, imported));
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    let changes = true;
    const load = await invoke("store_load", { name: "history" });
    if (load.status === "ok" || load.status === "empty") {
      const rows = load.status === "ok" ? JSON.parse(load.doc).entries : [];
      const now = new Map(rows.map((row) => [row.id, row]));
      changes = wanted((id) => now.get(id)).length > 0;
    }
    return !changes || mutateDesktopHistory(invoke, (current) => {
      const byId = new Map(current.map((row) => [row.id, row]));
      for (const [id, old] of wanted((key) => byId.get(key))) {
        if (old) byId.set(id, old);
        else byId.delete(id);
      }
      return [...byId.values()];
    }, true);
  }
  const now = new Map((await readChangedHistory(items.map(([id]) => id))).map((row) => [row.id, row]));
  const changes = wanted((id) => now.get(id));
  if (changes.length === 0) return true;
  return mutateWebHistory(changes.map(([, old]) => old).filter(Boolean),
    changes.filter(([, old]) => !old).map(([id]) => id), [], false, null, true);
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
    return mutateDesktopHistory(invoke, (current) => current.filter((e) => !drop.has(e.id)));
  }
  return mutateWebHistory([], ids);
}

// Clear and single delete from the History list. Each row is checked against the stored row in
// the write itself (the IndexedDB transaction, or every native compare-and-save attempt): with
// keepPinned, a row that is pinned by then stays. The notes of the rows deleted go too, and the
// result holds exactly what was removed, for Undo: { ok, rows, notes }. In a browser the notes
// are read and deleted in the same transaction as their rows. On the desktop it all happens
// under the note editor's lock (pcalc-note-edit, taken before the history lock, as
// writeDesktopNote does): the stored note is read, the row deleted, then the note deleted. A
// note that cannot be read stops the whole delete (lastHistoryError "note_read_only"); a note
// that could not be deleted stays and is left out of `notes`. Without that lock the desktop
// leaves the notes in place.
export async function deleteHistoryRowsChecked(ids, { keepPinned = false } = {}) {
  if (getStoreStatus("history").readOnly) return { ok: false, rows: [], notes: [] };
  if (!Array.isArray(ids) || ids.length === 0) return { ok: true, rows: [], notes: [] };
  const drop = new Set(ids);
  const goes = (row) => drop.has(row.id) && !(keepPinned && row.pinned);
  let rows = [];
  // Rows of a delete whose save answer was lost and could not be read back: they may or may not be
  // gone. Undo is offered for them; no note is touched and nothing is sent again.
  let unconfirmedRows = [];
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const deleteRows = async () => {
      let unknown = false;
      const ok = await mutateDesktopHistory(confirmedSaves(invoke, () => { unknown = true; }), (current) => {
        rows = current.filter(goes);
        return current.filter((row) => !goes(row));
      });
      if (ok) return true;
      if (unknown) {
        // The save may have happened: the rows that storage no longer holds are deleted.
        const now = await storedHistoryIds(invoke);
        if (now) {
          rows = rows.filter((row) => !now.has(row.id));
          if (rows.length > 0) {
            lastHistoryError = null;
            return true;
          }
        } else {
          lastHistoryError = "unconfirmed";
          unconfirmedRows = rows;
        }
      }
      rows = [];
      return false;
    };
    if (!navigator.locks) return { ok: await deleteRows(), rows, notes: [], unconfirmedRows };
    return navigator.locks.request("pcalc-note-edit", async () => {
      // Editors wait for this lock, so the notes read here are the ones this delete removes.
      let noted = [];
      try {
        const snapshot = await invoke("store_load", { name: "history" });
        if (snapshot?.status === "ok") noted = JSON.parse(snapshot.doc).entries.filter((row) => goes(row) && row.note).map((row) => row.id);
      } catch {
        // The delete below reads History again and fails the same way.
      }
      for (const id of noted) {
        if ((await loadNote(id, true))?._readOnly) {
          lastHistoryError = "note_read_only";
          return { ok: false, rows: [], notes: [] };
        }
      }
      const ok = await deleteRows();
      const notes = [];
      for (const row of rows) {
        if (!row.note && !noted.includes(row.id)) continue;
        const current = await loadNote(row.id, true);
        if (!current || current._readOnly) continue;
        // Removed only if it is still exactly the note read above (compared in the native store).
        const removal = await deleteNoteIf(current);
        if (removal.ok) {
          notes.push(current);
          continue;
        }
        // A certain answer: a newer note (conflict) or one that can't be changed (read_only) stays,
        // and Undo leaves it alone.
        if (removal.error === "conflict" || removal.error === "read_only") continue;
        // No answer or an unknown one: read the note again, once; never send the removal again. Gone: Undo gets the copy. Still there:
        // it stays and Undo leaves it. Can't tell: Undo keeps the copy, marked, and writes it only
        // where a finished read finds no note.
        const after = await loadNote(row.id, true);
        if (after === null) notes.push(current);
        else if (after?._status === "unreadable") notes.push({ ...current, _unconfirmed: true });
      }
      return { ok, rows, notes, unconfirmedRows };
    });
  }
  const removed = new Map();
  const ok = await mutateWebHistory([], [...drop], [], false, null, false, (row) => {
    if (!goes(row)) return false;
    rows.push(row);
    return true;
  }, removed);
  return { ok, rows: ok ? rows : [], notes: ok ? [...removed.values()] : [] };
}

// For a delete or an Undo on the desktop: a store_save_if whose answer is lost or unknown is not
// sent again (the compare-and-save loop stops), and the caller reads History back instead.
function confirmedSaves(invoke, onUnknown) {
  return async (cmd, args) => {
    if (cmd !== "store_save_if") return invoke(cmd, args);
    let result;
    try {
      result = await invoke(cmd, args);
    } catch {
      result = undefined;
    }
    if (result?.ok === true || GUARDED_SAVE_ERRORS.has(result?.error)) return result;
    onUnknown();
    return { ok: false, error: "unconfirmed" };
  };
}
async function storedHistoryIds(invoke) {
  try {
    const snapshot = await invoke("store_load", { name: "history" });
    if (snapshot?.status === "ok") return new Set(JSON.parse(snapshot.doc).entries.map((row) => row.id));
    if (snapshot?.status === "empty") return new Set();
  } catch {
    // Unknown.
  }
  return null;
}
const noteCopy = ({ _unconfirmed, ...note }) => note;

// Undo only: the missing rows that fit in the free places, newest first, each by what it will be
// once restored (pinned, marked or with a note = protected). Already over a limit = no free place.
// Nothing else is removed to make room.
function fitInFreePlaces(rows, unprotectedStored, protectedStored) {
  let freePlain = Math.max(0, MAX_HISTORY_UNPROTECTED - unprotectedStored);
  let freeProtected = Math.max(0, MAX_HISTORY_PROTECTED - protectedStored);
  const fit = new Set();
  for (const row of [...rows].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0))) {
    if (isProtectedEntry(row)) {
      if (freeProtected > 0) {
        freeProtected -= 1;
        fit.add(row.id);
      }
    } else if (freePlain > 0) {
      freePlain -= 1;
      fit.add(row.id);
    }
  }
  return fit;
}

// The row's pointer to a stored note.
function noteLink(n) {
  return { headline: String(n.headline ?? ""), hasBody: Boolean(String(n.body ?? "").trim()) };
}

// Undo of Clear or single delete. Puts back only what is still missing, decided in the write: a
// row stored again since (an import) stays as it is, with its note, and a note stored again
// without its row is kept and the row points to it. Returns { ok, restoredIds, leftIds }: leftIds
// are the entries still to put back (Undo stays on offer for them). In a browser it is one
// IndexedDB transaction over rows and notes. On the desktop it runs under the note editor's lock
// (pcalc-note-edit, before the history lock): History is read first (if that fails nothing is
// written); for each missing row the stored note is read; a copy is written only where that read
// finds no note; a note that can't be read leaves its entry on offer; then the rows still missing
// on each compare-and-save attempt go back. A save whose answer is lost is not sent again: History
// is read back and rows found there count as restored. A note already written makes the next
// press safe: its row then points to it. Without that lock the same steps run unlocked.
export async function restoreDeletedHistory(entries, notes = []) {
  const allIds = Array.isArray(entries) ? entries.map((entry) => entry.id) : [];
  if (getStoreStatus("history").readOnly) return { ok: false, restoredIds: [], leftIds: allIds };
  if (!Array.isArray(entries) || entries.length === 0) return { ok: true, restoredIds: [], leftIds: [] };
  const copies = new Map((notes || []).map((n) => [n.id, noteCopy(n)]));
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const run = async () => {
      let snapshotRows = null;
      try {
        const snapshot = await invoke("store_load", { name: "history" });
        if (snapshot?.status === "ok") snapshotRows = JSON.parse(snapshot.doc).entries;
        else if (snapshot?.status === "empty") snapshotRows = [];
      } catch {
        // Unknown: nothing is written.
      }
      if (!snapshotRows) return { ok: false, restoredIds: [], leftIds: allIds };
      const present = new Set(snapshotRows.map((row) => row.id));
      const stored = new Map();
      const left = new Set();
      // A first count of the free places, from the read above, so that no note is written for a row
      // that can't come back. It is only a hint: the write counts again on every attempt.
      const asRestored = (entry, n) => (n && !n._readOnly ? { ...entry, note: noteLink(n) } : entry);
      const plainNow = snapshotRows.filter((row) => !isProtectedEntry(row)).length;
      const noteRead = new Map();
      for (const entry of entries) if (!present.has(entry.id)) noteRead.set(entry.id, await loadNote(entry.id, true));
      const firstFit = fitInFreePlaces(
        entries.filter((entry) => !present.has(entry.id)).map((entry) => {
          const n = noteRead.get(entry.id);
          return asRestored(entry, n && !n._readOnly ? n : (n === null ? copies.get(entry.id) : null));
        }),
        plainNow, snapshotRows.length - plainNow);
      for (const entry of entries) {
        if (present.has(entry.id)) continue;
        let current = noteRead.get(entry.id);
        // A note that can't be read, or a row with no free place: it stays on offer.
        if (current?._status === "unreadable" || !firstFit.has(entry.id)) {
          left.add(entry.id);
          continue;
        }
        if (current === null && copies.has(entry.id)) {
          // Written only if still no note is stored (compared in the native store). Otherwise, or
          // with an unknown answer, read the note once: a note stored now (newer, or this one saved
          // after all) is what the row points to; no note or an unreadable one keeps the row on offer.
          if ((await saveNoteIf(copies.get(entry.id), null)).ok) current = copies.get(entry.id);
          else {
            current = await loadNote(entry.id, true);
            if (current === null || current?._status === "unreadable") {
              left.add(entry.id);
              continue;
            }
          }
        }
        stored.set(entry.id, current);
      }
      const wanted = entries.filter((entry) => !present.has(entry.id) && !left.has(entry.id));
      let restored = [];
      let unknown = false;
      let notFitting = [];
      // uncapped: this write never evicts; the free places are counted again on every attempt.
      let ok = wanted.length === 0 || await mutateDesktopHistory(confirmedSaves(invoke, () => { unknown = true; }), (current) => {
        const now = new Set(current.map((row) => row.id));
        const candidates = wanted.filter((entry) => !now.has(entry.id)).map((entry) => asRestored(entry, stored.get(entry.id)));
        const plain = current.filter((row) => !isProtectedEntry(row)).length;
        const fit = fitInFreePlaces(candidates, plain, current.length - plain);
        const back = candidates.filter((row) => fit.has(row.id));
        notFitting = candidates.filter((row) => !fit.has(row.id)).map((row) => row.id);
        restored = back.map((row) => row.id);
        return [...current, ...back];
      }, true);
      for (const id of notFitting) left.add(id);
      if (!ok) {
        const now = unknown ? await storedHistoryIds(invoke) : null;
        restored = now ? wanted.filter((entry) => now.has(entry.id)).map((entry) => entry.id) : [];
        for (const entry of wanted) if (!restored.includes(entry.id)) left.add(entry.id);
      }
      ok = left.size === 0;
      if (ok) lastHistoryError = null;
      return { ok, restoredIds: restored, leftIds: [...left] };
    };
    return navigator.locks ? navigator.locks.request("pcalc-note-edit", run) : run();
  }
  // uncapped: this write never evicts; the restore block counts the free places in the transaction.
  const restore = { notes: copies, restored: [], left: [] };
  const done = await mutateWebHistory(entries, [], [], false, null, true, null, null, restore);
  if (!done) return { ok: false, restoredIds: [], leftIds: allIds };
  return { ok: restore.left.length === 0, restoredIds: restore.restored, leftIds: restore.left };
}

// The answers store_save_history_if_settings can give besides success. Any other answer, or a
// call that throws, leaves it unknown whether the save happened: the command may be missing, or
// its answer may have been lost on the way back.
const GUARDED_SAVE_ERRORS = new Set(["conflict", "read_only", "invalid", "too_large", "write_failed"]);

// Automatic retention clean-up only (at start-up, and after a new period in Settings). The
// caller chose `ids` from the rows it had read. Another window may since have pinned, marked,
// noted, re-dated or removed one of them, or chosen a longer period, so each row is checked
// again against the data that the write replaces: on every native compare-and-save attempt
// and inside the IndexedDB transaction. A row goes only if it still exists in the current
// format, and is unprotected and, at `nowMs`, older than both the period the caller used and
// the period stored now. IndexedDB reads the stored period in the same transaction. On the
// desktop it is a separate document, read again on every attempt just before the history is
// saved, and that save goes ahead only while settings are unchanged. Explicit deletion keeps
// deleteHistoryEntriesBatch. Returns { ok, deletedIds }: the rows this write removed, including
// any that the history limit removed in the same write.
async function pruneRows(ids, retentionDays, nowMs) {
  if (getStoreStatus("history").readOnly) return { ok: false, deletedIds: [] };
  if (normalizeRetentionDays(retentionDays) === null || !Number.isFinite(nowMs)) return { ok: false, deletedIds: [] };
  if (!Array.isArray(ids) || ids.length === 0) return { ok: true, deletedIds: [] };
  const chosen = new Set(ids);
  const storedPeriod = (raw) => {
    const checked = raw == null ? null : inspectRawSchemaVersion(raw, "settings");
    return checked?.status === "ok" ? normalizeRetentionDays(checked.parsed.historyRetentionDays) : null;
  };
  const stillExpired = (row, storedDays) => chosen.has(row.id) && storedDays !== null &&
    !needsHistoryMigration(row) &&
    Math.max(row.schemaVersion || 0, historySnapshot(row)?.version || 0) <= CURRENT_SCHEMA_VERSION &&
    isExpiredHistoryEntry(row, Math.max(retentionDays, storedDays), nowMs);
  let deletedIds = [];
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    // While an attempt deletes rows by the stored period, its history save requires settings to
    // still hold the text that period was read from (store_save_history_if_settings checks both
    // under the store lock), so a period changed in another window in between makes it retry.
    // A deletion is never saved without that check: when its answer is unknown (no such command,
    // a failed call or an answer it does not give), the clean-up stops and deletes nothing more,
    // and what storage holds afterwards decides what it reports.
    let periodFrom = null;
    let unconfirmed = null;
    const saveWithPeriod = async (cmd, args) => {
      if (cmd !== "store_save_if" || args?.name !== "history" || periodFrom === null) return invoke(cmd, args);
      let result;
      try {
        result = await invoke("store_save_history_if_settings", { expected: args.expected, json: args.json, settings: periodFrom });
      } catch {
        result = undefined;
      }
      if (result?.ok === true || GUARDED_SAVE_ERRORS.has(result?.error)) return result;
      unconfirmed = { json: args.json, deletedIds };
      return { ok: false, error: "guard_unconfirmed" };
    };
    const ok = await mutateDesktopHistory(saveWithPeriod, async (current) => {
      let storedDays = null;
      periodFrom = null;
      try {
        const loaded = await invoke("store_load", { name: "settings" });
        if (loaded?.status === "ok") {
          storedDays = storedPeriod(loaded.doc);
          periodFrom = typeof loaded.doc === "string" ? loaded.doc : null;
        }
      } catch {
        // A period that cannot be read removes nothing.
      }
      const expired = current.filter((row) => stillExpired(row, storedDays)).map((row) => row.id);
      if (expired.length === 0) periodFrom = null;
      const drop = new Set(expired);
      const next = current.filter((row) => !drop.has(row.id));
      // mutateDesktopHistory applies the same limit to these rows before saving them.
      deletedIds = [...expired, ...enforceHistoryCaps(next).evictedIds];
      return next;
    });
    if (ok || !unconfirmed) return { ok, deletedIds: ok ? deletedIds : [] };
    // The guarded save may or may not have happened. Rows count as deleted only when storage no
    // longer holds them, and the clean-up succeeded only when storage holds the rows it sent.
    try {
      const stored = await invoke("store_load", { name: "history" });
      if (stored?.status === "ok" || stored?.status === "empty") {
        const doc = stored.status === "ok" ? stored.doc : null;
        const storedIds = doc === null ? [] : JSON.parse(doc).entries.map((row) => row.id);
        const present = new Set(storedIds);
        const gone = unconfirmed.deletedIds.filter((id) => !present.has(id));
        // The store keeps its own canonical text, so compare the rows it holds, in order.
        const sentIds = JSON.parse(unconfirmed.json).entries.map((row) => row.id);
        const written = doc !== null && sentIds.length === storedIds.length && sentIds.every((id, i) => id === storedIds[i]);
        if (written) lastHistoryError = null;
        return { ok: written, deletedIds: gone };
      }
    } catch {
      // Unknown: report nothing as deleted. The caller reads History again.
    }
    return { ok: false, deletedIds: [] };
  }
  let storedDays;
  const evictedIds = [];
  const ok = await mutateWebHistory([], [...chosen], evictedIds, false, null, false, (row, { meta, settings }) => {
    if (storedDays === undefined) {
      // Newer or damaged history metadata keeps every row, as loading it would.
      storedDays = (meta == null || inspectRawSchemaVersion(meta).status === "ok") ? storedPeriod(settings) : null;
    }
    if (!stillExpired(row, storedDays)) return false;
    deletedIds.push(row.id);
    return true;
  });
  return { ok, deletedIds: ok ? [...deletedIds, ...evictedIds] : [] };
}

// No clean-up by age while an import runs or still waits to be undone, in any window: the
// stored period can be the shorter one of that import. An import takes the same lock first,
// so none can start before this has finished. The next start cleans up.
export async function pruneExpiredHistoryEntries(ids, retentionDays, nowMs = Date.now()) {
  if (!navigator.locks) return pruneRows(ids, retentionDays, nowMs); // Then an import leaves no record either.
  return navigator.locks.request("pcalc-import", { ifAvailable: true }, async (lock) => {
    if (!lock || await importNeedsUndo() || await readOpenImport()) return { ok: false, deletedIds: [] };
    return pruneRows(ids, retentionDays, nowMs);
  });
}

// The ids of the stored History rows, without the rows themselves: a cheap check that a browser
// window's list is still current. IndexedDB only; a desktop window reads its document on focus.
export async function readHistoryIds() {
  const db = await openIdb();
  return idbReq(db.transaction(HISTORY_STORE).objectStore(HISTORY_STORE).getAllKeys());
}

/* ========================================================================= */
/* SEPARATE NOTES STORE (`notes` IDB object store / `pcalc-store` `notes/`)  */
/* ========================================================================= */

// Keep an editor's original snapshot. Closing another window or deleting
// the parent row must never cause a later Save to recreate that row.
function noteMatches(current, expected) {
  if (current == null || expected == null) return current == null && expected == null;
  return current.schemaVersion === expected.schemaVersion && current.id === expected.id &&
    current.updatedAtMs === expected.updatedAtMs && current.headline === expected.headline &&
    current.body === expected.body && !current._readOnly && !expected._readOnly;
}

function applyNote(store, change) {
  if (change.next) store.put(change.next);
  else store.delete(change.id);
}

async function checkNoteSnapshot(tx, change) {
  const stored = await idbReq(tx.objectStore(NOTES_STORE).get(change.id));
  if (stored == null) return change.before ? "conflict" : null;
  const inspected = inspectRawSchemaVersion(stored);
  if (inspected.status !== "ok") return "read_only";
  return noteMatches(inspected.parsed, change.before) ? null : "conflict";
}

function parentWithLink(doc, field, change) {
  const rows = doc?.[field];
  if (!Array.isArray(rows) || !rows.some(row => row.id === change.id)) return null;
  return { ...doc, [field]: rows.map(row => row.id === change.id ? { ...row, note: change.link } : row) };
}

// Only replace the edited countdown. Read the latest document even for a
// rename, since another window may have attached a note or added a date.
function sameCountdown(row, before) {
  if (!row || !before) return !row && !before;
  return ["id", "title", "targetDate", "targetTime", "targetUtcOffsetMinutes",
    "startDate", "startTime", "mark", "savedAtMs", "finishedSeenAtMs"]
    .every(field => (row[field] ?? null) === (before[field] ?? null));
}

async function readCountdownsForEdit(invoke, db) {
  let raw;
  if (invoke) {
    const result = await invoke("store_load", { name: "countdowns" });
    if (result.status !== "empty" && (result.status !== "ok" || !result.doc)) return null;
    raw = result.doc ?? null;
  } else if (db) {
    const tx = db.transaction(DOCS_STORE, "readonly");
    raw = await idbReq(tx.objectStore(DOCS_STORE).get("countdowns")) ?? null;
  } else {
    raw = window.localStorage.getItem(LS_PREFIX + "countdowns");
  }
  const checked = raw == null ? { status: "ok", parsed: DEFAULT_COUNTDOWNS }
    : inspectRawSchemaVersion(raw, "countdowns");
  if (checked.status !== "ok") return null;
  const doc = checked.parsed;
  if ((await engineCall("countdowns.validate", doc)).ok !== "true" ||
      new Set(doc.items.map(row => row.id)).size !== doc.items.length) return null;
  return { raw, doc };
}

function applyCountdownEdit(doc, edit) {
  const { kind, before, item } = edit;
  const id = before?.id ?? item.id;
  const row = doc.items.find(candidate => candidate.id === id);
  if (!sameCountdown(row, before)) return { error: "changed" };
  // A stale editor may rename an item with a new note. It may never
  // delete the note or duplicate an old body without seeing the change.
  if (kind !== "save" && (!row ||
      row.note?.headline !== before.note?.headline ||
      row.note?.hasBody !== before.note?.hasBody)) return { error: "changed" };
  const items = doc.items.slice();
  if (kind === "remove") items.splice(items.indexOf(row), 1);
  else if (kind === "save" && row) {
    items[items.indexOf(row)] = { ...item, note: row.note ?? null };
  } else {
    if (items.length >= MAX_COUNTDOWNS) return { error: "full" };
    if (items.some(existing => existing.id === item.id)) return { error: "changed" };
    items.unshift(item);
  }
  return { next: { ...doc, items } };
}

async function saveWebCountdown(db, expected, json, edit, note) {
  if (!db) {
    // Single-file storage has no note store without IndexedDB.
    if (note || edit.before?.note) return "read_only";
    const key = LS_PREFIX + "countdowns";
    if (window.localStorage.getItem(key) !== expected) return "conflict";
    window.localStorage.setItem(key, json);
    return null;
  }
  let tx;
  try {
    tx = db.transaction(note ? [DOCS_STORE, NOTES_STORE] : [DOCS_STORE], "readwrite");
    const docs = tx.objectStore(DOCS_STORE);
    const [raw, failure, changed] = await Promise.all([
      idbReq(docs.get("countdowns")),
      note && checkNoteSnapshot(tx, note),
      edit.kind === "copy" && edit.source && checkNoteSnapshot(tx, edit.source),
    ]);
    if (failure || changed || JSON.stringify(raw ?? null) !== JSON.stringify(expected)) {
      abortTx(tx);
      return failure || changed ? "changed" : "conflict";
    }
    docs.put(json, "countdowns");
    if (note) applyNote(tx.objectStore(NOTES_STORE), note);
    await idbTxDone(tx);
    return null;
  } catch {
    abortTx(tx);
    return "write_failed";
  }
}

async function saveNativeCountdown(invoke, expected, json, edit, note) {
  const compare = (before, next) => invoke("store_save_if", {
    name: "countdowns", expected: before, json: next,
  });
  if (edit.kind === "copy" && edit.source && !noteMatches(await loadNote(edit.source.id, true), edit.source.before))
    return "changed";
  if (note && !noteMatches(await loadNote(note.id, true), note.before)) return "changed";
  const copy = note?.next;
  if (copy) {
    const { ok, error } = await replaceDesktopNote(copy.id, null, copy);
    if (!ok) return error === "conflict" ? "changed" : error;
  }
  try {
    // Save before removing any attached body. If the parent write fails,
    // only an unused copy made by this operation can need cleanup.
    const result = await compare(expected, json);
    if (!result.ok) {
      if (copy && !(await replaceDesktopNote(copy.id, copy, null)).ok) return "unconfirmed";
      return result.error || "write_failed";
    }
    if (note?.before && !(await replaceDesktopNote(note.id, note.before, null)).ok) {
      if (!noteMatches(await loadNote(note.id, true), note.before) || !(await compare(result.doc ?? json, expected)).ok)
        return "unconfirmed";
      return "write_failed";
    }
    return null;
  } catch {
    // A missing IPC response is not proof that the change was rejected.
    return "unconfirmed";
  }
}

export async function commitCountdownEdit(edit) {
  if (getStoreStatus("countdowns").readOnly) return { error: "read_only" };
  const { kind, before, item, source } = edit;
  if (!["save", "remove", "copy"].includes(kind) || (kind !== "remove" && !item?.id) ||
      (kind !== "save" && !before?.id) || (kind === "save" && before && before.id !== item.id))
    return { error: "invalid" };
  if (source && (!source.before || source.id !== before?.id || source.before._readOnly ||
      source.before.id !== source.id || source.before.headline !== before.note?.headline))
    return { error: "read_only" };
  if (kind !== "save" && Boolean(before.note) !== Boolean(source)) return { error: "changed" };
  const note = kind === "remove" && source ? { ...source, next: null }
    : kind === "copy" && source ? { id: item.id, before: null,
      next: { ...source.before, id: item.id, updatedAtMs: item.savedAtMs } } : null;
  try {
    const invoke = getStorageTauriInvoke();
    const db = invoke ? null : await openDocs();
    const commit = async () => {
      if (note?.next && (await engineCall("notes.validate", note.next)).ok !== "true") return { error: "read_only" };
      for (let attempt = 0; attempt < 5; attempt++) {
        const loaded = await readCountdownsForEdit(invoke, db);
        if (!loaded) return { error: "read_only" };
        const { next, error } = applyCountdownEdit(loaded.doc, edit);
        if (error) return { error, latest: loaded.doc };
        if ((await engineCall("countdowns.validate", next)).ok !== "true") return { error: "invalid" };
        const json = JSON.stringify(next);
        const failure = invoke ? await saveNativeCountdown(invoke, loaded.raw, json, edit, note)
          : await saveWebCountdown(db, loaded.raw, json, edit, note);
        if (!failure) return { document: next };
        if (failure !== "conflict") return { error: failure, latest: failure === "changed" ? loaded.doc : null };
      }
      return { error: "changed" };
    };
    if (!db && navigator.locks) return await navigator.locks.request("pcalc-note-edit", commit);
    return await commit();
  } catch {
    return { error: "write_failed" };
  }
}

// Put whole countdowns on the latest stored list, or remove those given as null.
// Another window may have added a countdown since this one read the list.
async function putCountdowns(changes) {
  if (changes.length === 0) return { document: null };
  const invoke = getStorageTauriInvoke();
  let db = null;
  const commit = async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const loaded = await readCountdownsForEdit(invoke, db);
      if (!loaded) return { error: "read_only" };
      const items = new Map(loaded.doc.items.map((row) => [row.id, row]));
      let changed = false;
      for (const [id, item, imported] of changes) {
        // An undo names what the import wrote. Anything else is newer work.
        if (imported !== undefined && !mustRestore(items.get(id), item, imported)) continue;
        changed = true;
        if (item) items.set(id, item);
        else items.delete(id);
      }
      if (!changed) return { document: loaded.doc };
      if (items.size > MAX_COUNTDOWNS) return { error: "full" };
      const next = { ...loaded.doc, items: [...items.values()] };
      if ((await engineCall("countdowns.validate", next)).ok !== "true") return { error: "invalid" };
      const json = JSON.stringify(next);
      const failure = invoke ? await saveNativeCountdown(invoke, loaded.raw, json, {}, null)
        : await saveWebCountdown(db, loaded.raw, json, {}, null);
      if (!failure) return { document: next };
      if (failure !== "conflict") return { error: failure };
    }
    return { error: "changed" };
  };
  try {
    if (!invoke) db = await openDocs();
    if (!invoke && !db && navigator.locks) return await navigator.locks.request("pcalc-note-edit", commit);
    return await commit();
  } catch {
    return { error: "write_failed" };
  }
}

export function importCountdowns(items) {
  return putCountdowns(items.map((item) => [item.id, item]));
}

async function writeCountdownNote(change) {
  let tx;
  try {
    const db = await openIdb();
    tx = db.transaction([DOCS_STORE, NOTES_STORE], "readwrite");
    const docs = tx.objectStore(DOCS_STORE);
    const [raw, failure] = await Promise.all([idbReq(docs.get("countdowns")), checkNoteSnapshot(tx, change)]);
    const checked = inspectRawSchemaVersion(raw);
    const updated = checked.status === "ok" && parentWithLink(checked.parsed, "items", change);
    if (failure || !updated) {
      abortTx(tx);
      return { ok: false, error: failure || (raw && checked.status !== "ok" ? "read_only" : "conflict") };
    }
    docs.put(JSON.stringify(updated), "countdowns");
    applyNote(tx.objectStore(NOTES_STORE), change);
    await idbTxDone(tx);
    return { ok: true, document: updated };
  } catch {
    abortTx(tx);
    return { ok: false, error: "write_failed" };
  }
}

// Existing native stores keep separate files. Serialize participating
// editors, compare the note snapshot, and update only its link on the
// latest parent document. Never undo a change made by another writer.
async function writeDesktopNote(invoke, name, change) {
  async function prepareLink() {
    const result = await invoke("store_load", { name });
    if (result.status !== "ok") return { error: result.status === "empty" ? "conflict" : "read_only" };
    const expected = result.doc;
    const doc = JSON.parse(expected);
    const history = name === "history";
    const next = parentWithLink(doc, history ? "entries" : "items", change);
    if (!next) return { error: "conflict" };
    if (history) {
      let capped = enforceHistoryCaps(next.entries);
      if (capped.evictedIds.length) capped = await capBesideImport(next.entries, capped);
      if (capped.protectedCapExceeded &&
          capped.protectedCount > doc.entries.filter(isProtectedEntry).length) return { error: "protected_cap_reached" };
      next.entries = capped.kept;
    }
    return { expected, next };
  }

  async function commit() {
    const current = await loadNote(change.id, true);
    if (current?._readOnly) return { ok: false, error: "read_only" };
    if (!noteMatches(current, change.before)) return { ok: false, error: "conflict" };
    let plan = await prepareLink();
    if (plan.error) return { ok: false, error: plan.error };
    const body = await replaceDesktopNote(change.id, current, change.next);
    if (!body.ok) return { ok: false, error: body.error };
    let error = "write_failed";
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt) plan = await prepareLink();
        if (plan.error) { error = plan.error; break; }
        const result = await invoke("store_save_if", { name, expected: plan.expected, json: JSON.stringify(plan.next) });
        if (result.ok) return { ok: true, document: plan.next };
        error = result.error;
        if (error !== "conflict") break;
      }
    } catch {
      // After an interrupted IPC response the commit outcome is unknown.
      return { ok: false, error: "unconfirmed" };
    }
    if (!(await replaceDesktopNote(change.id, change.next, current)).ok) return { ok: false, error: "unconfirmed" };
    return { ok: false, error };
  }
  return navigator.locks ? navigator.locks.request("pcalc-note-edit", commit) : commit();
}

export async function commitNoteEdit(target, id, before, next) {
  if (!["history", "countdown"].includes(target) || !id || (next && next.id !== id) || (before && before.id !== id))
    return { ok: false, error: "invalid" };
  const name = target === "history" ? "history" : "countdowns";
  if (before?._readOnly || getStoreStatus(name).readOnly) return { ok: false, error: "read_only" };
  const link = next ? { headline: next.headline, hasBody: Boolean(next.body.trim()) } : null;
  const change = { id, before, next, link };
  try {
    const invoke = getStorageTauriInvoke();
    if (invoke) return await writeDesktopNote(invoke, name, change);
    if (target === "countdown") return await writeCountdownNote(change);
    const ok = await mutateWebHistory([{ id, note: link }], [], [], true, change);
    return { ok, error: ok ? null : change.error || lastHistoryError || "write_failed" };
  } catch {
    return { ok: false, error: "write_failed" };
  }
}

export async function loadNote(id, editing = false) {
  if (!id) return null;
  const unreadable = editing ? { _readOnly: true, _status: "unreadable" } : null;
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
      if (outcome?.status === "empty") return null;
    } catch { /* An editor must distinguish a failed read from absence. */ }
    return unreadable;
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
    return unreadable;
  }
}

export async function saveNote(noteDoc) {
  const lim = checkNoteLimits(noteDoc.headline, noteDoc.body);
  if (!lim.ok) {
    return { ok: false, error: lim.code, field: lim.field, message: lim.message };
  }
  const canonical = canonicalNote(noteDoc);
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

// Desktop only. Save or delete a note only while the stored one is still exactly `expected`
// (null: none is stored), compared by the native store in the write itself. After any answer
// other than these the write may have happened ("unconfirmed"): it is never sent again, and
// never replaced by note_save or note_delete, which do not compare.
const NOTE_REFUSALS = new Set(["conflict", "read_only", "invalid", "too_large", "invalid_id", "write_failed"]);

async function compareNote(cmd, args) {
  try {
    const res = await getStorageTauriInvoke()(cmd, args);
    if (res?.ok === true) return { ok: true, error: null };
    return { ok: false, error: NOTE_REFUSALS.has(res?.error) ? res.error : "unconfirmed" };
  } catch {
    return { ok: false, error: "unconfirmed" };
  }
}

export async function saveNoteIf(noteDoc, expected) {
  const lim = checkNoteLimits(noteDoc.headline, noteDoc.body);
  if (!lim.ok) return { ok: false, error: lim.code };
  const note = canonicalNote(noteDoc);
  return compareNote("note_save_if", { id: note.id, expected: expected ? JSON.stringify(expected) : null, json: JSON.stringify(note) });
}

export async function deleteNoteIf(note) {
  return compareNote("note_delete_if", { id: note.id, expected: JSON.stringify(note) });
}

// Replaces the note that was read with `next`, or deletes it for null. When the answer does
// not tell what is stored, one more read does.
async function replaceDesktopNote(id, current, next) {
  if (!current && !next) return { ok: true, error: null };
  const result = next ? await saveNoteIf(next, current) : await deleteNoteIf(current);
  if (result.error !== "unconfirmed" && result.error !== "write_failed") return result;
  const now = await loadNote(id, true);
  if (noteMatches(now, next)) return { ok: true, error: null };
  return { ok: false, error: noteMatches(now, current) ? "write_failed" : "unconfirmed" };
}

// Reads several notes for an import, in the order of `ids`. Any note that is not
// simply fine goes through loadNote, which knows what to do with it.
export async function loadNotes(ids) {
  let rows = null;
  if (!getStorageTauriInvoke()) {
    try {
      const db = await openIdb();
      rows = await readNoteRows(db.transaction(NOTES_STORE, "readonly").objectStore(NOTES_STORE), ids);
    } catch { /* loadNote reports the failed read below. */ }
  }
  const notes = [];
  for (const id of ids) {
    const row = rows?.get(id);
    const check = row && inspectRawSchemaVersion(row);
    if (check?.status === "ok") notes.push(check.parsed);
    else if (rows && !row) notes.push(null);
    else notes.push(await loadNote(id, true));
  }
  return notes;
}

// Saves the notes of an import. In the browser they share one transaction, which
// also makes sure that no newer or damaged note is replaced.
export async function saveNotes(noteDocs) {
  if (getStorageTauriInvoke() || noteDocs.length < 2) {
    for (const note of noteDocs) {
      if (!(await saveNote(note)).ok) return false;
    }
    return true;
  }
  if (!noteDocs.every((note) => checkNoteLimits(note.headline, note.body).ok)) return false;
  return storeNotes({ save: noteDocs });
}

async function storeNotes(notes) {
  try {
    const count = (notes.save ?? notes.undo).length;
    const result = count > WORKER_MINIMUM && await storeInWorker({ notes }, !notes.save);
    return (result || await commitNotes(await openIdb(), notes, {
      withinMs: pageLimit(), largePageWrite: count > WORKER_MINIMUM,
    })).ok;
  } catch {
    return false;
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

// Reads every note and counts the ones that exist but cannot be read, so a
// backup never claims to be complete when it is not.
export async function loadAllNotesMap() {
  const map = new Map();
  let unreadable = 0;
  const invoke = getStorageTauriInvoke();
  try {
    if (invoke) {
      for (const id of await invoke("note_list")) {
        const note = await loadNote(id, true);
        if (note && !note._readOnly) map.set(id, note);
        else if (note) unreadable += 1;
      }
    } else {
      const db = await openIdb();
      const tx = db.transaction(NOTES_STORE, "readonly");
      for (const rec of await idbReq(tx.objectStore(NOTES_STORE).getAll())) {
        const check = inspectRawSchemaVersion(rec);
        if (check.status === "ok" && check.parsed.id) map.set(check.parsed.id, check.parsed);
        else unreadable += 1;
      }
    }
  } catch {
    unreadable += 1;
  }
  return { map, unreadable };
}

// The stored settings, including edits from another window. Null when the
// record is missing or cannot be used. Throws when it could not be read.
export async function readStoredSettings() {
  const invoke = getStorageTauriInvoke();
  if (invoke) {
    const result = await invoke("store_load", { name: "settings" });
    if (!["ok", "empty", "newer", "corrupt"].includes(result?.status)) throw new Error("Settings could not be read.");
    return result.status === "ok" ? JSON.parse(result.doc) : null;
  }
  const checked = inspectRawSchemaVersion(await idbDocsGet("settings"), "settings");
  return checked.status === "ok" ? checked.parsed : null;
}

// The stored list, which can hold countdowns added by another window.
export async function readStoredCountdowns() {
  try {
    const invoke = getStorageTauriInvoke();
    const db = invoke ? null : await openDocs();
    return (await readCountdownsForEdit(invoke, db))?.doc ?? null;
  } catch {
    return null;
  }
}

/* ========================================================================= */
/* STORAGE WORKER FOR A LARGE IMPORT                                         */
/* ========================================================================= */

// Up to this many entries or notes are stored by the page itself.
const WORKER_MINIMUM = 200;

// A worker can stay alive and never answer. All waiting of one import, or of one undo at the
// start, shares the time up to OPERATION_MS, so that the user has a result within 30 seconds.
const OPERATION_MS = 26_000;
const OPEN_MS = 5000;
const ANSWER_MS = 10_000;
const READ_MS = 4000;
const STOP_MS = 2000;
// { record, end, worker, opened, pageOnly, stopped, unknown } while a large import is stored or undone.
//   pageOnly: no worker can be started, or none has time left. The page stores the rest itself.
//     The limit is for a silent worker. Without one, the page may need longer in a slow browser,
//     and stopping it would only refuse a good import.
//   stopped: a worker was stopped here because it did not answer.
//   unknown: nobody can tell what is stored now. Nothing more is written then, and the undo
//     record stays for the next start.
let operation = null;

const timeLeft = () => operation.end - performance.now();
const pageLimit = () => operation?.stopped ? timeLeft() : null;

// The result of `work`, or null if it fails or takes longer.
function within(ms, work) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), Math.max(0, ms)); });
  return Promise.race([Promise.resolve(work).catch(() => null), late]).finally(() => clearTimeout(timer));
}

const nameWriter = (name) => openIdb().then((db) => setWriter(db, name));

// Starts the worker and waits until it has shown that it sees this page's database and
// its undo record. Null means that it cannot be used here. Nothing has been written then,
// and the page does the work itself.
async function openStorageWorker(record) {
  let worker = null;
  let url = null;
  const name = record + "-" + Math.random().toString(36).slice(2);
  const lock = "pcalc-storage-worker-" + name;
  try {
    if (!await within(Math.min(READ_MS, timeLeft()), nameWriter(name))) return null;
    // The single-file app carries the worker in the page.
    const source = document.getElementById("pcalc-storage-worker-src")?.textContent;
    if (source) url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    worker = new Worker(url ?? new URL("./src/worker/storage-worker.js", window.location.href).href);
    const ready = await within(Math.min(OPEN_MS, timeLeft()), new Promise((resolve) => {
      worker.onmessage = ({ data }) => resolve(data?.ready === true);
      worker.onerror = (event) => { event.preventDefault?.(); resolve(false); };
      worker.postMessage({ open: { record, lock, name } });
    }));
    // Its lock must be visible here, or its end would go unnoticed.
    if (ready && await navigator.locks.request(lock, { ifAvailable: true }, (free) => free === null)) {
      const opened = { worker, ended: false };
      opened.end = navigator.locks.request(lock, () => { opened.ended = true; return true; });
      opened.end.catch(() => {});
      return opened;
    }
  } catch { /* No worker here. */ } finally {
    if (url) URL.revokeObjectURL(url);
  }
  worker?.terminate();
  return null;
}

// Keeps a worker ready while `run` stores or undoes a large import. An import and the undo of
// an earlier one before it share `limit`: the time, and what is known about workers here.
const newLimit = () => ({ end: performance.now() + OPERATION_MS, pageOnly: false, stopped: false });
async function withStorageWorker(record, run, limit = newLimit()) {
  const large = record && !getStorageTauriInvoke() && typeof Worker === "function" &&
    Math.max(record.before.history.length, record.before.notes.length) > WORKER_MINIMUM;
  if (!large) return run();
  operation = { ...limit, record, worker: null, opened: 0, unknown: false };
  try {
    return await run();
  } finally {
    const { worker, opened, unknown, pageOnly, stopped } = operation;
    Object.assign(limit, { pageOnly, stopped });
    worker?.worker.terminate();
    // Opening can leave a writer name even if the worker never became ready.
    if (opened && !unknown) await within(STOP_MS, nameWriter(null));
    operation = null;
  }
}

// Null means that there is no worker, so the page stores this itself. Once a worker has
// been asked, nobody asks for the same thing again. Without an answer in time:
//   1. Look into storage while the worker still runs. An open write ends before the read
//      starts, so a slow write that gets there is kept. An answer still counts here.
//   2. If it is not there, stop the worker, take its right to write away, and look again.
//      Only this second look can say that it is not stored: before, the worker could still
//      have started to write. No message from it counts any more.
//   3. If storage does not answer, the outcome is unknown.
// A stopped worker is replaced once for the part of the import that was not asked for yet,
// and once for the undo.
async function storeInWorker(job, undo) {
  const op = operation;
  if (!op) return null;
  const answered = (ok) => ({ ok, error: ok ? null : "write_failed", evictedIds: [] });
  // Leave enough time to look, to stop the worker and, for an import, to undo it.
  const answerTime = () => Math.min(ANSWER_MS, timeLeft() - READ_MS - (undo ? STOP_MS : READ_MS + STOP_MS));
  if (op.unknown || (op.stopped && timeLeft() <= 0)) return answered(false);
  if (!op.worker && !op.pageOnly && timeLeft() > 0) {
    if (op.opened > 2) return answered(false);
    op.opened += 1;
    op.worker = await openStorageWorker(op.record.id);
  }
  // No worker was stopped, so none has work left, and the page can safely do this itself.
  if (!op.worker || (!op.stopped && answerTime() <= 0)) op.pageOnly = true;
  if (op.pageOnly) return op.stopped && timeLeft() <= 0 ? answered(false) : null;
  const asked = op.worker;
  const { worker } = asked;
  const answer = new Promise((resolve) => {
    worker.onmessage = ({ data }) => resolve(data?.answer ?? null);
    worker.onmessageerror = () => resolve(null);
    worker.onerror = (event) => { event.preventDefault?.(); resolve(null); };
    // An answer sent just before the end is still on its way.
    asked.end.then(() => setTimeout(() => resolve(null), 1000), () => {});
  });
  worker.postMessage(job);
  let result = await within(answerTime(), answer);
  if (result) return result;

  const { before } = op.record;
  const part = job.history ? { store: HISTORY_STORE, items: before.history, undo } : { store: NOTES_STORE, items: before.notes, undo };
  const look = (shutOut) => within(Math.min(READ_MS, timeLeft()), openIdb().then((db) => jobWasStored(db, part, shutOut)));
  let stored = null;
  if (!asked.ended) {
    [stored, result] = await Promise.race([look(false).then((found) => [found, null]), answer.then((late) => late ? [null, late] : new Promise(() => {}))]);
    if (result) return result;
  }
  worker.onmessage = worker.onmessageerror = null;
  worker.onerror = (event) => event.preventDefault?.();
  worker.terminate();
  op.worker = null;
  op.stopped = true;
  if (stored) return answered(true);
  stored = await within(Math.min(STOP_MS, timeLeft()), nameWriter(null)) ? await look(true) : null;
  if (stored === null) op.unknown = true;
  return answered(stored === true);
}

/* ========================================================================= */
/* IMPORT THAT ENDS COMPLETE OR UNDONE                                       */
/* ========================================================================= */

// An import writes several documents that cannot share one transaction. Before
// the first write, store what each touched item held and a fingerprint of what
// the import writes there. A failure, or the next start after a crash, restores
// an item only while it still holds the imported value. Whatever this window or
// another one saved since then is newer work and stays.

// The session envelope counts its own saves. Compare what it holds.
function localValue(raw) {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return [value];
    const { revision: _saves, ...rest } = value;
    return rest;
  } catch {
    return [raw];
  }
}

async function readBeforeImport({ settings, countdowns, notes, history, local }) {
  const before = { settings: null, countdowns: [], notes: [], history: [], local: [], places: 0 };
  if (settings) {
    const old = await readStoredSettings();
    if (old) {
      before.settings = [old, fingerprint(settings),
        Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, fingerprint(value)]))];
    }
  }
  if (countdowns.length) {
    const invoke = getStorageTauriInvoke();
    const loaded = await readCountdownsForEdit(invoke, invoke ? null : await openDocs());
    if (!loaded) return null;
    const stored = new Map(loaded.doc.items.map((row) => [row.id, row]));
    before.countdowns = countdowns.map((item) => [item.id, stored.get(item.id) ?? null, fingerprint(item)]);
  }
  const oldNotes = await loadNotes(notes.map((note) => note.id));
  for (const [i, note] of notes.entries()) {
    if (oldNotes[i]?._readOnly) return { refused: t("note.errorReadOnly") };
    before.notes.push([note.id, oldNotes[i], fingerprint(note)]);
  }
  if (history.length) {
    const { entries, status } = await loadHistoryEntries();
    if (status.readOnly) return null;
    const incoming = new Map(history.map((row) => [row.id, row]));
    const stored = new Map(entries.map((row) => [row.id, row]));
    before.history = [...incoming].map(([id, row]) => [id, stored.get(id) ?? null, fingerprint(row)]);
    const ordinary = (row) => Boolean(row) && !isProtectedEntry(row);
    before.places = [...incoming].filter(([id, row]) => ordinary(row) && !ordinary(stored.get(id))).length;
    // New rows can push the oldest ones past the history limit. Keep those too.
    const merged = [...entries.filter((row) => !incoming.has(row.id)), ...incoming.values()];
    const evicted = new Set(enforceHistoryCaps(merged).evictedIds);
    const cutoff = merged.reduce((max, row) => evicted.has(row.id) ? Math.max(max, row.timestampMs) : max, -Infinity);
    for (const row of entries) {
      if (!incoming.has(row.id) && !isProtectedEntry(row) && row.timestampMs <= cutoff) before.history.push([row.id, row, null]);
    }
  }
  for (const [key, value] of local) {
    const original = window.localStorage.getItem(key);
    const version = newerLocalVersion(original);
    if (version !== null) {
      const part = key === LS_MEMORY_BANK_KEY ? "rail.memoryStatus" : key.startsWith(GEO_FIGURE_PREFIX) ? "geo.app"
        : key.includes(":lists:") ? "lab.lists" : "tool.scientific";
      return { refused: t("store.newerNotice", { name: t(part), version }) };
    }
    before.local.push([key, original, value ? fingerprint(localValue(JSON.stringify(value))) : null]);
  }
  return before;
}

// Keep the progress of local writes in the space already reserved for the
// final mark. At most 200 figures, one memory bank, six lists and a session.
function localMark(id, count) {
  return (BigInt(id).toString(36) + ":" + count).padEnd(id.length, ".");
}

function localWrites(rows, id, durable) {
  const positions = new Map(rows.map(([key], i) => [key, i]));
  let through = 0;
  const written = [];
  const mark = n => window.localStorage.setItem(IMPORT_DONE_KEY, localMark(id, n));
  return {
    written,
    get: key => rows[positions.get(key)]?.[1],
    write(key, put) {
      const i = positions.get(key);
      if (i === undefined || i < through) throw Error();
      // Mark before writing so a reload immediately after put can still
      // restore this item. Undo never goes beyond the last key reached.
      if (durable) mark(i + 1);
      try {
        put();
      } catch (err) {
        if (durable) {
          try { mark(through); } catch { /* Storage can still be unavailable. */ }
        }
        throw err;
      }
      through = i + 1;
      written.push(rows[i]);
    },
  };
}

function localRecovery(record) {
  const { id, before, committed, localProgress } = record;
  // Older records used the entire list. A committed record also reached
  // every local item, even if the browser lost the final storage mark.
  if (!localProgress || committed) return before;
  const mark = window.localStorage.getItem(IMPORT_DONE_KEY);
  const last = before.local.findIndex((_, i) => localMark(id, i + 1) === mark);
  return { ...before, local: before.local.slice(0, last + 1) };
}

function restoreLocal(items) {
  const now = new Map(items.map(([key]) => [key, window.localStorage.getItem(key)]));
  // Shrink before growing, so that full storage cannot refuse an old value
  // while a larger imported one still takes its place.
  const growth = ([key, old]) => (old?.length ?? 0) - (now.get(key)?.length ?? 0);
  let ok = true;
  for (const [key, old, imported] of [...items].sort((a, b) => growth(a) - growth(b))) {
    try {
      // A previous write can give another window time to edit this key.
      // The first read only estimates space. Check again before restoring it.
      const current = window.localStorage.getItem(key);
      if (current === old || !mustRestore(localValue(current), localValue(old), imported)) continue;
      if (old === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, old);
    } catch {
      ok = false;
    }
  }
  return ok;
}

async function restoreNote([id, old, imported]) {
  const now = await loadNote(id, true);
  if (now?._status === "unreadable") return false;
  if (now?._readOnly || !mustRestore(now, old, imported)) return true;
  if (getStorageTauriInvoke()) {
    const { ok, error } = await replaceDesktopNote(id, now, old);
    return ok || error === "conflict"; // Another note is newer work.
  }
  return (await (old ? saveNote(old) : deleteNote(id))).ok;
}

// Several notes in one step. If that is refused, each one gets its own chance.
async function restoreNotes(items) {
  if (items.length === 0) return true;
  if ((items.length > 1 || operation) && !getStorageTauriInvoke() && await storeNotes({ undo: items })) return true;
  if (operation?.stopped) return false; // The next start has the time for it.
  let ok = true;
  for (const item of operation ? await notesToRestore(items) : items) {
    // One step for each of many notes can take minutes. The next start goes on from here.
    if (operation && timeLeft() <= 0) return false;
    if (!await restoreNote(item)) ok = false;
  }
  return ok;
}

// Leaves out what is back already, so that every start gets further.
async function notesToRestore(items) {
  try {
    const stored = await readNoteRows((await openIdb()).transaction(NOTES_STORE).objectStore(NOTES_STORE), items.map(([id]) => id));
    return items.filter(([id, old, imported]) => {
      const now = stored.has(id) ? inspectRawSchemaVersion(stored.get(id)) : { status: "ok", parsed: null };
      return now.status !== "ok" || mustRestore(now.parsed, old, imported);
    });
  } catch {
    return items;
  }
}

// A setting changed since then is newer work. The others still go back, above all
// the History period, which would otherwise remove entries at a later start.
async function restoreSettings([old, imported, fields = {}]) {
  const now = await readStoredSettings();
  if (mustRestore(now, old, imported)) return saveDoc("settings", old, { replace: true });
  if (!now) return true;
  const back = Object.keys(fields).filter((key) => mustRestore(now[key], old[key], fields[key]));
  if (back.length === 0) return true;
  return saveDoc("settings", { ...now, ...Object.fromEntries(back.map((key) => [key, old[key] ?? null])) }, { replace: true });
}

// Safe to repeat after a crash or a failed step: whatever is already back, or
// was changed since, needs no write.
async function undoImport(before) {
  const steps = [
    () => restoreLocal(before.local),
    () => restoreHistory(before.history),
    () => restoreNotes(before.notes),
    async () => !(await putCountdowns(before.countdowns)).error,
    () => !before.settings || restoreSettings(before.settings),
  ];
  let ok = true;
  for (const step of steps) {
    if (operation?.unknown) return false;
    try {
      if (!await step()) ok = false;
    } catch {
      ok = false;
    }
  }
  return ok;
}

// Null only when a finished read found no record, or IndexedDB was never used here.
async function readImportRecord() {
  const db = await openDocs();
  if (!db) return null;
  return (await idbReq(db.transaction(BACKUPS_STORE, "readonly").objectStore(BACKUPS_STORE).get(IMPORT_UNDO_KEY))) ?? null;
}

// Browsers write localStorage to disk later, some of them many seconds later.
// The mark is written last, so finding it at the next start shows that the
// earlier writes arrived too. The record therefore stays until then. Without
// the mark, a committed import is still complete if no item kept its old value.
function importIsFinished({ id, committed, before }) {
  try {
    if (window.localStorage.getItem(IMPORT_DONE_KEY) === id) return true;
    return Boolean(committed) && before.local.every(([key, old, imported]) => {
      const was = fingerprint(localValue(old));
      return was === imported || fingerprint(localValue(window.localStorage.getItem(key))) !== was;
    });
  } catch {
    return false;
  }
}

async function putImportRecord(db, record) {
  const tx = db.transaction([BACKUPS_STORE, DOCS_STORE], "readwrite", { durability: "strict" });
  tx.objectStore(BACKUPS_STORE).put({ key: IMPORT_UNDO_KEY, ...record });
  if (record.committed) tx.objectStore(DOCS_STORE).delete(IMPORT_OPEN_KEY);
  else tx.objectStore(DOCS_STORE).put({ id: record.id, places: record.before.places }, IMPORT_OPEN_KEY);
  await idbTxDone(tx);
}

// The mark, unless that import is finished. Its places are how far History may go over its limit.
function openImport(mark) {
  // Without a mark, a window that found an import it could not undo or check allows for the most one can add.
  if (!mark) return importIsOpen() ? { places: MAX_HISTORY_UNPROTECTED } : null;
  try {
    if (window.localStorage.getItem(IMPORT_DONE_KEY) === mark.id) return null;
  } catch { /* Then it is not known to be finished. */ }
  return mark;
}

async function readOpenImport() {
  try {
    return openImport(await idbDocsGet(IMPORT_OPEN_KEY));
  } catch {
    return { places: MAX_HISTORY_UNPROTECTED };
  }
}

async function capBesideImport(rows, capped) {
  const open = await readOpenImport();
  return open ? enforceHistoryCaps(rows, MAX_HISTORY_UNPROTECTED + open.places) : capped;
}

async function dropImportRecord() {
  const db = await openIdb();
  const tx = db.transaction([BACKUPS_STORE, DOCS_STORE], "readwrite");
  tx.objectStore(BACKUPS_STORE).delete(IMPORT_UNDO_KEY);
  tx.objectStore(DOCS_STORE).delete(IMPORT_OPEN_KEY);
  await idbTxDone(tx);
}

// On the desktop, rows and notes are separate files. The writes of an import, and of its undo,
// therefore take the note editors' lock, as a delete with notes and its Undo do: comparing a
// note cannot tell a re-imported one from the same note that is being deleted. Always after
// "pcalc-import" and before the History lock. In a browser the transactions do this.
function holdNotes(work) {
  return getStorageTauriInvoke() && navigator.locks ? navigator.locks.request("pcalc-note-edit", work) : work();
}

// Returns "undone" after putting an unfinished import back, "pending" when
// that did not fully work yet, or null when there was nothing to do.
async function settleImport(record, limit) {
  if (!record) return null;
  const invoke = getStorageTauriInvoke();
  // A smoke test runs on an empty store in memory, beside the real records.
  if (invoke && await invoke("is_smoke_test")) return null;
  const finished = importIsFinished(record);
  // Some browsers keep the worker of a page that was closed or reloaded alive for a while.
  if (!finished && !invoke && !await within(READ_MS, nameWriter(null))) return "pending";
  if (!finished && !await withStorageWorker(record, () => undoImport(localRecovery(record)), limit)) return "pending";
  await dropImportRecord();
  return finished ? null : "undone";
}

async function importIsRunning() {
  try {
    return (await navigator.locks.query()).held.some((lock) => lock.name === "pcalc-import");
  } catch {
    return false;
  }
}

// A read can fail once and work right after.
async function readImportRecordTwice() {
  try {
    return await readImportRecord();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return readImportRecord();
  }
}

// Also returns "busy" when another window is still importing or undoing, and
// "unknown" when the record could not be read. That is not the same as no record:
// the stored settings and History may be those of an import that never finished.
export async function recoverInterruptedImport() {
  importState = await checkInterruptedImport();
  return importState;
}

async function checkInterruptedImport() {
  if (typeof navigator === "undefined" || !navigator.locks) return null;
  const patience = new AbortController();
  const timer = setTimeout(() => patience.abort(), 3000);
  let found = false;
  try {
    // Opening the calculator must not wait for a database that never answers.
    const record = await Promise.race([
      readImportRecordTwice(),
      new Promise((_, reject) => patience.signal.addEventListener("abort", () => reject(new Error("No answer.")), { once: true })),
    ]);
    if (!record) return null;
    found = true;
    // The lock tells a crashed import from one still running in another window.
    return await navigator.locks.request("pcalc-import", { signal: patience.signal }, async () => {
      clearTimeout(timer);
      return holdNotes(async () => settleImport(await readImportRecordTwice()));
    });
  } catch {
    if (found) return patience.signal.aborted ? "busy" : "pending";
    return await importIsRunning() ? "busy" : "unknown";
  } finally {
    clearTimeout(timer);
  }
}

// True while an unfinished import waits to be undone, or while that cannot be told.
// Nothing may be cleaned up then: the History period can be the one of that import.
export async function importNeedsUndo() {
  if (!importIsOpen()) return false;
  try {
    const record = await readImportRecord();
    if (!record || importIsFinished(record)) importState = null;
  } catch { /* Still unknown. */ }
  return importIsOpen();
}

export async function runImport(plan, commit) {
  const refused = { ok: false, error: null, undone: true };
  async function run(recoverable) {
    // One limit for all of it, the undo of an earlier import included.
    const limit = newLimit();
    let id;
    let history = plan.history;
    let leftOut = 0;
    let before;
    let db = null;
    let reserved = false;
    try {
      // A refused reservation can leave an earlier completion or progress
      // mark in place. Use a fresh ID even when the wall clock repeats.
      id = Array.from(crypto.getRandomValues(new Uint32Array(2)), word => String(word).padStart(10, "0")).join("");
      db = recoverable ? await openDocs() : null;
      if (db && await settleImport(await readImportRecord(), limit) === "pending") return { ...refused, undone: false };
      if (db) importState = null;
      if (history.length) {
        const saved = await loadHistoryEntries();
        if (saved.status.readOnly) return refused;
        ({ entries: history, leftOut } = fitImportedHistory(saved.entries, history));
      }
      before = await readBeforeImport({ ...plan, history });
      if (!before) return refused;
      if (before.refused) return { ...refused, error: new ImportRefusal(before.refused) };
      if (db) await putImportRecord(db, { id, before, localProgress: before.local.length > 0 });
    } catch {
      return refused;
    }
    try {
      // Hold the space for the mark, so writing it later cannot fail.
      window.localStorage.setItem(IMPORT_DONE_KEY, "-".repeat(id.length));
      reserved = true;
    } catch { /* Without room for a mark, remove the record at the end instead. */ }
    // Returns false while the next start would still undo this import. The mark
    // comes first, before the page can save its session again.
    async function finish(committed) {
      let marked = !db;
      try {
        if (!db) window.localStorage.removeItem(IMPORT_DONE_KEY);
        else if (reserved) {
          window.localStorage.setItem(IMPORT_DONE_KEY, id);
          marked = true;
        }
      } catch { /* The record can say the same. */ }
      if (db && (committed || !marked)) {
        try {
          if (committed) await putImportRecord(db, { id, before, committed });
          else await dropImportRecord();
          return true;
        } catch { /* The mark is enough. */ }
      }
      return marked;
    }
    const local = localWrites(before.local, id, Boolean(db));
    return withStorageWorker(db && { id, before }, async () => {
      try {
        // Notes and History can take time. Keep the exact local values the
        // undo record describes, so a later project write refuses newer work.
        await commit(history, local);
        if (!await finish(true)) throw new Error();
      } catch (error) {
        // A peer can independently have saved a value equal to the backup.
        // While this attempt is alive, undo only the writes it completed.
        const undone = !operation?.unknown && await undoImport({ ...before, local: local.written });
        if (undone) await finish(false);
        return { ok: false, error, undone };
      }
      return { ok: true, error: null, undone: null, leftOut };
    }, limit);
  }
  let started = false;
  try {
    if (navigator.locks) return await navigator.locks.request("pcalc-import", () => { started = true; return holdNotes(() => run(true)); });
  } catch (err) {
    if (started) return { ok: false, error: err, undone: false };
  }
  // Without locks a start could undo an import that another window is running.
  return run(false);
}

/* ========================================================================= */
/* CALENDAR HELPERS                                                          */
/* ========================================================================= */

// The weekend of a stored calendar as ISO weekdays 1-7; other entries are left out.
// An empty list is a deliberate choice of no weekend: every day is a working day, as
// date-core allows. A missing value, or a list without any valid day, means Saturday
// and Sunday. date-core still refuses a repeated day or all seven days.
function calendarWeekend(stored) {
  if (!Array.isArray(stored)) return [6, 7];
  const days = stored.filter((day) => Number.isInteger(day) && day >= 1 && day <= 7);
  return days.length > 0 || stored.length === 0 ? days : [6, 7];
}

export function extractCalendarSpec(settings) {
  const raw = settings?.dateCalendar || DEFAULT_CALENDAR;
  return {
    weekend: calendarWeekend(raw.weekend),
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
  const names = t("cal.shortWeekdays").split("|");
  const sorted = [...spec.weekend].sort((a, b) => a - b);
  const weekendText = sorted.map(day => names[day - 1]).join("/");
  const presetKeys = { us: "modal.settings.presetUs", uk: "modal.settings.presetUk", eg: "modal.settings.presetEg" };
  let holText = t(presetKeys[spec.preset] || "cal.noHolidays");
  if (spec.customHolidays.length > 0) {
    holText += " + " + t("cal.customCount", { n: spec.customHolidays.length });
  }
  // With no weekend there are no weekday names to show.
  return weekendText ? weekendText + " · " + holText : holText;
}

/* ========================================================================= */
/* PERSISTENT 20-SLOT MEMORY BANK & GEOMETRY FIGURES BACKUP (UX-04 / UX-11)  */
/* ========================================================================= */

function sanitizeMemoryBank(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.slots)) return { slots: [] };
  const slots = [];
  for (const s of raw.slots) {
    if (slots.length >= 20) break;
    if (!s || typeof s !== "object" || typeof s.value !== "string" || !s.value || s.value.length > 192) continue;
    slots.push({
      value: s.value,
      ...(typeof s.display === "string" && s.display.length <= 256 ? { display: s.display } : {}),
    });
  }
  return { slots };
}

export function loadMemoryBank() {
  try {
    const raw = window.localStorage.getItem(LS_MEMORY_BANK_KEY);
    if (!raw) return { slots: [] };
    const parsed = JSON.parse(raw);
    if (parsed?.version !== 1) return { slots: [] };
    return sanitizeMemoryBank(parsed.bank);
  } catch {
    return { slots: [] };
  }
}

function canWriteLocal(key, expected) {
  const current = window.localStorage.getItem(key);
  return newerLocalVersion(current) === null && (!expected || expected.get(key) === current);
}

export function saveMemoryBank(bank, expected = null) {
  const clean = sanitizeMemoryBank(bank);
  try {
    if (!canWriteLocal(LS_MEMORY_BANK_KEY, expected)) return false;
    writeLocalPart(window.localStorage, LS_MEMORY_BANK_KEY, JSON.stringify({ version: 1, bank: clean }), expected);
    return true;
  } catch {
    return false;
  }
}

export function exportGeometryFigures() {
  const figures = {};
  let unreadable = 0;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(GEO_FIGURE_PREFIX)) continue;
      const name = k.slice(GEO_FIGURE_PREFIX.length);
      if (!name) continue;
      const raw = window.localStorage.getItem(k);
      if (!raw) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // One unreadable figure must not drop the remaining figures from the backup.
        unreadable += 1;
        continue;
      }
      if (parsed?.version === 1 && parsed.figure) {
        setOwnEntry(figures, name, parsed);
      } else {
        unreadable += 1;
      }
    }
  } catch {
    unreadable += 1;
  }
  return { figures, unreadable };
}

// Every localStorage entry that importing this project writes, with the value.
export function projectLocalValues(project, sessionKey) {
  if (!project) return [];
  const items = Object.entries(project.geometryFigures || {}).map(([name, doc]) => [GEO_FIGURE_PREFIX + name, doc]);
  if (project.memoryBank) items.push([LS_MEMORY_BANK_KEY, { version: 1, bank: sanitizeMemoryBank(project.memoryBank) }]);
  if (sessionKey) {
    for (const [n, doc] of Object.entries(project.statListFiles || {})) items.push([sessionKey + ":lists:" + n, doc]);
    if (project.scientificSession) items.push([sessionKey, { version: 1, document: project.scientificSession }]);
  }
  return items;
}

export function importGeometryFigures(figures, expected = null) {
  if (!figures || typeof figures !== "object") return true;
  try {
    for (const [name, doc] of Object.entries(figures)) {
      if (!name || !doc || typeof doc !== "object") continue;
      if (!canWriteLocal(GEO_FIGURE_PREFIX + name, expected)) return false;
      writeLocalPart(window.localStorage, GEO_FIGURE_PREFIX + name, JSON.stringify(doc), expected);
    }
    return true;
  } catch {
    return false;
  }
}

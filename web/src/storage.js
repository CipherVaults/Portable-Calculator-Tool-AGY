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
  MAX_HISTORY_UNPROTECTED,
  MAX_HISTORY_PROTECTED,
  byteLengthUtf8,
  checkNoteLimits,
  enforceHistoryCaps,
  inspectRawSchemaVersion,
  isProtectedEntry,
  setOwnEntry,
} from "./storage-core.js";

const DB_NAME = "portable-calculator-tool-v1";
const DB_VERSION = 2;
const DOCS_STORE = "docs";
const HISTORY_STORE = "history_entries";
const NOTES_STORE = "notes";
const BACKUPS_STORE = "backups";
const HISTORY_META_KEY = "history_meta";
const HISTORY_COUNTS_KEY = "history_counts";
const LS_PREFIX = "pcalc:v1:";
const LS_MEMORY_BANK_KEY = "pcalc:v1:memoryBank";
const GEO_FIGURE_PREFIX = "pcalc:geometry:figure:";
const MAX_BACKUPS_PER_STEM = 3;
let lastHistoryError = null;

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
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error("IndexedDB open failed"));
    };
  });
  return cachedDbPromise;
}

function openIdbTx(db, stores, mode) {
  if (mode === "readwrite") {
    try {
      return db.transaction(stores, mode, { durability: "relaxed" });
    } catch {
      // Fall back to default options if durability is unsupported.
    }
  }
  return db.transaction(stores, mode);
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
    const records = await idbReq(tx.objectStore(BACKUPS_STORE).getAll());
    return records.filter(record => record.key !== "preserved-mini:docs");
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

  const raw = await idbDocsGet(name);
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
    const valid = await engineCall("settings.validate", check.parsed);
    if (valid.ok !== "true") check.status = "corrupt";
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
  const done = idbTxDone(tx);
  const current = await idbReq(docs.get("settings"));
  const matches = JSON.stringify(current ?? null) === JSON.stringify(expected);
  if (matches) docs.put(json, "settings");
  await done;
  return matches ? "ok" : "conflict";
}

async function commitSettings(fields, { migrate = false, replace = false } = {}) {
  if (getStoreStatus("settings").readOnly) return null;
  const invoke = getStorageTauriInvoke();
  const db = invoke ? null : await openIdb().catch(() => null);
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
      txClear.objectStore(DOCS_STORE).put({ total: 0, protected: 0 }, HISTORY_COUNTS_KEY);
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
    const check = inspectRawSchemaVersion(raw, name);
    if (check.status === "newer") return { ok: false, error: "read_only" };
    if (check.status === "ok" && name === "settings") {
      const valid = await engineCall("settings.validate", check.parsed);
      if (valid.ok === "true") {
        setStoreStatus(name, { status: "ok", readOnly: false, schemaVersion: check.schemaVersion });
        return { ok: true, recovered: true };
      }
    }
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
    const valid = await engineCall("history.validate_entry", wire);
    if (valid.ok !== "true") {
      // Document validation checks newer snapshot versions before shape or size
      // validation. A future profile must never be backed up or cleared.
      const checked = await engineCall("history.validate_doc", {schemaVersion: 1, entries: [wire]});
      if (checked.error?.code === "newer_schema") {
        const futureVersion = Math.max(2, ...Object.values(wire).map((v) => Number(v?.version) || 0));
        return { future: futureVersion };
      }
      if (checked.error?.code === "engine_not_ready") throw new Error("History engine unavailable");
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
async function mutateDesktopHistory(invoke, edit) {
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
      const nextRaw = edit(current);
      const capped = enforceHistoryCaps(nextRaw);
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

// IndexedDB serializes overlapping readwrite transactions across the entire origin.
// Maintain the two cap counts with the rows, then evict oldest-first ONLY for unprotected
// entries (UX-07: NEVER silently evict pinned/marked/noted protected entries).
async function mutateWebHistory(entries, deletedIds, evictedIds = [], patchExisting = false, note = null) {
  lastHistoryError = null;
  let tx;
  try {
    const db = await openIdb();
    // The body, its parent and both history counts must commit together.
    tx = note ? db.transaction([HISTORY_STORE, DOCS_STORE, NOTES_STORE], "readwrite")
      : openIdbTx(db, [HISTORY_STORE, DOCS_STORE], "readwrite");
    const store = tx.objectStore(HISTORY_STORE);
    const docs = tx.objectStore(DOCS_STORE);
    const changes = new Map(entries.map((entry) => [entry.id, entry]));
    for (const id of deletedIds) changes.set(id, null);
    const [counts, oldRows, failure, meta] = await Promise.all([
      idbReq(docs.get(HISTORY_COUNTS_KEY)),
      Promise.all(Array.from(changes.keys(), (id) => idbReq(store.get(id)))),
      note && checkNoteSnapshot(tx, note),
      note && idbReq(docs.get(HISTORY_META_KEY)),
    ]);
    if (note) {
      const row = oldRows[0];
      if (failure) note.error = failure;
      else if (!row) note.error = "conflict";
      else if ((meta != null && inspectRawSchemaVersion(meta).status !== "ok") ||
          row.schemaVersion > CURRENT_SCHEMA_VERSION || historySnapshot(row)?.version > CURRENT_SCHEMA_VERSION)
        note.error = "read_only";
      if (note.error) {
        abortNoteEdit(tx);
        return false;
      }
    }
    if (patchExisting && oldRows.some(needsHistoryMigration)) {
      await idbTxDone(tx);
      const refreshed = await loadHistoryEntries();
      return !refreshed.status.readOnly && mutateWebHistory(entries, deletedIds, evictedIds, true, note);
    }
    const prevCounts = counts ?? { total: 0, protected: 0 };
    let { total, protected: protectedCount } = prevCounts;
    const prevProtectedCount = prevCounts.protected;
    for (const row of oldRows) {
      if (!row) {
        if (patchExisting) {
          tx.abort();
          return false;
        }
        continue;
      }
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
    if (nextProtectedCount > MAX_HISTORY_PROTECTED && nextProtectedCount > prevProtectedCount) {
      lastHistoryError = "protected_cap_reached";
      try {
        tx.abort();
      } catch {
        // ignore abort error
      }
      return false;
    }
    total = nextTotal;
    protectedCount = nextProtectedCount;
    for (const [id, entry] of changes) {
      if (entry) store.put(entry);
      else store.delete(id);
    }
    if (total - protectedCount > MAX_HISTORY_UNPROTECTED) {
      const cursorRequest = store.index("by_timestamp").openCursor();
      await new Promise((resolve, reject) => {
        cursorRequest.onerror = () => reject(cursorRequest.error);
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor || total - protectedCount <= MAX_HISTORY_UNPROTECTED) {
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
    if (note) applyNote(tx.objectStore(NOTES_STORE), note);
    await idbTxDone(tx);
    return true;
  } catch {
    // A synchronous exception while queuing the final request does not
    // by itself abort earlier writes in the same transaction.
    if (note) abortNoteEdit(tx);
    if (!lastHistoryError) lastHistoryError = "write_failed";
    return false;
  }
}

export async function putHistoryEntry(entry, evictedIds) {
  return putHistoryEntriesBatch([entry], evictedIds);
}

// Follow a web Mini's change notification with a fresh read of just the affected keys.
export async function readChangedHistory(ids) {
  const db = await openIdb();
  const store = db.transaction(HISTORY_STORE).objectStore(HISTORY_STORE);
  const rows = (await Promise.all(ids.map((id) => idbReq(store.get(id))))).filter(Boolean);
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

export async function putHistoryEntriesBatch(entries, evictedIds) {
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
  return mutateWebHistory(entries, [], evictedIds);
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

function abortNoteEdit(tx) {
  try { tx?.abort(); } catch { /* The failed request may already have aborted it. */ }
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
      abortNoteEdit(tx);
      return failure || changed ? "changed" : "conflict";
    }
    docs.put(json, "countdowns");
    if (note) applyNote(tx.objectStore(NOTES_STORE), note);
    await idbTxDone(tx);
    return null;
  } catch {
    abortNoteEdit(tx);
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
  if (copy && !(await saveNote(copy)).ok) return "write_failed";
  try {
    // Save before removing any attached body. If the parent write fails,
    // only an unused copy made by this operation can need cleanup.
    const result = await compare(expected, json);
    if (!result.ok) {
      if (copy && (!noteMatches(await loadNote(copy.id, true), copy) || !(await deleteNote(copy.id)).ok))
        return "unconfirmed";
      return result.error || "write_failed";
    }
    if (note?.before && !(await deleteNote(note.id)).ok) {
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
    const db = invoke ? null : await openIdb().catch(() => null);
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
      abortNoteEdit(tx);
      return { ok: false, error: failure || (raw && checked.status !== "ok" ? "read_only" : "conflict") };
    }
    docs.put(JSON.stringify(updated), "countdowns");
    applyNote(tx.objectStore(NOTES_STORE), change);
    await idbTxDone(tx);
    return { ok: true, document: updated };
  } catch {
    abortNoteEdit(tx);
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
      const capped = enforceHistoryCaps(next.entries);
      if (capped.protectedCapExceeded &&
          capped.protectedCount > doc.entries.filter(isProtectedEntry).length) return { error: "protected_cap_reached" };
      next.entries = capped.kept;
    }
    return { expected, next };
  }

  const storeNote = value => value ? saveNote(value) : deleteNote(change.id);
  async function commit() {
    const current = await loadNote(change.id, true);
    if (current?._readOnly) return { ok: false, error: "read_only" };
    if (!noteMatches(current, change.before)) return { ok: false, error: "conflict" };
    let plan = await prepareLink();
    if (plan.error) return { ok: false, error: plan.error };
    const body = await storeNote(change.next);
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
    const now = await loadNote(change.id, true);
    if (!noteMatches(now, change.next) || !(await storeNote(current)).ok) {
      return { ok: false, error: "unconfirmed" };
    }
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
  const names = t("cal.shortWeekdays").split("|");
  const sorted = [...spec.weekend].sort((a, b) => a - b);
  const weekendText = sorted.map(day => names[day - 1]).join("/");
  const presetKeys = { us: "modal.settings.presetUs", uk: "modal.settings.presetUk", eg: "modal.settings.presetEg" };
  let holText = t(presetKeys[spec.preset] || "cal.noHolidays");
  if (spec.customHolidays.length > 0) {
    holText += " + " + t("cal.customCount", { n: spec.customHolidays.length });
  }
  return weekendText + " · " + holText;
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

export function saveMemoryBank(bank) {
  const clean = sanitizeMemoryBank(bank);
  try {
    window.localStorage.setItem(LS_MEMORY_BANK_KEY, JSON.stringify({ version: 1, bank: clean }));
    return true;
  } catch {
    return false;
  }
}

export function exportGeometryFigures() {
  const figures = {};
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
        continue;
      }
      if (parsed?.version === 1 && parsed.figure) {
        setOwnEntry(figures, name, parsed);
      }
    }
  } catch {
    // ignore storage enumeration failures
  }
  return figures;
}

export function snapshotRawGeometryFigures() {
  const snap = {};
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(GEO_FIGURE_PREFIX)) {
        snap[k] = window.localStorage.getItem(k);
      }
    }
  } catch {
    // ignore
  }
  return snap;
}

export function restoreRawGeometryFigures(snap) {
  try {
    const toRemove = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(GEO_FIGURE_PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) window.localStorage.removeItem(k);
    for (const [k, v] of Object.entries(snap || {})) {
      if (typeof v === "string") window.localStorage.setItem(k, v);
    }
    return true;
  } catch {
    return false;
  }
}

export function importGeometryFigures(figures) {
  if (!figures || typeof figures !== "object") return true;
  try {
    for (const [name, doc] of Object.entries(figures)) {
      if (!name || !doc || typeof doc !== "object") continue;
      window.localStorage.setItem(GEO_FIGURE_PREFIX + name, JSON.stringify(doc));
    }
    return true;
  } catch {
    return false;
  }
}

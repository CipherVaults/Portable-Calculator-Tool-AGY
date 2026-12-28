#!/usr/bin/env node
// History retention clean-up with a second window (zero external dependencies, no browser).
//
//   node scripts/history-retention-race-qa.mjs
//
// The automatic clean-up at start-up and after a new period in Settings chooses rows from the
// list that a window has read, then deletes them. Another window can pin, mark, note, re-date
// or delete one of those rows, or choose a longer period, before that deletion is written.
// This script reads both clean-up blocks from the source of web/src/main.js and runs them in a
// separate context against the real web/src/storage.js and web/src/storage-core.js. The second
// window's change is written at exact points:
//   - desktop: an in-memory stand-in for the native store_load and store_save_if commands, with
//     the change just before the latest load, or between the load and the save so that the
//     compare-and-save reports a conflict and tries again;
//   - browser: a minimal in-memory IndexedDB stand-in, with the change committed just before the
//     clean-up's readwrite transaction starts.
// It also checks what must not change: ordinary expired rows still go, explicit deletion still
// removes a pinned row, the stored counts stay right, read-only and newer data are refused, and
// the list shown afterwards matches what storage holds.
//
// Limits: the IndexedDB stand-in runs one transaction at a time, rolls back on abort or a failed
// commit, and refuses a request placed after awaiting anything other than an IndexedDB request.
// It is not a browser, so transaction isolation and durability in real browsers are not tested
// here. The native stand-in compares documents as the desktop store does, but it is not the Rust
// store. Lines marked "info" describe known limits and are not counted.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import * as core from "../web/src/storage-core.js";
import * as storage from "../web/src/storage.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAIN = readFileSync(join(ROOT, "web/src/main.js"), "utf8");
const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const PERIOD = 30;
const CUTOFF = NOW - PERIOD * DAY_MS;
const TIME_LIMIT_MS = 60_000;
const VM_LIMIT = { timeout: 2000 };

const watchdog = setTimeout(() => {
  console.error(`history-retention-race-qa FAIL: time limit of ${TIME_LIMIT_MS / 1000} s exceeded`);
  process.exit(2);
}, TIME_LIMIT_MS);
watchdog.unref();

// ---------------------------------------------------------------------------
// Check runner: every check runs and reports; a thrown error counts as a failure.
// ---------------------------------------------------------------------------
const tally = {};
const failed = [];
async function check(area, label, fn) {
  tally[area] ??= { passed: 0, failed: 0 };
  let problems;
  try {
    problems = (await fn()) || [];
  } catch (err) {
    problems = [`threw ${err?.name || "Error"}: ${String(err?.message || err).slice(0, 160)}`];
  }
  if (problems.length === 0) {
    tally[area].passed += 1;
    console.log(`  ok   [${area}] ${label}`);
  } else {
    tally[area].failed += 1;
    failed.push(`[${area}] ${label}`);
    console.log(`  FAIL [${area}] ${label}`);
    for (const problem of problems.slice(0, 6)) console.log(`         - ${problem}`);
    if (problems.length > 6) console.log(`         - ... ${problems.length - 6} more`);
  }
}
// Describes a known limit. Not counted, and an error here is only reported.
async function info(area, label, fn) {
  let text;
  try {
    text = await fn();
  } catch (err) {
    text = `could not run: ${err?.name || "Error"}: ${String(err?.message || err).slice(0, 160)}`;
  }
  console.log(`  info [${area}] ${label}: ${text}`);
}
const show = (value) => {
  try {
    return JSON.stringify(value)?.slice(0, 160) ?? String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
};
const sorted = (ids) => [...ids].sort();
// Comparisons use the full JSON text; show() is shortened for messages only.
const sameIds = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const tick = () => new Promise((done) => setImmediate(done));

// ---------------------------------------------------------------------------
// Rows: a 30-day period at NOW chooses past-cutoff, old-45, old-60 and old-400.
// ---------------------------------------------------------------------------
function row(id, timestampMs, extra = {}) {
  return {
    id, tool: "percent", calculator: "change", expression: "12 -> 15 " + id, result: "25%",
    timestampMs, pinned: false, mark: null, savedBy: "auto", surface: "main", parentId: null, note: null,
    ...extra,
  };
}
const ago = (days) => NOW - days * DAY_MS;
function fixtureRows() {
  return [
    row("recent-2", ago(2)),
    row("recent-10", ago(10)),
    row("at-cutoff", CUTOFF),
    row("past-cutoff", CUTOFF - 1),
    row("old-45", ago(45)),
    row("old-60", ago(60)),
    row("old-400", ago(400)),
    row("pinned-90", ago(90), { pinned: true }),
    row("marked-120", ago(120), { mark: "star" }),
    row("noted-200", ago(200), { note: { headline: "Exam formula", hasBody: false } }),
  ];
}
const CHOSEN = ["past-cutoff", "old-45", "old-60", "old-400"];
const TARGET = "old-60";
const ALL_IDS = fixtureRows().map((r) => r.id);
const without = (ids, gone) => ids.filter((id) => !gone.includes(id));

// What the second window commits to the 60-day-old row (or to the list) before the deletion.
const UPDATES = {
  pin: (rows) => rows.map((r) => (r.id === TARGET ? { ...r, pinned: true } : r)),
  mark: (rows) => rows.map((r) => (r.id === TARGET ? { ...r, mark: "deadline" } : r)),
  note: (rows) => rows.map((r) => (r.id === TARGET ? { ...r, note: { headline: "Keep this one", hasBody: false } } : r)),
  "newer timestamp": (rows) => rows.map((r) => (r.id === TARGET ? { ...r, timestampMs: ago(10) } : r)),
};
const atCutoffUpdate = (rows) => rows.map((r) => (r.id === TARGET ? { ...r, timestampMs: CUTOFF } : r));

// ---------------------------------------------------------------------------
// Source reading helpers: the text from an anchor through the end of the next block
// ---------------------------------------------------------------------------
function blockFrom(source, start) {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      if (i < 0) break;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i + 2) + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i += 1; i < source.length && source[i] !== ch; i++) {
        if (source[i] === "\\") i += 1;
        else if (ch === "`" && source[i] === "$" && source[i + 1] === "{") throw new Error("template expression in extracted block");
      }
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error("unbalanced block after offset " + start);
}
function sourceBlock(source, anchor) {
  const start = source.indexOf(anchor);
  if (start < 0) throw new Error(`source anchor not found: ${anchor}`);
  if (source.indexOf(anchor, start + 1) >= 0) throw new Error(`source anchor is not unique: ${anchor}`);
  return blockFrom(source, start);
}
const BOOT_BLOCK = () => sourceBlock(MAIN, "// Apply retention policy on boot");
const SETTINGS_BLOCK = () => sourceBlock(MAIN, "const nextRetention = normalizeRetentionDays(settings.historyRetentionDays);");

// ---------------------------------------------------------------------------
// Desktop: in-memory native store (store_load / store_save_if), with hooks
// ---------------------------------------------------------------------------
function nativeStore() {
  const docs = {
    history: JSON.stringify({ schemaVersion: 1, entries: fixtureRows() }),
    settings: JSON.stringify({ schemaVersion: 2, historyMode: "auto", historyRetentionDays: PERIOD }),
  };
  const state = { docs, status: { history: "ok", settings: "ok" }, saveError: null, hooks: [], calls: [], guard: true };
  function arm(kind, name, fn, nth = 1) {
    state.hooks.push({ kind, name, fn, left: nth });
  }
  function runHooks(kind, name) {
    for (const hook of state.hooks) {
      if (hook.kind !== kind || hook.name !== name || hook.left <= 0) continue;
      hook.left -= 1;
      if (hook.left === 0) hook.fn();
    }
  }
  async function invoke(cmd, args = {}) {
    await tick();
    const name = args.name;
    state.calls.push(cmd + ":" + name);
    if (cmd === "store_load") {
      runHooks("load", name);
      const status = state.status[name];
      if (status === "throw") throw new Error("native call failed");
      if (status !== "ok") return { name, status, readOnly: true, doc: null, schemaVersion: status === "newer" ? 2 : null };
      const doc = state.docs[name] ?? null;
      return doc === null
        ? { name, status: "empty", readOnly: false, doc: null, schemaVersion: null }
        : { name, status: "ok", readOnly: false, doc, schemaVersion: 1 };
    }
    if (cmd === "store_save_if") {
      runHooks("save", name);
      if (state.status[name] !== "ok") return { ok: false, error: "read_only" };
      if (state.saveError) return { ok: false, error: state.saveError };
      if ((state.docs[name] ?? null) !== (args.expected ?? null)) return { ok: false, error: "conflict" };
      state.docs[name] = JSON.stringify(JSON.parse(args.json));
      return { ok: true, doc: state.docs[name] };
    }
    // As DocStore::save_history_if_settings (the automatic clean-up saves only through it):
    // settings first, then the history compare-and-save, in one step. Counted as a history save.
    if (cmd === "store_save_history_if_settings" && state.guard) {
      state.calls.push("store_save_if:history");
      runHooks("save", "history");
      if (state.status.settings !== "ok" || state.docs.settings !== args.settings) return { ok: false, error: "conflict" };
      if (state.status.history !== "ok") return { ok: false, error: "read_only" };
      if (state.saveError) return { ok: false, error: state.saveError };
      if ((state.docs.history ?? null) !== (args.expected ?? null)) return { ok: false, error: "conflict" };
      state.docs.history = JSON.stringify(JSON.parse(args.json));
      return { ok: true, doc: state.docs.history };
    }
    return { ok: false, error: "unknown_doc" };
  }
  const historyRows = () => JSON.parse(state.docs.history).entries;
  // The second window's committed change to the history document.
  const editHistory = (fn) => {
    state.docs.history = JSON.stringify({ schemaVersion: 1, entries: fn(historyRows()) });
  };
  const setRetention = (days) => {
    state.docs.settings = JSON.stringify({ ...JSON.parse(state.docs.settings), historyRetentionDays: days });
  };
  return { state, invoke, arm, historyRows, editHistory, setRetention };
}

function useDesktop(native) {
  storage.resetStorageCacheForTest();
  delete globalThis.indexedDB;
  globalThis.window = { __TAURI__: { core: { invoke: native.invoke } }, localStorage: memoryStorage() };
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

// ---------------------------------------------------------------------------
// Browser: minimal in-memory IndexedDB stand-in
// ---------------------------------------------------------------------------
function domError(name) {
  const err = new Error(name);
  err.name = name;
  return err;
}
class FakeRequest {
  constructor(transaction) {
    this.transaction = transaction;
    this.result = undefined;
    this.error = null;
    this.readyState = "pending";
    this.onsuccess = null;
    this.onerror = null;
    this.onupgradeneeded = null;
  }
}
class FakeIndexedDB {
  constructor() {
    this.databases = new Map();
    this.waiting = [];
    this.running = null;
    this.startHooks = [];
    this.commitFailures = [];
    this.started = [];
  }
  open(name, version) {
    const req = new FakeRequest(null);
    setImmediate(() => {
      let data = this.databases.get(name);
      if (!data) {
        data = { version: 0, stores: new Map() };
        this.databases.set(name, data);
      }
      const db = new FakeDB(this, data);
      req.result = db;
      if (version > data.version) {
        data.version = version;
        db.upgrading = true;
        req.onupgradeneeded?.({ target: req });
        db.upgrading = false;
      }
      req.readyState = "done";
      req.onsuccess?.({ target: req });
    });
    return req;
  }
  // Run `fn` just before the first matching transaction starts, as a commit by another window.
  armStart(match, fn) {
    this.startHooks.push({ match, fn, used: false });
  }
  armCommitFailure(match, name = "QuotaExceededError") {
    this.commitFailures.push({ match, name, used: false });
  }
  enqueue(tx) {
    this.waiting.push(tx);
    this.next();
  }
  next() {
    while (this.waiting.length && this.waiting[0].done) this.waiting.shift();
    if (this.running || this.waiting.length === 0) return;
    this.running = this.waiting.shift();
    this.started.push(this.running.mode + ":" + this.running.objectStoreNames.join("+"));
    for (const hook of this.startHooks) {
      if (!hook.used && hook.match(this.running)) {
        hook.used = true;
        hook.fn();
      }
    }
    this.running.begin();
  }
  finished(tx) {
    if (this.running === tx) this.running = null;
    setImmediate(() => this.next());
  }
  commitFailure(tx) {
    const hit = this.commitFailures.find((f) => !f.used && f.match(tx));
    if (!hit) return null;
    hit.used = true;
    return domError(hit.name);
  }
}
class FakeDB {
  constructor(factory, data) {
    this.factory = factory;
    this.data = data;
    this.upgrading = false;
    this.onversionchange = null;
  }
  get objectStoreNames() {
    const names = [...this.data.stores.keys()];
    return { contains: (n) => names.includes(n), length: names.length, item: (i) => names[i] ?? null };
  }
  createObjectStore(name, options = {}) {
    if (!this.upgrading) throw domError("InvalidStateError");
    const store = { keyPath: options.keyPath ?? null, indexes: new Map(), records: new Map() };
    this.data.stores.set(name, store);
    return { createIndex: (indexName, keyPath) => store.indexes.set(indexName, keyPath) };
  }
  transaction(names, mode = "readonly") {
    const list = Array.isArray(names) ? [...names] : [names];
    for (const n of list) if (!this.data.stores.has(n)) throw domError("NotFoundError");
    const tx = new FakeTransaction(this, list, mode);
    this.factory.enqueue(tx);
    return tx;
  }
  close() {}
}
class FakeTransaction {
  constructor(db, names, mode) {
    this.db = db;
    this.objectStoreNames = names;
    this.mode = mode;
    this.error = null;
    this.oncomplete = null;
    this.onerror = null;
    this.onabort = null;
    this.active = true;
    this.begun = false;
    this.executing = false;
    this.done = false;
    this.pending = [];
    this.journal = [];
    // Active for the rest of the task that created it, including its promise reactions.
    setImmediate(() => {
      this.active = false;
      this.pump();
    });
  }
  begin() {
    this.begun = true;
    this.pump();
  }
  objectStore(name) {
    if (this.done) throw domError("InvalidStateError");
    if (!this.objectStoreNames.includes(name)) throw domError("NotFoundError");
    return new FakeStore(this, this.db.data.stores.get(name));
  }
  request(run, req = new FakeRequest(this)) {
    if (this.done || !this.active) throw domError("TransactionInactiveError");
    this.pending.push({ req, run });
    return req;
  }
  write(store, key, value) {
    if (this.mode !== "readwrite") throw domError("ReadOnlyError");
    this.journal.push([store, key, store.records.has(key) ? store.records.get(key) : undefined, store.records.has(key)]);
    if (value === undefined) store.records.delete(key);
    else store.records.set(key, structuredClone(value));
  }
  rollback() {
    for (const [store, key, old, had] of this.journal.reverse()) {
      if (had) store.records.set(key, old);
      else store.records.delete(key);
    }
    this.journal = [];
  }
  pump() {
    if (!this.begun || this.executing || this.done) return;
    const op = this.pending.shift();
    if (op) {
      this.executing = true;
      setImmediate(() => {
        if (this.done) return;
        let failure = null;
        try {
          op.req.result = op.run(op.req);
        } catch (err) {
          failure = err;
        }
        op.req.readyState = "done";
        this.active = true;
        if (failure) {
          op.req.error = failure;
          op.req.onerror?.({ target: op.req });
        } else {
          op.req.onsuccess?.({ target: op.req });
        }
        setImmediate(() => {
          this.active = false;
          this.executing = false;
          if (failure && !this.done) this.fail(failure);
          else this.pump();
        });
      });
      return;
    }
    if (!this.active) this.commit();
  }
  commit() {
    const failure = this.db.factory.commitFailure(this);
    if (failure) return this.fail(failure);
    this.done = true;
    this.journal = [];
    setImmediate(() => this.oncomplete?.({ target: this }));
    this.db.factory.finished(this);
  }
  fail(error) {
    this.rollback();
    this.done = true;
    this.error = error;
    this.pending = [];
    setImmediate(() => this.onabort?.({ target: this }));
    this.db.factory.finished(this);
  }
  abort() {
    if (this.done) throw domError("InvalidStateError");
    this.rollback();
    this.done = true;
    this.pending = [];
    setImmediate(() => this.onabort?.({ target: this }));
    this.db.factory.finished(this);
  }
}
class FakeStore {
  constructor(tx, store) {
    this.tx = tx;
    this.store = store;
  }
  keyOf(value, key) {
    return this.store.keyPath ? value?.[this.store.keyPath] : key;
  }
  get(key) {
    return this.tx.request(() => structuredClone(this.store.records.get(key)));
  }
  getKey(key) {
    return this.tx.request(() => (this.store.records.has(key) ? key : undefined));
  }
  getAll() {
    return this.tx.request(() => [...this.store.records.keys()].sort().map((k) => structuredClone(this.store.records.get(k))));
  }
  getAllKeys() {
    return this.tx.request(() => [...this.store.records.keys()].sort());
  }
  put(value, key) {
    return this.tx.request(() => {
      const k = this.keyOf(value, key);
      this.tx.write(this.store, k, value);
      return k;
    });
  }
  add(value, key) {
    return this.tx.request(() => {
      const k = this.keyOf(value, key);
      if (this.store.records.has(k)) throw domError("ConstraintError");
      this.tx.write(this.store, k, value);
      return k;
    });
  }
  delete(key) {
    return this.tx.request(() => {
      if (this.store.records.has(key)) this.tx.write(this.store, key, undefined);
      return undefined;
    });
  }
  clear() {
    return this.tx.request(() => {
      for (const k of [...this.store.records.keys()]) this.tx.write(this.store, k, undefined);
      return undefined;
    });
  }
  index(name) {
    const keyPath = this.store.indexes.get(name);
    if (!keyPath) throw domError("NotFoundError");
    return {
      openCursor: () => {
        const order = [...this.store.records.entries()]
          .filter(([, v]) => typeof v?.[keyPath] === "number")
          .sort(([ka, a], [kb, b]) => a[keyPath] - b[keyPath] || (ka < kb ? -1 : ka > kb ? 1 : 0))
          .map(([k]) => k);
        let position = -1;
        let req = null;
        const advance = () => {
          do position += 1;
          while (position < order.length && !this.store.records.has(order[position]));
          if (position >= order.length) return null;
          const primaryKey = order[position];
          return {
            primaryKey,
            key: this.store.records.get(primaryKey)[keyPath],
            value: structuredClone(this.store.records.get(primaryKey)),
            delete: () => this.delete(primaryKey),
            // The next position arrives as another success event on the same request.
            continue: () => { this.tx.request(advance, req); },
          };
        };
        req = this.tx.request(advance);
        return req;
      },
    };
  }
}

const DB_NAME = "portable-calculator-tool-v1";
// The layout openIdb() creates, filled directly, as an earlier session would have left it.
function webStore() {
  const idb = new FakeIndexedDB();
  const stores = new Map([
    ["docs", { keyPath: null, indexes: new Map(), records: new Map() }],
    ["history_entries", { keyPath: "id", indexes: new Map([["by_timestamp", "timestampMs"], ["by_tool", "tool"]]), records: new Map() }],
    ["notes", { keyPath: "id", indexes: new Map(), records: new Map() }],
    ["backups", { keyPath: "key", indexes: new Map(), records: new Map() }],
  ]);
  idb.databases.set(DB_NAME, { version: 2, stores });
  const history = stores.get("history_entries").records;
  const docs = stores.get("docs").records;
  for (const r of fixtureRows()) history.set(r.id, structuredClone(r));
  docs.set("settings", JSON.stringify({ schemaVersion: 2, historyMode: "auto", historyRetentionDays: PERIOD }));
  docs.set("history_meta", JSON.stringify({ schemaVersion: 1 }));
  const recount = () => {
    const all = [...history.values()];
    docs.set("history_counts", { total: all.length, protected: all.filter(core.isProtectedEntry).length });
  };
  recount();
  const historyRows = () => [...history.values()].map((r) => structuredClone(r));
  // The second window's committed change, with the counts its own transaction keeps.
  const editHistory = (fn) => {
    const next = fn(historyRows());
    history.clear();
    for (const r of next) history.set(r.id, structuredClone(r));
    recount();
  };
  const setRetention = (days) => {
    docs.set("settings", JSON.stringify({ ...JSON.parse(docs.get("settings")), historyRetentionDays: days }));
  };
  const counts = () => structuredClone(docs.get("history_counts"));
  const isCleanup = (tx) => tx.mode === "readwrite" && tx.objectStoreNames.includes("history_entries");
  return { idb, docs, historyRows, editHistory, setRetention, counts, isCleanup };
}

function useWeb(web) {
  storage.resetStorageCacheForTest();
  globalThis.window = { localStorage: memoryStorage() };
  globalThis.indexedDB = web.idb;
}

// ---------------------------------------------------------------------------
// Running one of the main.js clean-up blocks with the real storage functions
// ---------------------------------------------------------------------------
async function runCleanup(block, { rows, beforeReload = null }) {
  const loadHistoryEntries = async () => {
    beforeReload?.();
    return storage.loadHistoryEntries();
  };
  const sandbox = {
    rows,
    settings: { historyRetentionDays: PERIOD },
    prevRetention: null,
    // Other start-up state the block may read: no import is being undone in another window.
    importRecovery: null,
    Date,
    getStoreStatus: storage.getStoreStatus,
    normalizeRetentionDays: core.normalizeRetentionDays,
    pruneHistoryByRetention: core.pruneHistoryByRetention,
    deleteHistoryEntriesBatch: storage.deleteHistoryEntriesBatch,
    pruneExpiredHistoryEntries: storage.pruneExpiredHistoryEntries,
    loadHistoryEntries,
  };
  const code = `(async () => {
let historyEntries = rows;
async function reloadSharedHistory() { historyEntries = (await loadHistoryEntries()).entries; }
function renderHistory() {}
${block}
return historyEntries;
})()`;
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    return [...(await vm.runInNewContext(code, sandbox, VM_LIMIT))];
  } finally {
    Date.now = realNow;
  }
}

async function desktopRun(block, setup) {
  const native = nativeStore();
  useDesktop(native);
  const first = await storage.loadHistoryEntries();
  setup?.(native);
  const shown = await runCleanup(block, { rows: first.entries });
  return { native, shown, stored: native.historyRows() };
}

async function webRun(block, setup) {
  const web = webStore();
  useWeb(web);
  const first = await storage.loadHistoryEntries();
  if (first.status.readOnly) throw new Error("web stand-in loaded read-only: " + show(first.status));
  setup?.(web);
  let countsBeforeReload = null;
  const shown = await runCleanup(block, {
    rows: first.entries,
    beforeReload: () => { countsBeforeReload ??= web.counts(); },
  });
  countsBeforeReload ??= web.counts();
  return { web, shown, stored: web.historyRows(), countsBeforeReload };
}

function expectStored(stored, ids, problems, label = "storage") {
  const have = stored.map((r) => r.id);
  if (!sameIds(have, ids)) {
    const lost = ids.filter((id) => !have.includes(id));
    const extra = have.filter((id) => !ids.includes(id));
    problems.push(`${label}: ${lost.length ? "deleted " + show(lost) : ""}${lost.length && extra.length ? ", " : ""}${extra.length ? "kept " + show(extra) : ""}`);
  }
}
// The list a window shows after the clean-up must be what storage holds: no row deleted
// elsewhere comes back, and a row kept or changed elsewhere shows its stored fields.
function expectShownMatchesStored(shown, stored, problems) {
  const key = (r) => JSON.stringify([r.id, r.timestampMs, Boolean(r.pinned), r.mark ?? null, r.note ?? null]);
  const a = shown.map(key).sort();
  const b = stored.map(key).sort();
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    const ids = shown.map((r) => r.id);
    const storedIds = stored.map((r) => r.id);
    const extra = ids.filter((id) => !storedIds.includes(id));
    const missing = storedIds.filter((id) => !ids.includes(id));
    const stale = shown.filter((r) => storedIds.includes(r.id) && key(r) !== key(stored.find((s) => s.id === r.id))).map((r) => r.id);
    problems.push(`list differs from storage: shows deleted ${show(extra)}, hides stored ${show(missing)}, stale ${show(stale)}`);
  }
}
function expectCounts(counts, stored, problems) {
  const want = { total: stored.length, protected: stored.filter(core.isProtectedEntry).length };
  if (counts?.total !== want.total || counts?.protected !== want.protected) {
    problems.push(`history_counts ${show(counts)} but storage holds ${show(want)}`);
  }
}

// ---------------------------------------------------------------------------
// PART 0: The IndexedDB stand-in keeps the rules the browser checks rely on
// ---------------------------------------------------------------------------
async function standInChecks() {
  const area = "stand-in";
  const open = async () => {
    const web = webStore();
    const req = web.idb.open(DB_NAME, 2);
    const db = await new Promise((done, fail) => { req.onsuccess = () => done(req.result); req.onerror = () => fail(req.error); });
    const wait = (r) => new Promise((done, fail) => { r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
    const finished = (tx) => new Promise((done, fail) => { tx.oncomplete = done; tx.onabort = () => fail(tx.error || domError("AbortError")); });
    return { web, db, wait, finished };
  };
  await check(area, "a request placed after awaiting anything but an IndexedDB request is refused", async () => {
    const problems = [];
    const { db, wait } = await open();
    const tx = db.transaction(["docs"], "readwrite");
    const pending = wait(tx.objectStore("docs").get("settings"));
    await new Promise((done) => setImmediate(done));
    try {
      tx.objectStore("docs").put("x", "late");
      problems.push("a put after awaiting a timer was accepted while the transaction was still open");
    } catch (err) {
      if (err.name !== "TransactionInactiveError") problems.push(`open transaction threw ${err.name}`);
    }
    await pending;
    await new Promise((done) => setTimeout(done, 5));
    try {
      tx.objectStore("docs").put("x", "later");
      problems.push("a put after the transaction finished was accepted");
    } catch (err) {
      if (err.name !== "InvalidStateError") problems.push(`finished transaction threw ${err.name}`);
    }
    return problems;
  });
  await check(area, "abort and a failed commit roll back every write of the transaction", async () => {
    const problems = [];
    const { web, db, wait, finished } = await open();
    const a = db.transaction(["history_entries", "docs"], "readwrite");
    a.objectStore("history_entries").delete("old-60");
    a.objectStore("docs").put({ total: 0, protected: 0 }, "history_counts");
    await wait(a.objectStore("docs").get("settings"));
    if (web.historyRows().some((r) => r.id === "old-60")) problems.push("the delete had not run before the abort");
    a.abort();
    web.idb.armCommitFailure(() => true);
    const b = db.transaction(["history_entries"], "readwrite");
    b.objectStore("history_entries").delete("old-45");
    await finished(b).then(() => problems.push("the failed commit completed"), () => {});
    if (!web.historyRows().some((r) => r.id === "old-60") || !web.historyRows().some((r) => r.id === "old-45")) problems.push("a rolled-back delete stayed");
    if (web.counts().total !== ALL_IDS.length) problems.push(`counts became ${show(web.counts())}`);
    return problems;
  });
  await check(area, "transactions run one at a time in the order they were created", async () => {
    const { db, wait, finished } = await open();
    const order = [];
    const a = db.transaction(["docs"], "readwrite");
    const b = db.transaction(["docs"], "readwrite");
    wait(b.objectStore("docs").get("settings")).then(() => order.push("b"));
    wait(a.objectStore("docs").get("settings")).then(() => order.push("a"));
    await Promise.all([finished(a), finished(b)]);
    return JSON.stringify(order) === JSON.stringify(["a", "b"]) ? [] : [`ran in order ${show(order)}`];
  });
}

// ---------------------------------------------------------------------------
// PART 1: Which rows the clean-up chooses (pure, unchanged behaviour)
// ---------------------------------------------------------------------------
async function selectionChecks() {
  const area = "selection";
  await check(area, "a 30-day period chooses only unprotected rows older than the cutoff", () => {
    const { prunedIds } = core.pruneHistoryByRetention(fixtureRows(), PERIOD, NOW);
    return sameIds(prunedIds, CHOSEN) ? [] : [`chose ${show(prunedIds)}, expected ${show(CHOSEN)}`];
  });
  await check(area, "protected rows and a row exactly at the cutoff are never chosen", () => {
    const problems = [];
    for (const days of [30, 90, 365]) {
      const { prunedIds } = core.pruneHistoryByRetention(fixtureRows(), days, NOW);
      for (const id of ["pinned-90", "marked-120", "noted-200", "at-cutoff", "recent-2", "recent-10"]) {
        if (prunedIds.includes(id)) problems.push(`${days} days chose ${id}`);
      }
    }
    const edge = core.pruneHistoryByRetention([row("edge", CUTOFF), row("edge-1", CUTOFF - 1)], PERIOD, NOW).prunedIds;
    if (!sameIds(edge, ["edge-1"])) problems.push(`at and 1 ms past the cutoff chose ${show(edge)}`);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 2: Desktop clean-up with the native compare-and-save
// ---------------------------------------------------------------------------
const AFTER_PLAIN = without(ALL_IDS, CHOSEN);

async function desktopChecks() {
  for (const [blockName, block] of [["start-up", BOOT_BLOCK], ["Settings", SETTINGS_BLOCK]]) {
    const area = `desktop ${blockName}`;
    const run = (setup) => desktopRun(block(), setup);

    await check(area, "control: expired unprotected rows are deleted and the list matches storage", async () => {
      const problems = [];
      const { shown, stored } = await run();
      expectStored(stored, AFTER_PLAIN, problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    for (const [name, update] of Object.entries(UPDATES)) {
      for (const [timing, kind] of [["just before the latest load", "load"], ["on the conflict retry", "save"]]) {
        await check(area, `${name} by the other window ${timing} keeps ${TARGET}`, async () => {
          const problems = [];
          const { shown, stored } = await run((native) => native.arm(kind, "history", () => native.editHistory(update)));
          expectStored(stored, [...AFTER_PLAIN, TARGET], problems);
          expectShownMatchesStored(shown, stored, problems);
          return problems;
        });
      }
    }
    if (blockName === "Settings") continue;

    await check(area, `${TARGET} re-dated exactly to the cutoff on the conflict retry is kept`, async () => {
      const problems = [];
      const { stored } = await run((native) => native.arm("save", "history", () => native.editHistory(atCutoffUpdate)));
      expectStored(stored, [...AFTER_PLAIN, TARGET], problems);
      return problems;
    });

    await check(area, "control: a chosen row deleted by the other window stays deleted", async () => {
      const problems = [];
      const { shown, stored } = await run((native) => native.arm("save", "history", () => native.editHistory((rows) => rows.filter((r) => r.id !== TARGET))));
      expectStored(stored, AFTER_PLAIN, problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    await check(area, "a row deleted or added by the other window is shown as storage holds it", async () => {
      const problems = [];
      const { shown, stored } = await run((native) => native.arm("load", "history", () =>
        native.editHistory((rows) => [...rows.filter((r) => r.id !== "recent-10"), row("added-now", NOW)])));
      expectStored(stored, [...without(AFTER_PLAIN, ["recent-10"]), "added-now"], problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    await check(area, "period changed to Forever by the other window before the latest load deletes nothing", async () => {
      const problems = [];
      const { stored } = await run((native) => native.arm("load", "history", () => native.setRetention(null)));
      expectStored(stored, ALL_IDS, problems);
      return problems;
    });

    await check(area, "period changed to 1 year by the other window deletes only rows older than 1 year", async () => {
      const problems = [];
      const { stored } = await run((native) => native.arm("load", "history", () => native.setRetention(365)));
      expectStored(stored, without(ALL_IDS, ["old-400"]), problems);
      return problems;
    });

    await info(area, "period changed to Forever after the period was read, while the history is saved", async () => {
      const { stored } = await run((native) => native.arm("save", "history", () => native.setRetention(null)));
      const gone = without(ALL_IDS, stored.map((r) => r.id));
      return `deleted ${show(gone)}. The period and the history are two native documents; one compare-and-save cannot cover both`;
    });

    await check(area, "a refused write deletes nothing and the list shows what storage holds", async () => {
      const problems = [];
      const { shown, stored } = await run((native) => { native.state.saveError = "write_failed"; });
      expectStored(stored, ALL_IDS, problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    await check(area, "conflicts on every attempt delete nothing and the list shows what storage holds", async () => {
      const problems = [];
      const { native, shown, stored } = await run((native) => { native.state.saveError = "conflict"; });
      expectStored(stored, ALL_IDS, problems);
      expectShownMatchesStored(shown, stored, problems);
      const saves = native.state.calls.filter((c) => c === "store_save_if:history").length;
      if (saves > 51) problems.push(`${saves} save attempts, more than the 51 the store loop allows`);
      return problems;
    });

    await check(area, "control: history that became newer before the save is refused untouched", async () => {
      const problems = [];
      const { native, stored } = await run((native) => native.arm("load", "history", () => { native.state.status.history = "newer"; }));
      expectStored(stored, ALL_IDS, problems);
      if (native.state.calls.includes("store_save_if:history")) problems.push("a save was attempted on newer history");
      if (!storage.getStoreStatus("history").readOnly) problems.push("history status is not read-only");
      return problems;
    });

    await check(area, "control: read-only history is not cleaned up", async () => {
      const problems = [];
      const native = nativeStore();
      useDesktop(native);
      const first = await storage.loadHistoryEntries();
      native.state.status.history = "newer";
      await storage.loadHistoryEntries();
      native.state.status.history = "ok";
      const shown = await runCleanup(block(), { rows: first.entries });
      expectStored(native.historyRows(), ALL_IDS, problems);
      if (native.state.calls.includes("store_save_if:history")) problems.push("a save was attempted while read-only");
      if (shown.length !== ALL_IDS.length) problems.push(`list changed to ${shown.length} rows`);
      return problems;
    });

    await check(area, "control: a failed read after the clean-up keeps the rows that were read, minus those deleted", async () => {
      const problems = [];
      const { native, shown } = await run((native) => native.arm("load", "history", () => { native.state.status.history = "throw"; }, 2));
      expectStored(native.historyRows(), AFTER_PLAIN, problems);
      if (!sameIds(shown.map((r) => r.id), AFTER_PLAIN)) problems.push(`list shows ${show(shown.map((r) => r.id))}`);
      return problems;
    });
  }

  const area = "desktop explicit";
  await check(area, "control: explicit deletion still removes a pinned row", async () => {
    const problems = [];
    const native = nativeStore();
    useDesktop(native);
    await storage.loadHistoryEntries();
    const ok = await storage.deleteHistoryEntriesBatch(["pinned-90", "recent-2"]);
    if (ok !== true) problems.push(`deleteHistoryEntriesBatch returned ${show(ok)}`);
    expectStored(native.historyRows(), without(ALL_IDS, ["pinned-90", "recent-2"]), problems);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 3: Browser clean-up with IndexedDB (stand-in)
// ---------------------------------------------------------------------------
async function webChecks() {
  for (const [blockName, block] of [["start-up", BOOT_BLOCK], ["Settings", SETTINGS_BLOCK]]) {
    const area = `web ${blockName}`;
    const run = (setup) => webRun(block(), setup);
    const beforeCleanup = (web, fn) => web.idb.armStart(web.isCleanup, fn);

    await check(area, "control: expired unprotected rows are deleted, counts and list match storage", async () => {
      const problems = [];
      const { shown, stored, countsBeforeReload } = await run();
      expectStored(stored, AFTER_PLAIN, problems);
      expectCounts(countsBeforeReload, stored, problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    for (const [name, update] of Object.entries(UPDATES)) {
      await check(area, `${name} by the other window just before the clean-up transaction keeps ${TARGET}`, async () => {
        const problems = [];
        const { shown, stored, countsBeforeReload } = await run((web) => beforeCleanup(web, () => web.editHistory(update)));
        expectStored(stored, [...AFTER_PLAIN, TARGET], problems);
        expectCounts(countsBeforeReload, stored, problems);
        expectShownMatchesStored(shown, stored, problems);
        return problems;
      });
    }
    if (blockName === "Settings") continue;

    await check(area, `${TARGET} re-dated exactly to the cutoff is kept`, async () => {
      const problems = [];
      const { stored, countsBeforeReload } = await run((web) => beforeCleanup(web, () => web.editHistory(atCutoffUpdate)));
      expectStored(stored, [...AFTER_PLAIN, TARGET], problems);
      expectCounts(countsBeforeReload, stored, problems);
      return problems;
    });

    await check(area, "control: a chosen row deleted by the other window stays deleted, counts right", async () => {
      const problems = [];
      const { shown, stored, countsBeforeReload } = await run((web) => beforeCleanup(web, () => web.editHistory((rows) => rows.filter((r) => r.id !== TARGET))));
      expectStored(stored, AFTER_PLAIN, problems);
      expectCounts(countsBeforeReload, stored, problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    await check(area, "a row deleted or added by the other window is shown as storage holds it", async () => {
      const problems = [];
      const { shown, stored } = await run((web) => beforeCleanup(web, () =>
        web.editHistory((rows) => [...rows.filter((r) => r.id !== "recent-10"), row("added-now", NOW)])));
      expectStored(stored, [...without(AFTER_PLAIN, ["recent-10"]), "added-now"], problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    await check(area, "period changed to Forever by the other window before the transaction deletes nothing", async () => {
      const problems = [];
      const { stored, countsBeforeReload } = await run((web) => beforeCleanup(web, () => web.setRetention(null)));
      expectStored(stored, ALL_IDS, problems);
      expectCounts(countsBeforeReload, stored, problems);
      return problems;
    });

    await check(area, "period changed to 1 year by the other window deletes only rows older than 1 year", async () => {
      const problems = [];
      const { stored, countsBeforeReload } = await run((web) => beforeCleanup(web, () => web.setRetention(365)));
      expectStored(stored, without(ALL_IDS, ["old-400"]), problems);
      expectCounts(countsBeforeReload, stored, problems);
      return problems;
    });

    await check(area, "history marked newer by the other window before the transaction is left untouched", async () => {
      const problems = [];
      const { stored } = await run((web) => beforeCleanup(web, () => web.docs.set("history_meta", JSON.stringify({ schemaVersion: 2 }))));
      expectStored(stored, ALL_IDS, problems);
      return problems;
    });

    await check(area, `a newer-schema ${TARGET} written by the other window is left untouched`, async () => {
      const problems = [];
      const { stored } = await run((web) => beforeCleanup(web, () =>
        web.editHistory((rows) => rows.map((r) => (r.id === TARGET ? { ...r, schemaVersion: 2 } : r)))));
      expectStored(stored, [...AFTER_PLAIN, TARGET], problems);
      return problems;
    });

    await check(area, "a failed commit deletes nothing and the list shows what storage holds", async () => {
      const problems = [];
      const { shown, stored, countsBeforeReload } = await run((web) => web.idb.armCommitFailure(web.isCleanup));
      expectStored(stored, ALL_IDS, problems);
      expectCounts(countsBeforeReload, stored, problems);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });

    await check(area, "control: a failed read after the clean-up keeps the rows that were read, minus those deleted", async () => {
      const problems = [];
      let seen = 0;
      const { shown, stored } = await run((web) => web.idb.armCommitFailure((tx) => web.isCleanup(tx) && ++seen === 2, "UnknownError"));
      expectStored(stored, AFTER_PLAIN, problems);
      if (!sameIds(shown.map((r) => r.id), AFTER_PLAIN)) problems.push(`list shows ${show(shown.map((r) => r.id))}`);
      return problems;
    });

    await check(area, "control: read-only history is not cleaned up", async () => {
      const problems = [];
      const web = webStore();
      useWeb(web);
      const first = await storage.loadHistoryEntries();
      web.docs.set("history_meta", JSON.stringify({ schemaVersion: 2 }));
      await storage.loadHistoryEntries();
      web.docs.set("history_meta", JSON.stringify({ schemaVersion: 1 }));
      const before = web.idb.started.length;
      await runCleanup(block(), { rows: first.entries });
      expectStored(web.historyRows(), ALL_IDS, problems);
      const writes = web.idb.started.slice(before).filter((t) => t.startsWith("readwrite:") && t.includes("history_entries"));
      if (writes.length) problems.push(`opened ${writes.length} readwrite history transaction(s) while read-only`);
      return problems;
    });
  }

  const area = "web explicit";
  await check(area, "control: explicit deletion still removes a pinned row and keeps counts right", async () => {
    const problems = [];
    const web = webStore();
    useWeb(web);
    await storage.loadHistoryEntries();
    const ok = await storage.deleteHistoryEntriesBatch(["pinned-90", "recent-2"]);
    if (ok !== true) problems.push(`deleteHistoryEntriesBatch returned ${show(ok)}`);
    const stored = web.historyRows();
    expectStored(stored, without(ALL_IDS, ["pinned-90", "recent-2"]), problems);
    expectCounts(web.counts(), stored, problems);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 4: The clean-up result and the source of both call sites
// ---------------------------------------------------------------------------
async function contractChecks() {
  const area = "contract";
  const exported = () => (typeof storage.pruneExpiredHistoryEntries === "function" ? [] : ["web/src/storage.js does not export pruneExpiredHistoryEntries"]);

  await check(area, "both automatic clean-ups delete through pruneExpiredHistoryEntries, not deleteHistoryEntriesBatch", () => {
    const problems = [];
    for (const [name, block] of [["start-up", BOOT_BLOCK()], ["Settings", SETTINGS_BLOCK()]]) {
      if (/deleteHistoryEntriesBatch\s*\(/.test(block)) problems.push(`${name} clean-up calls deleteHistoryEntriesBatch`);
      if (!/pruneExpiredHistoryEntries\s*\(/.test(block)) problems.push(`${name} clean-up does not call pruneExpiredHistoryEntries`);
      if (/historyEntries\s*=\s*pruned\.kept/.test(block)) problems.push(`${name} clean-up shows its own list instead of reading storage`);
    }
    return problems;
  });

  await check(area, "desktop: the result names exactly the rows deleted by the committed attempt", async () => {
    const problems = exported();
    if (problems.length) return problems;
    const native = nativeStore();
    useDesktop(native);
    await storage.loadHistoryEntries();
    native.arm("save", "history", () => native.editHistory(UPDATES.pin));
    const result = await storage.pruneExpiredHistoryEntries(CHOSEN, PERIOD, NOW);
    const want = without(CHOSEN, [TARGET]);
    if (result?.ok !== true) problems.push(`ok is ${show(result?.ok)}`);
    if (!sameIds(result?.deletedIds ?? [], want)) problems.push(`deletedIds ${show(result?.deletedIds)}, expected ${show(want)}`);
    expectStored(native.historyRows(), [...AFTER_PLAIN, TARGET], problems);
    const failedRun = nativeStore();
    useDesktop(failedRun);
    await storage.loadHistoryEntries();
    failedRun.state.saveError = "write_failed";
    const refused = await storage.pruneExpiredHistoryEntries(CHOSEN, PERIOD, NOW);
    if (refused?.ok !== false || refused?.deletedIds?.length !== 0) problems.push(`refused write returned ${show(refused)}`);
    return problems;
  });

  await check(area, "a period Settings does not offer, or a time that is not a number, deletes nothing", async () => {
    const problems = exported();
    if (problems.length) return problems;
    for (const [days, now] of [[undefined, NOW], [Number.NaN, NOW], [1, NOW], [0, NOW], ["30", NOW], [PERIOD, Number.NaN], [PERIOD, "now"]]) {
      const native = nativeStore();
      useDesktop(native);
      await storage.loadHistoryEntries();
      const result = await storage.pruneExpiredHistoryEntries(CHOSEN, days, now);
      if (result?.deletedIds?.length !== 0 || native.historyRows().length !== ALL_IDS.length) {
        problems.push(`period ${show(days)} at ${show(now)} deleted ${show(result?.deletedIds)}`);
      }
    }
    return problems;
  });

  await check(area, "web: the result names exactly the rows deleted, and only ids it was given go", async () => {
    const problems = exported();
    if (problems.length) return problems;
    const web = webStore();
    useWeb(web);
    await storage.loadHistoryEntries();
    web.idb.armStart(web.isCleanup, () => web.editHistory(UPDATES.mark));
    const result = await storage.pruneExpiredHistoryEntries(["old-45", TARGET, "missing-id", "recent-2"], PERIOD, NOW);
    if (result?.ok !== true) problems.push(`ok is ${show(result?.ok)}`);
    if (!sameIds(result?.deletedIds ?? [], ["old-45"])) problems.push(`deletedIds ${show(result?.deletedIds)}, expected ["old-45"]`);
    const stored = web.historyRows();
    expectStored(stored, without(ALL_IDS, ["old-45"]), problems);
    expectCounts(web.counts(), stored, problems);
    return problems;
  });
}


// ---------------------------------------------------------------------------
// PART 5: The reviewer's two-window reproduction (Beta 1, three browser engines):
// window 1 saves two ordinary 62-day-old rows, window 2 pins one, then window 1
// chooses 30 days in Settings. With live sync window 1 already sees the pin; when
// it misses the notification its list still shows both rows unprotected.
// ---------------------------------------------------------------------------
async function reviewerReproChecks() {
  const twoRows = () => [row("repro-a", ago(62)), row("repro-b", ago(62))];
  const pinA = (rows) => rows.map((r) => (r.id === "repro-a" ? { ...r, pinned: true } : r));
  for (const [mode, missed] of [["missed notification", true], ["control: live sync", false]]) {
    await check("reviewer repro web", `${mode}: the row pinned in window 2 survives and the protected count is 1`, async () => {
      const problems = [];
      const web = webStore();
      useWeb(web);
      web.editHistory(() => twoRows());
      web.setRetention(null);
      const before = await storage.loadHistoryEntries();
      web.editHistory(pinA);
      web.setRetention(PERIOD);
      const windowOneList = missed ? before.entries : (await storage.loadHistoryEntries()).entries;
      const shown = await runCleanup(SETTINGS_BLOCK(), { rows: windowOneList });
      const stored = web.historyRows();
      expectStored(stored, ["repro-a"], problems);
      expectCounts(web.counts(), stored, problems);
      if (web.counts()?.protected !== 1) problems.push(`protected count ${show(web.counts()?.protected)}`);
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });
    await check("reviewer repro desktop", `${mode}: the row pinned in window 2 survives`, async () => {
      const problems = [];
      const native = nativeStore();
      useDesktop(native);
      native.editHistory(() => twoRows());
      native.setRetention(null);
      const before = await storage.loadHistoryEntries();
      native.editHistory(pinA);
      native.setRetention(PERIOD);
      const windowOneList = missed ? before.entries : (await storage.loadHistoryEntries()).entries;
      const shown = await runCleanup(SETTINGS_BLOCK(), { rows: windowOneList });
      const stored = native.historyRows();
      expectStored(stored, ["repro-a"], problems);
      if (stored.filter(core.isProtectedEntry).length !== 1) problems.push("protected row lost");
      expectShownMatchesStored(shown, stored, problems);
      return problems;
    });
  }
}

// ---------------------------------------------------------------------------
const started = Date.now();
console.log("history-retention-race-qa: automatic history clean-up with a second window");
await standInChecks();
await selectionChecks();
await desktopChecks();
await webChecks();
await contractChecks();
await reviewerReproChecks();
const passed = Object.values(tally).reduce((n, t) => n + t.passed, 0);
const failCount = Object.values(tally).reduce((n, t) => n + t.failed, 0);
for (const [area, t] of Object.entries(tally)) console.log(`  ${area}: ${t.passed} passed, ${t.failed} failed`);
console.log(`history-retention-race-qa ${failCount === 0 ? "PASS" : "FAIL"}: ${passed} passed, ${failCount} failed (${((Date.now() - started) / 1000).toFixed(1)} s)`);
if (failCount) {
  for (const name of failed) console.log("  failed: " + name);
  process.exitCode = 1;
}

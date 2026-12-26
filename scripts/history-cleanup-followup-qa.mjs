#!/usr/bin/env node
// History after an automatic clean-up, in the window that cleaned up and in the other windows
// (zero external dependencies, no browser).
//
//   node scripts/history-cleanup-followup-qa.mjs
//
// The automatic clean-up runs at start-up and after a new period in Settings. This script runs
// the code of web/src/main.js that does it, and the code that keeps windows in step, in separate
// contexts, one per window, each with its own copy of web/src/storage.js over one shared store:
//   - desktop: an in-memory stand-in for the native store_load and store_save_if commands;
//   - browser: a minimal in-memory IndexedDB stand-in;
//   - between windows: a BroadcastChannel stand-in, which a window can lack or miss.
// It checks that:
//   - when History cannot be read again after the clean-up, the list leaves out exactly the rows
//     the clean-up deleted, History stays read-only and the store banner says that it could not be
//     read, at start-up and after a Settings change alike;
//   - the clean-up result names every row its write removed, the history limit included;
//   - other windows are told which rows went and show what storage holds; a window that missed
//     the message catches up when it is shown or focused again, and a window whose last read
//     failed reads again then; no deleted row comes back and no stored row is hidden;
//   - catching up in a browser window reads only the row ids when nothing changed;
//   - a row saved while a refresh reads it is shown once;
//   - desktop: a period changed in another window between the clean-up's read of the period and
//     its history save is respected (store_save_history_if_settings); when that save gives no
//     known answer, or the store lacks the command, the clean-up deletes nothing more, never
//     sends the deletion with the plain compare-and-save, and reports what storage holds.
//
// Limits: the stand-ins are not a browser or the Rust store. Transaction isolation, durability,
// BroadcastChannel delivery across real tabs and Tauri windows, and real page lifecycle events
// are not tested here. Lines marked "info" describe known limits and are not counted.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import * as core from "../web/src/storage-core.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAIN = readFileSync(join(ROOT, "web/src/main.js"), "utf8");
const STORAGE_URL = new URL("../web/src/storage.js", import.meta.url).href;
const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const PERIOD = 30;
const CUTOFF = NOW - PERIOD * DAY_MS;
const TIME_LIMIT_MS = 60_000;
const VM_LIMIT = { timeout: 2000 };

const watchdog = setTimeout(() => {
  console.error(`history-cleanup-followup-qa FAIL: time limit of ${TIME_LIMIT_MS / 1000} s exceeded`);
  process.exit(2);
}, TIME_LIMIT_MS);
watchdog.unref();

// The clean-up and the row choice read the clock; every window here runs at NOW.
const realNow = Date.now;
Date.now = () => NOW;

// An error that escapes a window's event handler is reported by the last check.
const unhandled = [];
process.on("unhandledRejection", (err) => { unhandled.push(err); });

// ---------------------------------------------------------------------------
// Check runner: every check runs and reports; a thrown error counts as a failure.
// ---------------------------------------------------------------------------
const tally = {};
const failed = [];
// Checks listed here are known to fail on this tree: shown as "xfail", not counted as failures.
// An expected failure that passes is reported as "XPASS" and counted as a failure, so the list
// has to be emptied when the fix lands.
const EXPECTED_FAILURES = new Set([]);
async function check(area, label, fn) {
  tally[area] ??= { passed: 0, failed: 0 };
  const expected = EXPECTED_FAILURES.has(`[${area}] ${label}`);
  let problems;
  try {
    problems = (await fn()) || [];
  } catch (err) {
    problems = [`threw ${err?.name || "Error"}: ${String(err?.message || err).slice(0, 160)}`];
  }
  if (expected) {
    if (problems.length === 0) {
      tally[area].failed += 1;
      failed.push(`[${area}] ${label} (XPASS: remove it from EXPECTED_FAILURES)`);
      console.log(`  XPASS [${area}] ${label}`);
    } else {
      tally[area].passed += 1;
      console.log(`  xfail [${area}] ${label}`);
      for (const problem of problems.slice(0, 3)) console.log(`         - ${problem}`);
    }
  } else if (problems.length === 0) {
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

// ---------------------------------------------------------------------------
// Desktop: in-memory native store (store_load / store_save_if), with hooks
// ---------------------------------------------------------------------------
function nativeStore(rows = fixtureRows(), period = PERIOD) {
  const docs = {
    history: JSON.stringify({ schemaVersion: 1, entries: rows }),
    settings: JSON.stringify({ schemaVersion: 2, historyMode: "auto", historyRetentionDays: period }),
  };
  // guardFault: how the guarded save fails to give a known answer: "throw" (the call fails, nothing
  // written), "empty" (answers {}), "write-then-throw" or "write-then-empty" (writes, then the
  // answer is lost or unknown).
  const state = { docs, status: { history: "ok", settings: "ok" }, saveError: null, hooks: [], calls: [], guard: true, guardCalls: [], guardFault: null, notes: new Map(), noteDeleteError: null, faults: [], before: [] };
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
  // One-shot faults: { cmd, name or id, mode }. "throw" fails without effect; "write-then-throw"
  // and "write-then-unknown" do the work, then lose or garble the answer.
  const takeFault = (cmd, key) => {
    const i = state.faults.findIndex((f) => f.cmd === cmd && (f.key === undefined || f.key === key));
    return i < 0 ? null : state.faults.splice(i, 1)[0].mode;
  };
  const answer = (mode, result, key) => {
    // As write-then-throw, and the next read of the same item fails too.
    if (mode === "write-then-throw-unreadable") {
      state.faults.unshift({ cmd: "note_load", key, mode: "throw" });
      throw new Error("answer lost");
    }
    if (mode === "write-then-throw") throw new Error("answer lost");
    if (mode === "write-then-unknown") return {};
    return result;
  };
  async function invoke(cmd, args = {}) {
    await tick();
    const name = args.name;
    state.calls.push(cmd + ":" + name);
    // One-shot hooks that run right before a command is handled: { cmd, key, fn }.
    const hook = state.before.findIndex((h) => h.cmd === cmd && (h.key === undefined || h.key === (name ?? args.id)));
    if (hook >= 0) state.before.splice(hook, 1)[0].fn();
    // A fault set for note_save / note_delete also applies to their conditional forms.
    let fault = takeFault(cmd, name ?? args.id) ?? (cmd.endsWith("_if") && cmd.startsWith("note_") ? takeFault(cmd.slice(0, -3), args.id) : null);
    // "...-unreadable": the next read of History fails too (the answer and the read-back are lost).
    if (fault?.endsWith("-unreadable") && cmd === "store_save_if") {
      state.faults.unshift({ cmd: "store_load", key: "history", mode: "throw" });
      fault = fault.slice(0, -"-unreadable".length);
    }
    if (fault === "throw") throw new Error("native call failed");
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
      return answer(fault, { ok: true, doc: state.docs[name] });
    }
    // As DocStore::save_history_if_settings: settings first, then the history compare-and-save,
    // in one step. A store without the command answers like any unknown command.
    if (cmd === "store_save_history_if_settings" && state.guard) {
      runHooks("save", "history");
      state.guardCalls.push({ settings: args.settings });
      if (state.guardFault === "throw") throw new Error("native call failed");
      if (state.guardFault === "empty") return {};
      if (state.guardFault?.startsWith("write-then-")) {
        state.docs.history = JSON.stringify(JSON.parse(args.json));
        if (state.guardFault === "write-then-throw") throw new Error("answer lost");
        return {};
      }
      if (state.status.settings !== "ok" || state.docs.settings !== args.settings) return { ok: false, error: "conflict" };
      if (state.status.history !== "ok") return { ok: false, error: "read_only" };
      if (state.saveError) return { ok: false, error: state.saveError };
      if ((state.docs.history ?? null) !== (args.expected ?? null)) return { ok: false, error: "conflict" };
      state.docs.history = JSON.stringify(JSON.parse(args.json));
      return { ok: true, doc: state.docs.history };
    }
    // Notes, as the note_* commands: one document per history row.
    if (cmd === "note_load") {
      const doc = state.notes.get(args.id);
      if (doc === undefined) return { status: "empty", doc: null };
      // As the native store: a note in a newer format is reported, not returned.
      const version = JSON.parse(doc).schemaVersion;
      return version > 1 ? { status: "newer", doc: null, schemaVersion: version } : { status: "ok", doc };
    }
    if (cmd === "note_save") {
      state.notes.set(args.id, args.json);
      return answer(fault, { ok: true });
    }
    // As note_save_if / note_delete_if (NATIVE_NOTE_COMPARE.md): write only if the stored note equals
    // `expected` (null: no note stored), comparing the whole document.
    if (cmd === "note_save_if" || cmd === "note_delete_if") {
      const canon = (text) => (text == null ? null : JSON.stringify(JSON.parse(text)));
      if (cmd === "note_delete_if" && state.noteDeleteError === "throw") throw new Error("native call failed");
      if (cmd === "note_delete_if" && state.noteDeleteError) return { ok: false, error: state.noteDeleteError };
      const storedNow = state.notes.has(args.id) ? canon(state.notes.get(args.id)) : null;
      if (storedNow !== canon(args.expected)) return { ok: false, error: "conflict" };
      if (cmd === "note_save_if") state.notes.set(args.id, args.json);
      else state.notes.delete(args.id);
      return answer(fault, cmd === "note_save_if" ? { ok: true, doc: args.json } : { ok: true }, args.id);
    }
    if (cmd === "note_delete") {
      if (state.noteDeleteError === "throw") throw new Error("native call failed");
      if (state.noteDeleteError) return { ok: false, error: state.noteDeleteError };
      state.notes.delete(args.id);
      return answer(fault, { ok: true }, args.id);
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
    // Reads that cost a pass over every row (getAll) or over the keys only (getAllKeys).
    this.reads = { getAll: 0, getAllKeys: 0 };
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
// Only what storage.js uses of a key range: bound(first, last) with both ends, for text keys.
globalThis.IDBKeyRange ??= class IDBKeyRange {
  static bound(lower, upper) { return Object.assign(new IDBKeyRange(), { lower, upper }); }
};
const inRange = (range, key) => range.lower <= key && key <= range.upper;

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
  getAll(range) {
    this.tx.db.factory.reads.getAll += 1;
    return this.tx.request(() => [...this.store.records.keys()].filter((k) => !range || inRange(range, k)).sort().map((k) => structuredClone(this.store.records.get(k))));
  }
  getAllKeys() {
    this.tx.db.factory.reads.getAllKeys += 1;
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
      const keys = key instanceof IDBKeyRange ? [...this.store.records.keys()].filter((k) => inRange(key, k)) : [key];
      for (const k of keys) if (this.store.records.has(k)) this.tx.write(this.store, k, undefined);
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
function webStore(rows = fixtureRows(), period = PERIOD) {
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
  for (const r of rows) history.set(r.id, structuredClone(r));
  docs.set("settings", JSON.stringify({ schemaVersion: 2, historyMode: "auto", historyRetentionDays: period }));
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
  const notes = stores.get("notes").records;
  return { idb, docs, notes, historyRows, editHistory, setRetention, counts, isCleanup };
}

// ---------------------------------------------------------------------------
// Source regions of web/src/main.js that each window below runs
// ---------------------------------------------------------------------------
// The text from a unique anchor up to (not including) the next end anchor after it.
function between(source, startAnchor, endAnchor) {
  const start = source.indexOf(startAnchor);
  if (start < 0) throw new Error(`source anchor not found: ${startAnchor}`);
  if (source.indexOf(startAnchor, start + 1) >= 0) throw new Error(`source anchor is not unique: ${startAnchor}`);
  const end = source.indexOf(endAnchor, start);
  if (end < 0) throw new Error(`end anchor not found after ${startAnchor}: ${endAnchor}`);
  return source.slice(start, end);
}
let regions = null;
function sourceRegions() {
  regions ??= {
    banner: sourceBlock(MAIN, "function renderStoreSafetyBanner() {"),
    prepend: sourceBlock(MAIN, "function prependNewHistoryEntry(entry) {"),
    boot: between(MAIN, "// Apply retention policy on boot", "let sharedMemoryBank = loadMemoryBank();"),
    sync: between(MAIN, "// Cross-window live history sync (Web/PWA BroadcastChannel)", "// Always-visible precision terminal App Footer"),
    settings: between(MAIN, "const nextRetention = normalizeRetentionDays(settings.historyRetentionDays);", "dateTool.onSettingsChanged();"),
  };
  return regions;
}

// One window: start-up from its first read of History, then the live sync code, then the end of
// start-up, where main.js draws the store banner. changeRetention() is the Settings step after a
// new period was saved.
// Clear History, single delete and Undo, as main.js runs them (read only when a check needs them).
function deleteRegions() {
  const single = between(MAIN, 'delBtn.addEventListener("click", async () => {\n', "\n    });\n");
  return {
    clear: between(MAIN, '    closeClearHistoryConfirm();\n    if (getStoreStatus("history").readOnly) return;\n', "\n  });\n"),
    single: single.slice(single.indexOf("\n") + 1),
    undo: sourceBlock(MAIN, "async function executePendingUndo() {"),
  };
}

function windowCode(withDeletes = false) {
  const r = sourceRegions();
  const d = withDeletes ? deleteRegions() : null;
  return `(async () => {
let historyEntries = __boot.rows;
let settings = __boot.settings;
const importRecovery = null;
function renderHistory() { __ui.renders += 1; matchingHistoryEntries = historyEntries.filter(__ui.filter); }
const storeBanner = __ui.banner;
let importNotice = undefined;
const filterNow = { modeFilter: "all", calcFilter: "all", query: "" };
let historyRenderedFilter = filterNow;
const currentHistoryFilter = () => filterNow;
let scientificTool = null;
let historyProtectedCount = 0;
let historyUnprotectedCount = 0;
const entryMatchesHistoryFilter = () => false;
const updateHistoryHeaderCounts = () => {};
let matchingHistoryEntries = [];
${r.banner}
${r.prepend}
${r.boot}
${r.sync}
renderStoreSafetyBanner();
${d ? `const historyModeFilter = { value: "all" };
const expandedWorkingIds = new Set();
let pendingUndo = null;
function hideUndoToast() { pendingUndo = null; __ui.undo = null; }
function showUndoToast(payload) { pendingUndo = payload; __ui.undo = payload; }
function closeClearHistoryConfirm() {}
async function clearHistory(mode) {
  historyModeFilter.value = mode;
  matchingHistoryEntries = historyEntries.filter(__ui.filter);
${d.clear}
}
async function deleteOne(entry) {
${d.single}
}
${d.undo}` : `const clearHistory = null, deleteOne = null, executePendingUndo = null;`}
async function changeRetention(next) {
  const prevRetention = settings.historyRetentionDays;
  settings = { ...settings, historyRetentionDays: next };
  ${r.settings}
}
return {
  list: () => historyEntries,
  queue: () => historyRefresh,
  changeRetention,
  reload: (ids) => reloadSharedHistory(ids),
  notify: (ids) => notifyHistorySync(ids),
  prepend: (entry) => prependNewHistoryEntry(entry),
  clear: (mode = "all") => clearHistory(mode),
  deleteShown: (id) => deleteOne(historyEntries.find((row) => row.id === id)),
  undo: () => executePendingUndo(),
};
})()`;
}

// ---------------------------------------------------------------------------
// Shared stores, the channel between windows, and windows
// ---------------------------------------------------------------------------
function environment(platform, rows = fixtureRows(), period = PERIOD) {
  if (platform === "desktop") {
    const native = nativeStore(rows, period);
    delete globalThis.indexedDB;
    globalThis.window = { __TAURI__: { core: { invoke: native.invoke } }, localStorage: memoryStorage() };
    return {
      platform, native,
      rows: () => native.historyRows(),
      edit: (fn) => native.editHistory(fn),
      setPeriod: (days) => native.setRetention(days),
      noteIds: () => [...native.state.notes.keys()],
      noteOf: (id) => (native.state.notes.has(id) ? JSON.parse(native.state.notes.get(id)) : null),
      putNote: (note) => native.state.notes.set(note.id, JSON.stringify(note)),
      // Only the nth read of the history from now fails (the native call throws).
      failRead: (nth) => {
        native.arm("load", "history", () => { native.state.status.history = "throw"; }, nth);
        native.arm("load", "history", () => { native.state.status.history = "ok"; }, nth + 1);
      },
      // From the nth read on, another window has written history of a newer format.
      newerFrom: (nth) => native.arm("load", "history", () => { native.state.status.history = "newer"; }, nth),
    };
  }
  const web = webStore(rows, period);
  globalThis.window = { localStorage: memoryStorage() };
  globalThis.indexedDB = web.idb;
  return {
    platform, web,
    rows: () => web.historyRows(),
    edit: (fn) => web.editHistory(fn),
    setPeriod: (days) => web.setRetention(days),
    noteIds: () => [...web.notes.keys()],
    noteOf: (id) => (web.notes.has(id) ? structuredClone(web.notes.get(id)) : null),
    putNote: (note) => web.notes.set(note.id, structuredClone(note)),
    // Only the nth readwrite history transaction from now fails (a read of all rows is one).
    failRead: (nth) => {
      let seen = 0;
      web.idb.armCommitFailure((tx) => web.isCleanup(tx) && ++seen === nth, "UnknownError");
    },
    // After the nth readwrite history transaction, another window marks history as newer.
    newerFrom: (nth) => {
      let seen = 0;
      let armed = false;
      web.idb.armStart((tx) => web.isCleanup(tx) && ++seen === nth - 1, () => { armed = true; });
      web.idb.armStart((tx) => armed && tx.mode === "readonly", () => web.docs.set("history_meta", JSON.stringify({ schemaVersion: 2 })));
    },
  };
}

function channelBus() {
  const members = new Set();
  const bus = { posted: [], pending: 0, deaf: new Set() };
  function deliver(source, name, data) {
    for (const member of members) {
      if (member === source || member.name !== name || bus.deaf.has(member.owner)) continue;
      bus.pending += 1;
      const copy = structuredClone(data);
      setImmediate(() => {
        bus.pending -= 1;
        for (const fn of member.listeners) fn({ data: copy });
      });
    }
  }
  bus.channelFor = (owner) => class BroadcastChannel {
    constructor(name) {
      this.name = String(name);
      this.owner = owner;
      this.listeners = [];
      members.add(this);
    }
    addEventListener(type, fn) {
      if (type === "message") this.listeners.push(fn);
    }
    postMessage(data) {
      const copy = structuredClone(data);
      bus.posted.push({ from: owner, name: this.name, data: copy });
      deliver(this, this.name, copy);
    }
    close() {
      members.delete(this);
    }
  };
  // A message from a window outside the check, for example one that saved a row.
  bus.inject = (data, name = "pcalc-sync-v1") => deliver(null, name, data);
  return bus;
}

function eventTarget(extra = {}) {
  const listeners = new Map();
  return Object.assign({
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    async fire(type) {
      await Promise.allSettled((listeners.get(type) || []).map((fn) => fn({ type })));
    },
  }, extra);
}

function fakeBanner() {
  const banner = { hidden: true, rows: [] };
  banner.classList = {
    add: (name) => { if (name === "hidden") banner.hidden = true; },
    remove: (name) => { if (name === "hidden") banner.hidden = false; },
  };
  banner.replaceChildren = (...items) => { banner.rows = items; };
  return banner;
}
const bannerTexts = (w) => (w.ui.banner.hidden ? [] : w.ui.banner.rows.flatMap((item) =>
  (item.children || []).filter((child) => child.className === "store-banner-text").map((child) => child.text)));

let storageCopies = 0;
// Each window has its own copy of web/src/storage.js, with its own store status and connection.
const freshStorage = () => import(`${STORAGE_URL}?window=${++storageCopies}`);

async function openWindow(env, bus, name, { channel = true, bootPeriod = null, beforeBoot = null, deletes = false } = {}) {
  const s = await freshStorage();
  const first = await s.loadHistoryEntries();
  beforeBoot?.();
  const ui = { renders: 0, banner: fakeBanner(), statuses: [], undo: null, beforeDelete: null, filter: () => true };
  // A commit by another window right before this window's delete is written.
  const beforeDelete = () => { const fn = ui.beforeDelete; ui.beforeDelete = null; fn?.(); };
  const win = eventTarget({ __TAURI__: env.platform === "desktop" ? globalThis.window.__TAURI__ : undefined });
  const doc = eventTarget({ visibilityState: "visible", querySelectorAll: () => [] });
  const sandbox = {
    __boot: { rows: first.entries, settings: { historyRetentionDays: bootPeriod } },
    __ui: ui,
    window: win,
    document: doc,
    BroadcastChannel: channel ? bus.channelFor(name) : undefined,
    Date,
    console,
    getStoreStatus: s.getStoreStatus,
    getLastHistoryError: s.getLastHistoryError,
    getAllStoreStatuses: s.getAllStoreStatuses,
    loadHistoryEntries: s.loadHistoryEntries,
    readChangedHistory: s.readChangedHistory,
    readHistoryIds: s.readHistoryIds,
    pruneExpiredHistoryEntries: s.pruneExpiredHistoryEntries,
    deleteHistoryEntriesBatch: (...args) => { beforeDelete(); return s.deleteHistoryEntriesBatch(...args); },
    deleteHistoryEntry: (...args) => { beforeDelete(); return s.deleteHistoryEntry(...args); },
    deleteHistoryRowsChecked: (...args) => { beforeDelete(); return s.deleteHistoryRowsChecked?.(...args); },
    putHistoryEntriesBatch: s.putHistoryEntriesBatch,
    restoreDeletedHistory: (...args) => { const fn = ui.beforeRestore; ui.beforeRestore = null; fn?.(); return s.restoreDeletedHistory(...args); },
    loadNote: s.loadNote,
    saveNote: s.saveNote,
    deleteNote: s.deleteNote,
    showImportStatus: (message, isError) => ui.statuses.push({ message, isError }),
    clearCorruptDoc: s.clearCorruptDoc,
    normalizeRetentionDays: core.normalizeRetentionDays,
    pruneHistoryByRetention: core.pruneHistoryByRetention,
    isProtectedEntry: core.isProtectedEntry,
    el: (tag, props = {}, children = []) => ({ tag, ...props, children, addEventListener() {} }),
    t: (key, params) => (params ? key + " " + JSON.stringify(params) : key),
    byId: () => null,
    setSharedMemoryBank: () => {},
    countdownsDoc: null,
    DEFAULT_COUNTDOWNS: {},
    dateTool: { onCountdownsReplaced() {}, onSettingsChanged() {} },
  };
  const api = await vm.runInNewContext(windowCode(deletes), sandbox, VM_LIMIT);
  return { name, s, ui, win, doc, api, env };
}

// Wait until every message is delivered and every window's queued History refresh has finished.
async function settle(bus, windows) {
  for (let round = 0; round < 200; round++) {
    for (let i = 0; i < 4; i++) await tick();
    if (bus.pending > 0) continue;
    const queues = windows.map((w) => w.api.queue());
    await Promise.allSettled(queues);
    for (let i = 0; i < 4; i++) await tick();
    if (bus.pending === 0 && windows.every((w, i) => w.api.queue() === queues[i])) return;
  }
  throw new Error("the windows did not settle");
}
// A window is shown again (another tab or app was in front) and gets the focus.
async function showAgain(w) {
  w.doc.visibilityState = "hidden";
  await w.doc.fire("visibilitychange");
  w.doc.visibilityState = "visible";
  await w.doc.fire("visibilitychange");
}

function expectStored(stored, ids, problems, label = "storage") {
  const have = stored.map((r) => r.id);
  if (!sameIds(have, ids)) {
    const lost = ids.filter((id) => !have.includes(id));
    const extra = have.filter((id) => !ids.includes(id));
    problems.push(`${label}: ${lost.length ? "deleted " + show(lost) : ""}${lost.length && extra.length ? ", " : ""}${extra.length ? "kept " + show(extra) : ""}`);
  }
}
// A window's list must be what storage holds: no row deleted elsewhere is shown, no stored row is
// hidden, a row changed elsewhere shows its stored fields, and no row is shown twice.
function expectListMatches(w, problems) {
  const shown = w.api.list();
  const stored = w.env.rows();
  const ids = shown.map((r) => r.id);
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length) problems.push(`window ${w.name} shows ${show(twice)} twice`);
  const key = (r) => JSON.stringify([r.id, r.timestampMs, Boolean(r.pinned), r.mark ?? null, r.note ?? null]);
  if (JSON.stringify(shown.map(key).sort()) !== JSON.stringify(stored.map(key).sort())) {
    const storedIds = stored.map((r) => r.id);
    const extra = ids.filter((id) => !storedIds.includes(id));
    const missing = storedIds.filter((id) => !ids.includes(id));
    const stale = shown.filter((r) => storedIds.includes(r.id) && key(r) !== key(stored.find((x) => x.id === r.id))).map((r) => r.id);
    problems.push(`window ${w.name}'s list differs from storage: shows deleted ${show(extra)}, hides stored ${show(missing)}, stale ${show(stale)}`);
  }
}
// History stays read-only after a failed read, and the banner says it could not be read.
function expectUnreadableShown(w, problems) {
  const st = w.s.getStoreStatus("history");
  if (!st.readOnly || st.status !== "unreadable") problems.push(`window ${w.name}: history status ${show(st.status)}, read-only ${st.readOnly}`);
  const texts = bannerTexts(w);
  if (!texts.some((text) => text.startsWith("store.unreadableNotice") && text.includes('"name":"history"'))) {
    problems.push(`window ${w.name}: the banner shows ${show(texts)}`);
  }
}
const posted = (bus, from) => bus.posted.filter((p) => p.from === from && p.data?.type === "history_updated").map((p) => p.data);

// 2,003 unprotected rows, more than the limit of 2,000 (an import undo can leave this), two of them
// past a 30-day period, and one pinned row.
function overLimitRows() {
  const rows = [row("over-old-45", ago(45)), row("over-old-60", ago(60)), row("over-pinned", ago(200), { pinned: true })];
  for (let i = 0; i <= core.MAX_HISTORY_UNPROTECTED; i++) rows.push(row(`over-${String(i).padStart(4, "0")}`, ago(1) - i * 1000));
  return rows;
}
// 70 rows past a 30-day period, more than a change message names, and two recent rows.
function manyExpiredRows() {
  const rows = [row("recent-a", ago(2)), row("recent-b", ago(3))];
  for (let i = 0; i < 70; i++) rows.push(row(`expired-${String(i).padStart(2, "0")}`, ago(40) - i * 1000));
  return rows;
}

// ---------------------------------------------------------------------------
// PART 1: The list after the clean-up, when History cannot be read again
// ---------------------------------------------------------------------------
const AFTER_PLAIN = without(ALL_IDS, CHOSEN);
const PLATFORMS = ["desktop", "web"];

async function listChecks() {
  for (const platform of PLATFORMS) {
    const area = `${platform} list`;

    await check(area, "Settings: the read after the clean-up fails; the list leaves out exactly the deleted rows and the banner says History could not be read", async () => {
      const problems = [];
      const env = environment(platform, fixtureRows(), null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A");
      env.setPeriod(PERIOD);
      env.failRead(2);
      await a.api.changeRetention(PERIOD);
      await settle(bus, [a]);
      expectStored(env.rows(), AFTER_PLAIN, problems);
      expectListMatches(a, problems);
      expectUnreadableShown(a, problems);
      return problems;
    });

    await check(area, "control: start-up: the read after the clean-up fails; the list leaves out exactly the deleted rows and the banner says History could not be read", async () => {
      const problems = [];
      const env = environment(platform);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A", { bootPeriod: PERIOD, beforeBoot: () => env.failRead(2) });
      await settle(bus, [a]);
      expectStored(env.rows(), AFTER_PLAIN, problems);
      expectListMatches(a, problems);
      expectUnreadableShown(a, problems);
      return problems;
    });

    for (const path of ["start-up", "Settings"]) {
      await check(area, `control: ${path}: history written in a newer format before the read shows no rows and says so`, async () => {
        const problems = [];
        const env = environment(platform, fixtureRows(), path === "Settings" ? null : PERIOD);
        const bus = channelBus();
        let a;
        if (path === "Settings") {
          a = await openWindow(env, bus, "A");
          env.setPeriod(PERIOD);
          env.newerFrom(2);
          await a.api.changeRetention(PERIOD);
        } else {
          a = await openWindow(env, bus, "A", { bootPeriod: PERIOD, beforeBoot: () => env.newerFrom(2) });
        }
        await settle(bus, [a]);
        if (a.api.list().length !== 0) problems.push(`the list shows ${a.api.list().length} rows`);
        const st = a.s.getStoreStatus("history");
        if (st.status !== "newer" || !st.readOnly) problems.push(`history status ${show(st.status)}, read-only ${st.readOnly}`);
        if (!bannerTexts(a).some((text) => text.startsWith("store.newerNotice"))) problems.push(`the banner shows ${show(bannerTexts(a))}`);
        return problems;
      });
    }

    await check(area, "the clean-up result names every row its write removed, the history limit included", async () => {
      const problems = [];
      const rows = overLimitRows();
      const env = environment(platform, rows);
      const s = await freshStorage();
      await s.loadHistoryEntries();
      const result = await s.pruneExpiredHistoryEntries(["over-old-45", "over-old-60"], PERIOD, NOW);
      const gone = without(rows.map((r) => r.id), env.rows().map((r) => r.id));
      if (result?.ok !== true) problems.push(`ok is ${show(result?.ok)}`);
      if (!sameIds(gone, ["over-old-45", "over-old-60", "over-2000"])) problems.push(`the write removed ${show(gone)}`);
      if (!sameIds(result?.deletedIds ?? [], gone)) problems.push(`deletedIds ${show(result?.deletedIds)}, but the write removed ${show(gone)}`);
      return problems;
    });

    await check(area, "start-up over the history limit, with a failed read after the clean-up: the list still matches storage", async () => {
      const problems = [];
      const env = environment(platform, overLimitRows());
      const bus = channelBus();
      const a = await openWindow(env, bus, "A", { bootPeriod: PERIOD, beforeBoot: () => env.failRead(2) });
      await settle(bus, [a]);
      expectListMatches(a, problems);
      expectUnreadableShown(a, problems);
      return problems;
    });
  }
}

// ---------------------------------------------------------------------------
// PART 2: The other windows
// ---------------------------------------------------------------------------
async function windowChecks() {
  for (const platform of PLATFORMS) {
    const area = `${platform} windows`;
    const focusOrShow = async (w) => {
      await showAgain(w);
      await w.win.fire("focus");
    };

    await check(area, "Settings: the clean-up tells the other windows which rows it deleted, and they show what storage holds", async () => {
      const problems = [];
      const env = environment(platform, fixtureRows(), null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A");
      const b = await openWindow(env, bus, "B");
      env.setPeriod(PERIOD);
      await a.api.changeRetention(PERIOD);
      await settle(bus, [a, b]);
      const sent = posted(bus, "A");
      if (sent.length !== 1 || !sameIds(sent[0].ids ?? [], CHOSEN)) problems.push(`window A posted ${show(sent)}`);
      expectStored(env.rows(), AFTER_PLAIN, problems);
      expectListMatches(a, problems);
      expectListMatches(b, problems);
      return problems;
    });

    await check(area, "start-up: the clean-up tells the windows already open, once its channel is ready", async () => {
      const problems = [];
      const env = environment(platform, fixtureRows(), null);
      const bus = channelBus();
      const b = await openWindow(env, bus, "B");
      env.setPeriod(PERIOD);
      const a = await openWindow(env, bus, "A", { bootPeriod: PERIOD });
      await settle(bus, [a, b]);
      const sent = posted(bus, "A");
      if (sent.length !== 1 || !sameIds(sent[0].ids ?? [], CHOSEN)) problems.push(`window A posted ${show(sent)}`);
      expectStored(env.rows(), AFTER_PLAIN, problems);
      expectListMatches(a, problems);
      expectListMatches(b, problems);
      return problems;
    });

    await check(area, "more than 64 deleted rows: the other window reads everything again and matches storage", async () => {
      const problems = [];
      const env = environment(platform, manyExpiredRows(), null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A");
      const b = await openWindow(env, bus, "B");
      env.setPeriod(PERIOD);
      await a.api.changeRetention(PERIOD);
      await settle(bus, [a, b]);
      if (posted(bus, "A").length !== 1) problems.push(`window A posted ${posted(bus, "A").length} messages`);
      expectStored(env.rows(), ["recent-a", "recent-b"], problems);
      expectListMatches(b, problems);
      return problems;
    });

    const triggers = platform === "desktop"
      ? [["control: focused again", (w) => w.win.fire("focus")]]
      : [["shown again", (w) => showAgain(w)], ["focused again", (w) => w.win.fire("focus")]];
    for (const [when, trigger] of triggers) {
      const control = when.startsWith("control: ");
      await check(area, `${control ? "control: " : ""}a window without the channel catches up when ${when.replace("control: ", "")}`, async () => {
        const problems = [];
        const env = environment(platform, fixtureRows(), null);
        const bus = channelBus();
        const a = await openWindow(env, bus, "A");
        const b = await openWindow(env, bus, "B", { channel: false });
        env.setPeriod(PERIOD);
        await a.api.changeRetention(PERIOD);
        await settle(bus, [a, b]);
        await trigger(b);
        await settle(bus, [a, b]);
        expectStored(env.rows(), AFTER_PLAIN, problems);
        expectListMatches(b, problems);
        return problems;
      });
    }

    if (platform === "web") {
      await check(area, "a window that missed the message (a frozen tab) catches up when shown again", async () => {
        const problems = [];
        const env = environment(platform, fixtureRows(), null);
        const bus = channelBus();
        const a = await openWindow(env, bus, "A");
        const b = await openWindow(env, bus, "B");
        bus.deaf.add("B");
        env.setPeriod(PERIOD);
        await a.api.changeRetention(PERIOD);
        await settle(bus, [a, b]);
        bus.deaf.delete("B");
        await showAgain(b);
        await settle(bus, [a, b]);
        expectListMatches(b, problems);
        return problems;
      });
    }

    // A desktop window already reads its document again when focused.
    await check(area, `${platform === "desktop" ? "control: " : ""}the cleaning window has no channel (the reviewer's case): a row pinned elsewhere survives, the other window catches up, and no deleted row comes back`, async () => {
      const problems = [];
      const env = environment(platform, fixtureRows(), null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A", { channel: false });
      const b = await openWindow(env, bus, "B");
      env.setPeriod(PERIOD);
      // Window B pins the 60-day-old row and tells the others; window A cannot hear it.
      if (!await b.s.patchHistoryEntry(TARGET, { pinned: true })) problems.push("window B could not pin the row");
      await b.api.reload();
      b.api.notify();
      await settle(bus, [a, b]);
      await a.api.changeRetention(PERIOD);
      await settle(bus, [a, b]);
      expectStored(env.rows(), [...AFTER_PLAIN, TARGET], problems);
      expectListMatches(a, problems);
      await focusOrShow(b);
      await settle(bus, [a, b]);
      expectListMatches(b, problems);
      // Further refresh triggers in both windows bring nothing back.
      await focusOrShow(a);
      await focusOrShow(b);
      await settle(bus, [a, b]);
      expectListMatches(a, problems);
      expectListMatches(b, problems);
      if (!env.rows().find((r) => r.id === TARGET)?.pinned) problems.push(`${TARGET} lost its pin`);
      return problems;
    });

    await check(area, "a window whose last read failed reads History again when shown or focused, leaves read-only, and the banner clears", async () => {
      const problems = [];
      const env = environment(platform, fixtureRows(), null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A");
      env.setPeriod(PERIOD);
      env.failRead(2);
      await a.api.changeRetention(PERIOD);
      await settle(bus, [a]);
      if (!a.s.getStoreStatus("history").readOnly) problems.push("the failed read did not make History read-only");
      await focusOrShow(a);
      await settle(bus, [a]);
      const st = a.s.getStoreStatus("history");
      if (st.readOnly) problems.push(`History is still read-only (${st.status})`);
      if (bannerTexts(a).some((text) => text.startsWith("store.unreadableNotice"))) problems.push("the banner still says History could not be read");
      expectListMatches(a, problems);
      return problems;
    });
  }

  const area = "web windows";
  await check(area, "cost: catching up when nothing changed reads only the row ids, with no full read and no write", async () => {
    const problems = [];
    const env = environment("web", fixtureRows(), null);
    const bus = channelBus();
    const b = await openWindow(env, bus, "B");
    await settle(bus, [b]);
    const reads = { ...env.web.idb.reads };
    const startedBefore = env.web.idb.started.length;
    await showAgain(b);
    await b.win.fire("focus");
    await settle(bus, [b]);
    const fullReads = env.web.idb.reads.getAll - reads.getAll;
    const writes = env.web.idb.started.slice(startedBefore).filter((tx) => tx.startsWith("readwrite:"));
    if (fullReads !== 0 || writes.length !== 0) problems.push(`${fullReads} full reads and ${writes.length} readwrite transactions`);
    expectListMatches(b, problems);
    return problems;
  });

  await check(area, "a row saved while a refresh reads it is shown once", async () => {
    const problems = [];
    const env = environment("web", fixtureRows(), null);
    const bus = channelBus();
    const b = await openWindow(env, bus, "B");
    const entry = row("saved-now", NOW);
    // Window B's save has committed. Before B adds the row to its list, a message from another
    // window makes B read everything again.
    if (!await b.s.putHistoryEntry(entry)) problems.push("the save failed");
    bus.inject({ type: "history_updated" });
    await settle(bus, [b]);
    b.api.prepend(entry);
    const times = b.api.list().filter((r) => r.id === entry.id).length;
    if (times !== 1) problems.push(`the list shows the saved row ${times} times`);
    expectListMatches(b, problems);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 3: Desktop: the period that the clean-up read is still the stored period when it saves
// ---------------------------------------------------------------------------
async function settingsGuardChecks() {
  for (const path of ["start-up", "Settings"]) {
    const area = `desktop period ${path}`;
    // Window A cleans up; `atSave` runs just before each history save, as a commit by another window.
    const run = async (atSave, setup = null) => {
      const env = environment("desktop", fixtureRows(), path === "Settings" ? null : PERIOD);
      const bus = channelBus();
      setup?.(env);
      let a;
      if (path === "Settings") {
        a = await openWindow(env, bus, "A");
        env.setPeriod(PERIOD);
        if (atSave) env.native.arm("save", "history", () => atSave(env));
        await a.api.changeRetention(PERIOD);
      } else {
        a = await openWindow(env, bus, "A", { bootPeriod: PERIOD, beforeBoot: () => atSave && env.native.arm("save", "history", () => atSave(env)) });
      }
      await settle(bus, [a]);
      return { env, a };
    };

    await check(area, "period changed to Forever by another window between the read and the save: nothing is deleted", async () => {
      const problems = [];
      const { env, a } = await run((e) => e.setPeriod(null));
      expectStored(env.rows(), ALL_IDS, problems);
      expectListMatches(a, problems);
      if (JSON.parse(env.native.state.docs.settings).historyRetentionDays !== null) problems.push("the new period was not kept");
      return problems;
    });

    await check(area, "period changed to 1 year at the same point: only rows older than 1 year go", async () => {
      const problems = [];
      const { env, a } = await run((e) => e.setPeriod(365));
      expectStored(env.rows(), without(ALL_IDS, ["old-400"]), problems);
      expectListMatches(a, problems);
      return problems;
    });

    await check(area, "another setting changed at the same point: the clean-up tries again and still deletes the expired rows", async () => {
      const problems = [];
      const { env, a } = await run((e) => {
        e.native.state.docs.settings = JSON.stringify({ ...JSON.parse(e.native.state.docs.settings), theme: "daylight" });
      });
      expectStored(env.rows(), AFTER_PLAIN, problems);
      expectListMatches(a, problems);
      if (env.native.state.guardCalls.length < 2) problems.push(`the guarded save ran ${env.native.state.guardCalls.length} time(s)`);
      return problems;
    });

    await check(area, "control: history written in a newer format at the same point is left untouched", async () => {
      const problems = [];
      const before = JSON.stringify(fixtureRows());
      const { env } = await run((e) => { e.native.state.status.history = "newer"; });
      if (JSON.stringify(JSON.parse(env.native.state.docs.history).entries) !== before) problems.push("the history document changed");
      return problems;
    });

    await check(area, "settings that cannot be read at the same point: nothing is deleted", async () => {
      const problems = [];
      const { env } = await run((e) => { e.native.state.status.settings = "throw"; });
      expectStored(env.rows(), ALL_IDS, problems);
      return problems;
    });

    // Without a confirmed guarded save the clean-up deletes nothing and never saves the deletion
    // with the plain compare-and-save. Whatever storage then holds is what the window shows.
    const noPlainSave = (env, problems) => {
      if (env.native.state.calls.includes("store_save_if:history")) problems.push("the deletion was sent with the plain save");
    };
    await check(area, "a store without the new command keeps every row and makes no plain save", async () => {
      const problems = [];
      const { env, a } = await run(null, (e) => { e.native.state.guard = false; });
      expectStored(env.rows(), ALL_IDS, problems);
      expectListMatches(a, problems);
      noPlainSave(env, problems);
      return problems;
    });

    for (const [fault, label] of [["throw", "the guarded save fails"], ["empty", "the guarded save answers {}"]]) {
      for (const [days, name] of [[90, "90 days"], [null, "Forever"]]) {
        await check(area, `${label} after another writer set ${name}: old-60 stays and nothing else goes`, async () => {
          const problems = [];
          const { env, a } = await run((e) => e.setPeriod(days), (e) => { e.native.state.guardFault = fault; });
          expectStored(env.rows(), ALL_IDS, problems);
          expectListMatches(a, problems);
          noPlainSave(env, problems);
          if (env.native.state.guardCalls.length !== 1) problems.push(`the guarded save ran ${env.native.state.guardCalls.length} time(s)`);
          if (JSON.parse(env.native.state.docs.settings).historyRetentionDays !== days) problems.push("the other writer's period was not kept");
          return problems;
        });
      }
    }

    for (const fault of ["write-then-throw", "write-then-empty"]) {
      await check(area, `the guarded save wrote but its answer was lost (${fault}): the list shows what storage holds`, async () => {
        const problems = [];
        const { env, a } = await run(null, (e) => { e.native.state.guardFault = fault; });
        expectStored(env.rows(), AFTER_PLAIN, problems);
        expectListMatches(a, problems);
        noPlainSave(env, problems);
        if (env.native.state.guardCalls.length !== 1) problems.push(`the guarded save ran ${env.native.state.guardCalls.length} time(s)`);
        return problems;
      });
    }
  }

  // Direct calls: the result follows storage, a conflict still retries, explicit deletion is unchanged.
  {
    const area = "desktop guard result";
    const direct = async (fault, { guard = true, rows = fixtureRows() } = {}) => {
      const env = environment("desktop", rows, PERIOD);
      env.native.state.guard = guard;
      env.native.state.guardFault = fault;
      const s = await freshStorage();
      await s.loadHistoryEntries();
      const result = await s.pruneExpiredHistoryEntries(CHOSEN, PERIOD);
      return { env, s, result };
    };
    await check(area, "unknown answer, nothing written: ok is false and no row is reported deleted", async () => {
      const problems = [];
      for (const fault of ["throw", "empty"]) {
        const { env, result } = await direct(fault);
        if (result.ok !== false || result.deletedIds.length) problems.push(`${fault}: ${show(result)}`);
        expectStored(env.rows(), ALL_IDS, problems, fault);
      }
      const { result } = await direct(null, { guard: false });
      if (result.ok !== false || result.deletedIds.length) problems.push(`no command: ${show(result)}`);
      return problems;
    });
    await check(area, "unknown answer, but written: ok is true and the deleted rows are those storage no longer holds", async () => {
      const problems = [];
      for (const fault of ["write-then-throw", "write-then-empty"]) {
        const { env, result } = await direct(fault);
        if (result.ok !== true || !sameIds(result.deletedIds, CHOSEN)) problems.push(`${fault}: ${show(result)}`);
        expectStored(env.rows(), AFTER_PLAIN, problems, fault);
      }
      return problems;
    });
    await check(area, "unknown answer and History cannot be read back: nothing is reported deleted", async () => {
      const problems = [];
      const env = environment("desktop", fixtureRows(), PERIOD);
      env.native.state.guardFault = "write-then-throw";
      env.native.arm("save", "history", () => { env.native.state.status.history = "throw"; });
      const s = await freshStorage();
      await s.loadHistoryEntries();
      const result = await s.pruneExpiredHistoryEntries(CHOSEN, PERIOD);
      if (result.ok !== false || result.deletedIds.length) problems.push(show(result));
      return problems;
    });
    await check(area, "a plain conflict still rereads the period and retries through the guard", async () => {
      const problems = [];
      const env = environment("desktop", fixtureRows(), PERIOD);
      env.native.arm("save", "history", () => env.native.editHistory((rows) => rows.filter((r) => r.id !== "recent-10")));
      const s = await freshStorage();
      await s.loadHistoryEntries();
      const result = await s.pruneExpiredHistoryEntries(CHOSEN, PERIOD);
      if (result.ok !== true || !sameIds(result.deletedIds, CHOSEN)) problems.push(show(result));
      if (env.native.state.guardCalls.length !== 2) problems.push(`guarded saves ${env.native.state.guardCalls.length}`);
      expectStored(env.rows(), without(AFTER_PLAIN, ["recent-10"]), problems);
      if (env.native.state.calls.includes("store_save_if:history")) problems.push("a plain save was made");
      return problems;
    });
    await check(area, "explicit deletion and pins still work on a store without the new command", async () => {
      const problems = [];
      const env = environment("desktop", fixtureRows(), PERIOD);
      env.native.state.guard = false;
      const s = await freshStorage();
      await s.loadHistoryEntries();
      if (!await s.deleteHistoryEntriesBatch(["old-60"])) problems.push("explicit delete failed");
      if (!await s.patchHistoryEntry("recent-2", { pinned: true })) problems.push("pin failed");
      expectStored(env.rows(), without(ALL_IDS, ["old-60"]), problems);
      return problems;
    });
  }

  const area = "desktop period";
  await check(area, "the guarded save carries the settings text the period was read from, and only the automatic clean-up uses it", async () => {
    const problems = [];
    const env = environment("desktop", fixtureRows(), null);
    const bus = channelBus();
    const a = await openWindow(env, bus, "A");
    env.setPeriod(PERIOD);
    const readFrom = env.native.state.docs.settings;
    await a.api.changeRetention(PERIOD);
    await settle(bus, [a]);
    const calls = env.native.state.guardCalls;
    if (calls.length !== 1 || calls[0].settings !== readFrom) problems.push(`guarded saves ${show(calls)}`);
    const s = await freshStorage();
    await s.loadHistoryEntries();
    env.native.state.guardCalls = [];
    if (!await s.patchHistoryEntry("recent-2", { pinned: true })) problems.push("pin failed");
    if (!await s.deleteHistoryEntriesBatch(["recent-10"])) problems.push("explicit delete failed");
    if (env.native.state.guardCalls.length) problems.push(`a pin or an explicit delete used the guarded save ${env.native.state.guardCalls.length} time(s)`);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 5: Clear History and single delete in a window that missed a pin or a note
// ---------------------------------------------------------------------------
async function deleteChecks() {
  const noteFor = (id) => ({ schemaVersion: 1, id, headline: "Kept formula", body: "body text", updatedAtMs: NOW - 1000 });
  // Another window pins a row and adds a note to another; this window never hears of it.
  const otherWindowPinsAndNotes = (env, pinId, noteId) => {
    if (noteId) env.putNote(noteFor(noteId));
    env.edit((rows) => rows.map((r) => r.id === pinId ? { ...r, pinned: true }
      : r.id === noteId ? { ...r, note: { headline: "Kept formula", hasBody: true } } : r));
  };
  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  for (const platform of ["web", "desktop"]) {
    const area = `${platform} delete`;
    const open = async (opts = {}) => {
      const env = environment(platform, fixtureRows(), null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A", { channel: false, deletes: true, ...opts });
      return { env, bus, a };
    };

    await check(area, "missed pin and note, then Clear: the pinned row stays, the noted row and its note go, and Undo brings both back as stored", async () => {
      const problems = [];
      const { env, bus, a } = await open();
      otherWindowPinsAndNotes(env, "recent-10", "recent-2");
      await a.api.clear("all");
      await settle(bus, [a]);
      expectStored(env.rows(), ["recent-10", "pinned-90"], problems, "after Clear");
      if (env.noteIds().includes("recent-2")) problems.push("the note of the cleared row was left behind");
      if (!a.ui.undo || a.ui.undo.entries.length !== 8) problems.push(`Undo holds ${a.ui.undo?.entries.length} rows, not 8`);
      if (!a.ui.undo?.label?.includes('"count":8')) problems.push(`message: ${a.ui.undo?.label}`);
      await a.api.undo();
      await settle(bus, [a]);
      const stored = byId(env.rows());
      expectStored(env.rows(), ALL_IDS, problems, "after Undo");
      if (stored.get("recent-10")?.pinned !== true) problems.push("recent-10 lost its pin");
      if (!stored.get("recent-2")?.note) problems.push("recent-2 came back without its note");
      if (!env.noteIds().includes("recent-2")) problems.push("the note of recent-2 did not come back");
      if (stored.get("marked-120")?.mark !== "star") problems.push("marked-120 lost its mark");
      return problems;
    });

    await check(area, "a pin that lands between the fresh read and the write keeps that row, and the message counts only rows deleted", async () => {
      const problems = [];
      const { env, bus, a } = await open({ channel: true });
      a.ui.beforeDelete = () => otherWindowPinsAndNotes(env, "recent-10", null);
      await a.api.clear("all");
      await settle(bus, [a]);
      expectStored(env.rows(), ["recent-10", "pinned-90"], problems);
      if (!a.ui.undo?.label?.includes('"count":8')) problems.push(`message: ${a.ui.undo?.label}`);
      if (a.ui.undo?.entries.some((r) => r.id === "recent-10")) problems.push("Undo would bring back a row that was not deleted");
      return problems;
    });

    await check(area, "the fresh read before Clear fails: nothing is deleted and the window says so", async () => {
      const problems = [];
      const { env, bus, a } = await open();
      env.failRead(1);
      await a.api.clear("all");
      await settle(bus, [a]);
      expectStored(env.rows(), ALL_IDS, problems);
      if (!a.ui.statuses.some((st) => st.isError && st.message === "store.historyWriteFailed")) problems.push(`statuses ${show(a.ui.statuses)}`);
      if (a.ui.undo) problems.push("an Undo was offered");
      return problems;
    });

    await check(area, "single delete of a row whose note was missed: the note goes with it and Undo brings back the row with its note", async () => {
      const problems = [];
      const { env, bus, a } = await open();
      otherWindowPinsAndNotes(env, "old-60", "recent-2");
      await a.api.deleteShown("recent-2");
      await settle(bus, [a]);
      expectStored(env.rows(), without(ALL_IDS, ["recent-2"]), problems, "after delete");
      if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
      if (a.ui.undo?.label !== "undo.deletedWithNote") problems.push(`message: ${a.ui.undo?.label}`);
      await a.api.undo();
      await settle(bus, [a]);
      expectStored(env.rows(), ALL_IDS, problems, "after Undo");
      if (!byId(env.rows()).get("recent-2")?.note) problems.push("recent-2 came back without its note");
      if (!env.noteIds().includes("recent-2")) problems.push("the note did not come back");
      return problems;
    });

    await check(area, "single delete still deletes the row the user picked, also one pinned elsewhere, and Undo restores the pin", async () => {
      const problems = [];
      const { env, bus, a } = await open();
      otherWindowPinsAndNotes(env, "old-60", null);
      await a.api.deleteShown("old-60");
      await settle(bus, [a]);
      expectStored(env.rows(), without(ALL_IDS, ["old-60"]), problems, "after delete");
      await a.api.undo();
      await settle(bus, [a]);
      if (byId(env.rows()).get("old-60")?.pinned !== true) problems.push("old-60 came back without its pin");
      return problems;
    });

    await check(area, "an entry added by another window that this window could not see when Clear was confirmed stays", async () => {
      const problems = [];
      const { env, bus, a } = await open();
      env.edit((rows) => [row("new-1", NOW - 60_000), ...rows]);
      await a.api.clear("all");
      await settle(bus, [a]);
      expectStored(env.rows(), ["new-1", "pinned-90"], problems);
      if (a.ui.undo?.entries.some((r) => r.id === "new-1")) problems.push("Undo lists the new entry");
      return problems;
    });

    await check(area, "a filtered Clear (marked rows) clears only the rows that view showed", async () => {
      const problems = [];
      const { env, bus, a } = await open();
      a.ui.filter = (r) => Boolean(r.mark);
      // Missed by this window: another window marks old-45.
      env.edit((rows) => rows.map((r) => r.id === "old-45" ? { ...r, mark: "star" } : r));
      await a.api.clear("marked");
      await settle(bus, [a]);
      expectStored(env.rows(), without(ALL_IDS, ["marked-120"]), problems);
      return problems;
    });

    await check(area, "a filtered Clear keeps a shown row that no longer fits the view (its mark was removed elsewhere)", async () => {
      const problems = [];
      const { env, bus, a } = await open();
      a.ui.filter = (r) => Boolean(r.mark);
      env.edit((rows) => rows.map((r) => r.id === "marked-120" ? { ...r, mark: null } : r));
      await a.api.clear("marked");
      await settle(bus, [a]);
      expectStored(env.rows(), ALL_IDS, problems);
      return problems;
    });

    await check(area, "control with live sync: pin and note seen, then Clear and Undo", async () => {
      const problems = [];
      const { env, bus, a } = await open({ channel: true });
      otherWindowPinsAndNotes(env, "recent-10", "recent-2");
      await a.api.reload();
      await a.api.clear("all");
      await settle(bus, [a]);
      expectStored(env.rows(), ["recent-10", "pinned-90"], problems, "after Clear");
      if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
      await a.api.undo();
      await settle(bus, [a]);
      expectStored(env.rows(), ALL_IDS, problems, "after Undo");
      if (!byId(env.rows()).get("recent-2")?.note || !env.noteIds().includes("recent-2")) problems.push("recent-2 came back without its note");
      return problems;
    });

    await check(area, "control with live sync: single delete of a row with a new note, then Undo", async () => {
      const problems = [];
      const { env, bus, a } = await open({ channel: true });
      otherWindowPinsAndNotes(env, null, "recent-2");
      await a.api.reload();
      await a.api.deleteShown("recent-2");
      await settle(bus, [a]);
      if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
      await a.api.undo();
      await settle(bus, [a]);
      if (!byId(env.rows()).get("recent-2")?.note || !env.noteIds().includes("recent-2")) problems.push("recent-2 came back without its note");
      return problems;
    });

    await check(area, "a note that lands between the fresh read and the write still goes with its row and comes back with Undo", async () => {
      const problems = [];
      const { env, bus, a } = await open({ channel: true });
      a.ui.beforeDelete = () => otherWindowPinsAndNotes(env, null, "recent-2");
      await a.api.deleteShown("recent-2");
      await settle(bus, [a]);
      if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
      await a.api.undo();
      await settle(bus, [a]);
      if (!byId(env.rows()).get("recent-2")?.note || !env.noteIds().includes("recent-2")) problems.push("recent-2 came back without its note");
      return problems;
    });

    await check(area, "control: Clear in the Pinned view still clears pinned rows", async () => {
      const problems = [];
      const { env, bus, a } = await open({ channel: true });
      await a.api.clear("pinned");
      await settle(bus, [a]);
      expectStored(env.rows(), [], problems);
      return problems;
    });
  }
}

// ---------------------------------------------------------------------------
// PART 6: a note edited in another window while Clear or single delete runs
// ---------------------------------------------------------------------------
async function noteRaceChecks() {
  const note = (id, headline, body, at) => ({ schemaVersion: 1, id, headline, body, updatedAtMs: at });
  // Another window saves the note of `id` (body and the row's note pointer), as its editor does.
  const writeNote = (env, n) => {
    env.putNote(n);
    env.edit((rows) => rows.map((r) => r.id === n.id ? { ...r, note: { headline: n.headline, hasBody: Boolean(n.body.trim()) } } : r));
  };
  const OLD = note("recent-2", "Kept formula", "first text", NOW - 5000);
  const LONGER = note("recent-2", "Kept formula", "first text, with the second line added", NOW - 1000);
  const RETITLED = note("recent-2", "Renamed formula", "first text", NOW - 1000);
  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  for (const platform of ["web", "desktop"]) {
    for (const notify of [false, true]) {
      const area = `${platform} note race${notify ? "" : " (no notifications)"}`;
      const open = async () => {
        const env = environment(platform, fixtureRows(), null);
        writeNote(env, OLD);
        const bus = channelBus();
        const a = await openWindow(env, bus, "A", { channel: notify, deletes: true });
        return { env, bus, a };
      };
      const undoGivesNote = async (env, bus, a, expected, problems) => {
        await a.api.undo();
        await settle(bus, [a]);
        const stored = env.noteOf("recent-2");
        if (!stored || stored.body !== expected.body || stored.headline !== expected.headline) problems.push(`after Undo the note is ${show(stored)}`);
        const pointer = byId(env.rows()).get("recent-2")?.note;
        if (!pointer || pointer.headline !== expected.headline) problems.push(`after Undo the row's note is ${show(pointer)}`);
      };

      for (const [label, edited] of [["same title, longer text", LONGER], ["changed title", RETITLED]]) {
        await check(area, `Clear: the note is edited after Clear started (${label}); Undo brings back the edited note`, async () => {
          const problems = [];
          const { env, bus, a } = await open();
          a.ui.beforeDelete = () => writeNote(env, edited);
          await a.api.clear("all");
          await settle(bus, [a]);
          if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
          await undoGivesNote(env, bus, a, edited, problems);
          return problems;
        });
      }

      await check(area, "single delete: the note is edited after the delete started; Undo brings back the edited note with its row", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        a.ui.beforeDelete = () => writeNote(env, LONGER);
        await a.api.deleteShown("recent-2");
        await settle(bus, [a]);
        expectStored(env.rows(), without(ALL_IDS, ["recent-2"]), problems, "after delete");
        if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
        await undoGivesNote(env, bus, a, LONGER, problems);
        return problems;
      });

      await check(area, "Clear: a pin and a note edit land after Clear started: row and edited note stay, and Undo leaves them alone", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        a.ui.beforeDelete = () => {
          writeNote(env, LONGER);
          env.edit((rows) => rows.map((r) => r.id === "recent-2" ? { ...r, pinned: true } : r));
        };
        await a.api.clear("all");
        await settle(bus, [a]);
        if (env.noteOf("recent-2")?.body !== LONGER.body) problems.push(`note ${show(env.noteOf("recent-2"))}`);
        if (a.ui.undo?.entries.some((r) => r.id === "recent-2") || a.ui.undo?.notes.some((n) => n.id === "recent-2")) problems.push("Undo holds recent-2");
        await a.api.undo();
        await settle(bus, [a]);
        if (env.noteOf("recent-2")?.body !== LONGER.body) problems.push("Undo changed the note");
        return problems;
      });

      await check(area, "Clear: a new row and a note edit land after Clear started: the new row stays and Undo brings back the edited note", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        a.ui.beforeDelete = () => {
          env.edit((rows) => [row("new-1", NOW - 60_000), ...rows]);
          writeNote(env, LONGER);
        };
        await a.api.clear("all");
        await settle(bus, [a]);
        expectStored(env.rows(), ["new-1", "pinned-90"], problems, "after Clear");
        await undoGivesNote(env, bus, a, LONGER, problems);
        return problems;
      });

      await check(area, "a note edited after a failed removal is not overwritten by Undo with an older copy", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        if (platform === "desktop") env.native.state.noteDeleteError = "write_failed";
        else env.failRead(2);
        await a.api.clear("all");
        await settle(bus, [a]);
        if (!env.noteIds().includes("recent-2")) problems.push("the note was removed");
        if (platform === "desktop") env.native.state.noteDeleteError = null;
        writeNote(env, LONGER);
        if (a.ui.undo) {
          await a.api.undo();
          await settle(bus, [a]);
        }
        if (env.noteOf("recent-2")?.body !== LONGER.body) problems.push(`note is ${show(env.noteOf("recent-2"))}`);
        return problems;
      });

      await check(area, "an editor still open on a cleared entry is refused and does not bring the row or note back", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        await a.api.clear("all");
        await settle(bus, [a]);
        const result = await a.s.commitNoteEdit("history", "recent-2", OLD, LONGER);
        if (result.ok) problems.push("the editor's save was accepted");
        if (env.rows().some((r) => r.id === "recent-2")) problems.push("the row came back");
        if (env.noteIds().includes("recent-2")) problems.push("the note came back");
        return problems;
      });

      if (platform === "desktop") {
        await check(area, "without the note editor's lock the desktop deletes the rows but leaves their notes in place", async () => {
          const problems = [];
          const { env, bus, a } = await open();
          const locks = navigator.locks;
          Object.defineProperty(navigator, "locks", { value: undefined, configurable: true, writable: true });
          try {
            await a.api.deleteShown("recent-2");
            await settle(bus, [a]);
          } finally {
            Object.defineProperty(navigator, "locks", { value: locks, configurable: true, writable: true });
          }
          if (env.rows().some((r) => r.id === "recent-2")) problems.push("the row was not deleted");
          if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("the note was removed or changed");
          await a.api.undo();
          await settle(bus, [a]);
          if (!byId(env.rows()).get("recent-2")?.note || env.noteOf("recent-2")?.body !== OLD.body) problems.push("Undo did not bring back the row with its note");
          return problems;
        });
      }

      await check(area, "control: a note in a newer format stops Clear and nothing is deleted", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        env.putNote({ ...OLD, schemaVersion: 99 });
        await a.api.clear("all");
        await settle(bus, [a]);
        expectStored(env.rows(), ALL_IDS, problems);
        if (!a.ui.statuses.some((st) => st.message === "note.errorReadOnly")) problems.push(`statuses ${show(a.ui.statuses)}`);
        return problems;
      });
    }
  }
}

// ---------------------------------------------------------------------------
// PART 7: Undo after another window brought the same entry back (an import)
// ---------------------------------------------------------------------------
async function undoAfterImportChecks() {
  const note = (id, headline, body, at) => ({ schemaVersion: 1, id, headline, body, updatedAtMs: at });
  const OLD = note("recent-2", "Kept formula", "first text", NOW - 5000);
  const NEWER = note("recent-2", "Imported formula", "imported text", NOW - 500);
  const pointer = (n) => ({ headline: n.headline, hasBody: Boolean(n.body.trim()) });
  const setNote = (env, n) => {
    env.putNote(n);
    env.edit((rows) => rows.map((r) => r.id === n.id ? { ...r, note: pointer(n) } : r));
  };
  // Window 2 imports recent-2 again: a newer title and body, pinned.
  const importNewer = (env) => {
    env.putNote(NEWER);
    env.edit((rows) => [row("recent-2", NOW - 400, { pinned: true, note: pointer(NEWER), expression: "imported" }), ...rows.filter((r) => r.id !== "recent-2")]);
  };
  const expectImported = (env, problems) => {
    const stored = env.rows().find((r) => r.id === "recent-2");
    if (!stored || stored.pinned !== true || stored.expression !== "imported" || stored.note?.headline !== NEWER.headline) problems.push(`recent-2 is ${show(stored)}`);
    const n = env.noteOf("recent-2");
    if (!n || n.body !== NEWER.body || n.headline !== NEWER.headline) problems.push(`its note is ${show(n)}`);
  };
  for (const platform of ["web", "desktop"]) {
    for (const notify of [false, true]) {
      const area = `${platform} undo after import${notify ? "" : " (no notifications)"}`;
      const open = async () => {
        const env = environment(platform, fixtureRows(), null);
        setNote(env, OLD);
        const bus = channelBus();
        const a = await openWindow(env, bus, "A", { channel: notify, deletes: true });
        return { env, bus, a };
      };
      const undo = async (bus, a) => {
        await a.api.undo();
        await settle(bus, [a]);
      };

      await check(area, "single delete, the same entry imported newer elsewhere, then Undo: the imported row and note stay", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        await a.api.deleteShown("recent-2");
        await settle(bus, [a]);
        importNewer(env);
        await undo(bus, a);
        expectImported(env, problems);
        return problems;
      });

      await check(area, "Clear, the same entry imported newer elsewhere, then Undo: the imported row and note stay and the other rows come back", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        await a.api.clear("all");
        await settle(bus, [a]);
        importNewer(env);
        await undo(bus, a);
        expectStored(env.rows(), ALL_IDS, problems);
        expectImported(env, problems);
        return problems;
      });

      await check(area, "a filtered Clear of three rows, one imported again, then Undo: two come back and the imported one stays", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        const three = ["recent-2", "recent-10", "old-45"];
        a.ui.filter = (r) => three.includes(r.id);
        await a.api.clear("all");
        await settle(bus, [a]);
        expectStored(env.rows(), without(ALL_IDS, three), problems, "after Clear");
        importNewer(env);
        await undo(bus, a);
        expectStored(env.rows(), ALL_IDS, problems, "after Undo");
        expectImported(env, problems);
        return problems;
      });

      await check(area, "only a newer note is stored again: Undo puts the row back pointing to that note and leaves the note alone", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        await a.api.deleteShown("recent-2");
        await settle(bus, [a]);
        env.putNote(NEWER);
        await undo(bus, a);
        const stored = env.rows().find((r) => r.id === "recent-2");
        if (!stored || stored.note?.headline !== NEWER.headline) problems.push(`recent-2 is ${show(stored)}`);
        if (env.noteOf("recent-2")?.body !== NEWER.body) problems.push(`its note is ${show(env.noteOf("recent-2"))}`);
        return problems;
      });

      await check(area, "a failed Undo stays on offer, and pressing it again restores row and note once", async () => {
        const problems = [];
        const { env, bus, a } = await open();
        await a.api.deleteShown("recent-2");
        await settle(bus, [a]);
        if (platform === "desktop") env.native.state.saveError = "write_failed";
        else env.failRead(1);
        await undo(bus, a);
        if (platform === "desktop") env.native.state.saveError = null;
        if (env.rows().some((r) => r.id === "recent-2")) problems.push("the failed Undo wrote the row");
        if (!a.ui.undo) problems.push("Undo is no longer offered");
        await undo(bus, a);
        const stored = env.rows().filter((r) => r.id === "recent-2");
        if (stored.length !== 1 || stored[0].note?.headline !== OLD.headline) problems.push(`recent-2 is ${show(stored)}`);
        if (env.noteOf("recent-2")?.body !== OLD.body) problems.push(`its note is ${show(env.noteOf("recent-2"))}`);
        return problems;
      });

      if (platform === "desktop") {
        await check(area, "without Web Locks: the imported row and note still stay after Undo", async () => {
          const problems = [];
          const { env, bus, a } = await open();
          await a.api.deleteShown("recent-2");
          await settle(bus, [a]);
          importNewer(env);
          const locks = navigator.locks;
          Object.defineProperty(navigator, "locks", { value: undefined, configurable: true, writable: true });
          try {
            await undo(bus, a);
          } finally {
            Object.defineProperty(navigator, "locks", { value: locks, configurable: true, writable: true });
          }
          expectImported(env, problems);
          return problems;
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// PART 8: desktop answers that are lost or can't be read (Clear, single delete, Undo)
// ---------------------------------------------------------------------------
async function desktopUncertainChecks() {
  const note = (id, headline, body, at) => ({ schemaVersion: 1, id, headline, body, updatedAtMs: at });
  const OLD = note("recent-2", "Kept formula", "first text", NOW - 5000);
  const pointer = (n) => ({ headline: n.headline, hasBody: Boolean(n.body.trim()) });
  const area = "desktop uncertain answers";
  const open = async () => {
    const env = environment("desktop", fixtureRows(), null);
    env.putNote(OLD);
    env.edit((rows) => rows.map((r) => r.id === "recent-2" ? { ...r, note: pointer(OLD) } : r));
    const bus = channelBus();
    const a = await openWindow(env, bus, "A", { channel: true, deletes: true });
    return { env, bus, a };
  };
  const fault = (env, cmd, mode, key) => env.native.state.faults.push({ cmd, mode, key });
  const run = async (bus, a, fn) => { await fn(); await settle(bus, [a]); };
  const rowOf = (env, id) => env.rows().find((r) => r.id === id);
  const saves = (env) => env.native.state.calls.filter((c) => c === "store_save_if:history").length;
  const noDangling = (env, problems) => {
    for (const r of env.rows()) if (r.note && !env.noteIds().includes(r.id) && r.id !== "noted-200") problems.push(`${r.id} points to a note that is not stored`);
  };

  await check(area, "Undo: the first read of History fails: nothing is written and Undo stays on offer", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    fault(env, "store_load", "throw", "history");
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")) problems.push("the row was written");
    if (env.noteIds().includes("recent-2")) problems.push("the note was written");
    if (!a.ui.undo?.entries.some((r) => r.id === "recent-2")) problems.push("Undo is no longer offered for recent-2");
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")?.note?.headline !== OLD.headline || env.noteOf("recent-2")?.body !== OLD.body) problems.push("the second Undo did not restore row and note");
    return problems;
  });

  await check(area, "Undo: a note that can't be read keeps that row on offer; the other rows come back; the next press finishes", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    await run(bus, a, () => a.api.clear("all"));
    fault(env, "note_load", "throw", "recent-2");
    await run(bus, a, () => a.api.undo());
    expectStored(env.rows(), without(ALL_IDS, ["recent-2"]), problems, "after the first Undo");
    if (!a.ui.undo || a.ui.undo.entries.length !== 1 || a.ui.undo.entries[0].id !== "recent-2") problems.push(`Undo offers ${show(a.ui.undo?.entries.map((r) => r.id))}`);
    await run(bus, a, () => a.api.undo());
    expectStored(env.rows(), ALL_IDS, problems, "after the second Undo");
    if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("the note did not come back");
    noDangling(env, problems);
    return problems;
  });

  await check(area, "Undo: the history save's answer is lost after it wrote: the rows count as restored, nothing dangles, nothing is written twice", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    const before = saves(env);
    fault(env, "store_save_if", "write-then-throw", "history");
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")?.note?.headline !== OLD.headline || env.noteOf("recent-2")?.body !== OLD.body) problems.push("row and note are not both back");
    if (saves(env) - before !== 1) problems.push(`${saves(env) - before} history saves`);
    if (a.ui.undo) problems.push("Undo is still offered for rows that are back");
    return problems;
  });

  for (const mode of ["write-then-throw", "write-then-unknown"]) {
    await check(area, `delete: the note removal's answer is lost after it removed the note (${mode}): Undo brings the note back`, async () => {
      const problems = [];
      const { env, bus, a } = await open();
      fault(env, "note_delete", mode, "recent-2");
      await run(bus, a, () => a.api.deleteShown("recent-2"));
      if (env.noteIds().includes("recent-2")) problems.push("the note is still stored");
      await run(bus, a, () => a.api.undo());
      if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("Undo did not bring the note back");
      noDangling(env, problems);
      return problems;
    });
  }

  await check(area, "delete: the note removal fails and the note is still there: it stays, and Undo brings the row back pointing to it", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    fault(env, "note_delete", "throw", "recent-2");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("the note is gone or changed");
    if (a.ui.undo?.notes.some((n) => n.id === "recent-2")) problems.push("Undo holds a copy of a note that was not removed");
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")?.note?.headline !== OLD.headline) problems.push("the row did not come back pointing to the note");
    return problems;
  });

  await check(area, "delete: the note removal's answer is lost and the note can't be read back: Undo keeps the copy and writes it only where no note is found", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    fault(env, "note_delete", "write-then-throw-unreadable", "recent-2");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    if (env.noteIds().includes("recent-2")) problems.push("the note is still stored");
    if (!a.ui.undo?.notes.some((n) => n.id === "recent-2")) problems.push("Undo lost the copy");
    await run(bus, a, () => a.api.undo());
    if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("Undo did not bring the note back");
    return problems;
  });

  await check(area, "delete: the history save's answer is lost after it wrote: the row is gone, its note goes too, Undo is offered and restores both", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    const before = saves(env);
    fault(env, "store_save_if", "write-then-throw", "history");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    if (rowOf(env, "recent-2")) problems.push("the row is still stored");
    if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
    if (saves(env) - before !== 1) problems.push(`${saves(env) - before} history saves (an unknown write was sent again)`);
    if (!a.ui.undo) problems.push("no Undo offered");
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")?.note?.headline !== OLD.headline || env.noteOf("recent-2")?.body !== OLD.body) problems.push("Undo did not restore row and note");
    return problems;
  });

  await check(area, "delete: the history save fails without writing: nothing is deleted and no Undo is offered", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    fault(env, "store_save_if", "throw", "history");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    expectStored(env.rows(), ALL_IDS, problems);
    if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("the note changed");
    if (a.ui.undo) problems.push("an Undo was offered");
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 9: desktop delete whose answer is lost AND whose read-back fails
// ---------------------------------------------------------------------------
async function desktopDoubleFailureChecks() {
  const note = (id, headline, body, at) => ({ schemaVersion: 1, id, headline, body, updatedAtMs: at });
  const OLD = note("recent-2", "Kept formula", "first text", NOW - 5000);
  const NEWER = note("recent-2", "Imported formula", "imported text", NOW - 500);
  const pointer = (n) => ({ headline: n.headline, hasBody: Boolean(n.body.trim()) });
  const area = "desktop lost answer and read-back";
  const open = async () => {
    const env = environment("desktop", fixtureRows(), null);
    env.putNote(OLD);
    env.edit((rows) => rows.map((r) => r.id === "recent-2" ? { ...r, note: pointer(OLD) } : r));
    const bus = channelBus();
    const a = await openWindow(env, bus, "A", { channel: true, deletes: true });
    return { env, bus, a };
  };
  const fault = (env, cmd, mode, key) => env.native.state.faults.push({ cmd, mode, key });
  const run = async (bus, a, fn) => { await fn(); await settle(bus, [a]); };
  const rowOf = (env, id) => env.rows().find((r) => r.id === id);
  const count = (env, call) => env.native.state.calls.filter((c) => c === call).length;
  const afterDelete = (env, a, problems, saves0) => {
    if (count(env, "store_save_if:history") - saves0 !== 1) problems.push(`${count(env, "store_save_if:history") - saves0} history saves`);
    if (count(env, "note_delete:undefined")) problems.push("a note removal was sent");
    if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("the note changed or went");
    if (!a.ui.statuses.some((st) => st.message === "store.historyWriteFailed")) problems.push("no message that the save may have failed");
    if (!a.ui.undo?.entries.some((r) => r.id === "recent-2")) problems.push("no Undo offered");
  };

  await check(area, "committed: the row is gone, its note stays, Undo is offered and brings the row back pointing to its note", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    const saves0 = count(env, "store_save_if:history");
    fault(env, "store_save_if", "write-then-throw-unreadable", "history");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    if (rowOf(env, "recent-2")) problems.push("the row is still stored");
    afterDelete(env, a, problems, saves0);
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")?.note?.headline !== OLD.headline) problems.push(`recent-2 is ${show(rowOf(env, "recent-2"))}`);
    if (a.ui.undo) problems.push("Undo still offered");
    return problems;
  });

  await check(area, "never written: the row stays, Undo is offered and changes nothing", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    const saves0 = count(env, "store_save_if:history");
    fault(env, "store_save_if", "throw-unreadable", "history");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    if (!rowOf(env, "recent-2")) problems.push("the row was deleted");
    afterDelete(env, a, problems, saves0);
    const before = JSON.stringify(env.rows());
    await run(bus, a, () => a.api.undo());
    if (JSON.stringify(env.rows()) !== before) problems.push("Undo changed History");
    if (a.ui.undo) problems.push("Undo still offered");
    return problems;
  });

  await check(area, "committed, then a newer row and note before Undo: the newer ones stay", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    fault(env, "store_save_if", "write-then-throw-unreadable", "history");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    env.putNote(NEWER);
    env.edit((rows) => [row("recent-2", NOW - 400, { pinned: true, note: pointer(NEWER), expression: "imported" }), ...rows]);
    await run(bus, a, () => a.api.undo());
    const r = rowOf(env, "recent-2");
    if (r?.expression !== "imported" || r?.pinned !== true) problems.push(`recent-2 is ${show(r)}`);
    if (env.noteOf("recent-2")?.body !== NEWER.body) problems.push("the newer note was replaced");
    return problems;
  });

  await check(area, "committed, then only a newer note before Undo: the row comes back pointing to the newer note", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    fault(env, "store_save_if", "write-then-throw-unreadable", "history");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    env.putNote(NEWER);
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")?.note?.headline !== NEWER.headline) problems.push(`recent-2 is ${show(rowOf(env, "recent-2"))}`);
    if (env.noteOf("recent-2")?.body !== NEWER.body) problems.push("the newer note was replaced");
    return problems;
  });

  await check(area, "Undo while History still can't be read keeps the offer; once it can, Undo restores", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    fault(env, "store_save_if", "write-then-throw-unreadable", "history");
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    env.native.state.status.history = "throw";
    await run(bus, a, () => a.api.undo());
    env.native.state.status.history = "ok";
    if (!a.ui.undo?.entries.some((r) => r.id === "recent-2")) problems.push("the Undo offer was lost");
    if (rowOf(env, "recent-2")) problems.push("a row was written while History could not be read");
    await run(bus, a, () => a.api.undo());
    if (rowOf(env, "recent-2")?.note?.headline !== OLD.headline) problems.push("the second Undo did not restore the row");
    return problems;
  });

  await check(area, "a Clear of three rows (one pinned) with the double failure: the pinned row is untouched, a row brought back meanwhile wins, the rest come back", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    const shown = ["recent-2", "recent-10", "old-45", "pinned-90"];
    a.ui.filter = (r) => shown.includes(r.id);
    fault(env, "store_save_if", "write-then-throw-unreadable", "history");
    await run(bus, a, () => a.api.clear("all"));
    expectStored(env.rows(), without(ALL_IDS, ["recent-2", "recent-10", "old-45"]), problems, "after Clear");
    if (a.ui.undo?.entries.some((r) => r.id === "pinned-90")) problems.push("Undo lists the pinned row");
    if (count(env, "note_delete:undefined")) problems.push("a note removal was sent");
    env.edit((rows) => [row("old-45", NOW - 300, { expression: "imported" }), ...rows]);
    await run(bus, a, () => a.api.undo());
    expectStored(env.rows(), ALL_IDS, problems, "after Undo");
    if (rowOf(env, "old-45")?.expression !== "imported") problems.push("the row brought back meanwhile was replaced");
    if (rowOf(env, "pinned-90")?.pinned !== true) problems.push("the pinned row changed");
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 10: Undo when History is full (2,000 unprotected rows): no row is evicted by Undo, and
// Undo never says a row came back that the limit removed
// ---------------------------------------------------------------------------
async function fullHistoryUndoChecks(platforms = ["web", "desktop"], half = 0) {
  // half 1 or 2: every other check of this part, so that the slow browser run fits two processes
  // under the time limit; runs 1 and 2 together hold every check exactly once.
  let k = 0;
  const pcheck = (area, label, fn) => (half && (k++ % 2) !== half - 1 ? undefined : check(area, label, fn));
  const LIMIT = 2000;
  const fullRows = (n) => Array.from({ length: n }, (_, i) => row(`f-${String(i).padStart(4, "0")}`, NOW - 10_000 + i));
  for (const platform of platforms) {
    const area = `${platform} undo with full History`;
    const open = async (n) => {
      const env = environment(platform, fullRows(n), null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A", { channel: true, deletes: true });
      return { env, bus, a };
    };
    const run = async (bus, a, fn) => { await fn(); await settle(bus, [a]); };
    const ids = (env) => env.rows().map((r) => r.id).sort();
    const same = (x, y) => x.length === y.length && x.every((id, i) => id === y[i]);
    for (const [which, id] of [["oldest", "f-0000"], ["newest", `f-${LIMIT - 1}`]]) {
      await pcheck(area, `${which} row deleted, another window fills the place, then Undo: nothing is evicted, the row stays on offer`, async () => {
        const problems = [];
        const { env, bus, a } = await open(LIMIT);
        await run(bus, a, () => a.api.deleteShown(id));
        env.edit((rows) => [row("new-1", NOW), ...rows]);
        const before = ids(env);
        await run(bus, a, () => a.api.undo());
        if (!same(ids(env), before)) problems.push(`History changed: ${show(ids(env).filter((x) => !before.includes(x)))} added, ${show(before.filter((x) => !ids(env).includes(x)))} removed`);
        if (!a.ui.undo?.entries.some((r) => r.id === id)) problems.push("Undo is no longer offered for the row that did not fit");
        if (!a.ui.statuses.some((st) => st.message === "store.historyWriteFailed")) problems.push("no message that Undo could not finish");
        return problems;
      });
      await pcheck(area, `control: ${which} row deleted at ${LIMIT - 1} rows, then Undo restores it and keeps every row`, async () => {
        const problems = [];
        const { env, bus, a } = await open(LIMIT - 1);
        const before = ids(env);
        await run(bus, a, () => a.api.deleteShown(which === "oldest" ? "f-0000" : `f-${LIMIT - 2}`));
        await run(bus, a, () => a.api.undo());
        if (!same(ids(env), before)) problems.push("History differs after Undo");
        if (a.ui.undo) problems.push("Undo still offered");
        return problems;
      });
    }
    const offered = (a) => (a.ui.undo?.entries || []).map((r) => r.id).sort();
    await pcheck(area, "a Clear of three rows with only one place free: the newest comes back, the two others stay on offer, nothing is evicted", async () => {
      const problems = [];
      const { env, bus, a } = await open(LIMIT);
      const three = ["f-0010", "f-0011", "f-0012"];
      a.ui.filter = (r) => three.includes(r.id);
      await run(bus, a, () => a.api.clear("all"));
      env.edit((rows) => [row("new-1", NOW), row("new-2", NOW - 1), ...rows]);
      const before = ids(env);
      await run(bus, a, () => a.api.undo());
      const added = ids(env).filter((x) => !before.includes(x));
      const removed = before.filter((x) => !ids(env).includes(x));
      if (removed.length) problems.push(`evicted ${show(removed)}`);
      if (!same(added, ["f-0012"])) problems.push(`restored ${show(added)}`);
      if (!same(offered(a), ["f-0010", "f-0011"])) problems.push(`on offer ${show(offered(a))}`);
      return problems;
    });

    await pcheck(area, "mixed pinned, noted and plain rows with no plain place free: pinned and noted come back, the plain one stays on offer", async () => {
      const problems = [];
      const { env, bus, a } = await open(LIMIT);
      env.putNote({ schemaVersion: 1, id: "f-0021", headline: "Kept", body: "text", updatedAtMs: NOW - 1 });
      env.edit((rows) => rows.map((r) => r.id === "f-0020" ? { ...r, pinned: true } : r.id === "f-0021" ? { ...r, note: { headline: "Kept", hasBody: true } } : r));
      await a.api.reload();
      const three = ["f-0020", "f-0021", "f-0022"];
      a.ui.filter = (r) => three.includes(r.id);
      await run(bus, a, () => a.api.clear("pinned"));
      env.edit((rows) => [row("new-1", NOW), row("new-2", NOW - 1), row("new-3", NOW - 2), ...rows]);
      const before = ids(env);
      await run(bus, a, () => a.api.undo());
      const removed = before.filter((x) => !ids(env).includes(x));
      if (removed.length) problems.push(`evicted ${show(removed)}`);
      for (const id of ["f-0020", "f-0021"]) if (!env.rows().some((r) => r.id === id)) problems.push(`${id} did not come back`);
      if (env.rows().some((r) => r.id === "f-0022")) problems.push("the plain row was put back without a free place");
      if (!same(offered(a), ["f-0022"])) problems.push(`on offer ${show(offered(a))}`);
      return problems;
    });

    await pcheck(area, "protected places full: the plain row still comes back, the pinned one stays on offer", async () => {
      const problems = [];
      const pinned = Array.from({ length: LIMIT }, (_, i) => row(`p-${String(i).padStart(4, "0")}`, NOW - 20_000 + i, { pinned: true }));
      const env = environment(platform, [...pinned, row("u-0000", NOW - 30_000)], null);
      const bus = channelBus();
      const a = await openWindow(env, bus, "A", { channel: true, deletes: true });
      a.ui.filter = (r) => r.id === "p-0000" || r.id === "u-0000";
      await run(bus, a, () => a.api.clear("pinned"));
      env.edit((rows) => [row("p-new", NOW, { pinned: true }), ...rows]);
      const before = ids(env);
      await run(bus, a, () => a.api.undo());
      if (before.some((x) => !ids(env).includes(x))) problems.push("a row was evicted");
      if (!env.rows().some((r) => r.id === "u-0000")) problems.push("the plain row did not come back");
      if (env.rows().some((r) => r.id === "p-0000")) problems.push("the pinned row was put back beyond the protected limit");
      if (!same(offered(a), ["p-0000"])) problems.push(`on offer ${show(offered(a))}`);
      return problems;
    });

    await pcheck(area, "a re-imported row among them keeps its place and copy; only the newest missing row fits", async () => {
      const problems = [];
      const { env, bus, a } = await open(LIMIT);
      const three = ["f-0010", "f-0011", "f-0012"];
      a.ui.filter = (r) => three.includes(r.id);
      await run(bus, a, () => a.api.clear("all"));
      env.edit((rows) => [row("f-0011", NOW - 5, { expression: "imported" }), row("new-1", NOW), ...rows]);
      const before = ids(env);
      await run(bus, a, () => a.api.undo());
      if (before.some((x) => !ids(env).includes(x))) problems.push("a row was evicted");
      if (env.rows().find((r) => r.id === "f-0011")?.expression !== "imported") problems.push("the re-imported row was replaced");
      if (!env.rows().some((r) => r.id === "f-0012") || env.rows().some((r) => r.id === "f-0010")) problems.push(`restored ${show(ids(env).filter((x) => !before.includes(x)))}`);
      if (!same(offered(a), ["f-0010"])) problems.push(`on offer ${show(offered(a))}`);
      return problems;
    });

    // Another writer takes a place at the moment of Undo's save (desktop: a forced conflict and retry;
    // browser: right before the transaction). Group "plain": 2,000 plain rows, f-0030 plain. Group
    // "protected": 1,999 pinned rows and f-0030 with a note (2,000 protected). Incoming plain, pinned
    // or marked. A row of the full kind stays on offer; otherwise it comes back. Nothing is evicted.
    const groupRows = (group) => (group === "plain" ? fullRows(LIMIT)
      : fullRows(LIMIT).map((r) => r.id === "f-0030" ? { ...r, note: { headline: "Kept", hasBody: true } } : { ...r, pinned: true }));
    const incomingRow = (kind) => row("in-1", NOW, kind === "pinned" ? { pinned: true } : kind === "marked" ? { mark: "star" } : {});
    for (const group of ["plain", "protected"]) {
      for (const kind of ["plain", "pinned", "marked"]) {
        const full = group === "plain" ? kind === "plain" : kind !== "plain";
        await pcheck(area, `${group} group, incoming ${kind} row at the save: f-0030 ${full ? "stays on offer and comes back once a place is free" : "comes back"}, nothing is evicted`, async () => {
          const problems = [];
          const env = environment(platform, groupRows(group), null);
          if (group === "protected") env.putNote({ schemaVersion: 1, id: "f-0030", headline: "Kept", body: "text", updatedAtMs: NOW - 1 });
          const bus = channelBus();
          const a = await openWindow(env, bus, "A", { channel: true, deletes: true });
          await run(bus, a, () => a.api.deleteShown("f-0030"));
          const take = () => env.edit((rows) => [incomingRow(kind), ...rows]);
          const saves0 = platform === "desktop" ? env.native.state.calls.filter((c) => c === "store_save_if:history").length : 0;
          if (platform === "desktop") env.native.arm("save", "history", take);
          else a.ui.beforeRestore = take;
          const before = [...ids(env).filter((x) => x !== "in-1"), "in-1"].sort();
          await run(bus, a, () => a.api.undo());
          const after = ids(env);
          if (!after.includes("in-1")) problems.push("the other writer's row is missing");
          const lost = before.filter((x) => !after.includes(x));
          if (lost.length) problems.push(`evicted ${show(lost)}`);
          if (platform === "desktop") {
            const saves = env.native.state.calls.filter((c) => c === "store_save_if:history").length - saves0;
            if (saves < 2) problems.push(`no conflict was forced (${saves} history save)`);
          }
          if (group === "protected") {
            // Desktop writes the note before the row, so it stays stored; in a browser the note left
            // with its row and waits in Undo's copy. Either way it must not be lost.
            const kept = env.noteOf("f-0030")?.body === "text";
            const inCopy = (a.ui.undo?.notes || []).some((n) => n.id === "f-0030" && n.body === "text");
            if (!kept && !(full && inCopy)) problems.push("the note of f-0030 was lost (neither stored nor in Undo's copy)");
          }
          if (full) {
            if (after.includes("f-0030")) problems.push("f-0030 was put back beyond the limit");
            if (!same(offered(a), ["f-0030"])) problems.push(`on offer ${show(offered(a))}`);
            if (!a.ui.statuses.some((st) => st.message === "store.historyWriteFailed")) problems.push("no message that Undo could not finish");
            env.edit((rows) => rows.filter((r) => r.id !== (group === "plain" ? "f-0005" : "f-0006")));
            await run(bus, a, () => a.api.undo());
            const back = env.rows().find((r) => r.id === "f-0030");
            if (!back) problems.push("the second press did not restore f-0030");
            else if (group === "protected" && (back.note?.headline !== "Kept" || env.noteOf("f-0030")?.body !== "text")) problems.push("f-0030 came back without its note");
          } else {
            const back = env.rows().find((r) => r.id === "f-0030");
            if (!back) problems.push("f-0030 did not come back");
            else if (group === "protected" && back.note?.headline !== "Kept") problems.push("f-0030 came back without its note");
            if (a.ui.undo) problems.push("Undo still offered");
          }
          return problems;
        });
      }
    }

    await pcheck(area, "full History: after a place is freed, pressing Undo again restores the row", async () => {
      const problems = [];
      const { env, bus, a } = await open(LIMIT);
      await run(bus, a, () => a.api.deleteShown("f-0000"));
      env.edit((rows) => [row("new-1", NOW), ...rows]);
      await run(bus, a, () => a.api.undo());
      env.edit((rows) => rows.filter((r) => r.id !== "f-0005"));
      await run(bus, a, () => a.api.undo());
      if (!env.rows().some((r) => r.id === "f-0000")) problems.push("f-0000 was not restored");
      if (!env.rows().some((r) => r.id === "new-1")) problems.push("the other window's row was evicted");
      if (a.ui.undo) problems.push("Undo still offered");
      return problems;
    });
  }
}

// ---------------------------------------------------------------------------
// PART 11: an import lands between a delete's or an Undo's note read and its note write (desktop)
// ---------------------------------------------------------------------------
async function importBetweenNoteStepsChecks() {
  const area = "desktop import between note steps";
  const OLD = { schemaVersion: 1, id: "recent-2", headline: "Kept formula", body: "first text", updatedAtMs: NOW - 5000 };
  const variants = [["same title, same date", OLD.headline, OLD.updatedAtMs], ["same title, new date", OLD.headline, NOW - 100],
    ["new title, same date", "Imported formula", OLD.updatedAtMs], ["new title, new date", "Imported formula", NOW - 100]];
  const link = (n) => ({ headline: n.headline, hasBody: Boolean(n.body.trim()) });
  const open = async () => {
    const env = environment("desktop", fixtureRows(), null);
    env.putNote(OLD);
    env.edit((rows) => rows.map((r) => r.id === "recent-2" ? { ...r, note: link(OLD) } : r));
    const bus = channelBus();
    const a = await openWindow(env, bus, "A", { channel: true, deletes: true });
    return { env, bus, a };
  };
  const run = async (bus, a, fn) => { await fn(); await settle(bus, [a]); };
  // The import: recent-2 pinned, with its replacement note (always a new body).
  const importNote = (headline, at) => ({ ...OLD, headline, body: "imported body", updatedAtMs: at });
  const doImport = (env, n) => {
    env.putNote(n);
    env.edit((rows) => [row("recent-2", NOW - 50, { pinned: true, note: link(n) }), ...rows.filter((r) => r.id !== "recent-2")]);
  };
  const expectImported = (env, n, problems) => {
    const r = env.rows().find((x) => x.id === "recent-2");
    if (!r || r.pinned !== true || r.note?.headline !== n.headline) problems.push(`recent-2 is ${show(r)}`);
    const stored = env.noteOf("recent-2");
    if (!stored || stored.body !== n.body || stored.headline !== n.headline) problems.push(`its note is ${show(stored)}`);
  };
  const noteWrites = (env) => ["note_save:undefined", "note_delete:undefined"].map((c) => env.native.state.calls.filter((x) => x === c).length).reduce((x, y) => x + y, 0);
  for (const [label, headline, at] of variants) {
    await check(area, `import right before the note removal of a Clear (${label}): the imported row keeps its note, also after Undo`, async () => {
      const problems = [];
      const { env, bus, a } = await open();
      const n = importNote(headline, at);
      const before = noteWrites(env);
      env.native.state.before.push({ cmd: "note_delete_if", key: "recent-2", fn: () => doImport(env, n) }, { cmd: "note_delete", key: "recent-2", fn: () => doImport(env, n) });
      await run(bus, a, () => a.api.clear("all"));
      expectImported(env, n, problems);
      if (a.ui.undo?.notes.some((x) => x.id === "recent-2")) problems.push("Undo holds a copy of the note");
      await run(bus, a, () => a.api.undo());
      expectImported(env, n, problems);
      if (noteWrites(env) - before) problems.push(`${noteWrites(env) - before} unconditional note writes`);
      return problems;
    });
    await check(area, `import right before Undo's note write (${label}): the imported row and note stay`, async () => {
      const problems = [];
      const { env, bus, a } = await open();
      await run(bus, a, () => a.api.deleteShown("recent-2"));
      const n = importNote(headline, at);
      const before = noteWrites(env);
      env.native.state.before.push({ cmd: "note_save_if", key: "recent-2", fn: () => doImport(env, n) }, { cmd: "note_save", key: "recent-2", fn: () => doImport(env, n) });
      await run(bus, a, () => a.api.undo());
      expectImported(env, n, problems);
      if (noteWrites(env) - before) problems.push(`${noteWrites(env) - before} unconditional note writes`);
      return problems;
    });
  }
  const n = importNote("Imported formula", NOW - 100);
  await check(area, "control: an import that was rolled back leaves delete and Undo as they were", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    const saved = { rows: JSON.stringify(env.rows()), note: env.noteOf("recent-2") };
    doImport(env, n);
    env.edit(() => JSON.parse(saved.rows));
    env.putNote(saved.note);
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    if (env.noteIds().includes("recent-2")) problems.push("the note was left behind");
    await run(bus, a, () => a.api.undo());
    if (env.noteOf("recent-2")?.body !== OLD.body) problems.push("Undo did not restore the note");
    return problems;
  });
  await check(area, "control: import before the delete: the pinned imported row stays through Clear", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    doImport(env, n);
    await run(bus, a, () => a.api.clear("all"));
    expectImported(env, n, problems);
    return problems;
  });
  await check(area, "control: import after the delete and before Undo: the imported row and note stay", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    doImport(env, n);
    await run(bus, a, () => a.api.undo());
    expectImported(env, n, problems);
    return problems;
  });
  await check(area, "control: import after Undo: the imported row and note replace the restored ones", async () => {
    const problems = [];
    const { env, bus, a } = await open();
    await run(bus, a, () => a.api.deleteShown("recent-2"));
    await run(bus, a, () => a.api.undo());
    doImport(env, n);
    expectImported(env, n, problems);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 4: The code that each window runs, and errors that escaped it
// ---------------------------------------------------------------------------
async function contractChecks() {
  const area = "contract";
  await check(area, "the regions of web/src/main.js that these checks run can be found", () => {
    sourceRegions();
    return [];
  });
  await check(area, "no error escaped a window's event handler", () =>
    unhandled.length === 0 ? [] : unhandled.slice(0, 3).map((err) => `unhandled: ${String(err?.message || err).slice(0, 160)}`));
}

// ---------------------------------------------------------------------------
// The browser's Web Locks, for the desktop stand-in: exclusive per name, first come first served.
if (!globalThis.navigator?.locks) {
  const queues = new Map();
  const locks = {
    request(name, ...rest) {
      const fn = rest.pop();
      if (rest[0]?.ifAvailable && queues.has(name)) return Promise.resolve().then(() => fn(null));
      const prev = queues.get(name) ?? Promise.resolve();
      const run = prev.then(() => fn({ name }));
      const tail = run.catch(() => {}).then(() => { if (queues.get(name) === tail) queues.delete(name); });
      queues.set(name, tail);
      return run;
    },
  };
  Object.defineProperty(globalThis.navigator, "locks", { value: locks, configurable: true, writable: true });
}
const started = performance.now();
console.log("history-cleanup-followup-qa: History after an automatic clean-up, in every window");
// PART 10 is slow (2,000-row stores): it runs in its own processes (browser in two halves, desktop) through
// scripts/history-undo-capacity-qa.mjs (each with the same time limit). This file alone runs
// PARTS 1-9 and does not count as the whole suite.
const capacity = process.argv.find((arg) => arg.startsWith("--capacity="))?.slice("--capacity=".length);
if (capacity) {
  const [platform, half = "0"] = capacity.split(":");
  if (!["web", "desktop"].includes(platform) || !["0", "1", "2"].includes(half)) throw new Error(`unknown --capacity=${capacity}`);
  await fullHistoryUndoChecks([platform], Number(half));
} else {
  await listChecks();
  await windowChecks();
  await settingsGuardChecks();
  await deleteChecks();
  await noteRaceChecks();
  await undoAfterImportChecks();
  await desktopUncertainChecks();
  await desktopDoubleFailureChecks();
  await importBetweenNoteStepsChecks();
  console.log("  note: PART 10 (Undo with full History) runs in scripts/history-undo-capacity-qa.mjs");
}
await contractChecks();
Date.now = realNow;
const passed = Object.values(tally).reduce((n, t) => n + t.passed, 0);
const failCount = Object.values(tally).reduce((n, t) => n + t.failed, 0);
for (const [area, t] of Object.entries(tally)) console.log(`  ${area}: ${t.passed} passed, ${t.failed} failed`);
console.log(`history-cleanup-followup-qa${capacity ? ` [PART 10, ${capacity}]` : " [PARTS 1-9, 11]"} ${failCount === 0 ? "PASS" : "FAIL"}: ${passed} passed, ${failCount} failed (${((performance.now() - started) / 1000).toFixed(1)} s)`);
if (failCount) {
  for (const name of failed) console.log("  failed: " + name);
  process.exitCode = 1;
}

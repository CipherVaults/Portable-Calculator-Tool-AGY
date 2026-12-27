// Notes on the desktop while an import, a delete, an Undo or another app process works on the
// same entry. Each case holds back exactly one command and lets something else happen first.
// The native store is an in-memory stand-in with the answers of src-tauri/src/commands.rs; the
// compare itself is tested in crates/pcalc-store. Set PCT_STORE to a program that serves the
// real DocStore (JSON lines, "serve DIR") to run the same cases on it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";

const row = (id, extra = {}) => ({ id, tool: "percent", calculator: "change", expression: "150 -> 180", result: "20%",
  timestampMs: 1766000000000, pinned: false, mark: null, savedBy: "manual", surface: "main", parentId: null, note: null,
  ref: { traceLines: ["150 -> 180"] }, inputs: { originalValue: "150", newValue: "180" }, ...extra });
const note = (body, headline = "old", updatedAtMs = 5, id = "r") => ({ schemaVersion: 1, id, headline, body, updatedAtMs });
const linked = (n, extra = {}) => row(n.id, { note: { headline: n.headline, hasBody: true }, ...extra });
const text = (value) => JSON.stringify(value);

function memoryStore() {
  const docs = new Map(); const notes = new Map();
  const load = (map, key) => map.has(key) ? { status: "ok", doc: map.get(key), readOnly: false, schemaVersion: 1 } : { status: "empty", doc: null };
  const same = (map, key, expected) => (map.get(key) ?? null) === (expected ?? null);
  const no = (error) => ({ ok: false, error });
  const run = {
    store_load: ({ name }) => load(docs, name),
    store_save_if: ({ name, expected, json }) => same(docs, name, expected) ? (docs.set(name, json), { ok: true, doc: json }) : no("conflict"),
    note_load: ({ id }) => load(notes, id),
    note_save: ({ id, json }) => (notes.set(id, json), { ok: true, doc: json }),
    note_delete: ({ id }) => (notes.delete(id), { ok: true }),
    note_save_if: ({ id, expected, json }) => same(notes, id, expected) ? (notes.set(id, json), { ok: true, doc: json }) : no("conflict"),
    note_delete_if: ({ id, expected }) => same(notes, id, expected) ? (notes.delete(id), { ok: true }) : no("conflict"),
    is_smoke_test: () => null,
  };
  return { call: async (cmd, args) => { assert.ok(run[cmd], "unexpected command " + cmd); return run[cmd](args); }, close() {} };
}

function realStore(program) {
  const dir = mkdtempSync(join(tmpdir(), "pct-note-compare-"));
  const child = spawn(program, ["serve", dir], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map(); let n = 0;
  createInterface({ input: child.stdout }).on("line", (line) => { const m = JSON.parse(line); const [ok, no] = waiting.get(m.id); waiting.delete(m.id); "err" in m ? no(m.err) : ok(m.ok); });
  return { call: (cmd, args) => new Promise((ok, no) => { waiting.set(++n, [ok, no]); child.stdin.write(JSON.stringify({ id: n, cmd, args }) + "\n"); }),
    close() { child.kill(); rmSync(dir, { recursive: true, force: true }); } };
}

// Just enough IndexedDB for the undo record of an import, and Web Locks in order of arrival.
function browserParts() {
  const stores = new Map(["docs", "backups", "notes", "history_entries"].map((name) => [name, new Map()]));
  const later = (work) => { const q = {}; setTimeout(() => { q.result = work(); q.onsuccess?.(); }); return q; };
  const db = { objectStoreNames: { contains: () => true }, transaction() {
    const tx = { objectStore: (name) => ({ get: (key) => later(() => stores.get(name).get(key)),
      put: (value, key) => later(() => void stores.get(name).set(key ?? value.key ?? value.id, value)), delete: (key) => later(() => void stores.get(name).delete(key)) }) };
    setTimeout(() => setTimeout(() => tx.oncomplete?.(), 2), 2);
    return tx;
  } };
  const tails = new Map();
  const locks = { request(name, ...rest) {
    const work = rest.pop();
    if (rest[0]?.ifAvailable && tails.has(name)) return Promise.resolve().then(() => work(null));
    const run = (tails.get(name) ?? Promise.resolve()).then(() => work({ name }));
    const tail = run.catch(() => {}).then(() => { if (tails.get(name) === tail) tails.delete(name); });
    tails.set(name, tail);
    return run;
  } };
  return { indexedDB: { open: () => later(() => db) }, locks };
}

const pause = (ms = 60) => new Promise((done) => setTimeout(done, ms));

async function desktop(t, rows, notes = []) {
  const store = process.env.PCT_STORE ? realStore(process.env.PCT_STORE) : memoryStore();
  t.after(() => store.close());
  if (rows.length) await store.call("store_save_if", { name: "history", expected: null, json: text({ schemaVersion: 1, entries: rows }) });
  for (const n of notes) await store.call("note_save", { id: n.id, json: text(n) });
  const app = { calls: [], fault: null };
  const invoke = async (cmd, args) => {
    app.calls.push(cmd);
    const fault = app.fault;
    if (!fault || !fault.on.test(cmd)) return store.call(cmd, args);
    app.fault = null;
    fault.seen();
    await fault.before?.();
    const answer = await store.call(cmd, args);
    if (fault.lose) throw new Error("test: the answer is lost");
    return answer;
  };
  const { indexedDB, locks } = browserParts();
  const local = new Map();
  Object.defineProperty(globalThis, "navigator", { value: { locks }, configurable: true });
  Object.assign(globalThis, { indexedDB, window: { __TAURI__: { core: { invoke } }, localStorage: {
    getItem: (key) => local.get(key) ?? null, setItem: (key, value) => local.set(key, String(value)), removeItem: (key) => local.delete(key) } } });
  app.storage = await import(`../web/src/storage.js?notes=${Math.random()}`);
  await app.storage.loadHistoryEntries();
  // Holds back the next command that matches. "held" resolves when it is about to be sent.
  app.hold = (on, { before, lose = false } = {}) => {
    let go; const gate = new Promise((done) => { go = done; });
    const held = new Promise((seen) => { app.fault = { on, seen, lose, before: before ?? (() => gate) }; });
    return { held, go };
  };
  app.import = (n, extra = { pinned: true }) => app.storage.runImport({ settings: null, countdowns: [], notes: [n], history: [linked(n, extra)], local: [] }, async (history) => {
    if (!await app.storage.saveNotes([n]) || !await app.storage.putHistoryEntriesBatch(history, [], [n])) throw new Error("import refused");
  });
  app.note = async (id = "r") => { const { doc } = await store.call("note_load", { id }); return doc ? JSON.parse(doc) : null; };
  app.row = async (id = "r") => { const { doc } = await store.call("store_load", { name: "history" }); return doc ? JSON.parse(doc).entries.find((item) => item.id === id) : undefined; };
  app.other = (n) => store.call("note_save", { id: n.id, json: text(n) }); // Another app process: it knows none of the locks.
  app.whole = async (wanted) => {
    const [stored, now] = [await app.row(), await app.note()];
    assert.equal(stored?.pinned, true, "the imported entry must stay pinned");
    assert.deepEqual(now, wanted, "the imported note must stay");
    assert.equal(stored.note?.headline, wanted.headline);
  };
  return app;
}

const OLD = note("old body");
// Neither the title nor the date says whether the body is the same. The last one is the same note.
const IMPORTED = [note("new body"), note("new body", "new"), note("new body", "old", 6), note("new body", "new", 6), OLD];

test("a delete that is still removing its note does not take the note of an import", async (t) => {
  for (const next of IMPORTED) {
    const app = await desktop(t, [linked(OLD), row("other")], [OLD]);
    const { held, go } = app.hold(/^note_delete/);
    const removal = app.storage.deleteHistoryRowsChecked(["r"], { keepPinned: true });
    await held;
    const done = app.import(next);
    await pause();
    go();
    assert.equal((await removal).ok, true);
    assert.equal((await done).ok, true);
    await app.whole(next);
  }
});

test("an Undo that is still writing its note does not replace the note of an import", async (t) => {
  for (const next of IMPORTED) {
    const app = await desktop(t, [linked(OLD), row("other")], [OLD]);
    const { rows, notes } = await app.storage.deleteHistoryRowsChecked(["r"]);
    const { held, go } = app.hold(/^note_save/);
    const undo = app.storage.restoreDeletedHistory(rows, notes);
    await held;
    const done = app.import(next);
    await pause();
    go();
    await undo;
    assert.equal((await done).ok, true);
    await app.whole(next);
  }
});

test("undoing an import waits for a delete, and keeps a note that another process saved", async (t) => {
  const app = await desktop(t, [linked(OLD), row("other")], [OLD]);
  const newer = note("written meanwhile", "old", 9);
  const result = await app.storage.runImport({ settings: null, countdowns: [], notes: [IMPORTED[0]], history: [], local: [] }, async () => {
    await app.storage.saveNotes([IMPORTED[0]]);
    app.hold(/^note_(save|delete)/, { before: () => app.other(newer) });
    throw new Error("test: stop here");
  });
  assert.equal(result.undone, true);
  assert.deepEqual(await app.note(), newer);
});

test("the note editor never replaces or deletes a note saved meanwhile", async (t) => {
  const newer = note("written meanwhile", "old", 9);
  for (const next of [note("edited", "old", 7), null]) {
    const app = await desktop(t, [linked(OLD)], [OLD]);
    app.hold(/^note_(save|delete)/, { before: () => app.other(newer) });
    const result = await app.storage.commitNoteEdit("history", "r", OLD, next);
    assert.deepEqual([result.ok, result.error], [false, "conflict"]);
    assert.deepEqual(await app.note(), newer);
  }
});

test("a lost answer is looked up, and the write is not sent again", async (t) => {
  for (const next of [note("edited", "old", 7), null]) {
    const app = await desktop(t, [linked(OLD)], [OLD]);
    app.hold(/^note_(save|delete)/, { before: () => {}, lose: true });
    const result = await app.storage.commitNoteEdit("history", "r", OLD, next);
    assert.equal(result.ok, true);
    assert.deepEqual(await app.note(), next);
    assert.equal(Boolean((await app.row()).note), Boolean(next));
    assert.equal(app.calls.filter((cmd) => /^note_(save|delete)/.test(cmd)).length, 1);
  }
});

test("the compared writes say what happened, and nothing falls back to a plain write", async (t) => {
  const app = await desktop(t, [linked(OLD)], [OLD]);
  const { saveNoteIf, deleteNoteIf } = app.storage;
  const next = note("next", "old", 8);
  assert.deepEqual(await saveNoteIf(next, null), { ok: false, error: "conflict" });
  assert.deepEqual(await deleteNoteIf(next), { ok: false, error: "conflict" });
  assert.deepEqual(await saveNoteIf(next, OLD), { ok: true, error: null });
  app.hold(/^note_delete_if/, { before: () => {}, lose: true });
  assert.deepEqual(await deleteNoteIf(next), { ok: false, error: "unconfirmed" });
  assert.equal(await app.note(), null);
  assert.deepEqual(await deleteNoteIf(next), { ok: false, error: "conflict" });
  assert.deepEqual(await saveNoteIf(OLD, null), { ok: true, error: null });
  assert.ok(!app.calls.some((cmd) => cmd === "note_save" || cmd === "note_delete"));
});

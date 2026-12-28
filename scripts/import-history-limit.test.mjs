// The History limit on the desktop while an import is not finished. The native store is an
// in-memory stand-in; IndexedDB answers only the reads of the import's mark and undo record.
// The browser store is tested in import-recovery-qa.mjs.
import assert from "node:assert/strict";
import test from "node:test";

const DAY = 86_400_000;
const now = Date.now();
const row = (id, ageDays, extra = {}) => ({ id, tool: "percent", calculator: "change", expression: id, result: "1.00%",
  timestampMs: now - ageDays * DAY, pinned: false, mark: null, savedBy: "manual", surface: "main", parentId: null, note: null,
  ref: { traceLines: [id] }, inputs: { originalValue: "1", newValue: "2" }, ...extra });
const full = [...Array.from({ length: 1999 }, (_, i) => row("most" + i, 60 - i / 100)), row("in", 1)];

async function desktop({ rows = full, mark = { id: "7", places: 1 }, done = "-", failMark = false, days = 90 } = {}) {
  const local = new Map([["pcalc:v1:importDone", done], ["pcalc:v1:indexedDb", "1"]]);
  const localStorage = { getItem: (key) => local.get(key) ?? null, setItem: (key, value) => local.set(key, String(value)), removeItem: (key) => local.delete(key) };
  const docs = new Map([["history", JSON.stringify({ schemaVersion: 1, entries: rows })], ["settings", JSON.stringify({ schemaVersion: 1, historyRetentionDays: days })]]);
  const notes = new Map();
  const save = ({ name, expected, json }) => (docs.get(name) ?? null) !== expected ? { ok: false, error: "conflict" } : (docs.set(name, json), { ok: true });
  const commands = {
    store_load: ({ name }) => docs.has(name) ? { status: "ok", doc: docs.get(name), readOnly: false, schemaVersion: 1 } : { status: "empty", doc: null },
    store_save_if: save,
    store_save_history_if_settings: ({ expected, json, settings }) => docs.get("settings") === settings ? save({ name: "history", expected, json }) : { ok: false, error: "conflict" },
    note_load: ({ id }) => notes.has(id) ? { status: "ok", doc: notes.get(id), readOnly: false, schemaVersion: 1 } : { status: "empty", doc: null },
    note_save_if: ({ id, expected, json }) => (notes.get(id) ?? null) === expected ? (notes.set(id, json), { ok: true }) : { ok: false, error: "conflict" },
  };
  const request = (value, error) => { const q = {}; setTimeout(() => error ? (q.error = error, q.onerror?.()) : (q.result = value, q.onsuccess?.())); return q; };
  const db = { objectStoreNames: { contains: () => true }, transaction: () => ({ objectStore: (name) => ({
    get: (key) => key === "import_open" && failMark ? request(undefined, new Error("test: read failed")) : request(name === "docs" && key === "import_open" ? mark ?? undefined : undefined) }) }) };
  globalThis.indexedDB = { open: () => request(db) };
  globalThis.window = { localStorage, __TAURI__: { core: { invoke: async (cmd, args) => { assert.ok(commands[cmd], "unexpected command " + cmd); return commands[cmd](args); } } } };
  let busy = false;
  const locks = { request: async (name, ...rest) => { const fn = rest.pop(); if (rest[0]?.ifAvailable && name === "pcalc-import" && busy) return fn(null); return fn({ name }); } };
  Object.defineProperty(globalThis, "navigator", { value: { locks }, configurable: true });
  const storage = await import(`../web/src/storage.js?limit=${Math.random()}`);
  await storage.loadHistoryEntries();
  return { storage, run: (value) => { busy = value; }, ids: () => JSON.parse(docs.get("history")).entries.map((item) => item.id), save: (id) => storage.putHistoryEntry(row(id, 0), []) };
}
const oldest = (ids) => ["most0", "most1", "most2"].filter((id) => !ids.includes(id));

test("a new entry does not push out one that has its place without the unfinished import", async () => {
  const app = await desktop();
  assert.equal(await app.save("new1"), true);
  assert.deepEqual([app.ids().length, oldest(app.ids())], [2001, []]);
  assert.equal(await app.save("new2"), true);
  assert.deepEqual([app.ids().length, oldest(app.ids())], [2001, ["most0"]]);
});

test("a changed note does not push it out either", async () => {
  // The entry with the note no longer counts, so one more ordinary one is needed.
  const app = await desktop({ rows: [...full, row("new1", 0), row("new2", 0)] });
  const next = { schemaVersion: 1, id: "new1", headline: "h", body: "b", updatedAtMs: now };
  assert.equal((await app.storage.commitNoteEdit("history", "new1", null, next)).ok, true);
  assert.deepEqual([app.ids().length, oldest(app.ids())], [2002, []]);
});

test("after a finished import, or without one, the usual limit applies", async () => {
  for (const state of [{ done: "7" }, { mark: null }]) {
    const app = await desktop(state);
    assert.equal(await app.save("new1"), true);
    assert.deepEqual([app.ids().length, oldest(app.ids())], [2000, ["most0"]]);
  }
});

test("when the mark cannot be read, nothing goes for the most one import can add", async () => {
  const app = await desktop({ failMark: true });
  assert.equal(await app.save("new1"), true);
  assert.deepEqual([app.ids().length, oldest(app.ids())], [2001, []]);
});

test("no clean-up by age while an import runs, waits to be undone, or cannot be checked", async () => {
  for (const state of [{}, { failMark: true }, { mark: null, running: true }]) {
    const app = await desktop({ ...state, days: 30 });
    app.run(Boolean(state.running));
    assert.deepEqual(await app.storage.pruneExpiredHistoryEntries(["most0"], 30), { ok: false, deletedIds: [] });
    assert.deepEqual(oldest(app.ids()), []);
  }
  const app = await desktop({ mark: null, days: 30 });
  assert.deepEqual(await app.storage.pruneExpiredHistoryEntries(["most0"], 30), { ok: true, deletedIds: ["most0"] });
  assert.deepEqual(oldest(app.ids()), ["most0"]);
});

// The keyed read of many History rows must answer like one read per row.
import assert from "node:assert/strict";
import test from "node:test";
import { deleteKeys, fingerprint, jobWasStored, readHistoryRows } from "../web/src/storage-tx.js";

const rows = Array.from({ length: 60 }, (_, i) => ({ id: "r" + String(i).padStart(2, "0"), n: i }));
rows[7] = { id: "r07", schemaVersion: 999 }; // A newer row and a damaged one come back as they are. The caller judges them.
rows[8] = { id: "r08", tool: 5 };
function fakeStore() {
  const calls = [];
  const answer = (value) => { const q = {}; queueMicrotask(() => { q.result = value; q.onsuccess(); }); return q; };
  return { calls, get: (id) => { calls.push("get"); return answer(rows.find((row) => row.id === id)); }, getAll: () => { calls.push("getAll"); return answer(rows); } };
}

test("order, duplicates and absent rows are the same with one read as with many", async () => {
  const ids = ["r59", "missing", "r07", "r03", "r59", "r08"].concat(rows.map((row) => row.id));
  const store = fakeStore();
  const found = await readHistoryRows(store, ids);
  assert.deepEqual(found, ids.map((id) => rows.find((row) => row.id === id)));
  assert.deepEqual(store.calls, ["getAll"]);
});

test("up to 32 rows are read by key", async () => {
  const store = fakeStore();
  assert.deepEqual(await readHistoryRows(store, ["r01", "missing", "r01"]), [rows[1], undefined, rows[1]]);
  assert.deepEqual(store.calls, ["get", "get", "get"]);
});

// An import of `items` is one transaction. The page asks what is stored after a worker gave no answer.
const look = (now, items, undo, shutOut) => jobWasStored({ transaction: () => ({ objectStore: () => ({
  get: (id) => { const q = {}; queueMicrotask(() => { q.result = now.find((row) => row.id === id); q.onsuccess(); }); return q; },
}) }) }, { store: "history_entries", items, undo }, shutOut);
const a = { id: "a", n: 1 }; const a2 = { id: "a", n: 2 }; const b = { id: "b", n: 1 }; const full = { id: "full", n: 0 };

test("an import counts as stored only when one new value is there", async () => {
  const items = [["a", a, fingerprint(a2)], ["b", null, fingerprint(b)], ["full", full, null]];
  for (const shutOut of [false, true]) {
    assert.equal(await look([a, full], items, false, shutOut), false);
    assert.equal(await look([a], items, false, shutOut), false, "a missing old entry alone proves nothing");
    assert.equal(await look([a2, b], items, false, shutOut), true);
    assert.equal(await look([b], items, false, shutOut), true, "another window may have removed the rest");
  }
});

test("an import that changes nothing, or only removes entries over the limit, proves nothing while its worker can write", async () => {
  const items = [["a", a, fingerprint(a)], ["full", full, null]];
  for (const now of [[a, full], [a]]) {
    assert.equal(await look(now, items, false, false), false);
    assert.equal(await look(now, items, false, true), true); // All of the imported data is there.
  }
});

test("an undo is done only when a removed entry is back too, and the worker can write no more", async () => {
  const items = [["a", a, fingerprint(a)], ["full", full, null]];
  assert.equal(await look([a], items, true, true), false);
  assert.equal(await look([a, full], items, true, true), true);
  assert.equal(await look([a, full], items, true, false), false);
});

test("many rows are deleted by runs of neighbours, and no other row goes", async () => {
  globalThis.IDBKeyRange ??= { bound: (lower, upper) => ({ lower, upper }) };
  const all = Array.from({ length: 200 }, (_, i) => "r" + i).sort(); // The store's own order: r0, r1, r10, r100 ...
  for (const [gone, most] of [[all, 1], [all.filter((id) => id !== "r100"), 2], [all.filter((_, i) => i % 3), 67], [all.slice(20, 60), 1], [["r5", "r7", "missing"], 3], [[...all.slice(50), "missing"], 1]]) {
    const left = new Set(all); let asked = 0;
    await deleteKeys({
      getAllKeys: () => { const q = {}; queueMicrotask(() => { q.result = all; q.onsuccess(); }); return q; },
      delete: (key) => { asked += 1; for (const id of all) if (typeof key === "string" ? id === key : key.lower <= id && id <= key.upper) left.delete(id); },
    }, [...gone].reverse());
    assert.deepEqual([...left], all.filter((id) => !gone.includes(id)));
    assert.ok(asked <= most, `${asked} requests`);
  }
});

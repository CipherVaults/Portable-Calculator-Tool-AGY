// Checking an import asks the engine about several items together. What the user is told must
// not depend on that: the first bad item, its number and its reason stay the same.
//
//   node --test scripts/import-check.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { buildExportBundle, validateImportBundle } from "../web/src/storage-core.js";

const row = (i, extra = {}) => ({ id: "r" + i, tool: "percent", expression: "saved " + i, ...extra });
const note = (i, extra = {}) => ({ schemaVersion: 1, id: "r" + i, headline: "n" + i, body: "", updatedAtMs: 1, ...extra });
const text = (entries, notes = []) => {
  const file = buildExportBundle({ appVersion: "3.0.0", settings: null, countdowns: null, historyEntries: [], notes: [], project: null });
  Object.assign(file.parts, { history: { schemaVersion: 1, entries }, notes });
  return JSON.stringify(file);
};
const many = (count, make = row) => Array.from({ length: count }, (_, i) => make(i));
const refuse = (message) => ({ ok: "false", error: { code: "invalid", message } });

// Stands in for the engine. Counts the waits, and refuses items that say so.
function engine() {
  const seen = { calls: 0, waits: 0, atOnce: 0, open: 0, characters: 0, most: 0 };
  const ask = async (op, item) => {
    if (!/^(history|notes)\./.test(op)) return { ok: "true", result: { doc: item } };
    const size = JSON.stringify(item).length;
    if (seen.open === 0) { seen.waits += 1; seen.characters = 0; }
    seen.calls += 1; seen.open += 1; seen.characters += size;
    seen.atOnce = Math.max(seen.atOnce, seen.open); seen.most = Math.max(seen.most, seen.characters);
    await new Promise((done) => setTimeout(done, 0));
    seen.open -= 1;
    if (op.startsWith("history") && size > 65536) return refuse("Request exceeds 65536 bytes.");
    return item.bad ? refuse(item.bad) : { ok: "true", result: { doc: item } };
  };
  return { seen, ask };
}
const run = async (...parts) => { const { seen, ask } = engine(); return { seen, result: await validateImportBundle(text(...parts), ask) }; };

test("a full history needs far fewer waits than entries, and every entry is still checked", async () => {
  const { seen, result } = await run(many(1999), many(100, note));
  assert.equal(result.ok, true, result.message);
  assert.equal(result.bundle.historyEntries.length, 1999);
  assert.equal(seen.calls, 2099);
  assert.ok(seen.waits <= 67, `${seen.waits} waits`);
  assert.ok(seen.atOnce <= 32, `${seen.atOnce} at once`);
});

test("the first bad entry is named, wherever it stands in its group", async () => {
  for (const at of [0, 1, 31, 32, 33, 50, 63, 64, 98]) {
    const entries = many(99);
    entries[at].bad = "first problem";
    if (at + 1 < 99) entries[at + 1].bad = "second problem";
    const { result } = await run(entries);
    assert.equal(result.code, "invalid_history_entry");
    assert.equal(result.message, `History entry #${at}: first problem`);
  }
});

test("an entry over the size limit is refused by its own number, and its neighbours are not", async () => {
  const entries = many(99);
  entries[40].expression = "x".repeat(70000);
  assert.equal((await run(entries)).result.message, "History entry #40: Request exceeds 65536 bytes.");
});

test("an entry that is no entry is reported in its turn", async () => {
  for (const broken of [null, 7, "text", [], {}, { id: "" }]) {
    const entries = many(60);
    entries[45] = broken;
    assert.equal((await run(entries)).result.message, "History entry #45 is invalid.");
    entries[44].bad = "earlier problem";
    assert.equal((await run(entries)).result.message, "History entry #44: earlier problem");
  }
});

test("large entries travel in smaller groups", async () => {
  const { seen, result } = await run(many(40, (i) => row(i, { expression: "x".repeat(60000) })), many(40, (i) => note(i, { body: "y".repeat(190000) })));
  assert.equal(result.ok, true, result.message);
  assert.ok(seen.most <= 4_000_000, `${seen.most} characters at once`);
});

test("notes keep their limits, their order and their numbers", async () => {
  const notes = many(80, note);
  notes[70].bad = "note problem";
  assert.match((await run(many(80), notes)).result.message, /#70\b.*note problem/);
  notes[60].body = "y".repeat(7_000_000);
  assert.match((await run(many(80), notes)).result.message, /#60\b/);
  notes[50].schemaVersion = 99;
  assert.match((await run(many(80), notes)).result.message, /#50\b/);
});

test("an engine that stops during a group is asked again about each entry alone", async () => {
  const failed = new Set();
  const ask = async (op, item) => {
    const fails = /^r(4\d|5\d)$/.test(item.id) && !failed.has(item.id);
    failed.add(item.id);
    return fails ? refuse("Engine worker stopped.") : { ok: "true", result: { doc: item } };
  };
  assert.equal((await validateImportBundle(text(many(99)), ask)).ok, true);
  const gone = async (op, item) => op.startsWith("history") ? refuse("Engine worker stopped.") : { ok: "true", result: { doc: item } };
  assert.equal((await validateImportBundle(text(many(99)), gone)).message, "History entry #0: Engine worker stopped.");
});

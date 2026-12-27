// Hold the wall clock still across two imports. A reservation can fail while
// IndexedDB still accepts notes. Reopen exactly the state after the note write.
import assert from "node:assert/strict";
import test from "node:test";

const mark = "pcalc:v1:importDone", figureKey = "pcalc:geometry:figure:sample";
const figure = title => ({ version: 1, figure: { title, objects: [], measures: [], constraints: [] } });
const note = body => ({ schemaVersion: 1, id: "note00", headline: "Example", body, updatedAtMs: 1750000000001 });
const seed = { settings: null, history: [], countdowns: [], notes: [] };

for (const previous of ["complete", "progress"]) {
  test("A repeated timestamp cannot reuse another import's " + previous + " mark", async t => {
    t.mock.method(Date, "now", () => 1770800000000);
    let local = new Map(), tables = new Map(["docs", "backups", "notes"].map(k => [k, new Map()]));
    let blocked = false, progress;
    const localStorage = {
      getItem: k => local.get(k) ?? null,
      setItem(k, value) {
        if (k === mark && blocked) throw Error("Storage refused");
        if (k === mark && value.includes(":")) progress = value;
        local.set(k, value);
      },
      removeItem: k => local.delete(k),
    };
    const later = work => {
      const request = {};
      queueMicrotask(() => { request.result = work(); request.onsuccess?.(); });
      return request;
    };
    const db = { transaction() {
      const tx = { objectStore: name => ({
        get: k => later(() => structuredClone(tables.get(name).get(k))),
        put: (v, k) => later(() => void tables.get(name).set(k ?? v.key ?? v.id, structuredClone(v))),
        delete: k => later(() => void tables.get(name).delete(k)),
      }) };
      setImmediate(() => tx.oncomplete?.());
      return tx;
    } };
    const locks = { request: async (name, ...args) => args.at(-1)({ name }) };
    for (const [name, value] of Object.entries({
      navigator: { locks }, window: { localStorage }, indexedDB: { open: () => later(() => db) },
    })) {
      const prior = Object.getOwnPropertyDescriptor(globalThis, name);
      Object.defineProperty(globalThis, name, { value, configurable: true });
      t.after(() => {
        if (prior) Object.defineProperty(globalThis, name, prior);
        else delete globalThis[name];
      });
    }
    const app = await import("../web/src/storage.js?clock=" + previous);
    const figures = { sample: figure("Target") };
    const plan = { ...seed, local: app.projectLocalValues({ geometryFigures: figures }) };
    const first = await app.runImport(plan, async (_, expected) => {
      assert.equal(app.importGeometryFigures(figures, expected), true);
    });
    assert.equal(first.ok, true);
    assert.equal(await app.recoverInterruptedImport(), null);
    if (previous === "progress") {
      assert.ok(progress);
      local.set(mark, progress);
    }
    local.set(figureKey, JSON.stringify(figure("Original")));
    tables.get("notes").set("note00", note("Original"));
    blocked = true;
    let snapshot;
    await app.runImport({ ...plan, notes: [note("Imported")] }, async () => {
      assert.equal(await app.saveNotes([note("Imported")]), true);
      // Another writer independently saves a matching value. This import
      // has not started its own local writes.
      local.set(figureKey, JSON.stringify(figures.sample));
      snapshot = structuredClone({ local, tables });
      throw Error("Stop immediately after Notes");
    });
    assert.ok(snapshot);
    ({ local, tables } = snapshot);
    blocked = false;
    assert.equal(tables.get("notes").get("note00").body, "Imported");
    assert.equal(await app.recoverInterruptedImport(), "undone");
    assert.equal(tables.get("notes").get("note00").body, "Original");
    assert.equal(local.get(figureKey), JSON.stringify(figures.sample));
    assert.equal(await app.recoverInterruptedImport(), null);
  });
}

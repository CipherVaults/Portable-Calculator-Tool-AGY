import assert from "node:assert/strict";
import test from "node:test";
import { importGeometryFigures, projectLocalValues, runImport, saveMemoryBank } from "../web/src/storage.js";
import { openInstrumentSession } from "../web/src/tools/instrument-session.js";

const figure = (title, version = 1) => ({ version, figure: { title, objects: [], measures: [], constraints: [] } });
const raw = title => JSON.stringify(figure(title));
const [a, b, c] = ["a", "b", "c"].map(id => "pcalc:geometry:figure:" + id);

function localOnly(t, storage) {
  for (const [name, value] of [["navigator", {}], ["window", { localStorage: storage }]]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
}

const incoming = { a: figure("NEW"), b: figure("NEW"), c: figure("NEW") };
const plan = () => ({ settings: null, notes: [], countdowns: [], history: [],
  local: projectLocalValues({ geometryFigures: incoming }) });

// Restore A, then B, then C. Change B after the space estimate but before its turn.
for (const [kind, peer] of [
  ["no change", null], ["edited", raw("Another edit")], ["newer", JSON.stringify(figure("Future", 2))],
  ["deleted", undefined], ["read denied", null],
]) {
  test("Import rollback checks the next local document again, " + kind, async t => {
    const old = raw("OLD");
    const data = new Map([[a, old], [b, old], [c, old]]);
    let rollingBack = false, denyRead = false;
    localOnly(t, {
      getItem(key) {
        if (key === b && denyRead) throw Error("Read refused");
        return data.get(key) ?? null;
      },
      setItem(key, value) {
        data.set(key, value);
        if (!rollingBack || key !== a) return;
        if (peer === undefined) data.delete(b);
        else if (peer !== null) data.set(b, peer);
        denyRead = kind === "read denied";
      },
      removeItem(key) { data.delete(key); },
    });
    const stop = Error("Stop after writing the project");
    const outcome = await runImport(plan(), async () => {
      assert.equal(importGeometryFigures(incoming), true);
      rollingBack = true;
      throw stop;
    });
    assert.equal(outcome.error, stop);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.undone, !denyRead);
    assert.equal(data.get(a), old);
    assert.equal(data.get(b), denyRead ? raw("NEW") : peer === null ? old : peer);
    assert.equal(data.get(c), old);
  });
}

const key = "pcalc:instrument:main", listKey = key + ":lists:1", memoryKey = "pcalc:v1:memoryBank";
const sessionDoc = expression => ({
  app: "calculate", tab: "worksheet", lastTabs: {}, symbols: {}, graph: {}, forms: {},
  options: { angleUnit: "deg", graphAngle: "deg", numberFormat: "NORM", complexMode: "real", resultFormat: "exact" },
  calculator: { expression, ans: "0", canonical: "0", exact: null, evaluated: false, start: 0, end: 0 },
});
const list = value => ({ version: 1, lists: Array.from({ length: 26 }, () => ({ name: "", values: [value], colors: [1] })) });
const bank = value => ({ slots: [{ value }] });

// A project import may wait for notes and History after recording the old local
// values. An intervening edit belongs to its writer, even on a successful import.
for (const kind of ["unchanged", "figure", "next figure", "memory", "deleted", "list", "session"]) {
  test("Import compares the project with the undo record before each write, " + kind, async t => {
    const project = { geometryFigures: incoming, memoryBank: bank("65"), statListFiles: { 1: list("65") },
      scientificSession: sessionDoc("65") };
    const before = new Map([[a, raw("OLD")], [b, raw("OLD")], [c, raw("OLD")],
      [memoryKey, JSON.stringify({ version: 1, bank: bank("2") })], [listKey, JSON.stringify(list("2"))]]);
    const data = new Map(before);
    const store = {
      getItem: name => data.get(name) ?? null,
      setItem(name, value) {
        data.set(name, value);
        if (kind === "next figure" && name === a && value === raw("NEW")) {
          data.set(b, raw("Edited"));
          before.set(b, data.get(b));
        }
      },
      removeItem(name) { data.delete(name); },
    };
    localOnly(t, store);
    const session = openInstrumentSession("main", { storageOverride: store });
    const result = await runImport({ ...plan(), local: projectLocalValues(project, key) }, async (_, expected) => {
      await Promise.resolve();
      if (kind === "figure") data.set(a, raw("Edited"));
      if (kind === "memory") data.set(memoryKey, JSON.stringify({ version: 1, bank: bank("81") }));
      if (kind === "deleted") data.delete(memoryKey);
      if (kind === "list") data.set(listKey, JSON.stringify(list("81")));
      if (kind === "session") assert.equal(session.replaceDocument(sessionDoc("81")), true);
      for (const name of [a, memoryKey, listKey, key]) {
        if (data.has(name)) before.set(name, data.get(name));
        else before.delete(name);
      }
      if (!importGeometryFigures(project.geometryFigures, expected) ||
          !saveMemoryBank(project.memoryBank, expected) || !session.importProject(project, expected)) {
        throw Error("Project has changed");
      }
    });
    if (kind === "unchanged") {
      assert.equal(result.ok, true);
      assert.equal(JSON.parse(data.get(key)).document.calculator.expression, "65");
      assert.equal(data.get(listKey), JSON.stringify(list("65")));
      assert.equal(data.get(memoryKey), JSON.stringify({ version: 1, bank: bank("65") }));
      assert.equal(data.get(b), raw("NEW"));
    } else {
      assert.equal(result.error?.message, "Project has changed");
      assert.equal(result.undone, true);
      assert.deepEqual(data, before);
    }
  });
}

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
    const outcome = await runImport(plan(), async (_, expected) => {
      assert.equal(importGeometryFigures(incoming, expected), true);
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
for (const scenario of ["unchanged", "figure", "next figure", "memory", "deleted", "list", "session",
  "same figure", "same next figure", "same memory", "same list", "same session"]) {
  test("Import compares the project with the undo record before each write, " + scenario, async t => {
    const same = scenario.startsWith("same ");
    const kind = same ? scenario.slice(5) : scenario;
    const title = same ? "NEW" : "Edited", value = same ? "65" : "81";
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
          data.set(b, raw(title));
          before.set(b, data.get(b));
        }
      },
      removeItem(name) { data.delete(name); },
    };
    localOnly(t, store);
    const session = openInstrumentSession("main", { storageOverride: store });
    const result = await runImport({ ...plan(), local: projectLocalValues(project, key) }, async (_, expected) => {
      await Promise.resolve();
      if (kind === "figure") data.set(a, raw(title));
      if (kind === "memory") data.set(memoryKey, JSON.stringify({ version: 1, bank: bank(value) }));
      if (kind === "deleted") data.delete(memoryKey);
      if (kind === "list") data.set(listKey, JSON.stringify(list(value)));
      if (kind === "session") assert.equal(session.replaceDocument(sessionDoc(value)), true);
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

test("A refusal before local writes preserves an independent copy of the intended value", async t => {
  const data = new Map([[a, raw("OLD")]]);
  localOnly(t, {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: k => data.delete(k),
  });
  const stop = Error("Notes could not be stored");
  const result = await runImport(plan(), async () => {
    data.set(a, raw("NEW"));
    throw stop;
  });
  assert.equal(result.error, stop);
  assert.equal(result.undone, true);
  assert.equal(data.get(a), raw("NEW"));
});

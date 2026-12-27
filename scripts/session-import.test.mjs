// All writes go to a disposable Map. Measure the compact destination envelope,
// not the size of pretty-printed JSON or the number of JavaScript characters.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildExportBundle, preflightExportBundle, validateImportBundle } from "../web/src/storage-core.js";
import {
  INSTRUMENT_SESSION_LIMIT, isInstrumentSessionDocument, openInstrumentSession, planInstrumentSession,
} from "../web/src/tools/instrument-session.js";

const key = "pcalc:instrument:main";
const file = n => key + ":lists:" + n;
const envelope = (document, revision) => JSON.stringify({ version: 1, revision, document });
const size = (doc, rev) => Buffer.byteLength(envelope(doc, rev));
const list = name => ({ version: 1, lists: Array.from({ length: 26 }, () => ({ name, values: ["5", "7"], colors: [1, 3] })) });
const mat = n => Array.from({ length: 16 }, (_, i) => Array.from({ length: 16 }, (_, j) =>
  "0." + String(10n ** 33n * BigInt(n) + 1n + BigInt((16 * i + j) * 10))));
const A = mat(1), B = mat(2);
const Ans = A.map((row, i) => row.map((x, j) => "0." + String(BigInt(x.slice(2)) + BigInt(B[i][j].slice(2)))));
function documentFor(rows = 1, compact = true) {
  const source = "Mat A+Mat B", bank = { mat: { A, B, Ans } };
  const special = "[" + Ans.map(row => "[" + row.join(", ") + "]").join("") + "]";
  const row = { source, unit: "deg", prior: "7", value: "7", exact: null, special,
    display: compact ? "Mat 16×16" : special, seed: 1, nextSeed: 1, bindings: {}, readArrays: bank, arrayWrites: ["mat.Ans"] };
  return { app: "calculate", tab: "worksheet",
    calculator: { expression: source, ans: "7", canonical: "7", exact: null, evaluated: true, start: 0, end: 0, special },
    options: { angleUnit: "deg", graphAngle: "deg", numberFormat: "NORM", complexMode: "real", resultFormat: "exact" },
    lastTabs: {}, symbols: {}, graph: {}, forms: { matrix: { fields: {}, bank } }, worksheet: Array(rows).fill(row) };
}
const project = scientificSession => ({ projectVersion: 1, scientificSession, statListFiles: { 1: list("Demo") } });
const bundle = doc => buildExportBundle({ project: project(doc) });
function storage(revision = 1) {
  const data = new Map([[key, envelope(documentFor(), revision)], [file(2), JSON.stringify(list("old"))]]);
  const writes = [];
  const store = {
    getItem: k => data.get(k) ?? null,
    setItem(k, v) { writes.push(["set", k]); data.set(k, v); },
    removeItem(k) { writes.push(["remove", k]); data.delete(k); },
  };
  const open = () => openInstrumentSession("main", { storageOverride: store });
  return { data, writes, store, open };
}
function sized(over, revision) {
  const doc = documentFor(25);
  doc.graph.padding = "点";
  doc.graph.padding += "0".repeat(INSTRUMENT_SESSION_LIMIT + over - size(doc, revision));
  return doc;
}

test("a 30-row matrix recovery file survives, and predictable rejection writes no list or session keys", async () => {
  for (const compact of [true, false]) {
    const doc = documentFor(30, compact);
    assert.ok(isInstrumentSessionDocument(doc));
    assert.equal(size(doc, 2), compact ? 1240039 : 1531639);
    if (compact) assert.equal(createHash("sha256").update(JSON.stringify(doc)).digest("hex"),
      "a4111ade888c8d5a686c7002a7aef2c3e5b16259ead75f7b54d12ddc56cac96d");
    const preflight = preflightExportBundle(bundle(doc));
    assert.equal(preflight.ok, false);
    assert.equal(preflight.recoveryOnly, true);
    assert.equal(preflight.code, "session_too_large");
    assert.ok(preflight.bytes < preflight.maxBytes);
    assert.equal(JSON.stringify(JSON.parse(preflight.json).parts.project.scientificSession), JSON.stringify(doc));
    const checked = await validateImportBundle(preflight.json);
    assert.equal(checked.ok, false);
    assert.equal(checked.code, "session_too_large");
    assert.equal(checked.part, "session");
    const { data, writes, open } = storage();
    const before = new Map(data), active = open(), status = active.getState();
    assert.equal(active.importForReload(project(doc)), false);
    assert.deepEqual(writes, []);
    assert.deepEqual(data, before);
    assert.deepEqual(active.getState(), status);
    assert.equal(open().initial.worksheet.length, 1);
  }
});

test("UTF-8, exact cap and the extra digit at revisions 10 and 100 agree through export, import and storage", async () => {
  for (const revision of [10, 100]) {
    for (const over of [-1, 0, 1]) {
      const doc = sized(over, revision);
      const expected = over <= 0;
      const { data, writes, open } = storage(revision - 1);
      const active = open(), before = new Map(data);
      assert.equal(active.getState().nextRevision, revision);
      assert.equal(size(doc, revision), INSTRUMENT_SESSION_LIMIT + over);
      assert.equal(size(doc, revision - 1), INSTRUMENT_SESSION_LIMIT + over - 1);
      const preflight = preflightExportBundle(bundle(doc), undefined, revision);
      assert.equal(preflight.ok, expected);
      assert.equal((await validateImportBundle(preflight.json, null, revision)).ok, expected);
      assert.equal(planInstrumentSession(doc, revision).ok, expected);
      assert.equal(active.importForReload(project(doc)), expected);
      if (expected) {
        assert.deepEqual(writes, [["set", file(1)], ["set", key]]);
        assert.equal(data.get(key), envelope(doc, revision));
        assert.deepEqual(open().initial, doc);
        assert.equal(active.getState().readOnly, true);
        assert.equal(active.flushNow(), false);
      } else {
        assert.deepEqual(writes, []);
        assert.deepEqual(data, before);
        assert.equal((await validateImportBundle(preflight.json, null, revision - 1)).ok, true);
        assert.equal(active.replaceDocument(doc), false);
        assert.equal(active.getState().reason, "oversize");
        assert.deepEqual(writes, []);
      }
    }
  }
});

test("malformed session and exhausted revision cannot trigger any writes", async () => {
  const doc = documentFor();
  doc.worksheet[0].unit = "invalid";
  const preflight = preflightExportBundle(bundle(doc));
  assert.equal(preflight.ok, false);
  assert.equal((await validateImportBundle(preflight.json)).code, "invalid_scientific_session");
  const { open, writes } = storage(Number.MAX_SAFE_INTEGER);
  const active = open();
  assert.equal(active.importForReload(project(doc)), false);
  assert.equal(active.importForReload(project(documentFor())), false);
  assert.equal(active.replaceDocument(documentFor()), false);
  assert.deepEqual(writes, []);
});

test("an unreadable list, a newer session and another window's replacement remain untouched", () => {
  const { data, writes, store, open } = storage();
  const active = open();
  const before = new Map(data);
  const get = store.getItem;
  store.getItem = k => { if (k === file(2)) throw Error(); return get(k); };
  const parts = project(documentFor());
  parts.statListFiles[2] = null;
  assert.equal(active.importForReload(parts), false);
  assert.deepEqual(data, before);
  store.getItem = get;
  const newer = '{"version":2,"revision":7,"document":{"future":1}}';
  data.set(key, newer);
  assert.equal(active.importForReload(parts), false);
  assert.equal(open().getState().reason, "newer_schema");
  assert.equal(open().importForReload(parts), false);
  assert.equal(data.get(key), newer);
  assert.deepEqual(writes, []);
});

test("each failed list or session write rolls back only completed keys, then a fresh retry succeeds", () => {
  for (const failing of [file(1), file(2), key]) {
    const { data, writes, store, open } = storage();
    const before = new Map(data), active = open();
    const parts = project(documentFor(2));
    parts.statListFiles[2] = null;
    const set = store.setItem, remove = store.removeItem;
    let fail = true;
    const guard = k => { if (fail && k === failing) { fail = false; throw new DOMException("full", "QuotaExceededError"); } };
    store.setItem = (k, v) => { guard(k); set(k, v); };
    store.removeItem = k => { guard(k); remove(k); };
    assert.equal(active.importForReload(parts), false);
    assert.equal(fail, false);
    assert.deepEqual(data, before);
    assert.ok(writes.every(([, k]) => k === file(1) || k === file(2)));
    assert.equal(active.importForReload(parts), true);
    assert.equal(data.has(file(2)), false);
    assert.equal(data.get(file(1)), JSON.stringify(parts.statListFiles[1]));
    assert.equal(open().initial.worksheet.length, 2);
  }
});

test("a concurrent replacement during a failed write wins over the Mini rollback", () => {
  const { data, store, open } = storage();
  const active = open(), original = data.get(key);
  const newer = JSON.stringify(list("later"));
  const set = store.setItem;
  store.setItem = (k, value) => {
    if (k === key) { data.set(file(1), newer); throw Error(); }
    set(k, value);
  };
  assert.equal(active.importForReload(project(documentFor(2))), false);
  assert.equal(data.get(file(1)), newer);
  assert.equal(data.get(key), original);
});

test("legacy, list-only and ordinary complete backups keep their formats and the outer file cap", async () => {
  for (const data of [buildExportBundle({}), bundle(null), bundle(documentFor())]) {
    const preflight = preflightExportBundle(data);
    assert.equal(preflight.ok, true);
    assert.equal(preflight.json, JSON.stringify(data, null, 2) + "\n");
    assert.equal((await validateImportBundle(preflight.json)).ok, true);
    const refused = preflightExportBundle(data, preflight.bytes - 1);
    assert.equal(refused.ok, false);
    assert.equal(refused.recoveryOnly, undefined);
  }
});

test("a stale window cannot replace a newer envelope or its lists after a successful initial read", () => {
  for (const version of [1, 7]) {
    for (const operation of ["preflight", "lists", "session", "mini"]) {
      const { data, store, open, writes } = storage(9);
      const active = open();
      const next = JSON.stringify({ version, revision: 10, document: documentFor(2) });
      data.set(key, next);
      const incoming = project(documentFor());
      const result = operation === "preflight" ? active.canImport()
        : operation === "lists" ? active.importAllListFiles(incoming.statListFiles)
        : operation === "session" ? active.replaceDocument(incoming.scientificSession)
        : active.importForReload(incoming);
      assert.equal(result, false);
      assert.deepEqual(writes, []);
      assert.equal(store.getItem(key), next);
      if (operation !== "mini") assert.equal(active.getState().state, "conflict");
    }
  }
});

test("a transient session read failure prevents replacement without losing the ability to retry", () => {
  const { data, store, open, writes } = storage(9);
  const active = open(), get = store.getItem, before = new Map(data);
  store.getItem = () => { throw Error(); };
  assert.equal(active.canImport(), false);
  assert.equal(active.replaceDocument(documentFor(2)), false);
  assert.deepEqual(data, before);
  assert.deepEqual(writes, []);
  store.getItem = get;
  assert.equal(active.replaceDocument(documentFor(2)), true);
  assert.equal(open().initial.worksheet.length, 2);
});

test("a newer list in a later slot blocks the whole list or Mini replacement before writing", () => {
  for (const direct of [true, false]) {
    for (const clear of [true, false]) {
      const { data, open, writes } = storage(9);
      const active = open();
      data.set(file(6), JSON.stringify({ version: 7, future: "keep" }));
      const before = new Map(data);
      const incoming = project(documentFor(2));
      incoming.statListFiles[6] = clear ? null : list("new");
      const ok = direct ? active.importAllListFiles(incoming.statListFiles) : active.importForReload(incoming);
      assert.equal(ok, false);
      assert.deepEqual(writes, []);
      assert.deepEqual(data, before);
      delete incoming.statListFiles[6];
      assert.equal(active.importAllListFiles(incoming.statListFiles), true);
      assert.equal(data.get(file(6)), before.get(file(6)));
    }
  }
});

test("direct list import rolls back earlier slots without undoing another window's work", () => {
  for (const fault of ["quota", "second changed", "first changed", "remove"]) {
    const { data, store, open } = storage(9);
    const active = open(), put = store.setItem, remove = store.removeItem;
    const other = JSON.stringify(list("peer"));
    const expected = new Map(data);
    const incoming = { 1: list("first"), 2: fault === "remove" ? null : list("second") };
    store.setItem = (k, value) => {
      if (k === file(2)) {
        if (fault === "first changed") data.set(file(1), other);
        throw Error("quota");
      }
      put(k, value);
      if (k === file(1) && fault === "second changed") data.set(file(2), other);
    };
    store.removeItem = k => {
      if (k === file(2)) throw Error("refused");
      remove(k);
    };
    assert.equal(active.importAllListFiles(incoming), false);
    if (fault === "first changed") expected.set(file(1), other);
    if (fault === "second changed") expected.set(file(2), other);
    assert.deepEqual(data, expected, fault);
    store.setItem = put;
    store.removeItem = remove;
    assert.equal(active.importAllListFiles(incoming), true);
    assert.equal(store.getItem(file(2)), incoming[2] === null ? null : JSON.stringify(incoming[2]));
  }
});

test("a failed project session write restores changed, created and removed list slots, then permits retry", () => {
  const { data, store, open } = storage(9);
  data.set(file(3), JSON.stringify(list("keep")));
  const active = open(), put = store.setItem, before = new Map(data);
  const next = project(documentFor(2));
  next.statListFiles[2] = list("replaced");
  next.statListFiles[3] = null;
  store.setItem = (k, value) => {
    if (k === key) throw Error("quota");
    put(k, value);
  };
  assert.equal(active.importProject(next), false);
  assert.deepEqual(data, before);
  store.setItem = put;
  assert.equal(active.importProject(next), true);
  assert.equal(open().initial.worksheet.length, 2);
  assert.equal(store.getItem(file(3)), null);
});

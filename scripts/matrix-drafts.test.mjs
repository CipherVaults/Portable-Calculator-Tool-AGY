import test from "node:test";
import assert from "node:assert/strict";
import { buildExportBundle, preflightExportBundle, validateImportBundle } from "../web/src/storage-core.js";
import {
  INSTRUMENT_SESSION_LIMIT, isInstrumentSessionDocument, openInstrumentSession, planInstrumentSession,
} from "../web/src/tools/instrument-session.js";

const documentFor = operandDrafts => ({
  app: "matrix", tab: "parameters", symbols: {}, lastTabs: {}, graph: {},
  options: { angleUnit: "deg", graphAngle: "deg", numberFormat: "NORM", complexMode: "real", resultFormat: "exact" },
  calculator: { expression: "", ans: "0", canonical: "0", start: 0, end: 0, evaluated: false, exact: null },
  forms: { matrix: {
    op: "det", size: "2", fields: { A00: "1", A01: "3", A10: "2", A11: "4" }, bank: { mat: { A: [["9"]] } },
    ...(operandDrafts ? { operandDrafts } : {}),
  } },
});
const draft = (fields, numberLocales = {}) => ({ fields, numberLocales });
const bundle = scientificSession => buildExportBundle({ project: { projectVersion: 1, scientificSession } });

test("matrix and vector drafts retain incomplete text, file locales and two-digit indices independently of Mat A", async () => {
  const doc = documentFor({
    "square:2": draft({ B00: "sqrt(2)", B01: "2π", B10: "2ᴇ(3)", B11: "-" }, { B10: "de" }),
    "square:16": draft({ A15_15: "٤٫٥", A0_10: "1e", B10_0: "2/3", A99: "0" }, { A15_15: "ar" }),
    "vector:16:complex": { ...draft({ u0_15: "3i", v09: "4+" }), selected: true },
  });
  for (const session of [doc, documentFor()]) {
    assert.equal(isInstrumentSessionDocument(session), true);
    const preflight = preflightExportBundle(bundle(session));
    assert.equal(preflight.ok, true);
    assert.equal((await validateImportBundle(preflight.json)).ok, true);
    const data = new Map();
    const storageOverride = { getItem: key => data.get(key) ?? null, setItem: (k, v) => data.set(k, v) };
    const open = () => openInstrumentSession("main", { storageOverride });
    assert.equal(open().replaceDocument(session), true);
    assert.deepEqual(open().initial, session);
  }
});

test("matrix draft structure rejects unknown shapes, out-of-range cells, invalid locales and non-text values", () => {
  for (const invalid of [
    { "square:0": draft({}) }, { "square:17": draft({}) }, { "square:2:real": draft({}) },
    { "square:2": draft({ B02: "0" }) }, { "vector:4": draft({ A00: "1" }) },
    { "square:2": draft({ v00: "1" }) }, { "vector:2": draft({ u10: "1" }) },
    { "square:16": draft({ A1_2: "1" }) }, { "square:16": draft({ A16_0: "2" }) },
    { "square:2": draft({ matrixMode: "complex" }) }, { "vector:2": draft({ u00: 1 }) },
    { "square:2": draft({ B00: "x".repeat(4097) }) }, { "square:2": draft({ B01: "-" }, { B01: "unknown" }) },
    { "square:2": draft({}, { A00: "en" }) }, { "square:2": { ...draft({}), selected: true } },
    { "square:2": { ...draft({}), extra: "x" } }, { "square:2": null }, [],
  ]) assert.equal(isInstrumentSessionDocument(documentFor(invalid)), false);
  const wrongForm = documentFor({});
  wrongForm.forms.equation = wrongForm.forms.matrix;
  delete wrongForm.forms.equation.bank;
  assert.equal(isInstrumentSessionDocument(wrongForm), false);
});

test("valid hidden cells count toward the original session byte limit", async () => {
  const fields = {};
  const id = (row, col) => "B" + row + (row >= 10 || col >= 10 ? "_" : "") + col;
  for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) fields[id(r, c)] = "1".repeat(4096);
  const doc = documentFor({ "square:16": draft(fields) });
  assert.ok(isInstrumentSessionDocument(doc));
  const plan = planInstrumentSession(doc, 1);
  assert.ok(plan.bytes > INSTRUMENT_SESSION_LIMIT);
  assert.equal(plan.ok, false);
  const exportPlan = preflightExportBundle(bundle(doc));
  assert.equal(exportPlan.ok, false);
  assert.equal(exportPlan.recoveryOnly, true);
  assert.equal((await validateImportBundle(exportPlan.json)).code, "session_too_large");
});

test("non-square operand drafts validate the actual row, column and optional complex mode", async () => {
  const complete = documentFor({
    "rectangle:2x3": draft({ A12: "3/2", B00: "-2" }, { A12: "fr" }),
    "rectangle:3x16:complex": { ...draft({ B2_15: "3i" }), selected: true },
  });
  assert.equal(isInstrumentSessionDocument(complete), true);
  const plan = preflightExportBundle(bundle(complete));
  assert.equal(plan.ok, true);
  assert.equal((await validateImportBundle(plan.json)).ok, true);
  for (const wrong of [
    { "rectangle:2x2": draft({}) }, { "rectangle:0x3": draft({}) }, { "rectangle:1x17": draft({}) },
    { "rectangle:2x3": draft({ A13: "5" }) }, { "rectangle:2x3": draft({ B20: "-" }) },
    { "rectangle:2x3": draft({ v01: "1" }) }, { "rectangle:3x16": draft({ B3_15: "3" }) },
    { "rectangle:2x3": { ...draft({}), selected: true } },
  ]) assert.equal(isInstrumentSessionDocument(documentFor(wrong)), false);
});

test("only bounded off-grid cells and the operation's own controls belong in a saved rectangular view", async () => {
  const session = (views, square = "2") => {
    const doc = documentFor();
    doc.forms.matrix.matrixShapes = { square, views };
    return doc;
  };
  const m = { rows: "2", cols: "3", colsB: "4" };
  const sample = session({
    mul: draft({ ...m, A03: "4.125", B34: "sqrt(" }, { A03: "en", B34: "de" }),
    // Legacy join being repaired. The total remains 17 after one edit.
    augment: draft({ rows: "16", cols: "1", colsB: "16", A15_15: "-" }, { A15_15: "fr" }),
    rowAdd: draft({ rows: "3", cols: "1", rowA: "2", rowB: "1", scalar: "1/2", A2_10: "-" }, { scalar: "ja" }),
  }, "4");
  assert.equal(isInstrumentSessionDocument(sample), true);
  const plan = preflightExportBundle(bundle(sample));
  assert.equal(plan.ok, true);
  assert.equal((await validateImportBundle(plan.json)).ok, true);
  for (const doc of [
    session({}, ""), session({}, "17"), session({ inverse: draft({ rows: "2", cols: "3" }) }),
    session({ mul: draft({ ...m, B23: "x" }) }), session({ mul: draft({ ...m, A12: "y" }) }),
    session({ mul: draft({ ...m, scalar: "2" }) }), session({ mul: draft({ ...m, colsB: "17" }) }),
    session({ transpose: draft({ ...m }) }), session({ transpose: draft({ rows: "1", cols: "2", B02: "3" }) }),
    session({ augment: draft({ rows: "16", cols: "1", colsB: "17", A15_15: "-" }) }),
    session({ transpose: draft({ rows: "1", cols: "2", A16_0: "0" }) }),
    session({ mul: draft({ ...m, A2_03: "1" }) }), session({ mul: draft({ ...m }, { A04: "en" }) }),
    session({ mul: draft({ ...m, A04: "5" }, { A04: "unknown" }) }),
    session({ mul: draft({ ...m, A04: "0".repeat(4097) }) }),
    session({ mul: draft({ ...m, A04: 1 }) }), session({ mul: { ...draft(m), extra: true } }),
  ]) assert.equal(isInstrumentSessionDocument(doc), false, JSON.stringify(doc.forms.matrix));
  const wrong = documentFor();
  wrong.forms.equation = { fields: {}, matrixShapes: { square: "2", views: {} } };
  assert.equal(isInstrumentSessionDocument(wrong), false);
});

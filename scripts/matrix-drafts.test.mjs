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

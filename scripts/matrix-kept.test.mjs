// Waiting matrix problems, without a page. Run: node --test scripts/matrix-kept.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { isInstrumentSessionDocument } from "../web/src/tools/instrument-session.js";
import { buildExportBundle, preflightExportBundle, validateImportBundle } from "../web/src/storage-core.js";
import { isEmptyProblem, nextKeptProblems, problemSize, sameProblem } from "../web/src/tools/matrix-kept.js";

const entry = (more = {}) => ({ op: "transpose", size: "", numberLocales: {}, ...more,
  fields: { A00: "1", A01: "", rows: "1", cols: "2", matrixMode: "real", register: "A", ...more.fields } });

test("the same problem is recognized by its numbers, not by the register menus", () => {
  assert(sameProblem(entry(), entry({ fields: { register: "P", operand: "B", example: "A" } })));
  assert(!sameProblem(entry(), entry({ fields: { A01: "0" } })));
  assert(!sameProblem(entry(), entry({ fields: { matrixMode: "complex" } })));
  assert(!sameProblem(entry(), entry({ op: "scale" })));
  assert(!isEmptyProblem(entry()));
  assert(isEmptyProblem(entry({ fields: { A00: " " } })));
});

test("the size is named for squares, rectangles, pairs, vectors and RREF", () => {
  assert.equal(problemSize(entry()), "1 × 2");
  assert.equal(problemSize({ op: "det", size: "3", fields: { A00: "1" } }), "3 × 3");
  assert.equal(problemSize({ op: "norm", size: "3", fields: { u00: "1" } }), "3D");
  assert.equal(problemSize({ op: "rref", size: "2", fields: { rows: "2", cols: "5" } }), "2 × 5");
  assert.equal(problemSize({ op: "mul", size: "", fields: { rows: "2", cols: "3", colsB: "4" } }), "2 × 3, 3 × 4");
});

test("a sixth problem cannot displace an earlier one, and exchanging the current one works at capacity", () => {
  const entries = Array.from({ length: 6 }, (_, i) => entry({ fields: { A00: String(i + 1) } }));
  const queued = entries.slice(0, 5);
  assert.equal(nextKeptProblems(queued, [entries[5]]), null);
  assert.deepEqual(queued, entries.slice(0, 5));
  assert.deepEqual(nextKeptProblems(queued, [entries[5]], queued[0], true), entries.slice(1));
  assert.deepEqual(nextKeptProblems(queued, [entries[2]]), [entries[2], entries[0], entries[1], entries[3], entries[4]]);
  const large = entry({ fields: { A00: "9".repeat(100000) } });
  assert.equal(nextKeptProblems([large], [entry({ fields: { A00: "8".repeat(100000) } })]), null);
  assert.deepEqual(nextKeptProblems(queued, [entry({ fields: { A00: "" } })]), queued);
});

test("hidden input and a partly entered factor are work, and identical punctuation can have different meanings", () => {
  const empty = entry({ fields: { A00: "" } });
  const cropped = entry({ fields: { A00: "" }, matrixShapes: {
    square: "2", views: { transpose: { fields: { rows: "1", cols: "2", A02: "-" }, numberLocales: { A02: "en" } } },
  } });
  assert(!isEmptyProblem(cropped));
  assert(!sameProblem(empty, cropped));
  assert(!isEmptyProblem(entry({ op: "scale", fields: { A00: "", scalar: "1/" } })));
  assert(!sameProblem(entry({ fields: { A00: "1,234" }, numberLocales: { A00: "de" } }),
    entry({ fields: { A00: "1,234" }, numberLocales: { A00: "en" } })));
});

test("saved problems preserve unfinished text and reject bad lists as a whole", async () => {
  const form = (kept, more = {}) => ({
    app: "matrix", tab: "parameters", symbols: {}, lastTabs: {}, graph: {},
    options: { angleUnit: "deg", graphAngle: "deg", numberFormat: "NORM", complexMode: "real", resultFormat: "exact" },
    calculator: { expression: "", ans: "0", canonical: "0", start: 0, end: 0, evaluated: false, exact: null },
    forms: { matrix: { op: "det", size: "2", fields: { A00: "1" }, unsolved: true, kept, ...more } },
  });
  const view = { square: "2", views: {
    transpose: { fields: { rows: "1", cols: "2", A02: "4.125" }, numberLocales: { A02: "en" } },
  } };
  const valid = entry({ fields: { A00: "sqrt(", A01: "" }, matrixShapes: view });
  const power = { op: "pow", size: "2", fields: { exponent: "-", matrixMode: "real" }, numberLocales: { exponent: "en" } };
  const rectangle = { op: "transpose", size: "", fields: { rows: "1", cols: "2" }, numberLocales: {} };
  const doc = form([valid], { resumed: true, pendingControls: [power, rectangle] });
  for (const bad of [[valid], [entry()], [power, power], [{ ...power, bank: {} }], [{ ...power, fields: { operand: "A" } }]])
    assert(!isInstrumentSessionDocument(form([], { pendingControls: bad })));
  assert(isInstrumentSessionDocument(doc));
  const bundle = preflightExportBundle(buildExportBundle({ project: { projectVersion: 1, scientificSession: doc } }));
  assert.equal(bundle.ok, true);
  assert.equal((await validateImportBundle(bundle.json)).ok, true);
  for (const invalid of [null, "a", [null], Array(6).fill(valid), [entry({ op: "bad" })], [entry({ size: "99" })],
    [entry({ fields: { A00: 1 } })], [entry({ fields: { A02: "5" } })], [entry({ fields: { A00: "8".repeat(4097) } })],
    [entry({ fields: { B01: "2" } })], [entry({ numberLocales: { A00: "unknown" } })], [entry({ numberLocales: { A02: "de" } })],
    [entry({ fields: { rowText: "1 2", rowSyntax: "csv" } })], [entry({ fields: { colsB: "2" } })],
    [entry({ fields: { matrixMode: "invalid" } })], [entry({ fields: { operand: "AB" } })],
    [{ op: "norm", size: "2", fields: { u00: "3", v00: "4" } }],
    [{ op: "cross", size: "4", fields: { u00: "3" } }],
    [entry({ op: "rref", size: "2", fields: { rowText: "1 2", rowSyntax: "unknown" } })],
    [entry({ kept: [entry()] })], [entry({ bank: {} })], [entry({ matrixShapes: { square: "2", views: { add: view.views.transpose } } })],
    [entry({ fields: { cols: "1" }, matrixShapes: view })], [entry({ fields: { cols: "17" } })]]) {
    assert.equal(isInstrumentSessionDocument(form(invalid)), false);
  }
  assert.equal(isInstrumentSessionDocument(form([entry()], { unsolved: 1 })), false);
  assert.equal(isInstrumentSessionDocument(form([entry()], { resumed: "true" })), false);
  assert(!isInstrumentSessionDocument(form(Array.from({ length: 5 }, () => ({
    op: "det", size: "16", fields: Object.fromEntries(Array.from({ length: 11 }, (_, i) =>
      [i === 10 ? "A0_10" : "A0" + i, "4".repeat(3900)])), numberLocales: {},
  })))));
});

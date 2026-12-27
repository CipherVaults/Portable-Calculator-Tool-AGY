// Waiting matrix problems, without a page. Run: node --test scripts/matrix-kept.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { isEmptyProblem, keptProblems, problemSize, sameProblem } from "../web/src/tools/matrix-kept.js";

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

test("a saved session brings back only sound problems, five at most and within the space", () => {
  const ops = ["transpose", "det"];
  assert.deepEqual(keptProblems([entry()], ops), [entry()]);
  for (const bad of [undefined, null, "x", {}, [null], [[]], [{}], [entry({ op: "nope" })], [entry({ size: "99" })], [entry({ size: undefined })],
    [entry({ fields: { A00: 1 } })], [{ ...entry(), fields: [] }], [entry({ numberLocales: "de" })]])
    assert.deepEqual(keptProblems(bad, ops), []);
  assert.equal(keptProblems(Array(9).fill(entry()), ops).length, 5);
  const large = entry({ fields: { A00: "9".repeat(90000) } });
  assert.equal(keptProblems([large, large, large], ops).length, 2);
});

// The size rules of rectangular matrices, without a page.
// Run: node --test scripts/matrix-shape.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { SCI_OPERATIONS } from "../web/src/tools/instrument-directory.js";
import { acceptsRectangle, matrixSide, neededSize, operandSize, resultSize, savedShape, shapeAround, startShape,
  validShape } from "../web/src/tools/matrix-shape.js";

const alone = ["transpose", "scale", "abs", "rowSwap", "rowScale", "rowAdd"], pairs = ["add", "sub", "mul", "augment"];
const sides = Array.from({ length: 16 }, (_, i) => i + 1);
const every = run => { for (const rows of sides) for (const cols of sides) run(rows, cols); };
const own = op => op === "mul" || op === "augment";

test("only operations defined for rectangles take them, and all of these are on the Matrix screen", () => {
  assert.equal(matrixSide, 16);
  const listed = SCI_OPERATIONS.matrix.map(([op]) => op);
  assert.deepEqual(listed.filter(acceptsRectangle).sort(), [...alone, ...pairs].sort());
  for (const op of ["det", "inverse", "pow", "identity", "eigen", "rref", "dot", "cross", "toString", "constructor", ""])
    assert.equal(acceptsRectangle(op), false, op);
});

test("each size up to 16 × 16 is judged by the definition of the operation", () => {
  // Written from the definitions, not from the module: B's size, then the answer's.
  const rule = {
    add: (r, c) => [[r, c], [r, c]], sub: (r, c) => [[r, c], [r, c]],
    mul: (r, c, p) => [[c, p], [r, p]], augment: (r, c, p) => [[r, p], [r, c + p]],
    transpose: (r, c) => [null, [c, r]],
  };
  for (const op of [...alone, ...pairs]) every((rows, cols) => {
    for (const colsB of own(op) ? sides : [undefined]) {
      const shape = { rows, cols, ...(own(op) ? { colsB } : {}) };
      const [b, answer] = (rule[op] ?? ((r, c) => [null, [r, c]]))(rows, cols, colsB);
      assert.deepEqual(operandSize(op, "A", shape), [rows, cols]);
      if (b) assert.deepEqual(operandSize(op, "B", shape), b);
      assert.deepEqual(resultSize(op, shape), answer);
      assert.equal(validShape(op, shape), answer.every(n => n <= 16), op + JSON.stringify(shape));
    }
  });
});

test("sizes outside 1 to 16, broken numbers and other operations are never valid", () => {
  for (const bad of [0, 17, 999, -1, 1.5, NaN, Infinity, "2", null, undefined]) {
    assert.equal(validShape("transpose", { rows: bad, cols: 2 }), false, String(bad));
    assert.equal(validShape("scale", { rows: 2, cols: bad }), false, String(bad));
    assert.equal(validShape("mul", { rows: 2, cols: 2, colsB: bad }), false, String(bad));
  }
  assert.equal(validShape("transpose", null), false);
  assert.equal(validShape("det", { rows: 2, cols: 2 }), false);
});

test("an operation opens with the size A already had, and squares stay squares", () => {
  for (const op of [...alone, ...pairs]) every((rows, cols) => {
    const shape = startShape(op, [rows, cols]);
    assert(validShape(op, shape), op + rows + cols);
    if (op !== "augment" || cols < 16) assert.deepEqual(operandSize(op, "A", shape), [rows, cols]);
  });
  for (const op of pairs) for (const n of sides.slice(0, 8))
    assert.deepEqual(operandSize(op, "B", startShape(op, [n, n])), [n, n], op + n);
});

test("saved sizes return, and earlier sessions keep their square", () => {
  for (const op of [...alone, ...pairs]) every((rows, cols) => {
    const colsB = op === "augment" ? 17 - cols : 5;
    const shape = own(op) ? { rows, cols, colsB } : { rows, cols };
    const fields = Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, String(v)]));
    assert.deepEqual(savedShape(op, { size: "", fields }), shape);
  });
  // Before this module, [A | B] could be drawn wider than its answer may be.
  for (const op of [...alone, ...pairs]) for (const n of sides) for (const fields of [{}, undefined, { A00: "1", matrixMode: "real" }])
    assert.deepEqual(savedShape(op, { size: String(n), fields }), { rows: n, cols: n, ...(own(op) ? { colsB: n } : {}) });
  for (const size of [undefined, "", "17", "0", "2x", null, 3.5]) assert.deepEqual(savedShape("scale", { size }), { rows: 2, cols: 2 });
});

test("a damaged size follows the saved cells, so that no number is left out", () => {
  const cells = { A00: "1", A01: "2", A02: "3", A10: "4", A11: "5", A12: "6", B00: "7", B10: "8", B20: "9" };
  assert.deepEqual(savedShape("mul", { size: "", fields: { ...cells, rows: "2", cols: "3" } }), { rows: 2, cols: 3, colsB: 1 });
  assert.deepEqual(savedShape("transpose", { size: "2", fields: { ...cells, rows: "99", cols: "0" } }), { rows: 2, cols: 3 });
  assert.deepEqual(savedShape("scale", { size: "", fields: { A0_15: "1", rows: "x" } }), { rows: 1, cols: 16 });
  assert.deepEqual(savedShape("transpose", { size: "x", fields: { A00: "1", A22: "9" } }), { rows: 3, cols: 3 });
  for (const bad of ["99", "0", "x", "", " 3", 3, null]) for (const op of ["add", "transpose"])
    assert.deepEqual(savedShape(op, { size: "5", fields: { rows: bad, cols: "2" } }), { rows: 5, cols: 2 }, String(bad));
  for (const key of ["A99_99", "A_00", "Ans", "B0", "constructor"])
    assert.deepEqual(savedShape("scale", { size: "3", fields: { [key]: "1", rows: "" } }).rows, key === "A99_99" ? 16 : 3, key);
});

test("a recalled matrix gets exactly its own size, and the other grid follows the rule", () => {
  for (const op of [...alone, ...pairs]) for (const name of pairs.includes(op) ? ["A", "B"] : ["A"]) every((rows, cols) => {
    const next = shapeAround(op, name, [rows, cols], startShape(op, [2, 3]));
    assert.deepEqual(operandSize(op, name, next), [rows, cols], op + name);
  });
  const shape = { rows: 2, cols: 3, colsB: 4 };
  assert.deepEqual(shapeAround("mul", "B", [5, 6], shape), { rows: 2, cols: 5, colsB: 6 });
  assert.deepEqual(shapeAround("mul", "A", [5, 6], shape), { rows: 5, cols: 6, colsB: 4 });
  assert.deepEqual(shapeAround("augment", "B", [5, 6], shape), { rows: 5, cols: 3, colsB: 6 });
});

test("a refusal names the size that is still possible", () => {
  const shape = { rows: 2, cols: 3, colsB: 4 };
  assert.deepEqual(["A", "B"].map(name => neededSize("add", name, { rows: 2, cols: 3 })), ["2 × 3", "2 × 3"]);
  assert.deepEqual(["A", "B"].map(name => neededSize("mul", name, shape)), ["n × 3", "3 × n"]);
  assert.deepEqual(["A", "B"].map(name => neededSize("augment", name, shape)), ["2 × n", "2 × n"]);
});

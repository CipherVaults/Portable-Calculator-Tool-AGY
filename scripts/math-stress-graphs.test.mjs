import assert from "node:assert/strict";
import test from "node:test";
import { readConicLine } from "./math-stress-graphs.mjs";

test("read the signs, implicit ones and missing coefficients on the LCD", () => {
  assert.deepEqual(readConicLine("−4x + 3y = 0"), [-4, 3, 0]);
  assert.deepEqual(readConicLine("4x + 3y = 0"), [4, 3, 0]);
  assert.deepEqual(readConicLine("x + 2 = 0"), [1, 0, 2]);
  assert.deepEqual(readConicLine("−y − 2.5 = 0"), [0, -1, -2.5]);
  assert.deepEqual(readConicLine("1.5e-7x − 2e+2y + 1 = 0"), [1.5e-7, -200, 1]);
});

test("reject missing, duplicated, malformed and degenerate displayed lines", () => {
  for (const text of ["", "0 = 0", "x + x = 0", "x + y = 3", "x + = 0", "2xy = 0", "x -- 2 = 0",
    "x + 3z = 0", "x + 1e999 = 0"]) assert.throws(() => readConicLine(text), Error, text);
});

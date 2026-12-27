import assert from "node:assert/strict";
import test from "node:test";
import { textbookDecimal } from "../web/src/tools/textbook.js";
import { isInstrumentSessionDocument } from "../web/src/tools/instrument-session.js";

const show = (value, mode = "NORM", policy = {}) =>
  textbookDecimal(value, mode, { ...policy, engineeringSymbols: true });

test("Engineering symbols scale decimal strings without converting the coefficient to binary", () => {
  for (const [power, prefix] of [
    [-15, "f"], [-12, "p"], [-9, "n"], [-6, "μ"], [-3, "m"],
    [3, "k"], [6, "M"], [9, "G"], [12, "T"], [15, "P"], [18, "E"],
  ]) {
    for (const number of ["1", "-7.25", "12", "999.9999999999999999999999999999999"]) {
      assert.equal(show(number + "e" + power), number + "\u00a0" + prefix);
    }
  }
  for (const s of ["0", "-0.000", "0.0000000000000001", "1", "999.999", "1e21", "1e20001", "1+2i"])
    assert.equal(show(s), textbookDecimal(s, "NORM"));
  assert.equal(textbookDecimal("1234", "NORM"), "1234");
  assert.equal(textbookDecimal("1234", "ENG", { engStep: -1 }), "0.001234 × 10^6");
});

test("Rounding can carry into another prefix without changing the full value", () => {
  assert.equal(show("1234.5", "FIX", { fixDigits: 3 }), "1.234\u00a0k");
  assert.equal(show("1235.5", "FIX", { fixDigits: 3 }), "1.236\u00a0k");
  assert.equal(show("999995", "FIX", { fixDigits: 2 }), "1.00\u00a0M");
  assert.equal(show("-0.999995", "FIX", { fixDigits: 2 }), "-1.00");
  assert.equal(show("999995", "SCI", { sciDigits: 4 }), "1.000\u00a0M");
  assert.equal(show("999999.99996", "NORM", { normDigits: 10 }), "1\u00a0M");
  assert.equal(show("999999.99996"), "999.99999996\u00a0k");
  assert.equal(show("1e-6", "FIX", { fixDigits: 2 }), "1.00\u00a0μ");
});

test("Older saved sessions omit Calculate preferences. Reject unrecognized choices.", () => {
  const valid = options => isInstrumentSessionDocument({
    app: "calculate", tab: "worksheet", lastTabs: {}, symbols: {}, graph: {}, forms: {},
    calculator: { expression: "", start: 0, end: 0, ans: "0", canonical: "0", exact: null, evaluated: false },
    options: { angleUnit: "deg", graphAngle: "rad", numberFormat: "NORM",
      complexMode: "real", resultFormat: "exact", ...options },
  });
  assert.equal(valid({}), true);
  assert.equal(valid({ fractionResult: "mixed", rootPi: false, engineeringSymbols: true }), true);
  for (const options of [{ fractionResult: "decimal" }, { rootPi: 1 }, { engineeringSymbols: "off" }])
    assert.equal(valid(options), false);
});

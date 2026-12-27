/* The text helpers behind complex and polar answers. Expected texts are written by hand. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { answerForm, hasComplexInput, polarText, rectangularText, takeConversion, usedBindings } from "../web/src/tools/complex-answer.js";
import { textbookDecimal } from "../web/src/tools/textbook.js";

const policy = { fixDigits: 2, sciDigits: 3, norm: 1 };
const as = mode => value => textbookDecimal(value, mode, policy);

test("both parts of a+bi follow the number format", () => {
  for (const [value, mode, want] of [
    ["i", "NORM", "i"], ["-i", "NORM", "-i"], ["1+i", "NORM", "1+i"], ["1-2i", "NORM", "1-2i"], ["-0.5-2.5i", "NORM", "-0.5-2.5i"],
    ["2i", "FIX", "2.00i"], ["i", "FIX", "1.00i"], ["1.005-0.333333i", "FIX", null], ["5", "NORM", "5"]]) {
    const got = rectangularText(value, as(mode));
    if (want === null) assert.match(got, /^1\.0[01]-0\.33i$/);
    else assert.equal(got, want, value + " " + mode);
  }
});
test("a part in powers of ten stays one number", () => {
  assert.equal(rectangularText("1E+20+3E-20i", x => x.replace(/E\+?(-?\d+)/, " × 10^$1")), "1 × 10^20+(3 × 10^-20)i");
  assert.equal(polarText({ r: "4E+20", theta: "30" }, x => x.replace(/E\+?(-?\d+)/, " × 10^$1")), "(4 × 10^20)∠30");
});
test("a conversion is taken only from the end of a line", () => {
  assert.deepEqual(takeConversion("(1+i)▶r∠θ"), { formula: "(1+i)", form: "polar" });
  assert.deepEqual(takeConversion("2∠60 ▶ a+bi"), { formula: "2∠60", form: "rect" });
  assert.deepEqual(takeConversion("1+i▶r∠θ→A"), { formula: "1+i→A", form: "polar" });
  for (const source of ["15/60▶Simp", "2∠60", "1▶r∠θ+1", "1▶a+b"]) assert.deepEqual(takeConversion(source), { formula: source, form: null });
});
test("the Complex Mode shapes complex answers only", () => {
  assert.equal(answerForm("sqrt(-1)", "polar", "i"), "polar");
  assert.equal(answerForm("2", "polar", "2"), "rect");
  assert.equal(answerForm("2▶r∠θ", "real", "2"), "polar");
  assert.equal(answerForm("i▶a+bi", "polar", "i"), "rect");
  assert.equal(answerForm("i", "rect", "i"), "rect");
});
test("i and ∠ mark complex input, names with an i in them do not", () => {
  for (const source of ["i", "2i", "3∠4", "(1)i+2", "2*i"]) assert.equal(hasComplexInput(source), true, source);
  for (const source of ["sin(2)", "pi", "List 1", "asin(1)"]) assert.equal(hasComplexInput(source), false, source);
});
test("only the values a formula names are sent", () => {
  assert.deepEqual(usedBindings("A*2+Ans", { A: "1", B: "2", Ans: "3" }), { A: "1", Ans: "3" });
});
test("the refusal of an undecided line has words in all 12 languages", () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const [, message] = /const UNDECIDED: &str =\s+"([^"]+)"/.exec(read("crates/calc-core/src/algebra/expression.rs"));
  assert.ok(read("web/src/tools/scientific-errors.js").includes(`[${JSON.stringify(message)}, "sci.sideUnknown"]`));
  const texts = ["ar", "de", "en", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "tr", "zh-Hans"]
    .map(name => JSON.parse(read(`web/i18n/${name}.json`))["sci.sideUnknown"]);
  assert.ok(texts.every(text => text?.includes("0")));
  assert.equal(new Set(texts).size, 12);
});

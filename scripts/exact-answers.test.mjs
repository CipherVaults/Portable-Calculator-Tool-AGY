import test from "node:test";
import assert from "node:assert/strict";
import { answerExact, decimalNames, exactAnswers, exactClaims } from "../web/src/tools/exact-answers.js";
import { worksheetDecimalInput, worksheetReplay } from "../web/src/tools/worksheet.js";

const THIRD = "0.3333333333333333333333333333333333";

test("an exact text belongs to one name and one decimal", () => {
  const proofs = exactAnswers(), symbols = new Map([["A", THIRD]]);
  proofs.set("Ans", THIRD, "1/3");
  proofs.set("A", THIRD, "1/3");
  assert.deepEqual(proofs.claims(THIRD, symbols), { Ans: "1/3", A: "1/3" });
  // Another app writes a different number into A without telling the store.
  symbols.set("A", "0.5");
  assert.deepEqual(proofs.claims(THIRD, symbols), { Ans: "1/3" });
  assert.deepEqual(proofs.claims("0.5", symbols), {});
  proofs.set("Ans", THIRD, null);
  assert.deepEqual(proofs.claims(THIRD, new Map([["A", THIRD]])), { A: "1/3" });
  proofs.drop("A");
  assert.deepEqual(proofs.claims(THIRD, new Map([["A", THIRD]])), {});
});

test("saved entries that cannot be an exact text are left out", () => {
  const good = { Ans: "-1/3", A: "2*sqrt(3)/5+pi", Z: "9".repeat(256) };
  assert.deepEqual(exactClaims(good), good);
  for (const bad of [null, undefined, 3, "1/3", [], ["1/3"], { AA: "1/3" }, { a: "1/3" }, { xInv: "1/3" },
    { A: null }, { A: 3 }, { A: "" }, { A: "1 / 3" }, { A: "1/3\n" }, { A: "١/٣" }, { A: "9".repeat(257) },
    JSON.parse('{"__proto__":{"A":"1/3"}}')])
    assert.deepEqual(exactClaims(bad), {}, JSON.stringify(bad));
  const proofs = exactAnswers();
  proofs.load({ Ans: "1/3", A: "1/2", B: 7, C: "1/5" }, { Ans: THIRD, A: "0.5", B: "7" });
  assert.deepEqual(proofs.claims(THIRD, new Map([["A", "0.5"], ["B", "7"]])), { Ans: "1/3", A: "1/2" });
  proofs.clear();
  assert.deepEqual(proofs.claims(THIRD, new Map([["A", "0.5"]])), {});
});

test("a list result keeps the exact value of the scalar answer before it", () => {
  assert.equal(answerExact({ exact: "1/3", special: "" }), "1/3");
  assert.equal(answerExact({ exact: null, special: "" }), null);
  assert.equal(answerExact({ exact: null, special: "{1, 2}", exacts: { Ans: "1/3" } }), "1/3");
  assert.equal(answerExact({ exact: null, special: "{1, 2}" }), null);
});

const row = (source, value, exact, bindings = {}, exacts = {}) => ({ source, value, exact, special: "", bindings, exacts });

test("decimal presentation follows only the operands actually read", () => {
  const uses = (source, decimalInputs) => worksheetDecimalInput({ source, exact: "1/2", decimalInputs });
  assert.equal(uses("0.5→A"), true);
  assert.equal(uses("1/2→A", ["A"]), false);
  assert.equal(uses("1/2->A", ["A"]), false);
  assert.equal(uses("A/2→A", ["A"]), true);
  assert.equal(uses("2D", ["D"]), true);
  assert.equal(uses("2E-3", ["E"]), false);
  assert.equal(uses("sin(30)", ["A", "S", "Ans"]), false);
  assert.equal(uses("2x", ["X"]), true);
  assert.equal(uses("Ans+1/6", ["Ans"]), true);
  assert.equal(uses("A+1/6", ["Ans"]), false);
  assert.equal(worksheetDecimalInput({ special: "{2, 3}", decimalInputs: ["Ans"] }), true);
  assert.equal(worksheetDecimalInput({ source: "ln(2.5)", exact: null }), false);
});

test("decimal presentation cannot create an exact value or survive replacement", () => {
  const proofs = exactAnswers(), symbols = new Map([["A", "0.5"], ["B", "0.1"]]);
  // 28 scalar variables and Ans can each have one display preference.
  for (const bad of [undefined, {}, "A", ["Xx", 2, null, {}], Array(30).fill("A")])
    assert.deepEqual(decimalNames(bad), []);
  proofs.load({ A: "1/2" }, Object.fromEntries(symbols), ["A", "B", "A", "Ans"]);
  assert.deepEqual(proofs.decimals("0", symbols), ["A"]);
  assert.deepEqual(proofs.claims("0", symbols), { A: "1/2" });
  symbols.set("A", "2");
  assert.deepEqual(proofs.decimals("0", symbols), []);
  proofs.set("A", "2", "2", true);
  proofs.set("A", "2", "2");
  assert.deepEqual(proofs.decimals("0", symbols), []);
});

test("a correction changes presentation even at equal values and respects later manual writes", () => {
  const before = row("1/2→A", "0.5", "1/2");
  const after = row("0.5→A", "0.5", "1/2");
  const replay = worksheetReplay();
  replay.advance(after, before, "", { A: "0.5" });
  assert.deepEqual(replay.decimalsAt([], after), ["A", "Ans"]);
  assert.deepEqual(replay.exactsAt({}), { A: "1/2" });
  const reset = worksheetReplay();
  reset.advance(before, after, "", { A: "0.5" });
  assert.deepEqual(reset.decimalsAt(["A", "Ans", "B"], before), ["B"]);
  const manual = worksheetReplay();
  manual.advance(after, before, "A", { A: "0.5" });
  assert.deepEqual(manual.decimalsAt([], after), ["Ans"]);
  const symbols = new Map([["A", "0.5"]]), proofs = exactAnswers();
  proofs.set("A", "0.5", "1/2");
  manual.commit(symbols, proofs);
  assert.deepEqual(proofs.decimals("0", symbols), []);
});

test("a corrected assignment carries its exact value to the rows after it", () => {
  const before = row("1/3→A", THIRD, "1/3");
  const later = row("A*3", "1", "1", { A: THIRD, B: "2" }, { A: "1/3", B: "2" });
  const replay = worksheetReplay();
  const now = row("2/7→A", "0.2857142857142857142857142857142857", "2/7");
  replay.advance(now, before, "", later.bindings);
  assert.deepEqual(replay.exactsAt(later.exacts), { A: "2/7", B: "2" });
  const symbols = new Map([["A", THIRD]]), proofs = exactAnswers();
  replay.commit(symbols, proofs);
  assert.deepEqual(proofs.claims("0", symbols), { A: "2/7" });
});

test("a corrected assignment with a rounded value clears the old exact value", () => {
  const before = row("1/3→A", THIRD, "1/3");
  const replay = worksheetReplay();
  replay.advance(row("ln(2)→A", "0.6931471805599453094172321214581766", null), before, "", { A: THIRD });
  assert.deepEqual(replay.exactsAt({ A: "1/3" }), {});
  const symbols = new Map([["A", THIRD]]), proofs = exactAnswers();
  proofs.set("A", THIRD, "1/3");
  replay.commit(symbols, proofs);
  assert.deepEqual(proofs.claims("0", symbols), {});
});

test("moving an assignment to another letter restores the first letter exactly", () => {
  const before = row("1/3→A", THIRD, "1/3", { A: "0.5" }, { A: "1/2" });
  const replay = worksheetReplay();
  const now = row("1/3→B", THIRD, "1/3", { A: "0.5" }, { A: "1/2" });
  replay.advance(now, before, "", { A: THIRD });
  assert.deepEqual(replay.exactsAt({ A: "1/3" }), { A: "1/2", B: "1/3" });
  const symbols = new Map([["A", THIRD]]), proofs = exactAnswers();
  replay.commit(symbols, proofs);
  assert.deepEqual(proofs.claims("0", symbols), { A: "1/2", B: "1/3" });
  // Rows from before this change hold no exact values at all.
  const old = worksheetReplay();
  old.advance({ ...now, exacts: undefined }, { ...before, exacts: undefined }, "", { A: THIRD });
  assert.deepEqual(old.exactsAt(undefined), { B: "1/3" });
});

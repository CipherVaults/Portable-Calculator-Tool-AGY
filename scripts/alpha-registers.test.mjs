import test from "node:test";
import assert from "node:assert/strict";
import { ALPHA_REGISTERS, worksheetStore, worksheetReplay, worksheetOverrides, worksheetDecimalInput } from "../web/src/tools/worksheet.js";
import { decimalNames, exactAnswers } from "../web/src/tools/exact-answers.js";
import { substituteScientificBindings } from "../web/src/tools/scientific-catalog.js";
import { mathDocument, registerEntry } from "../web/src/tools/math-document.js";

test("keyed registers do not silently become an exponent or another identifier", () => {
  for (const before of ["2", "١٫٥", "2.5", "2E-3", "A", "x", "r", "Ans"])
    assert.equal(registerEntry(before, before.length, before.length, "E"), " E");
  assert.equal(registerEntry("2+3", 1, 1, "A"), "A");
  assert.equal(registerEntry("AB", 1, 1, "x"), " x ");
  assert.equal(registerEntry("A→B", 2, 3, "E"), "E");
  assert.equal(registerEntry("π", 1, 1, "A"), "A");
  assert.equal(registerEntry("A", 1, 1, "B"), " B");
  assert.equal(registerEntry("1", 1, 1, "E+3"), "E+3");
  assert.equal(mathDocument("2 E+3").left.right.id, "E");
  assert.equal(mathDocument("-2^2").operand.kind, "power");
  assert.equal(mathDocument("πA^2").right.base.id, "A");
});

test("one formula can address any inclusive sequence of the 28 scalar registers", () => {
  assert.equal(ALPHA_REGISTERS.length, 28);
  assert.equal(new Set(ALPHA_REGISTERS).size, 28);
  for (const [i, a] of [...ALPHA_REGISTERS].entries()) {
    const single = worksheetStore("1/3 → " + a);
    assert.deepEqual(single, { expression: "1/3", names: a, end: 4 });
    for (const [j, b] of [...ALPHA_REGISTERS].entries()) {
      const destination = worksheetStore("10 -> " + a + " ~ " + b);
      if (j < i) assert.equal(destination, null);
      else assert.equal(destination.names, ALPHA_REGISTERS.slice(i, j + 1));
    }
  }
  assert.equal(worksheetStore("5→x").names, "X");
  assert.equal(worksheetStore("5→r~θ").names, "rθ");
  for (const text of ["2→List 1", "2→Mat A", "1[in]→[mm]", "2→r~B", "2→A~", "2→A~B~C", "2→theta", "2→R2"])
    assert.equal(worksheetStore(text), null, text);
});

test("retargeting a range restores old values and preserves even equal-valued manual overwrites", () => {
  const bindings = { A:"1", B:"2", F:"6" };
  const original = { source:"10→A~F", bindings, value:"10" };
  const replacement = { source:"0.5→D~G", bindings, value:"0.5", exact:"1/2", exacts:{ A:"1", B:"2", F:"6" } };
  const next = { A:"10", B:"10", C:"10", D:"10", E:"10", F:"10" };
  const replay = worksheetReplay();
  replay.advance(replacement, original, "BD", next);
  const target = { A:"1", B:"10", D:"10", E:"0.5", F:"0.5", G:"0.5" };
  assert.deepEqual(replay.bindingsAt(next), target);
  assert.deepEqual(replay.exactsAt({ B:"10", C:"10", D:"10" }),
    { A:"1", B:"10", D:"10", E:"1/2", F:"1/2", G:"1/2" });
  assert.deepEqual(replay.decimalsAt([], replacement), ["E", "F", "G", "Ans"]);
  const symbols = new Map(Object.entries(next)), proofs = exactAnswers();
  replay.commit(symbols, proofs);
  assert.deepEqual(Object.fromEntries(symbols), target);
  assert.deepEqual(proofs.decimals("0", symbols), ["E", "F", "G"]);
  assert.deepEqual(worksheetOverrides([{}, {}, {}], ["rθ", ALPHA_REGISTERS, "θ!"]), ["rθ", ALPHA_REGISTERS, null]);
});

test("decimal preferences and exact values remain independent for r, θ, R, T and Ans", () => {
  const all = [...ALPHA_REGISTERS, "Ans"];
  assert.deepEqual(decimalNames(all), all);
  assert.deepEqual(decimalNames([...all, "θ"]), []);
  const prefs = { exact:"1/2", decimalInputs:["θ", "r"] };
  for (const source of ["2θ", "2r", "r+θ→A~C"]) assert(worksheetDecimalInput({ ...prefs, source }), source);
  for (const source of ["R+T", "1/2→r~θ", "sqrt(2)"]) assert(!worksheetDecimalInput({ ...prefs, source }), source);
  assert.equal(substituteScientificBindings("2θ+r+R+1E3+sqrt(θ)", { r:"3", θ:"4", R:"5", E:"6" }), "2(4)+(3)+(5)+1E3+sqrt((4))");
  for (const symbol of ["θ", "r"]) {
    assert.deepEqual(mathDocument(symbol), { kind:"symbol", id:symbol });
    assert.equal(mathDocument(symbol + "(3+2)").op, "*");
  }
});

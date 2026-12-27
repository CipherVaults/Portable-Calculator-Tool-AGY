import assert from "node:assert/strict";
import test from "node:test";
import { exactOperand, operandInsertion } from "../web/src/tools/lcd-worksheet.js";

function place(marked, operand = "(1/3)") {
  const [left, selected, right] = marked.split("|");
  assert.notEqual(right, undefined);
  const insert = operandInsertion(left + selected + right, left.length, left.length + selected.length, operand);
  return insert && left + insert + right;
}

test("one grouped operand retains a draft's two sides and any explicit division or power", () => {
  for (const [marked, expected] of [
    ["||", "(1/3)"], ["6/||", "6/(1/3)"], ["||^2", "(1/3)^2"],
    ["2+||*3", "2+(1/3)*3"], ["2+|7|*3", "2+(1/3)*3"], ["sin(||)", "sin((1/3))"],
    ["((|□|)/(□))", "(((1/3))/(□))"], ["||→B", "(1/3)→B"],
    ["2||", "2*(1/3)"], ["||3", "(1/3)*3"], ["2 || 3", "2 *(1/3)* 3"],
    ["2||sin(3)", "2*(1/3)*sin(3)"], ["2||Ans", "2*(1/3)*Ans"],
    ["(3)||(A)", "(3)*(1/3)*(A)"], ["Ans||", "Ans*(1/3)"],
    ["２＋||＊３", "２＋(1/3)＊３"], ["٢||π", "٢*(1/3)*π"],
    ["1e-3||", "1e-3*(1/3)"], ["||.5", "(1/3)*.5"], ["2^||", "2^(1/3)"],
    ["3!||", "3!*(1/3)"], ["||!", "(1/3)!"], ["log(8,||)", "log(8,(1/3))"],
  ]) assert.equal(place(marked), expected, marked);
  assert.equal(place("2+||^2", "(-3)"), "2+(-3)^2");
});

test("refuse partial numbers, names, registers, unfinished exponents and ambiguous boundaries", () => {
  for (const marked of [
    "2||3", "2|3|4", "12||.5", "12.||5", "１．||５", "٢٫٣||٤", "2e||+3", "2e+||3", "2e+||", "2E||",
    "A||ns", "s||in(1)", "sin||(1)", "pi||2", "List ||2", "Mat ||A", "Vct A||", "2→||A",
    "unrecognized||", "||unrecognized", "2||nCr 3", "1 nPr ||", "||.", "$||", "||□",
  ]) assert.equal(place(marked), null, marked);
  assert.equal(operandInsertion("2", -1, 1, "(3)"), null);
  assert.equal(operandInsertion("2", 1, 0, "(3)"), null);
  assert.equal(operandInsertion("2", 0, 2, "(3)"), null);
});

test("validate the saved claim, then reparse only the independent canonical literal", async () => {
  const exact = "1/3", value = "0." + "3".repeat(34);
  const row = { value, exact, source: "A-Ans", prior: "77", bindings: { A: "4" } };
  const requests = [];
  const reply = (override = {}) => ({ ok: "true", result: { exact, value, ...override } });
  const capture = async (op, req) => { requests.push([op, req]); return reply(); };
  assert.equal(await exactOperand(row, capture), "(1/3)");
  assert.equal(requests.length, 2);
  for (const [op, req] of requests) {
    assert.equal(op, "calc.scientific.document");
    assert.equal(req.version, 1);
  }
  const [, claim] = requests[0], [, literal] = requests[1];
  assert.deepEqual(claim.root, { kind: "expression", source: "Ans" });
  assert.deepEqual(claim.bindings, { Ans: value });
  assert.deepEqual(claim.exact, { Ans: exact });
  assert.deepEqual(literal.bindings, {});
  assert.equal(literal.exact, undefined);
  assert.deepEqual(literal.root, {
    kind: "fraction", numerator: { kind: "number", value: "1" }, denominator: { kind: "number", value: "3" },
  });
  for (const rejected of [
    { ok: "false" }, reply({ exact: null }), reply({ exact: "2/3" }),
    reply({ value: value.slice(0, -1) + "4" }),
  ]) {
    let calls = 0;
    assert.equal(await exactOperand(row, async () => { calls++; return rejected; }), null);
    assert.equal(calls, 1);
    assert.equal(await exactOperand(row, async () => (++calls === 2 ? reply() : rejected)), null);
    assert.equal(calls, 3);
  }
  for (const patch of [
    { special: "{1, 2}" }, { exact: null }, { exact: "1".repeat(257) }, { value: "1+2" },
    { functionGraph: {} }, { capsule: { exactness: "approximate" } }, { capsule: { solverConverged: true } },
  ]) assert.equal(await exactOperand({ ...row, ...patch }, () => assert.fail()), null);
});

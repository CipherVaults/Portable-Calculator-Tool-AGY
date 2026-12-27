import assert from "node:assert/strict";
import test from "node:test";
import {
  CATALOG_SYMBOLS, INTEGER_OPERATORS, RELATION_OPERATORS, SCIENTIFIC_CATALOG,
  isCatalogHistory, rememberCatalogInput,
} from "../web/src/tools/catalog-history.js";
import {
  catalogOperatorInput, catalogOperatorLabel, isCatalogOperator, operatorNotation,
} from "../web/src/tools/catalog-operators.js";
import { mathDocument } from "../web/src/tools/math-document.js";

const field = (value, selectionStart = value.length, selectionEnd = selectionStart) =>
  ({ value, selectionStart, selectionEnd });

test("catalog options extend existing groups and retain stable history tokens", () => {
  const group = name => SCIENTIFIC_CATALOG.find(([key]) => key === name)[1];
  assert.deepEqual(group("sci.decimalMode").slice(5, 9), ["MOD(□,□)", "MOD_Exp(□,□,□)", "Int÷", "Rmdr"]);
  assert.deepEqual(group("sci.probComb").slice(0, 5), ["npr(", "ncr(", "gcd(", "lcm(", "!"]);
  assert.deepEqual(CATALOG_SYMBOLS, ["{", "}", "[", "]", ";", "x", "~", "≤", "≥", "<", ">", "≠", "="]);
  let recent = [{ token: "npr(", pinned: true }];
  for (const token of ["npr(", "ncr(", ...INTEGER_OPERATORS, ...RELATION_OPERATORS]) {
    assert.equal(isCatalogOperator(token), true);
    recent = rememberCatalogInput(recent, token);
    assert(isCatalogHistory(recent));
    assert.equal(recent[0].token, token);
  }
  assert.equal(recent.length, 10);
  assert.deepEqual(recent.at(-1), { token: "npr(", pinned: true });
  for (const token of ["nPr", "10 nCr 3", "IntDiv", "Ans Rmdr 7", "constructor", "toString", undefined]) {
    assert.equal(isCatalogOperator(token), false);
    assert.equal(isCatalogHistory([{ token, pinned: true }]), false);
  }
});

test("permutation and combination retain prefix calls when there is no operand", () => {
  for (const [token, label] of [["npr(", "nPr"], ["ncr(", "nCr"]]) {
    for (const f of [field(""), field("5+"), field("sin("), field("10 nCr "), field("3", 0), field("sqrt(□)", 5, 6)]) {
      assert.equal(catalogOperatorInput(token, f), token);
      assert.equal(catalogOperatorLabel(token, f, false), token);
    }
    for (const value of ["5", "١٠", "(8+2)", "((10)/(2))", "X", "Ans", "7!", "2ᴇ(3)"]) {
      assert.equal(catalogOperatorLabel(token, field(value), false), label);
      assert.equal(catalogOperatorInput(token, field(value)), " " + label + " ");
    }
    assert.equal(catalogOperatorInput(token, field("1+9", 0, 3)), "(□) " + label + " ");
    assert.equal(catalogOperatorInput(token, field("10"), "Ans"), "Ans " + label + " ");
    assert.equal(catalogOperatorLabel(token, field(""), true), label);
  }
});

test("integer and comparison operators keep calculator syntax and explicit selection boundaries", () => {
  for (const [key, word] of [["Int÷", " IntDiv "], ["Rmdr", " Rmdr "], ...RELATION_OPERATORS.map(s => [s, s])]) {
    assert.equal(catalogOperatorInput(key, field("17")), word);
    assert.equal(catalogOperatorInput(key, field("17"), "Ans"), "Ans" + word);
    assert.equal(catalogOperatorInput(key, field("10+7", 0, 4)), "(□)" + word);
  }
  for (const source of ["2*5 nCr 3", "10 nPr (2+1)", "Ans IntDiv 7", "17 Rmdr 7",
    "17 IntDiv 7*2≤17 Rmdr 7*2", "3+5≥2*4", "ncr(10,3)", ...RELATION_OPERATORS.map(s => "3" + s + "5")])
    assert.deepEqual(mathDocument(source), { kind: "expression", source });
});

test("natural notation ranks combinations above multiplication and comparisons below addition", () => {
  assert.deepEqual(operatorNotation("NCR"), ["nCr", 22]);
  assert.deepEqual(operatorNotation("nPr"), ["nPr", 22]);
  assert.deepEqual(operatorNotation("intdiv"), ["Int÷", 20]);
  assert.deepEqual(operatorNotation("Rmdr"), ["Rmdr", 20]);
  for (const sign of RELATION_OPERATORS) assert.deepEqual(operatorNotation(sign), [sign, 5]);
  for (const token of ["sin", "Int", "ncr3", "IntDiv7", "constructor"]) assert.equal(operatorNotation(token), undefined);
});

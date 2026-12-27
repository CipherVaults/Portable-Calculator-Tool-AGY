import assert from "node:assert/strict";
import test from "node:test";
import { coefficientListParts, parseCoefficient, translateCoefficient } from "../web/src/tools/scientific-coefficients.js";

const literal = value => ({ kind: "number", value });
const root = value => ({ kind: "root", radicand: literal(value) });
const pi = value => ({ kind: "binary", op: "*", left: literal(value), right: { kind: "symbol", id: "π" } });

test("localized coefficient operands keep decimal text and sign scope", () => {
  assert.deepEqual(parseCoefficient("sqrt(٢٫٢٥)", "ar"), root("2.25"));
  assert.deepEqual(parseCoefficient("−√1,25", "de"), { kind: "unary", op: "-", operand: root("1.25") });
  assert.deepEqual(parseCoefficient("1,234,567π", "en"), pi("1234567"));
  assert.deepEqual(parseCoefficient("２．５×π", "ja"), pi("2.5"));
  assert.deepEqual(parseCoefficient("-pi", "en"), pi("-1"));
  const precise = "1.234567890123456789012345678901234";
  assert.deepEqual(parseCoefficient(precise + "π", "en"), pi(precise));
  assert.deepEqual(parseCoefficient("−((2,5)/(5))", "de"), {
    kind: "fraction", numerator: literal("-2.5"), denominator: literal("5"),
  });
});

test("scientific notation keys preserve signed integer exponents", () => {
  for (const input of ["2ᴇ(-3)", "2ᴇ−3", "2*10^(-3)", "2×10^-3", "2e-3"])
    assert.deepEqual(parseCoefficient(input, "en"), literal("2e-3"), input);
  assert.deepEqual(parseCoefficient("٢٫٥ᴇ(٣)", "ar"), literal("2.5e3"));
  assert.deepEqual(parseCoefficient("1,25*10^(3000)", "de"), literal("1.25e3000"));
});

test("only accepted coefficient shapes enter numeric fields", () => {
  for (const input of ["", "2ππ", "*π", "-*π", "0/0", "1/-0.0e7", "√(-1)", "sqrt(□)",
    "sqrt(2", "√2)", "sqrt(2+2)", "1,23,4π", "2ᴇ(□)", "2ᴇ(3.5)", "2e3*10^(2)",
    "π/0", "2*10^(3+2)", "1→A", "Ans", "exp(1)", "2×10^()", "NaN", "Infinity"])
    assert.throws(() => parseCoefficient(input, "en"), Error, input);
});

test("changing locale preserves coefficient semantics, incomplete digits and field limits", () => {
  for (const raw of ["2,5π", "sqrt(1,5)", "−√1,25", "−2,5ᴇ(3)", "2,5*10^(-3)", "((1,25)/(2,5))"]) {
    const next = translateCoefficient(raw, "de", "en", 60);
    assert.equal(next.locale, "en");
    assert.deepEqual(parseCoefficient(next.raw, "en"), parseCoefficient(raw, "de"), raw);
    assert.deepEqual(translateCoefficient(raw, "de", "en", 2), { raw, locale: "de" });
  }
  assert.deepEqual(translateCoefficient("sqrt(□)", "de", "en", 60), { raw: "sqrt(□)", locale: "de" });
  assert.deepEqual(coefficientListParts("1,234,567π", "en"), ["1,234,567π"]);
  assert.deepEqual(coefficientListParts("1; 2,5π; √3", "de"), ["1", "2,5π", "√3"]);
  assert.deepEqual(coefficientListParts("1,2,-3/4", "en"), ["1", "2", "-3/4"]);
  assert.equal(coefficientListParts("1; ; 2π", "de"), null);
});

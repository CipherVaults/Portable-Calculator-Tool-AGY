import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { callScientific, skipEngine } from "./scientific-test-engine.mjs";
import test from "node:test";
import {
  displayRounding, roundingFor, roundLastAnswer, savedRounding, tidyRounding,
} from "../web/src/tools/display-rounding.js";
import { textbookDecimal } from "../web/src/tools/textbook.js";

const cases = JSON.parse(readFileSync(
  new URL("../crates/pcalc-api/tests/fixtures/display_rounding.json", import.meta.url), "utf8"));

// The digits and the power of ten, without padding: "3.330" and "333 × 10^-2" are equal.
function parts(text) {
  const [, sign, whole, fraction = "", power = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:(?: × 10\^|[eE])([+-]?\d+))?$/.exec(text);
  const digits = (whole + fraction).replace(/^0+/, "");
  const kept = digits.replace(/0+$/, "");
  return kept ? sign + kept + "e" + (Number(power) - fraction.length + digits.length - kept.length) : "0";
}

test("the FIX and SCI screens show the digits that Rnd keeps", () => {
  let compared = 0;
  for (const { value, mode, digits, expected } of cases) {
    if (mode === "norm") continue;
    const policy = { fixDigits: digits, sciDigits: digits };
    const name = mode.toUpperCase();
    assert.equal(parts(textbookDecimal(value, name, policy)), parts(expected), name + digits + " " + value);
    // Once rounded, the number shows the same digits again.
    assert.equal(textbookDecimal(expected, name, policy).replace("-", ""),
      textbookDecimal(value, name, policy).replace("-", ""), name + digits + " " + value);
    compared++;
  }
  assert.ok(compared > 1000);
});

test("the built engine keeps the independent digits in Rnd and RndFix", { skip: skipEngine }, () => {
  assert.equal(cases.length, 1281);
  for (const { value, mode, digits, expected } of cases) {
    const rounding = digits === null ? { mode } : { mode, digits };
    for (const source of ["Rnd(Ans)", "RndFix(Ans)"]) {
      const request = { version: 1, bindings: { Ans: value }, exact: {}, rounding,
        root: { kind: "expression", source }, requestedRepresentation: "decimal" };
      const reply = callScientific("calc.scientific.document", request);
      assert.equal(reply.ok, "true", JSON.stringify({ request, error: reply.error }));
      assert.equal(parts(reply.result.value), parts(expected), JSON.stringify(request));
      assert.equal(reply.result.exact, null, JSON.stringify(request));
    }
  }
});

test("each Display setting names its rounding", () => {
  const policy = { fixDigits: 3, sciDigits: 5, norm: 2 };
  assert.deepEqual(displayRounding("FIX", policy), { mode: "fix", digits: 3 });
  assert.deepEqual(displayRounding("SCI", policy), { mode: "sci", digits: 5 });
  assert.deepEqual(displayRounding("NORM", policy), { mode: "norm" });
  assert.deepEqual(displayRounding("ENG", policy), { mode: "norm" });
});

test("only a formula with Rnd or RndFix sends the setting", () => {
  const rounding = { mode: "fix", digits: 3 };
  for (const source of ["Rnd(Ans)", "rnd(1/3)*3", "RndFix(1/3)", "2RndFix(A,2)", "Rnd"])
    assert.deepEqual(roundingFor(source, rounding), { rounding }, source);
  for (const source of ["10/3", "round(2.5)", "RanNorm#(1,2)", "Ans*3", "Rn", "XRnd(2)", "Rndx(2)", "RndFixed(2)"])
    assert.deepEqual(roundingFor(source, rounding), {}, source);
  assert.deepEqual(roundingFor("Rnd(Ans)", null), {});
});

test("Rnd alone means the last answer, and is refused when Ans is an older number", () => {
  for (const source of ["Rnd", " rnd ", "Rnd(", "Rnd()", "Rnd( )"]) {
    assert.equal(tidyRounding(source), "Rnd", source);
    assert.equal(roundLastAnswer(source, true), "Rnd(Ans)", source);
    assert.throws(() => roundLastAnswer(source, false), Error, source);
  }
  for (const source of ["Rnd(Ans)", "Rnd(2)", "Rnd3", "RndFix(", "Rnd(Ans", "Rnd (2)",
    // The letter keys type capitals: R, N and D are three letters here.
    "RND", "2RND+1", "RND(", "XRnd*2", "Rnd_1"]) {
    assert.equal(tidyRounding(source), source);
    assert.equal(roundLastAnswer(source, false), source);
  }
  // Working on from a finished Rnd line keeps the bare name inside the formula.
  for (const [source, full] of [["Rnd*3", "Rnd(Ans)*3"], ["2Rnd+1", "2Rnd(Ans)+1"], ["Rnd-Rnd(A)", "Rnd(Ans)-Rnd(A)"],
    ["Rnd+rnd", "Rnd(Ans)+Rnd(Ans)"], ["Rnd(→A", "Rnd(Ans)→A"],
    ["Rnd(→r~θ", "Rnd(Ans)→r~θ"], ["Rnd(→x", "Rnd(Ans)→x"]]) {
    assert.equal(roundLastAnswer(source, true), full);
    assert.throws(() => roundLastAnswer(source, false), Error, source);
  }
});

test("only an empty second box of RndFix may stay empty", () => {
  for (const [source, tidy] of [
    ["RndFix(10/3,□)", "RndFix(10/3)"],
    ["2*RndFix((1+2)/7,□)+1", "2*RndFix((1+2)/7)+1"],
    ["RndFix(log(2,3),□)", "RndFix(log(2,3))"],
    ["RndFix(RndFix(A,□),□)", "RndFix(RndFix(A))"],
    ["2RndFix(1/3,□)", "2RndFix(1/3)"],
    ["RndFix(□,□)", "RndFix(□,□)"],
    ["RndFix(MOD(7,□),□)", "RndFix(MOD(7,□),□)"],
    ["XRndFix(1,□)", "XRndFix(1,□)"],
    ["RndFix(1,2)+MOD(3,□)", "RndFix(1,2)+MOD(3,□)"],
    ["RndFix(MOD(7,□),2)", "RndFix(MOD(7,□),2)"],
    ["MOD_Exp(1,2,□)", "MOD_Exp(1,2,□)"],
    ["RndFix(1,2,□)", "RndFix(1,2,□)"],
    ["RndFix(1,□+2)", "RndFix(1,□+2)"],
    ["(1,□)", "(1,□)"],
    ["□", "□"],
  ]) assert.equal(tidyRounding(source), tidy, source);
});

test("a saved row gives back a sound rounding or none", () => {
  for (const rounding of [{ mode: "fix", digits: 0 }, { mode: "fix", digits: 9 }, { mode: "sci", digits: 1 },
    { mode: "sci", digits: 10 }, { mode: "norm" }]) assert.deepEqual(savedRounding({ rounding }), rounding);
  for (const rounding of [undefined, null, "fix", 3, [], {}, { mode: "fix" }, { mode: "fix", digits: 10 },
    { mode: "sci", digits: 0 }, { mode: "sci", digits: 11 }, { mode: "fix", digits: "3" }, { mode: "eng", digits: 2 }])
    assert.equal(savedRounding({ rounding }), null, JSON.stringify(rounding));
  assert.deepEqual(savedRounding({ rounding: { mode: "norm", digits: 4 } }), { mode: "norm" });
});

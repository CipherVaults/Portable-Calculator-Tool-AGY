import test from "node:test";
import assert from "node:assert/strict";
import { fractionTerms } from "../web/src/tools/worksheet.js";

test("read a literal division or a nested fraction without evaluating a subexpression", () => {
  for (const literal of ["15/60", "15 ÷ 60", "(15)/60", "15/(60)", "(15/60)", "((15)/(60))", " ( ( (15) / (60) ) ) "])
    assert.deepEqual(fractionTerms(literal), ["15", "60"], literal);
  assert.deepEqual(fractionTerms("((−15)/(-60))"), ["-15", "-60"]);
});

test("never repair or discard a term while preparing a single simplification step", () => {
  for (const invalid of ["(15/60", "15/60)", "((15)/(60)", "(15)/(60))", "15)/(60", "((15)/60))",
    "((15/60)", "1+15/60", "15/60+2", "2(15/60)", "1/2/3", "1/2.5", "A/7", "15/□", "1/2▶Simp",
    "1".repeat(4096) + "/2", "(".repeat(50) + "1/2" + ")".repeat(50)])
    assert.equal(fractionTerms(invalid), null, invalid.slice(0, 40));
});

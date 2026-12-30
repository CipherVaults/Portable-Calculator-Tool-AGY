// Exercise the shipped binary with analytic cases. No native result is used
// as the expected answer. Frequency units can be smaller than a normal f64.
import test from "node:test";
import assert from "node:assert/strict";
import { callScientific as call, skipEngine as skip } from "./scientific-test-engine.mjs";

function result(op, request) {
  const answer = call(op, request);
  assert.equal(answer.ok, "true", JSON.stringify(answer.error));
  return answer.result;
}

function relative(actual, expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual / expected - 1) < 2e-14,
    String(actual) + " differs from " + expected);
}

test("rescaling equal tiny frequencies preserves population spread and correlation", { skip }, () => {
  for (const unit of [Number.MIN_VALUE, 1e-310, 1e-200, 0.25]) {
    const frequency = [unit, unit];
    const pair = result("calc.stats", { action: "paired", x: [1, 2], y: [2, 1], frequency });
    assert.equal(pair.x.mean, 1.5);
    assert.equal(pair.x.populationStd, 0.5);
    assert.equal(pair.x.sampleStd, null);
    assert.equal(pair.covariance, -0.25);
    assert.equal(pair.correlation, -1);
    assert.equal(pair.sampleCovariance, null);
    assert.equal(pair.sumXY, 4 * unit);
  }
});

test("a square or variance outside binary64 need not destroy a measurable spread", { skip }, () => {
  const a = result("calc.stats", { action: "summary", values: [1e180, 2e180], frequency: [1e-200, 1e-200] });
  relative(a.mean, 1.5e180);
  relative(a.sumSquares, 5e160);
  relative(a.populationStd, 5e179);
  const b = result("calc.stats", { action: "summary", values: [1, 2], frequency: [1e300, 1e-300] });
  relative(b.populationStd, 1e-300);
  const c = result("calc.stats", { action: "summary", decimalValues: ["1e-150", "1.0000000000000002e-150"] });
  relative(c.populationStd, 1e-166);
  relative(c.sampleStd, Math.SQRT2 * 1e-166);
});

test("opposite weighted cross products cancel even with a tiny row in between", { skip }, () => {
  for (const sign of [-1, 1]) {
    const p = result("calc.stats", {
      action: "paired", x: [1e150, 1e-100, 1e150], y: [1e150, sign * 1e-100, -1e150],
    });
    relative(p.sumXY, sign * 1e-200);
  }
});

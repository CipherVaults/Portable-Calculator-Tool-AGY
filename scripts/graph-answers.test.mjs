import test from "node:test";
import assert from "node:assert/strict";
import { graphAnswers, graphDiagnosticLabel, graphHistory, graphPosition,
  originalGraphAnswers } from "../web/src/tools/graph-answers.js";

const identity = text => text;
const row = (data, index = 0) => graphHistory({ answers:graphAnswers(data), ...data }, index, identity, identity);

test("nearby solutions keep distinct abscissas on both sides of zero", () => {
  for (const sign of [1, -1]) {
    const xs = [1, 1 + Number.EPSILON, 1.000000001, 1.000000003].map(x => x * sign);
    for (const order of [xs, xs.slice().reverse()]) {
      const points = order.map(x => [x, 0]);
      assert.deepEqual(graphAnswers({points}), order.map(x => "(" + x + ", 0)"));
    }
  }
  assert.deepEqual(graphAnswers({points:[[1.000000001, 1.000000001], [1.000000003, 1.000000003]]}),
    ["(1.000000001, 1.000000001)", "(1.000000003, 1.000000003)"]);
  assert.deepEqual(graphAnswers({points:[[1/3, 5], [2.5, -0]]}), ["(0.3333333, 5)", "(2.5, 0)"]);
  assert.equal(row({points:[[1.000000001, 0]],coverage:[1.0000000005, 2]}).full, "(1.000000001, 0)");
  assert.equal(row({points:[[Number.MAX_VALUE, 0]]}).full, "(1.797693e+308, 0)");
  assert.equal(row({points:[[Number.MAX_VALUE, 0]],coverage:[Number.MAX_VALUE, Number.MAX_VALUE]}).full,
    "(" + Number.MAX_VALUE + ", 0)");
});

test("the interval cursor follows the points and respects the excluded pole", () => {
  const domainIntervals = [
    {start:-2, end:0, startInclusive:true, endInclusive:false},
    {start:0, end:2, startInclusive:false, endInclusive:true}
  ];
  const result = { points:[[3,4]], domainIntervals };
  const answers = graphAnswers(result);
  assert.deepEqual(answers, ["(3, 4)", "x ∈ [-2, 0)", "x ∈ (0, 2]"]);
  assert.equal(graphPosition({ answers }, 2), "3/3");
  assert.equal(row(result).full, answers.join(" · "));
  assert.equal(row({points:[]}).full, "graph.noSolution");
  assert.deepEqual(graphAnswers({domainIntervals:[{start:1.000000001,end:1.000000003,startInclusive:true,endInclusive:true}]}),
    ["x ∈ [1.000000001, 1.000000003]"]);
});

test("long History rows preserve the original and show one whole selected answer", () => {
  const data = { points:Array.from({length:128}, (_, i) => [i, i * i]) };
  for (const truncated of [true, false]) {
    const {brief, full} = row({...data, truncated}, 65);
    assert.ok(brief.length <= 512 && full.length > 512);
    assert.ok(brief.startsWith(truncated ? "66/128+  (65, 4225)" : "66/128  (65, 4225)"));
    assert.equal(full.includes("graph.truncated"), truncated);
    assert.equal(brief.includes("graph.truncated"), truncated);
    assert.ok(full.includes("(127, 16129)"));
    const saved = originalGraphAnswers(full, 65, ["sampling"]);
    assert.equal(saved.index, 65);
    assert.equal(saved.items[65].label, "(65, 4225)");
    assert.equal(saved.items.filter(i => i.coordinate).length, 128);
    assert.equal(saved.items.at(-1).label, "sampling");
  }
});

test("Arabic digits, historical labels and unknown diagnostics survive restore", () => {
  const text = "x ∈ [-٢, ٠) · x ∈ (٠, ٢]";
  const saved = originalGraphAnswers(text, 1, []);
  assert.equal(saved.items[1].label, "x ∈ (٠, ٢]");
  assert.equal(originalGraphAnswers("(-١.٢e-٣, ٤)", 15, []).index, 0);
  for (const original of ["Graph", "∫ = -2", "<test>", "unrecognized", ""]) {
    assert.equal(originalGraphAnswers(original, 0, []), null);
  }
  assert.equal(graphDiagnosticLabel("unknown method", identity), "unknown method");
  assert.equal(graphDiagnosticLabel("sampled_common_domain", identity), "graph.common");
});

import test from "node:test";
import assert from "node:assert/strict";
import { fullAbscissas, graphAnswers, graphDiagnosticLabel, graphHistory, graphPosition,
  originalGraphAnswers, visibleHeight } from "../web/src/tools/graph-answers.js";
import { toArabicIndicDigits } from "../web/src/i18n.js";
import { parseLocalizedFiniteNumber } from "../web/src/locale-number.js";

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

// Independent of the engine. JS % keeps the sign of the dividend, as mod does.
const curves = {
  jump:[x => (x + 5.21) % 0.31, [-7.380000000000001, -7.69, -7.07]],
  floor:[x => x - Math.floor(x / 0.1) * 0.1, [0.30000000000000004, 0.2]],
  edge:[x => Math.sqrt(3 * x - 1), [0.33333333333333337]],
  root:[x => x * x - 2, [Math.SQRT2, -Math.SQRT2]],
  wave:[Math.sin, [Math.PI, -Math.PI]],
  tiny:[x => 1e-10 * ((x + 5.21) % 0.31), [-7.380000000000001]],
};
const evaluateWith = (f, asked = []) => async xs => {
  asked.push(xs);
  return xs.map(x => [f(x)]);
};
async function inFull(name, height = 20) {
  const [f, xs] = curves[name];
  return [...await fullAbscissas(xs, evaluateWith(f), [height])];
}

test("a root beside a jump keeps the digits that name its height", async () => {
  assert.deepEqual(await inFull("jump"), [-7.380000000000001]);
  assert.deepEqual(await inFull("floor", 0.1), [0.30000000000000004]);
  assert.deepEqual(await inFull("edge"), [0.33333333333333337]);
  assert.deepEqual(await inFull("tiny", 3e-11), [-7.380000000000001]);
  // The visible height decides. Ordinary roots stay short.
  assert.deepEqual(await inFull("root"), []);
  assert.deepEqual(await inFull("wave", 2), []);
});

test("without a complete reply no abscissa is shortened", async () => {
  const xs = [0.1, Math.PI, Math.SQRT2], long = [Math.PI, Math.SQRT2];
  for (const reply of [() => { throw new Error("engine"); }, () => [], () => null, () => [[0]], () => [[0], null, [0]]])
    assert.deepEqual([...await fullAbscissas(xs, async () => reply(), [1])], long);
  assert.deepEqual([...await fullAbscissas(xs, evaluateWith(Math.sin), [])], long);
  // No request is made when nothing would be shortened.
  const asked = [];
  assert.equal((await fullAbscissas([0, -0.5, 1e300, NaN, Infinity], evaluateWith(Math.sin, asked), [1])).size, 0);
  assert.equal(asked.length, 0);
});

test("a large answer is checked in requests the engine accepts", async () => {
  const asked = [], xs = Array.from({length:329}, (_, i) => i + 1 / 3);
  const full = await fullAbscissas([...xs, ...xs], evaluateWith(x => x, asked), [1]);
  assert.equal(full.size, 0);
  assert.deepEqual(asked.map(list => list.length), [200, 200, 200, 58]);
});

test("the visible height ignores what lies outside the window", () => {
  assert.equal(visibleHeight([-50, -1, null, 0.5, 90], -2, 2), 1.5);
  assert.equal(visibleHeight([3, 3], -10, 10), 20);
  assert.equal(visibleHeight([40], -10, 10), 20);
  assert.equal(visibleHeight([], -10, 10), 20);
});

test("a shown abscissa survives Copy, History and typing in each number style", async () => {
  const points = [[-7.69, -4.440892098500626e-16], [-7.380000000000001, -8.326672684688674e-16], [Math.PI, 0.25]];
  const full = await fullAbscissas(points.map(p => p[0]), evaluateWith(curves.jump[0]), [0.31]);
  const answers = graphAnswers({ points }, full);
  assert.deepEqual(answers, ["(-7.69, -4.440892e-16)", "(-7.380000000000001, -8.326673e-16)", "(3.141593, 0.25)"]);
  for (const [locale, digits] of [["en", identity], ["de", identity], ["fr", identity], ["tr", identity],
    ["ar", identity], ["ar", toArabicIndicDigits]]) {
    const saved = graphHistory({ answers }, 1, digits, identity);
    const reopened = originalGraphAnswers(saved.full, 1, []);
    assert.equal(reopened.items.length, 3);
    const copied = reopened.items[reopened.index].label.slice(1).split(", ")[0];
    assert.equal(parseLocalizedFiniteNumber(copied, locale).number, -7.380000000000001, locale);
  }
});

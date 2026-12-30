// The distribution functions of Calculate against the built engine, without a
// browser. Expected values come from distribution_functions_oracle.py (mpmath
// and exact fractions) and from the guide's printed examples, never from PCT.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { callScientific as call, skipEngine as skip } from "./scientific-test-engine.mjs";
import { DISTRIBUTION_FUNCTIONS, DISTRIBUTION_TEMPLATES } from "../web/src/tools/distribution-catalog.js";
import {
  distributionMenu, distributionOutside, distributionReplay, hasDistributionCall, reduceDistributionCalls, saveDistributionHistory,
} from "../web/src/tools/distribution-functions.js";
import { isInstrumentSessionDocument } from "../web/src/tools/instrument-session.js";
import { SCIENTIFIC_CATALOG } from "../web/src/tools/catalog-history.js";
import { functionExamples } from "../Documentation/manual-source/examples.mjs";
import { t } from "../web/src/i18n.js";

let asked = [];
const ask = async (name, request) => { asked.push(request); return call(name, request); };
// One argument the way Calculate works it out: a list, or a 34-digit value.
async function evaluate(text) {
  if (/^\{.*\}$/.test(text)) {
    const inside = text.slice(1, -1);
    return { values: inside ? await Promise.all(inside.split(",").map(async part => (await evaluate(part)).value)) : [] };
  }
  const reply = call("calc.scientific.document", { version: 1, root: { kind: "expression", source: text }, angleUnit: "rad",
    bindings: { Ans: "2", A: "3" }, requestedRepresentation: "decimal" });
  if (reply.ok !== "true") throw Error(reply.error.message);
  return { value: reply.result.value };
}
const reduce = (line, more) => { asked = []; return reduceDistributionCalls(line, { evaluate, ask, ...more }); };
const listed = text => text.startsWith("{") ? text.slice(1, -1).split(",") : null;
const answers = expression => listed(expression) ?? [expression.replace(/^\((.*)\)$/, "$1")];
const refused = (line, key, vars, more) =>
  assert.rejects(reduce(line, more), error => { assert.equal(error.message, t(key, vars), line); return true; });

const { cases, normalInverse, studentInverse } = JSON.parse(readFileSync(new URL("fixtures/distribution-functions.json", import.meta.url)));
const discrete = /^Inv(Binomial|Poisson|Geo|Hypergeo)CD/;

test("every function agrees with the independent values", { skip }, async () => {
  const worst = {};
  for (const { call: line, expected, within = 1e-12 } of cases) {
    const { expression, outputs } = await reduce(line);
    const center = /^InvNormCD\((0|"C"),/.test(line);
    const want = Array.isArray(expected) ? expected : [expected];
    const got = center ? [outputs.x1InvN, outputs.x2InvN] : answers(expression);
    assert.equal(Boolean(listed(expression)), line.includes("{"), line);
    assert.equal(got.length, want.length, line);
    if (center) assert.equal(answers(expression)[0], outputs.x1InvN, line);
    for (const [i, exact] of want.entries()) {
      if (discrete.test(line)) { assert.equal(got[i], exact, line); continue; }
      const error = Number(exact) === 0 ? Math.abs(got[i]) : Math.abs(got[i] / exact - 1);
      const name = line.slice(0, line.indexOf("("));
      if (within === 1e-12 && error > (worst[name]?.[0] ?? 0)) worst[name] = [error, line];
      assert.ok(error <= within, line + " " + got[i] + " instead of " + exact);
    }
  }
  if (process.env.SHOW) console.log(worst);
});

test("an exact tie belongs to the smaller outcome", { skip }, async () => {
  // Compare each side of the jump as well as the exact decimal tie.
  assert.deepEqual(answers((await reduce("InvBinomialCD(0.9,1,0.1)")).expression), ["0"]);
  assert.deepEqual(answers((await reduce("InvBinomialCD({0.6825599999999999,0.68256,0.6825600000000001},5,0.4)")).expression),
    ["2", "2", "3"]);
  assert.deepEqual([
    ...answers((await reduce("InvBinomialCD({0.9,0.8,0.55},1,0.1)")).expression),
    ...answers((await reduce("InvBinomialCD(0.729,3,0.1)")).expression),
    ...answers((await reduce("InvGeoCD({0.51,0.657,0.7599},0.3)")).expression),
  ], ["0", "0", "0", "0", "2", "3", "4"]);
});

test("both the printed and saved answers follow 702 exact binomial jumps", { skip }, async () => {
  // For P = f/10 each mass is an integer divided by 10^n. Form the
  // cumulative counts directly. A step is at least 10^-12 here, so we
  // can probe either side at 10^-14 without crossing another step.
  const decimal = n => "0." + String(n).padStart(14, "0");
  let comparisons = 0;
  for (let n = 1; n <= 12; n++) for (let f = 1; f <= 9; f++) {
    let choose = 1n, cumulative = 0n;
    const values = [], expected = [];
    for (let k = 0; k < n; k++) {
      cumulative += choose * BigInt(f) ** BigInt(k) * BigInt(10 - f) ** BigInt(n - k);
      choose = choose * BigInt(n - k) / BigInt(k + 1);
      const mark = cumulative * 10n ** BigInt(14 - n);
      values.push(decimal(mark - 1n), decimal(mark), decimal(mark + 1n));
      expected.push(String(k), String(k), String(k + 1));
    }
    const source = "InvBinomialCD({" + values.join(",") + "}," + n + ",0." + f + ")";
    const { expression, outputs } = await reduce(source);
    assert.deepEqual(outputs.xInv, expected, source);
    assert.deepEqual(answers(expression), expected, source);
    comparisons += expected.length;
  }
  assert.equal(comparisons, 2106);
});

test("each inverse uses the tail that the guide gives it", { skip }, async () => {
  // Guide examples again, one for each direction, next to the other tail.
  const ask1 = async line => answers((await reduce(line)).expression)[0];
  assert.ok(Math.abs(await ask1("InvTCD(0.25,1)") - 1) < 1e-14);
  assert.ok(Math.abs(Number(await ask1("InvTCD(0.75,1)")) + 1) < 1e-14);
  assert.ok(await ask1("InvChiCD(0.05,3)") > 7.8 && await ask1("InvChiCD(0.95,3)") < 0.36);
  assert.ok(await ask1("InvFCD(0.05,3,20)") > 3.09 && await ask1("InvFCD(0.95,3,20)") < 0.12);
  assert.equal(await ask1("InvPoissonCD(0.05,12.5)"), "7");
  assert.equal(await ask1("InvPoissonCD(0.95,12.5)"), "19");
  assert.ok(await ask1("InvNormCD(0.05)") < 0 && await ask1("InvNormCD(1,0.05)") > 0);
  // The tail as a number, a letter or a calculated number means the same.
  for (const [number, letter] of [["-1", "L"], ["0", "C"], ["1", "R"]])
    for (const same of ['"' + letter + '"', "”" + letter + "”", "“" + letter.toLowerCase() + "”", number + "+0"])
      assert.equal(await ask1("InvNormCD(" + same + ",0.2,35,2)"), await ask1("InvNormCD(" + number + ",0.2,35,2)"), same);
});

test("the number of arguments decides what each one means", { skip }, async () => {
  const request = async line => { await reduce(line); return asked[0]; };
  const normal = { kind: "normal", mean: "0", sigma: "1" };
  assert.deepEqual(await request("NormCD(-1,1)"), { action: "distribution", family: normal, query: { kind: "interval", lo: "-1", hi: "1" } });
  assert.deepEqual((await request("InvNormCD(0.7,35,2)")).query, { kind: "inverse", p: 0.7 });
  assert.deepEqual((await request("InvNormCD(1,0.7)")).query, { kind: "inverseSurvival", p: 0.7 });
  assert.deepEqual((await request("InvNormCD(0,0.7,35,2)")), { action: "distribution",
    family: { kind: "normal", mean: 35, sigma: 2 }, query: { kind: "invNormCenter", area: 0.7 } });
  assert.deepEqual((await request("FCD(0,1,2,7)")).family, { kind: "f", df1: 2, df2: 7 });
  assert.deepEqual(await request("BinomialPD(3,5,0.5)"), { action: "distribution",
    family: { kind: "binomial", n: 5, p: 0.5 }, query: { kind: "density", x: 3 } });
  // An omitted Lower is 0.
  for (const line of ["BinomialCD(5,10,0.5)", "PoissonCD(5,1.2)", "GeoCD(5,0.8)", "HypergeoCD(5,6,10,20)"])
    assert.deepEqual((await request(line)).query, { kind: "interval", lo: 0, hi: 5 }, line);
  assert.deepEqual((await request("HypergeoCD(1,2,5,10,20)")), { action: "distribution",
    family: { kind: "hypergeometric", draws: 5, successes: 10, population: 20 }, query: { kind: "interval", lo: 1, hi: 2 } });
});

test("the wrong number of arguments shows the right form", { skip }, async () => {
  for (const [name, { forms, use }] of Object.entries(DISTRIBUTION_FUNCTIONS)) {
    const counts = new Set(forms.map(form => form.length));
    for (let n = 0; n <= 6; n++) if (!counts.has(n))
      await refused(name + "(" + Array(n).fill("1").join(",") + ")", "sci.callUse", { syntax: use });
    await refused(name + "(1,)", "sci.callUse", { syntax: use });
  }
  // The guide writes [x,] and [[Lower,]Upper,] for these two and never says
  // what comes back without them, so the shorter call is refused.
  await refused("BinomialPD(5,0.5)", "sci.callUse", { syntax: "BinomialPD(x,n,P)" });
  await refused("BinomialCD(5,0.5)", "sci.callUse", { syntax: "BinomialCD([Lower,]Upper,n,P)" });
});

test("values outside a function's range are refused", { skip }, async () => {
  const range = (min, max) => ({ min: String(min), max: String(max) });
  for (const line of ["NormCD(1,-1)", "tCD(1,-1,3)", "ChiCD(2,1,3)", "FCD(2,1,3,4)", "BinomialCD(5,4,10,0.5)", "PoissonCD(3,2,1)",
    "GeoCD(3,2,0.5)", "HypergeoCD(3,2,5,10,20)", "BinomialCD(-1,10,0.5)", "NormCD(1.00000000000000000002,1.00000000000000000001,1,1E-20)"])
    await refused(line, "sci.callOrder");
  await refused("tCD(1,1.00000000000000000001,3)", "sci.spreadLimit");
  for (const line of ["NormPD(1,0,0)", "NormCD(0,1,0,-1)", "InvNormCD(0.5,0,0)"]) await refused(line, "sci.positiveSigma");
  for (const [line, name, max] of [["tPD(1,0)", "df", 2000000], ["tCD(0,1,-2)", "df", 2000000], ["InvTCD(0.5,3E6)", "df", 2000000],
    ["ChiPD(1,0)", "df", 1000000], ["ChiPD(1000000,1000001)", "df", 1000000], ["ChiCD(0,1,1E16)", "df", 9999999999999998], ["FPD(1,0,3)", "n:df", 2000000],
    ["FPD(1,3,0)", "d:df", 2000000], ["PoissonPD(1,0)", "λ", 100000], ["PoissonCD(1,-1)", "λ", 100000],
    ["PoissonPD(1,1E6)", "λ", 100000], ["GeoPD(1,0)", "P", 1], ["GeoPD(1,1.5)", "P", 1]])
    await refused(line, "sci.callPositive", { name, max: String(max) });
  for (const line of ["InvNormCD(1.5)", "InvNormCD(-0.1)", "InvTCD(2,3)", "InvBinomialCD(1.1,5,0.5)", "BinomialPD(1,5,1.2)", "BinomialPD(1,5,-0.2)",
    "InvTCD(0.99999999999999999999,3)"])
    await refused(line, "sci.probabilityRange");
  for (const line of ["BinomialPD(1,2.5,0.5)", "BinomialPD(1,-2,0.5)", "BinomialPD(1,100001,0.5)", "HypergeoPD(1,2,3.5,20)", "HypergeoPD(1,2,3,200000)"])
    await refused(line, "sci.integerRange", range(0, 100000));
  await refused("HypergeoPD(1,201,300,1000)", "sci.integerRange", range(0, 200));
  await refused("HypergeoPD(1,5,30,20)", "sci.callSizes");
  await refused("HypergeoPD(1,25,10,20)", "sci.callSizes");
  // 2.00000000000000000001 is not the outcome 2.
  await refused("BinomialPD(2.00000000000000000001,5,0.5)", "sci.integerRange", range(0, 1000000000));
  for (const line of ["InvNormCD(2,0.5)", "InvNormCD(0.5,0.7)", 'InvNormCD({1,0},0.7)']) await refused(line, "sci.callTail");
  // Unbounded answers have no number. The guide prints 0 for ChiPD(0,1), but
  // that density grows without end near 0.
  for (const line of ["InvNormCD(0)", "InvNormCD(1)", "InvTCD(0,5)", "InvTCD(1,5)", "InvChiCD(0,3)", "InvFCD(0,3,4)", "InvPoissonCD(1,2)", "InvGeoCD(1,0.5)",
    "ChiPD(0,1)", "FPD(0,1,2)", "InvNormCD(0,1)", 'InvNormCD("C",1,35,2)'])
    await refused(line, "sci.callInfinite");
  await refused("ChiPD({0,1},1)", "sci.listEntryError", { n: "1", reason: t("sci.callInfinite") });
  await refused("InvNormCD(0,{0.5,1})", "sci.listEntryError", { n: "2", reason: t("sci.callInfinite") });
  // Past the ends of a 64-bit number the engine's search stops at a number
  // that is not the answer. InvFCD(1E-4,0.01,0.01) is about 1.8E860.
  for (const line of ["InvFCD(1E-4,0.01,0.01)", "InvFCD(0.9999,0.01,0.01)", "InvChiCD(0.99999,0.01)"]) await refused(line, "sci.spreadLimit");
  await assert.rejects(reduce("NormCD(500,501)"), error => error.message.startsWith(t("sci.distBound")));
  await refused("NormCD(-1,1", "sci.closeGroup");
  await refused("NormCD(-1,1]", "sci.invalid");
  // Ran#5 is a seed and Ran#(5) five numbers. A worked-out one is neither.
  await refused("Ran#InvBinomialCD(0.6,10,0.5)", "sci.invalid");
  await refused(Array(17).fill("NormPD(0)").join("+"), "sci.shortSteps");
  assert.equal((await reduce(Array(16).fill("NormPD(0)").join("+"))).expression.split("+").length, 16);
  await refused("NormPD(1E400)", "error.invalidNumber");
});

test("the ends of the range that do have an answer give it", { skip }, async () => {
  const pairs = [["InvNormCD(0,0,35,2)", "35"], ["InvChiCD(1,3)", "0"], ["InvFCD(1,3,4)", "0"], ["InvBinomialCD(0,5,0.5)", "0"],
    ["InvBinomialCD(1,5,0.5)", "5"], ["InvGeoCD(0,0.5)", "1"], ["InvPoissonCD(0,2)", "0"], ["InvHypergeoCD(1,5,10,20)", "5"],
    ["BinomialCD(0,0,0,0.5)", "1"], ["GeoCD(0,0.5)", "0"], ["NormCD(-1E99,1E99)", "1"], ["FCD(0,1E99,3,4)", "1"]];
  for (const [line, answer] of pairs) assert.equal(answers((await reduce(line)).expression)[0], answer, line);
});

test("lists pair up entry by entry, or are refused", { skip }, async () => {
  const names = { names: "Lower, Upper" };
  for (const line of ["NormCD({-1,-2},{1,2,3})", "NormCD({-1,-2},1)", "NormCD(-1,{1,2})", "tCD({0},1,3)", "BinomialCD({1,2},{3},9,0.5)",
    "NormCD(-1,1,{0,1},1)"]) await refused(line, "sci.callLists", names);
  await refused("NormPD({1,2},{0,0},1)", "sci.callLists", { names: "x" });
  await refused("InvBinomialCD(0.5,{5,6},0.5)", "sci.callLists", { names: "p" });
  await refused("NormPD({})", "sci.listEmpty");
  // BinomialCD(Upper,n,P) leaves only Upper to vary.
  assert.deepEqual(answers((await reduce("BinomialCD({0,2},2,0.5)")).expression), ["0.25", "1"]);
  assert.equal((await reduce("NormPD({0})")).expression, "{0.3989422804014327}");
  await refused("NormCD({0,2},{1,1})", "sci.listEntryError", { n: "2", reason: t("sci.callOrder") });
  await refused("InvNormCD({0.5,1.5})", "sci.listEntryError", { n: "2", reason: t("sci.probabilityRange") });
  await refused("InvTCD({0.5,0.2,0},4)", "sci.listEntryError", { n: "3", reason: t("sci.callInfinite") });
  // 999 entries go to the engine in parts and come back in order.
  const xs = Array.from({ length: 999 }, (_, i) => String(i));
  const { expression } = await reduce("BinomialPD({" + xs + "},999,0.5)");
  const all = answers(expression).map(Number);
  assert.equal(asked.length, 3);
  assert.equal(all.length, 999);
  // C(999,499)/2^999, the largest of them (mpmath).
  assert.ok(all.every(v => v <= all[499]) && Math.abs(all[499] / 0.02522501817836080191 - 1) < 1e-9);
});

test("a call is replaced by its answer and the rest of the line stays", { skip }, async () => {
  const half = "(0.5)";
  for (const [line, reduced] of [["1-NormCD(-1E99,0)", "1-" + half], ["2NormCD(0,1E99)^2", "2" + half + "^2"], ["normcd (0 , 1E99)", half],
    ["NORMCD(0,1E99)/NormCD(-1E99,0)", half + "/" + half], ["InvNormCD(NormCD(-1E99,0),35,2)", "(35)"],
    ["BinomialPD(InvBinomialCD(0.6,10,0.5),10,0.5)", "(0.24609375)"], ["NormCD(A-3،1E99)", half], ["NormCD((2-2)*1,1E99)", half],
    ["3*BinomialPD({0,1},1,0.5)", "3*{0.5,0.5}"], ["Seq(x,x,1,InvBinomialCD(0.6,10,0.5))", "Seq(x,x,1,5)"],
    // A whole argument stays a bare number, as Seq, SolveN, Factor and RanSamp# want it.
    ["RanSamp#(List 1,InvBinomialCD(0.6,10,0.5),0)", "RanSamp#(List 1,5,0)"], ["(InvNormCD(0.5,-35,2))^2", "(-35)^2"],
    ["2(GeoCD(0,0.5)+1)", "2((0)+1)"], ["Seq(x、x、1、InvBinomialCD(0.6、10、0.5)、1)", "Seq(x、x、1、5、1)"], ["NormCD(0,1E99)3", half + "3"]])
    assert.equal((await reduce(line)).expression, reduced, line);
  for (const text of ["NormPD", "2*normalPdf(0,0,1)", "Norm(1)", "MyNormPD(1)", "NormPD2(1)", '"NormPD(1)"', "tP(3)", "P(3)"])
    assert.equal(hasDistributionCall(text), false, text);
  // Only the engine's own answer keeps its label. A calculation around it is approximate.
  const label = async line => { const { method, exactness, arithmeticTier } = await reduce(line); return [method, exactness, arithmeticTier]; };
  const { result } = call("calc.stats", { action: "distribution", family: { kind: "binomial", n: 10, p: 0.5 }, query: { kind: "inverse", p: 0.6 } });
  assert.deepEqual(await label(" InvBinomialCD(0.6,10,0.5) "), [result.method, result.exactness, result.arithmeticTier]);
  assert.deepEqual(await label("InvBinomialCD(0.6,10,0.5)+1"), ["distributionExpression", "approximate", "mixed"]);
  assert.deepEqual(await label("1+InvBinomialCD(0.6,10,0.5)"), ["distributionExpression", "approximate", "mixed"]);
  assert.equal((await label("NormCD(-1,1)"))[1], "approximate");
});

test("a formula that repeats for x can't hold a distribution", { skip }, async () => {
  for (const [line, name, outer] of [["integral(NormPD(x),-1,1)", "NormPD", "integral"], ["Seq(BinomialPD(X,5,0.5),X,0,5,1)", "BinomialPD", "Seq"],
    ["SolveN(NormCD(0,x)-0.3,0,2)", "NormCD", "SolveN"], ["sum(2*PoissonPD(x,2),0,5)", "PoissonPD", "sum"],
    ["product(GeoPD(x,0.5),1,3)", "GeoPD", "product"], ["secondDerivative(NormPD(x),0)", "NormPD", "secondDerivative"], ["derivative(tPD(x,3),0)", "tPD", "derivative"],
    ["solve(NormCD(0,x)-0.3,0)", "NormCD", "solve"], ["Seq((1+GeoPD(x,0.5)),x,1,3,1)", "GeoPD", "Seq"]])
    await refused(line, "sci.callInside", { name, outer });
});

test("a complex answer never counts as 0", { skip }, async () => {
  await refused("NormCD(0,Ans)", "sci.callReal", { name: "NormCD" }, { complexAns: true });
  await refused("normcd(0,ans)", "sci.callReal", { name: "NormCD" }, { complexAns: true });
  assert.equal((await reduce("NormPD(0)+0*List Ans", { complexAns: true })).expression, "(0.3989422804014327)+0*List Ans");
});

function checkInverse(family, kind, p, pairs, tolerance = 5e-14) {
  const query = kind === "invNormCenter" ? { kind, area: p } : { kind, p };
  const response = call("calc.stats", { action: "distribution", family, query });
  const label = JSON.stringify(family) + " " + kind + " p=" + p;
  assert.equal(response.ok, "true", label);
  for (const [key, expected] of Object.entries(pairs)) {
    const got = response.result[key];
    assert(Number.isFinite(got) && Math.abs(got - expected) <= tolerance * Math.abs(expected),
      label + " " + key + ": " + got + " instead of " + expected);
  }
}

test("normal inverse limits preserve small offsets at the median and across method changes", { skip }, () => {
  const family = { kind: "normal", mean: 0, sigma: 1 };
  let count = 0;
  for (const [p, left, width] of normalInverse.rows) {
    const verify = (kind, pairs) => {
      checkInverse(family, kind, p, pairs);
      count++;
    };
    if (left !== null) {
      verify("inverse", { value: left });
      verify("inverseSurvival", { value: -left });
    }
    verify("invNormCenter", { low: -width, high: width, zLow: -width, zUp: width });
    verify("inverseCenter", { lower: -width, upper: width });
  }
  assert.equal(count, 620);
});

test("the smallest binary64 probability keeps its tail and scaled Normal limits", { skip }, async () => {
  const p = Number.MIN_VALUE, family = { kind: "normal", mean: 0, sigma: 1 };
  // 435-digit mpmath results for the exact binary64 input.
  const right = 38.467405617144344, high = 6.192194586947474e-224;
  checkInverse(family, "inverse", p, { value: -right });
  checkInverse(family, "inverseSurvival", p, { value: right });
  checkInverse({ ...family, sigma: 1e100 }, "invNormCenter", p, { low: -high, high, zLow: -p, zUp: p });
  const { outputs } = await reduce("InvNormCD(0,5e-324,0,1e100)");
  assert(Math.abs(Number(outputs.x1InvN) / high + 1) < 1e-14);
  assert(Math.abs(Number(outputs.x2InvN) / high - 1) < 1e-14);
  await refused("InvNormCD(0,5e-324,1,1)", "sci.spreadLimit");
});

test("Normal limits keep their signs when the location nearly cancels the offset", { skip }, async () => {
  assert.equal(normalInverse.cancellation.length, 27);
  for (const [center, p, sigma, mean, expected] of normalInverse.cancellation) {
    const family = { kind: "normal", mean, sigma };
    const reflected = { ...family, mean: -mean };
    if (center) {
      checkInverse(family, "invNormCenter", p, { high: expected }, 1e-12);
      checkInverse(reflected, "inverseCenter", p, { lower: -expected }, 1e-12);
    } else {
      checkInverse(family, "inverse", p, { value: expected }, 1e-12);
      checkInverse(reflected, "inverseSurvival", p, { value: -expected }, 1e-12);
    }
  }
  const { outputs } = await reduce("InvNormCD(0.75,-0.6744897501960817,1)");
  assert(Math.abs(Number(outputs.x1InvN) / 3.7755511355050287e-17 - 1) < 1e-12);
  await refused("InvNormCD(0.75,-5700961239283008,8452257780975433)", "sci.spreadLimit");
});

test("Normal cancellation keeps a single subnormal step at the final scale", { skip }, () => {
  const u = Number.MIN_VALUE, sigma = 2845518689969679 * u;
  for (const [kind, sign] of [["inverse", 1], ["inverseSurvival", -1]]) {
    const mean = -sign * 1919273190375930 * u;
    const family = { kind: "normal", mean, sigma };
    checkInverse(family, kind, 0.75, { value: sign * u });
    const response = call("calc.stats", { action: "distribution",
      family: { ...family, mean: mean - sign * u }, query: { kind, p: 0.75 } });
    assert.equal(response.error?.code, "precision_loss");
  }
});

test("Student t preserves small central areas and both sides of the median", { skip }, async () => {
  let count = 0;
  for (const [df, p, left, width] of studentInverse.rows) {
    const family = { kind: "studentT", df };
    const verify = (kind, pairs) => {
      checkInverse(family, kind, p, pairs);
      count++;
    };
    if (left !== null) {
      verify("inverse", { value: left });
      verify("inverseSurvival", { value: -left });
    }
    verify("inverseCenter", { lower: -width, upper: width });
  }
  assert.equal(count, 227);
  const { outputs } = await reduce("InvTCD({0.49999999999999994,0.5,0.5000000000000001},1)");
  for (const [i, want] of [Math.PI * 2 ** -54, 0, -Math.PI * 2 ** -53].entries())
    assert(Math.abs(Number(outputs.xInv[i]) - want) <= 1e-14 * Math.abs(want));
  await refused("InvTCD(0.49999999999999994,1e-20)", "sci.spreadLimit");
});

test("a positive interval cannot publish the mean as an endpoint", { skip }, async () => {
  for (const line of [
    "InvNormCD(0,0.95,1e20,1)", "InvNormCD(0,1e-20,8,2)", "InvNormCD(0,0.5,9007199254740992,1)",
    "InvNormCD(0.975,1e20,1)", 'InvNormCD("R",0.975,1e20,1)', "InvNormCD(0,{0.95,1e-20},8,2)",
  ]) await refused(line, "sci.spreadLimit");
  assert.deepEqual((await reduce("InvNormCD(0,0,8,2)")).outputs, { x1InvN: "8", x2InvN: "8" });
  assert.deepEqual((await reduce("InvNormCD(0.5,8,2)")).outputs, { x1InvN: "8", x2InvN: null });
  const { outputs } = await reduce("InvNormCD(0,1e-20,0,2)");
  assert(Math.abs(Number(outputs.x1InvN) + 2.506628274631e-20) < 2e-34);
  assert(Math.abs(Number(outputs.x2InvN) - 2.506628274631e-20) < 2e-34);
});

test("the guide's second solution for whole-number answers is told", { skip }, async () => {
  // Guide page 287. P(X ≤ 50) = 0.5398 and P(X ≤ 49) = 0.4602 for n = 100, P = 0.5.
  const near = (p, x) => t("sci.callNear", { p, x });
  const notes = async line => (await reduce(line)).notes;
  assert.deepEqual(await notes("InvBinomialCD(0.54,100,0.5)"), [near("0.53", "50")]);
  assert.deepEqual(await notes("InvBinomialCD(0.541,100,0.5)"), []);
  for (const line of ["InvBinomialCD(0.6,10,0.5)", "InvGeoCD(0.96,0.8)", "InvPoissonCD(0.1,40)", "InvBinomialCD(1,9,0.5)", "InvBinomialCD(0,9,0.5)",
    "InvTCD(0.6,3)", "InvNormCD(0.6)"]) assert.deepEqual(await notes(line), [], line);
  assert.deepEqual(await notes("InvBinomialCD({0.6,0.54},100,0.5)"),
    [t("sci.listEntryError", { n: "1", reason: near("0.5", "50") }), t("sci.listEntryError", { n: "2", reason: near("0.53", "50") })]);
});

test("very small answers keep their exponent", { skip }, async () => {
  // P(40 ≤ Z ≤ 41) = 3.65589354091525...e-350 (mpmath).
  const { expression, outputs, notes } = await reduce("NormCD(40,41)");
  assert.match(expression, /^\(3\.6558935409\d*e-350\)$/);
  assert.equal("(" + outputs.p + ")", expression);
  assert.equal(notes.length, 1);
});

test("the result variables follow the guide", { skip }, async () => {
  const outputs = async line => (await reduce(line)).outputs;
  assert.deepEqual(await outputs("NormPD(0)"), { p: "0.3989422804014327" });
  assert.deepEqual(await outputs("NormCD(33,39,35,2)"), { p: "0.8185946141203637", zLow: "-1", zUp: "2" });
  const { p: areas, ...bounds } = await outputs("NormCD({-1,0},{0,1})");
  assert.ok(areas.length === 2 && areas.every(area => Math.abs(area - 0.3413447460685429486) < 1e-15));
  assert.deepEqual(bounds, { zLow: ["-1", "0"], zUp: ["0", "1"] });
  const { p, ...t1 } = await outputs("tCD(0,1,1)");
  assert.ok(Math.abs(p - 0.25) < 1e-15);
  assert.deepEqual(t1, { tLow: "0", tUp: "1" });
  assert.deepEqual(Object.keys(await outputs("ChiCD(0,1,1)")), ["p"]);
  assert.deepEqual(await outputs("InvNormCD(0.5,35,2)"), { x1InvN: "35", x2InvN: null });
  assert.deepEqual(await outputs("InvNormCD(0,0,35,2)"), { x1InvN: "35", x2InvN: "35" });
  assert.deepEqual(await outputs("InvGeoCD(0.96,0.8)"), { xInv: "2" });
  assert.deepEqual(await outputs("InvPoissonCD({0.58,0.75},1.2)"), { xInv: ["1", "2"] });
  // The last call on a line is the one that is remembered.
  assert.deepEqual(await outputs("InvPoissonCD(0.75,1.2)+InvPoissonCD(0.58,1.2)"), { xInv: "1" });
});

test("the catalog keeps its first entries and adds one group for each distribution", () => {
  const old = ["normalPdf(0,0,1)", "normalCdf(0,0,1)"];
  const menu = distributionMenu([...old, ...DISTRIBUTION_TEMPLATES], token => ({ label: token }));
  assert.deepEqual(menu.map(item => item.label), [...old, "NormPD · NormCD · InvNormCD", "tPD · tCD · InvTCD", "ChiPD · ChiCD · InvChiCD",
    "FPD · FCD · InvFCD", "BinomialPD · BinomialCD · InvBinomialCD", "PoissonPD · PoissonCD · InvPoissonCD", "GeoPD · GeoCD · InvGeoCD",
    "HypergeoPD · HypergeoCD · InvHypergeoCD"]);
  assert.deepEqual(menu[8].items.map(item => item.label), ["GeoPD(□,□)", "GeoCD(□,□)", "InvGeoCD(□,□)"]);
  assert.equal(DISTRIBUTION_TEMPLATES.length, 24);
  for (const template of DISTRIBUTION_TEMPLATES) assert.ok(hasDistributionCall(template), template);
});

test("points and the mean keep all 34 digits", { skip }, async () => {
  // 1E20+1 and 1E20 are the same 64-bit number. The area is P(0 < Z < 1).
  const area = Number(answers((await reduce("NormCD(100000000000000000000,100000000000000000001,100000000000000000000,1)")).expression)[0]);
  assert.ok(Math.abs(area / 0.3413447460685429486 - 1) < 1e-14);
  const height = Number(answers((await reduce("NormPD(100000000000000000001,100000000000000000000,1.0000000000000000001)")).expression)[0]);
  assert.ok(Math.abs(height / 0.2419707245191433498 - 1) < 1e-14);
  // An exponent inside an argument is a number and not the letter E.
  assert.equal(answers((await reduce("NormCD(-1.5E1,2E-1*0)")).expression)[0], "0.5");
});

test("the manual's examples show what the functions answer", { skip }, async () => {
  const tokens = SCIENTIFIC_CATALOG.find(([name]) => name === "sci.distribution")[1];
  assert.deepEqual(tokens.slice(4), DISTRIBUTION_TEMPLATES);
  for (const token of DISTRIBUTION_TEMPLATES) {
    const [line, shown] = functionExamples[token];
    assert.equal(line.slice(0, line.indexOf("(")), token.slice(0, token.indexOf("(")));
    const { expression, outputs } = await reduce(line);
    const values = [...answers(expression), ...(shown.includes("x2InvN") ? [outputs.x2InvN] : [])];
    const digits = shown.replace("x2InvN", "").match(/-?\d+(\.\d+)?/g);
    assert.equal(values.length, digits.length, line);
    for (const [i, text] of digits.entries())
      assert.equal(Number(Number(values[i]).toPrecision(text.replace(/^-?0*\.?0*/, "").replace(".", "").length)), Number(text), line);
  }
});

// A small sheet: each row is [what it writes, the names it reads]. "outside"
// is what the Distribution screen or History set after that row.
function sheet(...rows) {
  const live = {}, saved = [];
  for (const [outputs, ...reads] of rows) {
    if (outputs?.outside) { set(live, outputs.outside); distributionOutside(saved, outputs.outside); continue; }
    const row = { source: reads.join("+"), bindings: Object.fromEntries(reads.map(name => [name, live[name]])), outputs };
    const replay = distributionReplay(saved, null, live);
    replay.advance(row, saved.length);
    replay.commit(live);
    row.again = outputs;
    saved.push(row);
  }
  return { live, saved };
}
const outside = values => [{ outside: values }];
function set(live, values) {
  for (const [name, value] of Object.entries(values)) if (value === null) delete live[name]; else live[name] = value;
}
// Correct a line, replay the ones after it, and keep the new sheet.
function correct(s, at, outputs, source = s.saved[at].source) {
  const { live, saved } = s;
  const replay = distributionReplay(saved, at, live);
  const read = [], rows = [{ source, bindings: saved[at].bindings, outputs, again: outputs }];
  replay.advance(rows[0], at);
  for (let i = at + 1; i < saved.length; i++) {
    const row = { ...saved[i], written: undefined, bindings: replay.reading(saved[i], i).bindings, outputs: saved[i].again };
    delete row.written;
    read.push(row.bindings);
    replay.advance(row, i);
    rows.push(row);
  }
  replay.commit(live);
  saved.splice(at, saved.length, ...rows);
  return read;
}
const conflict = { message: t("sci.replayConflict") };

test("correcting a line also corrects what later lines took from it", () => {
  let s = sheet([{ p: "0.6" }], [undefined, "p"], [{ xInv: "4" }], [undefined, "p", "xInv"]);
  assert.deepEqual(s.saved[0].written, { p: "0.6" });
  assert.equal(Object.hasOwn(s.saved[0], "outputs"), false, "a row keeps the marks and not the lists");
  assert.deepEqual(correct(s, 0, { p: "0.9" }), [{ p: "0.9" }, {}, { p: "0.9", xInv: "4" }]);
  assert.deepEqual(s.live, { p: "0.9", xInv: "4" });
  // And once more, from the corrected sheet.
  assert.deepEqual(correct(s, 0, { p: "0.2" }), [{ p: "0.2" }, {}, { p: "0.2", xInv: "4" }]);
  // Lists are remembered by a short mark and passed on whole.
  s = sheet([{ p: ["0.1", "0.2"] }], [undefined, "p"]);
  assert.match(s.saved[0].written.p, /^\{2:\w+\}$/);
  assert.notEqual(s.saved[0].written.p, sheet([{ p: ["0.1", "0.3"] }]).saved[0].written.p);
  assert.deepEqual(correct(s, 0, { p: ["0.3", "0.4"] }), [{ p: ["0.3", "0.4"] }]);
  assert.deepEqual(s.live.p, ["0.3", "0.4"]);
  // A line that starts to write p now feeds the lines after it.
  s = sheet([{ p: "0.6" }], [undefined], [undefined, "p"]);
  assert.deepEqual(correct(s, 1, { p: "0.7" }), [{ p: "0.7" }]);
  // A later writer still wins, also when both wrote the same value.
  for (const second of ["0.5", "0.6"]) {
    s = sheet([{ p: "0.6" }], [undefined, "p"], [{ p: second }], [undefined, "p"]);
    assert.deepEqual(correct(s, 0, { p: "0.7" }), [{ p: "0.7" }, {}, { p: second }]);
    assert.equal(s.live.p, second);
  }
});

test("a line that stops writing p gives way to the writer before it", () => {
  const s = sheet([{ p: "0.6" }], [{ p: "0.5" }], [undefined, "p"]);
  assert.deepEqual(correct(s, 1, undefined), [{ p: "0.6" }]);
  assert.equal(s.live.p, "0.6");
  // A list can't come back from its mark. Its reader is refused, and with no
  // reader p is empty.
  assert.throws(() => correct(sheet([{ p: ["0.1", "0.2"] }], [{ p: "0.5" }], [undefined, "p"]), 1, undefined), conflict);
  const list = sheet([{ p: ["0.1", "0.2"] }], [{ p: "0.5" }]);
  correct(list, 1, undefined);
  assert.deepEqual(list.live, {});
  // The same holds when nothing older is known.
  assert.throws(() => correct(sheet([{ p: "0.6" }], [undefined, "p"]), 0, undefined), conflict);
  const alone = sheet([{ p: "0.6" }], [undefined]);
  correct(alone, 0, undefined);
  assert.deepEqual(alone.live, {});
  // A new answer without a second value empties the old one.
  const pair = sheet([{ x1InvN: "1", x2InvN: "2" }], [undefined, "x2InvN"]);
  assert.deepEqual(correct(pair, 0, { x1InvN: "1", x2InvN: null }), [{}]);
  assert.deepEqual(pair.live, { x1InvN: "1" });
});

test("values from outside the sheet keep their place in the order", () => {
  // Set after the first line: that line's correction changes neither.
  let s = sheet([{ p: "0.6" }], outside({ p: "0.123" }), [undefined, "p"]);
  assert.deepEqual(correct(s, 0, { p: "0.7" }), [{ p: "0.123" }]);
  assert.equal(s.live.p, "0.123");
  assert.deepEqual(s.saved[0].outside, { p: "0.123" }, "the corrected line still knows what came after it");
  // The same value as the line's own is still a later choice.
  s = sheet([{ p: "0.6" }], outside({ p: "0.6" }));
  correct(s, 0, { p: "0.7" });
  assert.equal(s.live.p, "0.6");
  // Set before a line that starts to write p: the line wins from there on.
  s = sheet([undefined], outside({ p: "0.123" }), [undefined], [undefined, "p"]);
  assert.deepEqual(correct(s, 1, { p: "0.7" }), [{ p: "0.7" }]);
  assert.equal(s.live.p, "0.7");
  // And when that line stops writing p, the value from outside is back.
  assert.deepEqual(correct(s, 1, undefined), [{ p: "0.123" }]);
  assert.equal(s.live.p, "0.123");
  // A value older than the whole sheet, or than the rows still kept.
  s = { live: { p: "0.123" }, saved: [{ source: "1", bindings: {} }, { source: "p", bindings: { p: "0.123" } }] };
  assert.deepEqual(correct(s, 0, { p: "0.7" }), [{ p: "0.7" }]);
  assert.equal(s.live.p, "0.7");
  // The screen can empty a name as well.
  s = sheet([{ x1InvN: "1", x2InvN: "2" }], outside({ x1InvN: "3", x2InvN: null }));
  correct(s, 0, { x1InvN: "8", x2InvN: "9" });
  assert.deepEqual(s.live, { x1InvN: "3" });
  // Other names are not this module's.
  const rows = [{}];
  distributionOutside(rows, { R2: "1" });
  distributionOutside([], { p: "1" });
  assert.deepEqual(rows, [{}]);
});

test("a name counts only where the line itself uses it", () => {
  // The first line read p once and was then corrected to one that doesn't.
  const s = sheet([{ p: "0.6" }], [undefined, "p"], [undefined]);
  correct(s, 1, undefined, "1+1");
  assert.deepEqual(correct(s, 0, undefined), [{ p: "0.6" }, {}]);
  assert.deepEqual(s.live, {});
  // So its old p is no longer good when the line asks for p again.
  const row = { source: "1+1", bindings: { A: "3", p: "0.6" } };
  const replay = distributionReplay([row], 0, {});
  assert.deepEqual(replay.kept(row, "p+A"), { A: "3" });
  assert.deepEqual(replay.kept({ source: "p+A", bindings: { A: "3", p: "0.6", zUp: "1" } }, "2p"), { A: "3", p: "0.6" });
});

test("a corrected line never reads a value from a later line", () => {
  const { live, saved } = sheet([{ p: "0.6" }], [undefined], [{ p: "0.9" }]);
  assert.equal(distributionReplay(saved, 1, live).values().p, "0.6");
  assert.equal(distributionReplay(saved, 0, live).values().p, undefined);
  assert.equal(distributionReplay(saved, null, live).values().p, "0.9");
  distributionOutside(saved, { p: "0.123" });
  assert.equal(distributionReplay(saved, 1, { p: "0.123" }).values().p, "0.123");
  delete saved[2].outside;
  // A damaged session can't put anything but a number there.
  saved[0].written = { p: "2+2" };
  assert.equal(distributionReplay(saved, 1, live).values().p, undefined);
  saved[0].written = "p";
  assert.equal(distributionReplay(saved, 1, live).values().p, undefined);
  saved[2].outside = [];
  assert.equal(distributionReplay(saved, null, live).values().p, "0.9");
});

test("long columns keep one answer and both inverse limits in bounded history", () => {
  const low = Array.from({ length: 999 }, (_, i) => String(-Math.PI * (i + 1)));
  const high = low.map(n => n.slice(1));
  const history = { inputs: {}, result: "{" + low.join(", ") + "}" };
  saveDistributionHistory(history, { x1InvN: low, x2InvN: high });
  assert.deepEqual(history.inputs.distributionOutputs, { x1InvN: "$result", x2InvN: high });
  assert.ok(Buffer.byteLength(JSON.stringify(history)) <= 48 * 1024);
  saveDistributionHistory(history, { p: low, zLow: high, zUp: high });
  assert.deepEqual(history.inputs.distributionOutputs, { p: "$result", zLow: null, zUp: null });
  assert.ok(Buffer.byteLength(JSON.stringify(history)) <= 48 * 1024);
});

test("restored worksheet marks only describe distribution results", () => {
  const session = {
    app: "calculate", tab: "worksheet",
    calculator: { expression: "5", ans: "5", canonical: "5", exact: null, evaluated: true, start: 0, end: 0 },
    options: { angleUnit: "deg", graphAngle: "deg", numberFormat: "NORM", complexMode: "real", resultFormat: "exact" },
    lastTabs: {}, symbols: {}, graph: {}, forms: {},
  };
  const row = { source: "5", value: "5", prior: "0", seed: 1, nextSeed: 1, display: "5", special: "", unit: "deg", bindings: {}, exact: null };
  const check = patch => isInstrumentSessionDocument({ ...session, worksheet: [{ ...row, ...patch }] });
  assert(check({}));
  // Loading a previous build's worksheet must accept the recorded answer.
  // Only an explicit recalculation should replace it with the refined one.
  const previous = "-1.1102230246251565e-16";
  assert(check({ source: "InvNormCD(0.75,-0.6744897501960817,1)", value: previous, display: previous,
    written: { x1InvN: previous, x2InvN: "" } }));
  const { written } = sheet([{ p: ["0.01", "0.02"], x1InvN: "3.25", x2InvN: null }]).saved[0];
  assert(check({ written, outside: written }));
  for (const bad of [null, [], { p: ["5"] }, { tLow: null }, { q: "1" }, { xInv: "5i" }, { p: "{1000:abc}" }]) {
    assert.equal(check({ written: bad }), false);
    assert.equal(check({ outside: bad }), false);
  }
});

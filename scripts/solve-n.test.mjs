// SolveN against the built engine, without a browser. Expected roots come from
// how each equation was made, or from mpmath 1.2.1 at 60 digits, never from PCT.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { solveN, solveNPolynomial, solveNText } from "../web/src/tools/solve-n.js";

const file = new URL("../target/engine/engine.wasm", import.meta.url);
const skip = existsSync(file) ? false : "build the engine first: node scripts/build-wasm.mjs";
let engine;
function call(operation, request) {
  engine ??= new WebAssembly.Instance(new WebAssembly.Module(readFileSync(file)), {}).exports;
  const op = Buffer.from(operation), body = Buffer.from(JSON.stringify(request));
  const at = engine.pc_in(op.length + body.length);
  const memory = Buffer.from(engine.memory.buffer);
  op.copy(memory, at);
  body.copy(memory, at + op.length);
  const length = engine.pc_call(op.length, body.length);
  return JSON.parse(Buffer.from(engine.memory.buffer, engine.pc_out(), length).toString());
}
async function solve(args, { angleUnit = "deg", bindings = {}, change = reply => reply } = {}) {
  const ask = async (op, request) => change(call(op, request), op, request);
  const value = async source => {
    const reply = call("calc.scientific.document", { version: 1, root: { kind: "expression", source }, bindings, angleUnit });
    if (reply.ok !== "true") throw Error(reply.error.message);
    return reply.result.value;
  };
  return solveN(args, { ask, value, bindings, angleUnit });
}
const PI = "3.141592653589793238462643383279503", TAU = "6.283185307179586476925286766559006";

async function check(rows, options) {
  for (const [args, values, sampled, exactness] of rows) {
    const got = await solve(args, options);
    assert.deepEqual([got.values, got.sampled], [values, sampled], args.join());
    if (exactness) assert.equal(got.exactness, exactness, args.join());
  }
}

test("a polynomial has a proved list, with whole answers written whole", { skip }, () => check([
  [["x^2-5x-6"], ["-1", "6"], false, "exact"],
  [["x²−5x−6"], ["-1", "6"], false, "exact"],
  [["x^2=5x+6"], ["-1", "6"], false, "exact"],
  [["x(x-1)"], ["0", "1"], false, "exact"],
  [["x/2-3"], ["6"], false, "exact"],
  [["(x-1)^2"], ["1"], false, "exact"],
  [["x^2-4ᴇ2"], ["-20", "20"], false, "exact"],
  [["x^2-4ᴇ(2)"], ["-20", "20"], false, "exact"],
  [["3x-1"], ["0.3333333333333333333333333333333333"], false, "approximate"],
  [["x^2-2"], ["-1.414213562373095048801688724209698", "1.414213562373095048801688724209698"], false, "approximate"],
  [["x^2+1"], [], false, "exact"],
  [["5"], [], false, "exact"],
]));

test("a product without a sign binds before a division, as in Calculate", { skip }, async () => {
  // 1/2x is 1/(2x). It is never 3, so x = 1/6 and not 6.
  const got = await solve(["1/2x-3", "0.1", "1"]);
  assert.equal(got.sampled, true);
  assert.match(got.values.join(), /^0\.16666666666666666666666666666666\d+$/);
  assert.equal(solveNPolynomial("1/2x-3", "x"), null);
  assert.deepEqual(solveNPolynomial("-x^2+x/2", "x").whole, [0n, 1n, -2n]);
});

test("roots at a limit belong to the range, and every limit counts", { skip }, () => check([
  [["x^2-5x-6", "6", "10"], ["6"], false],
  [["x^2-5x-6", "-3", "-1"], ["-1"], false],
  [["x^2-5x-6", "6.0000000000000000000000000000001", "10"], [], false],
  [["x^2-16", "-π", "π"], [], false],
  [["x^2-16", "0", "2π"], ["4"], false],
  [["x^2-2", "0", "√(2)"], ["1.414213562373095048801688724209698"], false],
  [["x^2-2", "√(2)", "2"], ["1.414213562373095048801688724209698"], false],
  [["3x-1", "1/3", "1"], ["0.3333333333333333333333333333333333"], false],
]));

test("a numerical search finds roots on its own sample points and limits", { skip }, () => check([
  [["sin(x)", "0", "2π"], ["0", PI, TAU], true],
  [["sin(x)", "0", "π"], ["0", PI], true],
  [["cos(x)=x", "0", "1"], ["0.7390851332151606416553120876738734"], true],
  [["tan(x)=x", "4", "5"], ["4.493409457909064175307880927280322"], true],
], { angleUnit: "rad" }));

test("a numerical search is always called one", { skip }, () => check([
  [["sin(x)", "0", "360"], ["0", "180", "360"], true, "approximate"],
  [["log(x)-2", "1", "1000"], ["100"], true, "approximate"],
  [["1/x", "-1", "1"], [], true, "approximate"],
  [["floor(x)-0.5", "-3", "3.1"], [], true],
  [["x^5-1", "-2", "2"], ["1"], true],
]));

test("close, touching and one-sided roots", { skip }, () => check([
  [["(x-0.1)(x-0.1001)(x-0.1002)exp(x)", "-1", "1.7"], ["0.1", "0.1001", "0.1002"], true],
  [["(x-1)^3exp(x)", "-1", "2.1"], ["1"], true],
  [["sin(x)^2", "0", "400"], ["0", "180", "360"], true],
  [["abs(x)", "-1", "1.7"], ["0"], true],
  [["√(x-2)", "0", "5"], ["2"], true],
  [["√(1-x^2)", "-2", "2"], ["-1", "1"], true],
]));

test("letters keep their values, and the variable can be any letter", { skip }, async () => {
  const bindings = { A: "2", X: "5", E: "3" };
  await check([
    [["A*x-6"], ["3"], false],
    [["2A-x"], ["4"], false],
    [["t^2-4", "t"], ["-2", "2"], false],
    [["T^2-4", "t"], ["-2", "2"], false],
    [["x^2-X", "0", "3"], ["2.236067977499789696409173668731276"], false],
    [["E*x-6"], ["2"], false],
    [["2E3-x"], ["2000"], false],
  ], { bindings });
  // X without a value must not turn into the unknown x, or the other way round.
  for (const args of [["x^2-X"], ["x^2-X", "0", "3"], ["t^2-x", "t", "0", "5"]])
    await assert.rejects(solve(args), { key: "sci.nameFirst" });
});

test("a refusal names its reason", { skip }, async () => {
  for (const [args, key] of [
    [["sin(x)"], "sci.solveLimits"], [["x-1", "2", "1"], "sci.solveOrder"], [["x-1", "1", "1"], "sci.solveOrder"],
    [["0"], "sci.solveEvery"], [["x-x"], "sci.solveEvery"], [["x=1=2"], "sci.invalid"], [["x", "5"], "sci.invalid"],
    [["x-B"], "sci.nameFirst"], [["floor(x)", "-300", "300"], "sci.solvePlateau"], [["exp(x)", "-800", "-700"], "sci.solvePlateau"],
    [["sin(1000x)", "0", "3600"], "sci.solveMany"], [["foo(x)", "0", "1"], null],
  ]) await assert.rejects(solve(args), { name: "Error", key }, args.join());
});

test("a value that only rounded to 0 is not a root", { skip }, async () => {
  // The search is made to report 28, where e^(−x²) is about 3.3e-341.
  const got = await solve(["exp(-x^2)", "0", "20"], { change: (reply, op) =>
    op === "calc.equation" && reply.ok === "true" ? { ...reply, result: { ...reply.result, values: [18] } } : reply });
  assert.deepEqual(got.values, []);
});

test("a polynomial is only used if Calculate reads it the same way", { skip }, async () => {
  let certified = 0;
  await solve(["x^2-4", "0", "3"], { change: (reply, op, request) => {
    certified += op === "calc.equation" && request.a === undefined;
    return op === "calc.scientific.document" ? { ok: "true", result: { value: "7", exact: "7" } } : reply;
  } });
  assert.equal(certified, 0);
});

test("decimals are written the way the engine writes them", { skip }, () => {
  for (const text of ["0", "-1", "0.000001", "-0.000001234", "1e-7", "1.5e+40", "1e+34", "1000000000000000000000000000000000", "12.5"]) {
    const [, digits, power] = /^(-?[\d.]+)(?:e([+-]\d+))?$/.exec(text), places = digits.split(".")[1]?.length ?? 0;
    assert.equal(solveNText({ n: BigInt(digits.replace(".", "")), e: Number(power ?? 0) - places }), text);
    const reply = call("calc.scientific.document", { version: 1, root: { kind: "expression", source: "X" }, bindings: { X: text }, angleUnit: "deg" });
    assert.equal(reply.result.value, text);
  }
});

// The cases below come from the independent review of this module.
test("E and e can be the variable, and a number before them keeps its value", { skip }, () => check([
  [["E^2-3E+2", "E"], ["1", "2"], false],
  [["2E-6", "E"], ["3"], false],
  [["5e+2=e", "e"], ["-0.5"], false],
  [["E^2-1ᴇ2", "E"], ["-10", "10"], false],
]));

test("a proved list keeps a root that lies exactly on a limit, however close the others are", { skip }, () => check([
  [["(x-5.7)(x-5.9)(x-6)", "5.7", "5.9"], ["5.7", "5.9"], false, "exact"],
  [["(x+20)(x+17)(x+16)(x+15)", "-23", "-17"], ["-20", "-17"], false, "exact"],
  [["(x^2-2)(x-1.4)", "√(2)", "2"], ["1.414213562373095048801688724209698"], false],
  [["(x-1)^2(x-2)^2", "1", "2"], ["1", "2"], false, "exact"],
  [["(x^2-2)^2", "0", "2"], ["1.414213562373095048801688724209698"], false],
  [["0.5(x-4.84)(x-4.84000000007)(x-4.84000000014)"], ["4.84", "4.84000000007", "4.84000000014"], false, "exact"],
  [["x(x-0.7)(x-0.8)", "-1", "0"], ["0"], false, "exact"],
]));

test("a flat root written out is listed once, with the digits it has", { skip }, async () => {
  await check([
    [["x^5-5x^4+10x^3-10x^2+5x-1", "-9", "9"], ["1"], true],
    [["x^5-3x^4+4x^3-4x^2+3x-1", "0", "3"], ["1"], true],
    [["x^5-20x^4+160x^3-640x^2+1280x-1024", "-5.1", "5.8"], ["4"], true],
    [["x^5-5x^4+10x^3-10x^2+5x-1", "-5.9", "5.3"], ["1"], true],
  ]);
  // (e^x − 2)^3 at ln 2 = 0.6931471805599453. Rounding hides everything past 1e-10.
  const got = await solve(["e^(3x)-6e^(2x)+12e^(x)-8", "0", "2"], { angleUnit: "rad" });
  assert.equal(got.values.length, 1);
  assert.ok(Math.abs(got.values[0] - 0.6931471805599453) < 2e-10 && got.values[0].length < 16, got.values[0]);
});

test("a gap or a jump is not a root", { skip }, () => check([
  [["(x^2-x)/(x-1)=1", "0", "3"], [], true],
  [["(x^2-4)/(x-2)-4", "0", "5"], [], true],
  [["(9x^2-1)/(3x-1)=2", "0", "1"], [], true],
  [["x^2/x", "-1", "1"], [], true],
  [["x+abs(x)/x-1", "-1", "1"], [], true],
  [["x-1+5floor(x)", "0.5", "1.5"], [], true],
  [["((x-1.3)^2+1ᴇ(-22))*e^(x)", "0", "3"], [], true],
  // The same shapes with a real root beside the gap.
  [["(x^2-3x+2)/(x-1)", "0", "3"], ["2"], true],
  [["x-1+5floor(x-1)", "0.5", "1.5"], ["1"], true],
]));

test("0 is written as 0", { skip }, () => check([
  [["sin(x)", "-90", "200"], ["0", "180"], true],
  [["e^(x)-1", "-1", "2"], ["0"], true],
  [["x^5-x^3", "-2", "3"], ["-1", "0", "1"], true],
]));

test("a letter before a bracket needs a value too", { skip }, async () => {
  for (const args of [["X(x-1)-6", "0", "5"], ["t*x(t-1)-6", "t", "0", "5"], ["x*θ-4", "0", "3"]])
    await assert.rejects(solve(args), { key: "sci.nameFirst" }, args.join());
});

test("powers with two signs are read as Calculate reads them", { skip }, () => check([
  // 2²³ is (2²)³ = 64, so the roots are 0 and ±√64 · 10^−16.5.
  [["1ᴇ33x^3-2²³x"], ["-2.529822128134703465599114835546175e-16", "0", "2.529822128134703465599114835546175e-16"], false],
  [["x-2²³"], ["64"], false],
  [["x-2^3²"], ["512"], false],
]));

test("a list never holds more than the 999 values that can be saved", { skip }, async () => {
  await assert.rejects(solve(["sin(60/x)", "-1", "1"], { angleUnit: "rad" }), { key: "sci.solveMany" });
  const got = await solve(["sin(400x)", "0", "5.3"], { angleUnit: "rad" });
  // 750 · 4.4 / π = 1050.4 roots.
  await assert.rejects(solve(["sin(750x)", "0", "4.4"], { angleUnit: "rad" }), { key: "sci.solveMany" });
  // 400 · 5.3 / π = 674.8, and 0 is a root as well.
  assert.equal(got.values.length, 675);
});

test("limits too close or too far apart for a search are not called reversed", { skip }, async () => {
  await assert.rejects(solve(["e^(x)-e", "1", "1.00000000000000000001"]), { key: "sci.solveMany" });
  await assert.rejects(solve(["sin(x)", "-1ᴇ(400)", "1ᴇ(400)"]), { key: "sci.solveMany" });
});

test("a failing engine is reported, and nothing runs on after a refusal", { skip }, async () => {
  let calls = 0;
  const failing = after => ({ change: (reply, op) => ++calls > after && op === "calc.scientific.document"
    ? { ok: "false", error: { code: "worker_lost", message: "Engine request queue limit reached." } } : reply });
  for (const after of [0, 3, 40]) {
    calls = 0;
    await assert.rejects(solve(["e^(-x)*(x-3)*(x-1)", "0", "700"], failing(after)), { message: "Engine request queue limit reached." });
  }
  const seen = calls;
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(calls, seen);
});

// The cases below come from the second review.
test("a polynomial whose terms cancel is still proved", { skip }, () => check([
  [["x^2+1=1"], ["0"], false, "exact"],
  [["(x+2)^3=x^3+8"], ["-2", "0"], false, "exact"],
  [["(x+1)^4=x^4"], ["-0.5"], false, "exact"],
  [["x^3+2x=x^3+4"], ["2"], false, "exact"],
]));

test("a curve that only touches 0 is found, however flat", { skip }, async () => {
  await check([
    [["(sin(x)-1)^2", "0", "200"], ["90"], true],
    [["sin(x)=1", "0", "200"], ["90"], true],
    [["x^5-10x^4+30x^3-40x^2+25x-6", "0", "7"], ["1", "6"], true],
    [["x^5-5x^4-26x^3+152x^2+32x-640", "-4.8", "5.7"], ["-2", "4"], true],
  ]);
  // ln 5, ln 2, ln 1.5, π and √3, each with at least 13 right digits.
  for (const [args, root] of [[["(e^(x)-5)^4", "0", "3"], 1.6094379124341003], [["(e^(x)-2)^4", "0", "2"], 0.6931471805599453],
    [["(e^(x)-1.5)^5", "0", "3"], 0.4054651081081644], [["(sin(x))^3", "1", "5"], Math.PI], [["abs(x^2-3)", "0", "5"], Math.sqrt(3)],
    [["cbrt(x-π)^2", "1", "5"], Math.PI], [["sin(x)=1", "0", "3"], Math.PI / 2]]) {
    const got = await solve(args, { angleUnit: "rad" });
    assert.equal(got.values.length, 1, args.join());
    assert.ok(Math.abs(got.values[0] / root - 1) < 1e-13, args + " " + got.values);
  }
});

test("a steep root and a root in a row of equal ones are kept", { skip }, async () => {
  // 1000π, where the points 0.1 % away are roots as well.
  const got = await solve(["sin(x)", "3135", "3150"], { angleUnit: "rad" });
  assert.deepEqual(got.values.map(x => Math.round(x / Math.PI)), [998, 999, 1000, 1001, 1002]);
  await check([
    [["(3x-1)^(1/5)", "0", "5"], ["0.3333333333333333333333333333333334"], true],
    [["abs(x^2-4)=2", "-4", "4"], ["-2.449489742783178098197284074705891", "-1.414213562373095048801688724209698",
      "1.414213562373095048801688724209698", "2.449489742783178098197284074705891"], true],
    [["(e^(x)-1)*(x-0.000000000005)", "-1", "1"], ["0", "5e-12"], true],
  ]);
  const small = await solve(["x^5-0.000000000000093x^4+x^7", "-5", "3.85"]);
  assert.ok(small.values.some(x => Math.abs(x / 9.3e-14 - 1) < 1e-12), small.values.join());
});

test("the search reads ², ³ and stored values as Calculate does", { skip }, async () => {
  // e^(2x²) = 5, e^(x³) = 5 and e^x = A.
  for (const [args, root, bindings] of [[["e^(x²2)-5", "0", "3"], Math.sqrt(Math.log(5) / 2)], [["e^(x³)-5", "0", "3"], Math.log(5) ** (1 / 3)],
    [["e^(x)-A", "0", "3"], Math.log(5.123456789), { A: "5.123456789" }]]) {
    const got = await solve(args, { angleUnit: "rad", bindings });
    assert.equal(got.values.length, 1, args.join());
    assert.ok(Math.abs(got.values[0] / root - 1) < 1e-14, args + " " + got.values);
  }
});

test("a gap at a part of π or at a square root is not a root", { skip }, () => check([
  [["(1-cos(x))/sin(x)", "1", "7"], [], true],
  [["(x^2-2)/(x-√(2))=2√(2)", "0", "3"], [], true],
], { angleUnit: "rad" }));

test("a calculated limit that is the root itself counts", { skip }, () => check([
  [["x^2-29x-7", "(29-√(869))/2", "3"], ["-0.2394029729836750942395084993057511"], false],
]));

test("a count the exact signs do not confirm is not used", { skip }, async () => {
  // The engine is made to leave out a root.
  await assert.rejects(solve(["x^2-4"], { change: (reply, op) => op === "calc.equation" && reply.ok === "true"
    ? { ...reply, result: { ...reply.result, values: ["2"] } } : reply }), { key: "sci.solveLimits" });
});

test("the engine never gets more than 24 questions at once", { skip }, async () => {
  let open = 0, most = 0;
  const ask = async (op, request) => {
    most = Math.max(most, ++open);
    await new Promise(resolve => setImmediate(resolve));
    open--;
    return call(op, request);
  };
  const got = await solveN(["sin(x)", "0", "360"], { ask, value: async text => text, bindings: {}, angleUnit: "deg" });
  assert.deepEqual(got.values, ["0", "180", "360"]);
  assert.ok(most <= 24, String(most));
});

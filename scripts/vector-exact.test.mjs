// The exact forms of vector answers against SymPy and mpmath, and against
// inputs that are one step away from an exact case. See vector-exact-reference.py.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { vectorExact } from "../web/src/tools/vector-exact.js";

const rows = JSON.parse(readFileSync(new URL("./fixtures/vector-exact-references.json", import.meta.url), "utf8"));

test("the calculator guide's own examples", () => {
  const exact = (request, value) => vectorExact(request, value);
  assert.deepEqual(exact({ action: "norm", a: ["1", "3"] }, "3.162277660168379331998893544432719"), ["sqrt(10)"]);
  assert.deepEqual(exact({ action: "unit", a: ["5", "5"] }, Array(2).fill("0.7071067811865475244008443621048490")),
    ["sqrt(2)/2", "sqrt(2)/2"]);
  const right = { action: "angle", a: ["1", "1"], b: ["-1", "1"] };
  assert.deepEqual(exact({ ...right, angleUnit: "rad" }, "1.570796326794896619231321691639751"), ["pi/2"]);
  assert.deepEqual(exact({ ...right, angleUnit: "deg" }, "90"), ["90"]);
  assert.deepEqual(exact({ ...right, angleUnit: "grad" }, "100"), ["100"]);
});

test("every form agrees with an independent reference, and nothing else is called exact", () => {
  assert(rows.length > 150);
  for (const { value, exact, ...request } of rows) assert.deepEqual(vectorExact(request, value), exact, JSON.stringify(request));
});

test("a form is dropped when the engine's value belongs to another request", () => {
  const norm = { action: "norm", a: ["1", "3"] };
  for (const value of ["3.162277660168379331998893544", "-3.162277660168379331998893544432719", "10", "0", "", null, undefined, ["3.16"]])
    assert.equal(vectorExact(norm, value), null, String(value));
  // Every component is compared, not only the first.
  const half = "0.7071067811865475244008443621048490", unit = { action: "unit", a: ["1", "-1"] };
  assert.deepEqual(vectorExact(unit, [half, "-" + half]), ["sqrt(2)/2", "-sqrt(2)/2"]);
  for (const value of [[half, half], [half, "-0.7071"], [half]]) assert.equal(vectorExact(unit, value), null);
  // Radians were asked for and degrees came back, or the other way round.
  const turn = { action: "angle", a: ["1", "0"], b: ["1", "1"] };
  assert.equal(vectorExact({ ...turn, angleUnit: "rad" }, "45"), null);
  assert.equal(vectorExact({ ...turn, angleUnit: "deg" }, "0.7853981633974483096156608458198757"), null);
  assert.equal(vectorExact({ ...turn, angleUnit: "turn" }, "45"), null);
});

test("incomplete, complex and unknown requests have no exact form", () => {
  for (const request of [undefined, {}, { action: "norm", a: [] }, { action: "norm", a: ["x"] }, { action: "norm", a: ["1/0"] },
    { action: "norm", a: ["1.2/3"] }, { action: "norm", a: ["."] }, { action: "norm", a: ["1e99999"] },
    { action: "dot", a: ["1", "2"] }, { action: "dot", a: ["1", "2"], b: ["1"] }, { action: "scale", a: ["1"] },
    { action: "cross", a: ["1"], b: ["1"] }, { action: "transpose", a: ["1"] }, { action: "norm", aComplex: [[["1", "0"]]] },
    { action: "norm", a: [["1", "0"]] }, { action: "unit", a: ["0", "0"] },
    { action: "angle", a: ["0", "0"], b: ["1", "1"], angleUnit: "deg" }])
    assert.equal(vectorExact(request, "1"), null, JSON.stringify(request));
});

test("a root is only written when no square factor is left in it", () => {
  assert.deepEqual(vectorExact({ action: "norm", a: ["1", "7"] }, "7.071067811865475244008443621048490"), ["5*sqrt(2)"]);
  // (p² − q² − 2pq, p² − q² + 2pq) has no common factor and the length
  // (p² + q²)√2. Its square holds p² + q² twice, up to a prime above 100,000.
  const gcd = (x, y) => y ? gcd(y, x % y) : x;
  for (let p = 2; p < 340; p += p < 40 ? 1 : 13) for (let q = 1; q < p; q += p < 40 ? 1 : 17) {
    if ((p + q) % 2 === 0 || gcd(p, q) > 1) continue;
    const size = p * p + q * q, a = [p * p - q * q - 2 * p * q, p * p - q * q + 2 * p * q].map(String);
    assert.deepEqual(vectorExact({ action: "norm", a }, decimalRoot(2n * BigInt(size) ** 2n)), [size + "*sqrt(2)"], a.join());
  }
});

// 33 correct digits of a square root, by whole-number bisection.
function decimalRoot(n) {
  let lo = 0n, hi = n * 10n ** 30n + 1n;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (mid * mid <= n * 10n ** 60n) lo = mid; else hi = mid;
  }
  const s = String(lo).padStart(31, "0");
  return s.slice(0, -30) + "." + s.slice(-30);
}

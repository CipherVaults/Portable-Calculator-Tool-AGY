#!/usr/bin/env node
// The short reading of a long percentage. Expected values are rounded by hand from exact fractions.
import test from "node:test";
import assert from "node:assert/strict";
import { shortPercent } from "../web/src/tools/percent.js";

const headline = exact => {
  const near = shortPercent(exact);
  return near && (near.rounded ? "≈ " : "") + near.text;
};

test("a long percentage gets a short reading and a short one stays exact", () => {
  for (const [exact, short] of [
    ["7.142857142857142857142857142857143", "≈ 7.14"],          // 500/7000
    ["33.33333333333333333333333333333333", "≈ 33.33"],         // 1/3
    ["-33.33333333333333333333333333333333", "≈ -33.33"],       // -1/3
    ["66.66666666666666666666666666666667", "≈ 66.67"],         // 2/3
    ["99.99999999999800000000000002", "≈ 100.00"],              // rounds up into a new digit
    ["25", null], ["12.5", null], ["0", null], ["0.001", null], ["-0.001", null], ["99.999", null], ["1e-14", null],
    ["99999999.99", null], ["-9999999.99", null], ["0.000000000", null], ["0.0000000000000", null],
  ]) assert.equal(headline(exact), short, exact);
});

test("a long whole percentage uses a power of ten, and ≈ only when digits are left out", () => {
  for (const [exact, short] of [
    ["10000000000000000000000", "1e+22"],                       // 1e20 of 1
    ["-12500000000000", "-1.25e+13"],
    ["1200000000000", "1.2e+12"],
    ["123456789012", "≈ 1.23e+11"],
    ["12345678901.5", "≈ 1.23e+10"],                            // 123456789.015 of 1
    ["4115226300411.333333333333333333333", "≈ 4.12e+12"],      // 12345678901234 of 300
    ["33333333333333333333333333333333.33", "≈ 3.33e+31"],      // 1e30/3
    ["3.333333333333333333333333333333333e+40", "≈ 3.33e+40"],
    ["3333333333333333333333333333333333", "≈ 3.33e+33"],       // 1 of 3e-32
    ["9999999.9999999999", "≈ 1.00e+7"],                        // too long once rounded up
    ["999999.99999999999", "≈ 1.00e+6"],
    ["-1234567.891234", "≈ -1.23e+6"],
    ["1234567.891234", "≈ 1.23e+6"], ["123456.7891234", "≈ 123456.79"], ["-12345.67891234", "≈ -12345.68"],
  ]) assert.equal(headline(exact), short, exact);
});

test("a nonzero percentage never reads as zero", () => {
  for (const [exact, short] of [
    ["0.03333333333333333333333333333333333", "≈ 0.033"],       // 1/3000
    ["0.0049999999999999999", "≈ 0.0050"],
    ["0.09999999999999999", "≈ 0.100"],
    ["0.00003333333333333333333333333333333333", "≈ 0.000033"], // 1/3000000
    ["-0.00003333333333333333333333333333333333", "≈ -0.000033"],
    ["0.000001234567", "≈ 0.0000012"], ["-0.000001234567", "≈ -1.23e-6"],
    ["0.0000000001", "1e-10"],
    ["-3.333333333333333333333333333333333e-12", "≈ -3.33e-12"],
    ["9.9999999999999999999e-19", "≈ 1.00e-18"],
  ]) {
    assert.equal(headline(exact), short, exact);
    assert.match(short, /[1-9]/);
  }
});

test("every reading fits one phone line and is within half a unit of its last digit", () => {
  const value = text => {
    const [, sign, whole, fraction = "", shift = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(text);
    return { n: BigInt(sign + whole + fraction), power: Number(shift) - fraction.length };
  };
  let seed = 20261222;
  const random = limit => (seed = (seed * 48271) % 2147483647) % limit;
  for (let i = 0; i < 40000; i++) {
    const size = 1 + random(34);
    let digits = String(1 + random(9));
    while (digits.length < size) digits += random(3) ? random(10) : "0";
    const point = random(size + 9) - 8;
    const sign = random(2) ? "-" : "";
    let exact = sign + (point <= 0 ? "0." + "0".repeat(-point) + digits
      : point >= size ? digits : digits.slice(0, point) + "." + digits.slice(point));
    if (random(5) === 0) exact = sign + digits[0] + (size > 1 ? "." + digits.slice(1) : "") + "e" + (random(2) ? "+" : "-") + (20 + random(300));
    const near = shortPercent(exact);
    if (!near) { assert.ok(exact.length <= 11, exact); continue; }
    assert.ok(near.text.length <= 9 + /e.\d{3}/.test(near.text), exact + " reads " + near.text);
    const a = value(exact), b = value(near.text);
    const low = Math.min(a.power, b.power);
    const x = a.n * 10n ** BigInt(a.power - low), y = b.n * 10n ** BigInt(b.power - low);
    const gap = x > y ? x - y : y - x;
    assert.ok(2n * gap <= 10n ** BigInt(b.power - low), exact + " reads " + near.text);
    assert.equal(near.rounded, gap !== 0n, exact + " reads " + near.text);
    assert.equal(y === 0n, false, exact);
  }
});

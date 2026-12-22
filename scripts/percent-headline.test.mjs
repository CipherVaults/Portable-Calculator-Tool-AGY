#!/usr/bin/env node
// The short reading of a long percentage. Expected values are rounded by hand from exact fractions.
import test from "node:test";
import assert from "node:assert/strict";
import { shortPercent } from "../web/src/tools/percent.js";

test("a long percentage gets a short reading and a short one stays exact", () => {
  for (const [exact, short] of [
    ["7.142857142857142857142857142857143", "7.14"],          // 500/7000
    ["33.33333333333333333333333333333333", "33.33"],         // 1/3
    ["-33.33333333333333333333333333333333", "-33.33"],       // -1/3
    ["66.66666666666666666666666666666667", "66.67"],         // 2/3
    ["99.99999999999800000000000002", "100.00"],              // rounds up into a new digit
    ["33333333333333333333333333333333.33", "3.33e+31"],      // 1e30/3
    ["3.333333333333333333333333333333333e+40", "3.33e+40"],
    ["25", ""], ["12.5", ""], ["0", ""], ["0.001", ""], ["-0.001", ""], ["99.999", ""], ["1e-14", ""],
    ["100000000000000000000", ""], ["12345678901.23", ""],
  ]) assert.equal(shortPercent(exact), short, exact);
});

test("a nonzero percentage never reads as zero", () => {
  for (const [exact, short] of [
    ["0.03333333333333333333333333333333333", "0.033"],       // 1/3000
    ["0.0049999999999999999", "0.0050"],
    ["0.09999999999999999", "0.100"],
    ["0.00003333333333333333333333333333333333", "0.000033"], // 1/3000000
    ["-0.00003333333333333333333333333333333333", "-0.000033"],
    ["-3.333333333333333333333333333333333e-12", "-3.33e-12"],
    ["9.9999999999999999999e-19", "1.00e-18"],
  ]) {
    assert.equal(shortPercent(exact), short, exact);
    assert.match(short, /[1-9]/);
  }
});

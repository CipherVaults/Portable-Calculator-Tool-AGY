#!/usr/bin/env node
// A nonzero amount must not read as zero. Only a text of 0.00 becomes a bound.
import test from "node:test";
import assert from "node:assert/strict";
import { boundedAmount } from "../web/src/tools/percent.js";

const reading = (text, exact) => {
  const { mark, shown, full } = boundedAmount(text, exact);
  return [mark + shown, full];
};

test("a small nonzero amount shows a bound with its sign and unit", () => {
  for (const [text, exact, shown, full] of [
    ["0.00", "0.001", "<0.01", "0.001"],
    ["0.00", "-0.001", ">-0.01", "-0.001"],
    ["-0.00", "-0.001", ">-0.01", "-0.001"],
    ["0.00", "1e-34", "<0.01", "1e-34"],
    ["0.00", "-1.5e-34", ">-0.01", "-1.5e-34"],
    ["0.00", "0.004999999999999999999999999999999999", "<0.01", "0.004999999999999999999999999999999999"],
    ["0.00%", "0.001", "<0.01%", "0.001%"],
    ["0.00%", "-0.001", ">-0.01%", "-0.001%"],
  ]) assert.deepEqual(reading(text, exact), [shown, full], exact);
});

test("a true zero and every other amount keep their text", () => {
  for (const [text, exact] of [
    ["0.00", "0"], ["0.00", "0.000"], ["0.00", "-0"], ["0.00", "0e-7"], ["0.00%", "0"],
    ["0.01", "0.005"], ["0.01", "0.007"], ["-0.01", "-0.007"], ["0.10", "0.1"], ["10.00", "10"], ["100.00%", "100"],
  ]) assert.deepEqual(reading(text, exact), [text, text], text + " " + exact);
});

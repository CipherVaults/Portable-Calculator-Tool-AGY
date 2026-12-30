import assert from "node:assert/strict";
import test from "node:test";
import { fullHistoryResult, historyPreview } from "../web/src/engine.js";
import { buildHistoryCsv } from "../web/src/storage-core.js";

// This is how a pre-existing History row carries a long answer when it has no instrument snapshot.
// The preview limit counts Unicode characters, not UTF-16 code units.
const row = (full, inputs = { workbench: "distribution" }) => ({
  tool: "scientific",
  calculator: "scientific",
  expression: "List(1)",
  result: Array.from(full).slice(0, 512).join(""),
  inputs,
  ref: { traceLines: ["List(1)", full] },
});
const csv = entry => buildHistoryCsv([entry], new Map(), "instrumentState").split("\r\n")[1];
const long = "𝑥".repeat(490) + " 3.655893540915 × 10^-350";

test("an ellipsis signals an incomplete answer and never becomes part of its CSV value", () => {
  for (const length of [511, 512, 513, 4096]) {
    const answer = "𝑥".repeat(length - 6) + "^-350]";
    const entry = row(answer);
    assert.equal(historyPreview(entry), entry.result + (length > 512 ? "…" : ""));
    assert.equal(fullHistoryResult(entry), answer);
    assert.ok(csv(entry).includes("," + answer + ","));
  }
});

test("recovering the complete text preserves the CSV guard on leading equals signs", () => {
  const answer = "=" + "1; ".repeat(200) + "2";
  assert.ok(csv(row(answer)).includes(",'" + answer + ","));
});

test("old Statistics and Distribution rows recover the same complete answer as Copy", () => {
  for (const inputs of [{ workbench: "distribution" },
    ...["tests", "models", "intervals"].map(statTab => ({ workbench: "stat", statTab }))]) {
    const entry = row(long, inputs);
    assert.notEqual(entry.result, long);
    assert.equal(historyPreview(entry), entry.result + "…");
    assert.equal(fullHistoryResult(entry), long);
    assert.ok(csv(entry).includes("," + long + ","));
  }
});

test("an explicit snapshot wins and unrelated working never supplies missing digits", () => {
  const entry = row(long);
  const saved = { ...entry, instrumentState: { result: "stored answer" } };
  assert.equal(historyPreview(saved), entry.result);
  assert.equal(fullHistoryResult(saved), "stored answer");
  assert.ok(csv(saved).includes(",stored answer,"));
  for (const change of [
    { tool: "date" }, { inputs: { workbench: "stat", statTab: "summary" } },
    { inputs: { workbench: "matrix" } }, { ref: null }, { ref: { traceLines: [entry.expression] } },
    { ref: { traceLines: [entry.expression, false] } }, { ref: { traceLines: ["other", long] } },
    { ref: { traceLines: [entry.expression, long, "extra"] } },
    { ref: { traceLines: [entry.expression, "y" + long] } },
    { result: "𝑥".repeat(511) },
  ]) {
    const other = { ...entry, ...change };
    assert.equal(fullHistoryResult(other), other.result);
    assert.equal(historyPreview(other), other.result);
    assert.ok(csv(other).includes("," + other.result + ","));
  }
});

#!/usr/bin/env node
// A History card holds the first 512 characters of a result. Every reader of the
// saved row must get the complete result where the row still holds it, and must
// never take one from somewhere else. Run: node --test scripts/saved-results.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { fullHistoryResult, historyPreview } from "../web/src/engine.js";
import { buildHistoryCsv } from "../web/src/storage-core.js";
import { sameSavedRequest } from "../web/src/tools/history-request.js";

const FIELD = "instrumentState";
const saved = (full, changes = {}) => ({
  id: "row", timestampMs: 0, tool: "scientific", calculator: "scientific", expression: "P(X > x)",
  result: Array.from(full).slice(0, 512).join(""), pinned: false, savedBy: "manual",
  inputs: { workbench: "distribution", op: "normal", capsule: { warnings: [] } },
  ref: { traceLines: ["P(X > x)", full] }, ...changes,
});
// Fill the list so that its last value ends exactly at the wanted length.
const list = length => {
  const end = "3.655893540915E-350]";
  const room = length - end.length;
  return "[" + "0.5; ".repeat(Math.ceil(room / 5)).slice(0, room - 3).padEnd(room - 3, "1") + "; " + end;
};
const cell = entry => buildHistoryCsv([entry], new Map(), FIELD).split("\r\n")[1].split(",")[5];

test("a Distribution result keeps its last digits at every length", () => {
  for (const length of [40, 511, 512, 513, 525, 25953]) {
    const full = list(length), entry = saved(full), before = JSON.stringify(entry);
    assert.equal(full.length, length);
    assert.equal(fullHistoryResult(entry), full, String(length));
    assert.equal(cell(entry), full, length + " in CSV");
    assert.equal(historyPreview(entry), length > 512 ? full.slice(0, 512) + "…" : full, length + " preview");
    assert.equal(JSON.stringify(entry), before, "saved row unchanged");
  }
});

test("a preview never takes the result of another row", () => {
  const full = list(600), other = "[9; " + full.slice(1);
  for (const [why, changes] of [
    ["another expression", { ref: { traceLines: ["P(X < x)", full] } }],
    ["another result", { ref: { traceLines: ["P(X > x)", other] } }],
    ["one line", { ref: { traceLines: [full] } }],
    ["a third line", { ref: { traceLines: ["P(X > x)", full, full] } }],
    ["not text", { ref: { traceLines: ["P(X > x)", [full]] } }],
    ["no working", { ref: null }],
    ["another tool", { tool: "graphing" }],
    ["another app", { inputs: { workbench: "sheet" } }],
    ["no inputs", { inputs: null }],
    ["a shorter preview", { result: full.slice(0, 511) }],
  ]) {
    const entry = saved(full, changes);
    assert.equal(fullHistoryResult(entry), entry.result, why);
    assert.equal(cell(entry), entry.result, why + " in CSV");
    assert.equal(historyPreview(entry), entry.result, why + " preview");
  }
});

test("the saved instrument answer still comes first", () => {
  const entry = saved(list(600), { [FIELD]: { result: "complete" } });
  assert.equal(fullHistoryResult(entry), "complete");
  assert.equal(cell(entry), "complete");
});

test("the text guard of the CSV cell still applies to the complete result", () => {
  const full = "=" + "1; ".repeat(300) + "2";
  assert.equal(cell(saved(full)), "'" + full);
});

test("two Distribution requests are the same only when every number and choice agrees", () => {
  const ask = (query, fields, op = "normal", lang = "en") => ({ tool: "scientific", inputs: {
    workbench: "distribution", op, fields: { mean: "0", sigma: "1", lo: "0", query, ...fields },
    numberLocales: { mean: lang, sigma: lang, lo: lang, x: lang } } });
  const base = ask("survival", { x: "1;1" });
  for (const same of [
    ask("survival", { x: "1; 1" }), ask("survival", { x: "١؛١", mean: "٠", sigma: "١", lo: "٠" }, "normal", "ar"),
    ask("survival", { x: "1;1", lo: "5" }),
  ]) assert(sameSavedRequest(base, same), JSON.stringify(same));
  assert(sameSavedRequest(ask("cdf", { x: "1.5;2" }), ask("cdf", { x: "1,5;2" }, "normal", "de")));
  for (const other of [
    ask("survival", { x: "2;2", mean: "1" }), ask("cdf", { x: "1;1" }), ask("survival", { x: "1;1;1" }),
    ask("survival", { x: "1;1", sigma: "2" }), ask("survival", { x: "1;1" }, "studentT"),
    { tool: "scientific", inputs: { workbench: "stat" } },
  ]) assert(!sameSavedRequest(base, other), JSON.stringify(other));
  const interval = lo => ask("interval", { x: "2;2", lo });
  assert(!sameSavedRequest(interval("0"), interval("1")));
});

test("two Equation requests are the same only when every number, formula and choice agrees", () => {
  const ask = (op, fields, lang = "en", angleUnit = "deg") => ({ tool: "scientific", inputs: { workbench: "equation", op,
    fields, numberLocales: Object.fromEntries(Object.keys(fields).filter(name => name !== "equation").map(name => [name, lang])), angleUnit } });
  const system = (scale, lang, unit) => ask("linear", Object.fromEntries(
    [["A00", 1], ["A01", 0], ["A10", 0], ["A11", 1], ["b00", 1.5], ["b10", 2]]
      .map(([name, value]) => [name, String(value * scale).replace(".", lang === "de" ? "," : ".")])), lang, unit);
  assert(sameSavedRequest(system(1), system(1)));
  assert(sameSavedRequest(system(1), system(1, "de")));
  assert(!sameSavedRequest(system(1), system(1, "en", "rad")), "in doubt, keep both");
  assert(!sameSavedRequest(system(1), system(2)));
  const solve = (equation, lower, unit) => ask("solver", { equation, lower, upper: "6" }, "en", unit);
  assert(sameSavedRequest(solve("x^2=4", "0"), solve("x^2=4", "0")));
  assert(!sameSavedRequest(solve("x^2=4", "0"), solve("x^2=4", "1")));
  assert(!sameSavedRequest(solve("sin(x)=0", "0", "deg"), solve("sin(x)=0", "0", "rad")));
});

// The inputs that each tool saves, one changed value that can leave the short text and the
// answer as they were, and a repeat that the store or a view choice made look different.
const shapes = {
  Inequality: [{ workbench: "inequality", fields: { model: "polynomial", coefficients: "1,0,-1", relation: "le" }, numberLocales: {} },
    row => { row.inputs.fields.coefficients = "2,0,-2"; }],
  Sequence: [{ workbench: "recursion", fields: { rhs: "a(n+1)+a(n)", seeds: "0,1", count: "6", plotX: "a", exportColumn: "a" }, numberLocales: { seeds: "en" } },
    row => { row.inputs.fields.rhs = "a(n)+a(n+1)"; }, row => { Object.assign(row.inputs.fields, { plotX: "b", exportColumn: "Σa" }); }],
  Financial: [{ workbench: "financial", fields: { mode: "simple", days: "730", rate: "5", pv: "-3000" }, numberLocales: { rate: "en" } },
    row => { Object.assign(row.inputs.fields, { days: "365", rate: "10" }); }, row => { row.inputs.fields.rate = " 5 "; }],
  Worksheet: [{ workbench: "sheet", fields: { address: "A1", source: "=1+1", range: "A1" }, cells: { A1: "=1+1" }, tags: {}, stale: false },
    row => { row.inputs.cells.A1 = "=2"; }, row => { row.inputs.fields.range = "A1:B2"; }],
  Letters: [{ workbench: "equation", op: "solver", fields: { equation: "A*x=0" }, capsule: { bindingsSnapshot: { A: "1" }, seed: 1 } },
    row => { row.inputs.capsule.bindingsSnapshot.A = "2"; }, row => { row.inputs.capsule.seed = 2; }],
  Standard: [{ canonical: "4", expression: "2 + 2 =" }, row => { row.inputs.expression = "2 + 2.0 ="; }],
  Programmer: [{ width: "qword", radix: "dec", rawHex: "2", decSigned: "2" }, row => { row.inputs.width = "byte"; }],
  Units: [{ category: "length", from: "m", to: "cm", value: "1" }, row => { row.inputs.value = "1.00"; }],
  Percentage: [{ bill: "100", tipPercent: "10", people: "3", numberFormat: "canonical" }, row => { row.inputs.people = "4"; }],
};
test("every tool compares all that it saved as input", () => {
  for (const [name, [inputs, change, view = () => {}]] of Object.entries(shapes)) {
    const row = { tool: name, calculator: name, inputs };
    const other = structuredClone(row), again = structuredClone(row);
    change(other);
    assert(!sameSavedRequest(row, other), name + " other input");
    view(again);
    again.inputs = Object.fromEntries(Object.entries(again.inputs).reverse());
    assert(sameSavedRequest(row, again), name + " repeat");
  }
});

test("Date compares the calendar that it used", () => {
  const row = (weekend, holiday, calculator = "business") => ({ tool: "date", calculator,
    inputs: { startDate: "2026-01-05", endDate: "2026-01-09" },
    ref: { calendarSummary: weekend + " · 1 custom", traceLines: ["Mon to Fri", "  " + holiday] } });
  assert(sameSavedRequest(row("Sat/Sun", "2026-01-06"), row("Sat/Sun", "2026-01-06")));
  assert(!sameSavedRequest(row("Sat/Sun", "2026-01-06"), row("Fri/Sat", "2026-01-06")));
  assert(!sameSavedRequest(row("Sat/Sun", "2026-01-06"), row("Sat/Sun", "2026-01-07")));
  assert(sameSavedRequest(row("Sat/Sun", "a", "countdown"), row("Sat/Sun", "b", "countdown")), "a countdown runs on");
});

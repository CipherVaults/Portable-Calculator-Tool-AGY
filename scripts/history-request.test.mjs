import assert from "node:assert/strict";
import test from "node:test";
import { sameSavedRequest } from "../web/src/tools/history-request.js";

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

test("the comparison uses each field's parser and never rounds two literals to one machine number", () => {
  const mean = (raw, locale) => ({ tool: "scientific", calculator: "scientific", inputs: {
    workbench: "distribution", fields: { mean: raw, x: "5", query: "cdf" }, numberLocales: { mean: locale },
  } });
  assert(sameSavedRequest(mean("1,234", "en"), mean("1234", "en")));
  assert(!sameSavedRequest(mean("1,234", "en"), mean("1,234", "de")));
  assert(!sameSavedRequest(mean("1.0000000000000000001", "en"), mean("1.0000000000000000002", "en")));
});

test("earlier incomplete rows and unrecognized workbenches cannot suppress a valid save", () => {
  const input = fields => ({ tool: "scientific", inputs: { workbench: "distribution", fields } });
  assert(!sameSavedRequest(input(null), input({ query: "cdf", x: "0" })));
  assert(!sameSavedRequest(input({ x: "0" }), { tool: "percent", inputs: { workbench: "distribution", fields: { x: "0" } } }));
  const old = { tool: "scientific", inputs: { workbench: "constructor", fields: { x: "0" } } };
  assert(!sameSavedRequest(old, input({ x: "0" })));
  assert(sameSavedRequest(old, structuredClone(old)));
});

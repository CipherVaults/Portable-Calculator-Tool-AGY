#!/usr/bin/env node
// The stored choice for Hold DEL to repeat and its place in Settings. The hold itself is
// checked on screen by hold-delete-qa.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { instrumentSettingItems } from "../web/src/tools/instrument-settings.js";

const screen = {
  numbers: true, holdDelete: true, start: "calculate", angle: "deg", number: "NORM", policy: "NORM 1", complex: "real",
  exponent: "engineering", format: "toggle", confirm: true, font: "classic", size: 100, light: 100,
};
const plot = { grid: "lines", axes: "scale", labels: true, equations: true, coordinates: true };

test("the new setting comes last, so every earlier shortcut stays in place", () => {
  const before = ["start", "enlarge", "angle", "number", "complex", "numbers", "exponent", "format"];
  const keys = state => instrumentSettingItems(state, () => {}).map(item => item.key);
  assert.deepEqual(keys(screen), [...before, "display", "holdDelete"]);
  assert.deepEqual(keys({ ...screen, graph: true, plot }), [...before, "window", "display", "plot", "tableWithGraph", "holdDelete"]);
});

test("the setting is a switch that keeps the menu open", () => {
  const calls = [];
  for (const holdDelete of [true, false]) {
    const item = instrumentSettingItems({ ...screen, holdDelete }, (...call) => calls.push(call)).at(-1);
    assert.equal(item.pressed, holdDelete);
    assert.equal(item.stay, true);
    item.run();
  }
  assert.deepEqual(calls, [["holdDelete", false], ["holdDelete", true]]);
});

test("a missing or damaged choice means on, and only false turns it off", () => {
  const source = readFileSync(new URL("../web/src/tools/scientific.js", import.meta.url), "utf8");
  const read = new Function("o", "return " + /holdDelete = (o\.holdDelete[^;]+);/.exec(source)[1]);
  for (const saved of [undefined, null, "no", 0, true]) assert.equal(read({ holdDelete: saved }), true);
  assert.equal(read({ holdDelete: false }), false);
  assert.match(source, /showOptionNumbers,\s+holdDelete,\s+lcdFont/);
});

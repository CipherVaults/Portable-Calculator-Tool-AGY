import { test } from "node:test";
import assert from "node:assert/strict";
import { plotDefaults, plotGuides, validPlotOptions } from "../web/src/tools/plot-preferences.js";

const box = { xMin:-3, xMax:3, yMin:-2, yMax:2 };
const pixel = n => n * 10;
const label = (v, p) => String(Number(v.toPrecision(p ?? 7)));
const draw = (opts = {}, scales = {}, view = box) =>
  plotGuides(view, scales, { ...plotDefaults, ...opts }, pixel, pixel, label);

test("only complete graph display choices cross the session boundary", () => {
  assert.ok(Object.isFrozen(plotDefaults));
  const clean = { ...plotDefaults };
  assert.ok(validPlotOptions(clean));
  for (const bad of [null, true, "lines", [], {}, { ...clean, extra:"" },
    { ...clean, axes:"auto" }, { ...clean, grid:1 }, { ...clean, labels:0 },
    { ...clean, coordinates:"false" }, { ...clean, equations:null },
    { ...clean, axes:["scale"] }, { ...clean, grid:"__proto__" }]) assert.equal(validPlotOptions(bad), false);
  for (const key of Object.keys(clean)) {
    const copy = { ...clean };
    delete copy[key];
    assert.equal(validPlotOptions(copy), false);
  }
});

test("72 display combinations separate axes, grid, labels and readouts", () => {
  let n = 0;
  for (const grid of ["lines", "dots", "off"]) for (const axes of ["scale", "axes", "off"])
    for (const labels of [true, false]) for (const equations of [true, false]) for (const coordinates of [true, false]) {
      const o = { grid, axes, labels, equations, coordinates };
      assert.ok(validPlotOptions(o));
      const { lines, dots, ticks, marks } = draw(o);
      const show = axes !== "off";
      assert.equal(lines.filter(l => l.axis).length, show ? 2 : 0);
      assert.equal(lines.filter(l => !l.axis).length, grid === "lines" ? show ? 10 : 12 : 0);
      assert.equal(dots.length, grid === "dots" ? show ? 24 : 35 : 0);
      if (show) assert.ok(dots.every(([x,y]) => x !== 0 && y !== 0));
      assert.equal(marks.length, axes === "scale" ? 10 : 0);
      assert.equal(ticks.length, marks.length + (labels && show ? 3 : 0));
      assert.equal(ticks.some(t => t.text === "0"), labels && show);
      assert.equal(ticks.some(t => t.text === "x"), labels && show);
      assert.equal(ticks.some(t => t.text === "y"), labels && show);
      ++n;
    }
  assert.equal(n, 72);
});

test("an off-screen origin never produces a false axis or origin label", () => {
  const view = { ...box, xMin:2, xMax:8 };
  const { lines, ticks, marks } = draw({}, {}, view);
  assert.equal(lines.filter(l => l.axis).length, 1);
  assert.equal(marks.length, 7);
  assert.deepEqual(ticks.filter(t => /^(0|x|y)$/.test(t.text)).map(t => t.text), ["x"]);
  const absent = draw({}, {}, { ...view, yMin:1, yMax:8 });
  assert.ok(absent.lines.every(l => !l.axis));
  assert.equal(absent.marks.length, 0);
  assert.ok(!absent.ticks.some(t => /^(0|x|y)$/.test(t.text)));
});

test("fractional boundaries survive rounding in either direction", () => {
  const { lines } = draw({ axes:"off" }, { xScale:.1, yScale:1 }, { ...box, xMin:-.3, xMax:.3 });
  assert.deepEqual(lines.filter(l => l.path[0][0] === l.path[1][0]).map(l => l.path[0][0]),
    [-.3, -.2, -.1, 0, .1, .2, .3]);
});

test("dense pitches cover both sides, stay bounded and never mask zero axes", () => {
  const { lines } = draw({}, { xScale:.0001, yScale:1e-12 });
  assert.ok(lines.length <= 34);
  assert.ok(lines.some(l => l.path[0][0] === l.path[1][0] && l.path[0][0] > 2.5));
  assert.equal(lines.filter(l => l.axis).length, 2);
  for (const pitch of [Number.MIN_VALUE, 1e-298, .1, Number.MAX_VALUE, null, NaN, Infinity]) {
    const g = draw({ grid:"dots" }, { xScale:pitch, yScale:pitch });
    assert.ok(g.dots.length <= 17*17);
    assert.ok(g.dots.flat().every(Number.isFinite));
    assert.equal(g.lines.length, 2);
    assert.equal(new Set(g.dots.map(p => p.join(","))).size, g.dots.length);
  }
});

test("narrow views far from zero keep adjacent numeric labels distinct", () => {
  const { ticks } = draw({ labels:false }, { xScale:.001 }, { ...box, xMin:100000, xMax:100000.005 });
  const x = ticks.filter(t => t.horizontal).map(t => t.text);
  assert.deepEqual(x, ["100000","100000.001","100000.002","100000.003","100000.004","100000.005"]);
});

test("turning off everything leaves the curve layer completely clear", () => {
  assert.deepEqual(draw({ axes:"off", grid:"off" }), { lines:[], dots:[], marks:[], ticks:[] });
});

// Check the area actually painted by the SVG, independently of the engine's
// probability. A log x-axis without the matching height correction fails here.
import assert from "node:assert/strict";

export async function checkTailArea(scope, messages, number) {
  const chart = scope.locator('svg[data-stat-plot="tails"]');
  assert.equal(await chart.getAttribute("data-stat-x-scale"), "log10");
  assert((await chart.getAttribute("aria-label")).includes(messages["lab.logDensity"]));
  assert.equal(await scope.locator(".stat-scale-note").textContent(), messages["lab.logDensity"]);
  assert.equal(number(await chart.locator(".stat-cutoff-label").textContent()), 13.5);
  const figures = await chart.evaluate(svg => {
    const axis = svg.querySelector(".stat-axis");
    const baseline = Number(axis.getAttribute("y1"));
    const read = cls => {
      const d = svg.querySelector(cls).getAttribute("d");
      if (d.includes("NaN") || d.includes("Infinity")) throw Error("Nonfinite density geometry");
      return Array.from(d.matchAll(/[ML]([-.0-9]+),([-.0-9]+)/g), m => [Number(m[1]), baseline - Number(m[2])]);
    };
    const path = read("path.stat-line");
    const fill = read("path.stat-area");
    const area = pts => pts.slice(1).reduce((total, [x, y], i) =>
      total + (x - pts[i][0]) * (y + pts[i][1]) / 2, 0);
    const ticks = [...svg.querySelectorAll(".stat-tick:not(.stat-ordinate)")].map(n => n.textContent);
    const x = Number(svg.querySelector(".stat-tail-boundary").getAttribute("x1"));
    return {
      x, firstShaded: fill[0][0], ticks, count: path.length, fraction: area(fill) / area(path),
      peak: Math.max(...path.map(p => p[1])), shoulder: path.filter(p => p[1] >= 40).length,
      cutoff: svg.querySelector("[data-stat-cutoff] title").textContent,
    };
  });
  const p = number(await scope.locator('[data-stat-result="p"]').textContent());
  const u = Math.sqrt(13.5 / 17.5);
  assert(Math.abs(p - (1 - (3 * u - u ** 3) / 2)) < 1e-12);
  assert(Math.abs(figures.fraction - p) < 0.0003, "Visible tail area " + figures.fraction + " vs " + p);
  assert(Math.abs(figures.x - figures.firstShaded) < 0.001, "Cutoff does not meet the shading");
  assert(Math.abs(number(figures.cutoff.slice(4)) - 13.5) < 1e-12);
  assert(figures.count >= 256 && figures.shoulder > 12 && figures.peak >= 100, "Insufficient curve detail");
  assert(figures.ticks.length >= 4 && figures.ticks.every(t => number(t) > 0));
  assert(figures.ticks.some(t => number(t) > 13.5), "Axis omits every tick past the cutoff");
  assert.equal(new Set(figures.ticks).size, figures.ticks.length);
  return figures.fraction;
}

export async function checkOrdinaryTails(g) {
  await g.tab("tests");
  await g.edit("test", "z1");
  await g.edit("source", "summary");
  for (const [key, value] of Object.entries({ n: 4, mean: 1, sigma: 1, alternative: "twoSided", nullMean: 0 }))
    await g.edit(key, value);
  await g.run();
  const plot = g.pane.locator('svg[data-stat-plot="tails"]');
  assert.equal(await plot.getAttribute("data-stat-x-scale"), null);
  assert.equal(await g.pane.locator(".stat-scale-note").count(), 0);
  assert.equal(await plot.locator(".stat-area").count(), 2);
  assert.equal(await plot.locator("[data-stat-cutoff]").count(), 2);
  const p = Number(await g.pane.locator('[data-stat-result="p"]').textContent());
  assert(Math.abs(p - 0.0455002638963584) < 1e-12);
}

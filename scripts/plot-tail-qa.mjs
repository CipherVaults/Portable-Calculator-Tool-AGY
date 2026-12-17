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
  await checkReadingOrder(scope);
  return figures.fraction;
}

async function checkReadingOrder(scope) {
  // Inspect individual glyph positions. Checking only textContent would
  // miss mirrored operators or cells aligned against the wrong edge.
  const shape = await scope.locator(".stat-result").evaluate(root => {
    const caption = root.querySelector('[data-stat-result="plot.right"]').parentNode.querySelector("span bdi");
    const glyph = i => {
      const range = document.createRange();
      range.setStart(caption.firstChild, i);
      range.setEnd(caption.firstChild, i + 1);
      return range.getBoundingClientRect().x;
    };
    const table = root.querySelector('[data-stat-table="anova"]');
    const rtl = getComputedStyle(table).direction === "rtl";
    const edge = cell => cell.querySelector("bdi").getBoundingClientRect()[rtl ? "left" : "right"];
    const headings = Array.from(table.tHead.rows[0].cells);
    const rows = Array.from(table.tBodies[0].rows);
    const columns = headings.slice(1).map((cell, i) =>
      Math.max(...rows.map(row => Math.abs(edge(cell) - edge(row.cells[i + 1])))));
    return {
      label: caption.textContent,
      leftToRight: glyph(0) < glyph(caption.textContent.length - 1) && getComputedStyle(caption).direction === "ltr",
      rowHeadings: rows.every(r => r.cells[0].scope === "row"),
      aligned: Math.max(...columns),
      split: rows.some(r => [...r.querySelectorAll('bdi[dir="ltr"]')].some(n => n.getClientRects().length > 1)),
      contained: table.parentNode.clientWidth <= root.clientWidth + 1,
    };
  });
  assert.equal(shape.label, "x ≥");
  assert(shape.leftToRight && shape.rowHeadings && !shape.split && shape.contained, JSON.stringify(shape));
  assert(shape.aligned <= 1.1, "Column misalignment " + shape.aligned);
}

// Check the actual paths, not just the number beside them. T with one
// degree of freedom has a central peak and extremely long, symmetric tails.
export async function checkSignedTail(scope, messages, number) {
  const chart = scope.locator('svg[data-stat-plot="tails"]');
  assert.equal(await chart.getAttribute("data-stat-x-scale"), "asinh");
  assert((await chart.getAttribute("aria-label")).includes(messages["lab.signedDensity"]));
  assert.equal(await scope.locator(".stat-scale-note").textContent(), messages["lab.signedDensity"]);
  const shape = await chart.evaluate(svg => {
    const baseline = Number(svg.querySelector(".stat-axis").getAttribute("y1"));
    const area = el => {
      const d = el.getAttribute("d");
      if (/NaN|Infinity/.test(d)) throw Error("Nonfinite signed density");
      const points = [...d.matchAll(/[ML]([-.0-9]+),([-.0-9]+)/g)].map(m => [Number(m[1]), baseline - Number(m[2])]);
      return points.slice(1).reduce((sum, [x,y], i) => sum + (x - points[i][0]) * (y + points[i][1]) / 2, 0);
    };
    const total = area(svg.querySelector("path.stat-line"));
    const shaded = [...svg.querySelectorAll("path.stat-area")].map(area);
    const labels = [...svg.querySelectorAll(".stat-tick:not(.stat-ordinate):not(.stat-cutoff-label)")]
      .map(t => ({ text: t.textContent, x: t.getBBox().x, width: t.getBBox().width })).sort((a,b) => a.x - b.x);
    return { parts: shaded.map(value => value / total), ticks: labels.map(t => t.text),
      separate: labels.every((t, i) => i === 0 || t.x > labels[i - 1].x + labels[i - 1].width) };
  });
  const ticks = shape.ticks.map(number);
  assert(ticks.length >= 5 && ticks.includes(0) && shape.separate, JSON.stringify(shape));
  assert(ticks.every((x,i) => x === -ticks[ticks.length - 1 - i]));
  assert.equal(shape.parts.length, 2);
  for (const fraction of shape.parts) assert(Math.abs(fraction - 0.25) < 0.0002, JSON.stringify(shape));
  const p = number(await scope.locator('[data-stat-result="p"]').textContent());
  assert.equal(p, 0.5);
  return shape.parts[0] + shape.parts[1];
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
  const labels = await plot.locator(".stat-tick:not(.stat-ordinate)").allTextContents();
  assert.equal(labels[2], "0");
  assert.equal(await g.pane.locator(".stat-scale-note").count(), 0);
  assert.equal(await plot.locator(".stat-area").count(), 2);
  assert.equal(await plot.locator("[data-stat-cutoff]").count(), 2);
  const p = Number(await g.pane.locator('[data-stat-result="p"]').textContent());
  assert(Math.abs(p - 0.0455002638963584) < 1e-12);
}

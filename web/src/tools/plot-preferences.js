// Only the view is stored here. Sampling, solving, trace positions and
// exported numeric values are independent of which guides are visible.
export const plotDefaults = Object.freeze({
  grid: "lines", axes: "scale", labels: true, equations: true, coordinates: true,
});

export function validPlotOptions(o) {
  return !!o && typeof o === "object" && !Array.isArray(o) &&
    Object.keys(o).length === Object.keys(plotDefaults).length &&
    Object.keys(plotDefaults).every(key => Object.hasOwn(o, key)) &&
    ["lines", "dots", "off"].includes(o.grid) && ["scale", "axes", "off"].includes(o.axes) &&
    [o.labels, o.equations, o.coordinates].every(value => typeof value === "boolean");
}

// Use integer multiples so a dense user pitch still covers both ends of
// the plot. Never accumulate step error or let underflow create a long loop.
function plotDivisions(lo, hi, pitch, count) {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  let step = pitch;
  if (!(step > 0) || !Number.isFinite(step)) {
    const target = span / count;
    const power = 10 ** Math.floor(Math.log10(target));
    const ratio = target / power;
    step = (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * power;
  }
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const stride = Math.max(1, Math.ceil((span / step) / 16));
  step *= stride;
  if (!Number.isFinite(step)) return [];
  const epsilon = Math.min(step / 4, 2 * Number.EPSILON * Math.max(Math.abs(lo), Math.abs(hi)));
  const first = Math.ceil((lo - epsilon) / step);
  const values = [];
  for (let i = 0; i <= 16; ++i) {
    const index = first + i;
    const raw = index * step;
    if (raw > hi + epsilon) break;
    const value = Math.max(lo, Math.min(hi, raw));
    if (value >= lo && Number.isFinite(value) && (!values.length || value > values.at(-1)))
      values.push(value === 0 ? 0 : value);
  }
  return values;
}

// LCD, workbench, settings preview and both export formats share this geometry.
// Grid lines never duplicate an axis, and switching the grid off leaves the
// user's chosen scale and coordinate axes intact.
export function plotGuides(view, scales, options, px, py, format) {
  const { xMin, xMax, yMin, yMax } = view;
  const lines = [], dots = [], ticks = [], marks = [];
  const across = plotDivisions(xMin, xMax, scales.xScale, 6);
  const down = plotDivisions(yMin, yMax, scales.yScale, 4);
  const showAxes = options.axes !== "off";
  const xVisible = showAxes && yMin <= 0 && yMax >= 0;
  const yVisible = showAxes && xMin <= 0 && xMax >= 0;
  const line = (x1, y1, x2, y2, axis) => lines.push({ path:[[x1,y1],[x2,y2]], axis });
  if (options.grid === "lines") {
    for (const x of across) if (x || !yVisible) line(x, yMin, x, yMax, false);
    for (const y of down) if (y || !xVisible) line(xMin, y, xMax, y, false);
  } else if (options.grid === "dots") {
    for (const x of across) for (const y of down) {
      if ((x || !yVisible) && (y || !xVisible)) dots.push([x, y]);
    }
  }
  if (xVisible) line(xMin, 0, xMax, 0, true);
  if (yVisible) line(0, yMin, 0, yMax, true);
  if (options.axes === "scale") {
    function scale(values, horizontal, project, other, onAxis) {
      // When zoomed in far from zero, seven digits can give adjacent marks
      // the same label. Increase precision only as much as the range needs.
      let precision = 7;
      if (values.length > 1) {
        const tolerance = (values[1] - values[0]) / 10000;
        while (precision < 17 && values.some(v => Math.abs(Number(v.toPrecision(precision)) - v) > tolerance))
          ++precision;
      }
      for (const value of values) {
        if (!value) continue;
        const at = project(value);
        ticks.push({ horizontal, at, text:format(value, precision) });
        if (!onAxis) continue;
        const cross = other(0);
        marks.push(horizontal ? [at, cross-2, at, cross+2] : [cross-2, at, cross+2, at]);
      }
    }
    scale(across, true, px, py, xVisible);
    scale(down, false, py, px, yVisible);
  }
  if (options.labels && showAxes) {
    if (xVisible && yVisible) ticks.push({ horizontal:true, at:px(0), text:format(0) });
    if (xVisible) ticks.push({ horizontal:true, at:px(xMax), text:"x" });
    if (yVisible) ticks.push({ horizontal:false, at:py(yMax), text:"y" });
  }
  return { lines, dots, ticks, marks };
}

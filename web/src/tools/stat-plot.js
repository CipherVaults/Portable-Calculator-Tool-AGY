import { SVG_NS } from "../icons.js";
import { formatLocaleScalarInput } from "../locale-number.js";

function statSvg(tag, attrs, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

// The shape is part of the key. It must survive grayscale printing and
// repeat in the legend even if the page theme differs from the graph paper.
function interactionPoint(index, x, y) {
  const shape = index % 6;
  const d = [
    "M-3.8 0a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0 -7.6 0Z",
    "M-3.6 -3.6h7.2v7.2h-7.2Z",
    "M0 -5L4.8 3.5H-4.8Z",
    "M0 -5L4.8 0L0 5L-4.8 0Z",
    "M-1.6 -4.8h3.2v3.2h3.2v3.2h-3.2v3.2h-3.2v-3.2h-3.2v-3.2h3.2Z",
    "M0 5L4.8 -3.5H-4.8Z",
  ][shape];
  return statSvg("path", {
    d, transform: `translate(${x},${y})`, class: "stat-group-point", "data-shape": shape,
  });
}

export function interactionKey(index) {
  const key = statSvg("svg", {
    class: "stat-group-key", viewBox: "-7 -7 14 14", "aria-hidden": "true",
  });
  const group = statSvg("g", { "data-channel": index % 6 });
  group.append(interactionPoint(index, 0, 0));
  key.append(group);
  return key;
}

function categoryTick(i, n) {
  if (n <= 5) return true;
  const step = (n - 1) / 4;
  return Math.round(Math.round(i / step) * step) === i;
}

// Every layer shares one data-space window. Only the chart marks are clipped when zooming.
export function statPlot(layers, { zoom, cursor, traceLayer, label }) {
  const width = 440,
    height = 195,
    right = 428,
    top = 10,
    bottom = 165;
  const svg = statSvg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": label,
    class: "stat-plot",
    "data-stat-plot": layers.map((l) => l.kind).join(" "),
  });
  svg.append(statSvg("title", {}, label));
  if (layers[0]?.kind === "pie") {
    let angle = -Math.PI / 2;
    layers[0].points.forEach(([id, fraction], index) => {
      if (!(fraction > 0)) return;
      const end = angle + fraction * Math.PI * 2;
      const point = (a, r) => [width / 2 + r * Math.cos(a), height / 2 + r * Math.sin(a)];
      const attrs = { class: "stat-slice", "data-channel": index % 6 };
      const mark =
        fraction >= 1
          ? statSvg("circle", { cx: width / 2, cy: height / 2, r: 88, ...attrs })
          : statSvg("path", {
              d: `M220,97.5 L${point(angle, 88)} A88,88 0 ${fraction > 0.5 ? 1 : 0},1 ${point(end, 88)} Z`,
              ...attrs,
            });
      mark.append(
        statSvg("title", {}, formatLocaleScalarInput(id) + " · " + formatLocaleScalarInput(Number((100 * fraction).toPrecision(5))) + "%"),
      );
      svg.append(mark);
      if (fraction >= 0.055) {
        const [x, y] = point((angle + end) / 2, 60);
        svg.append(
          statSvg(
            "text",
            { x, y, class: "stat-pie-label", "text-anchor": "middle" },
            formatLocaleScalarInput(id),
          ),
        );
      }
      angle = end;
    });
    return svg;
  }
  const source = layers.length === 1 && layers[0].kind === "tails" ? layers[0] : null;
  const logAxis = source?.xScale === "log10";
  const signedAxis = source?.xScale === "asinh";
  if (logAxis) {
    // Area must still represent probability. For u = log10(x), the height
    // is f(x) dx/du = f(x) x ln(10). Keep the original abscissae for labels.
    const points = source.points.map(([x, y]) => [Math.log10(x), y * x * Math.LN10]);
    const cut = x => Number.isFinite(x) ? (x > 0 ? Math.log10(x) : points[0][0]) : null;
    layers = [{ ...source, points, left: cut(source.left), right: cut(source.right) }];
    svg.setAttribute("data-stat-x-scale", "log10");
  } else if (signedAxis) {
    // u = asinh(x / 2). Since dx/du = hypot(2, x), multiply the density
    // by that derivative to preserve the probability represented by area.
    const cut = x => Number.isFinite(x) ? Math.asinh(x / 2) : null;
    const points = source.points.map(([x, y]) => [cut(x), y * Math.hypot(2, x)]);
    layers = [{ ...source, points, left: cut(source.left), right: cut(source.right) }];
    svg.setAttribute("data-stat-x-scale", "asinh");
  }
  let xMin = Infinity,
    xMax = -Infinity,
    yMin = Infinity,
    yMax = -Infinity;
  function include(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
    yMin = Math.min(yMin, y);
    yMax = Math.max(yMax, y);
  }
  for (const l of layers) {
    for (const pts of [l.points, l.overlay, l.curve, ...(l.series ?? [])])
      for (const [x, y] of pts ?? []) include(x, y);
    for (const [lo, hi, n] of l.bins ?? []) {
      include(lo, 0);
      include(hi, n);
    }
    if (l.kind === "box") {
      for (const x of [...(l.boxPlot ?? []), ...(l.outliers ?? [])]) {
        include(x, 0);
        include(x, 1);
      }
    }
    if (l.kind === "bar") {
      include(0.45, 0);
      include(l.points.length + 0.55, 0);
    }
    if (["density", "tails"].includes(l.kind) && l.points.length) include(l.points[0][0], 0);
  }
  if (!Number.isFinite(xMin)) return svg;
  const selected = layers[traceLayer];
  const at = cursor === null ? null : selected?.points?.[cursor];
  const spanX = ((xMax - xMin || Math.max(1, Math.abs(xMax) * 0.1)) * 1.07) / zoom;
  const spanY = ((yMax - yMin || Math.max(1, Math.abs(yMax) * 0.1)) * 1.13) / zoom;
  const xc = at && zoom > 1 ? at[0] : xMin / 2 + xMax / 2;
  const yc = at && zoom > 1 ? at[1] : yMin / 2 + yMax / 2;
  xMin = xc - spanX / 2;
  if (source?.xScale === "positive") xMin = Math.max(0, xMin);
  // Probability density cannot be negative. Keep the baseline visible
  // on first display without clipping the density or changing its scale.
  const density = yMin >= 0 && layers.every(l => l.kind === "density" || l.kind === "tails");
  yMin = density ? Math.max(0, yc - spanY / 2) : yc - spanY / 2;
  const number = (n) => formatLocaleScalarInput(Number(n.toPrecision(3)));
  const ordinates = Array.from({ length: 5 }, (_, i) => number(yMin + (spanY * i) / 4));
  // Reserve space for thin tails and negative or exponential labels.
  const left = Math.max(45, 9 + 7 * Math.max(...ordinates.map(text => text.length)));
  const px = (n) => left + ((n - xMin) / spanX) * (right - left);
  const py = (n) => bottom - ((n - yMin) / spanY) * (bottom - top);
  const line = (x1, y1, x2, y2, cls) => statSvg("line", { x1, y1, x2, y2, class: cls });
  const boxesOnly = layers.every((layer) => layer.kind === "box");
  const categories = layers[0]?.categories ?? (layers.length === 1 && layers[0].kind === "bar"
    ? layers[0].points.map(([category]) => category) : null);
  for (let i = 0; i <= 4; i++) {
    const x = left + ((right - left) * i) / 4,
      y = bottom - ((bottom - top) * i) / 4;
    if (!boxesOnly) svg.append(line(left, y, right, y, "stat-grid"));
    if (!categories && !logAxis && !signedAxis)
      svg.append(
        line(x, top, x, bottom, "stat-grid"),
        statSvg(
          "text",
          {
            x,
            y: bottom + 17,
            "text-anchor": i === 0 ? "start" : i === 4 ? "end" : "middle",
            class: "stat-tick",
          },
          number(xMin + (spanX * i) / 4),
        ),
      );
    if (!boxesOnly) svg.append(
      statSvg(
        "text",
        { x: left - 4, y: y + 4, "text-anchor": "end", class: "stat-tick stat-ordinate" },
        ordinates[i],
      ),
    );
  }
  if (logAxis) {
    // Anchor major gridlines to powers of ten, including 1 when visible.
    const step = Math.max(1, Math.ceil(spanX / 6));
    const first = Math.ceil(xMin / step) * step;
    for (let k = first; k <= xMin + spanX; k += step) {
      const x = px(k);
      const tick = Math.abs(k) >= 4 ? "1e" + k : 10 ** k;
      const anchor = x - left < 26 ? "start" : right - x < 26 ? "end" : "middle";
      svg.append(
        line(x, top, x, bottom, "stat-grid"),
        statSvg("text", { x, y: bottom + 17, "text-anchor": anchor, class: "stat-tick" },
          formatLocaleScalarInput(tick)),
      );
    }
  }
  if (signedAxis) {
    // Label the original x values. Mirror tick pairs around zero and leave
    // enough room for exponent signs even on a narrow, heavy-tailed chart.
    const tick = (x, value) => {
      svg.append(line(x, top, x, bottom, "stat-grid"), statSvg("text", {
        x, y: bottom + 17, "text-anchor": "middle", class: "stat-tick",
      }, formatLocaleScalarInput(value)));
    };
    tick(px(0), 0);
    let previous = 6;
    const radius = spanX / 2;
    for (const fraction of [0.27, 0.56, 0.85]) {
      const target = 2 * Math.sinh(radius * fraction);
      const base = 10 ** Math.floor(Math.log10(target));
      const mantissa = target / base;
      const v = Number(((mantissa < 1.5 ? 1 : mantissa < 3.5 ? 2 : mantissa < 7.5 ? 5 : 10) * base).toPrecision(1));
      const position = Math.asinh(v / 2);
      const distance = px(position) - px(0);
      const halfLabel = (String(v).length + 1) * 3.6;
      if (distance - halfLabel < previous + 6 || px(-position) - halfLabel < left) continue;
      tick(px(-position), -v);
      tick(px(position), v);
      previous = distance + halfLabel;
    }
  }
  if (categories)
    categories.forEach((level, i) => {
      if (layers[0].indexed) {
        // Cover both endpoints without squeezing a final tick into a
        // partial stride, even with hundreds of groups.
        if (!categoryTick(i, categories.length)) return;
      } else if (i % Math.ceil(categories.length / 6) !== 0 && i !== categories.length - 1) return;
      const x = px(i + 1);
      svg.append(
        line(x, top, x, bottom, "stat-grid"),
        statSvg(
          "text",
          {
            x,
            y: bottom + 17,
            "text-anchor": i === 0 ? "start" : i === categories.length - 1 ? "end" : "middle",
            class: "stat-tick",
          },
          layers[0].indexed ? "A[" + formatLocaleScalarInput(i + 1) + "]"
            : (layers[0].kind === "interaction" ? "A = " : "") + formatLocaleScalarInput(level),
        ),
      );
    });
  svg.append(line(left, bottom, right, bottom, "stat-axis"));
  if (!boxesOnly) svg.append(line(left, top, left, bottom, "stat-axis"));
  const marks = statSvg("svg", {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    viewBox: `${left} ${top} ${right - left} ${bottom - top}`,
    overflow: "hidden",
  });
  svg.append(marks);
  function path(points, close = false) {
    const d = points
      .map(([x, y], i) => (i ? "L" : "M") + px(x).toFixed(3) + "," + py(y).toFixed(3))
      .join(" ");
    return statSvg("path", { d: d + (close ? " Z" : ""), class: close ? "stat-area" : "stat-line" });
  }
  function rect(lo, hi, a, b, cls) {
    return statSvg("rect", {
      x: px(lo),
      y: Math.min(py(a), py(b)),
      width: Math.max(0.4, px(hi) - px(lo)),
      height: Math.max(0.4, Math.abs(py(a) - py(b))),
      class: cls,
    });
  }
  layers.forEach((l, i) => {
    const g = statSvg("g", { "data-channel": l.channel ?? i, "data-stat-layer": l.kind });
    marks.append(g);
    if (l.kind === "box" && l.boxPlot) {
      const [lo, q1, med, q3, hi] = l.boxPlot;
      for (const x of [lo, hi]) g.append(line(px(x), py(0.32), px(x), py(0.68), "stat-line"));
      g.append(
        line(px(lo), py(0.5), px(q1), py(0.5), "stat-line"),
        line(px(q3), py(0.5), px(hi), py(0.5), "stat-line"),
        rect(q1, q3, 0.25, 0.75, "stat-box"),
        line(px(med), py(0.25), px(med), py(0.75), "stat-line"),
      );
      for (const x of l.outliers)
        g.append(statSvg("circle", { cx: px(x), cy: py(0.5), r: 3, class: "stat-mark" }));
    } else if (l.kind === "histogram") {
      for (const [lo, hi, y] of l.bins) g.append(rect(lo, hi, 0, y, "stat-bar"));
    } else if (l.kind === "bar") {
      const groups = l.series?.length ? l.series : [l.points];
      groups.forEach((points, group) => {
        const band = 0.8 / groups.length;
        for (const [x, y] of points) {
          const bar = rect(x - 0.4 + group * band, x - 0.4 + (group + 1) * band, 0, y, "stat-bar");
          bar.setAttribute("data-channel", String((i + group) % 6));
          g.append(bar);
        }
      });
    } else if (["scatter", "qq", "regression"].includes(l.kind)) {
      for (const [x, y] of l.points)
        g.append(statSvg("circle", { cx: px(x), cy: py(y), r: 2.6, class: "stat-mark" }));
    } else {
      if (l.kind === "tails") {
        for (const [side, cut] of [
          ["left", l.left],
          ["right", l.right],
        ]) {
          if (!Number.isFinite(cut)) continue;
          const take = side === "left" ? (p) => p[0] <= cut : (p) => p[0] >= cut;
          const region = l.points.filter(take);
          if (region.length) g.append(path([[region[0][0], 0], ...region, [region.at(-1)[0], 0]], true));
          // A finite cutoff can have less than one display pixel of probability mass.
          // Keep its exact position visible without inflating the shaded density.
          const x = px(cut),
            base = py(0);
          g.append(line(x, top, x, base, "stat-tail-boundary"));
          const marker = statSvg("path", {
            d: `M${x - 3},${base - 6} L${x + 3},${base - 6} L${x},${base} Z`,
            class: "stat-mark",
            "data-stat-cutoff": side,
          });
          marker.append(
            statSvg("title", {}, (side === "left" ? "x ≤ " : "x ≥ ") + formatLocaleScalarInput(source[side])),
          );
          g.append(marker);
          if (logAxis && !(Number.isFinite(source.left) && Number.isFinite(source.right))) {
            const value = formatLocaleScalarInput(Number(source[side].toPrecision(7)));
            const space = value.length * 7 + 10;
            const anchors = x < (right + left) / 2 ? ["end", "start"] : ["start", "end"];
            const align = anchors.find(a => (a === "end" ? x - left : right - x) > space);
            if (align) {
              g.append(statSvg("text", {
                x: x + (align === "end" ? -5 : 5), y: top + 12,
                "text-anchor": align, class: "stat-tick stat-cutoff-label",
              }, value));
            }
          }
        }
      }
      if (l.points?.length) g.append(path(l.points));
      if (l.kind === "interaction") l.points.forEach(([x, y], j) => {
        if (l.points.length <= 30 || categoryTick(j, l.points.length))
          g.append(interactionPoint(i, px(x), py(y)));
      });
    }
    if (l.overlay?.length) g.append(path(l.overlay));
    if (l.curve?.length) g.append(path(l.curve));
  });
  if (at)
    marks.append(
      line(px(at[0]), top, px(at[0]), bottom, "stat-cursor"),
      statSvg("circle", { cx: px(at[0]), cy: py(at[1]), r: 4, class: "stat-trace" }),
    );
  return svg;
}

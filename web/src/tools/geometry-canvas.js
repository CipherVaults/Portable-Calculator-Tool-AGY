import { t, localizeDigits } from "../i18n.js";
import { SVG_NS } from "../icons.js";

function geoSvg(tag, attributes, content) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

export function geometryDisplay(value) {
  return Number.isFinite(value) ? localizeDigits(String(Number(value.toPrecision(11)))) : "—";
}

export function geometryCanvas() {
  return geoSvg("svg", {
    class: "geo-canvas", viewBox: "0 0 640 360", tabindex: 0, role: "group",
    "aria-label": t("geo.canvas"),
  });
}

export function geometryPointer(svg, event, camera) {
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  return [(point.x - 320) / camera.scale + camera.x, (180 - point.y) / camera.scale + camera.y];
}

export function paintGeometry(svg, scene, figure, camera, selection, cursor, recording, companion) {
  const { scale, x, y } = camera;
  svg.dataset.scale = String(scale);
  svg.dataset.cx = String(x);
  svg.dataset.cy = String(y);
  const project = ([a, b]) => [320 + (a - x) * scale, 180 - (b - y) * scale];
  const line = (a, b, cls) => geoSvg("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: cls });
  const plane = geoSvg("g", { "data-geo-plane": "" });
  const defs = geoSvg("defs", {});
  const prefix = companion ? "geo-companion-" : "geo-lcd-";
  svg.replaceChildren(defs, plane);
  const [ox, oy] = project([0, 0]);
  const base = 10 ** Math.floor(Math.log10(45 / scale));
  const step = [1, 2, 5, 10].map(k => k * base).find(v => v * scale >= 36);
  const spacing = step * scale;
  for (let i = (ox % spacing + spacing) % spacing; i <= 640; i += spacing) {
    plane.append(line([i, 0], [i, 360], "geo-grid"));
  }
  for (let i = (oy % spacing + spacing) % spacing; i <= 360; i += spacing) {
    plane.append(line([0, i], [640, i], "geo-grid"));
  }
  plane.append(line([0, oy], [640, oy], "geo-axis"), line([ox, 0], [ox, 360], "geo-axis"));
  if (ox >= 0 && ox < 620 && oy > 20 && oy < 350) {
    plane.append(geoSvg("text", { x: ox + 4, y: oy + 16, class: "geo-axis-label" }, localizeDigits("0")));
    if (ox + spacing < 600) plane.append(geoSvg("text", { x: ox + spacing + 2, y: oy + 16, class: "geo-axis-label" }, geometryDisplay(step)));
  }
  const trace = (points, cls) =>
    geoSvg("polyline", { points: points.map(p => project(p).join(",")).join(" "), class: cls });
  function shape(object) {
    const points = object.points.map(project), [a, b, c] = points;
    if (object.kind === "function") {
      const group = geoSvg("g", {});
      for (const path of object.paths || []) group.append(trace(path, "geo-stroke"));
      return group;
    }
    if (!a) return null;
    if (object.kind === "point") return geoSvg("circle", {
      cx: a[0], cy: a[1], r: 5, class: "geo-point", "data-x": object.points[0][0], "data-y": object.points[0][1],
    });
    if (object.kind === "circle") return geoSvg("circle", { cx: a[0], cy: a[1], r: object.radius * scale, class: "geo-stroke" });
    if (object.kind === "polygon") return geoSvg("polygon", { points: points.map(p => p.join(",")).join(" "), class: "geo-stroke" });
    if (!b) return null;
    if (object.kind === "quadratic" && c) {
      return geoSvg("path", { d: "M" + a.join(" ") + " Q" + b.join(" ") + " " + c.join(" "), class: "geo-stroke" });
    }
    if (object.kind === "arc" && c) {
      const u = Math.atan2(a[1] - b[1], b[0] - a[0]);
      const v = Math.atan2(a[1] - c[1], c[0] - a[0]);
      const large = (v - u + 2 * Math.PI) % (2 * Math.PI) > Math.PI ? 1 : 0;
      const radius = object.radius * scale;
      return geoSvg("path", { d: "M" + b.join(" ") + " A" + radius + " " + radius + " 0 " + large + " 0 " + c.join(" "), class: "geo-stroke" });
    }
    if (object.kind === "angle" && c) {
      const u = Math.atan2(a[1] - b[1], a[0] - b[0]);
      const v = Math.atan2(c[1] - b[1], c[0] - b[0]);
      const tip = angle => [b[0] + 20 * Math.cos(angle), b[1] + 20 * Math.sin(angle)];
      const group = geoSvg("g", {});
      group.append(geoSvg("path", { d: "M" + tip(u).join(" ") + " A20 20 0 0 " + (Math.sin(v - u) >= 0 ? 1 : 0) + " " + tip(v).join(" "), class: "geo-stroke" }),
        geoSvg("text", { x: b[0] + 22, y: b[1] + 18, class: "geo-label" }, geometryDisplay(object.value) + "°"));
      return group;
    }
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (["line", "ray"].includes(object.kind)) {
      // Clip by the viewport slabs, including lines whose defining points are offscreen.
      let lo = object.kind === "line" ? -Infinity : 0, hi = Infinity;
      for (const [start, delta, end] of [[a[0], dx, 640], [a[1], dy, 360]]) {
        if (!delta) { if (start < 0 || start > end) return null; continue; }
        const t0 = -start / delta, t1 = (end - start) / delta;
        lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
      }
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return null;
      return line([a[0] + lo * dx, a[1] + lo * dy], [a[0] + hi * dx, a[1] + hi * dy], "geo-stroke");
    }
    const segment = line(a, b, "geo-stroke");
    if (object.kind !== "vector") return segment;
    const group = geoSvg("g", {}), angle = Math.atan2(dy, dx);
    group.append(segment);
    for (const sign of [-1, 1]) {
      group.append(line(b, [b[0] - 13 * Math.cos(angle + sign * .42), b[1] - 13 * Math.sin(angle + sign * .42)], "geo-stroke"));
    }
    return group;
  }
  const metadata = new Map(figure.objects.map(o => [o.id, o]));
  const objects = (scene.objects || []).filter(o => !(metadata.get(o.id)?.hidden ?? o.hidden));
  const closed = id => objects.find(o => o.id === id && ["circle", "polygon"].includes(o.kind));
  figure.measures.forEach((measure, index) => {
    if (!["area", "intersectionArea"].includes(measure.kind)) return;
    const first = closed(measure.refs[0]);
    if (!first) return;
    const shade = shape(first);
    if (measure.kind === "intersectionArea") {
      const second = closed(measure.refs[1]);
      if (!second) return;
      const clip = geoSvg("clipPath", { id: prefix + "area" + index });
      const silhouette = shape(second);
      silhouette.removeAttribute("class");
      clip.append(silhouette);
      defs.append(clip);
      shade.setAttribute("clip-path", "url(#" + clip.id + ")");
    }
    shade.setAttribute("class", "geo-shade"); plane.append(shade);
  });
  const analytic = recording?.curve && shape(recording.curve);
  if (analytic) {
    analytic.setAttribute("class", "geo-locus");
    analytic.dataset.geoExactLocus = recording.curve.kind;
    plane.append(analytic);
  } else for (const points of recording?.paths || []) {
    const curve = trace(points, "geo-locus");
    curve.dataset.geoDenseLocus = "";
    plane.append(curve);
  }
  // The table records discrete points. Draw these as dots on the continuous
  // locus so a short table never draws a chord between distant positions.
  const sampled = analytic || recording?.paths;
  if (sampled) {
    const marker = geoSvg("marker", { id: prefix + "sample", markerUnits: "userSpaceOnUse",
      markerWidth: 5, markerHeight: 5, refX: 2.5, refY: 2.5 });
    marker.append(geoSvg("circle", { cx: 2.5, cy: 2.5, r: 1.8, class: "geo-sample-dot" }));
    defs.append(marker);
  }
  let run = [];
  for (const point of [...(recording?.locus || []), null]) {
    if (point) { run.push(point); continue; }
    if (run.length) {
      const curve = trace(run, sampled ? "geo-samples" : "geo-locus");
      if (sampled) {
        for (const position of ["start", "mid", "end"]) curve.setAttribute("marker-" + position, "url(#" + prefix + "sample)");
      }
      curve.dataset.geoLocus = "";
      plane.append(curve); run = [];
    }
  }
  for (const o of [...objects.filter(o => o.kind !== "point"), ...objects.filter(o => o.kind === "point")]) {
    const item = shape(o);
    if (!item) continue;
    item.dataset.geoObject = o.id;
    item.dataset.kind = o.kind;
    const meta = metadata.get(o.id) || o;
    if (/^curve[1-6]$/.test(meta.color || "")) item.dataset.geoColor = meta.color;
    item.classList.toggle("geo-selected", selection.includes(o.id));
    item.setAttribute("aria-label", meta.label || o.id);
    plane.append(item);
    if ((o.kind === "point" || meta.label) && o.points.length) {
      const [px, py] = project(o.points[0]);
      plane.append(geoSvg("text", { x: px + 8, y: py - 7, class: "geo-label" }, meta.label || o.id));
    }
  }
  const lookup = new Map(objects.map(o => [o.id, o]));
  for (const c of figure.constraints) {
    if (c.kind !== "angle" || c.value !== 90) continue;
    const [a, b, d] = c.refs.map(id => lookup.get(id)?.points[0]);
    if (!a || !b || !d) continue;
    const u = Math.atan2(b[1] - a[1], a[0] - b[0]), v = Math.atan2(b[1] - d[1], d[0] - b[0]);
    const [px, py] = project(b), size = 12;
    const first = [px + size * Math.cos(u), py + size * Math.sin(u)];
    const last = [px + size * Math.cos(v), py + size * Math.sin(v)];
    plane.append(geoSvg("polyline", { class: "geo-lock", points: [first, [first[0] + last[0] - px, first[1] + last[1] - py], last].map(p => p.join(",")).join(" ") }));
  }
  figure.measures.forEach((m, i) => {
    if (!Number.isFinite(scene.values[i])) return;
    const components = (m.refs || []).map(id => lookup.get(id));
    let at;
    if (m.kind === "distance" || m.kind === "length") {
      const [a, b] = m.kind === "distance" ? components.map(o => o?.points[0]) : (components[0]?.points || []);
      if (a && b) {
        const [ax, ay] = project(a), [bx, by] = project(b);
        at = [(ax + bx) / 2 + 5, (ay + by) / 2 - 7];
      }
    } else if (m.kind === "expression") at = [12, 23 + 17 * figure.measures.slice(0, i).filter(v => v.kind === "expression").length];
    if (at) plane.append(geoSvg("text", { x: at[0], y: at[1], class: "geo-annotation" },
      (m.kind === "expression" ? m.expression + " = " : "") + geometryDisplay(scene.values[i])));
  });
  if (cursor) {
    const [px, py] = project(cursor);
    plane.append(line([px - 7, py], [px + 7, py], "geo-cursor"), line([px, py - 7], [px, py + 7], "geo-cursor"));
  }
  if (!objects.length) {
    plane.append(geoSvg("text", { x: 320, y: 157, "text-anchor": "middle", class: "geo-prompt" }, t("geo.empty")));
  }
}

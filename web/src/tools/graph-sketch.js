// Store sketches in graph coordinates so resizing, zooming and Mini retain geometry.
export const sketchModes = [
  "tangent",
  "normal",
  "inverse",
  "point",
  "segment",
  "circle",
  "vertical",
  "horizontal",
  "pen",
  "text",
];

export function sketchGeometry(item, win) {
  const [x, y] = item.point;
  if (item.kind === "point" || item.kind === "text") return [];
  if (item.paths) return item.paths;
  if (item.kind === "segment") return [[item.point, item.end]];
  if (item.kind === "circle") {
    const r = Math.hypot(item.end[0] - x, item.end[1] - y);
    return [
      Array.from({ length: 97 }, (_, i) => [
        x + r * Math.cos((i * Math.PI) / 48),
        y + r * Math.sin((i * Math.PI) / 48),
      ]),
    ];
  }
  if (item.kind === "vertical" || item.vertical === true)
    return [
      [
        [x, win.yMin],
        [x, win.yMax],
      ],
    ];
  if (item.kind === "horizontal")
    return [
      [
        [win.xMin, y],
        [win.xMax, y],
      ],
    ];
  if (item.slope === null || !Number.isFinite(item.slope)) return [];
  const slope = item.slope;
  return [
    [
      [win.xMin, y + slope * (win.xMin - x)],
      [win.xMax, y + slope * (win.xMax - x)],
    ],
  ];
}

// A missing slope is never a horizontal line. Only the engine's explicit
// vertical status permits a null slope. A corner or a pole has no unique line.
export function derivativeLine(kind, result) {
  const point = result?.tracePoint;
  if (!Array.isArray(point) || point.length !== 2 ||
      !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
  const status = result.derivativeStatus ?? "finite";
  if (status !== "vertical" && (status !== "finite" || !Number.isFinite(result.slope))) return null;
  const normal = kind === "normal";
  const vertical = normal ? status === "finite" && result.slope === 0 : status === "vertical";
  const slope = vertical ? null : !normal ? result.slope : status === "vertical" ? 0 : -1 / result.slope;
  if (!vertical && !Number.isFinite(slope)) return null;
  return { kind, point:point.slice(), slope, vertical };
}

export async function placeSketch(doc, p, explore, repaint) {
  const kind = doc.sketchMode;
  const append = (item) => {
    if (doc.sketches.length < 80) doc.sketches.push(item);
    repaint();
  };
  if (!kind) return;
  if (kind === "pen") {
    if (doc.keyboardPen) {
      doc.keyboardPen = null;
      return;
    }
    const stroke = { kind, point: p, paths: [[p]] };
    append(stroke);
    doc.keyboardPen = stroke;
  } else if (["circle", "segment"].includes(kind)) {
    if (doc.sketchStart) {
      append({ kind, point: doc.sketchStart, end: p });
      doc.sketchStart = null;
    } else doc.sketchStart = p;
  } else if (kind === "inverse") {
    const selected = doc.functions[doc.selected]?.id;
    if (doc.result?.sample?.curves.some(c => c.id === selected && c.wave)) {
      doc.sketchNotice = "dense";
      repaint();
      return { rejected: true, status: "dense" };
    }
    doc.sketchNotice = "";
    const paths =
      doc.result?.sample?.curves
        .filter((c) => c.id === selected)
        .flatMap((c) => c.segments.map((path) => path.map(([a, b]) => [b, a]))) || [];
    if (paths.length) append({ kind, point: p, paths });
  } else if (kind === "tangent" || kind === "normal") {
    const horizontal = /^\s*x\s*(?:=|<|>|≤|≥)/i.test(doc.functions[doc.selected]?.expression || "");
    const { revision, selected } = doc;
    const result = await explore(horizontal ? p[1] : p[0]).catch(() => null);
    if (doc.sketchMode !== kind || doc.revision !== revision || doc.selected !== selected) return;
    const line = derivativeLine(kind, result);
    if (!line) {
      const status = result?.derivativeStatus;
      doc.sketchNotice = ["cusp", "domain_error"].includes(status) ? status : "unresolved";
      repaint();
      return { rejected: true, status: doc.sketchNotice };
    }
    doc.sketchNotice = "";
    append(line);
  } else append({ kind, point: p, text: kind === "text" ? doc.sketchText : "" });
}
export function bindSketch(canvas, doc, explore, repaint, onTangent) {
  let pen = null;
  const point = (e) => {
    const box = canvas.getBoundingClientRect(),
      w = doc.window;
    return [
      w.xMin + ((e.clientX - box.left) / box.width) * (w.xMax - w.xMin),
      w.yMax - ((e.clientY - box.top) / box.height) * (w.yMax - w.yMin),
    ];
  };
  function append(item) {
    if (doc.sketches.length < 80) doc.sketches.push(item);
    repaint();
  }
  canvas.addEventListener("pointerdown", async (e) => {
    if (!doc.sketchMode) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const kind = doc.sketchMode,
      p = point(e);
    if (kind === "pen") {
      if (doc.sketches.length >= 80) return;
      canvas.setPointerCapture(e.pointerId);
      pen = { kind, point: p, paths: [[p]] };
      append(pen);
    } else if (kind === "tangent" && onTangent) onTangent(p);
    else await placeSketch(doc, p, explore, repaint);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pen || pen.paths[0].length >= 512) return;
    pen.paths[0].push(point(e));
    repaint();
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
    canvas.addEventListener(event, () => {
      pen = null;
    });
}

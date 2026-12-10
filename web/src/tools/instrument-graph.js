/* One per-window graph document, rendered independently at LCD and companion resolution. */
import { engineCall, historySnapshot } from "../engine.js";
import { SVG_NS } from "../icons.js";
import { copyToClipboard, downloadTextFile } from "../dom.js";
import { escapeCsvRow } from "../storage-core.js";
import { normalizeAsciiDigits, localizeDigits, getCurrentLocale } from "../i18n.js";
import { parseLocalizedFiniteNumber } from "../locale-number.js";
import { placeSketch, bindSketch, sketchGeometry, sketchModes } from "./graph-sketch.js";
import { readGraphPalette } from "./graphing.js";

const INSTRUMENT_MAX_FUNCTIONS = 20;
const instrumentDefaultWindow = { xMin: -2.8, xMax: 2.8, yMin: -1.2, yMax: 1.2 };
const instrumentSubDigits = "₀₁₂₃₄₅₆₇₈₉";
function igSubscript(index) {
  return String(index + 1).replace(/\d/g, (d) => instrumentSubDigits[Number(d)]);
}
const instrumentSolveNames = {
  root: "graph.root",
  maximum: "lcd.maximum",
  minimum: "lcd.minimum",
  yIntercept: "graph.intercept",
  intersection: "graph.intersect",
  integral: "lcd.integral",
  areaBetween: "lcd.areaBetween",
};
const instrumentPresetList = {
  sin: [["sin(x)"], [-10, 10, -4, 4]],
  parabola: [["x^2-4"], [-8, 8, -8, 12]],
  tan: [["tan(x)"], [-6, 6, -10, 10]],
  reciprocal: [["1/x"], [-10, 10, -10, 10]],
  damped: [["exp(-x^2/4)*cos(4x)"], [-6, 6, -1.6, 1.6]],
  intersect: [
    ["x^2", "2x+3"],
    [-6, 6, -4, 12],
  ],
};
function igElement(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function igNumber(value) {
  if (!Number.isFinite(value)) return "—";
  return localizeDigits(String(Number(value.toPrecision(7))));
}
function igFormula(source) {
  const superscript = {
    0: "⁰",
    1: "¹",
    2: "²",
    3: "³",
    4: "⁴",
    5: "⁵",
    6: "⁶",
    7: "⁷",
    8: "⁸",
    9: "⁹",
    "-": "⁻",
  };
  return localizeDigits(
    source
      .replace(/\^(-?\d+)(?![.\d])/g, (_, power) => Array.from(power, (c) => superscript[c]).join(""))
      .replace(/\*/g, "×")
      .replace(/-/g, "−"),
  );
}
function igDocument(app, sharedFunctions = null) {
  const rectangular = app === "graph";
  const isShared = app === "graph" || app === "dynamic";
  const initialFunctions =
    isShared && Array.isArray(sharedFunctions) && sharedFunctions.length
      ? sharedFunctions.map((f) => ({ ...f }))
      : (rectangular ? ["x^3-x", "x/5-0.5"] : [app === "dynamic" ? "A*x^2" : "sin(t)"]).map((expression, i) => ({
          id: "f" + (i + 1),
          expression,
          enabled: true,
          ...(app === "projected" ? { xExpression: "cos(t)" } : {}),
        }));
  return {
    functions: initialFunctions,
    window: rectangular ? { ...instrumentDefaultWindow } : { xMin: -4, xMax: 4, yMin: -3, yMax: 3 },
    angleUnit: "rad",
    plotType: app === "projected" ? "parametric" : "rect",
    parameterMin: 0,
    parameterMax: 2 * Math.PI,
    tableStart: rectangular ? -1 : 0,
    tableStep: rectangular ? 0.5 : 0.25,
    count: 5,
    row: 1,
    selected: 0,
    trace: rectangular ? -0.5 : 0,
    traceActive: false,
    bounds: [-1, 0],
    input: 0,
    action: rectangular ? "integral" : "",
    region:"union", coefficient:1, modifyCoefficients:{}, modifyKey:"A", modifyStep:1, modify:false, sketchMode:"", sketchNotice:"", sketches:[], sketchText:"P",
    parameter: { id: "A", start: -1, end: 1, step: 1 },
    frame: 0,
    coefficients: [4, 0, 9, 0, 0, -36],
    solutionIndex: 0,
    result: null,
    error: "",
    revision: 0,
    drafts: new Map(),
  };
}
function igPaint(canvas, doc, compact, allocation) {
  const { width, height } = allocation || canvas.getBoundingClientRect();
  if (width < 1 || height < 1) return;
  const ratio = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(width * ratio)),
    h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const p = readGraphPalette();
  const sample = doc.result?.sample,
    solve = doc.result?.solution;
  const view = doc.window;
  const px = (x) => ((x - view.xMin) / (view.xMax - view.xMin)) * width;
  const py = (y) => ((view.yMax - y) / (view.yMax - view.yMin)) * height;
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, width, height);
  const stroke = (path, color, weight) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.beginPath();
    path.forEach(([x, y], i) => {
      if (i) ctx.lineTo(px(x), py(y));
      else ctx.moveTo(px(x), py(y));
    });
    ctx.stroke();
  };
  const textSize = compact ? Math.max(7, Math.min(11, width / 32)) : 12;
  ctx.font = textSize + "px " + p.fontMono;
  for (const vertical of [true, false]) {
    const min = vertical ? view.xMin : view.yMin,
      max = vertical ? view.xMax : view.yMax;
    const target = (max - min) / (vertical ? 6 : 4);
    const power = 10 ** Math.floor(Math.log10(target));
    const step =
      (target / power <= 1 ? 1 : target / power <= 2 ? 2 : target / power <= 5 ? 5 : 10) * power;
    for (let j = 0, start = Math.ceil(min / step) * step; j < 16; j++) {
      const at = start + j * step;
      if (at > max) break;
      const path = vertical
        ? [
            [at, view.yMin],
            [at, view.yMax],
          ]
        : [
            [view.xMin, at],
            [view.xMax, at],
          ];
      const axis = Math.abs(at) < step * 0.001;
      stroke(path, axis ? p.axis : p.gridMajor, axis ? 1.1 : 0.8);
      if (!axis && (vertical || !compact)) {
        ctx.fillStyle = p.textMuted;
        ctx.fillText(
          igNumber(at),
          vertical ? px(at) + 2 : 3,
          vertical ? Math.min(height - 1, Math.max(textSize, py(0) + textSize + 1)) : py(at) - 2,
        );
      }
    }
  }
  if (doc.result?.explore) {
    const {grid:[cols,rows],regionRuns}=doc.result.explore;
    ctx.save();ctx.globalAlpha=0.26;
    for(const [row,start,end,mask] of regionRuns) {
      for(let i=0; (mask>>>i)!==0; i++) if(mask & (1<<i)) {
        ctx.fillStyle=p.curves[i%p.curves.length];ctx.fillRect(start*width/cols,row*height/rows,(end-start)*width/cols,height/rows);
      }
    }
    ctx.restore();
  }
  for (const polygon of solve?.polygons || []) {
    ctx.beginPath();
    polygon.forEach(([x, y], i) => {
      if (i) ctx.lineTo(px(x), py(y));
      else ctx.moveTo(px(x), py(y));
    });
    ctx.closePath();
    ctx.fillStyle = p.shade;
    ctx.fill();
    if (compact) {
      ctx.save();
      ctx.clip();
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = p.curves[doc.selected % 6];
      ctx.beginPath();
      for (let x = 0; x < width; x += 6) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      ctx.stroke();
      ctx.restore();
    }
  }
  for (const [i, curve] of (sample?.curves || []).entries()) {
    ctx.setLineDash(curve.dashed ? [4,3] : []);
    for (const path of curve.segments) stroke(path, p.curves[i % 6], compact ? 1.55 : 2.2);
    ctx.setLineDash([]);
  }
  for(const item of doc.sketches) {
    for(const path of sketchGeometry(item,view)) stroke(path,p.gold,1.6);
    if(item.kind==="point"){ctx.beginPath();ctx.arc(px(item.point[0]),py(item.point[1]),3,0,2*Math.PI);ctx.fillStyle=p.gold;ctx.fill();}
    if(item.kind==="text"){ctx.fillStyle=p.gold;ctx.fillText(item.text,px(item.point[0]),py(item.point[1]));}
  }
  if(doc.sketchMode && doc.sketchCursor) {
    const [x,y]=doc.sketchCursor;
    ctx.strokeStyle=p.crosshair;ctx.lineWidth=1;ctx.beginPath();
    ctx.moveTo(px(x)-5,py(y));ctx.lineTo(px(x)+5,py(y));ctx.moveTo(px(x),py(y)-5);ctx.lineTo(px(x),py(y)+5);ctx.stroke();
  }
  const point = solve?.points?.[doc.solutionIndex] || doc.result?.tracePoint;
  if (point?.every(Number.isFinite)) {
    const [x, y] = point;
    if (doc.traceActive) {
      ctx.save();
      ctx.setLineDash([2, 3]);
      stroke(
        [
          [x, view.yMin],
          [x, view.yMax],
        ],
        p.crosshair,
        0.9,
      );
      stroke(
        [
          [view.xMin, y],
          [view.xMax, y],
        ],
        p.crosshair,
        0.9,
      );
      ctx.restore();
    }
    ctx.fillStyle = p.curves[doc.selected % 6];
    ctx.beginPath();
    ctx.arc(px(x), py(y), compact ? 2.4 : 3.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  if (compact) {
    ctx.font = textSize + "px " + p.fontUi;
    (sample?.curves || []).slice(0, 3).forEach((curve, i) => {
      const formula = curve.expression;
      if (!formula) return;
      ctx.fillStyle = p.curves[i % 6];
      ctx.fillText(
        "y" + igSubscript(i) + "  " + igFormula(formula),
        5,
        (i + 1) * (textSize + 2),
        width * 0.56,
      );
    });
  }
}

export function createInstrumentGraph({
  t,
  onChange = () => {},
  recordHistory,
  publishVariable = () => {},
  surface = "main",
  settings = () => ({}),
}) {
  const docs = new Map();
  let sharedFunctions = ["x^3-x", "x/5-0.5"].map((expression, i) => ({
    id: "f" + (i + 1),
    expression,
    enabled: true,
  }));
  let app = "graph",
    tab = "graph",
    companionTab = "graph",
    lcd = null,
    companion = null;
  let currentForm = null,
    timer = null,
    pending = 0,
    observer = null,
    submitTab = null;
  const getDoc = (targetApp = app) => {
    if (!docs.has(targetApp)) docs.set(targetApp, igDocument(targetApp, sharedFunctions));
    return docs.get(targetApp);
  };
  function syncSharedFunctions(nextFunctions, sourceApp = null) {
    sharedFunctions = nextFunctions.slice(0, INSTRUMENT_MAX_FUNCTIONS).map((f, i) => ({
      id: typeof f.id === "string" && f.id ? f.id : "f" + (i + 1),
      expression: String(f.expression || ""),
      enabled: f.enabled !== false,
    }));
    for (const peerId of ["graph", "dynamic"]) {
      const peer = docs.get(peerId);
      if (!peer) continue;
      peer.functions = sharedFunctions.map((f) => ({ ...f }));
      const firstEnabled = peer.functions.findIndex((f) => f.enabled && f.expression.trim());
      if (peer.selected >= peer.functions.length || !peer.functions[peer.selected]?.enabled) {
        peer.selected = firstEnabled >= 0 ? firstEnabled : 0;
      }
      if (peerId !== sourceApp) {
        peer.drafts.delete("functions");
        peer.result = null;
        peer.error = "";
      }
    }
  }
  function resolveBoundaryExpression(rawExpr, d) {
    const trimmed = String(rawExpr || "").trim();
    if (!trimmed) return { ok: false, reason: t("graph.noSolution") };
    if (/^\s*x\s*(?:<=|>=|≤|≥|<|>|=)/i.test(trimmed)) {
      return { ok: false, reason: t("graph.solveUnsupportedHorizontal") };
    }
    if (/\[[^\]]*=/.test(trimmed)) {
      return { ok: false, reason: t("graph.solveUnsupportedFamily") };
    }
    if (/\by(?:[1-9]|1\d|20)\b/i.test(trimmed)) {
      return { ok: false, reason: t("graph.solveUnsupportedComposite") };
    }
    let body = trimmed;
    let domain = null;
    const bracketAt = body.lastIndexOf("[");
    if (bracketAt >= 0 && body.endsWith("]")) {
      const inside = body.slice(bracketAt + 1, -1).split(",").map((s) => Number(s.trim()));
      if (inside.length === 2 && inside.every(Number.isFinite) && inside[0] < inside[1]) {
        domain = inside;
        body = body.slice(0, bracketAt).replace(/,\s*$/, "").trim();
      } else {
        return { ok: false, reason: t("graph.solveUnsupported") };
      }
    }
    const rel = /^\s*y\s*(<=|>=|≤|≥|<|>|=)\s*/i.exec(body);
    const isInequality = Boolean(rel && rel[1] !== "=");
    let rhs = rel ? body.slice(rel[0].length).trim() : body;
    if (!rhs) return { ok: false, reason: t("graph.noSolution") };
    const coefs = coefficientNames(d);
    if (coefs.length) {
      rhs = rhs.replace(/(?<![A-Za-z])([A-DF-WZ])(?=x|y|sin|cos|tan|\b)/g, (m, k) => {
        if (!coefs.includes(k)) return m;
        const val = d.modifyCoefficients[k] ?? (k === "A" ? d.coefficient : 0);
        return "(" + String(val) + ")";
      });
    }
    return { ok: true, expression: rhs, isInequality, relation: rel?.[1] || "=", domain };
  }
  function assessSolveCapability(d, actionName) {
    const selected = d.functions[d.selected] || d.functions.find((f) => f.enabled);
    if (!selected) return { supported: false, reason: t("graph.noSolution") };
    const selCheck = resolveBoundaryExpression(selected.expression, d);
    if (!selCheck.ok) return { supported: false, reason: selCheck.reason };
    if (selCheck.isInequality && ["integral", "areaBetween", "absoluteIntegral"].includes(actionName)) {
      return { supported: false, reason: t("graph.solveUnsupportedInequalityIntegral") };
    }
    let otherFn = null;
    let otherCheck = null;
    if (["intersection", "areaBetween"].includes(actionName)) {
      otherFn =
        d.functions.find((f) => f.id === d.other && f.enabled) ||
        d.functions.find((f) => f.id !== selected.id && f.enabled);
      if (!otherFn) return { supported: false, reason: t("graph.noSolution") };
      otherCheck = resolveBoundaryExpression(otherFn.expression, d);
      if (!otherCheck.ok) return { supported: false, reason: otherCheck.reason };
    }
    const solveFunctions = [{ id: selected.id, expression: selCheck.expression, enabled: true }];
    if (otherFn && otherCheck?.ok) {
      solveFunctions.push({ id: otherFn.id, expression: otherCheck.expression, enabled: true });
    }
    const win = { ...d.window };
    if (selCheck.domain) {
      win.xMin = Math.max(win.xMin, selCheck.domain[0]);
      win.xMax = Math.min(win.xMax, selCheck.domain[1]);
      if (!(win.xMin < win.xMax)) return { supported: false, reason: t("graph.noSolution") };
    }
    return {
      supported: true,
      boundary: selCheck.isInequality || Boolean(otherCheck?.isInequality),
      request: {
        functions: solveFunctions,
        window: win,
        angleUnit: d.angleUnit,
        selectedId: selected.id,
        action: actionName,
        ...(["intersection", "areaBetween"].includes(actionName) ? { otherId: otherFn?.id } : {}),
        ...(["integral", "areaBetween", "absoluteIntegral"].includes(actionName)
          ? { bounds: d.bounds }
          : {}),
        ...(["xCal", "yCal"].includes(actionName) ? { input: d.input } : {}),
      },
    };
  }
  function dynamicFunctionsForRequest(d) {
    const out = [];
    for (const f of d.functions) {
      if (!f.enabled) continue;
      const expr = String(f.expression || "").trim();
      if (!expr || /^\s*x\s*(?:<=|>=|≤|≥|<|>|=)/i.test(expr)) continue;
      const stripped = expr.replace(/^\s*y\s*(?:<=|>=|≤|≥|<|>|=)\s*/i, "").replace(/,?\s*\[[^\]]+\]\s*$/, "").trim();
      if (stripped) out.push({ id: f.id, expression: stripped, enabled: true });
    }
    return out.length ? out : [{ id: "f1", expression: "A*x^2", enabled: true }];
  }
  const label = (action) =>
    instrumentSolveNames[action]
      ? t(instrumentSolveNames[action])
      : action === "xCal"
        ? "X-Cal"
        : "Y-Cal";
  async function call(op, data) {
    const reply = await engineCall(op, data);
    if (reply.ok !== "true") throw new Error(reply.error?.message || t("graph.noSolution"));
    return reply.result;
  }
  function solveRequest(d) {
    const selected = d.functions[d.selected];
    const other =
      d.functions.find((f) => f.id === d.other && f.enabled) ||
      d.functions.find((f) => f.id !== selected.id && f.enabled);
    return {
      functions: d.functions,
      window: d.window,
      angleUnit: d.angleUnit,
      selectedId: selected.id,
      action: d.action,
      ...(["intersection", "areaBetween"].includes(d.action) ? { otherId: other?.id } : {}),
      ...(["integral", "areaBetween", "absoluteIntegral"].includes(d.action)
        ? { bounds: d.bounds }
        : {}),
      ...(["xCal", "yCal"].includes(d.action) ? { input: d.input } : {}),
    };
  }
  function coefficientNames(d) {
    const names=new Set();
    for(const f of d.functions){
      const source=f.expression.split("[")[0].replace(/\d(?:\.\d*)?E[+-]?\d+/g,"");
      for(const m of source.matchAll(/(?<![A-Za-z])([A-DF-WZ])(?=x|y|sin|cos|tan|\b)/g))names.add(m[1]);
    }
    return [...names];
  }
  function exploreRequest(d,trace=d.trace) {
    return {functions:d.functions,angleUnit:d.angleUnit,window:d.window,region:d.region,coefficient:d.coefficient,
      coefficients:Object.fromEntries(coefficientNames(d).map(k=>[k,d.modifyCoefficients[k]??(k==="A"?d.coefficient:0)])),xs:Array.from({length:d.count},(_,i)=>d.tableStart+i*d.tableStep),trace,selected:d.selected};
  }
  async function refresh() {
    const d = getDoc(),
      token = ++pending,
      active = app;
    d.revision++;
    d.error = "";
    d.loading = token;
    const base = { functions: d.functions, angleUnit: d.angleUnit };
    let sample,
      table,
      solution = null,
      conic = null,
      tracePoint = null,
      frames = null, explore = null;
    try {
      if (active === "conic") {
        conic = await call("graph.conic.analyze", {
          model: "general",
          coefficients: d.coefficients,
          window: d.window,
          pixelWidth: 512,
        });
        sample = { curves: [{ segments: conic.segments }] };
      } else if (active === "dynamic") {
        frames = await call("graph.dynamic.frame", {
          functions: dynamicFunctionsForRequest(d),
          angleUnit: d.angleUnit,
          parameter: d.parameter,
          frameIndex: d.frame,
          window: d.window,
          pixelWidth: 512,
        });
        sample = frames.sample;
      } else if (active === "graph" && (d.modify || coefficientNames(d).length || d.functions.some(f=>/^\s*[xy]\s*(?:[<>≤≥]|=)/i.test(f.expression) || /\[|\by\d|\bA(?:x|y)?\b/i.test(f.expression)))) {
        explore=await call("graph.explore", exploreRequest(d));
        sample={curves:explore.curves};table=explore.table;tracePoint=explore.tracePoint;
        if (d.action) {
          const capability = assessSolveCapability(d, d.action);
          if (!capability.supported) {
            solution = { error: capability.reason, points: [], intervals: [], polygons: [] };
          } else {
            try {
              solution = await call("graph.solve", capability.request);
              if (capability.boundary) solution = { ...solution, boundary: true };
            } catch (err) {
              solution = { error: String(err.message || err), points: [], intervals: [], polygons: [] };
            }
          }
        }
      } else {
        const projected = active === "projected";
        const result = await Promise.all([
          call("graph.sample", {
            ...base,
            ...d.window,
            pixelWidth: 640,
            plotType: d.plotType,
            ...(projected ? { parameterMin: d.parameterMin, parameterMax: d.parameterMax } : {}),
          }),
          projected
            ? call("graph.projectedTable", {
                ...base,
                plotType: d.plotType,
                parameterStart: d.tableStart,
                parameterStep: d.tableStep,
                count: d.count,
              })
            : call("graph.table", { ...base, xStart: d.tableStart, xStep: d.tableStep, count: d.count }),
          call("graph.trace", { ...base, x: d.trace, plotType: d.plotType }),
        ]);
        [sample, table] = result;
        const tp = result[2].values[d.selected];
        if (tp?.y != null) tracePoint = [tp.xCoordinate ?? d.trace, tp.y];
        if (d.action && !projected) {
          try {
            solution = await call("graph.solve", solveRequest(d));
          } catch (err) {
            solution = { error: String(err.message || err), points: [], intervals: [], polygons: [] };
          }
        }
      }
      const error = sample?.curves.find((c) => c.error)?.error;
      if (error) throw new Error(error.message);
      if (token !== pending || active !== app) return;
      d.result = { sample, table, solution, conic, frames, tracePoint, explore };
      if (active==="graph" && table) publishVariable("FResult",table.rows.map(row=>[row.x,...row.values]));
    } catch (err) {
      if (token !== pending || active !== app) return;
      d.error = String(err.message || err);
      d.result = null;
    }
    d.loading = 0;
    render();
  }
  function switchTab(next) {
    if (next !== "parameters") currentForm = null;
    tab = next;
    onChange(next);
    render();
  }
  let pendingPaint = 0;
  function repaint() {
    if (pendingPaint) return;
    pendingPaint = requestAnimationFrame(() => {
      pendingPaint = 0;
      for (const host of [lcd, companion]) {
        if (!host) continue;
        for (const c of host.querySelectorAll("canvas[data-instrument-graph]"))
          igPaint(c, getDoc(), host === lcd);
      }
    });
  }
  function canvasView(host, compact) {
    const wrap = igElement("div", "ig-plot"),
      canvas = igElement("canvas", "ig-canvas");
    canvas.dataset.instrumentGraph = app;
    canvas.setAttribute("aria-label", t("graph.title"));
    canvas.tabIndex = 0;
    const activeDoc=getDoc();
    const onSketchUpdate = () => (activeDoc.sketchNotice ? render() : repaint());
    if(app==="graph") bindSketch(canvas,activeDoc,trace=>call("graph.explore",exploreRequest(activeDoc,trace)),onSketchUpdate);
    canvas.addEventListener("pointerdown", (e) => {
      const d = getDoc(),
        rect = canvas.getBoundingClientRect();
      const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      d.trace =
        d.plotType === "rect"
          ? d.window.xMin + fraction * (d.window.xMax - d.window.xMin)
          : d.parameterMin + fraction * (d.parameterMax - d.parameterMin);
      d.action = "";
      d.traceActive = true;
      refresh();
    });
    canvas.addEventListener("keydown", (e) => {
      if (!compact && e.key.startsWith("Arrow")) {
        e.preventDefault();
        move(e.key.slice(5));
      }
    });
    wrap.append(canvas);
    host.append(wrap);
    observer?.observe(canvas);
    const d = getDoc(),
      sol = d.result?.solution;
    const point = sol?.points?.[d.solutionIndex] || d.result?.tracePoint;
    let readout = "";
    if (d.sketchNotice) readout = t("graph.noTangent");
    else if (d.sketchMode) readout = t("bundle." + d.sketchMode);
    else if (d.modify) readout = d.modifyKey + " = " + igNumber(d.modifyCoefficients[d.modifyKey] ?? (d.modifyKey === "A" ? d.coefficient : 0));
    else if (sol?.error) readout = sol.error;
    else if (d.showSolution && sol?.integral != null) readout = "∫ = " + igNumber(sol.integral);
    else if (d.result?.frames) readout = d.parameter.id + " = " + igNumber(d.result.frames.parameterValue);
    else if (d.action && sol && sol.integral == null)
      readout = sol.intervals.length
        ? "≡"
        : point && sol.points.length
          ? label(d.action) +
            (sol.boundary ? " (" + t("graph.boundaryTag") + ")" : "") +
            "  (" +
            point.map(igNumber).join(", ") +
            ")"
          : t("graph.noSolution");
    else if (d.traceActive && point) readout = "(" + point.map(igNumber).join(", ") + ")";
    if (readout) wrap.append(igElement("output", "ig-readout", readout));
  }
  function displayTable(host, compact) {
    const d = getDoc(),
      tb = d.result?.table;
    if (!tb) return;
    const table = igElement("table", "ig-table"),
      thead = igElement("thead"),
      header = igElement("tr");
    const projected = app === "projected";
    const horizontal=d.result?.explore?.curves;
    const parameter=horizontal?.every(c=>c.horizontal)?"y":horizontal?.some(c=>c.horizontal)?"x / y":"x";
    for (const title of [
      projected ? "t" : parameter,
      ...(d.result?.explore ? d.result.explore.curves.map(c=>(c.horizontal?"x":"y")+c.id.slice(1)) : d.functions.flatMap((_, i) =>
        projected
          ? ["x" + igSubscript(i), "y" + igSubscript(i)]
          : ["y" + igSubscript(i)],
      )),
    ]) {
      header.append(igElement("th", null, title));
    }
    thead.append(header);
    table.append(thead);
    const body = igElement("tbody");
    const start = compact ? Math.max(0, Math.min(d.row - 2, tb.rows.length - 5)) : 0;
    tb.rows.slice(start, compact ? start + 5 : tb.rows.length).forEach((r, i) => {
      const ri = start + i,
        tr = igElement("tr");
      tr.dataset.row = String(ri);
      tr.classList.toggle("ig-picked", d.row === ri);
      for (const val of [
        r.x,
        ...(projected ? r.values.flatMap((v) => [v.xCoordinate, v.y]) : r.values),
      ]) {
        tr.append(igElement("td", null, igNumber(val)));
      }
      tr.tabIndex = ri === d.row ? 0 : -1;
      const select = () => {
        d.row = ri;
        d.trace = r.x;
        d.traceActive = true;
        refresh();
      };
      tr.addEventListener("click", select);
      tr.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          select();
        }
      });
      body.append(tr);
    });
    table.append(body);
    host.append(table);
  }
  function formView(host) {
    const d = getDoc(),
      form = igElement("form", "ig-form");
    let kind =
      tab === "functions"
        ? "functions"
        : currentForm || { conic: "conic", projected: "projected", dynamic: "dynamic" }[app] || "window";
    if (app === "conic" && kind === "functions") kind = "conic";
    const inputs = new Map(),
      draft = d.drafts.get(kind) || new Map();
    const field = (key, text, value, choices) => {
      const l = igElement("label", "ig-field");
      l.append(igElement("span", null, text));
      const input = igElement(choices ? "select" : "input");
      if (choices) {
        for (const [id, name] of choices) {
          const op = igElement("option", null, name);
          op.value = id;
          input.append(op);
        }
      } else {
        input.type = "text";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.maxLength = 512;
      }
      input.value = draft.has(key) ? draft.get(key) : String(value);
      input.dataset.graphField = key;
      inputs.set(key, input);
      const edited = () => {
        draft.set(key, input.value);
        d.drafts.set(kind, draft);
        form.dataset.dirty = "true";
      };
      input.addEventListener("input", edited);
      input.addEventListener("change", edited);
      if (draft.size) form.dataset.dirty = "true";
      l.append(input);
      form.append(l);
    };
    const val = (k) => normalizeAsciiDigits(inputs.get(k)?.value.trim() || "");
    const num = (k) => {
      const parsed = parseLocalizedFiniteNumber(inputs.get(k)?.value || "", getCurrentLocale());
      return parsed.ok && !parsed.empty ? parsed.number : NaN;
    };
    if (kind === "functions") {
      if (app === "projected")
        field(
          "plotType",
          t("graph.plotType"),
          d.plotType,
          ["parametric", "polar"].map((x) => [x, t("graph." + x)]),
        );
      const isSharedBank = app === "graph" || app === "dynamic";
      const total = isSharedBank
        ? Math.min(INSTRUMENT_MAX_FUNCTIONS, Math.max(2, d.functions.length + 1))
        : 1;
      for (let i = 0; i < total; i++) {
        if (app === "projected") field("x" + i, "x(t)", d.functions[i]?.xExpression || "cos(t)");
        const original=d.functions[i]?.expression || "";
        const relation=app==="graph" ? /^\s*([xy])\s*(<=|>=|≤|≥|<|>|=)\s*/i.exec(original) : null;
        if(app==="graph"){
          const sign=(relation?.[2]||"=").replace("≤","<=").replace("≥",">=");
          const axis=relation?.[1]?.toLowerCase()||"y";
          field("relation"+i,"ƒ"+igSubscript(i),axis+sign,["y","x"].flatMap(a=>["=","<",">","<=",">="].map(s=>[a+s,a+s.replace("<=","≤").replace(">=","≥")])));
        }
        field("y" + i,app === "projected" ? "y(t) / r(θ)" : "ƒ" + igSubscript(i),
          relation ? original.slice(relation[0].length) : original);
        if(app==="graph"){
          const row=igElement("div","ig-function-row"), expr=inputs.get("y"+i), symbol=inputs.get("relation"+i);
          const exprLabel=expr.parentElement,symbolLabel=symbol.parentElement;
          expr.setAttribute("aria-label","ƒ"+igSubscript(i)+"(t)");
          symbol.setAttribute("aria-label",t("graph.plotType")+" "+String(i+1));
          row.append(symbolLabel,exprLabel);form.append(row);
        }
      }
      if (app==="graph") field("region",t("bundle.region"),d.region,[["union","∪"],["intersection","∩"]]);
    } else if (kind === "modifySetup") {
      field("increment","Δ",d.modifyStep);
    } else if (kind === "sketchText") {
      field("text",t("bundle.text"),d.sketchText);
    } else if (kind === "conic") {
      form.append(igElement("div", "ig-equation", "Ax² + Bxy + Cy² + Dx + Ey + F = 0"));
      for (const [i, key] of Array.from("ABCDEF").entries()) field(key, key, d.coefficients[i]);
    } else if (kind === "window") {
      for (const [key, value] of Object.entries(d.window)) field(key, t("graph." + key), value);
    } else if (kind === "table") {
      field("start", t("graph.tableStart"), d.tableStart);
      field("step", t("graph.tableStep"), d.tableStep);
      field("count", t("graph.tableRows"), d.count);
    } else if (kind === "dynamic") {
      field("paramId", t("lcd.variables"), d.parameter.id || "A", [["A", "A"], ["k", "k"]]);
      field("start", (d.parameter.id || "A") + "₀", d.parameter.start);
      field("end", (d.parameter.id || "A") + "ₙ", d.parameter.end);
      field("step", "Δ" + (d.parameter.id || "A"), d.parameter.step);
    } else if (kind === "projected") {
      field("min", "t min", d.parameterMin);
      field("max", "t max", d.parameterMax);
    } else {
      const choices = d.functions
        .filter((f) => f.enabled)
        .map((f, i) => [f.id, "y" + igSubscript(i) + " = " + f.expression]);
      field("selected", "y", d.functions[d.selected].id, choices);
      if (["areaBetween", "intersection"].includes(kind))
        field("other", "y′", d.other || choices[1]?.[0], choices);
      if (["areaBetween", "integral"].includes(kind)) {
        field("a", "a", d.bounds[0]);
        field("b", "b", d.bounds[1]);
      }
      if (["xCal", "yCal"].includes(kind)) field("input", kind === "xCal" ? "y" : "x", d.input);
    }
    const submit = igElement("button", "ig-submit", "EXE");
    submit.type = "submit";
    form.append(submit);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      let next = "graph";
      for (const [key, input] of inputs) {
        if (input.tagName === "SELECT" || kind === "functions" || kind === "sketchText") continue;
        if (!Number.isFinite(num(key))) {
          input.setCustomValidity(t("graph.errorInvalidBounds"));
          input.reportValidity();
          input.setCustomValidity("");
          return;
        }
      }
      if (kind === "functions") {
        const isSharedBank = app === "graph" || app === "dynamic";
        const functions = [];
        for (let i = 0; i < INSTRUMENT_MAX_FUNCTIONS; i++) {
          if (!inputs.has("y" + i)) continue;
          if (!val("y" + i)) continue;
          while (isSharedBank && functions.length < i)
            functions.push({ id: "f" + (functions.length + 1), expression: "", enabled: false });
          functions.push({
            id: "f" + (i + 1),
            enabled: true,
            expression: app==="graph" && val("relation"+i)!=="y=" && !/^\s*[xy]\s*(?:[<>≤≥]|=)/i.test(val("y"+i))
              ? val("relation"+i)+val("y"+i) : val("y" + i),
            ...(app === "projected" ? { xExpression: val("x" + i) } : {}),
          });
        }
        if (!functions.length) return;
        d.functions = functions;
        d.selected = functions.findIndex((f) => f.enabled);
        if (isSharedBank) syncSharedFunctions(functions, app);
        if(app==="graph") d.region=val("region");
        if (app === "projected") d.plotType = val("plotType");
        if (d.functions.length === 1 && ["intersection", "areaBetween"].includes(d.action))
          d.action = "";
      } else if (kind === "modifySetup") {
        if(num("increment")<=0){inputs.get("increment").focus();return;}
        d.modifyStep=num("increment");d.modify=true;
      } else if (kind === "sketchText") {
        d.sketchText=val("text").slice(0,80);d.sketchMode="text";
      } else if (kind === "conic") d.coefficients = Array.from("ABCDEF", num);
      else if (kind === "dynamic") {
        const paramId = ["A", "k"].includes(val("paramId")) ? val("paramId") : "A";
        d.parameter = { id: paramId, start: num("start"), end: num("end"), step: num("step") };
        d.frame = 0;
      } else if (kind === "window")
        d.window = Object.fromEntries(Object.keys(d.window).map((k) => [k, num(k)]));
      else if (kind === "table") {
        d.tableStart = num("start");
        d.tableStep = num("step");
        d.count = num("count");
        d.row = 0;
        next = "table";
      } else if (kind === "projected") {
        d.parameterMin = num("min");
        d.parameterMax = num("max");
      } else {
        d.action = kind;
        d.showSolution = true;
        d.solutionIndex = 0;
        d.selected = d.functions.findIndex((f) => f.id === val("selected"));
        if (inputs.has("other")) d.other = val("other");
        if (inputs.has("a")) d.bounds = [num("a"), num("b")];
        if (inputs.has("input")) d.input = num("input");
      }
      form.dataset.dirty = "false";
      d.drafts.delete(kind);
      switchTab(submitTab || next);
      refresh();
    });
    host.append(form);
  }
  function features(host) {
    const cr = getDoc().result?.conic;
    if (!cr) return;
    const output = igElement("div", "ig-features");
    const fmt = (p) => p.map(igNumber).join(", ");
    const render = (name, value) => output.append(igElement("div", null, name + "   " + value));
    const f = cr.features || {};
    if (f.center) render("C", "(" + fmt(f.center) + ")");
    if (f.radius !== null && f.radius !== undefined) render("R", igNumber(f.radius));
    if (f.eccentricity !== null && f.eccentricity !== undefined) render("e", igNumber(f.eccentricity));
    if (f.latusRectum !== null && f.latusRectum !== undefined) render("LR", igNumber(f.latusRectum));
    (f.vertices || []).forEach((p, i) => render("V" + (i + 1), "(" + fmt(p) + ")"));
    (f.foci || []).forEach((p, i) => render("F" + (i + 1), "(" + fmt(p) + ")"));
    (f.xIntercepts || []).forEach((p, i) => render("X-Icpt" + (i + 1), "(" + fmt(p) + ")"));
    (f.yIntercepts || []).forEach((p, i) => render("Y-Icpt" + (i + 1), "(" + fmt(p) + ")"));
    for (const [tag, lines] of [
      ["Axis", f.symmetryAxes || []],
      ["d", f.directrices || []],
      ["s", f.asymptotes || []],
    ]) {
      lines.forEach(([a, b, c], i) =>
        render(tag + (i + 1), igNumber(a) + "x + " + igNumber(b) + "y + " + igNumber(c) + " = 0"),
      );
    }
    if (!output.childNodes.length) output.append(igElement("div", null, t("graph.noSolution")));
    host.append(output);
  }
  function render() {
    observer?.disconnect();
    const d = getDoc();
    if (lcd) {
      // Retain input drafts, caret and scroll position during asynchronous sample delivery.
      const formTab = ["functions", "parameters", "type", "form"].includes(tab);
      const marker = app + ":" + tab + ":" + (currentForm || "");
      if (!formTab || lcd.dataset.graphForm !== marker || !lcd.querySelector("form")) {
        lcd.replaceChildren();
        lcd.dataset.graphForm = formTab ? marker : "";
        if (formTab) formView(lcd);
        else if (d.error) lcd.append(igElement("output", "ig-error", d.error));
        else if (tab === "link") {
          const split=igElement("div","ig-link"),plot=igElement("div","ig-link-plot"),table=igElement("div","ig-link-table");
          lcd.append(split);split.append(plot,table);canvasView(plot,true);displayTable(table,true);
        } else if (tab === "table") displayTable(lcd, true);
        else if (tab === "features") features(lcd);
        else canvasView(lcd, true);
      }
    }
    if (companion) {
      companion.replaceChildren();
      companion.classList.add("ig-companion");
      const title = {
        graph: "lcd.graphTable",
        projected: "graph.plotType",
        conic: "lcd.conic",
        dynamic: "lcd.parameters",
      }[app];
      companion.append(igElement("h2", null, t(title)));
      const legend = igElement("div", "ig-legend");
      if (app !== "conic") {
        d.functions.forEach((f, i) => {
          const plotted = d.result?.sample?.curves?.findIndex((curve) => curve.id === f.id);
          const color = ((plotted >= 0 ? plotted : i) % 6) + 1;
          const series = igElement("span", "ig-series");
          const swatch = igElement("span", "graph-legend-c" + color, "●");
          swatch.setAttribute("aria-hidden", "true");
          const prefix = /^\s*[xy]\s*(?:=|<|>|≥|≤)/i.test(f.expression) ? "" : "Y" + igSubscript(i) + " = ";
          series.append(swatch, prefix + igFormula(f.expression));
          legend.append(series);
        });
      }
      companion.append(legend);
      if (d.error) companion.append(igElement("output", "ig-error", d.error));
      else if (companionTab === "table") displayTable(companion, false);
      else {
        canvasView(companion, false);
        const details = igElement("div", "ig-details"),
          tableBox = igElement("div", "ig-table-box");
        if (d.result?.table) {
          tableBox.append(igElement("h3", null, t("graph.tableTitle")));
          displayTable(tableBox, false);
          details.append(tableBox);
        }
        const analysis = igElement("div", "ig-analysis"),
          value = d.result?.solution?.integral;
        if (value != null) {
          analysis.append(
            igElement("h3", null, label(d.action)),
            igElement("output", null, "∫ = " + igNumber(value)),
            igElement("div", null, "[" + d.bounds.map(igNumber).join(", ") + "]"),
          );
        }
        if (d.result?.tracePoint)
          analysis.append(
            igElement("div", null, "(" + d.result.tracePoint.map(igNumber).join(", ") + ")"),
          );
        if (app === "conic") features(analysis);
        details.append(analysis);
        companion.append(details);
      }
    }
    repaint();
  }
  function edit(kind) {
    currentForm = kind;
    switchTab("parameters");
  }
  function tools(id) {
    const action = (label, run) => ({ label, run });
    const entries = [];
    if (id === "graph") {
      entries.push(
        action(t("graph.traceTitle"), () => {
          getDoc().traceActive = true;
          getDoc().action = "";
          switchTab("graph");
          refresh();
        }),
      );
      const dNow = getDoc();
      entries.push({
        label: "G-Solv",
        items: [
          "root",
          "maximum",
          "minimum",
          "yIntercept",
          "intersection",
          "yCal",
          "xCal",
          "integral",
          "areaBetween",
        ].map((name) => {
          const cap = assessSolveCapability(dNow, name);
          if (!cap.supported) {
            return action(label(name) + " · " + t("graph.unsupportedTag"), () => {
              dNow.action = name;
              dNow.showSolution = true;
              dNow.result = {
                ...(dNow.result || {}),
                solution: { error: cap.reason, points: [], intervals: [], polygons: [] },
              };
              switchTab("graph");
            });
          }
          return action(label(name), () => edit(name));
        }),
      });
    }
    if (id === "dynamic") {
      entries.push(
        action("A ◀", () => move("left")),
        action("A ▶", () => move("right")),
        action(timer ? "Ⅱ" : "▶", () => {
          if (timer) {
            stop();
            return;
          }
          timer = window.setInterval(() => {
            const d = getDoc();
            if (d.frame + 1 >= (d.result?.frames?.frameCount || 1)) {
              stop();
              return;
            }
            move("right");
          }, 650);
        }),
      );
    }
    entries.push(
      action(t("lcd.graphWindow"), () => edit("window")),
      action(t("graph.zoomIn"), () => zoom(0.75)),
      action(t("graph.zoomOut"), () => zoom(4 / 3)),
    );
    if (["projected", "graph"].includes(id))
      entries.push(action(t("graph.tableTitle"), () => edit("table")));
    if (getDoc().result?.table) entries.push(action(t("graph.tableCopyCsv"), copyTable));
    if (getDoc().result?.sample)
      entries.push(
        action(t("graph.exportSvg"), () => exportPlot("svg")),
        action(t("graph.exportPng"), () => exportPlot("png")),
      );
    if (id==="graph") {
      const d=getDoc();
      entries.push(action(t("bundle.modify"),()=>{d.modify=!d.modify;d.modifyKey=coefficientNames(d)[0]||"A";d.sketchMode="";switchTab("graph");refresh();}));
      entries.push(action("Δ "+t("bundle.modify"),()=>edit("modifySetup")));
      entries.push({label:t("bundle.sketch"),items:[
        ...sketchModes.map(mode=>action(t("bundle."+mode),()=>{
          d.sketchStart=null;d.keyboardPen=null;d.modify=false;d.sketchMode=mode;d.sketchNotice="";
          d.sketchCursor=[(d.window.xMin+d.window.xMax)/2,(d.window.yMin+d.window.yMax)/2];
          if(mode==="text") edit("sketchText"); else switchTab("graph");
        })),
        action("✓",()=>{d.sketchMode="";d.sketchNotice="";d.sketchStart=null;render();}),
        action("↶",()=>{d.sketches.pop();render();})
      ]});
    }
    if (recordHistory) entries.push(action(t("graph.saveHistory"), saveHistory));
    return entries;
  }
  function stop() {
    if (timer) window.clearInterval(timer);
    timer = null;
  }
  function exportPlot(kind) {
    const d = getDoc();
    if (!d.result?.sample) return;
    const width = 960,
      height = 540;
    if (kind === "png") {
      const canvas = igElement("canvas");
      igPaint(canvas, d, false, { width, height });
      canvas.toBlob((blob) => {
        if (!blob) return;
        const link = igElement("a");
        link.download = "graph.png";
        link.href = URL.createObjectURL(blob);
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      });
      return;
    }
    const svg = document.createElementNS(SVG_NS, "svg"),
      p = readGraphPalette(),
      win = d.window;
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    const make = (name, attrs) => {
      const node = document.createElementNS(SVG_NS, name);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      svg.append(node);
    };
    const px = (x) => ((x - win.xMin) / (win.xMax - win.xMin)) * width,
      py = (y) => ((win.yMax - y) / (win.yMax - win.yMin)) * height;
    const coordinates = (path) =>
      path.map(([x, y]) => px(x).toFixed(3) + "," + py(y).toFixed(3)).join(" ");
    make("rect", { x: 0, y: 0, width, height, fill: p.bg });
    if(d.result.explore){
      const {grid:[cols,rows],regionRuns}=d.result.explore;
      for(const [r,from,to,mask] of regionRuns) for(let i=0;(mask>>>i)!==0;i++) if(mask&(1<<i)) {
        make("rect",{x:width*from/cols,y:height*r/rows,width:width*(to-from)/cols,height:height/rows,fill:p.curves[i%p.curves.length],"fill-opacity":0.26});
      }
    }
    make("line", { x1: px(0), x2: px(0), y1: 0, y2: height, stroke: p.axis });
    make("line", { x1: 0, x2: width, y1: py(0), y2: py(0), stroke: p.axis });
    for (const polygon of d.result.solution?.polygons || [])
      make("polygon", { points: coordinates(polygon), fill: p.shade });
    for (const [i, curve] of d.result.sample.curves.entries()) {
      for (const path of curve.segments)
        make("polyline", {
          points: coordinates(path),
          fill: "none",
          stroke: p.curves[i % 6],
          "stroke-width": 2,
          ...(curve.dashed?{"stroke-dasharray":"4 3"}:{}),
        });
    }
    for(const item of d.sketches) {
      for(const path of sketchGeometry(item,win))make("polyline",{points:coordinates(path),fill:"none",stroke:p.gold,"stroke-width":2});
      if(item.kind==="point")make("circle",{cx:px(item.point[0]),cy:py(item.point[1]),r:3,fill:p.gold});
      if(item.kind==="text"){const text=document.createElementNS(SVG_NS,"text");text.setAttribute("x",String(px(item.point[0])));text.setAttribute("y",String(py(item.point[1])));text.setAttribute("fill",p.gold);text.textContent=item.text;svg.append(text);}
    }
    downloadTextFile(
      "graph.svg",
      new XMLSerializer().serializeToString(svg),
      "image/svg+xml;charset=utf-8",
    );
  }
  function copyTable() {
    const d = getDoc(),
      table = d.result?.table;
    if (!table) return;
    const projected = app === "projected";
    const columns = [
      projected ? "t" : "x",
      ...(d.result?.explore?d.result.explore.curves.map(c=>(c.horizontal?"x":"y")+c.id.slice(1)):d.functions.flatMap((_, i) => (projected ? ["x" + (i + 1), "y" + (i + 1)] : ["y" + (i + 1)]))),
    ];
    const rows = table.rows.map((r) => [
      r.x,
      ...(projected ? r.values.flatMap((v) => [v.xCoordinate, v.y]) : r.values),
    ]);
    copyToClipboard([columns, ...rows].map(escapeCsvRow).join("\r\n"));
  }
  function zoom(scale) {
    const d = getDoc();
    for (const axis of ["x", "y"]) {
      const lo = axis + "Min",
        hi = axis + "Max",
        center = (d.window[hi] + d.window[lo]) / 2,
        half = ((d.window[hi] - d.window[lo]) * scale) / 2;
      d.window[lo] = center - half;
      d.window[hi] = center + half;
    }
    refresh();
  }
  function move(direction) {
    const d = getDoc(),
      key = String(direction).toLowerCase(),
      delta = key === "page-up" ? -5 : key === "page-down" ? 5 : ["left", "up"].includes(key) ? -1 : 1;
    const form = lcd?.querySelector("form");
    if (form) {
      if (key === "ok" || key === "exe") {
        form.requestSubmit();
        return true;
      }
      const fields = Array.from(form.querySelectorAll("input,select,button"));
      if (!fields.length) return false;
      const idx = fields.indexOf(document.activeElement);
      fields[Math.max(0, Math.min(fields.length - 1, idx + delta))].focus();
      return true;
    }
    if(app==="graph" && d.sketchMode && tab==="graph") {
      if(key==="ok"||key==="exe") {
        placeSketch(d,d.sketchCursor,trace=>call("graph.explore",exploreRequest(d,trace)),() => (d.sketchNotice ? render() : repaint()));
      }else if(["left","right","up","down"].includes(key)) {
        const [x,y]=d.sketchCursor,w=d.window;
        d.sketchCursor=[Math.max(w.xMin,Math.min(w.xMax,x+({left:-1,right:1}[key]||0)*(w.xMax-w.xMin)/40)),
                        Math.max(w.yMin,Math.min(w.yMax,y+({up:1,down:-1}[key]||0)*(w.yMax-w.yMin)/40))];
        if(d.keyboardPen?.paths[0].length<512) d.keyboardPen.paths[0].push(d.sketchCursor);
      }
      repaint();return true;
    }
    if(app==="graph" && d.modify && ["left","right"].includes(key)) {
      const k=d.modifyKey;
      d.modifyCoefficients[k]=(d.modifyCoefficients[k]??(k==="A"?d.coefficient:0))+delta*d.modifyStep;
      if(k==="A")d.coefficient=d.modifyCoefficients[k];
      d.action="";
    } else if(app==="graph" && d.modify && ["up","down"].includes(key)){
      const names=coefficientNames(d), index=names.indexOf(d.modifyKey);
      d.modifyKey=names[Math.max(0,Math.min(names.length-1,index+delta))]||"A";
    } else if (tab === "table" || tab === "link") {
      d.action="";
      d.row = Math.max(0, Math.min(d.count - 1, d.row + delta));
      d.trace = d.tableStart + d.row * d.tableStep;
      d.traceActive = true;
    } else if (app === "dynamic") {
      d.frame = Math.max(0, Math.min((d.result?.frames?.frameCount || 1) - 1, d.frame + delta));
    } else if (d.result?.solution?.points?.length && ["left", "right"].includes(key)) {
      d.solutionIndex = Math.max(
        0,
        Math.min(d.result.solution.points.length - 1, d.solutionIndex + delta),
      );
      render();
      return true;
    } else if (key === "up" || key === "down") {
      d.selected = Math.max(0, Math.min(d.functions.length - 1, d.selected + delta));
      d.traceActive = true;
      d.action = "";
    } else if (key === "left" || key === "right") {
      const limits =
        d.plotType === "rect" ? [d.window.xMin, d.window.xMax] : [d.parameterMin, d.parameterMax];
      d.trace = Math.min(
        limits[1],
        Math.max(limits[0], d.trace + (delta * (limits[1] - limits[0])) / 80),
      );
      d.traceActive = true;
      d.action = "";
    } else return false;
    refresh();
    return true;
  }
  if (typeof ResizeObserver === "function") {
    observer = new ResizeObserver(entries => {
      const ratio = window.devicePixelRatio || 1;
      if (entries.some(({ target, contentRect: box }) =>
        box.width > 0 && box.height > 0 &&
        (target.width !== Math.round(box.width * ratio) || target.height !== Math.round(box.height * ratio))
      )) repaint();
    });
  }
  let displayRatio = window.devicePixelRatio;
  window.addEventListener("resize", () => {
    if (observer && displayRatio === window.devicePixelRatio) return;
    displayRatio = window.devicePixelRatio;
    repaint();
  });
  const themes = new MutationObserver(repaint);
  themes.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-contrast"],
  });
  function captureSession() {
    const documents = {};
    for (const [id, d] of docs) {
      // Exclude plot buffers, pending requests, timers, errors and render revisions.
      const {
        functions,
        window: bounds,
        angleUnit,
        plotType,
        parameterMin,
        parameterMax,
        tableStart,
        tableStep,
        count,
        row,
        selected,
        trace,
        traceActive,
        input,
        bounds: integral,
        action,
        parameter,
        frame,
        coefficients,
        solutionIndex,
        other,
      } = d;
      documents[id] = {
        functions,
        window: bounds,
        angleUnit,
        plotType,
        parameterMin,
        parameterMax,
        tableStart,
        tableStep,
        count,
        row,
        selected,
        trace,
        traceActive,
        input,
        bounds: integral,
        action,
        parameter,
        frame,
        coefficients,
        solutionIndex,
        other,
        region:d.region,coefficient:d.coefficient,coefficientsByName:d.modifyCoefficients,modify:d.modify,modifyStep:d.modifyStep,modifyKey:d.modifyKey,
        drafts: Object.fromEntries([...d.drafts].map(([k, v]) => [k, Object.fromEntries(v)])),
      };
    }
    return { documents, sharedFunctions, app, form: currentForm };
  }
  function restoreSession(snapshot) {
    if (!snapshot?.documents || typeof snapshot.documents !== "object") return;
    const ids = ["graph", "dynamic", "conic", "projected"];
    const forms = [
      "functions",
      "window",
      "table",
      "dynamic",
      "conic",
      "projected",
      "root",
      "minimum",
      "maximum",
      "yIntercept",
      "intersection",
      "xCal",
      "yCal",
      "integral",
      "absoluteIntegral",
      "areaBetween",
    ];
    const validFunctionList = (arr) =>
      Array.isArray(arr) &&
      arr.length > 0 &&
      arr.length <= INSTRUMENT_MAX_FUNCTIONS &&
      arr.every(
        (f) =>
          f &&
          typeof f.id === "string" &&
          f.id.length <= 32 &&
          typeof f.expression === "string" &&
          f.expression.length <= 4096 &&
          (f.xExpression === undefined ||
            (typeof f.xExpression === "string" && f.xExpression.length <= 4096)),
      );
    if (validFunctionList(snapshot.sharedFunctions)) {
      sharedFunctions = snapshot.sharedFunctions.map((f) => ({
        id: f.id,
        expression: f.expression,
        enabled: f.enabled !== false,
      }));
    } else if (validFunctionList(snapshot.documents.graph?.functions)) {
      sharedFunctions = snapshot.documents.graph.functions.map((f) => ({
        id: f.id,
        expression: f.expression,
        enabled: f.enabled !== false,
      }));
    }
    for (const id of ids) {
      const s = snapshot.documents[id];
      if (!s || typeof s !== "object") continue;
      const validFunctions = validFunctionList(s.functions);
      if (
        !validFunctions ||
        !Object.keys(instrumentDefaultWindow).every((k) => Number.isFinite(s.window?.[k])) ||
        !(s.window.xMin < s.window.xMax && s.window.yMin < s.window.yMax)
      )
        continue;
      const d = igDocument(id, sharedFunctions);
      if(s.region==="intersection") d.region=s.region;
      if(Number.isFinite(s.coefficient))d.coefficient=s.coefficient;
      d.modify=s.modify===true;
      if (Number.isFinite(s.modifyStep)&&s.modifyStep>0)d.modifyStep=s.modifyStep;
      if (/^[A-DF-WZ]$/.test(s.modifyKey))d.modifyKey=s.modifyKey;
      d.modifyCoefficients=Object.fromEntries(Object.entries(s.coefficientsByName||{}).filter(([k,v])=>/^[A-DF-WZ]$/.test(k)&&Number.isFinite(v)).slice(0,5));
      d.functions = (id === "graph" || id === "dynamic" ? sharedFunctions : s.functions).map((f) => ({
        id: f.id,
        expression: f.expression,
        enabled: f.enabled !== false,
        ...(f.xExpression === undefined ? {} : { xExpression: f.xExpression }),
      }));
      d.window = Object.fromEntries(Object.keys(instrumentDefaultWindow).map((k) => [k, s.window[k]]));
      if (["rad", "deg", "grad"].includes(s.angleUnit)) d.angleUnit = s.angleUnit;
      if (["rect", "polar", "parametric"].includes(s.plotType)) d.plotType = s.plotType;
      for (const k of ["parameterMin", "parameterMax", "tableStart", "tableStep", "trace", "input"])
        if (Number.isFinite(s[k])) d[k] = s[k];
      for (const [k, max] of [
        ["count", 200],
        ["row", 199],
        ["selected", d.functions.length - 1],
        ["frame", 199],
        ["solutionIndex", 4095],
      ]) {
        if (Number.isInteger(s[k]) && s[k] >= (k === "count" ? 1 : 0) && s[k] <= max) d[k] = s[k];
      }
      d.row = Math.min(d.row, d.count - 1);
      d.traceActive = s.traceActive === true;
      if (
        s.action === "" ||
        Object.hasOwn(instrumentSolveNames, s.action) ||
        ["xCal", "yCal", "absoluteIntegral"].includes(s.action)
      )
        d.action = s.action;
      if (d.functions.some((f) => f.id === s.other)) d.other = s.other;
      if (Array.isArray(s.bounds) && s.bounds.length === 2 && s.bounds.every(Number.isFinite))
        d.bounds = s.bounds;
      if (
        Array.isArray(s.coefficients) &&
        s.coefficients.length === 6 &&
        s.coefficients.every(Number.isFinite)
      )
        d.coefficients = s.coefficients;
      if (
        ["A", "k"].includes(s.parameter?.id) &&
        ["start", "end", "step"].every((k) => Number.isFinite(s.parameter[k])) &&
        s.parameter.step !== 0
      ) {
        d.parameter = { id: s.parameter.id, start: s.parameter.start, end: s.parameter.end, step: s.parameter.step };
      }
      for (const [kind, fields] of Object.entries(s.drafts || {})) {
        if (!forms.includes(kind) || !fields || typeof fields !== "object" || Object.keys(fields).length > 32)
          continue;
        const entries = Object.entries(fields).filter(
          ([k, v]) => /^[A-Za-z][A-Za-z0-9]{0,23}$/.test(k) && typeof v === "string" && v.length <= 512,
        );
        d.drafts.set(kind, new Map(entries));
      }
      docs.set(id, d);
    }
    if (ids.includes(snapshot.app)) app = snapshot.app;
    currentForm = forms.includes(snapshot.form) ? snapshot.form : null;
  }
  async function saveHistory() {
    const d = getDoc();
    if (!recordHistory) return;
    const ticket = d.revision + 1;
    await refresh();
    if (d !== getDoc() || d.revision !== ticket || d.error || !d.result || d.result.solution?.error)
      return;
    const mode = tab === "table" ? "table" : "graph";
    const inputs = {
      functions: d.functions.map((f) => ({ ...f })),
      angleUnit: d.angleUnit,
      view: { ...d.window },
      plotType: d.plotType,
      parameterMin: d.parameterMin,
      parameterMax: d.parameterMax,
      table: { start: d.tableStart, step: d.tableStep, end: d.tableStart + d.tableStep * (d.count - 1) },
      trace: { active: d.traceActive, x: d.trace, parameter: d.trace },
      instrumentApp: app,
      parameter: { ...d.parameter },
      frame: d.frame,
      coefficients: d.coefficients.slice(),
      solve: {
        mode: d.action,
        index: d.solutionIndex,
        curve: d.functions[d.selected]?.id,
        other: d.other || "",
        a: d.bounds[0],
        b: d.bounds[1],
        input: d.input,
      },
    };
    const expression =
      app === "conic"
        ? "(A,B,C,D,E,F) = (" + d.coefficients.map(igNumber).join(", ") + ")"
        : d.functions.map((f) => f.expression).join("; ");
    const solution = d.result.solution;
    const result =
      tab === "table"
        ? t("sci.table") + " · " + d.count
        : solution?.integral != null
          ? "∫ = " + igNumber(solution.integral)
          : solution?.points?.length
            ? solution.points.map((p) => "(" + p.map(igNumber).join(", ") + ")").join(" · ")
            : t("lcd.graph");
    const steps = [expression, result];
    await recordHistory({
      tool: "graphing",
      calculator: "graphing",
      surface,
      savedBy: "manual",
      expression,
      result,
      inputs,
      instrumentState: {
        version: 1,
        mode,
        settings: { ...settings(), angleUnit: d.angleUnit },
        inputs,
        result,
        steps,
      },
      ref: { traceLines: steps },
    });
  }
  return {
    captureSession, restoreSession,
    storeRegression(slot, expression, sine) {
      if (!Number.isInteger(slot) || slot < 1 || slot > INSTRUMENT_MAX_FUNCTIONS || !expression) return false;
      const d = docs.get("graph") ?? igDocument("graph", sharedFunctions);
      const i = slot - 1;
      if (d.functions[i]?.expression || d.drafts.get("functions")?.get("y" + i)) return false;
      // Fitted phase and frequency use radians. Convert the argument for this graph's angle unit.
      if (sine && d.angleUnit !== "rad") {
        const [a, b, c, offset] = sine;
        const factor = d.angleUnit === "grad" ? 200 : 180;
        expression = `(${a})*sin((${factor}/pi)*((${b})*x+(${c})))+(${offset})`;
      }
      while (d.functions.length < slot)
        d.functions.push({ id: "f" + (d.functions.length + 1), expression: "", enabled: false });
      d.functions[i] = { id: "f" + slot, expression, enabled: true };
      d.drafts.get("functions")?.delete("y" + i);
      d.drafts.get("functions")?.delete("relation" + i);
      d.result = null;
      d.error = "";
      if (app === "graph") { pending++; d.loading = 0; }
      docs.set("graph", d);
      syncSharedFunctions(d.functions, "graph");
      return true;
    },
    mount(host, id, next) {
      if (id !== app) {
        stop();
        currentForm = null;
      }
      lcd = host;
      app = id;
      tab = next;
      if (next !== "parameters") currentForm = null;
      companionTab = next === "table" ? "table" : "graph";
      if (companion && !companion.hidden)
        for (const item of companion
          .closest("#sciWorkbenchLayout")
          ?.querySelectorAll("[data-wb-choice]") || []) {
          item.setAttribute("aria-selected", String(item.dataset.wbChoice === companionTab));
        }
      const d = getDoc();
      render();
      if (!d.result && !d.error && (!d.loading || d.loading !== pending)) refresh();
    },
    mountCompanion(host) {
      companion = host;
      render();
    },
    unmount() {
      lcd = null;
      stop();
      observer?.disconnect();
    },
    move,
    tools,
    refresh,
    saveHistory,
    commitDraft(nextTab) {
      const form = lcd?.querySelector('form[data-dirty="true"]');
      if (!form) return false;
      submitTab = nextTab;
      try {
        form.requestSubmit();
      } finally {
        submitTab = null;
      }
      return true;
    },
    getPresets() {
      return Object.entries(instrumentPresetList).map(([id, [formulas]]) => ({
        id,
        label: formulas.join(" · "),
      }));
    },
    setAngle(unit) {
      if (!["deg", "rad", "grad"].includes(unit)) return;
      for (const d of docs.values()) {
        d.angleUnit = unit;
        d.result = null;
      }
      refresh();
    },
    stop,
    clearAll() {
      stop();
      docs.clear();
      sharedFunctions = ["x^3-x", "x/5-0.5"].map((expression, i) => ({
        id: "f" + (i + 1),
        expression,
        enabled: true,
      }));
      currentForm = null;
      tab = "graph";
      refresh();
    },
    applyPresetById(id) {
      const p = instrumentPresetList[id];
      if (!p) return false;
      app = "graph";
      const d = getDoc();
      d.functions = p[0].map((expression, i) => ({ id: "f" + (i + 1), expression, enabled: true }));
      syncSharedFunctions(d.functions, "graph");
      const [xMin, xMax, yMin, yMax] = p[1];
      d.window = { xMin, xMax, yMin, yMax };
      d.action = "";
      d.selected = 0;
      switchTab("graph");
      refresh();
      return true;
    },
    restoreEntry(entry) {
      const inp = historySnapshot(entry)?.inputs || entry?.inputs;
      if (!Array.isArray(inp?.functions) || !inp.functions.length) return false;
      app = ["graph", "dynamic", "conic", "projected"].includes(inp.instrumentApp)
        ? inp.instrumentApp
        : ["polar", "parametric"].includes(inp.plotType)
          ? "projected"
          : "graph";
      const d = igDocument(app, sharedFunctions);
      d.functions = inp.functions
        .slice(0, INSTRUMENT_MAX_FUNCTIONS)
        .map((f, i) => ({
          id: typeof f.id === "string" ? f.id : "f" + (i + 1),
          expression: String(f.expression || ""),
          enabled: f.enabled !== false,
          ...(app === "projected" ? { xExpression: String(f.xExpression || "cos(t)") } : {}),
        }));
      if (app === "graph" || app === "dynamic") syncSharedFunctions(d.functions, app);
      if (inp.view && Object.keys(instrumentDefaultWindow).every((k) => Number.isFinite(inp.view[k])))
        d.window = { ...inp.view };
      d.angleUnit = inp.angleUnit || "rad";
      d.plotType = inp.plotType || "rect";
      d.action = "";
      d.parameterMin = Number(inp.parameterMin ?? 0);
      d.parameterMax = Number(inp.parameterMax ?? 2 * Math.PI);
      d.tableStart = Number(inp.table?.start ?? -1);
      d.tableStep = Number(inp.table?.step ?? 0.5);
      if (inp.table?.end != null && d.tableStep)
        d.count = Math.min(
          200,
          Math.max(1, 1 + Math.floor((Number(inp.table.end) - d.tableStart) / d.tableStep)),
        );
      d.trace = Number((d.plotType === "rect" ? inp.trace?.x : inp.trace?.parameter) ?? 0);
      d.traceActive = !!inp.trace?.active;
      if (inp.parameter && app === "dynamic") d.parameter = inp.parameter;
      if (Number.isInteger(inp.frame) && inp.frame >= 0) d.frame = inp.frame;
      if (Array.isArray(inp.coefficients) && inp.coefficients.length === 6)
        d.coefficients = inp.coefficients;
      const prior = inp.solve?.mode;
      const modes = {
        max: "maximum",
        min: "minimum",
        intercept: "yIntercept",
        intersect: "intersection",
      };
      d.action = Object.hasOwn(modes, prior)
        ? modes[prior]
        : Object.hasOwn(instrumentSolveNames, prior) || ["xCal", "yCal"].includes(prior)
          ? prior
          : "";
      d.input = Number(inp.solve?.input ?? 0);
      d.bounds = [Number(inp.solve?.a ?? -1), Number(inp.solve?.b ?? 0)];
      d.selected = Math.max(
        0,
        d.functions.findIndex((f) => f.id === inp.solve?.curve),
      );
      d.other = inp.solve?.other;
      d.solutionIndex = Math.max(0, inp.solve?.index || 0);
      docs.set(app, d);
      switchTab(historySnapshot(entry)?.mode === "table" ? "table" : "graph");
      refresh();
      return true;
    },
  };
}

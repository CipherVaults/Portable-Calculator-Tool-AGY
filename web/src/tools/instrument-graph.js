/* One per-window graph document, rendered independently at LCD and companion resolution. */
import { conicModels, conicTemplates } from "./instrument-directory.js";
import { engineCall, historySnapshot } from "../engine.js";
import { plotDefaults, plotGuides } from "./plot-preferences.js";
import { SVG_NS, buildIcon } from "../icons.js";
import { bindDecimalInput, copyToClipboard, downloadTextFile, relabelControls, trackDraftComposition, updateDraftText } from "../dom.js";
import { coefficientValue, coefficientNames, coefficientBindings, substituteCoefficients,
  modifyRows, coefficientStep, assignedCoefficients } from "./graph-coefficients.js";
import { graphAnswers, graphDiagnosticLabel, graphHistory, graphPosition } from "./graph-answers.js";
import { graphPowerText } from "./graph-notation.js";
import { createSweepPlayer, fixedBindings, rememberSweep, sweepInputError, sweepRows } from "./dynamic-graph.js";
import { graphCorrection, graphErrorText, graphIssue, markGraphField } from "./graph-correction.js";
import { escapeCsvRow } from "../storage-core.js";
import { normalizeAsciiDigits, localizeDigits, getCurrentLocale, getLocaleMeta, normalizeLocale } from "../i18n.js";
import { normalizeExpressionNumbers, parseLocalizedFiniteNumber, formatLocaleScalarInput, translateNumberDraft } from "../locale-number.js";
import { parseCoefficient, resolveCoefficient, translateCoefficient } from "./scientific-coefficients.js";
import { placeSketch, bindSketch, derivativeLine, sketchGeometry, sketchModes } from "./graph-sketch.js";
import { bindPlotGesture, createRegionZoom, paintRegionZoom, zoomCoordinates, zoomEqualUnits, validZoomView } from "./graph-zoom.js";
import { paintTraceLabels, paintCurveLabels, paintPlotTicks } from "./trace-labels.js";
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
  absoluteIntegral: "graph.absoluteIntegral",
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
function igLineEquation(a, b, c) {
  let equation = "";
  for (const [value, variable] of [[a, "x"], [b, "y"], [c, ""]]) {
    if (value === 0) continue;
    const magnitude = Math.abs(value);
    const sign = value < 0 ? "−" : "+";
    equation += equation ? " " + sign + " " : value < 0 ? "−" : "";
    equation += (variable && magnitude === 1 ? "" : igNumber(magnitude)) + variable;
  }
  return (equation || igNumber(0)) + " = " + igNumber(0);
}
// Keep the expression editable. Only reduce a ratio when integer division
// is exact, so e.g. 3x = 1 still reads as x = 1/3 in the function list.
function igLinearExpression(a, b, c) {
  const divisor = b || a;
  const sign = divisor > 0 ? -1 : 1;
  const denominator = Math.abs(divisor);
  const constant = sign * c;
  if (!a || !b) {
    if (!c || denominator === 1) return String(constant);
    if (Number.isSafeInteger(c) && Number.isSafeInteger(divisor) && c % divisor === 0)
      return String(constant / denominator);
    return constant + "/" + denominator;
  }
  let body = (a * sign < 0 ? "-" : "") + (Math.abs(a) === 1 ? "" : Math.abs(a) + "*") + "x";
  if (constant) body += (constant > 0 ? "+" : "") + constant;
  return denominator === 1 ? body : "(" + body + ")/" + denominator;
}
function igTick(value, precision = 7) {
  return localizeDigits(String(Number(value.toPrecision(precision))));
}
function normalizeGraphInput(raw) {
  return normalizeExpressionNumbers(raw).replaceAll("，", ",").replaceAll("｛", "{").replaceAll("｝", "}");
}
function igFormula(source) {
  return localizeDigits(
    graphPowerText(source)
      .replace(/(^|[^a-z_])pi(?![a-z_0-9])/gi, "$1π")
      .replace(/,(?=\S)/g, ", ")
      .replace(/\*/g, "×")
      .replace(/-/g, "−"),
  );
}
const lineStyles = ["solid", "dashed", "dotted"];
const plotTypes = ["rect", "polar", "parametric"];

function functionWire(f) {
  const spec = { id: f.id, expression: f.expression, enabled: f.enabled !== false };
  if (f.xExpression) spec.xExpression = f.xExpression;
  for (const key of ["xMin","xMax","parameterMin","parameterMax","parameterPitch"])
    if (Number.isFinite(f[key])) spec[key] = f[key];
  if (plotTypes.includes(f.plotType) && f.plotType !== "rect") spec.plotType = f.plotType;
  return spec;
}

function functionSlot(f, i) {
  const spec = functionWire(f);
  return { ...spec, color: Number.isInteger(f.color) && f.color >= 0 && f.color < 6 ? f.color : i % 6,
    lineStyle: lineStyles.includes(f.lineStyle) ? f.lineStyle : "solid" };
}

const graphRanges = ["xMin", "xMax", "parameterMin", "parameterMax", "parameterPitch"];
const graphRangeLabels = ["xₘᵢₙ", "xₘₐₓ", "tₘᵢₙ", "tₘₐₓ", "Δt"];
const graphRowKeys = ["enabled", "type", "x", "line", "color", ...graphRanges, "relation", "y"];
function rowValues(f, i, graph) {
  const expression = f?.expression || "";
  const relation = graph ? /^\s*([xy])\s*(<=|>=|≤|≥|<|>|=)\s*/i.exec(expression) : null;
  const sign = (relation?.[2] || "=").replace("≤", "<=").replace("≥", ">=");
  const values = {
    enabled: f?.enabled === false ? "no" : "yes",
    type: f?.plotType || "rect",
    x: f?.xExpression || "cos(t)",
    line: f?.lineStyle || "solid",
    color: String(f?.color ?? i % 6),
    y: relation ? expression.slice(relation[0].length) : expression,
  };
  if (graph) values.relation = (relation?.[1]?.toLowerCase() || "y") + sign;
  for (const key of graphRanges) values[key] = f?.[key] ?? "";
  return values;
}
function draftExtent(draft) {
  let count = 0;
  for (const key of draft.keys()) {
    const parts = /^([a-zA-Z]+)(\d{1,2})$/.exec(key);
    if (parts && graphRowKeys.includes(parts[1]) && Number(parts[2]) < INSTRUMENT_MAX_FUNCTIONS)
      count = Math.max(count, Number(parts[2]) + 1);
  }
  return count;
}

function igTraceAxis(d, index = d.selected) {
  const slot = d.functions[index];
  const type = slot?.plotType || d.plotType;
  if (type === "polar") return "θ";
  if (type === "parametric") return "t";
  return /^\s*x\s*(?:[<>≤≥]|=)/i.test(slot?.expression || "") ? "y" : "x";
}
function igSeriesLabel(d, index, formula, compact = false) {
  const axis = igTraceAxis(d, index);
  const n = igSubscript(index);
  if (axis === "t") {
    const x = d.functions[index]?.xExpression || "t";
    return "(x" + n + ", y" + n + ") = (" + igFormula(x) + ", " + igFormula(formula) + ")";
  }
  if (axis === "θ") return "r" + n + " = " + igFormula(formula);
  if (/^\s*[xy]\s*(?:=|<|>|≥|≤)/i.test(formula)) return igFormula(formula);
  const dependent = axis === "y" ? "x" : "y";
  return (compact ? dependent : dependent.toUpperCase()) + n + (compact ? "  " : " = ") + igFormula(formula);
}
function igTurn(unit) {
  return unit === "deg" ? 360 : unit === "grad" ? 400 : 2 * Math.PI;
}
function igTraceRange(d) {
  const slot = d.functions[d.selected];
  const axis = igTraceAxis(d);
  if (axis === "y") return [d.window.yMin, d.window.yMax];
  if (axis === "x") return [slot?.xMin ?? d.window.xMin, slot?.xMax ?? d.window.xMax];
  // Only the separate projected plot sends a global parameter range.
  // Mixed Graph & Table slots use graph-core's angle-specific default turn.
  const projected = d.plotType !== "rect";
  const turn = igTurn(d.angleUnit);
  return [slot?.parameterMin ?? (projected ? d.parameterMin : 0),
    slot?.parameterMax ?? (projected ? d.parameterMax : turn)];
}
function igClampTrace(d) {
  const [lo, hi] = igTraceRange(d);
  d.trace = Math.max(lo, Math.min(hi, d.trace));
}
// A list of x-values takes the place of the start, step and row count.
// The engine adds up a range in the same way, so both give equal numbers.
const igTableLength = d => d.xs.length || d.count;
const igTableInput = (d, row) => d.xs[row] ?? d.tableStart + row * d.tableStep + 0;
function igTableInputs(d) {
  return d.xs.length ? d.xs : Array.from({ length:d.count }, (_, i) => igTableInput(d, i));
}
function igDocument(app, sharedFunctions = null, angleUnit = "rad") {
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
    angleUnit,
    plotType: app === "projected" ? "parametric" : "rect",
    parameterMin: 0,
    parameterMax: 2 * Math.PI,
    xs: [], derivatives: false, viewStack: [], scales: {}, tableList: 1,
    conicModel: "general", conicParams: [], speed: "normal", playMode: "once",
    trailOn: false, trail: [], fixedCoefficients: {}, sweepRow: "",
    tableStart: rectangular ? -1 : 0,
    tableStep: rectangular ? 0.5 : 0.25,
    count: 5,
    row: 1,
    selected: 0,
    trace: rectangular ? -0.5 : 0,
    traceActive: false,
    tracePins: [],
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
// The two dashed edges indicate the extrema, not individual samples or an
// area of integration. Trace and the table still evaluate the expression.
function plotPaths(curve) {
  if (!curve.wave) return curve.segments;
  const { domain:[left, right], range } = curve.wave;
  return range.map(y => [[left, y], [right, y]]);
}
function waveLabel(wave) {
  return "y ∈ [" + wave.range.map(igNumber).join(", ") + "]   T = " + igNumber(wave.period);
}
// A function row may expand into several curves. Resolve only the matching
// member of the matching source row, even after earlier rows are hidden.
function traceMember(d) {
  return d.memberRow === d.functions[d.selected] ? d.memberIndex ?? 0 : 0;
}
function chooseCurve(d, index, member = 0) {
  d.selected = index;
  d.restoringMember = false;
  d.memberRow = d.functions[index];
  d.memberIndex = member;
}
function memberTag(index) {
  return index == null ? "" : "[" + localizeDigits(String(index + 1)) + "]";
}
function memberLabel(d, row = d.selected, member = traceMember(d)) {
  const curve = d.result?.explore?.curves.find(c => c.id === d.functions[row]?.id &&
    c.familyIndex === member);
  return curve ? (curve.horizontal ? "x" : "y") + curve.id.slice(1) + memberTag(curve.familyIndex) + " " : "";
}
function adjacentCurve(d, delta) {
  const curves = d.result?.explore?.curves;
  if (curves?.some(c => c.familyIndex != null)) {
    const at = curves.findIndex(c => c.id === d.functions[d.selected]?.id &&
      (c.familyIndex ?? 0) === traceMember(d));
    if (at >= 0) {
      const next = curves[at + delta];
      if (!next) return false;
      const target = d.functions.findIndex(f => f.id === next.id);
      if (target < 0) return false;
      chooseCurve(d, target, next.familyIndex);
      return true;
    }
  }
  let index = d.selected + delta;
  while (d.functions[index] && (!d.functions[index].enabled || !d.functions[index].expression.trim()))
    index += delta;
  if (!d.functions[index]) return false;
  chooseCurve(d, index);
  return true;
}

function waveOf(d) {
  const curves = d.result?.sample?.curves || [];
  const id = d.functions[d.selected]?.id;
  const selected = curves.find(c => c.id === id && (c.familyIndex ?? 0) === traceMember(d));
  return selected?.familyIndex != null ? selected.wave : (selected?.wave || curves.find(c => c.wave)?.wave);
}
function cycleWindow(d) {
  const wave = waveOf(d);
  if (!wave) return null;
  const { domain:[left, right], range:[low, high], period } = wave;
  const start = d.action && d.showSolution && d.result.solution?.integral != null
    ? Math.min(...d.bounds) : 0;
  const xMin = Math.max(left, Math.min(right - period, start));
  const pad = (high - low) * .18;
  const next = { xMin, xMax: xMin + period, yMin: low - pad, yMax: high + pad };
  return validZoomView(next) ? next : null;
}
function showingCycle(d) {
  return d.window === d.cycleView && d.viewStack.length > 0;
}
function igPlotLabels(doc) {
  return (doc.result?.sample?.curves || []).flatMap((curve, i) => {
    if (!curve.expression || curve.enabled === false || curve.familyIndex > 0) return [];
    const slot = doc.functions.findIndex(f => f.id === curve.id);
    const index = slot < 0 ? i : slot;
    return [{ text:igSeriesLabel(doc, index, curve.expression, true), color:doc.functions[index]?.color ?? i % 6 }];
  });
}
// A disabled row or a family changes the order of the plotted curves.
// Region masks name sampled members. Each member uses its source row's ink.
function regionColors(doc, palette) {
  return doc.result.explore.curves.map((curve, i) => {
    const slot = doc.functions.find(f => f.id === curve.id);
    return palette.curves[slot?.color ?? i % palette.curves.length];
  });
}

function igPaint(canvas, doc, compact, allocation, picking = null, options = plotDefaults, region = null, pan = null) {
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
    solve = !region && !picking && doc.action ? doc.result?.solution : null;
  const view = pan || doc.window;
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
  const textSize = compact ? Math.max(7, Math.min(11, width / 32)) : allocation ? 12
    : Math.max(12, Math.min(19, Math.round(parseFloat(getComputedStyle(canvas).fontSize) * .85)));
  const legend = options.equations && !picking && sample?.curves.length &&
    (compact || canvas.classList.contains("instrument-plot-preview"));
  const avoid = [], paths = [];
  function keepPoint([x, y], r = 4) {
    avoid.push({ x:px(x) - r, y:py(y) - r, width:r*2, height:r*2 });
  }
  ctx.font = textSize + "px " + p.fontMono;
  ctx.direction = "ltr";
  const { lines, dots, ticks, marks } = plotGuides(view, doc.scales, options, px, py, igTick);
  for (const { path, axis } of lines)
    stroke(path, axis ? p.axis : p.gridMajor, axis ? 1.1 : 0.8);
  if (marks.length) {
    ctx.strokeStyle = p.axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of marks) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
  }
  if (dots.length) {
    ctx.fillStyle = p.axis;
    ctx.beginPath();
    for (const [x, y] of dots) {
      const radius = compact ? .85 : 1.15;
      ctx.moveTo(px(x) + radius, py(y));
      ctx.arc(px(x), py(y), radius, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  if (doc.result?.explore) {
    const {grid:[cols,rows],regionRuns}=doc.result.explore;
    // Inequality cells are samples in the committed window. Move them
    // with their curves during a drag, until the new bounds are sampled.
    const left = px(doc.window.xMin), top = py(doc.window.yMax);
    const cw = (px(doc.window.xMax) - left) / cols;
    const ch = (py(doc.window.yMin) - top) / rows;
    const fills = regionColors(doc, p);
    // Both rectangles sharing an edge must cover exactly the same device
    // boundary. Fractional alpha on both sides used to leave pale stripes.
    const edgeX = col => Math.round((left + col * cw) * w / width) * width / w;
    const edgeY = row => Math.round((top + row * ch) * h / height) * height / h;
    ctx.save();
    ctx.globalAlpha = 0.26;
    for (const [row, start, end, mask] of regionRuns) {
      const x = edgeX(start), y = edgeY(row);
      const dx = edgeX(end) - x, dy = edgeY(row + 1) - y;
      for (let i = 0; (mask >>> i) !== 0; i++) if (mask & (1 << i)) {
        ctx.fillStyle = fills[i];
        ctx.fillRect(x, y, dx, dy);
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
  if (doc.trailOn) {
    ctx.save(); ctx.globalAlpha = 0.22;
    for (const layer of doc.trail) for (const paths of layer) for (const path of paths) stroke(path, p.textMuted, 1);
    ctx.restore();
  }
  const preview = !sample && doc.modify && doc.loading && !allocation && doc.previewCurves;
  const bandEdges = new Set();
  for (const [i, curve] of (sample?.curves || preview || []).entries()) {
    const slot = doc.functions.find(f => f.id === curve.id) || doc.functions[i];
    const dash = slot?.lineStyle === "dotted" ? [1,3] : slot?.lineStyle === "dashed" || curve.dashed ? [4,3] : [];
    ctx.save();
    ctx.setLineDash(curve.wave ? [5, 3] : dash);
    const selected = picking === curve.id;
    if (preview || (picking && !selected)) ctx.globalAlpha = 0.42;
    const weight = (compact ? 1.55 : 2.2) * (selected ? 2 : 1);
    const ink = p.curves[slot?.color ?? i % 6];
    if (curve.wave) {
      const { domain:[lo,hi], range:[min,max] } = curve.wave;
      ctx.save();
      ctx.globalAlpha *= .12;
      ctx.fillStyle = ink;
      ctx.fillRect(px(lo), py(max), px(hi) - px(lo), py(min) - py(max));
      ctx.restore();
    }
    for (const path of plotPaths(curve)) {
      paths.push(path);
      if (curve.wave) bandEdges.add(path);
      stroke(path, ink, curve.wave ? weight * .75 : weight);
    }
    ctx.restore();
  }
  const tangent = doc.sketchMode === "tangent" && !allocation ? doc.tangentPreview : null;
  if (tangent && !doc.sketches.includes(tangent)) {
    ctx.save();
    ctx.setLineDash([4, 3]);
    for (const path of sketchGeometry(tangent, view)) {
      paths.push(path);
      stroke(path, p.gold, 1.6);
    }
    ctx.restore();
  }
  const pins = [];
  for(const item of doc.sketches) {
    for (const path of sketchGeometry(item,view)) {
      paths.push(path);
      stroke(path,p.gold,1.6);
    }
    if (item.kind === "tangent") {
      if (options.coordinates) pins.push({
        point:item.point, label:"(" + item.point.map(igNumber).join(", ") + ")",
      });
      else {
        keepPoint(item.point);
        ctx.beginPath();
        ctx.arc(px(item.point[0]), py(item.point[1]), 3.5, 0, 2*Math.PI);
        ctx.fillStyle = p.gold;
        ctx.fill();
      }
    }
    if (item.kind === "point") keepPoint(item.point);
    if (item.kind === "text") avoid.push({
      x:px(item.point[0]), y:py(item.point[1])-textSize, width:ctx.measureText(item.text).width, height:textSize+2,
    });
    if(item.kind==="point"){ctx.beginPath();ctx.arc(px(item.point[0]),py(item.point[1]),3,0,2*Math.PI);ctx.fillStyle=p.gold;ctx.fill();}
    if(item.kind==="text"){ctx.fillStyle=p.gold;ctx.fillText(item.text,px(item.point[0]),py(item.point[1]));}
  }
  if (region) {
    const cx = region.cursor[0] * width, cy = region.cursor[1] * height;
    avoid.push({ x:cx-8, y:cy-8, width:16, height:16 });
    paintPlotTicks(ctx, { paths, avoid, width, height, textSize, palette:p, px, py }, ticks);
    paintRegionZoom(ctx, region, width, height, p);
    if (sample && !doc.loading) canvas.removeAttribute("aria-busy");
    return true;
  }
  const cursor = doc.sketchMode === "tangent" ? tangent?.point : doc.sketchMode && doc.sketchCursor;
  if (cursor) {
    const [x,y] = cursor;
    ctx.strokeStyle=p.crosshair;ctx.lineWidth=1;ctx.beginPath();
    ctx.moveTo(px(x)-5,py(y));ctx.lineTo(px(x)+5,py(y));ctx.moveTo(px(x),py(y)-5);ctx.lineTo(px(x),py(y)+5);ctx.stroke();
  }
  const point = doc.action ? solve?.points?.[doc.solutionIndex] : doc.result?.tracePoint;
  const traceVisible = !picking && doc.traceActive && !doc.action && !doc.modify && !doc.sketchMode;
  if ((traceVisible || solve?.points?.length) && point?.every(Number.isFinite)) {
    const [x, y] = point;
    if (traceVisible) {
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
    ctx.fillStyle = p.curves[doc.functions[doc.selected]?.color ?? doc.selected % 6];
    ctx.beginPath();
    ctx.arc(px(x), py(y), compact ? 2.4 : 3.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  if (traceVisible) for (const {point, curve} of doc.tracePins) pins.push({
    point, label:"(" + point.map(igNumber).join(", ") + ")",
    color:doc.functions[curve]?.color ?? curve % 6,
  });
  const output = canvas.parentElement?.querySelector(":scope > .ig-readout");
  const readout = output && !output.hidden && {
    x:output.offsetLeft, y:output.offsetTop, width:output.offsetWidth, height:output.offsetHeight,
  };
  if (readout) avoid.push(readout);
  const control = canvas.parentElement?.querySelector(".ig-play");
  if (control) avoid.push({
    x:control.offsetLeft, y:control.offsetTop, width:control.offsetWidth, height:control.offsetHeight,
  });
  if ((traceVisible || solve?.points?.length) && point?.every(Number.isFinite)) keepPoint(point);
  for (const pin of pins) keepPoint(pin.point);
  if (cursor) keepPoint(cursor, 6);
  const scene = { paths, avoid, width, height, textSize, palette:p, px, py };
  const firstTick = avoid.length;
  paintPlotTicks(ctx, scene, ticks);
  let formulas = null;
  const periodInStrip = !!canvas.parentElement?.querySelector(".ig-cycle-strip");
  const bands = (sample?.curves || []).flatMap((c,i) => c.wave ? [{
    text:periodInStrip && c.wave === waveOf(doc) ? "y ∈ [" + c.wave.range.map(igNumber).join(", ") + "]" : waveLabel(c.wave), color:p.curves[doc.functions.find(f => f.id === c.id)?.color ?? i % 6],
  }] : []);
  if (legend || bands.length) {
    const labels = legend ? igPlotLabels(doc).map(({text, color}) => ({ text, color:p.curves[color] })) : [];
    // A range label can sit over its own dashed edge. Do not let that
    // full-width guide suppress every possible location for the label.
    const room = bands.length ? { ...scene, paths:paths.filter(path => !bandEdges.has(path)) } : scene;
    formulas = paintCurveLabels(ctx, room, [...bands, ...labels].slice(0,3));
  }
  if (pins.length) {
    paintTraceLabels(ctx, {
      pins, active:cursor || point, width, height, px, py, textSize, palette:p,
      readout, formulas, ticks:avoid.slice(firstTick),
    });
  }
  if (sample && !doc.loading && canvas.dataset.tangent !== "pending") canvas.removeAttribute("aria-busy");
  return true;
}

// These fields use semicolons or whitespace, not formula argument syntax.
// Translate a whole field together. An incomplete binding must retain its
// original grammar until the user edits it, even after a session restore.
function igTranslateDraft(key, raw, from, to) {
  if (!from || from === to || !raw.trim()) return { raw, locale: to };
  const scalar = text => translateCoefficient(text, from, to, 512) ?? translateNumberDraft(text, from, to, false, 512);
  const fixed = key === "fixed";
  if (!fixed && key !== "xs" && key !== "params") return scalar(raw);
  const separator = fixed ? /([;；؛])/u : raw.includes(";") ? /(;)/ : /(\s+)/;
  const pieces = raw.split(separator);
  for (let i = 0; i < pieces.length; i += 2) {
    const part = pieces[i];
    if (!part.trim()) continue;
    const start = fixed ? part.search(/[=＝]/u) + 1 : 0;
    if (fixed && !start) return { raw, locale: from };
    const next = scalar(part.slice(start));
    if (next.locale !== to) return { raw, locale: from };
    pieces[i] = part.slice(0, start) + next.raw;
  }
  const translated = pieces.join("");
  return translated.length <= 512 ? { raw: translated, locale: to } : { raw, locale: from };
}

function igListInput(values) {
  return values.map(value => formatLocaleScalarInput(value)).join("; ");
}

export function createInstrumentGraph({
  t,
  onChange = () => {},
  onTraceChange = () => {},
  isToolActive = () => true,
  confirmWindow = () => true,
  tableWithGraph = () => false,
  plotStyle = () => plotDefaults,
  onEditFunction = () => null,
  recordHistory,
  publishVariable = () => {},
  invalidateTable = () => {},
  readList, storeList, capsule,
  surface = "main",
  settings = () => ({}),
  defaultAngle = () => "rad",
}) {
  const docs = new Map();
  // Calculate supplies defaults. Modify overrides only explicitly edited
  // coefficients, and each function's own suffix takes precedence over both.
  // Live defaults never become saved overrides in the Graph document.
  let assigned = {};
  const scope = d => ({
    functions:d?.functions, coefficient:d?.coefficient,
    modifyCoefficients:{ ...assigned, ...d?.modifyCoefficients },
  });
  function setVariables(symbols) {
    const next = assignedCoefficients(symbols);
    const d = docs.get("graph");
    const changed = d && coefficientNames(d).some(id =>
      !Object.hasOwn(d.modifyCoefficients, id) && !Object.is(assigned[id], next[id]));
    assigned = next;
    if (!changed) return;
    // A table may still be in flight after moving back to Calculate.
    invalidateTable();
    clearTracePins(d);
    if (app === "graph") {
      retirePlot(d);
      if (lcd || (companion && !companion.hidden)) refresh();
    } else {
      d.result = d.issue = null;
      d.error = "";
    }
  }
  // Keep the keyboard's spelling across remounts (e.g. a phone sheet).
  // This belongs to one submission, never to a saved project or replay.
  const functionText = new WeakMap();
  const draftLocales = new WeakMap();
  const refreshForms = new WeakMap();
  const formulaEditors = new WeakMap();
  // Use the same slot defaults on first draw and after session restoration.
  let sharedFunctions = ["x^3-x", "x/5-0.5"].map((expression, i) =>
    functionSlot({ id:"f" + (i + 1), expression }, i));
  let app = "graph",
    tab = "graph",
    companionTab = "graph",
    browseOnly = false,
    openGraph = null,
    lcd = null,
    companion = null;
  let currentForm = null,
    pending = 0,
    observer = null,
    submitTab = null;
  const getDoc = (targetApp = app) => {
    if (!docs.has(targetApp)) docs.set(targetApp, igDocument(targetApp, sharedFunctions, defaultAngle()));
    return docs.get(targetApp);
  };
  // The setup form may already have sampled this exact first frame to
  // validate it. Reuse that reply only for the identical request.
  const firstSweep = new WeakMap();
  function sweepRequest(d) {
    return {
      functions: sweepRows(d.functions.map(functionWire), d.sweepRow),
      region: d.region,
      angleUnit: d.angleUnit,
      parameter: d.parameter,
      ...(Object.keys(d.fixedCoefficients).length ? { fixedCoefficients: d.fixedCoefficients } : {}),
      ...(d.plotType === "rect" ? {} : { plotType: d.plotType, parameterMin: d.parameterMin, parameterMax: d.parameterMax }),
      frameIndex: d.frame,
      window: d.window,
      pixelWidth: 512,
    };
  }
  const player = createSweepPlayer({
    active: () => app === "dynamic" && tab === "graph" && lcd?.isConnected && isToolActive(),
    refresh: () => refresh(false, true), changed: onTraceChange,
    update: () => {
      for (const button of lcd?.querySelectorAll(".ig-play") || []) labelPlayback(button, getDoc());
    },
  });
  const stop = player.stop;
  function togglePlayback(d) {
    if (player.playing()) stop();
    else player.play(d);
  }
  function labelPlayback(button, d) {
    const running = player.playing();
    const step = d.speed === "step";
    const frames = d.result?.frames;
    const name = t(running ? "graph.stop" : step ? "graph.speedStep" : "geo.play");
    const counter = localizeDigits(String(frames.frameIndex + 1) + "/" + frames.frameCount);
    button.textContent = (running ? "Ⅱ" : step ? "▷" : "▶") + " " + counter;
    button.setAttribute("aria-label", name + " · " + counter);
    const output = button.parentElement?.querySelector(".ig-readout");
    if (output) output.setAttribute("aria-live", running ? "off" : "polite");
    button.title = name + " · OK";
    button.disabled = frames.frameCount === 1 || (step && frames.frameIndex + 1 === frames.frameCount);
  }
  function sweepCaption(d) {
    return d.parameter.id + " = " + localizeDigits(String(d.result.frames.parameterValue));
  }
  // A draft is a sparse set of edits. Unrelated slots inherit the latest
  // shared values. If both editors changed one slot, freeze its other fields
  // too so a new relation or range cannot change the meaning of the draft.
  function protectDraft(peer, id, before) {
    const draft = peer.drafts.get("functions");
    if (!draft?.size) return;
    const locales = draftLocales.get(draft);
    for (let i = 0; i < INSTRUMENT_MAX_FUNCTIONS; i++) {
      if (draft.has("review" + i) || !graphRowKeys.some(key => draft.has(key + i))) continue;
      const old = rowValues(before[i], i, id === "graph");
      const next = rowValues(sharedFunctions[i], i, id === "graph");
      if (graphRowKeys.every(key => old[key] === next[key])) continue;
      // Ignore a change event that simply returned the field to its old value.
      const text = (key, value) => graphRanges.includes(key) ? formatLocaleScalarInput(value) : value;
      const matches = values => graphRowKeys.every(key =>
        (draft.get(key + i) ?? text(key, old[key])) === text(key, values[key]));
      if (matches(old) || matches(next)) {
        for (const key of graphRowKeys) draft.delete(key + i);
        continue;
      }
      for (const [key, value] of Object.entries(old)) {
        if (draft.has(key + i)) continue;
        draft.set(key + i, text(key, value));
        locales?.set(key + i, getCurrentLocale());
      }
      draft.set("review" + i, "yes");
    }
  }
  function syncSharedFunctions(nextFunctions, sourceApp = null, submitting = false) {
    const previous = sharedFunctions;
    invalidateTable();
    sharedFunctions = nextFunctions.slice(0, INSTRUMENT_MAX_FUNCTIONS).map(functionSlot);
    for (const peerId of ["graph", "dynamic"]) {
      const peer = docs.get(peerId);
      if (!peer) continue;
      if (!submitting || peerId !== sourceApp) protectDraft(peer, peerId, previous);
      stopTangent(peer);
      clearTracePins(peer);
      if (peerId === "dynamic") {
        stop();
        peer.trail = [];
        firstSweep.delete(peer);
      }
      peer.functions = sharedFunctions.map((f) => ({ ...f }));
      if (peer.modify && !prepareModify(peer)) peer.modify = false;
      reconcileSelection(peer);
      if (peerId !== sourceApp) {
        peer.result = null;
        peer.error = "";
      }
    }
  }
  // Strip only the outer relation. Both ranges and coefficient bindings
  // belong to the Rust parser, just as they do when the graph is drawn.
  function resolveBoundaryExpression(rawExpr) {
    const body = rawExpr.trim();
    if (/^x\s*[<>=≤≥]/i.test(body))
      return { ok: false, reason: t("graph.solveUnsupportedHorizontal") };
    if (/\{|\[[^\]]*=/.test(body))
      return { ok: false, reason: t("graph.solveUnsupportedFamily") };
    const rel = /^y\s*(<=|>=|≤|≥|<|>|=)\s*/i.exec(body);
    const expression = rel ? body.slice(rel[0].length).trim() : body;
    if (!expression) return { ok: false, reason: t("graph.noSolution") };
    return { ok:true, expression, isInequality:Boolean(rel && rel[1] !== "=") };
  }
  const visibleRow = f => f?.enabled && f.expression.trim() !== "";
  const needsPair = name => name === "intersection" || name === "areaBetween";
  function reconcileSelection(d) {
    // Reconcile the saved solve before choosing a replacement trace row.
    // Otherwise hiding A in A ∩ B silently requests B ∩ B (or C ∩ B).
    if (d.action && !assessSolveCapability(d, d.action).supported) {
      d.action = "";
      d.showSolution = false;
      d.solutionIndex = 0;
      if (d.result) d.result.solution = null;
    }
    if (!visibleRow(d.functions[d.selected]))
      d.selected = Math.max(0, d.functions.findIndex(visibleRow));
  }
  function solveRow(row, actionName) {
    if (!visibleRow(row)) return { ok: false, reason: t("graph.noSolution") };
    if (row.plotType && row.plotType !== "rect") return { ok: false, reason: t("graph.solveUnsupported") };
    const check = resolveBoundaryExpression(row.expression);
    if (check.isInequality && ["integral", "areaBetween", "absoluteIntegral"].includes(actionName))
      return { ok: false, reason: t("graph.solveUnsupportedInequalityIntegral") };
    return check;
  }
  function assessSolveCapability(d, actionName) {
    const selected = d.functions[d.selected];
    const selCheck = solveRow(selected, actionName);
    if (!selCheck.ok) return { supported: false, reason: selCheck.reason };
    let otherFn = null;
    let otherCheck = null;
    if (needsPair(actionName)) {
      otherFn = d.functions.find(f => f.id === d.other && f.id !== selected.id && visibleRow(f));
      if (!otherFn) return { supported: false, reason: t("graph.needTwo") };
      otherCheck = solveRow(otherFn, actionName);
      if (!otherCheck.ok) return { supported: false, reason: otherCheck.reason };
    }
    // A mixed plot, a restricted expression or a reference must not change
    // which rows the solver receives. Include hidden definitions for yN(x).
    const solveFunctions = d.functions.map(row => {
      const spec = functionWire(row);
      if (row === selected) spec.expression = selCheck.expression;
      else if (row === otherFn) spec.expression = otherCheck.expression;
      return spec;
    });
    return {
      supported: true,
      boundary: selCheck.isInequality || Boolean(otherCheck?.isInequality),
      request: {
        functions: solveFunctions,
        coefficients: coefficientBindings(scope(d)),
        window: d.window,
        angleUnit: d.angleUnit,
        selectedId: selected.id,
        action: actionName,
        ...(otherFn ? { otherId: otherFn.id } : {}),
        ...(["integral", "areaBetween", "absoluteIntegral"].includes(actionName)
          ? { bounds: d.bounds }
          : {}),
        ...(["xCal", "yCal"].includes(actionName) ? { input: d.input } : {}),
      },
    };
  }
  const label = (action) =>
    instrumentSolveNames[action]
      ? t(instrumentSolveNames[action])
      : action === "xCal"
        ? "X-Cal"
        : "Y-Cal";
  async function call(op, data) {
    const reply = await engineCall(op, data);
    if (reply.ok !== "true") {
      const err = new Error(reply.error?.message ? graphErrorText(reply.error) : t("graph.noSolution"));
      if (op === "graph.explore" || op === "graph.dynamic.frame") err.graphError = reply.error;
      throw err;
    }
    return reply.result;
  }
  // Scalar window fields retain their original locale/grouping rules.
  // A formula uses Calculate's parser with no access to user memory.
  async function windowExpression(raw, locale, angleUnit) {
    let source = normalizeExpressionNumbers(raw).trim();
    if (!/pi|[π√()*/^×÷]|[^eEᴇ][+\-]/i.test(source)) return NaN;
    // A comma in a function call is an argument separator, just as on
    // Calculate. A bare localized factor such as 1,5π is unambiguous.
    if (!source.includes("(") && getLocaleMeta(locale).decimal === ",")
      source = source.replace(/(\d+),(\d+)/g, "$1.$2");
    try {
      const { value } = await call("calc.scientific.document", {
        version:1, root:{ kind:"expression", source }, angleUnit,
        bindings:{}, requestedRepresentation:"decimal",
      });
      if (value == null || !String(value).trim()) return NaN;
      const n = Number(value);
      return !n && /[1-9]/.test(String(value).split(/[eE]/)[0]) ? NaN : n;
    } catch {
      return NaN;
    }
  }
  function solveChoices(d, kind) {
    return d.functions.flatMap((f, i) => solveRow(f, kind).ok
      ? [[f.id, "y" + igSubscript(i) + " = " + f.expression]] : []);
  }
  function startSolution(d, action) {
    d.action = action;
    d.traceActive = d.modify = false;
    d.sketchMode = d.sketchNotice = "";
    d.showSolution = true;
    d.solutionIndex = 0;
    if (d.result) d.result.solution = null;
  }
  function exploreRequest(d,trace=d.trace) {
    return {functions:d.functions.map(functionWire),angleUnit:d.angleUnit,window:d.window,region:d.region,coefficient:d.coefficient,
      coefficients:coefficientBindings(scope(d)),xs:igTableInputs(d),trace,selected:d.selected,
      ...(traceMember(d) ? { selectedMember: traceMember(d) } : {}) };
  }
  async function refresh(changingCoefficient = false, advancing = false, editedTable = null) {
    const d = getDoc(),
      token = ++pending,
      active = app;
    if (active === "graph" && needsPair(d.action)) reconcileSelection(d);
    stopTangent(d);
    d.revision++;
    d.error = "";
    d.issue = null;
    d.loading = token;
    // A new solve can keep the previous curves on screen. Those pixels
    // say nothing about whether the current sample and answer are ready.
    for (const host of [lcd, companion]) {
      for (const canvas of host?.querySelectorAll("canvas[data-instrument-graph]") || []) {
        if (canvas.dataset.instrumentGraph === active) canvas.setAttribute("aria-busy", "true");
      }
    }
    if (!tracing(d)) clearTracePins(d);
    d.pinFull = false;
    const base = { functions: d.functions.map(functionWire), angleUnit: d.angleUnit };
    const selected = d.selected, at = d.trace;
    const request = { pins:d.tracePins, member:traceMember(d), mark:false, steps:[] };
    d.traceRequest = request;
    if (active === "graph") {
      // Worksheet rows have their own saved bindings. Only the live matrix
      // belongs to the current functions, table inputs and coefficients.
      const key = JSON.stringify([base, d.tableStart, d.tableStep, d.count, d.xs, d.derivatives,
        coefficientBindings(scope(d))]);
      if (d.tableKey !== key) {
        invalidateTable();
        d.tableKey = key;
        if (d.result) {
          // Keep the previous stroke as a dim preview during key repeat.
          // It is never a table, a solution, an export or a saved answer.
          d.previewCurves = changingCoefficient === true ? d.result.sample?.curves : null;
          d.previewTable = editedTable;
          d.result = null;
          if (lcd) render();
        } else {
          d.previewTable = editedTable;
          if ((changingCoefficient === true || editedTable) && lcd) render();
        }
      }
    }
    let sample,
      table,
      solution = null,
      conic = null,
      tracePoint = null,
      frames = null, explore = null;
    try {
      if (active === "dynamic" && d.sweepRow && !d.functions.some(f => f.id === d.sweepRow && f.expression.trim()))
        throw new Error(t("graph.sweepMissing"));
      if (["graph", "dynamic"].includes(active) && !d.sweepRow &&
          !d.functions.some(f => f.enabled && f.expression.trim())) {
        sample = {curves:[]};
      } else if (active === "conic") {
        conic = await call("graph.conic.analyze", {
          model: d.conicModel,
          ...(d.conicModel === "general" ? { coefficients: d.coefficients } : { params: d.conicParams }),
          window: d.window,
          pixelWidth: 512,
        });
        sample = { curves: [{ segments: conic.segments }] };
      } else if (active === "dynamic") {
        const request = sweepRequest(d);
        const ready = firstSweep.get(d);
        firstSweep.delete(d);
        frames = ready && ready.key === JSON.stringify(request) ? ready.sample
          : await call("graph.dynamic.frame", request);
        sample = frames.sample;
        if (sample.regionRuns) explore = sample;
      } else if (active === "graph" && (d.modify || coefficientNames(d).length || d.functions.some(f =>
        f.enabled && (/^\s*[xy]\s*(?:[<>≤≥]|=)/i.test(f.expression) ||
          /[\[{]|\by\d|\bA(?:x|y)?\b|\(\s*[a-z]\s*=/i.test(f.expression) ||
          /[\[{]|\by\d/i.test(f.xExpression || ""))))) {
        const query = exploreRequest(d);
        if (!Object.values(query.coefficients).every(Number.isFinite)) throw Error(t("graph.modifyRange"));
        try {
          explore = await call("graph.explore", query);
        } catch (err) {
          // A saved cursor can outlive its column. Retry the first member
          // only on restore, never redirect a live trace to another curve.
          if (!d.restoringMember || !query.selectedMember || !err.graphError || token !== pending) throw err;
          chooseCurve(d, selected);
          request.member = 0;
          explore = await call("graph.explore", exploreRequest(d));
        }
        if (token === pending) d.restoringMember = false;
        sample={curves:explore.curves};table=explore.table;tracePoint=explore.tracePoint;
      } else {
        const projected = active === "projected";
        const result = await Promise.all([
          call("graph.sample", {
            ...base,
            ...d.window,
            pixelWidth: 640,
            ...d.scales,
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
            : call("graph.table", { ...base, xStart: d.tableStart, xStep: d.tableStep, count: d.count, derivatives: d.derivatives, ...(d.xs.length ? { xs: d.xs } : {}) }),
          call("graph.trace", { ...base, x: d.trace, plotType: d.plotType }),
        ]);
        [sample, table] = result;
        const tp = result[2].values[selected];
        if (tp?.y != null) tracePoint = [tp.xCoordinate ?? at, tp.y];
      }
      const failed = sample?.curves.find(c => c.error);
      if (failed) {
        const err = new Error(graphErrorText(failed.error));
        err.graphError = failed.error;
        err.curveId = failed.id;
        throw err;
      }
      if (active === "graph" && table && d.action && token === pending) {
        const capability = assessSolveCapability(d, d.action);
        if (!capability.supported) {
          solution = { error: capability.reason, points: [], intervals: [], polygons: [] };
        } else {
          try {
            const solved = await call("graph.solve", capability.request);
            solution = { ...solved, answers: graphAnswers(solved), boundary: !!capability.boundary };
          } catch (err) {
            solution = { error: String(err.message || err), points: [], intervals: [], polygons: [] };
          }
        }
      }
      // A later arrow can supersede this cursor, but its predecessor may
      // still owe the user a mark. A fresh pins array closes that session.
      if (active !== app || docs.get(active) !== d) return;
      const mark = request.mark && request.pins === d.tracePins && tracing(d);
      if (mark) toggleTracePin(d, tracePoint, selected, request.member);
      if (token !== pending) {
        if (mark && !d.loading) render();
        return;
      }
      if (active === "dynamic" && d.trailOn && d.result?.sample && d.result.frames?.frameIndex !== d.frame) {
        rememberSweep(d.trail, d.result.sample);
      }
      d.result = { sample, table, solution, conic, frames, tracePoint, explore };
      if (d.action) {
        const count = solution?.answers?.length ?? 0;
        let index = d.solutionIndex < count ? d.solutionIndex : 0;
        for (const step of request.steps) index = Math.max(0, Math.min(count - 1, index + step));
        if (d.solutionIndex !== index) {
          d.solutionIndex = index;
          onTraceChange();
        }
      }
      if (active === "graph") {
        if (table) publishVariable("FResult",table.rows.map(row=>[row.x,...row.values]));
        else invalidateTable();
      }
    } catch (err) {
      if (token !== pending || active !== app || docs.get(active) !== d) return;
      if (active === "graph") invalidateTable();
      d.issue = graphIssue(d.functions, err.graphError, err.curveId);
      const raw = d.issue && functionText.get(d.functions)?.get(d.issue.field);
      if (raw && normalizeGraphInput(raw) === d.issue.value) d.issue.typed = raw;
      d.error = String(err.message || err);
      d.result = null;
    }
    d.loading = 0;
    d.previewCurves = null;
    d.previewTable = null;
    d.traceRequest = null;
    // Do not replace a moving plot under a finger or keyboard focus.
    // Only the sampled paths and coefficient change during playback.
    const play = advancing && active === "dynamic" && tab === "graph" && d.result?.frames &&
      lcd?.querySelector(".ig-play");
    if (play) {
      labelPlayback(play, d);
      if (play.disabled && document.activeElement === play)
        lcd.querySelector(".ig-canvas")?.focus({ preventScroll:true });
      lcd.querySelector(".ig-readout").textContent = sweepCaption(d);
      if (companion) renderCompanion();
      repaint();
    } else if (lcd) {
      render();
      resumeTableEntry();
    } else if (companion && !companion.hidden) renderCompanion();
  }
  // Trace entry is a short-lived editor over the plot. Neither an unfinished
  // number nor a stale worker response may move the saved cursor.
  let traceEditor = null;
  // The two corners form a temporary overlay, never a stored plot. Leave the
  // current analysis, Trace pins and previous window untouched until commit.
  let regionZoom = null, drag = null;
  // The preference is persistent. A newly opened table starts with a blank
  // plot and the cursor in the table, even after restoring a saved session.
  let tableWindow = "table", tablePlotDrawn = false;
  const splitTable = () => app === "graph" && tab === "table" && tableWithGraph();
  const plotActive = () => splitTable() && tableWindow === "graph";
  const graphLinked = () => splitTable() && tableWindow === "link";
  const canDrawTable = d => !d.error && d.result?.table?.rows.length && d.result.sample?.curves.length &&
    d.functions.some(visibleRow);
  function resetTableWindow() {
    tableWindow = "table";
    tablePlotDrawn = false;
    if (!lcd || app !== "graph" || tab !== "table") return;
    closeTraceEditor(false);
    getDoc().traceActive = false;
    clearTracePins(getDoc());
    render();
    resumeTableEntry();
  }
  function activateWindow(next) {
    const d = getDoc();
    if (!splitTable() || traceEditor || (next !== "table" && (tableJobs.size || !canDrawTable(d)))) return;
    if (next === "link" && !tablePlotDrawn) return;
    tableWindow = next;
    if (next === "graph") tablePlotDrawn = true;
    clearTracePins(d);
    d.action = "";
    d.traceActive = false;
    if (!visibleRow(d.functions[d.selected])) d.selected = Math.max(0, d.functions.findIndex(visibleRow));
    if (next === "link") goToTableRow(d, d.row);
    else {
      render();
      if (next === "table") resumeTableEntry();
      onTraceChange();
    }
  }
  const tracing = d => lcd && app === "graph" && (tab === "graph" || plotActive()) && d.traceActive &&
    !d.action && !d.modify && !d.sketchMode;
  const pointLabel = point => "(" + point.map(igNumber).join(", ") + ")";
  function closeTraceEditor(focus = true) {
    if (!traceEditor) return;
    const wasTable = traceEditor.table;
    if (wasTable && !focus) setAsideTableEntry();
    traceEditor.form.remove();
    traceEditor = null;
    if (focus && wasTable) {
      render();
      resumeTableEntry();
    } else if (focus) {
      // A sample may have arrived while the editor held the old LCD in place.
      render();
      lcd?.querySelector(".ig-canvas")?.focus({ preventScroll: true });
    }
  }
  const modifying = d => lcd && app === "graph" && tab === "graph" && d.modify;
  function prepareModify(d) {
    const rows = modifyRows(d);
    if (!rows.length) return false;
    d.modify = true;
    d.modifyIssue = "";
    d.modifyKey = rows.includes(d.modifyKey) && d.modifyKey !== "Δ" ? d.modifyKey : rows[0];
    d.traceActive = d.showSolution = false;
    d.action = d.sketchMode = d.sketchNotice = "";
    if (d.result) d.result.solution = null;
    clearTracePins(d);
    return true;
  }
  function finishModify(d) {
    d.modify = false;
    d.modifyIssue = "";
    closeTraceEditor(false);
    render();
    onTraceChange();
  }
  function modifyTool(setup) {
    const d = getDoc();
    if (!setup && modifying(d)) return finishModify(d);
    if (!modifyRows(d).length) {
      // Give the action somewhere useful to go, without inserting a
      // fabricated coefficient or replacing a function the user typed.
      const field = onEditFunction("graph", "y" + d.selected, false);
      const form = field?.closest(".ig-form");
      if (form) {
        form.querySelector(".ig-modify-guide")?.remove();
        const hint = igElement("div", "ig-modify-guide", t("graph.modifyGuide"));
        hint.setAttribute("role", "status");
        form.prepend(hint);
        form.scrollTop = 0;
        form.addEventListener("input", () => hint.remove(), { once:true });
        if (field.getBoundingClientRect().bottom <= form.getBoundingClientRect().bottom)
          field.focus({ preventScroll:true });
      }
      return;
    }
    if (setup) return edit("modifySetup");
    if (!prepareModify(d)) return;
    switchTab("graph");
    refresh();
    onTraceChange();
  }
  function coefficientAt(d, key) {
    return key === "Δ" ? d.modifyStep : coefficientValue(scope(d), key);
  }
  function commitCoefficient(d, key, value) {
    d.modifyIssue = "";
    if (key === "Δ") {
      d.modifyStep = value;
      render();
    } else {
      // Do not turn an untouched register into a local override.
      const names = coefficientNames(d);
      d.modifyCoefficients = Object.fromEntries(Object.entries({ ...d.modifyCoefficients, [key]:value })
        .filter(([id]) => names.includes(id)));
      d.coefficient = d.modifyCoefficients.A ?? 1;
      refresh(true);
    }
    onTraceChange();
  }
  function openCoefficient(d, key) {
    if (!modifying(d) || regionZoom || traceEditor || !modifyRows(d).includes(key)) return;
    d.modifyKey = key;
    d.modifyIssue = "";
    const input = startTraceEntry("", true);
    if (input) {
      input.value = formatLocaleScalarInput(coefficientAt(d, key));
      input.focus({ preventScroll:true });
      input.select();
      if (companion && !companion.hidden) renderCompanion();
    }
  }
  function coefficientStrip(wrap, d, compact) {
    const group = igElement("div", "ig-readout ig-coefficients");
    group.setAttribute("role","group");
    group.dir = "ltr";
    group.setAttribute("aria-label", t("bundle.modify"));
    const editable = compact || !browseOnly;
    for (const id of modifyRows(d)) {
      const value = formatLocaleScalarInput(coefficientAt(d, id));
      const label = id + " = " + value;
      const button = igElement(editable ? "button" : "span", "ig-coefficient", label);
      button.dir = "ltr";
      button.dataset.coefficient = id;
      button.title = label;
      if (editable) {
        button.type = "button";
        button.setAttribute("aria-pressed",String(id === d.modifyKey));
        button.setAttribute("aria-label", (id === "Δ" ? t("graph.tableStep") : t("bundle.modify")) + " · " + label);
        button.addEventListener("click", () => openCoefficient(d, id));
      }
      if (id === d.modifyKey) button.classList.add("ig-current-coefficient");
      group.append(button);
    }
    wrap.append(group);
    const current = group.querySelector(".ig-current-coefficient");
    if (current && current.offsetLeft + current.offsetWidth > group.clientWidth)
      group.scrollLeft = current.offsetLeft - (group.clientWidth - current.offsetWidth) / 2;
    if (d.modifyIssue) {
      const issue = igElement("output", "ig-modify-issue", d.modifyIssue);
      issue.setAttribute("role","alert");
      wrap.append(issue);
    }
  }
  function moveCoefficient(d, key, delta) {
    const rows = modifyRows(d);
    if (!rows.length) {
      finishModify(d);
      return true;
    }
    const index = Math.max(0, rows.indexOf(d.modifyKey));
    if (["ok","exe"].includes(key) || (d.modifyKey === "Δ" && ["left","right"].includes(key))) {
      openCoefficient(d, d.modifyKey);
    } else if (["up","down","page-up","page-down"].includes(key)) {
      d.modifyKey = rows[Math.max(0, Math.min(rows.length - 1, index + delta))];
      d.modifyIssue = "";
      render();
      onTraceChange();
    } else if (["left","right"].includes(key)) {
    const current = coefficientAt(d, d.modifyKey);
      const value = coefficientStep(current, d.modifyStep, delta);
      if (!Number.isFinite(value) || value === current) {
        d.modifyIssue = t("graph.modifyRange");
        render();
      } else commitCoefficient(d, d.modifyKey, value);
    }
    return true;
  }
  function stopTangent(d) {
    if (d.sketchMode !== "tangent") return;
    d.tangentJob = d.tangentPreview = null;
    d.sketchMode = d.sketchNotice = "";
  }
  // Preview belongs to one cursor and one graph revision. Only OK or a click
  // copies the confirmed line into sketches. A late worker reply cannot draw
  // on a different curve or revive a preview closed with Back.
  async function requestTangent(d, at, place = false) {
    if (d !== getDoc() || d.sketchMode !== "tangent" || app !== "graph" || tab !== "graph") return;
    const { revision, selected, window:view } = d;
    const [lo, hi] = igTraceRange(d);
    const trace = Math.max(lo, Math.min(hi, at));
    const current = d.tangentJob;
    if (current && current.trace === trace && current.revision === revision &&
        current.selected === selected && current.view === view) {
      if (place) {
        current.place = true;
        if (d.tangentPreview) confirmTangent(d);
      }
      return;
    }
    const job = { trace, revision, selected, view, place };
    d.tangentAt = trace;
    d.tangentJob = job;
    d.tangentPreview = null;
    d.sketchNotice = "";
    render();
    const result = await call("graph.explore", exploreRequest(d, trace)).catch(() => null);
    if (!lcd?.isConnected || !isToolActive() || app !== "graph" || tab !== "graph" ||
        d !== getDoc() || d.sketchMode !== "tangent" || job !== d.tangentJob ||
        d.revision !== revision || d.selected !== selected || d.window !== view) return;
    d.tangentPreview = derivativeLine("tangent", result);
    if (!d.tangentPreview) {
      d.sketchNotice = "unresolved";
      d.tangentJob = null;
    } else if (job.place) return confirmTangent(d);
    render();
  }
  function confirmTangent(d) {
    const line = d.tangentPreview;
    const same = d.sketches.find(item => item.kind === "tangent" && item.slope === line.slope &&
      item.vertical === line.vertical && item.point.every((n, i) => n === line.point[i]));
    if (same) {
      d.tangentPreview = same;
      render();
      return;
    }
    if (d.sketches.length >= 80) d.sketchNotice = "full";
    else {
      d.sketches.push(line);
      d.sketchNotice = "";
    }
    render();
  }
  function beginTangent(d) {
    d.traceActive = d.showSolution = false;
    d.action = "";
    clearTracePins(d);
    reconcileSelection(d);
    switchTab("graph");
    const [lo, hi] = igTraceRange(d);
    requestTangent(d, lo < 0 && hi > 0 ? 0 : (lo + hi) / 2);
  }
  function tangentKey(d, key) {
    const [lo, hi] = igTraceRange(d);
    const at = d.tangentAt;
    if (key === "ok" || key === "exe") requestTangent(d, at, true);
    else {
      const step = { left:-1, right:1, up:1, down:-1 }[key];
      if (step) requestTangent(d, at + step * (hi - lo) / 40);
    }
    return true;
  }
  function traceBack() {
    if (regionZoom) {
      regionZoom.back();
      return true;
    }
    if (traceEditor) {
      closeTraceEditor();
      return true;
    }
    const d = getDoc();
    if (d.sketchMode === "tangent") {
      stopTangent(d);
      render();
      return true;
    }
    if (graphLinked() || (plotActive() && !tracing(d))) {
      activateWindow("table");
      return true;
    }
    if (d.error && d.issue && !d.loading) {
      editIssue(d, false);
      return true;
    }
    if (modifying(d)) {
      finishModify(d);
      return true;
    }
    if (app === "graph" && tab === "graph" && showingCycle(d) && canInspectCycle(d)) {
      previousWindow(d);
      return true;
    }
    if (app === "graph" && tab === "graph" && d.action && d.showSolution) {
      d.showSolution = false;
      d.action = "";
      d.traceActive = false;
      if (d.result) d.result.solution = null;
      render();
      refresh();
      onTraceChange();
      return true;
    }
    if (!tracing(d)) return false;
    d.traceActive = false;
    clearTracePins(d);
    render();
    onTraceChange();
    return true;
  }
  // Trace, Modify and the table all take one number over the current screen.
  function numberEntry(axis, name, field) {
    const form = igElement("form", "ig-trace-entry");
    const input = igElement("input");
    input.type = "text";
    input.dir = "ltr";
    input.inputMode = "decimal";
    input.maxLength = 192;
    input.autocomplete = "off";
    input.dataset.graphField = field;
    input.setAttribute("aria-label", name + " · " + axis);
    const confirm = igElement("button", null, "OK");
    confirm.type = "submit";
    const cancel = igElement("button", null, "×");
    cancel.type = "button";
    cancel.setAttribute("aria-label", t("action.cancel"));
    cancel.addEventListener("click", () => closeTraceEditor());
    const error = igElement("output");
    error.setAttribute("role", "alert");
    error.id = "ig-trace-error";
    input.setAttribute("aria-describedby", error.id);
    error.dir = "auto";
    form.dir = "ltr";
    form.append(igElement("span", null, axis + " ="), input, confirm, cancel, error);
    return { form, input, error };
  }
  function entrySource(raw) {
    const source = normalizeExpressionNumbers(raw).trim().replaceAll("−", "-");
    // A deck dot always means decimal, even if the system locale groups
    // thousands with dots. Keep commas inside function calls intact.
    return /^[+-]?\d*,\d+(?:e[+-]?\d+)?$/i.test(source) && getLocaleMeta(getCurrentLocale()).decimal === ","
      ? source.replace(",", ".") : source;
  }
  // A nonzero number can still round to zero on its way to binary64.
  const vanishes = (value, at) => !at && /[1-9]/.test(value.split(/[eE]/)[0]);
  async function entryNumber(source, angleUnit) {
    if (!source) throw Error(t("error.invalidNumber"));
    const { value } = await call("calc.scientific.document", {
      version: 1, root: { kind:"expression", source }, angleUnit,
      bindings: {}, requestedRepresentation:"decimal",
    });
    const at = value == null || String(value).trim() === "" ? NaN : Number(value);
    return { at, vanished: vanishes(String(value), at) };
  }

  // Guide v2.20 p. 90: a number typed on the table replaces the x-value on
  // the cursor's line. The result is an ordinary list of x-values, so the
  // range, a saved session and History keep their present form.
  const onTableTab = () => app === "graph" && ["table", "link"].includes(tab);
  const canEditTable = d => lcd && onTableTab() && !plotActive() && !d.error && !!(d.result?.table || d.loading) &&
    igTableLength(d) >= 1 && igTableLength(d) <= 200;
  const tableEntry = () => traceEditor?.table ? traceEditor : null;
  // Expressions are worked out in the background, so the next number can be
  // typed at once. A refused one waits here until it can be mended, and so
  // does a number left unfinished for another tab or app.
  const tableJobs = new Set();
  let waitingEntries = [];
  function startTableEntry(source, refused = false) {
    const d = getDoc();
    if (traceEditor || regionZoom || !canEditTable(d)) return;
    const { form, input, error } = numberEntry(tableDomain(d), t("db.edit"), "tableX");
    form.classList.add("ig-table-entry");
    (lcd.querySelector(".ig-link[data-window], .ig-link-plot .ig-plot") || lcd).append(form);
    const draw = lcd.querySelector(".ig-draw-table");
    if (draw) draw.disabled = true;
    const refuse = () => {
      input.setAttribute("aria-invalid", "true");
      error.textContent = t("error.invalidNumber");
      revealTableRow();
    };
    traceEditor = { form, doc:d, table:true, input, refuse };
    input.value = source;
    input.setSelectionRange(source.length, source.length);
    if (refused) refuse();
    else revealTableRow();
    input.addEventListener("input", () => {
      error.textContent = "";
      input.removeAttribute("aria-invalid");
    });
    // A keyboard's own arrow keys would otherwise stay inside the box.
    input.addEventListener("keydown", event => {
      const key = { ArrowUp:"up", ArrowDown:"down", PageUp:"page-up", PageDown:"page-down" }[event.key];
      if (!key || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      move(key);
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      storeTableEntry(input.value.trim() ? d.row + 1 : d.row);
    });
    return input;
  }
  // The calculator's keys work without focus. On a touch screen it would
  // bring up a second keyboard over them.
  const touchScreen = () => !!window.matchMedia?.("(pointer: coarse)").matches;
  function editTableRow(source, refused = false) {
    const input = startTableEntry(source, refused);
    if (!touchScreen()) input?.focus({ preventScroll:true });
  }
  // The box may cover the last lines of a small or enlarged screen, and
  // Graph-Link has room for only a few of them.
  function revealTableRow() {
    const form = tableEntry()?.form, row = lcd?.querySelector(".ig-picked");
    const host = lcd?.querySelector(".ig-link-table") || lcd;
    if (!row) return;
    const edge = form?.parentElement === host ? form.getBoundingClientRect().top : host.getBoundingClientRect().bottom;
    host.scrollTop += Math.max(0, row.getBoundingClientRect().bottom - edge);
    if (splitTable()) {
      const rect = host.getBoundingClientRect();
      host.scrollTop += Math.min(0, row.getBoundingClientRect().top - rect.top);
      const cell = row.querySelector(".ig-linked-cell") || row.cells[0];
      if (cell) {
        const at = cell.getBoundingClientRect();
        host.scrollLeft += Math.min(0, at.left - rect.left) + Math.max(0, at.right - rect.right);
      }
    }
  }
  function goToTableRow(d, row, editedTable = null) {
    d.action = "";
    d.row = Math.max(0, Math.min(igTableLength(d) - 1, row));
    d.trace = igTableInput(d, d.row);
    d.traceActive = !splitTable() || graphLinked();
    refresh(false, false, editedTable);
    onTraceChange();
  }
  // Every way on from the box stores the number first: EXE, another line
  // and a tap. Only Back, AC and a restart of the app give it up.
  function storeTableEntry(target) {
    const { doc:d, input, refuse } = tableEntry();
    const row = d.row, raw = input.value, source = entrySource(raw);
    const plain = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(source);
    const at = plain ? Number(source) : NaN;
    if (plain && (!Number.isFinite(at) || vanishes(source, at))) return refuse();
    input.value = "";
    closeTraceEditor(false);
    if (source) {
      // The latest number for a line wins, whichever answer arrives first.
      for (const job of tableJobs) if (job.row === row) tableJobs.delete(job);
      waitingEntries = waitingEntries.filter(entry => entry.row !== row);
    }
    d.row = target;
    if (plain) setTableInput(d, row, at);
    else {
      goToTableRow(d, target);
      if (source) evaluateTableEntry(d, row, raw, source);
    }
    resumeTableEntry();
  }
  async function evaluateTableEntry(d, row, raw, source) {
    const job = { row };
    tableJobs.add(job);
    let at = NaN;
    try {
      const result = await entryNumber(source, d.angleUnit);
      if (!result.vanished) at = result.at;
    } catch { /* The box returns with the text and a message. */ }
    if (!tableJobs.delete(job) || d !== docs.get("graph")) return;
    if (Number.isFinite(at)) return setTableInput(d, row, at);
    waitingEntries.push({ d, row, raw, refused:true });
    resumeTableEntry();
  }
  function setAsideTableEntry() {
    const { doc:d, input } = tableEntry();
    if (input.value.trim())
      waitingEntries.push({ d, row:d.row, raw:input.value, refused:input.hasAttribute("aria-invalid") });
  }
  function resumeTableEntry() {
    const d = getDoc();
    waitingEntries = waitingEntries.filter(entry => entry.d === docs.get("graph"));
    if (!waitingEntries.length || traceEditor || !canEditTable(d)) return;
    const { row, raw, refused } = waitingEntries.shift();
    goToTableRow(d, row);
    render();
    editTableRow(raw, refused);
  }
  function setTableInput(d, row, value) {
    const xs = igTableInputs(d).slice(), at = value + 0;
    if (row >= xs.length) return;
    const same = xs[row] === at;
    xs[row] = at;
    if (!same) {
      d.xs = xs;
      // A list left unfinished under TOOLS is now older than the table.
      const draft = d.drafts.get("table");
      if (draft?.get("xs")?.trim()) draft.set("xsReview", "yes");
      else draft?.delete("xs");
    }
    if (d !== getDoc()) {
      // Answered after the person went to another app. Draw it on return.
      if (same) return;
      d.result = null;
      invalidateTable();
      return onTraceChange();
    }
    if (!lcd || !onTableTab()) {
      refresh();
      refreshForms.get(lcd?.querySelector("form.ig-table-tools"))?.();
      return onTraceChange();
    }
    // Leave the other lines on the screen while this one is worked out.
    const shown = d.result ?? (d.loading ? d.previewTable : null);
    goToTableRow(d, d.row, same || !shown?.table ? null : { explore:shown.explore, table:{ ...shown.table,
      rows:shown.table.rows.map((r, i) => i === row ? { ...r, x:at, pending:true } : r) } });
  }
  function cancelTableEntry() {
    if (!tableEntry()) return false;
    closeTraceEditor();
    return true;
  }
  function startTraceEntry(text, explicit = false) {
    const d = getDoc();
    if (onTableTab() && !plotActive()) {
      const opens = /^(?:[0-9.,+π(-]|[a-z]\w*\()/i.test(normalizeExpressionNumbers(text));
      return opens ? startTableEntry("") : undefined;
    }
    const coefficient = modifying(d) ? d.modifyKey : "";
    if (regionZoom || traceEditor || (!coefficient && !tracing(d))) return;
    if (!explicit && !/^[0-9.,+−π-]$/.test(normalizeExpressionNumbers(text))) return;
    const plot = lcd?.querySelector(".ig-plot");
    if (!plot) return;
    const axis = coefficient || igTraceAxis(d);
    const { form, input, error } = numberEntry(axis, t(coefficient ? "bundle.modify" : "graph.traceTitle"),
      coefficient ? "coefficient" : "trace");
    (lcd.querySelector(".ig-link[data-window]") || plot).append(form);
    const editor = { form, doc:d, revision: 0, coefficient };
    traceEditor = editor;
    input.addEventListener("input", () => {
      editor.revision++;
      error.textContent = "";
      input.removeAttribute("aria-invalid");
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const rev = ++editor.revision;
      const current = () => traceEditor === editor && rev === editor.revision && form.isConnected &&
        getDoc() === d && (coefficient ? modifying(d) && d.modifyKey === coefficient : tracing(d));
      function invalid(message, dir = "auto") {
        if (!current()) return;
        error.dir = dir;
        error.textContent = message;
        input.setAttribute("aria-invalid", "true");
        input.focus({ preventScroll: true });
      }
      try {
        const { at, vanished } = await entryNumber(entrySource(input.value), d.angleUnit);
        if (!current()) return;
        if (!Number.isFinite(at)) throw Error(t("error.invalidNumber"));
        if (coefficient) {
          if (vanished) return invalid(t("graph.modifyRange"));
          if (coefficient === "Δ" && at <= 0) return invalid(t("graph.modifyPositive"));
          closeTraceEditor(false);
          commitCoefficient(d, coefficient, at);
          lcd?.querySelector(".ig-canvas")?.focus({ preventScroll: true });
          return;
        }
        const [lo,hi] = igTraceRange(d);
        if (at < lo || at > hi) {
          invalid(igNumber(lo) + " ≤ " + axis + " ≤ " + igNumber(hi), "ltr");
          return;
        }
        closeTraceEditor();
        d.trace = at;
        refresh();
        onTraceChange();
      } catch {
        invalid(t("error.invalidNumber"));
      }
    });
    return input;
  }

  function clearTracePins(d) {
    d.tracePins = [];
    d.traceRequest = null;
    d.pinFull = false;
  }
  function leavePlot(finishTable = false) {
    regionZoom = null;
    closeTraceEditor(false);
    const d = getDoc();
    d.modify = false;
    stopTangent(d);
    clearTracePins(d);
    // On the way to Calculate, let the latest matching table finish.
    // Switching graph documents or clearing data invalidates its token.
    if (d.loading && !(finishTable && app === "graph")) {
      pending++;
      d.loading = 0;
      d.previewCurves = null;
      d.result = null;
    }
  }
  function toggleTracePin(d, point, curve, member = traceMember(d)) {
    if (!point?.every(Number.isFinite)) return;
    const pins = d.tracePins;
    const index = pins.findIndex(pin => pin.curve === curve && pin.member === member &&
      pin.point.every((v,i) => Math.abs(v - point[i]) <=
        8 * Number.EPSILON * Math.max(1, Math.abs(v), Math.abs(point[i]))));
    if (index >= 0) pins.splice(index, 1);
    else if (pins.length < 32) pins.push({ point:point.slice(), curve, member });
    else d.pinFull = true;
  }

  function switchTab(next) {
    if (next !== "graph") {
      stopTangent(getDoc());
      stop();
      regionZoom = null;
    }
    if (next !== "parameters") currentForm = null;
    tab = next;
    onChange(next);
    render();
  }
  // Visual choices must not commit a formula, change a trace, or sample again.
  let previewCanvas = null;
  const deferredPaint = new WeakSet();
  function preview(canvas) {
    previewCanvas = canvas;
    observer?.observe(canvas);
    repaint();
    return () => {
      observer?.unobserve(canvas);
      if (previewCanvas === canvas) previewCanvas = null;
    };
  }
  function restyle() {
    for (const host of [lcd, companion]) {
      if (!host) continue;
      for (const label of host.querySelectorAll("[data-plot-label]")) {
        label.hidden = !plotStyle()[label.dataset.plotLabel];
      }
    }
    repaint();
  }
  let pendingPaint = 0;
  function repaint() {
    if (pendingPaint) return;
    pendingPaint = requestAnimationFrame(() => {
      pendingPaint = 0;
      if (drag && (!drag.canvas.isConnected || drag.doc !== getDoc() || drag.doc.window !== drag.origin ||
          lcd?.inert || regionZoom)) drag = null;
      if (previewCanvas) igPaint(previewCanvas, getDoc(), false, null, null, plotStyle());
      for (const host of [lcd, companion]) {
        if (!host) continue;
        const picking = lcd?.querySelector(".ig-root-picker select")?.value;
        for (const c of host.querySelectorAll("canvas[data-instrument-graph]")) {
          // On phones one of the two screens is hidden. Its next visible
          // bounds can be exactly the same as before the sheet was opened.
          const region = c.hasAttribute("data-region") && regionZoom?.state;
          if (region) updateRegionPrompt(c, region);
          if (igPaint(c, getDoc(), host === lcd, null, picking, plotStyle(), region, drag?.view)) deferredPaint.delete(c);
          else deferredPaint.add(c);
        }
      }
    });
  }
  // During curve choice both plots preview the candidate line. Neither
  // accepts a Trace gesture or displays the last committed coordinates.
  function curvePreview() {
    const plot = igElement("div", "ig-plot");
    const canvas = igElement("canvas", "ig-canvas");
    canvas.dataset.instrumentGraph = app;
    canvas.setAttribute("aria-hidden", "true");
    plot.append(canvas);
    observer?.observe(canvas);
    return plot;
  }
  const diagnosticText = value => graphDiagnosticLabel(value, t);
  function updateRegionPrompt(canvas, state) {
    const prompt = canvas.parentElement.querySelector(".ig-region-prompt");
    const label = t(state.invalid ? "graph.zoomInvalid" : state.start ? "graph.zoomOpposite" : "graph.zoomFirst");
    const coords = pointLabel(zoomCoordinates(getDoc().window, state.cursor));
    if (prompt.firstChild.textContent !== label) prompt.firstChild.textContent = label;
    if (prompt.lastChild.textContent !== coords) prompt.lastChild.textContent = coords;
    prompt.classList.toggle("ig-region-top", state.cursor[1] > 0.5);
  }
  function plotDescription(d) {
    const rows = igPlotLabels(d).map(row => row.text);
    for (const c of d.result?.sample?.curves || []) {
      if (c.wave) rows.push(t("graph.waveRange") + " " + waveLabel(c.wave));
    }
    return rows.join(" · ");
  }
  function canvasView(host, compact) {
    const wrap = igElement("div", "ig-plot"),
      canvas = igElement("canvas", "ig-canvas");
    canvas.dataset.instrumentGraph = app;
    canvas.setAttribute("aria-label", t("graph.title"));
    // The first frame can contain just the axes. Announce completion only
    // after the matching sample, ticks and curve labels have been drawn.
    canvas.setAttribute("aria-busy", "true");
    canvas.tabIndex = 0;
    const activeDoc=getDoc();
    const description = plotDescription(activeDoc);
    if (description) canvas.setAttribute("aria-description", description);
    if (regionZoom) {
      const pick = regionZoom;
      const prompt = igElement("div", "ig-region-prompt");
      prompt.id = compact ? "igRegionLcd" : "igRegionCompanion";
      if (compact) {
        prompt.setAttribute("role", "status");
        prompt.setAttribute("aria-atomic", "true");
      }
      const coordinate = igElement("bdi");
      coordinate.dir = "ltr";
      prompt.append(igElement("span"), coordinate);
      canvas.dataset.region = "box";
      canvas.setAttribute("aria-label", t("graph.zoomBox"));
      canvas.setAttribute("aria-describedby", prompt.id);
      wrap.append(canvas, prompt);
      host.append(wrap);
      updateRegionPrompt(canvas, pick.state);
      pick.bind(canvas, () => regionZoom === pick && !lcd?.inert);
      observer?.observe(canvas);
      return;
    }
    const onSketchUpdate = () => (activeDoc.sketchNotice ? render() : repaint());
    if (["graph","conic"].includes(app)) bindSketch(canvas, activeDoc,
      trace => call("graph.explore", exploreRequest(activeDoc, trace)), onSketchUpdate, ([x, y]) => {
        if (!canvas.isConnected || lcd?.inert || (!compact && browseOnly)) return;
        const axis = igTraceAxis(activeDoc);
        const [lo, hi] = igTraceRange(activeDoc);
        const { xMin, xMax } = activeDoc.window;
        const at = axis === "x" ? x : axis === "y" ? y : lo + (hi - lo) * (x - xMin) / (xMax - xMin);
        requestTangent(activeDoc, at, true);
      });
    bindPlotGesture(canvas, {
      active: () => canvas.isConnected && !lcd?.inert && !traceEditor && !regionZoom &&
        (!splitTable() || plotActive()) &&
        (compact || !browseOnly) && activeDoc === getDoc() && (!drag || drag.canvas === canvas),
      currentView: () => activeDoc.window,
      preview: view => {
        if (view) drag = { canvas, doc:activeDoc, origin:activeDoc.window, view };
        else if (drag?.canvas === canvas) drag = null;
        repaint();
      },
      commit: view => applyZoom(activeDoc, view),
      tap(e) {
        if (modifying(activeDoc)) return;
        const rect = canvas.getBoundingClientRect(), axis = igTraceAxis(activeDoc);
        const fraction = axis === "y" ? (rect.bottom-e.clientY) / rect.height : (e.clientX-rect.left) / rect.width;
        const [lo,hi] = axis === "x" ? [activeDoc.window.xMin,activeDoc.window.xMax] : igTraceRange(activeDoc);
        activeDoc.trace = lo + Math.max(0, Math.min(1, fraction)) * (hi-lo);
        igClampTrace(activeDoc);
        activeDoc.traceActive = true;
        activeDoc.action = "";
        refresh();
        onTraceChange();
      },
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
      sol = d.action ? d.result?.solution : null;
    const point = d.action ? sol?.points?.[d.solutionIndex] : d.result?.tracePoint;
    let readout = "", coordinate = false, answer = "";
    if (d.sketchMode === "tangent") {
      const placed = d.tangentPreview && d.sketches.includes(d.tangentPreview);
      canvas.dataset.tangent = d.sketchNotice ? "invalid" : placed ? "placed" :
        d.tangentPreview ? "preview" : "pending";
      if (d.sketchNotice) readout = t(d.sketchNotice === "full" ? "graph.pinLimit" : "graph.noTangent");
      else {
        readout = t("bundle.tangent");
        if (placed) answer = pointLabel(d.tangentPreview.point);
      }
    }
    else if (d.sketchNotice) readout = t(d.sketchNotice === "dense" ? "graph.waveRange" : "graph.noTangent");
    else if (d.sketchMode) readout = t("bundle." + d.sketchMode);
    else if (modifying(d)) coefficientStrip(wrap, d, compact);
    else if (sol?.error) readout = sol.error;
    else if (d.showSolution && sol?.integral != null) readout = "∫ = " + igNumber(sol.integral);
    else if (d.result?.frames) readout = sweepCaption(d);
    else if (d.action && sol && sol.integral == null) {
      const current = sol.answers[d.solutionIndex];
      if (current) {
        const position = graphPosition(sol, d.solutionIndex);
        readout = (point ? label(d.action) : t("graph.sampledOverlap")) +
          (sol.boundary ? " (" + t("graph.boundaryTag") + ")" : "");
        answer = localizeDigits(current + (position ? " · " + position : ""));
      } else readout = t("graph.noSolution");
    }
    else if (tracing(d) && d.pinFull) readout = t("graph.pinLimit");
    else if (d.traceActive && !d.action && point) {
      const axis = igTraceAxis(d);
      const parameter = axis === "t" || axis === "θ" ? axis + " = " + igNumber(d.trace) + "  " : "";
      readout = memberLabel(d) + parameter + pointLabel(point);
      coordinate = true;
    }
    else if ((tracing(d) || graphLinked()) && !d.loading && d.result) readout = memberLabel(d) + t("graph.traceUndefined");
    if (readout) {
      const output = igElement("output", "ig-readout", readout);
      if (d.sketchMode === "tangent" && compact) {
        output.id = "igTangentReadout";
        output.setAttribute("aria-live", "polite");
        canvas.setAttribute("aria-describedby", output.id);
      }
      if (answer) {
        const value = igElement("bdi", "ig-answer", answer);
        value.dir = "ltr";
        output.append("  ", value);
        if (sol?.truncated) output.title = t("graph.truncated");
        if (d.sketchMode === "tangent") {
          value.dataset.plotLabel = "coordinates";
          value.hidden = !plotStyle().coordinates;
        }
      }
      if (sol?.integral != null && d.showSolution) output.dir = "ltr";
      if (d.result?.frames) {
        output.dir = "ltr";
        output.setAttribute("aria-live", player.playing() ? "off" : "polite");
        if (compact) {
          const control = igElement("button", "ig-play");
          control.type = "button";
          labelPlayback(control, d);
          control.addEventListener("click", () => togglePlayback(d));
          wrap.append(control);
        }
      }
      if (coordinate) {
        output.dir = "ltr";
        output.dataset.plotLabel = "coordinates";
        output.hidden = !plotStyle().coordinates;
      }
      if (point && point[0] < (d.window.xMin + d.window.xMax) / 2 &&
          point[1] < d.window.yMin + .27 * (d.window.yMax - d.window.yMin))
        output.classList.add("ig-readout-end");
      wrap.append(output);
    }
    if (compact && app === "graph" && tab === "graph" && canInspectCycle(d)) {
      const previous = showingCycle(d);
      const control = igElement("button", "ig-cycle", t(previous ? "graph.viewBack" : "graph.oneCycle"));
      control.type = "button";
      control.dataset.zoomCommand = previous ? "previous" : "cycle";
      control.addEventListener("click", () => {
        if (lcd?.inert || !control.isConnected || d !== getDoc()) return;
        if (previous) previousWindow(d);
        else inspectCycle(d);
      });
      // Leave the crest and trough visible even when the period starts at
      // a zero. Keep the original integration bounds next to its value.
      const strip = igElement("div", "ig-cycle-strip");
      const output = wrap.querySelector(".ig-readout");
      const wave = waveOf(d);
      const period = previous ? d.window.xMax - d.window.xMin : wave.period;
      const metric = previous && output ? "[" + d.bounds.map(igNumber).join(", ") + "]" :
        "T = " + igNumber(period);
      if (output) strip.append(output);
      const scale = igElement("bdi", "ig-cycle-metric", metric);
      scale.dir = "ltr";
      strip.append(scale, control);
      wrap.append(strip);
    }
    if (tracing(d) && d.tracePins.length) {
      const list = igElement("ol", "sr-only");
      list.setAttribute("aria-label", t("graph.pinnedPoints"));
      list.setAttribute("aria-live", "polite");
      for (const pin of d.tracePins)
        list.append(igElement("li", "ig-trace-pin", (memberLabel(d, pin.curve, pin.member) || "ƒ" + igSubscript(pin.curve) + " ") + pointLabel(pin.point)));
      wrap.append(list);
    }
    const diagnostics = (d.action && d.result?.solution) || d.result?.conic || d.result?.frames;
    if (diagnostics) {
      const notes = [...(diagnostics.warnings || []), ...(diagnostics.limitations || [])].map(diagnosticText);
      if (diagnostics.method) notes.unshift(t("platform.graphCaption") + " · " + diagnosticText(diagnostics.method));
      if (diagnostics.truncated) notes.push(t("graph.truncated"));
      if (notes.length) host.append(igElement("output","ig-details",notes.join(" · ")));
    }
    if (!compact && waveOf(d)) host.append(igElement("p", "ig-details", t("graph.waveRange")));
    if (app === "graph" && d.result?.sample?.curves?.length &&
        !d.result.sample.curves.some(c => c.wave
          ? c.wave.range[0] <= d.window.yMax && c.wave.range[1] >= d.window.yMin
          : c.segments.some(path =>
          path.some(([x,y]) => x >= d.window.xMin && x <= d.window.xMax && y >= d.window.yMin && y <= d.window.yMax)))) {
      const fit = igElement("button", "ig-submit", t("graph.autoFit"));
      fit.type = "button";
      fit.addEventListener("click", () => fitWindow(d));
      host.append(fit);
    }
  }
  function tableDomain(d) {
    const axes = new Set();
    d.functions.forEach((slot, i) => {
      if (slot.enabled && slot.expression.trim()) axes.add(igTraceAxis(d, i));
    });
    return ["x", "y", "t", "θ"].filter(axis => axes.has(axis)).join(" / ") || "x";
  }
  function tableColumns(d, table) {
    const projected = app === "projected", curves = (d.result ?? d.previewTable)?.explore?.curves;
    const mixed = table.rows.some(row=>Array.isArray(row.xCoordinates));
    const cols = [{label:tableDomain(d),read:r=>r.x}];
    if (curves) curves.forEach((c,i) => {
      const slot = d.functions.find(f => f.id === c.id);
      const suffix = c.id.slice(1) + memberTag(c.familyIndex);
      if (mixed && slot?.plotType && slot.plotType !== "rect")
        cols.push({label:"x"+suffix, read:r=>r.xCoordinates?.[i]});
      cols.push({ label:(c.horizontal ? "x" : "y") + suffix, read:r=>r.values[i],
        curve:d.functions.indexOf(slot), member:c.familyIndex });
    });
    else d.functions.forEach((f,i)=>{
      // The worker leaves gaps for disabled rows. Keep the original
      // indices for lookups and worksheet references, never renumber Y₃.
      if (!visibleRow(f)) return;
      const sub=igSubscript(i);
      if (projected || (mixed && f.plotType && f.plotType!=="rect"))
        cols.push({label:"x"+sub,read:r=>projected ? r.values[i]?.xCoordinate : r.xCoordinates?.[i]});
      cols.push({label:"y"+sub,read:r=>projected ? r.values[i]?.y : r.values[i],curve:i});
    });
    if (table.rows.some(r => r.derivatives)) d.functions.forEach((f, i) => {
      if (visibleRow(f)) cols.push({label:"dy"+igSubscript(i)+"/dx",read:r=>r.derivatives?.[i]});
    });
    const seen = new Map();
    for (const col of cols) {
      const i = seen.get(col.label) || 0;
      col.key = col.label + ":" + i;
      seen.set(col.label, i + 1);
    }
    return cols;
  }
  function displayTable(host, compact) {
    const d = getDoc(),
      tb = d.result?.table ?? (d.loading ? d.previewTable?.table : null);
    if (!tb) return;
    const table = igElement("table", "ig-table"),
      thead = igElement("thead"),
      header = igElement("tr");
    const columns = tableColumns(d, tb);
    for (const col of columns) {
      const th = igElement("th", null, col.label);
      th.scope = "col";
      th.dir = "ltr";
      header.append(th);
    }
    thead.append(header);
    table.append(thead);
    const body = igElement("tbody");
    const start = compact ? Math.max(0, Math.min(d.row - 2, tb.rows.length - 5)) : 0;
    tb.rows.slice(start, compact ? start + 5 : tb.rows.length).forEach((r, i) => {
      const ri = start + i,
        tr = igElement("tr");
      tr.dataset.row = String(ri);
      tr.classList.toggle("ig-picked", d.row === ri && !(compact && plotActive()));
      columns.forEach((col, k) => {
        const td = igElement("td", null, k && r.pending ? "" : igNumber(col.read(r)));
        if (compact && graphLinked() && d.row === ri && col.curve === d.selected &&
            (col.member ?? 0) === traceMember(d)) {
          td.classList.add("ig-linked-cell");
          td.setAttribute("aria-current", "true");
        }
        tr.append(td);
      });
      tr.tabIndex = ri === d.row ? 0 : -1;
      const select = event => {
        if (tableEntry()) return storeTableEntry(ri);
        if (splitTable()) {
          if (traceEditor) return;
          if (plotActive()) {
            tableWindow = "table";
            clearTracePins(d);
          }
          const col = columns[event?.target.cellIndex];
          if (graphLinked() && visibleRow(d.functions[col?.curve])) chooseCurve(d, col.curve, col.member);
          goToTableRow(d, ri);
          return;
        }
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
  // Only a deliberate move from the Graph function list asks for a range.
  // Repaints, restoring a session and other plot tools must never prompt.
  const reviewingWindow = () => app === "graph" && tab === "parameters" && currentForm === "drawWindow";
  function retirePlot(d) {
    if (d === docs.get("dynamic")) d.trail = [];
    pending++;
    d.loading = 0;
    d.result = null;
    d.error = "";
    d.issue = null;
  }
  function askForWindow(edited = false) {
    if (app !== "graph" || tab !== "functions" || !confirmWindow()) return false;
    if (edited) retirePlot(getDoc());
    currentForm = "drawWindow";
    switchTab("parameters");
    lcd?.querySelector(".ig-window .ig-submit")?.focus({ preventScroll:true });
    return true;
  }
  function reviewTableInputs(form, input, key) {
    form.querySelector(".ig-xs-review")?.remove();
    const notice = igElement("div", "ig-table-notice ig-xs-review", t(key));
    notice.setAttribute("role", "alert");
    notice.dir = "auto";
    input.closest(".ig-field").after(notice);
    form.addEventListener("input", () => notice.remove(), { once:true });
    // The next key can then clear the list (AC) or keep it (EXE).
    input.focus({ preventScroll:true });
    input.select();
    if (touchScreen()) input.blur();
    input.closest(".ig-field").scrollIntoView({ block:"start", inline:"nearest" });
  }
  function showFieldMessage(input, error) {
    const field = input.closest(".ig-field");
    // Window bounds are paired. Other fields can live in folded details.
    const group = input.closest(".ig-terms, .ig-window-bounds, .ig-window-steps");
    (group || field || input).after(error);
  }
  // The calculator keys edit one highlighted formula at a time. Tapping a
  // text field instead opens the native editor, with its own caret and normal
  // whole-form submit. Keep the row independently of DOM focus on touch.
  function bindFormulaRows(form, inputs, ensureRow) {
    let current = null, editing = false;
    const row = input => input?.dataset.graphField?.match(/^y(\d+)$/)?.[1];
    const release = () => { current = null; };
    form.addEventListener("pointerdown", release);
    form.addEventListener("beforeinput", release);
    form.addEventListener("focusin", e => { if (e.target !== current) release(); });

    function highlight(input) {
      current = input;
      editing = false;
      const mode = input.getAttribute("inputmode");
      input.inputMode = "none";
      input.focus({ preventScroll:true });
      if (mode === null) input.removeAttribute("inputmode");
      else input.setAttribute("inputmode", mode);
      input.setSelectionRange(0, input.value.length);
      input.scrollIntoView({ block:"nearest", inline:"nearest" });
    }
    function move(key, field) {
      const input = field || current || inputs.get("y0");
      const index = row(input);
      if (index === undefined) return false;
      if (key === "exe") {
        if (current !== input) return false;
        if (!editing) {
          editing = true;
          input.setSelectionRange(input.value.length, input.value.length);
          return true;
        }
      } else if (key !== "down" && key !== "up") return false;
      const next = Math.max(0, Math.min(INSTRUMENT_MAX_FUNCTIONS - 1,
        Number(index) + (key === "up" ? -1 : 1)));
      ensureRow(next);
      highlight(inputs.get("y" + next));
      return true;
    }
    form.addEventListener("keydown", e => {
      if (e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      if (["ArrowUp", "ArrowDown"].includes(e.key) && move(e.key === "ArrowUp" ? "up" : "down", e.target))
        e.preventDefault();
    });
    formulaEditors.set(form, {
      move,
      active: () => current,
      begin(input, implicit, { text }) {
        if (row(input) === undefined || (!implicit && current !== input)) return;
        const highlighted = current === input
          ? !editing && input.selectionStart === 0 && input.selectionEnd === input.value.length
          : input.selectionStart === input.value.length;
        if (highlighted) {
          // A row highlight is not a user-selected operand. A fraction or
          // function starts fresh here, while a native selection still wraps.
          if (text.includes("□") && text.length <= input.maxLength) input.value = "";
          else input.setSelectionRange(0, input.value.length);
        }
        current = input;
        editing = true;
      },
    });
  }
  function formView(host) {
    const d = getDoc(),
      form = igElement("form", "ig-form");
    let kind =
      tab === "functions"
        ? "functions"
        : currentForm || { conic: "conic", projected: "projected", dynamic: "dynamic" }[app] || "window";
    if (app === "conic" && kind === "functions") kind = "conic";
    const draftKey = kind;
    let validation = 0;
    if (kind === "dynamic") form.classList.add("ig-sweep");
    if (kind === "drawWindow") kind = "window";
    const inputs = new Map(),
      draft = d.drafts.get(draftKey) || new Map();
    const locales = draftLocales.get(draft) || new Map();
    draftLocales.set(draft, locales);
    const composing = new Map();
    const numeric = new Map();
    const refreshNumbers = () => {
      const target = getCurrentLocale();
      for (const [key, initial] of numeric) {
        const input = inputs.get(key);
        if (composing.has(input)) continue;
        const next = draft.has(key)
          ? igTranslateDraft(key, draft.get(key), locales.get(key), target)
          : { raw: initial(), locale: target };
        updateDraftText(input, next.raw);
        if (draft.has(key)) draft.set(key, next.raw);
        locales.set(key, next.locale);
      }
    };
    trackDraftComposition(form, composing, field => field, refreshNumbers);
    refreshForms.set(form, refreshNumbers);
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
      const number = !choices && kind !== "sketchText" && !/^[xy]\d+$/.test(key);
      if (!choices && kind !== "sketchText") bindDecimalInput(input, number, {
        locale: () => locales.get(key), list: key === "xs" || key === "params",
      });
      if (number) {
        input.dir = "ltr";
        numeric.set(key, () => {
          // The table can change its own list while this form is open.
          if (Array.isArray(value)) return igListInput(key === "xs" ? d.xs : value);
          if (key === "fixed") return Object.entries(value)
            .map(([k,v]) => k + "=" + formatLocaleScalarInput(v)).join("; ");
          return formatLocaleScalarInput(value);
        });
      } else {
        const raw = kind === "functions" && functionText.get(d.functions)?.get(key);
        input.value = draft.has(key) ? draft.get(key)
          : raw && normalizeGraphInput(raw) === String(value) ? raw : String(value);
      }
      input.dataset.graphField = key;
      inputs.set(key, input);
      const edited = event => {
        // Removing a focused input may dispatch one last change after the
        // form has already committed or the range review was cancelled.
        if (form.dataset.dirty === "false") return;
        if (event.type === "change" && draft.get(key) === input.value) return;
        if (number && !composing.has(input)) locales.set(key, getCurrentLocale());
        validation++;
        draft.set(key, input.value);
        d.drafts.set(draftKey, draft);
        form.dataset.dirty = "true";
      };
      input.addEventListener("input", edited);
      input.addEventListener("change", edited);
      if (draft.size) form.dataset.dirty = "true";
      l.append(input);
      form.append(l);
    };
    const val = (k) => {
      const source = inputs.get(k)?.value.trim() || "";
      return /^[xy]\d+$/.test(k) ? normalizeGraphInput(source) : normalizeAsciiDigits(source);
    };
    const scalar = (value, key) => {
      const parsed = parseLocalizedFiniteNumber(value, locales.get(key) || getCurrentLocale());
      if (parsed.number === 0 && vanishes(parsed.canonical, parsed.number)) return NaN;
      return parsed.ok && !parsed.empty ? parsed.number : NaN;
    };
    const beginValidation = () => {
      const attempt = ++validation, angle = d.angleUnit, locale = getCurrentLocale();
      return () => validation === attempt && lcd?.contains(form) && form.isConnected && isToolActive() &&
        d === getDoc() && angle === d.angleUnit && locale === getCurrentLocale();
    };
    const coefficient = async (raw, key) => {
      const locale = locales.get(key) || getCurrentLocale();
      if (kind === "window") return windowExpression(raw, locale, d.angleUnit);
      try {
        const text = await resolveCoefficient(parseCoefficient(raw, locale));
        const n = Number(text);
        return !text.trim() || vanishes(text, n) ? NaN : n;
      } catch { return NaN; }
    };
    const booleanOptions = [["yes", t("palette.stateOn")], ["no", t("palette.stateOff")]];
    const addButton = (text, handler) => {
      const b = igElement("button", "", text);
      b.type = "button";
      b.addEventListener("click", handler);
      form.append(b);
    };
    function compareRow(i) {
      const current = d.functions[i];
      const label = t("graph.rowChanged", { name: "ƒ" + igSubscript(i) });
      const box = igElement("div", "ig-compare");
      box.setAttribute("role", "group");
      box.setAttribute("aria-label", label);
      box.tabIndex = -1;
      const heading = igElement("strong", "", label);
      heading.dir = "auto";
      box.append(heading);
      const describe = (mine) => {
        const details = igElement("details");
        const summary = igElement("summary");
        const formula = igElement("bdi");
        formula.dir = "ltr";
        summary.dir = "auto";
        summary.append(igElement("span", "", t(mine ? "graph.myEdit" : "graph.currentRow") + " · "), formula);
        const properties = igElement("div");
        details.append(summary, properties);
        box.append(details);
        const values = rowValues(current, i, app === "graph");
        const update = () => {
          const value = key => mine && draft.has(key + i) ? draft.get(key + i) : values[key];
          const source = value("y")?.trim() || "";
          const type = plotTypes.includes(value("type")) ? value("type") : "rect";
          const sign = value("relation");
          const prefix = type === "rect" && sign && sign !== "y=" && !/^[xy]\s*[<>≤≥=]/i.test(source) ? sign : "";
          formula.textContent = source ? prefix + source : t("graph.emptyRow");
          const line = lineStyles.includes(value("line")) ? value("line") : "solid";
          const color = localizeDigits(String(Number(value("color")) + 1));
          const settings = [t("graph." + type), t(value("enabled") === "no" ? "palette.stateOff" : "palette.stateOn"),
            t("graph." + line), t("graph.color") + " " + color];
          properties.replaceChildren(igElement("div", "", settings.join(" · ")));
          const equation = text => {
            const part = igElement("div", "", text);
            part.dir = "ltr";
            properties.append(part);
          };
          if (type === "parametric") equation("x(t) = " + value("x"));
          graphRanges.forEach((key, index) => {
            const raw = mine ? value(key) : formatLocaleScalarInput(value(key));
            if (raw !== "") equation(graphRangeLabels[index] + " = " + raw);
          });
        };
        update();
        if (mine) {
          const refresh = event => {
            if (event.target.dataset.graphField?.match(/\d+$/)?.[0] === String(i)) update();
          };
          form.addEventListener("input", refresh);
          form.addEventListener("change", refresh);
        }
      };
      describe(false);
      describe(true);
      for (const keep of [true, false]) {
        const button = igElement("button", "ig-submit", t(keep ? "graph.keepEdit" : "graph.useCurrent"));
        button.type = "button";
        button.dataset.graphResolve = keep ? "edit" : "current";
        button.addEventListener("click", () => {
          if (!form.isConnected || d !== getDoc()) return;
          draft.delete("review" + i);
          if (!keep) for (const key of graphRowKeys) draft.delete(key + i);
          if (!draft.size) d.drafts.delete(draftKey);
          // Never apply a choice to the plotted bank until the user submits.
          form.dataset.dirty = "false";
          lcd.replaceChildren();
          formView(lcd);
          const field = lcd.querySelector('[data-graph-field="y' + i + '"]') ||
            lcd.querySelector('[data-graph-field="y0"]');
          field?.focus({ preventScroll: true });
          field?.scrollIntoView({ block: "nearest" });
          onTraceChange();
        });
        box.append(button);
      }
      form.append(box);
    }
    if (kind === "functions") {
      if (app === "projected")
        field(
          "plotType",
          t("graph.plotType"),
          d.plotType,
          ["parametric", "polar"].map((x) => [x, t("graph." + x)]),
        );
      const isSharedBank = app === "graph" || app === "dynamic";
      let total = isSharedBank
        ? Math.min(INSTRUMENT_MAX_FUNCTIONS, Math.max(2, d.functions.length + 1, draftExtent(draft)))
        : 1;
      const appendRow = (i, before = null) => {
        if (app === "projected") field("x" + i, "x(t)", d.functions[i]?.xExpression || "cos(t)");
        const values = rowValues(d.functions[i], i, app === "graph");
        if (isSharedBank) {
          if (draft.has("review" + i)) compareRow(i);
          field("enabled"+i, t("graph.visible"), values.enabled, booleanOptions);
          field("type"+i, t("graph.plotType"), values.type, plotTypes.map(p => [p,t("graph."+p)]));
          field("x"+i, "x(t)", values.x);
          field("line"+i, t("graph.lineStyle"), values.line, lineStyles.map((k,j) => [k,["━━━━","┅┅┅","····"][j]+" "+t("graph."+k)]));
          field("color"+i, t("graph.color"), values.color, Array.from({length:6},(_,j) => [j,localizeDigits(String(j+1))]));
          graphRanges.forEach((key, j) => field(key+i, graphRangeLabels[j], values[key]));
          for (const [j,o] of [...inputs.get("color"+i).options].entries()) o.className = "graph-legend-c" + (j+1);
        }
        if (app === "graph")
          field("relation"+i,"ƒ"+igSubscript(i),values.relation,["y","x"].flatMap(a=>["=","<",">","<=",">="].map(s=>[a+s,a+s.replace("<=","≤").replace(">=","≥")])));
        field("y" + i, app === "projected" ? "y(t) / r(θ)" : "ƒ" + igSubscript(i), values.y);
        if(app==="graph"){
          const row=igElement("div","ig-function-row"), expr=inputs.get("y"+i), symbol=inputs.get("relation"+i);
          const exprLabel=expr.parentElement,symbolLabel=symbol.parentElement;
          symbol.setAttribute("aria-label",t("graph.plotType")+" "+String(i+1));
          row.append(symbolLabel, exprLabel);
          form.insertBefore(row, before);
          const detail = igElement("details");
          detail.append(igElement("summary", "", t("graph.plotType") + " · ƒ" + igSubscript(i)));
          for (const prefix of ["enabled","type","x","line","color","xMin","xMax","parameterMin","parameterMax","parameterPitch"]) detail.append(inputs.get(prefix+i).parentElement);
          form.insertBefore(detail, before);
        }
        const type = inputs.get(app === "projected" ? "plotType" : "type"+i);
        const axis = inputs.get("relation"+i);
        const x = inputs.get("x"+i), y = inputs.get("y"+i);
        // The draft may differ from the plotted slot. Keep the independent
        // variable and the accessible expression name in step with that draft.
        const updateVariable = () => {
          const kind = app === "dynamic" && type.value === "rect" ? d.plotType : type.value;
          const horizontal = axis?.value.startsWith("x");
          const variable = kind === "parametric" ? "t" : kind === "polar" ? "θ" : horizontal ? "y" : "x";
          // Uppercase T is a coefficient. The graph compiler reserves t for the parameter.
          x.dataset.graphVariable = "t";
          y.dataset.graphVariable = variable;
          x.setAttribute("aria-label", "x"+igSubscript(i)+"(t)");
          const prefix = kind === "polar" ? "r" : kind === "parametric" ? "y" : horizontal ? "x" : "ƒ";
          y.setAttribute("aria-label", prefix+igSubscript(i)+"("+variable+")");
          x.parentElement.hidden = kind !== "parametric";
        };
        for (const selector of [type,axis]) {
          if (!selector) continue;
          selector.addEventListener("change", updateVariable);
          selector.addEventListener("input", updateVariable);
        }
        updateVariable();
      };
      for (let i = 0; i < total; i++) appendRow(i);
      if (isSharedBank) field("region",t("bundle.region"),d.region,[["union","∪"],["intersection","∩"]]);
      if (app === "graph") {
        const ensureRow = index => {
          if (index !== total || index >= INSTRUMENT_MAX_FUNCTIONS) return;
          appendRow(total, inputs.get("region").parentElement);
          total++;
          refreshNumbers();
        };
        if (host) bindFormulaRows(form, inputs, ensureRow);
        const linear = igElement("details", "ig-linear");
        linear.append(igElement("summary", "", "ax + by + c = 0"));
        const terms = igElement("div", "ig-terms");
        const coefficients = ["lineara", "linearb", "linearc"];
        for (const key of coefficients) {
          field(key, key.slice(-1), key === "linearc" ? 0 : 1);
          terms.append(inputs.get(key).parentElement);
        }
        const insert = igElement("button", "ig-submit", t("lcd.insert"));
        insert.type = "button";
        insert.addEventListener("click", async () => {
          const current = beginValidation();
          const values = [];
          for (const key of coefficients) {
            const raw = inputs.get(key).value;
            const result = parseLocalizedFiniteNumber(raw, locales.get(key) || getCurrentLocale());
            if (!result.ok || result.empty) {
              const value = await coefficient(raw, key);
              if (!current()) return;
              if (!Number.isFinite(value)) return rangeIssue(key, result.messageKey || "error.invalidNumber");
              values.push(value);
              continue;
            }
            // A nonzero b rounded to zero would silently turn the line vertical.
            if (result.number === 0 && /[1-9]/.test(result.canonical.split(/[eE]/)[0]))
              return rangeIssue(key, "graph.coefficientSmall");
            values.push(result.number);
          }
          const [a, b, c] = values;
          if (!a && !b) return rangeIssue("lineara", c ? "graph.lineNone" : "graph.lineAll");

          // A draft need not be plotted before the next line is added. Leave
          // any unresolved Graph/Dyna edit untouched, even if its text is blank.
          let index = 0;
          while (index < total && (val("y" + index) || draft.has("review" + index))) index++;
          if (index === INSTRUMENT_MAX_FUNCTIONS) return rangeIssue(null, "graph.linesFull");
          clearIssue();
          ensureRow(index);
          const fields = {
            relation: b ? "y=" : "x=", type: "rect", enabled: "yes",
            y: igLinearExpression(a, b, c),
          };
          for (const [name, value] of Object.entries(fields)) {
            const input = inputs.get(name + index);
            input.value = value;
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
          const expression = inputs.get("y" + index);
          expression.focus({ preventScroll: true });
          expression.scrollIntoView({ block: "nearest" });
        });
        linear.addEventListener("keydown", event => {
          if (event.key === "Enter" && !event.isComposing && event.target.matches("input")) {
            event.preventDefault();
            insert.click();
          }
        });
        linear.addEventListener("toggle", () => {
          if (linear.open && linear.isConnected) linear.scrollIntoView({ block: "nearest" });
        });
        linear.append(terms, insert);
        form.append(linear);
      }
    } else if (kind === "copySlot") {
      const sources = d.functions.flatMap((f, i) => f.enabled && f.expression.trim()
        ? [[f.id, igSeriesLabel(d, i, f.expression)]] : []);
      const empty = Array.from({length:INSTRUMENT_MAX_FUNCTIONS}, (_,i) => i).filter(i => !d.functions[i]?.expression);
      if (!sources.some(([id]) => id === draft.get("selected"))) draft.delete("selected");
      if (!empty.includes(Number(draft.get("destination")))) draft.delete("destination");
      const current = d.functions[d.selected];
      field("selected", t("lcd.graph"), current?.enabled ? current.id : sources[0]?.[0], sources);
      field("destination",t("graph.copySlot"),empty[0] ?? "",empty.map(i=>[i,"Y"+igSubscript(i)]));
      if (!empty.length || !sources.length) {
        const reason = igElement("p", "ig-modify-guide", t(!empty.length ? "graph.copyFull" : "graph.modifyGuide"));
        reason.setAttribute("role","status");
        form.prepend(reason);
      }
    } else if (kind === "modifySetup") {
      field("increment","Δ",d.modifyStep);
    } else if (kind === "sketchText") {
      field("text",t("bundle.text"),d.sketchText);
    } else if (kind === "conic") {
      field("model", t("graph.plotType"), d.conicModel, conicModels.map(m => [m, conicTemplates[m].label]));
      field("params", t("lcd.parameters"), d.conicParams);
      const hint = igElement("div", "ig-equation");
      hint.dir = "ltr";
      form.append(hint);
      const selectModel = () => {
        const model = inputs.get("model").value, label = inputs.get("params").parentElement;
        const template = conicTemplates[model];
        label.firstChild.textContent = template.fields;
        label.hidden = model === "general";
        hint.textContent = model === "general" ? template.label : [template.rule, template.range].filter(Boolean).join(" · ");
        for (const k of "ABCDEF") inputs.get(k).parentElement.hidden = model !== "general";
      };
      inputs.get("model").addEventListener("change", () => {
        inputs.get("params").value = igListInput(conicTemplates[inputs.get("model").value].defaults);
        inputs.get("params").dispatchEvent(new Event("input"));
        selectModel();
      });
      for (const [i, key] of Array.from("ABCDEF").entries()) field(key, key, d.coefficients[i]);
      selectModel();
    } else if (kind === "window") {
      form.classList.add("ig-window");
      if (reviewingWindow()) form.dataset.review = "true";
      const heading = igElement("div", "ig-window-heading");
      heading.dir = "auto";
      heading.append(igElement("strong", null, t("lcd.graphWindow")));
      form.setAttribute("aria-label", t("lcd.graphWindow"));
      form.append(heading);
      const bounds = igElement("div", "ig-window-bounds");
      for (const [key, value] of Object.entries(d.window)) {
        field(key, t("graph." + key), value);
        bounds.append(form.lastElementChild);
      }
      form.append(bounds);
      const steps = igElement("div", "ig-window-steps");
      for (const [key, label] of [["xScale","Δx"],["yScale","Δy"],["parameterPitch","Δt"]]) {
        field(key,label,d.scales[key] ?? "");
        steps.append(form.lastElementChild);
      }
      form.append(steps);
      for (const input of inputs.values()) input.dir = "ltr";
    } else if (kind === "trace") {
      field("trace", igTraceAxis(d), d.trace);
    } else if (kind === "table") {
      form.classList.add("ig-table-tools");
      field("start", t("graph.tableStart"), d.tableStart);
      field("step", t("graph.tableStep"), d.tableStep);
      field("count", t("graph.tableRows"), d.count);
      if (app === "graph") {
        field("xs", "x₁; x₂; …", d.xs);
        field("derivatives", "dy/dx", d.derivatives ? "yes" : "no", booleanOptions);
        const lists = Array.from({length:26}, (_,i)=>[i+1,t("bundle.list")+" "+localizeDigits(String(i+1))]);
        field("list", t("bundle.list"), d.tableList, lists);
        const notice = igElement("div", "ig-table-notice");
        notice.setAttribute("role", "status");
        const message = text => {
          notice.textContent = text;
          notice.scrollIntoView({block:"nearest", inline:"nearest"});
        };
        form.addEventListener("input", () => { notice.textContent = ""; });
        const listName = () => inputs.get("list").selectedOptions[0].text;
        addButton(t("bundle.list")+" → x", () => {
          try {
            const values = readList(Number(val("list")));
            if (!values.length) return message(t("sci.listEmpty"));
            if (values.length > 200) return message(t("sci.tableRange"));
            const x = inputs.get("xs");
            x.value = igListInput(values);
            x.dispatchEvent(new Event("input", {bubbles:true}));
            x.focus();
            x.scrollIntoView({block:"nearest", inline:"nearest"});
          } catch (err) { message(err.message || t("sci.invalid")); }
        });
        field("column", t("sci.column"), "0", []);
        const column = inputs.get("column");
        // Save a column by label and occurrence, not its shifting position.
        // A Beta 1 draft containing just an index needs a fresh choice.
        column.dataset.preferred = draft.get("columnKey") || (draft.has("column") ? "" : (d.tableColumnKey ?? "first"));
        const remember = () => {
          const key = column.selectedOptions[0]?.dataset.key;
          if (key) {
            draft.set("columnKey", key);
            column.dataset.preferred = key;
          }
        };
        column.addEventListener("input", remember);
        column.addEventListener("change", remember);
        addButton(t("graph.replaceList"), () => {
          // A retained form may span a worker response. Read the currently
          // committed rows at the moment the user copies a column.
          const table = d.result?.table;
          if (d.loading || !table?.rows.length) return;
          const source = tableColumns(d, table)[column.selectedIndex];
          if (!source || source.key !== column.selectedOptions[0]?.dataset.key) {
            column.focus();
            return message(t("graph.chooseColumn"));
          }
          const values = table.rows.map(source.read);
          if (!values.every(Number.isFinite)) return message(t("sci.realList"));
          try {
            if (storeList(Number(val("list")), values) === false) return message(t("sci.invalid"));
            message(source.label + " → " + listName() + " · " + t("pct.saved"));
          } catch (err) { message(err.message || t("sci.invalid")); }
        });
        form.lastElementChild.classList.add("ig-copy-column");
        form.append(notice);
      }
    } else if (kind === "dynamic") {
      const options = d.functions.flatMap((f, i) => f.expression.trim()
        ? [[f.id, "ƒ" + igSubscript(i) + " · " + igFormula(f.expression)]] : []);
      const row = draft.get("sweepRow") ?? d.sweepRow;
      if (row && !options.some(([id]) => id === row)) options.unshift([row, t("graph.sweepMissing")]);
      field("sweepRow", t("graph.sweepRow"), row, [["", t("graph.sweepAll")], ...options]);
      field("paramId", t("graph.sweepLetter"), d.parameter.id || "A", [..."ABCDEFGHIJKLMNOPQRSTUVWXYZk"].map(k => [k, k]));
      field("fixed", t("graph.fixedCoefficients"), d.fixedCoefficients);
      field("start", "", d.parameter.start);
      field("end", "", d.parameter.end);
      field("step", "", d.parameter.step);
      field("speed", t("graph.speed"), d.speed, ["Slow","Normal","Fast","Step"].map(k => [k.toLowerCase(), t("graph.speed" + k)]));
      field("playMode", t("graph.playMode"), d.playMode, ["once","pingPong","loop"].map(k => [k, t("graph." + k)]));
      field("trail", t("graph.trail") + " " + localizeDigits("(≤24)"), d.trailOn ? "yes" : "no", booleanOptions);
      field("plotType", t("graph.plotType"), d.plotType, plotTypes.map(k => [k, t("graph." + k)]));
      field("min", "t₀", d.parameterMin);
      field("max", "tₙ", d.parameterMax);
      const names = () => {
        const id = val("paramId");
        for (const [key, name] of [["start", t("geo.start") + " " + id + "₀"],
          ["end", t("geo.end") + " " + id + "ₙ"], ["step", "Δ" + id]]) {
          inputs.get(key).previousElementSibling.textContent = name;
        }
        for (const key of ["min", "max"])
          inputs.get(key).closest(".ig-field").hidden = val("plotType") === "rect";
      };
      for (const key of ["paramId", "plotType"]) {
        inputs.get(key).addEventListener("change", names);
        inputs.get(key).addEventListener("input", names);
      }
      names();
    } else if (kind === "projected") {
      field("min", "t min", d.parameterMin);
      field("max", "t max", d.parameterMax);
    } else {
      const choices = solveChoices(d, kind);
      // A cancelled draft may outlive a removed or disabled slot.
      const valid = id => choices.some(([key]) => key === id);
      for (const key of ["selected", "other"]) if (!valid(draft.get(key))) draft.delete(key);
      const current = d.functions[d.selected]?.id;
      field("selected", kind === "root" ? label(kind) : needsPair(kind) ? t("graph.firstCurve") : "y",
        valid(current) ? current : choices[0]?.[0], choices);
      if (kind === "root") {
        // Keep a native picker for touch and assistive technology. Highlight
        // the proposed curve without changing the committed selection.
        form.classList.add("ig-root-picker");
        form.prepend(curvePreview());
        const choice = inputs.get("selected");
        choice.dir = "ltr";
        choice.addEventListener("input", repaint);
        choice.addEventListener("change", repaint);
      }
      if (needsPair(kind)) {
        form.classList.add("ig-curve-pair");
        const fallback = choices.find(([key]) => key !== val("selected"))?.[0];
        if (draft.get("other") === val("selected")) draft.delete("other");
        field("other", t("graph.secondCurve"), valid(d.other) && d.other !== val("selected") ? d.other : fallback, choices);
        // Choosing the other curve swaps the two. Keep both selectors usable
        // with exactly two options, including native pickers and arrow keys.
        const pair = ["selected", "other"];
        let before = pair.map(val);
        for (const [i, key] of pair.entries()) {
          const select = inputs.get(key);
          select.dir = "ltr";
          const distinct = () => {
            if (val(key) === val(pair[1 - i])) {
              inputs.get(pair[1 - i]).value = before[i];
              draft.set(pair[1 - i], before[i]);
            }
            before = pair.map(val);
          };
          select.addEventListener("input", distinct);
          select.addEventListener("change", distinct);
        }
      }
      if (["areaBetween", "integral", "absoluteIntegral"].includes(kind)) {
        field("a", "a", d.bounds[0]);
        field("b", "b", d.bounds[1]);
      }
      if (["xCal", "yCal"].includes(kind)) field("input", kind === "xCal" ? "y" : "x", d.input);
    }
    const submit = igElement("button", "ig-submit", "EXE");
    submit.type = "submit";
    if (kind === "copySlot" && (!inputs.get("destination").options.length || !inputs.get("selected").options.length))
      submit.disabled = true;
    if (kind === "window") {
      submit.textContent = t("g3.draw") + " · EXE";
      form.querySelector(".ig-window-heading").append(submit);
    } else form.append(submit);
    const clearIssue = () => {
      form.querySelector(".ig-window-error")?.remove();
      const marked = form.querySelector("[aria-errormessage=ig-window-error]");
      marked?.removeAttribute("aria-invalid");
      marked?.removeAttribute("aria-errormessage");
    };
    form.addEventListener("input", e => {
      const key = e.target.dataset.graphField || "";
      const issue = form.querySelector(".ig-window-error");
      if (!issue) return;
      if (kind === "dynamic" || (kind === "conic" && key === "model") ||
          e.target.getAttribute("aria-errormessage") === "ig-window-error" ||
          (issue.closest(".ig-linear") && (key.startsWith("linear") || /^y\d+$/.test(key)))) clearIssue();
    });
    const rangeIssue = (key, message) => {
      clearIssue();
      const input = key ? inputs.get(key) : form.querySelector(".ig-linear button");
      const error = igElement("div", "ig-window-error", t(message));
      error.id = "ig-window-error";
      error.dataset.message = message;
      error.dir = "auto";
      error.setAttribute("role", "alert");
      if (key) input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-errormessage", error.id);
      const detail = input.closest("details");
      if (detail) detail.open = true;
      showFieldMessage(input, error);
      input.focus({ preventScroll:true });
      if (input.tagName === "INPUT") input.select();
      if (detail && detail.offsetHeight <= form.clientHeight) {
        detail.scrollIntoView({ block: "nearest" });
        return;
      }
      form.scrollTop = Math.max(0, error.getBoundingClientRect().bottom -
        form.getBoundingClientRect().bottom + form.scrollTop + 4);
    };
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const requestedTab = submitTab;
      const review = form.querySelector(".ig-compare");
      if (review) {
        review.focus({ preventScroll: true });
        review.scrollIntoView({ block: "start" });
        return;
      }
      let next = "graph";
      const resolved = new Map();
      const num = key => resolved.get(key);
      const current = beginValidation();
      const numbers = async (key, limit) => {
        const source = val(key).replace(/[；؛、،]/g, ";");
        if (!source) return [];
        let terms = source.split(source.includes(";") ? ";" : /\s+/);
        const locale = locales.get(key) || getCurrentLocale();
        if (terms.length === 1 && source.includes(",") && getLocaleMeta(locale).decimal !== ",") {
          // Keep a valid grouped scalar intact. Decimal-comma locales need
          // explicit separators to distinguish 1,2,3,4 from 1,2;3,4.
          try { parseCoefficient(source, locale); }
          catch { terms = source.split(","); }
        }
        if (terms.length > limit || terms.some(term => !term.trim())) return null;
        const values = [];
        for (const term of terms) {
          let value = scalar(term, key);
          if (!Number.isFinite(value)) {
            value = await coefficient(term, key);
            if (!current() || !Number.isFinite(value)) return null;
          }
          values.push(value);
        }
        return values;
      };
      for (const [key, input] of inputs) {
        if (input.tagName === "SELECT" || kind === "functions" || kind === "sketchText") continue;
        if (["params","fixed","xs"].includes(key)) continue;
        if (["xScale","yScale","parameterPitch"].includes(key) && val(key) === "") continue;
        if ((kind === "dynamic" || kind === "conic") && input.closest(".ig-field").hidden) continue;
        const raw = input.value;
        let value = scalar(raw, key);
        if (!Number.isFinite(value) && val(key) && key !== "count") {
          value = await coefficient(raw, key);
          if (!current() || input.value !== raw) return;
        }
        if (!Number.isFinite(value)) {
          if (kind === "window") return rangeIssue(key, Object.hasOwn(d.window, key)
            ? "graph.errorInvalidBounds" : "graph.windowStep");
          return rangeIssue(key, "error.invalidNumber");
        }
        resolved.set(key, value);
      }
      if (kind === "functions") {
        const isSharedBank = app === "graph" || app === "dynamic";
        const functions = [];
        for (let i = 0; i < INSTRUMENT_MAX_FUNCTIONS; i++) {
          if (!inputs.has("y" + i)) continue;
          if (!val("y" + i)) {
            const extra = graphRanges.some(key => draft.has(key + i) && val(key + i));
            const parametric = val(app === "projected" ? "plotType" : "type"+i) === "parametric";
            if (extra || (parametric && draft.has("x"+i) && val("x"+i)))
              return rangeIssue("y" + i, "graph.emptyRow");
            continue;
          }
          while (isSharedBank && functions.length < i)
            functions.push({ id: "f" + (functions.length + 1), expression: "", enabled: false });
          const ranges = {};
          for (const key of graphRanges) {
            const index=key+i;
            if (!val(index)) continue;
            ranges[key] = scalar(val(index), index);
            if (!Number.isFinite(ranges[key])) {
              ranges[key] = await coefficient(val(index), index);
              if (!current()) return;
            }
            if (!Number.isFinite(ranges[key])) return rangeIssue(index, "error.invalidNumber");
            if (key === "parameterPitch" && ranges[key] <= 0) return rangeIssue(index, "graph.windowStep");
          }
          if (ranges.xMin >= ranges.xMax) return rangeIssue("xMax" + i, "graph.windowOrder");
          if (ranges.parameterMin >= ranges.parameterMax) return rangeIssue("parameterMax" + i, "graph.windowOrder");
          functions.push({
            ...ranges,id: "f" + (i + 1),
            enabled: val("enabled"+i) !== "no",
            ...(isSharedBank ? { plotType: val("type"+i), color: Number(val("color"+i)), lineStyle: val("line"+i),
              ...(val("type"+i) === "parametric" ? { xExpression: val("x"+i) } : {}) } : {}),
            expression: app==="graph" && val("type"+i) === "rect" && val("relation"+i)!=="y=" && !/^\s*[xy]\s*(?:[<>≤≥]|=)/i.test(val("y"+i))
              ? val("relation"+i)+val("y"+i) : val("y" + i),
            ...(app === "projected" ? { xExpression: val("x" + i) } : {}),
          });
        }
        if (!functions.length) return;
        // The illustrated starting plot contains a shaded sample integral.
        // Editing its formulas must not run an unsolicited integral on them.
        if (app === "graph" && form.dataset.dirty === "true" && d.action === "integral" && !d.showSolution)
          d.action = "";
        d.functions = functions;
        if (isSharedBank) syncSharedFunctions(functions, app, true);
        else d.selected = Math.max(0, functions.findIndex(visibleRow));
        const typed = new Map();
        for (const [key, input] of inputs) {
          if (/^[xy]\d+$/.test(key) && input.value.trim() !== val(key)) typed.set(key, input.value.trim());
        }
        if (typed.size) functionText.set(d.functions, typed);
        if (isSharedBank) d.region = val("region");
        if (app === "projected") d.plotType = val("plotType");
      } else if (kind === "copySlot") {
        const slot = Number(val("destination"));
        const src = d.functions.find(f => f.enabled && f.id === val("selected"));
        if (!inputs.get("destination")?.options.length || !src || d.functions[slot]?.expression) return;
        while (d.functions.length <= slot)
          d.functions.push({ id: "f"+(d.functions.length+1), expression:"", enabled:false });
        d.functions[slot] = {
          ...src, id:"f"+(slot+1), expression:substituteCoefficients(scope(d),src.expression),
          ...(src.xExpression ? { xExpression:substituteCoefficients(scope(d),src.xExpression,src.expression) } : {}),
        };
        syncSharedFunctions(d.functions,app);
      } else if (kind === "modifySetup") {
        const input = inputs.get("increment");
        if (num("increment") <= 0) {
          input.setCustomValidity(t("graph.modifyPositive"));
          input.reportValidity();
          input.setCustomValidity("");
          input.focus();
          return;
        }
        if (!prepareModify(d)) return;
        d.modifyStep = num("increment");
      } else if (kind === "sketchText") {
        d.sketchText=val("text").slice(0,80);d.sketchMode="text";
      } else if (kind === "conic") {
        const model = val("model");
        if (model === "general") {
          d.coefficients = Array.from("ABCDEF", num);
          d.conicParams = [];
        } else {
          const params = await numbers("params", conicTemplates[model].defaults.length);
          if (!current()) return;
          if (!params || params.length !== conicTemplates[model].defaults.length)
            return rangeIssue("params", "graph.listSeparators");
          d.conicParams = params;
        }
        d.conicModel = model;
      } else if (kind === "dynamic") {
        const id = val("paramId"), row = val("sweepRow");
        if (row && !d.functions.some(f => f.id === row && f.expression.trim()))
          return rangeIssue("sweepRow", "graph.sweepMissing");
        const fixed = fixedBindings(val("fixed"), id, raw => scalar(raw, "fixed"));
        if (!fixed) return rangeIssue("fixed", "graph.sweepFixed");
        const min = val("plotType") === "rect" ? d.parameterMin : num("min");
        const max = val("plotType") === "rect" ? d.parameterMax : num("max");
        if (val("plotType") !== "rect" && !(min < max)) return rangeIssue("max", "graph.windowOrder");
        const candidate = {
          parameter: { id, start: num("start"), end: num("end"), step: num("step") },
          fixedCoefficients: fixed, plotType: val("plotType"), parameterMin: min, parameterMax: max,
          speed: val("speed"), playMode: val("playMode"), trailOn: val("trail") === "yes",
          sweepRow: row, trail: [], frame: 0,
        };
        // Commit nothing on a bad step. Ignore a late worker reply after
        // editing, switching tools, opening a different form or leaving.
        const attempt = ++validation;
        const pendingForm = () => validation === attempt && form.isConnected && lcd?.contains(form) &&
          isToolActive() && docs.get("dynamic") === d && app === "dynamic";
        const request = sweepRequest({ ...d, ...candidate });
        const key = JSON.stringify(request);
        let sample;
        try {
          sample = await call("graph.dynamic.frame", request);
        } catch (err) {
          const message = sweepInputError(err.graphError);
          if (message) {
            if (pendingForm()) rangeIssue("step", message);
            return;
          }
          // Ordinary formula errors belong to the graph's row editor.
        }
        if (!pendingForm()) return;
        retirePlot(d);
        Object.assign(d, candidate);
        if (sample) firstSweep.set(d, { key, sample });
      } else if (kind === "window") {
        const win = Object.fromEntries(Object.keys(d.window).map(k => [k,resolved.get(k)]));
        for (const axis of ["x","y"]) {
          const lo = win[axis+"Min"], hi = win[axis+"Max"];
          if (hi <= lo) return rangeIssue(axis+"Max", "graph.windowOrder");
          if (!Number.isFinite(hi - lo)) return rangeIssue(axis+"Max", "graph.errorInvalidBounds");
        }
        const scales = {};
        for (const k of ["xScale","yScale","parameterPitch"]) if (val(k)) {
          if (!(resolved.get(k) > 0)) return rangeIssue(k, "graph.windowStep");
          scales[k] = resolved.get(k);
        }
        if (Object.keys(win).some(k => win[k] !== d.window[k])) rememberWindow(d);
        // Back can have refreshed the edited function at the previous range.
        // Never project that sample or its details onto the new axes.
        retirePlot(d);
        d.window = win;
        d.scales = scales;
      } else if (kind === "trace") {
        d.trace=num("trace"); d.action=""; d.traceActive=true;
        d.modify = false;
        d.sketchMode = "";
      } else if (kind === "table") {
        // An empty x list uses the range. Commit it before a following
        // TOOLS or HOME key can replace this form in the same turn.
        const xs = val("xs") ? await numbers("xs", 200) : [];
        if (!current()) return;
        if (!xs) return rangeIssue("xs", "graph.listSeparators");
        const range = [num("start"), num("step"), num("count")];
        const newRange = [d.tableStart, d.tableStep, d.count].some((old, i) => old !== range[i]);
        const newList = xs.length !== d.xs.length || xs.some((x, i) => x !== d.xs[i]);
        if (draft.has("xsReview")) {
          // This list was typed before the table's own x-values changed. EXE
          // again uses it. Otherwise the form opens with the newer values.
          const older = newList && val("xs");
          for (const key of ["xsReview", "xs"]) draft.delete(key);
          if (older) return reviewTableInputs(form, inputs.get("xs"), "graph.xListOlder");
        }
        // A list of x-values hides the range. Say so before a new range goes
        // unused, and leave it to the person to clear what they typed.
        if (xs.length && newRange && !newList && form.dataset.xsReview !== range.join(";")) {
          form.dataset.xsReview = range.join(";");
          return reviewTableInputs(form, inputs.get("xs"), "graph.xListInUse");
        }
        if (app === "graph" && (newList || !xs.length && newRange)) {
          // This is a new table. An unfinished number belonged to the old one.
          tableJobs.clear();
          waitingEntries = [];
        }
        d.xs = xs;
        d.derivatives = val("derivatives") === "yes";
        d.tableList = Number(val("list")) || 1;
        const column = inputs.get("column");
        if (column) d.tableColumnKey = column.selectedOptions[0]?.dataset.key ?? column.dataset.preferred;
        d.tableStart = num("start");
        d.tableStep = num("step");
        d.count = xs.length || num("count");
        d.row = 0;
        next = "table";
      } else if (kind === "projected") {
        if (!(num("min") < num("max"))) return rangeIssue("max", "graph.windowOrder");
        if (!Number.isFinite(num("max") - num("min"))) return rangeIssue("max", "graph.errorInvalidBounds");
        d.parameterMin = num("min");
        d.parameterMax = num("max");
      } else {
        const index = d.functions.findIndex(f => f.enabled && f.expression.trim() && f.id === val("selected"));
        if (index < 0) return;
        if (inputs.has("other") && val("selected") === val("other")) {
          const other = inputs.get("other");
          other.setCustomValidity(t("graph.needTwo"));
          other.reportValidity();
          other.setCustomValidity("");
          return;
        }
        startSolution(d, kind);
        chooseCurve(d, index);
        if (inputs.has("other")) d.other = val("other");
        if (inputs.has("a")) d.bounds = [num("a"), num("b")];
        if (inputs.has("input")) d.input = num("input");
      }
      form.dataset.dirty = "false";
      d.drafts.delete(draftKey);
      const destination = requestedTab || next;
      if (kind === "functions" && destination === "graph" && askForWindow(true)) return;
      // Mounting an empty plot can already start a sample. Reuse that
      // revision instead of issuing a second set of identical worker calls.
      const revision = d.revision;
      switchTab(destination);
      if (d.revision === revision) refresh();
    });
    if (!host) return form;
    refreshNumbers();
    host.append(form);
  }

  // Refresh the active native editors in place. Replacing them would dismiss
  // composition, lose the selection and close expanded function details.
  function refreshLocale() {
    const form = lcd?.querySelector("form.ig-form");
    if (!form) return;
    refreshForms.get(form)?.();
    const translated = formView(null);
    const error = form.querySelector(".ig-window-error");
    if (error) {
      const copy = error.cloneNode();
      copy.textContent = t(error.dataset.message);
      const field = form.querySelector("[aria-errormessage=ig-window-error]").dataset.graphField;
      const input = translated.querySelector(field ? "[data-graph-field=" + field + "]" : ".ig-linear button");
      showFieldMessage(input, copy);
    }
    syncTableColumns(getDoc(), translated);
    relabelControls(form, translated);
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
        render(tag + (i + 1), igLineEquation(a, b, c)),
      );
    }
    if (!output.childNodes.length) output.append(igElement("div", null, t("graph.noSolution")));
    host.append(output);
  }
  function syncTableColumns(d, host = lcd) {
    const column = host?.querySelector("select[data-graph-field=column]");
    if (!column) return;
    const table = d.result?.table;
    const schema = table?.rows.length ? tableColumns(d, table) : [];
    column.disabled = column.form.querySelector(".ig-copy-column").disabled = !!d.loading || !schema.length;
    if (column.length === schema.length && schema.every((c,i) => c.key === column.options[i].dataset.key)) return;
    const preferred = column.selectedOptions[0]?.dataset.key ?? column.dataset.preferred;
    column.replaceChildren(...schema.map((c, i) => {
      const option = new Option(c.label, String(i));
      option.dataset.key = c.key;
      return option;
    }));
    if (preferred !== "first") column.selectedIndex = schema.findIndex(c => c.key === preferred);
  }
  function editIssue(d, fromCompanion) {
    const issue = d.issue;
    if (!d.error || !issue || getDoc() !== d || d.loading) return;
    const field = onEditFunction(app, issue.field, fromCompanion);
    if (!field) return;
    markGraphField(field, issue);
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function problemView(d, fromCompanion) {
    const issue = d.issue;
    if (!issue) return graphCorrection(d.error);
    const n = igSubscript(issue.index);
    const axis = igTraceAxis(d, issue.index);
    const prefix = axis === "θ" ? "r" : axis === "t" ? issue.field[0] : axis === "y" ? "X" : "Y";
    const name = prefix + n + (axis === "t" ? "(t)" : "");
    return graphCorrection(graphErrorText(issue.error), name, () => editIssue(d, fromCompanion),
      fromCompanion ? issue : null);
  }
  function render() {
    observer?.disconnect();
    if (previewCanvas) observer?.observe(previewCanvas);
    const d = getDoc();
    if (regionZoom) {
      if (d.error || regionZoom.doc !== d || regionZoom.view !== d.window) regionZoom = null;
      else regionZoom.cancelDrag();
    }
    const focused = document.activeElement;
    const playerFocus = focused?.classList.contains("ig-play") && lcd?.contains(focused);
    const plotFocus = focused?.classList.contains("ig-canvas") &&
      [lcd, companion].find(host => host?.contains(focused));
    if (traceEditor && (!traceEditor.form.isConnected || traceEditor.doc !== d ||
        !(traceEditor.table ? canEditTable(d)
          : traceEditor.coefficient ? modifying(d) && traceEditor.coefficient === d.modifyKey : tracing(d))))
      closeTraceEditor(false);
    const heldPlot = traceEditor && lcd.querySelector(".ig-canvas");
    if (heldPlot) observer?.observe(heldPlot);
    if (tableEntry()) {
      // Answers for earlier lines may arrive while the next is being typed.
      const fresh = igElement("div"), old = lcd.querySelector(".ig-table");
      displayTable(fresh, true);
      if (old && fresh.firstChild) old.replaceWith(fresh.firstChild);
      else if (fresh.firstChild) (lcd.querySelector(".ig-link-table") || lcd).prepend(fresh.firstChild);
      revealTableRow();
    } else if (lcd && !traceEditor) {
      // Retain input drafts, caret and scroll position during asynchronous sample delivery.
      const formTab = ["functions", "parameters", "type", "form"].includes(tab);
      const marker = app + ":" + tab + ":" + (currentForm || "");
      // Other apps reuse the same LCD host and mount their own forms there.
      // Only an existing graph form can retain this editor’s caret and draft.
      if (!formTab || lcd.dataset.graphForm !== marker || !lcd.querySelector("form.ig-form")) {
        lcd.replaceChildren();
        lcd.dataset.graphForm = formTab ? marker : "";
        if (formTab) formView(lcd);
        else if (d.error) lcd.append(problemView(d, false));
        else if (splitTable()) {
          const split = igElement("div", "ig-link"), plot = igElement("div", "ig-link-plot");
          const table = igElement("div", "ig-link-table");
          split.dataset.window = tableWindow;
          for (const [pane, title] of [[plot, "graph.title"], [table, "graph.tableTitle"]]) {
            pane.setAttribute("role", "region");
            pane.setAttribute("aria-label", t(title));
            pane.setAttribute("aria-current", String(plotActive() === (pane === plot)));
          }
          lcd.append(split);
          split.append(plot, table);
          if (tablePlotDrawn && (canDrawTable(d) || d.loading)) canvasView(plot, true);
          else if (canDrawTable(d)) {
            const draw = igElement("button", "ig-draw-table", t("graph.switchWindow"));
            draw.type = "button";
            draw.disabled = tableJobs.size > 0;
            draw.addEventListener("click", () => activateWindow("graph"));
            plot.append(draw);
          }
          if (!d.loading && !d.result?.table) table.append(igElement("p", null, t("graph.tableEmpty")));
          else displayTable(table, true);
          revealTableRow();
        }
        else if (tab === "link") {
          const split=igElement("div","ig-link"),plot=igElement("div","ig-link-plot"),table=igElement("div","ig-link-table");
          lcd.append(split);split.append(plot,table);canvasView(plot,true);displayTable(table,true);
          revealTableRow();
        } else if (tab === "table") displayTable(lcd, true);
        else if (tab === "features") features(lcd);
        else canvasView(lcd, true);
      }
    }
    if (app === "graph" && currentForm === "table") syncTableColumns(d);
    const preview = lcd?.querySelector(".ig-root-picker canvas");
    if (preview) observer?.observe(preview);
    if (companion) renderCompanion();
    if (playerFocus) lcd.querySelector(".ig-play:enabled, .ig-plot:has(.ig-play:disabled) canvas")?.focus({ preventScroll:true });
    if (plotFocus) plotFocus.querySelector(".ig-canvas")?.focus({ preventScroll:true });
    repaint();
  }
  // Switching only the reference pane must not unmount the LCD form,
  // commit a draft, clear a trace or send another engine request.
  // These controls edit the active LCD window. An independent panel stays
  // a read-only reference, including when another instrument app is open.
  function plotHeading(legend, d) {
    const heading = igElement("div", "ig-plot-heading");
    const group = igElement("div", "ig-zoom-tools");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", t("graph.zoomMenu"));
    const add = (key, label, text, run, disabled = false) => {
      const button = igElement("button", "utility-btn", text);
      button.type = "button";
      button.dataset.zoomCommand = key;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.disabled = disabled;
      button.addEventListener("click", () => {
        if (d !== getDoc() || !lcd || lcd.inert || browseOnly) return;
        run();
      });
      group.append(button);
      return button;
    };
    const box = t("graph.zoomBox"), cancel = t("graph.zoomCancel");
    const selector = add("box", regionZoom ? cancel : box, null, () => {
      if (regionZoom) {
        regionZoom = null;
        render();
      } else startRegion(companion);
    });
    // Reserve the same width for both states. The graph stays under the
    // pointer even when the translation wraps on a narrow phone.
    for (const label of [box, cancel]) {
      const span = igElement("span", null, label);
      span.setAttribute("aria-hidden", "true");
      selector.append(span);
    }
    selector.setAttribute("aria-pressed", String(!!regionZoom));
    add("out", t("access.zoomOut"), "−", () => zoom(4 / 3), !!regionZoom);
    add("in", t("access.zoomIn"), "+", () => zoom(.75), !!regionZoom);
    const previous = add("previous", t("graph.viewBack"), null, () => previousWindow(d),
      !!regionZoom || !d.viewStack.length);
    previous.append(buildIcon("back", 28));
    heading.append(legend);
    if (!showingCycle(d) && canInspectCycle(d)) {
      const cycle = add("cycle", t("graph.oneCycle"), t("graph.oneCycle"), () => inspectCycle(d));
      heading.append(cycle);
    }
    heading.append(group);
    return heading;
  }
  function renderCompanion() {
    const d = getDoc();
    const preview = lcd?.querySelector(".ig-root-picker canvas");
    const zoomFocus = companion.contains(document.activeElement) && document.activeElement.dataset.zoomCommand;
    for (const canvas of companion.querySelectorAll("canvas")) observer?.unobserve(canvas);
    companion.replaceChildren();
    companion.classList.add("ig-companion");
    if (browseOnly && !lcd && !d.result && !d.error && !d.loading) {
      const launch = igElement("button", "utility-btn companion-launch", t("platform.openOnCalc"));
      launch.type = "button";
      launch.addEventListener("click", () => openGraph(companionTab));
      companion.append(igElement("p", "companion-note", t("platform.noPlot")), launch);
      return;
    }
    const title = {
      graph: "lcd.graphTable",
      projected: "graph.plotType",
      conic: "lcd.conic",
      dynamic: "lcd.parameters",
    }[app];
    companion.append(igElement("h2", null, t(title)));
    const legend = igElement("div", "ig-legend");
    if (app !== "conic") {
      sweepRows(d.functions, d.sweepRow).forEach((f, i) => {
        if (f.enabled === false || !f.expression.trim()) return;
        const plotted = d.result?.sample?.curves?.findIndex((curve) => curve.id === f.id);
        const color = (f.color ?? (plotted >= 0 ? plotted : i) % 6) + 1;
        const series = igElement("span", "ig-series");
        const swatch = igElement("span", "graph-legend-c" + color, "●");
        swatch.setAttribute("aria-hidden", "true");
        series.append(swatch, igSeriesLabel(d, i, f.expression));
        legend.append(series);
      });
    }
    if (companionTab !== "table") {
      legend.dataset.plotLabel = "equations";
      legend.hidden = !plotStyle().equations;
    }
    const active = !browseOnly && app === "graph" && tab === "graph" && lcd &&
      companionTab === "graph" && !preview && !d.error;
    companion.append(active ? plotHeading(legend, d) : legend);
    if (d.error) companion.append(problemView(d, true));
    else if (companionTab === "table") displayTable(companion, false);
    else {
      if (preview) companion.append(curvePreview());
      else canvasView(companion, false);
      const details = igElement("div", "ig-details"),
        tableBox = igElement("div", "ig-table-box");
      if (d.result?.table) {
        tableBox.append(igElement("h3", null, t("graph.tableTitle")));
        displayTable(tableBox, false);
        details.append(tableBox);
      }
      const analysis = igElement("div", "ig-analysis"),
        value = !preview && d.action ? d.result?.solution?.integral : null;
      if (value != null) {
        analysis.append(
          igElement("h3", null, label(d.action)),
          igElement("output", null, "∫ = " + igNumber(value)),
          igElement("div", null, "[" + d.bounds.map(igNumber).join(", ") + "]"),
        );
      }
      // A remembered trace point is not an answer to an integral.
      const answer = d.action && d.showSolution && d.result?.solution?.answers?.[d.solutionIndex];
      const trace = d.traceActive && !d.action && d.result?.tracePoint;
      if (!preview && !regionZoom && (answer || trace)) {
        const value = igElement("div", "ig-coordinate", answer ? localizeDigits(answer) : memberLabel(d) + pointLabel(trace));
        if (trace) {
          value.dataset.plotLabel = "coordinates";
          value.hidden = !plotStyle().coordinates;
        }
        analysis.append(value);
      }
      if (app === "conic") features(analysis);
      details.append(analysis);
      companion.append(details);
    }
    if (browseOnly) {
      for (const canvas of companion.querySelectorAll("canvas")) {
        canvas.tabIndex = -1;
        canvas.setAttribute("role", "img");
      }
    }
    if (zoomFocus && active) {
      const btn = [...companion.querySelectorAll("[data-zoom-command]")].find(item => item.dataset.zoomCommand === zoomFocus);
      (btn?.disabled ? companion.querySelector(".ig-canvas") : btn)?.focus({ preventScroll:true });
    }
    repaint();
  }
  function commitDraft(nextTab) {
    const review = reviewingWindow();
    if (review && nextTab === "functions") {
      const closed = lcd?.querySelector(".ig-window");
      if (closed) closed.dataset.dirty = "false";
      getDoc().drafts.delete("drawWindow");
      return false;
    }
    const form = lcd?.querySelector(review ? ".ig-window" : 'form[data-dirty="true"]');
    if (!form) return nextTab === "graph" && askForWindow();
    submitTab = nextTab;
    try {
      form.requestSubmit();
    } finally {
      submitTab = null;
    }
    return true;
  }
  function edit(kind) {
    currentForm = kind;
    switchTab("parameters");
  }
  function tools(id) {
    const action = (label, run) => ({ label, run:() => {
      // Dismissing a menu resumes selection. Choosing a different tool
      // ends the temporary selection.
      if (regionZoom) {
        regionZoom = null;
        render();
      }
      return run();
    } });
    const entries = [];
    if (id === "graph" && splitTable()) {
      const d = getDoc();
      // A switch cannot submit a half-written cell or a trace value.
      if (traceEditor) return [action(t("db.edit"), () => traceEditor?.form.querySelector("input")?.focus())];
      if (canDrawTable(d) && !tableJobs.size) {
        entries.push(action(t("graph.switchWindow"), () => activateWindow(plotActive() ? "table" : "graph")));
        if (tablePlotDrawn) entries.push(action(t("graph.graphLink"), () =>
          activateWindow(graphLinked() ? "table" : "link")));
      }
      if (plotActive()) {
        entries.push(action(t("graph.traceTitle"), () => {
          d.traceActive = true;
          igClampTrace(d);
          refresh();
          onTraceChange();
        }));
        if (d.tracePins.length) entries.push(action(t("graph.clearPoints"), () => {
          clearTracePins(d);
          render();
        }));
        entries.push(action(t("graph.zoomIn"), () => zoom(0.75)), action(t("graph.zoomOut"), () => zoom(4 / 3)));
        entries.push(action(t("graph.viewBack"), () => previousWindow(d)));
      } else {
        if (canEditTable(d)) entries.push(action(t("db.edit"),
          () => editTableRow(formatLocaleScalarInput(igTableInputs(d)[d.row]))));
        entries.push(action(t("graph.tableTitle"), () => edit("table")));
        if (d.result?.table) entries.push(action(t("graph.tableCopyCsv"), copyTable));
      }
      if (recordHistory && d.result?.table) entries.push(action(t("graph.saveHistory"), saveHistory));
      return entries;
    }
    if (id === "graph" && canEditTable(getDoc()) && !tableEntry())
      entries.push(action(t("db.edit"), () => {
        const d = getDoc();
        editTableRow(formatLocaleScalarInput(igTableInputs(d)[d.row]));
      }));
    if (id === "graph") {
      entries.push(
        action(t("graph.traceTitle"), () => {
          getDoc().traceActive = true;
          igClampTrace(getDoc());
          getDoc().action = "";
          getDoc().modify = false;
          getDoc().sketchMode = "";
          switchTab("graph");
          refresh();
        }),
      );
      if (getDoc().tracePins.length) entries.push(action(t("graph.clearPoints"), () => {
        const d = getDoc();
        const current = d.traceRequest;
        clearTracePins(d);
        if (current) {
          current.mark = false;
          current.pins = d.tracePins;
          d.traceRequest = current;
        }
        if (traceEditor) {
          // Preserve the unsubmitted number and its text selection.
          lcd.querySelector(".ig-trace-pin")?.parentElement.remove();
          traceEditor.form.querySelector("input").focus({ preventScroll:true });
        }
        render();
      }));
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
          "areaBetween", "absoluteIntegral",
        ].map((name) => {
          const rows = dNow.functions.filter(visibleRow).map(f => solveRow(f, name));
          if (rows.filter(row => row.ok).length < (needsPair(name) ? 2 : 1)) {
            const reason = rows.find(row => !row.ok)?.reason ||
              t(needsPair(name) ? "graph.needTwo" : "graph.noSolution");
            return action(label(name) + " · " + t("graph.unsupportedTag"), () => {
              leavePlot();
              startSolution(dNow, name);
              dNow.result = {
                ...(dNow.result || {}),
                solution: { error: reason, points: [], intervals: [], polygons: [] },
              };
              switchTab("graph");
            });
          }
          return action(label(name), () => edit(name));
        }),
      });
    }
    if (id === "dynamic") {
      const d = getDoc();
      // Opening Tools pauses playback. Show only actions that can
      // actually operate on the current graph, never on an editor.
      if (tab === "graph" && d.result?.frames && !d.error) {
        const last = d.result.frames.frameCount - 1;
        if (d.frame > 0) entries.push(action(d.parameter.id + " ◀", () => move("left")));
        if (d.frame < last) entries.push(action(d.parameter.id + " ▶", () => move("right")));
        if (last && (d.speed !== "step" || d.frame < last))
          entries.push(action(t(d.speed === "step" ? "graph.speedStep" : "geo.play"), () => player.play(d)));
        if (d.trail.length) entries.push(action(t("graph.clearTrail"), () => { d.trail = []; render(); }));
      }
      if (tab !== "parameters" || currentForm && currentForm !== "dynamic") {
        entries.push(action(t("lcd.parameters"), () => {
          if (tab !== "functions" || !commitDraft("parameters")) edit("dynamic");
        }));
      }
    }
    entries.push(action(t("lcd.graphWindow"), () => edit("window")));
    const active = getDoc();
    const previous = action(t("graph.viewBack"), () => previousWindow(active));
    if (id === "graph" && tab === "graph" && !active.error) {
      entries.push({ label:t("graph.zoomMenu"), items:[
        action(t("graph.zoomBox"), startRegion),
        ...(cycleWindow(active) ? [action(t("graph.oneCycle"), () => inspectCycle(active))] : []),
        action(t("access.zoomIn"), () => zoom(0.75)),
        action(t("access.zoomOut"), () => zoom(4 / 3)),
        action(t("graph.zoomSquare"), () => {
          const bounds = lcd.querySelector(".ig-canvas")?.getBoundingClientRect();
          if (bounds) applyZoom(active, zoomEqualUnits(active.window, bounds.width, bounds.height));
        }),
        previous,
      ] });
    } else {
      entries.push(action(t("graph.zoomIn"), () => zoom(0.75)), action(t("graph.zoomOut"), () => zoom(4 / 3)));
    }
    // Select the current unit's full turn only on an explicit preset
    // request. Changing the unit must leave a manually chosen view alone.
    const turn = igTurn(active.angleUnit);
    entries.push({ label:t("graph.presetsLabel"), items: [
      action(t("g3.reset"),()=>{applyZoom(active, igDocument(id).window);}),
      ...[[-10,10,-10,10],[-1,1,-1,1],[-turn,turn,-1.5,1.5,"sin · " + active.angleUnit.toUpperCase() + " "]]
        .map(([xMin,xMax,yMin,yMax,prefix = ""]) =>
          action(prefix+"["+igNumber(xMin)+", "+igNumber(xMax)+"] × ["+igNumber(yMin)+", "+igNumber(yMax)+"]", () => {
            applyZoom(active, {xMin,xMax,yMin,yMax});
          })),
      previous,
    ] });
    if (["projected", "graph"].includes(id))
      entries.push(action(t("graph.tableTitle"), () => edit("table")), action(t("graph.traceTitle")+" (x, t)",()=>edit("trace")));
    if (getDoc().result?.table) entries.push(action(t("graph.tableCopyCsv"), copyTable));
    if (getDoc().result?.sample)
      entries.push(
        action(t("graph.exportSvg"), () => exportPlot("svg")),
        action(t("graph.exportPng"), () => exportPlot("png")),
      );
    if (id === "graph" || id === "conic") {
      const d=getDoc();
      if (id === "graph") {
        if (Object.values(coefficientBindings(scope(d))).every(Number.isFinite))
          entries.push(action(t("graph.copySlot"), () => edit("copySlot")));
        entries.push(action(t("bundle.modify"), () => modifyTool(false)));
        entries.push(action("Δ " + t("bundle.modify"), () => modifyTool(true)));
        const overrides = Object.keys(d.modifyCoefficients);
        if (tab === "graph" && overrides.length)
          entries.push(action(t("db.resetAll") + " · " + overrides.join(", "), () => {
            d.modifyCoefficients = {};
            d.coefficient = 1;
            clearTracePins(d);
            refresh(true);
            onTraceChange();
          }));
      } else entries.push(action(t("bundle.modify"),()=>edit("conic")));
      entries.push({label:t("bundle.sketch"),items:[
        ...sketchModes.filter(mode=> id === "graph" || !["tangent","normal","inverse"].includes(mode)).map(mode=>action(t("bundle."+mode),()=>{
          stopTangent(d);
          d.sketchStart=null;d.keyboardPen=null;d.modify=false;d.sketchMode=mode;d.sketchNotice="";
          if (mode === "tangent") return beginTangent(d);
          d.sketchCursor=[(d.window.xMin+d.window.xMax)/2,(d.window.yMin+d.window.yMax)/2];
          if(mode==="text") edit("sketchText"); else switchTab("graph");
        })),
        action("✓",()=>{stopTangent(d);d.sketchMode="";d.sketchNotice="";d.sketchStart=null;render();}),
        action("↶",()=>{
          d.sketches.pop();
          if (d.sketchNotice === "full") d.sketchNotice = "";
          render();
        })
      ]});
    }
    if (recordHistory) entries.push(action(t("graph.saveHistory"), saveHistory));
    if (id === "projected" && (tab !== "parameters" || currentForm && currentForm !== "projected")) {
      entries.push(action(t("lcd.parameters"), () => {
        if (tab !== "functions" || !commitDraft("parameters")) edit("projected");
      }));
    }
    return entries;
  }
  function exportPlot(kind) {
    stop();
    const d = getDoc();
    if (!d.result?.sample) return;
    const width = 960,
      height = 540;
    if (kind === "png") {
      const canvas = igElement("canvas");
      igPaint(canvas, d, false, { width, height }, null, plotStyle());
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
      return node;
    };
    const diag = d.result.solution || d.result.conic || d.result.frames;
    if (waveOf(d)) make("title", {}).textContent = plotDescription(d);
    if (diag) {
      const description = document.createElementNS(SVG_NS,"desc");
      description.textContent = [d.result.frames ? sweepCaption(d) : "", diagnosticText(diag.method),diag.arithmeticTier,...(diag.warnings||[]).map(diagnosticText),...(diag.limitations||[]).map(diagnosticText),
        diag.truncated ? t("graph.truncated") : ""].filter(Boolean).join(" · ");
      svg.append(description);
    }
    const px = (x) => ((x - win.xMin) / (win.xMax - win.xMin)) * width,
      py = (y) => ((win.yMax - y) / (win.yMax - win.yMin)) * height;
    const coordinates = (path) =>
      path.map(([x, y]) => px(x).toFixed(3) + "," + py(y).toFixed(3)).join(" ");
    make("rect", { x: 0, y: 0, width, height, fill: p.bg });
    const { lines, dots, ticks, marks } = plotGuides(win, d.scales, plotStyle(), px, py, igTick);
    for (const { path: [[x1, y1], [x2, y2]], axis } of lines) {
      make("line", { x1:px(x1), x2:px(x2), y1:py(y1), y2:py(y2),
        stroke:axis ? p.axis : p.gridMajor, "stroke-width":axis ? 1.1 : .8 });
    }
    for (const [x1, y1, x2, y2] of marks) make("line", { x1, y1, x2, y2, stroke:p.axis });
    for (const [x, y] of dots) make("circle", { cx:px(x), cy:py(y), r:1.15, fill:p.axis });
    if(d.result.explore){
      const {grid:[cols,rows],regionRuns}=d.result.explore;
      const fills = regionColors(d, p);
      for(const [r,from,to,mask] of regionRuns) for(let i=0;(mask>>>i)!==0;i++) if(mask&(1<<i)) {
        make("rect",{x:width*from/cols,y:height*r/rows,width:width*(to-from)/cols,height:height/rows,fill:fills[i],"fill-opacity":0.26,"shape-rendering":"crispEdges"});
      }
    }
    if (d.trailOn) {
      for (const layer of d.trail) for (const paths of layer) for (const path of paths)
        make("polyline", { points:coordinates(path), fill:"none", stroke:p.textMuted, "stroke-opacity":0.22 });
    }
    for (const polygon of d.result.solution?.polygons || [])
      make("polygon", { points: coordinates(polygon), fill: p.shade });
    for (const [i, curve] of d.result.sample.curves.entries()) {
      const slot = d.functions.find(f=>f.id===curve.id) || d.functions[i];
      if (curve.wave) {
        const { domain:[lo,hi], range:[min,max] } = curve.wave;
        make("rect", { x:px(lo), y:py(max), width:px(hi)-px(lo), height:py(min)-py(max),
          fill:p.curves[slot?.color ?? i%6], "fill-opacity":.12 });
      }
      for (const path of plotPaths(curve))
        make("polyline", {
          points: coordinates(path),
          fill: "none",
          stroke: p.curves[slot?.color ?? i%6],
          "stroke-width": curve.wave ? 1.5 : 2,
          ...(curve.wave ? {"stroke-dasharray":"5 3"} : slot?.lineStyle === "dotted" ? {"stroke-dasharray":"1 3"} : curve.dashed || slot?.lineStyle === "dashed" ? {"stroke-dasharray":"4 3"} : {}),
        });
    }
    for(const item of d.sketches) {
      for(const path of sketchGeometry(item,win))make("polyline",{points:coordinates(path),fill:"none",stroke:p.gold,"stroke-width":2});
      if (item.kind === "point" || item.kind === "tangent") {
        make("circle",{cx:px(item.point[0]),cy:py(item.point[1]),r:3,fill:p.gold,
          "aria-label":pointLabel(item.point)});
      }
      if(item.kind==="text"){const text=document.createElementNS(SVG_NS,"text");text.setAttribute("x",String(px(item.point[0])));text.setAttribute("y",String(py(item.point[1])));text.setAttribute("fill",p.gold);text.textContent=item.text;svg.append(text);}
    }
    // Match the scale labels on the PNG. Only measure widths with canvas.
    // All SVG text, including annotations, is appended as plain text nodes.
    const measures = igElement("canvas").getContext("2d");
    if (measures && ticks.length) {
      const paths = d.result.sample.curves.flatMap(plotPaths);
      const avoid = [];
      measures.font = "12px " + p.fontMono;
      for (const item of d.sketches) {
        for (const path of sketchGeometry(item, win)) paths.push(path);
        if (item.kind === "point") avoid.push({ x:px(item.point[0])-4, y:py(item.point[1])-4, width:8, height:8 });
        if (item.kind === "text") avoid.push({ x:px(item.point[0]), y:py(item.point[1])-12,
          width:measures.measureText(item.text).width, height:14 });
      }
      paintPlotTicks(measures, { paths, avoid, width, height, textSize:12, palette:p, px, py }, ticks,
        (text, x, y) => {
          make("text", { x, y, "font-family":p.fontMono, "font-size":12, "dominant-baseline":"central",
            direction:"ltr", fill:p.textMuted }).textContent = text;
        });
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
    const schema = tableColumns(d,table);
    const columns = schema.map(c=>c.label);
    const rows = table.rows.map(r=>schema.map(col=>col.read(r)));
    const diagnostics = d.result?.solution;
    const warnings = [...(diagnostics?.warnings || []), ...(diagnostics?.limitations || [])];
    if(diagnostics?.truncated) warnings.push(t("graph.truncated"));
    copyToClipboard([columns, ...rows, ...warnings.map(message=>[String(message)])].map(escapeCsvRow).join("\r\n"));
  }
  function rememberWindow(d) {
    if (JSON.stringify(d.viewStack.at(-1)) === JSON.stringify(d.window)) return;
    d.viewStack.push({...d.window});
    if (d.viewStack.length > 24) d.viewStack.shift();
  }
  async function fitWindow(d) {
    const current = d.revision, count = 101, view = {...d.window};
    try {
      const request = {functions:d.functions.map(functionWire), xStart:view.xMin,
        xStep:(view.xMax-view.xMin)/(count-1), count, angleUnit:d.angleUnit};
      const data = d.result?.explore ? (await call("graph.explore", {
        ...exploreRequest(d),xs:Array.from({length:count},(_,i)=>request.xStart+i*request.xStep)
      })).table : await call("graph.table",request);
      if (regionZoom || current !== d.revision || d !== getDoc()) return;
      const ys = data.rows.flatMap(r=>r.values).filter(Number.isFinite);
      for (const curve of d.result?.sample?.curves || []) if (curve.wave) ys.push(...curve.wave.range);
      if (!ys.length) throw Error(t("graph.noSolution"));
      const lo=Math.min(...ys), hi=Math.max(...ys), pad=Math.max((hi-lo)/12,Math.abs(lo)*0.005,0.5);
      applyZoom(d, { ...view, yMin:lo-pad, yMax:hi+pad });
    } catch(err) {
      if (regionZoom || current !== d.revision || d !== getDoc()) return;
      d.issue=null; d.error=err.message; render();
    }
  }
  function canInspectCycle(d) {
    return !regionZoom && !tracing(d) && !modifying(d) && !d.sketchMode &&
      (!d.showSolution || d.result?.solution?.integral != null) &&
      (showingCycle(d) || !!cycleWindow(d));
  }
  function inspectCycle(d) {
    const next = cycleWindow(d);
    if (!next || d !== getDoc()) return;
    d.cycleView = next;
    applyZoom(d, next);
  }
  function applyZoom(d, next, remember = true) {
    if (!next || !validZoomView(next) || Object.keys(next).every(axis => d.window[axis] === next[axis])) return false;
    if (remember) rememberWindow(d);
    retirePlot(d);
    d.window = next;
    refresh();
    if (lcd && tab === "graph") render();
    onTraceChange();
    return true;
  }
  function previousWindow(d) {
    if (d.viewStack.length) applyZoom(d, d.viewStack.pop(), false);
  }
  function startRegion(host = lcd) {
    const d = getDoc(), view = d.window;
    if (app !== "graph" || tab !== "graph" || d.error || !validZoomView(view)) return;
    closeTraceEditor(false);
    const pick = createRegionZoom(view, repaint, next => {
      if (regionZoom?.state !== pick.state) return;
      regionZoom = null;
      if (d === getDoc() && view === d.window && !applyZoom(d, next)) render();
    });
    regionZoom = { ...pick, doc:d, view };
    render();
    host.querySelector(".ig-canvas")?.focus({ preventScroll:true });
  }
  function zoom(scale) {
    const d = getDoc(), next = {};
    for (const axis of ["x", "y"]) {
      const lo = axis + "Min", hi = axis + "Max";
      const span = d.window[hi] - d.window[lo];
      const center = d.window[lo] + span / 2, half = span * scale / 2;
      next[lo] = center - half;
      next[hi] = center + half;
    }
    applyZoom(d, next);
  }
  function move(direction, previous = null) {
    const d = getDoc(),
      key = String(direction).toLowerCase(),
      delta = key === "page-up" ? -5 : key === "page-down" ? 5 : ["left", "up"].includes(key) ? -1 : 1;
    if (regionZoom) {
      regionZoom.key(key);
      return true;
    }
    if (tableEntry() && ["up","down","page-up","page-down"].includes(key)) {
      storeTableEntry(d.row + delta);
      return true;
    }
    const form = lcd?.querySelector("form");
    if (form) {
      // A touch on the keypad can move focus out of the LCD before EXE.
      const field = form.contains(document.activeElement) ? document.activeElement
        : form.contains(previous) ? previous : null;
      if (formulaEditors.get(form)?.move(key, field)) return true;
      if (key === "ok" || key === "exe") {
        if (form.contains(field) && field.matches(".ig-linear[open] :is(input, button)"))
          field.closest("details").querySelector("button").click();
        else form.requestSubmit();
        return true;
      }
      if (form.classList.contains("ig-root-picker") && ["up","down"].includes(key)) {
        const select = form.querySelector("select");
        const next = Math.max(0, Math.min(select.length - 1, select.selectedIndex + delta));
        if (next !== select.selectedIndex) {
          select.selectedIndex = next;
          select.dispatchEvent(new Event("change",{ bubbles:true }));
        }
        select.focus({ preventScroll:true });
        return true;
      }
      const fields = Array.from(form.querySelectorAll("input,select,button,summary"))
        .filter(node => !node.disabled && node.getClientRects().length);
      if (!fields.length) return false;
      const idx = fields.indexOf(document.activeElement);
      fields[Math.max(0, Math.min(fields.length - 1, idx + delta))].focus();
      return true;
    }
    if (d.error && d.issue && (key === "ok" || key === "exe")) {
      editIssue(d, false);
      return true;
    }
    if(["graph","conic"].includes(app) && d.sketchMode && tab==="graph") {
      if (d.sketchMode === "tangent") return tangentKey(d, key);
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
    if (tracing(d) && (key === "ok" || key === "exe")) {
      if (d.loading && d.traceRequest) d.traceRequest.mark = !d.traceRequest.mark;
      else if (!d.loading) {
        d.pinFull = false;
        toggleTracePin(d, d.result?.tracePoint, d.selected);
        render();
      }
      return true;
    }
    if (modifying(d)) return moveCoefficient(d, key, delta);
    if (graphLinked() && (key === "left" || key === "right")) {
      if (adjacentCurve(d, delta)) goToTableRow(d, d.row);
      return true;
    }
    if ((tab === "table" && !plotActive()) || tab === "link") {
      goToTableRow(d, d.row + delta);
      return true;
    } else if (app === "dynamic") {
      if (key === "ok" || key === "exe") {
        togglePlayback(d);
        return true;
      }
      stop();
      const next = Math.max(0, Math.min((d.result?.frames?.frameCount || 1) - 1, d.frame + delta));
      if (d.frame === next) return true;
      d.frame = next;
    } else if (d.action && d.showSolution && ["left", "right"].includes(key)) {
      if (d.loading) {
        const steps = d.traceRequest?.steps;
        if (steps && steps.length < 128) steps.push(delta);
        return true;
      }
      if (!d.result?.solution?.answers?.length) return true;
      d.solutionIndex = Math.max(
        0,
        Math.min(d.result.solution.answers.length - 1, d.solutionIndex + delta),
      );
      render();
      onTraceChange();
      return true;
    } else if (key === "up" || key === "down") {
      adjacentCurve(d, delta);
      igClampTrace(d);
      d.traceActive = true;
      d.action = "";
    } else if (key === "left" || key === "right") {
      const limits = igTraceRange(d);
      d.trace = Math.min(
        limits[1],
        Math.max(limits[0], d.trace + (delta * (limits[1] - limits[0])) / 80),
      );
      d.traceActive = true;
      d.action = "";
    } else return false;
    refresh();
    onTraceChange();
    return true;
  }
  if (typeof ResizeObserver === "function") {
    observer = new ResizeObserver(entries => {
      const ratio = window.devicePixelRatio || 1;
      if (entries.some(({ target, contentRect: box }) =>
        box.width > 0 && box.height > 0 &&
        (deferredPaint.has(target) || target.width !== Math.round(box.width * ratio) ||
          target.height !== Math.round(box.height * ratio))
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
        ...(id === "graph" && traceMember(d) ? { selectedMember: traceMember(d) } : {}),
        ...(action === "integral" && d.showSolution ? { showSolution: true } : {}),
        parameter,
        frame,
        coefficients,
        solutionIndex,
        other,
        xs: d.xs, derivatives: d.derivatives, scales: d.scales, conicModel: d.conicModel,
        conicParams: d.conicParams, speed: d.speed, playMode: d.playMode, fixedCoefficients: d.fixedCoefficients,
        ...(d.sweepRow ? { sweepRow: d.sweepRow } : {}),
        trailOn: d.trailOn, region:d.region,coefficient:d.coefficient,coefficientsByName:d.modifyCoefficients,modify:d.modify,modifyStep:d.modifyStep,modifyKey:d.modifyKey,
        drafts: Object.fromEntries([...d.drafts].map(([k, v]) => [k, Object.fromEntries(v)])),
        draftLocales: Object.fromEntries([...d.drafts].map(([kind, fields]) => [kind,
          Object.fromEntries([...(draftLocales.get(fields) || [])].filter(([k]) => fields.has(k)))])),
      };
    }
    return { documents, sharedFunctions, app, form: currentForm };
  }
  function restoreSession(snapshot, symbols = []) {
    assigned = assignedCoefficients(symbols);
    if (!snapshot?.documents || typeof snapshot.documents !== "object") return;
    const ids = ["graph", "dynamic", "conic", "projected"];
    const forms = [
      "functions", "copySlot", "trace",
      "window", "drawWindow",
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
      sharedFunctions = snapshot.sharedFunctions.map(functionSlot);
    } else if (validFunctionList(snapshot.documents.graph?.functions)) {
      sharedFunctions = snapshot.documents.graph.functions.map(functionSlot);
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
      const d = igDocument(id, sharedFunctions, defaultAngle());
      if (Array.isArray(s.xs) && s.xs.length <= 200 && s.xs.every(Number.isFinite)) d.xs = s.xs;
      d.derivatives = s.derivatives === true;
      d.scales = Object.fromEntries(Object.entries(s.scales || {}).filter(([k,v]) =>
        ["xScale","yScale","parameterPitch"].includes(k) && Number.isFinite(v) && v > 0));
      if (conicModels.includes(s.conicModel)) d.conicModel = s.conicModel;
      if (Array.isArray(s.conicParams) && s.conicParams.length <= 6 && s.conicParams.every(Number.isFinite)) d.conicParams = s.conicParams;
      d.fixedCoefficients = Object.fromEntries(Object.entries(s.fixedCoefficients || {}).filter(([k,v]) => /^[A-Za-z]$/.test(k) && Number.isFinite(v)));
      if (["slow","normal","fast","step"].includes(s.speed)) d.speed = s.speed;
      if (["once","pingPong","loop"].includes(s.playMode)) d.playMode = s.playMode;
      d.trailOn = s.trailOn === true;
      if (id === "dynamic" && typeof s.sweepRow === "string" && /^f(?:[1-9]|1[0-9]|20)$/.test(s.sweepRow))
        d.sweepRow = s.sweepRow;
      if(s.region==="intersection") d.region=s.region;
      if(Number.isFinite(s.coefficient))d.coefficient=s.coefficient;
      d.modify = id === "graph" && s.modify === true;
      if (Number.isFinite(s.modifyStep)&&s.modifyStep>0)d.modifyStep=s.modifyStep;
      if (/^[A-DF-WZ]$/.test(s.modifyKey))d.modifyKey=s.modifyKey;
      d.modifyCoefficients=Object.fromEntries(Object.entries(s.coefficientsByName||{}).filter(([k,v])=>/^[A-DF-WZ]$/.test(k)&&Number.isFinite(v)).slice(0,5));
      d.functions = (id === "graph" || id === "dynamic" ? sharedFunctions : s.functions).map(functionSlot);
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
      if (id === "graph" && Number.isInteger(s.selectedMember) && s.selectedMember > 0 &&
          s.selectedMember < 24 && s.selected === d.selected &&
          s.functions[d.selected]?.expression === d.functions[d.selected]?.expression && visibleRow(d.functions[d.selected])) {
        chooseCurve(d, d.selected, s.selectedMember);
        d.restoringMember = true;
      }
      d.traceActive = s.traceActive === true;
      if (
        s.action === "" ||
        Object.hasOwn(instrumentSolveNames, s.action) ||
        ["xCal", "yCal", "absoluteIntegral"].includes(s.action)
      )
        d.action = s.action;
      d.showSolution = !!d.action && (d.action !== "integral" || s.showSolution === true);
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
        typeof s.parameter?.id === "string" && /^[A-Za-z]$/.test(s.parameter.id) &&
        ["start", "end", "step"].every((k) => Number.isFinite(s.parameter[k])) &&
        s.parameter.step !== 0
      ) {
        d.parameter = { id: s.parameter.id, start: s.parameter.start, end: s.parameter.end, step: s.parameter.step };
      }
      for (const [kind, fields] of Object.entries(s.drafts || {})) {
        if (!forms.includes(kind) || !fields || typeof fields !== "object" || Object.keys(fields).length > 270)
          continue;
        const entries = Object.entries(fields).filter(
          ([k, v]) => /^[A-Za-z][A-Za-z0-9]{0,23}$/.test(k) && typeof v === "string" && v.length <= 512,
        );
        const draft = new Map(entries);
        const source = s.draftLocales?.[kind];
        draftLocales.set(draft, new Map(entries.map(([key]) =>
          [key, normalizeLocale(source?.[key]) || getCurrentLocale()])));
        d.drafts.set(kind, draft);
      }
      if (id === "graph" || id === "dynamic") reconcileSelection(d);
      if (d.modify && !prepareModify(d)) d.modify = false;
      docs.set(id, d);
    }
    if (ids.includes(snapshot.app)) app = snapshot.app;
    currentForm = forms.includes(snapshot.form) ? snapshot.form : null;
  }
  async function saveHistory(refreshFirst = true) {
    stop();
    const d = getDoc();
    if (!recordHistory) return false;
    const ticket = d.revision + (refreshFirst ? 1 : 0);
    if (refreshFirst) await refresh();
    if (d !== getDoc() || d.revision !== ticket || d.error || !d.result || d.result.solution?.error)
      return false;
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
      ...(app === "dynamic" ? {
        speed: d.speed, playMode: d.playMode, trailOn: d.trailOn,
        ...(d.sweepRow ? { sweepRow: d.sweepRow } : {}),
      } : {}),
      ...(app === "graph" || app === "dynamic" ? { region: d.region } : {}),
      xs:d.xs, derivatives:d.derivatives, conicModel:d.conicModel, conicParams:d.conicParams,
      fixedCoefficients:d.fixedCoefficients, scales:d.scales,
      modifyCoefficients:app === "graph" ? coefficientBindings(scope(d)) : d.modifyCoefficients,
      ...(app === "graph" ? { modifyStep:d.modifyStep } : {}),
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
        : d.sweepRow ? d.functions.find(f => f.id === d.sweepRow)?.expression || ""
        : d.functions.map((f) => f.expression).join("; ");
    const solution = d.result.solution;
    const saved = tab !== "table" && solution && solution.integral == null
      ? graphHistory(solution, d.solutionIndex, localizeDigits, t) : null;
    const result =
      tab === "table"
        ? t("sci.table") + " · " + d.count
        : d.result.frames ? sweepCaption(d)
        : solution?.integral != null
          ? "∫ = " + igNumber(solution.integral)
          : saved?.full ?? t("lcd.graph");
    const diagnostic = solution || d.result.conic || d.result.frames || d.result.sample;
    if (capsule) inputs.capsule = capsule({ ...diagnostic, unit:d.angleUnit,
      warnings:[...(diagnostic?.warnings || []), ...(diagnostic?.truncated ? [t("graph.truncated")] : [])] });
    const steps = [expression, result, ...[diagnostic?.method,diagnostic?.arithmeticTier, ...(diagnostic?.warnings || []), ...(diagnostic?.limitations || [])].filter(v=>typeof v==="string" && v)];
    if (diagnostic?.truncated) steps.push(t("graph.truncated"));
    await recordHistory({
      tool: "graphing",
      calculator: "graphing",
      surface,
      savedBy: "manual",
      expression,
      result: saved?.brief ?? result,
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
    return true;
  }
  return {
    captureSession, restoreSession, setVariables, restyle, preview,
    // History may restore a plot in a different unit. Display the unit
    // actually used by that plot without changing Calculate's preference.
    angleUnit: id => docs.get(id)?.angleUnit ?? defaultAngle(),
    functionBank() {
      const d = docs.get("graph");
      return {
        functions: sharedFunctions.map(functionWire),
        angleUnit: d?.angleUnit ?? defaultAngle(),
        coefficient: d?.coefficient ?? 1,
        modifyCoefficients: scope(d).modifyCoefficients,
      };
    },
    isDrawingTable: () => app === "graph" && !!getDoc().loading && getDoc().loading === pending,
    storeRegression(slot, expression, sine) {
      if (!Number.isInteger(slot) || slot < 1 || slot > INSTRUMENT_MAX_FUNCTIONS || !expression) return false;
      const d = docs.get("graph") ?? igDocument("graph", sharedFunctions, defaultAngle());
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
    mount(host, id, next, refreshPlot = true) {
      if (!lcd || id !== app || next !== tab || next !== "table") {
        tableWindow = "table";
        tablePlotDrawn = false;
      }
      if (id !== app) leavePlot();
      else if (next !== "graph") {
        stopTangent(getDoc());
        stop();
        regionZoom = null;
        // A repaint of the same table keeps a number that is being typed.
        if (next !== tab || !tableEntry()) closeTraceEditor(false);
        getDoc().modify = false;
        clearTracePins(getDoc());
      }
      if (id !== app) {
        stop();
        currentForm = null;
      }
      lcd = host;
      app = id;
      tab = next;
      if (next !== "parameters") currentForm = null;
      const d = getDoc();
      render();
      resumeTableEntry();
      if (refreshPlot && !reviewingWindow() && !d.result && !d.error && (!d.loading || d.loading !== pending))
        refresh();
    },
    mountCompanion(host, open) {
      companion = host;
      openGraph = open;
    },
    showCompanion(next, independent, refreshText = false) {
      if (!companion) return;
      if (next !== companionTab || independent !== browseOnly || refreshText || !companion.hasChildNodes()) {
        companionTab = next;
        browseOnly = independent;
        renderCompanion();
      } else {
        for (const canvas of companion.querySelectorAll("canvas")) observer?.observe(canvas);
        repaint();
      }
    },
    unmount() {
      if (lcd) leavePlot(true);
      lcd = null;
      stop();
      observer?.disconnect();
    },
    move,
    functionField(previous, forKeypadEdit = false) {
      if (tab !== "functions" || app === "conic") return null;
      const form = lcd?.querySelector("form.ig-form");
      if (!form) return null;
      const focused = document.activeElement;
      const field = form.contains(focused) && focused.matches("input,select") ? focused : previous;
      const name = form.contains(field) ? field?.dataset.graphField : "";
      const editor = formulaEditors.get(form);
      // A closed details panel must never receive an invisible keystroke.
      const row = name?.match(/^(?:type|relation|x|y)(\d+)$/)?.[1] ?? "0";
      const input = name && field.tagName === "INPUT" && !field.closest("details:not([open]), [hidden]")
        ? field : (!name && editor?.active()) || form.querySelector('[data-graph-field="y'+row+'"]');
      if (forKeypadEdit) editor?.begin(input, !name, forKeypadEdit);
      return input;
    },
    refreshLocale,
    startTraceEntry,
    cancelTableEntry,
    resetTableWindow,
    traceBack,
    tools,
    refresh,
    saveHistory,
    reviewingWindow,
    commitDraft,
    getPresets() {
      return Object.entries(instrumentPresetList).map(([id, [formulas]]) => ({
        id,
        label: formulas.join(" · "),
      }));
    },
    setAngle(unit) {
      if (!["deg", "rad", "grad"].includes(unit)) return;
      closeTraceEditor(false);
      for (const d of docs.values()) {
        if (d.angleUnit !== unit) {
          d.trail = [];
          clearTracePins(d);
          if (d === docs.get("graph")) invalidateTable();
        }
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
      closeTraceEditor(false);
      clearTracePins(d);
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
    restoreEntry(entry, options = {}) {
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
          ...functionSlot({...f,id: typeof f.id==="string" ? f.id : "f"+(i+1),expression:String(f.expression||"")},i),
          ...(app === "projected" ? { xExpression: String(f.xExpression || "cos(t)") } : {}),
        }));
      if (app === "graph" || app === "dynamic") syncSharedFunctions(d.functions, app);
      if (inp.view && Object.keys(instrumentDefaultWindow).every((k) => Number.isFinite(inp.view[k])))
        d.window = { ...inp.view };
      d.angleUnit = options.recalculate && ["deg","rad","grad"].includes(options.angleUnit)
        ? options.angleUnit : inp.angleUnit || "rad";
      d.plotType = inp.plotType || "rect";
      d.action = "";
      if (conicModels.includes(inp.conicModel)) d.conicModel=inp.conicModel;
      if (Array.isArray(inp.conicParams) && inp.conicParams.length <= 6 && inp.conicParams.every(Number.isFinite)) d.conicParams=inp.conicParams;
      if (Array.isArray(inp.xs) && inp.xs.length <= 200 && inp.xs.every(Number.isFinite)) d.xs=inp.xs;
      if (inp.region === "intersection") d.region = inp.region;
      d.derivatives=inp.derivatives===true;
      if (Number.isFinite(inp.modifyStep) && inp.modifyStep > 0) d.modifyStep = inp.modifyStep;
      for (const k of ["fixedCoefficients","modifyCoefficients"])
        d[k]=Object.fromEntries(Object.entries(inp[k]||{}).filter(([k,v])=>/^[A-Za-z]$/.test(k)&&Number.isFinite(v)));
      d.scales=Object.fromEntries(Object.entries(inp.scales||{}).filter(([k,v])=>["xScale","yScale","parameterPitch"].includes(k)&&Number.isFinite(v)&&v>0));
      d.parameterMin = Number(inp.parameterMin ?? 0);
      d.parameterMax = Number(inp.parameterMax ?? 2 * Math.PI);
      d.tableStart = Number(inp.table?.start ?? -1);
      d.tableStep = Number(inp.table?.step ?? 0.5);
      if (inp.table?.end != null && d.tableStep)
        d.count = Math.min(
          200,
          Math.max(1, 1 + Math.floor((Number(inp.table.end) - d.tableStart) / d.tableStep)),
        );
      if(d.xs.length) d.count=d.xs.length;
      d.row = Math.min(d.row, d.count - 1);
      d.trace = Number((d.plotType === "rect" ? inp.trace?.x : inp.trace?.parameter) ?? 0);
      d.traceActive = !!inp.trace?.active;
      if (app === "dynamic") {
        stop();
        if (inp.parameter) d.parameter = inp.parameter;
        if (d.functions.some(f => f.id === inp.sweepRow)) d.sweepRow = inp.sweepRow;
        if (["slow", "normal", "fast", "step"].includes(inp.speed)) d.speed = inp.speed;
        if (["once", "pingPong", "loop"].includes(inp.playMode)) d.playMode = inp.playMode;
        d.trailOn = inp.trailOn === true;
      }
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
      d.showSolution = !!d.action;
      d.input = Number(inp.solve?.input ?? 0);
      d.bounds = [Number(inp.solve?.a ?? -1), Number(inp.solve?.b ?? 0)];
      const savedCurve = d.functions.findIndex(f => f.id === inp.solve?.curve);
      if (savedCurve < 0 && needsPair(d.action)) {
        d.action = "";
        d.showSolution = false;
      }
      d.selected = Math.max(0, savedCurve);
      d.other = inp.solve?.other;
      d.solutionIndex = Math.max(0, inp.solve?.index || 0);
      if (app === "graph" || app === "dynamic") reconcileSelection(d);
      docs.set(app, d);
      switchTab(historySnapshot(entry)?.mode === "table" ? "table" : "graph");
      if (options.recalculate) {
        const ticket = d.revision + 1;
        return refresh().then(() => d === getDoc() && d.revision === ticket && saveHistory(false));
      }
      refresh();
      return true;
    },
  };
}

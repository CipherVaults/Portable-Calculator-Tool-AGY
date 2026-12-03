/* Portable Calculator Tool — Interactive Graphing Calculator UI (M6 v1.4.0)
 * - High-DPI HTML5 Canvas 2D Plotter with affine pan/zoom + 120ms debounced Rust settle resample
 * - Up to 6 simultaneous y = f(x) curves using WCAG AA-safe CSS custom property tokens
 * - Keyboard & Pointer Trace Cursor (f(x), dy/dx, roots/intersections snap)
 * - Offline SVG & PNG export + Accessible Table of Values + Formula-Safe CSV Copy
 * - Zero DOM sinks, zero .style writes, zero raw hex literals in JS
 */

import { engineCall, historySnapshot } from "../engine.js";
import { byId, copyToClipboard, downloadTextFile, el } from "../dom.js";
import { normalizeAsciiDigits, localizeDigits, t } from "../i18n.js";
import { escapeCsvRow } from "../storage-core.js";

const MAX_FUNCTIONS = 6;
const SETTLE_RESAMPLE_MS = 120;
const EXPR_DEBOUNCE_MS = 220;
const TRACE_DEBOUNCE_MS = 35;

const PRESETS = Object.freeze([
  {
    id: "sin",
    label: "sin(x)",
    angleUnit: "rad",
    bounds: [-10, 10, -4, 4],
    functions: [{ expression: "sin(x)", enabled: true }],
  },
  {
    id: "parabola",
    label: "x^2 - 4",
    angleUnit: "rad",
    bounds: [-8, 8, -8, 12],
    functions: [{ expression: "x^2 - 4", enabled: true }],
  },
  {
    id: "tan",
    label: "tan(x)",
    angleUnit: "rad",
    bounds: [-6, 6, -10, 10],
    functions: [{ expression: "tan(x)", enabled: true }],
  },
  {
    id: "reciprocal",
    label: "1/x",
    angleUnit: "rad",
    bounds: [-10, 10, -10, 10],
    functions: [{ expression: "1/x", enabled: true }],
  },
  {
    id: "damped",
    label: "exp(-x^2/4)*cos(4x)",
    angleUnit: "rad",
    bounds: [-6, 6, -1.6, 1.6],
    functions: [{ expression: "exp(-x^2/4)*cos(4x)", enabled: true }],
  },
  {
    id: "intersect",
    label: "x^2 & 2x + 3",
    angleUnit: "rad",
    bounds: [-6, 6, -4, 12],
    functions: [
      { expression: "x^2", enabled: true },
      { expression: "2x + 3", enabled: true },
    ],
  },
]);

const SUBSCRIPTS = Object.freeze(["₁", "₂", "₃", "₄", "₅", "₆"]);

const SOLVE_BADGE_LABELS = Object.freeze({
  root: "G-SOLV · ROOT",
  max: "G-SOLV · MAX",
  min: "G-SOLV · MIN",
  intercept: "G-SOLV · Y-ICPT",
  intersect: "G-SOLV · INTERSECT",
  integral: "G-SOLV · ∫dx",
});

export function readGraphPalette() {
  const root = document.documentElement;
  const highContrast = root.dataset.contrast === "more";
  const cs = getComputedStyle(root);
  const v = (name) => cs.getPropertyValue(name).trim();
  if (highContrast) {
    return {
      highContrast: true,
      bg: v("--bg-well"),
      surface: v("--bg-surface"),
      gridMinor: v("--graph-grid-minor"),
      gridMajor: v("--graph-grid-major"),
      axis: v("--graph-axis"),
      textMuted: v("--text-muted"),
      textPrimary: v("--text-primary"),
      gold: v("--accent-gold"),
      shade: v("--accent-gold-tint-strong") || v("--graph-paper-shade"),
      crosshair: v("--graph-crosshair"),
      fontMono: v("--font-mono") || "monospace",
      fontUi: v("--font-ui") || "sans-serif",
      curves: [
        v("--graph-curve-1"),
        v("--graph-curve-2"),
        v("--graph-curve-3"),
        v("--graph-curve-4"),
        v("--graph-curve-5"),
        v("--graph-curve-6"),
      ],
    };
  }
  return {
    highContrast: false,
    bg: v("--graph-paper-bg") || v("--bg-well"),
    surface: v("--bg-surface"),
    gridMinor: v("--graph-paper-grid-minor") || v("--graph-grid-minor"),
    gridMajor: v("--graph-paper-grid-major") || v("--graph-grid-major"),
    axis: v("--graph-paper-axis") || v("--graph-axis"),
    textMuted: v("--graph-paper-text") || v("--text-muted"),
    textPrimary: v("--graph-paper-axis") || v("--text-primary"),
    gold: v("--accent-gold"),
    shade: v("--graph-paper-shade"),
    crosshair: v("--graph-paper-axis") || v("--graph-crosshair"),
    fontMono: v("--font-mono") || "monospace",
    fontUi: v("--font-ui") || "sans-serif",
    curves: [
      v("--graph-paper-curve-1") || v("--graph-curve-1"),
      v("--graph-paper-curve-2") || v("--graph-curve-2"),
      v("--graph-paper-curve-3") || v("--graph-curve-3"),
      v("--graph-paper-curve-4") || v("--graph-curve-4"),
      v("--graph-paper-curve-5") || v("--graph-curve-5"),
      v("--graph-paper-curve-6") || v("--graph-curve-6"),
    ],
  };
}

function formatNum(val, sig = 5) {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  if (Math.abs(val) < 1e-12) return "0";
  const abs = Math.abs(val);
  if (abs >= 1e6 || abs < 1e-4) {
    return Number(val.toPrecision(sig)).toExponential();
  }
  const rounded = Number(val.toPrecision(sig));
  return String(rounded);
}

function formatTick(val) {
  if (Math.abs(val) < 1e-12) return "0";
  const abs = Math.abs(val);
  if (abs >= 1e5 || abs < 1e-3) return val.toExponential(1);
  return String(Number(val.toPrecision(4)));
}

function niceStep(span, targetTicks = 8) {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const raw = span / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  if (norm < 1.5) return 1 * mag;
  if (norm < 3.5) return 2 * mag;
  if (norm < 7.5) return 5 * mag;
  return 10 * mag;
}

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function initGraphingTool({ recordHistory, scheduleAutoSave, instrumentSettings, restoreInstrumentMode, surface = "main" }) {
  const canvas = byId("graphCanvas");
  const floatingLegendEl = byId("graphFloatingLegend");
  const boundsBadge = byId("graphBoundsBadge");
  const perfBadge = byId("graphPerfBadge");
  const traceXEl = byId("graphTraceX");
  const traceReadoutEl = byId("graphTraceReadout");
  const featuresRow = byId("graphFeaturesRow");
  const fnListEl = byId("graphFnList");
  const addFnBtn = byId("graphAddFnBtn");
  const presetsBar = byId("graphPresetsBar");
  const railPresetsList = byId("railGraphPresetsList");

  const xMinInput = byId("graphXMin");
  const xMaxInput = byId("graphXMax");
  const yMinInput = byId("graphYMin");
  const yMaxInput = byId("graphYMax");
  const applyBoundsBtn = byId("graphApplyBoundsBtn");
  const boundsErrorEl = byId("graphBoundsError");

  const tableStartInput = byId("graphTableStart");
  const tableStepInput = byId("graphTableStep");
  const tableEndInput = byId("graphTableEnd");
  const tableUpdateBtn = byId("graphTableUpdateBtn");
  const tableCopyCsvBtn = byId("graphTableCopyCsvBtn");
  const tableErrorEl = byId("graphTableError");
  const tableHeadEl = byId("graphTableHead");
  const tableBodyEl = byId("graphTableBody");

  const angleBtns = [
    byId("graphAngleRadBtn"),
    byId("graphAngleDegBtn"),
    byId("graphAngleGradBtn"),
  ].filter(Boolean);

  let nextSlotId = 3;
  let slots = [
    { id: "f1", colorIdx: 0, expression: "sin(x)", enabled: true, error: null },
    { id: "f2", colorIdx: 1, expression: "x^2 / 4 - 2", enabled: true, error: null },
  ];
  let angleUnit = "rad";
  let view = { xMin: -10, xMax: 10, yMin: -6, yMax: 6 };
  let plotType = "rect";
  let solveMode = "";
  let solutionIndex = -1;
  const curveSets = new Map();
  const plotSelect = byId("graphType");
  const parameterMin = byId("graphParameterMin");
  const parameterMax = byId("graphParameterMax");
  const integralCurve = byId("graphIntegralCurve");
  const solveResult = byId("graphSolveResult");
  let lastSample = null;
  let lastTable = null;
  let traceX = 0;
  let traceActive = false;
  let traceParameter = 0;
  let lastTrace = null;
  let resampleTimer = null;
  let exprTimer = null;
  let traceTimer = null;
  let sampleSeq = 0;
  let traceSeq = 0;

  // Pointer drag / pinch state
  let isDragging = false;
  let dragStart = null;
  const activePointers = new Map();
  let pinchStart = null;

  function syncAngleButtons() {
    for (const btn of angleBtns) {
      const on = btn.dataset.graphAngle === angleUnit;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    byId("card-graph-plot")?.dispatchEvent(new Event("graph-angle-change"));
  }

  function syncBoundsInputs() {
    if (xMinInput) xMinInput.value = formatTick(view.xMin);
    if (xMaxInput) xMaxInput.value = formatTick(view.xMax);
    if (yMinInput) yMinInput.value = formatTick(view.yMin);
    if (yMaxInput) yMaxInput.value = formatTick(view.yMax);
    if (boundsBadge) {
      boundsBadge.textContent =
        "x: [" +
        formatTick(view.xMin) +
        ", " +
        formatTick(view.xMax) +
        "] · y: [" +
        formatTick(view.yMin) +
        ", " +
        formatTick(view.yMax) +
        "]";
    }
  }

  function getColorIdxForId(id) {
    const found = slots.find((s) => s.id === id);
    return found ? found.colorIdx : 0;
  }

  function toApiFunctions() {
    return slots.map((s) => ({
      id: s.id,
      expression: s.expression,
      ...(plotType === "parametric" ? { xExpression: s.xExpression ?? "cos(t)" } : {}),
      enabled: Boolean(s.enabled),
    }));
  }

  function updatePlotControls() {
    plotSelect.value = plotType;
    byId("graphParameterRange").classList.toggle("hidden", plotType === "rect");
    byId("graphIntegralControls").classList.toggle("hidden", solveMode !== "integral");
    byId("graphPresetsBar").classList.toggle("hidden", plotType !== "rect");
    for (const btn of byId("graphSolveBar").querySelectorAll("[data-solve]")) {
      btn.setAttribute("aria-pressed", String(solveMode === btn.dataset.solve));
    }
  }

  function switchPlotType(type) {
    curveSets.set(plotType, slots);
    plotType = type;
    if (type === "polar" && !curveSets.has(type)) parameterMax.value = String({ rad: 2 * Math.PI, deg: 360, grad: 400 }[angleUnit]);
    slots = curveSets.get(type) || [{
      id: "f1", colorIdx: 0, enabled: true, error: null,
      expression: type === "rect" ? "sin(x)" : type === "polar" ? "2*cos(3*theta)" : "sin(t)", xExpression: "cos(t)",
    }];
    solveMode = "";
    traceParameter = parameterMin.valueAsNumber || 0;
    traceActive = false;
    lastTrace = null;
    lastSample = null;
    updatePlotControls();
    renderFunctionList();
    renderTraceReadout();
    resampleAndTable(true);
  }

  plotSelect.addEventListener("change", () => switchPlotType(plotSelect.value));
  for (const field of [parameterMin, parameterMax, integralCurve, byId("graphIntegralA"), byId("graphIntegralB")]) {
    field.addEventListener("change", () => runSample());
  }
  byId("graphSolveBar").addEventListener("click", (ev) => {
    const choice = ev.target.closest("[data-solve]")?.dataset.solve;
    if (!choice) return;
    solveMode = solveMode === choice ? "" : choice;
    solutionIndex = -1;
    updatePlotControls();
    runSample();
  });

  function slotPrettyPrefix(idx) {
    const sub = SUBSCRIPTS[idx] || String(idx + 1);
    if (plotType === "polar") return "r" + sub + "(θ) =";
    if (plotType === "parametric") return "y" + sub + "(t) =";
    return "y" + sub + " =";
  }

  function renderFloatingLegend() {
    if (!floatingLegendEl) return;
    const items = [];
    slots.forEach((slot, idx) => {
      const expr = (slot.expression || "").trim();
      if (!slot.enabled || !expr || slot.error) return;
      const sub = SUBSCRIPTS[idx] || String(idx + 1);
      const colorClass = (slot.colorIdx % 6) + 1;
      const text =
        plotType === "polar"
          ? "r" + sub + "(θ) = " + expr
          : plotType === "parametric"
            ? "(x" + sub + ", y" + sub + ") = (" + (slot.xExpression ?? "cos(t)").trim() + ", " + expr + ")"
            : "y" + sub + " = " + expr;
      items.push(
        el("div", {
          className: "graph-legend-item graph-legend-c" + colorClass,
          text,
        })
      );
    });
    floatingLegendEl.replaceChildren(...items);
  }

  function solveBadgeTitle() {
    if (!solveMode) return "";
    if (solveMode === "integral") {
      const a = byId("graphIntegralA")?.value ?? "0";
      const b = byId("graphIntegralB")?.value ?? "2";
      const curveId = integralCurve?.value || "f1";
      const slotIdx = slots.findIndex((s) => s.id === curveId);
      const yName = slotIdx >= 0 ? "y" + (SUBSCRIPTS[slotIdx] || String(slotIdx + 1)) : curveId;
      return "G-SOLV · ∫" + yName + "dx ON [" + a + ", " + b + "]";
    }
    return SOLVE_BADGE_LABELS[solveMode] || "G-SOLV";
  }

  function renderSolution() {
    const curves = (lastSample?.curves || []).filter((c) => c.enabled && !c.error);
    const results = [];
    if (solveMode === "integral") {
      for (const c of curves) if (c.integral) results.push("∫ = " + formatNum(c.integral.value, 12));
    } else if (solveMode === "intersect") {
      for (const p of lastSample?.intersections || []) {
        results.push(p.fnA + " ∩ " + p.fnB + " (" + formatNum(p.x) + ", " + formatNum(p.y) + ")");
      }
    } else {
      for (const c of curves) {
        let points = [];
        if (solveMode === "root") points = c.roots.map((x) => [x, 0]);
        if (solveMode === "intercept" && Number.isFinite(c.yIntercept)) points = [[0, c.yIntercept]];
        if (solveMode === "max") points = c.maxima || [];
        if (solveMode === "min") points = c.minima || [];
        for (const [x, y] of points.slice(0, 8)) results.push(c.id + " (" + formatNum(x) + ", " + formatNum(y) + ")");
      }
    }
    if (solveMode) {
      solveResult.dataset.solvTitle = solveBadgeTitle();
      solveResult.textContent = results.join(" · ") || t("graph.noSolution");
    } else {
      delete solveResult.dataset.solvTitle;
      solveResult.textContent = "";
    }
  }

  function stepExtremum(delta) {
    if (solveMode !== "min" && solveMode !== "max") return false;
    const points = (lastSample?.curves || []).filter(c => c.enabled && !c.error)
      .flatMap(c => (c[solveMode === "min" ? "minima" : "maxima"] || []).map(([x,y]) => ({id:c.id,x,y})));
    if (!points.length) return false;
    solutionIndex = (solutionIndex < 0 ? delta < 0 ? points.length - 1 : 0 : solutionIndex + points.length + delta) % points.length;
    const {id,x,y} = points[solutionIndex];
    solveResult.dataset.solvTitle = solveBadgeTitle();
    solveResult.textContent = id + " (" + formatNum(x, 10) + ", " + formatNum(y, 10) + ")";
    traceActive = true;
    traceX = x;
    runTrace(x);
    return true;
  }

  function worldToPx(x, y, width, height) {
    const px = ((x - view.xMin) / (view.xMax - view.xMin)) * width;
    const py = ((view.yMax - y) / (view.yMax - view.yMin)) * height;
    return [px, py];
  }

  function pxToWorld(px, py, width, height) {
    const x = view.xMin + (px / Math.max(1, width)) * (view.xMax - view.xMin);
    const y = view.yMax - (py / Math.max(1, height)) * (view.yMax - view.yMin);
    return [x, y];
  }

  function renderCanvas() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const cssW = Math.max(240, Math.round(rect.width));
    const cssH = Math.max(200, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const pal = readGraphPalette();
    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Archival White Paper background (or 7:1 AAA high-contrast well)
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, cssW, cssH);

    // 2. Crisp blue-slate grid lines (minor + major)
    const xSpan = view.xMax - view.xMin;
    const ySpan = view.yMax - view.yMin;
    const xStep = niceStep(xSpan, Math.max(5, Math.floor(cssW / 90)));
    const yStep = niceStep(ySpan, Math.max(4, Math.floor(cssH / 65)));

    const drawGridLines = (stepX, stepY, color, widthPx) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.beginPath();
      const firstX = Math.ceil(view.xMin / stepX) * stepX;
      for (let gx = firstX; gx <= view.xMax + stepX * 0.001; gx += stepX) {
        const [px] = worldToPx(gx, 0, cssW, cssH);
        const rx = Math.round(px) + 0.5;
        ctx.moveTo(rx, 0);
        ctx.lineTo(rx, cssH);
      }
      const firstY = Math.ceil(view.yMin / stepY) * stepY;
      for (let gy = firstY; gy <= view.yMax + stepY * 0.001; gy += stepY) {
        const [, py] = worldToPx(0, gy, cssW, cssH);
        const ry = Math.round(py) + 0.5;
        ctx.moveTo(0, ry);
        ctx.lineTo(cssW, ry);
      }
      ctx.stroke();
    };

    drawGridLines(xStep / 2, yStep / 2, pal.gridMinor, 0.85);
    drawGridLines(xStep, yStep, pal.gridMajor, 1);

    // 3. Smooth translucent shaded integral region (ArtCraft 02A; AAA hatching in high-contrast)
    const integralOwner = lastSample?.curves?.find((c) => c.integral);
    const integralSegments = integralOwner?.integral?.segments || [];
    const integralColor = integralOwner
      ? pal.curves[getColorIdxForId(integralOwner.id) % pal.curves.length]
      : pal.curves[0];
    for (const seg of integralSegments) {
      if (seg.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      const [sx0, sy0] = worldToPx(seg[0][0], 0, cssW, cssH);
      const [sx1, sy1] = worldToPx(seg[seg.length - 1][0], 0, cssW, cssH);
      ctx.moveTo(sx0, sy0);
      for (const [x, y] of seg) ctx.lineTo(...worldToPx(x, y, cssW, cssH));
      ctx.lineTo(sx1, sy1);
      ctx.closePath();
      ctx.fillStyle = pal.shade;
      ctx.fill();
      if (pal.highContrast) {
        ctx.clip();
        ctx.strokeStyle = pal.gold;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        for (let x = -cssH; x < cssW; x += 9) {
          ctx.moveTo(x, cssH);
          ctx.lineTo(x + cssH, 0);
        }
        ctx.stroke();
      } else {
        ctx.strokeStyle = integralColor;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        const [bx0, by0] = worldToPx(seg[0][0], seg[0][1], cssW, cssH);
        const [bx1, by1] = worldToPx(seg[seg.length - 1][0], seg[seg.length - 1][1], cssW, cssH);
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(bx0, by0);
        ctx.moveTo(sx1, sy1);
        ctx.lineTo(bx1, by1);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Crisp X & Y Axes (x = 0 and y = 0)
    ctx.strokeStyle = pal.axis;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    let axisY = cssH - 22;
    const hasXAxis = view.yMin <= 0 && view.yMax >= 0;
    if (hasXAxis) {
      const [, py0] = worldToPx(0, 0, cssW, cssH);
      axisY = Math.min(Math.max(py0, 16), cssH - 20);
      ctx.moveTo(0, Math.round(py0) + 0.5);
      ctx.lineTo(cssW, Math.round(py0) + 0.5);
    }
    let axisX = 12;
    const hasYAxis = view.xMin <= 0 && view.xMax >= 0;
    if (hasYAxis) {
      const [px0] = worldToPx(0, 0, cssW, cssH);
      axisX = Math.min(Math.max(px0, 38), cssW - 18);
      ctx.moveTo(Math.round(px0) + 0.5, 0);
      ctx.lineTo(Math.round(px0) + 0.5, cssH);
    }
    ctx.stroke();

    // Bold 'x' and 'y' axis indicator labels (ArtCraft 02A)
    ctx.font = "700 12px " + pal.fontUi;
    ctx.fillStyle = pal.textPrimary;
    if (hasXAxis) {
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText("x", cssW - 10, Math.max(18, axisY - 6));
    }
    if (hasYAxis) {
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("y", Math.min(cssW - 18, axisX + 8), 10);
    }

    // 5. Axis tick labels
    ctx.font = "11px " + pal.fontMono;
    ctx.fillStyle = pal.textMuted;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const firstX = Math.ceil(view.xMin / xStep) * xStep;
    for (let gx = firstX; gx <= view.xMax + xStep * 0.001; gx += xStep) {
      if (Math.abs(gx) < xStep * 1e-6) continue;
      const [px] = worldToPx(gx, 0, cssW, cssH);
      if (px < 24 || px > cssW - 28) continue;
      ctx.fillText(formatTick(gx), px, Math.min(cssH - 14, axisY + 5));
    }

    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const firstY = Math.ceil(view.yMin / yStep) * yStep;
    for (let gy = firstY; gy <= view.yMax + yStep * 0.001; gy += yStep) {
      if (Math.abs(gy) < yStep * 1e-6) continue;
      const [, py] = worldToPx(0, gy, cssW, cssH);
      if (py < 24 || py > cssH - 16) continue;
      ctx.fillText(formatTick(gy), Math.max(34, axisX - 7), py);
    }

    // 6. Function curves (affine worldToPx transform during pan/zoom)
    if (lastSample && Array.isArray(lastSample.curves)) {
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      for (const curve of lastSample.curves) {
        if (!curve.enabled || curve.error || !Array.isArray(curve.segments)) continue;
        const color = pal.curves[getColorIdxForId(curve.id) % pal.curves.length];
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.4;
        for (const seg of curve.segments) {
          if (!Array.isArray(seg) || seg.length < 2) continue;
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < seg.length; i++) {
            const [wx, wy] = seg[i];
            const [px, py] = worldToPx(wx, wy, cssW, cssH);
            if (!started) {
              ctx.moveTo(px, py);
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
          }
          ctx.stroke();
        }

        // Visible root markers on x-axis (solid colored dots with 2px white halo)
        if (Array.isArray(curve.roots) && hasXAxis) {
          for (const rx of curve.roots) {
            if (rx < view.xMin || rx > view.xMax) continue;
            const [px, py] = worldToPx(rx, 0, cssW, cssH);
            ctx.beginPath();
            ctx.arc(px, py, 4.2, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = pal.bg;
            ctx.stroke();
          }
        }
      }

      // 7. Pair intersections (crisp white-haloed solid colored dots matching ArtCraft 02A)
      if (Array.isArray(lastSample.intersections)) {
        for (const pt of lastSample.intersections) {
          if (pt.x < view.xMin || pt.x > view.xMax || pt.y < view.yMin || pt.y > view.yMax) continue;
          const [px, py] = worldToPx(pt.x, pt.y, cssW, cssH);
          const ptColor = pal.highContrast
            ? pal.gold
            : pal.curves[getColorIdxForId(Math.abs(pt.x) < 1e-6 ? pt.fnB : pt.fnA) % pal.curves.length];
          ctx.beginPath();
          ctx.arc(px, py, 4.6, 0, Math.PI * 2);
          ctx.fillStyle = ptColor;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = pal.bg;
          ctx.stroke();
        }
      }
    }

    // 8. Trace crosshair + active trace points
    if (traceActive && Number.isFinite(traceX) && traceX >= view.xMin && traceX <= view.xMax) {
      const [tx] = worldToPx(traceX, 0, cssW, cssH);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = pal.crosshair;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(tx) + 0.5, 0);
      ctx.lineTo(Math.round(tx) + 0.5, cssH);
      ctx.stroke();
      ctx.restore();

      if (lastTrace && Array.isArray(lastTrace.values)) {
        for (const tv of lastTrace.values) {
          if (!tv.enabled || tv.y === null || tv.y === undefined || !Number.isFinite(tv.y)) continue;
          if (tv.y < view.yMin || tv.y > view.yMax) continue;
          const [px, py] = worldToPx(tv.xCoordinate ?? lastTrace.x, tv.y, cssW, cssH);
          const color = pal.curves[getColorIdxForId(tv.id) % pal.curves.length];
          ctx.beginPath();
          ctx.arc(px, py, 5, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = pal.bg;
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }

  function renderFeaturesChips() {
    if (!featuresRow) return;
    if (!lastSample) {
      featuresRow.replaceChildren();
      return;
    }
    const chips = [];
    for (const pt of (lastSample.intersections || []).slice(0, 6)) {
      const btn = el("button", {
        type: "button",
        className: "graph-feature-chip is-intersection num-ltr",
        text: "∩ " + pt.fnA + "=" + pt.fnB + " (" + formatNum(pt.x, 4) + ", " + formatNum(pt.y, 4) + ")",
      });
      btn.addEventListener("click", () => {
        traceActive = true;
        traceX = pt.x;
        runTrace(pt.x);
      });
      chips.push(btn);
    }
    for (const c of lastSample.curves || []) {
      if (!c.enabled || c.error) continue;
      for (const r of (c.roots || []).slice(0, 4)) {
        const btn = el("button", {
          type: "button",
          className: "graph-feature-chip num-ltr",
          text: c.id + " · " + t("graph.root") + " x=" + formatNum(r, 4),
        });
        btn.addEventListener("click", () => {
          traceActive = true;
          traceX = r;
          runTrace(r);
        });
        chips.push(btn);
      }
      if (c.yIntercept !== null && c.yIntercept !== undefined && Number.isFinite(c.yIntercept)) {
        const btn = el("button", {
          type: "button",
          className: "graph-feature-chip num-ltr",
          text: c.id + "(0)=" + formatNum(c.yIntercept, 4),
        });
        btn.addEventListener("click", () => {
          traceActive = true;
          traceX = 0;
          runTrace(0);
        });
        chips.push(btn);
      }
    }
    if (chips.length === 0) {
      featuresRow.replaceChildren(
        el("span", { className: "graph-table-undef", text: t("graph.featuresNone") })
      );
      return;
    }
    featuresRow.replaceChildren(...chips);
  }

  function renderTraceReadout() {
    if (!traceXEl || !traceReadoutEl) return;
    if (!traceActive || !lastTrace) {
      traceXEl.textContent = "x = " + formatNum(traceX, 5);
      traceReadoutEl.textContent = t("graph.traceIdle");
      return;
    }
    traceXEl.textContent = (plotType === "rect" ? "x = " : "t = ") + formatNum(lastTrace.x, 6);
    const items = [];
    for (const tv of lastTrace.values || []) {
      if (!tv.enabled || tv.error) continue;
      const swatch = el("span", {
        className: "graph-swatch graph-swatch-" + ((getColorIdxForId(tv.id) % 6) + 1),
        attrs: { "aria-hidden": "true" },
      });
      const yText = tv.y === null || tv.y === undefined ? "undef" : formatNum(tv.y, 6);
      const dyText =
        tv.dyDx === null || tv.dyDx === undefined ? "" : " · dy/dx=" + formatNum(tv.dyDx, 4);
      const snapText = tv.snap ? " [" + tv.snap.kind + " @ " + formatNum(tv.snap.x, 4) + "]" : "";
      items.push(
        el("span", { className: "graph-trace-item" }, [
          swatch,
          el("span", { text: plotType === "rect" ? tv.id + "(" + formatNum(lastTrace.x, 4) + ") = " + yText + dyText + snapText : tv.id + " (" + formatNum(tv.xCoordinate) + ", " + yText + ")" + dyText }),
        ])
      );
    }
    if (items.length === 0) {
      traceReadoutEl.textContent = t("graph.traceIdle");
    } else {
      traceReadoutEl.replaceChildren(...items);
    }
  }

  async function runTrace(x, y = null, fromParameter = false) {
    if (plotType !== "rect" && !fromParameter) {
      lastTrace = null;
      const near = [];
      for (const curve of lastSample?.curves || []) {
        let best = null;
        let distance = Infinity;
        for (const seg of curve.segments || []) {
          for (const pt of seg) {
            const dx = (pt[0] - x) / (view.xMax - view.xMin);
            const dy = y === null ? 0 : (pt[1] - y) / (view.yMax - view.yMin);
            const d = dx * dx + dy * dy;
            if (d < distance) { best = pt; distance = d; }
          }
        }
        if (best) near.push(curve.id + " (" + formatNum(best[0]) + ", " + formatNum(best[1]) + ")");
      }
      traceXEl.textContent = "x ≈ " + formatNum(x);
      traceReadoutEl.textContent = near.join(" · ");
      renderCanvas();
      return;
    }
    const seq = ++traceSeq;
    const res = await engineCall("graph.trace", {
      functions: toApiFunctions(),
      x,
      angleUnit,
      plotType,
      ...(plotType === "rect" ? { snapXRange: [view.xMin, view.xMax] } : {}),
    });
    if (seq !== traceSeq) return;
    if (res.ok === "true" && res.result) {
      lastTrace = res.result;
      if (plotType !== "rect") traceX = lastTrace.values.find(v => Number.isFinite(v.xCoordinate))?.xCoordinate ?? traceX;
      renderTraceReadout();
      renderCanvas();
    }
  }

  function scheduleTrace(x, y) {
    traceX = x;
    traceActive = true;
    renderCanvas();
    if (traceTimer) window.clearTimeout(traceTimer);
    traceTimer = window.setTimeout(() => {
      traceTimer = null;
      runTrace(traceX, y);
    }, TRACE_DEBOUNCE_MS);
  }

  function syncFunctionErrorDom() {
    if (!fnListEl) return;
    for (const slot of slots) {
      const row = fnListEl.querySelector('[data-fn-id="' + slot.id + '"]');
      if (!row) continue;
      const inp = row.querySelector(".graph-fn-input");
      const errBox = row.querySelector(".graph-fn-error");
      row.classList.toggle("has-error", Boolean(slot.error));
      if (inp) {
        if (slot.error) inp.setAttribute("aria-invalid", "true");
        else inp.removeAttribute("aria-invalid");
      }
      if (errBox) {
        if (slot.error) {
          const msg = slot.error.span
            ? t("graph.errorSpan", {
                start: slot.error.span.start + 1,
                end: Math.max(slot.error.span.end, slot.error.span.start + 1),
                message: slot.error.message,
              })
            : slot.error.message;
          errBox.textContent = msg;
          errBox.classList.remove("hidden");
        } else {
          errBox.textContent = "";
          errBox.classList.add("hidden");
        }
      }
    }
  }

  function renderFunctionList() {
    if (!fnListEl) return;
    const nodes = slots.map((slot, idx) => {
      const colorNum = (slot.colorIdx % 6) + 1;
      const toggle = el("input", {
        type: "checkbox",
        className: "graph-fn-toggle sr-only",
        attrs: { "aria-label": t("graph.toggleFunction") + " " + slot.id },
      });
      toggle.checked = Boolean(slot.enabled);
      toggle.addEventListener("change", () => {
        slot.enabled = toggle.checked;
        renderFunctionList();
        resampleAndTable(true);
      });

      const onPill = el(
        "label",
        { className: slot.enabled ? "graph-on-pill is-on" : "graph-on-pill" },
        [
          toggle,
          el("span", { className: "graph-on-pill-text", text: slot.enabled ? "ON" : "OFF" }),
        ]
      );

      const bar = el("span", {
        className: "graph-fn-bar graph-swatch-" + colorNum,
        attrs: { "aria-hidden": "true" },
      });

      const label = el("label", {
        className: "graph-fn-label num-ltr",
        htmlFor: "graphExpr-" + slot.id,
        text: slotPrettyPrefix(idx),
      });

      const input = el("input", {
        type: "text",
        id: "graphExpr-" + slot.id,
        className: "graph-fn-input num-ltr",
        value: slot.expression,
        attrs: {
          autocomplete: "off",
          spellcheck: "false",
          placeholder: t("graph.exprPlaceholder"),
        },
      });
      input.addEventListener("input", () => {
        slot.expression = input.value;
        renderFloatingLegend();
        if (exprTimer) window.clearTimeout(exprTimer);
        exprTimer = window.setTimeout(() => {
          exprTimer = null;
          resampleAndTable(true);
        }, EXPR_DEBOUNCE_MS);
      });
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          if (exprTimer) {
            window.clearTimeout(exprTimer);
            exprTimer = null;
          }
          saveCurrentPlot("manual");
        }
      });

      const removeBtn = el("button", {
        type: "button",
        className: "graph-fn-remove",
        text: "×",
        attrs: { "aria-label": t("graph.removeFunction") + " " + slot.id },
      });
      removeBtn.disabled = slots.length <= 1;
      removeBtn.addEventListener("click", () => {
        if (slots.length <= 1) return;
        slots = slots.filter((s) => s.id !== slot.id);
        renderFunctionList();
        resampleAndTable(true);
      });

      const errBox = el("div", {
        className: "graph-fn-error hidden",
        attrs: { role: "alert" },
      });

      const row = el(
        "div",
        {
          className: slot.enabled ? "graph-fn-row" : "graph-fn-row is-disabled",
          dataset: { fnId: slot.id },
        },
        [el("div", { className: "graph-fn-top" }, [bar, label, input, onPill, removeBtn]), errBox]
      );
      if (plotType === "parametric") {
        const field = el("input", {
          id: "graphXExpr-" + slot.id, type: "text", className: "num-ltr",
          value: slot.xExpression ?? "cos(t)", attrs: { autocomplete: "off", spellcheck: "false" },
        });
        field.addEventListener("input", () => {
          slot.xExpression = field.value;
          renderFloatingLegend();
          window.clearTimeout(exprTimer);
          exprTimer = window.setTimeout(() => resampleAndTable(true), EXPR_DEBOUNCE_MS);
        });
        row.append(el("label", { className: "graph-fn-param" }, [el("span", { text: "X(t) =" }), field]));
      }
      return row;
    });

    const selected = integralCurve.value;
    integralCurve.replaceChildren(...slots.filter((s) => s.enabled).map((s) => el("option", { value: s.id, text: s.id })));
    if (slots.some((s) => s.enabled && s.id === selected)) integralCurve.value = selected;
    fnListEl.replaceChildren(...nodes);
    fnListEl.dispatchEvent(new Event("graph-functions-change", { bubbles: true }));
    if (addFnBtn) addFnBtn.disabled = slots.length >= MAX_FUNCTIONS;
    syncFunctionErrorDom();
    renderFloatingLegend();
  }

  async function runSample() {
    const seq = ++sampleSeq;
    const rect = canvas?.getBoundingClientRect();
    const cssW = Math.round(rect?.width || 800);
    const pixelWidth = Math.max(240, Math.min(1400, cssW));

    const t0 = performance.now();
    const res = await engineCall("graph.sample", {
      functions: toApiFunctions(),
      xMin: view.xMin,
      xMax: view.xMax,
      yMin: view.yMin,
      yMax: view.yMax,
      pixelWidth,
      plotType,
      ...(plotType !== "rect" ? { parameterMin: parameterMin.valueAsNumber, parameterMax: parameterMax.valueAsNumber } : {}),
      ...(solveMode === "max" || solveMode === "min" ? { extrema: true } : {}),
      ...(solveMode === "integral" ? { integral: { id: integralCurve.value, a: byId("graphIntegralA").valueAsNumber, b: byId("graphIntegralB").valueAsNumber } } : {}),
      angleUnit,
    });
    const elapsed = performance.now() - t0;
    if (seq !== sampleSeq) return null;

    if (perfBadge) {
      perfBadge.textContent = elapsed.toFixed(1) + " ms";
    }
    if (res.ok === "true" && res.result) {
      lastSample = res.result;
      for (const slot of slots) {
        const match = res.result.curves.find((c) => c.id === slot.id);
        slot.error = match?.error || null;
      }
      syncFunctionErrorDom();
      renderFloatingLegend();
      renderFeaturesChips();
      renderSolution();
      renderCanvas();
      if (traceActive) {
        if (plotType !== "rect") runTrace(traceParameter, null, true);
        else runTrace(traceX);
      }
      return res.result;
    }
    lastSample = null;
    lastTrace = null;
    renderFloatingLegend();
    renderFeaturesChips();
    renderCanvas();
    solveResult.dataset.solvTitle = "G-SOLV";
    solveResult.textContent = t("sci.invalid");
    return null;
  }

  function scheduleSettleResample() {
    renderCanvas();
    syncBoundsInputs();
    if (resampleTimer) window.clearTimeout(resampleTimer);
    resampleTimer = window.setTimeout(() => {
      resampleTimer = null;
      runSample();
    }, SETTLE_RESAMPLE_MS);
  }

  let tableSeq = 0;
  function tableColumns(result) {
    const rectSlots = plotType === "rect" ? slots : curveSets.get("rect") || [];
    return result.columns.flatMap((col, idx) => {
      if (!col.enabled || !col.expression.trim() || col.error) return [];
      const y = "Y" + (idx + 1);
      const sub = SUBSCRIPTS[idx] || String(idx + 1);
      const colorNum = ((rectSlots[idx]?.colorIdx ?? idx) % 6) + 1;
      const fullLabel = y + "(x) = " + col.expression;
      return [
        {
          idx,
          series: "values",
          label: "y" + sub + "(x)",
          title: fullLabel,
          csvLabel: fullLabel,
          colorClass: "graph-col-c" + colorNum,
        },
        {
          idx,
          series: "derivatives",
          label: "d" + y + "/dx",
          title: "d" + y + "/dx (" + col.expression + ")",
          csvLabel: "d" + y + "/dx",
          colorClass: "graph-col-deriv",
        },
      ];
    });
  }
  async function runTable() {
    if (!tableHeadEl || !tableBodyEl) return;
    const seq = ++tableSeq;
    const [xStart,xEnd,xStep] = [tableStartInput,tableEndInput,tableStepInput].map(input => {
      const val = normalizeAsciiDigits(input?.value || "").trim();
      return val === "" ? NaN : Number(val);
    });
    const intervals = (xEnd - xStart) / xStep;
    const count = Math.floor(intervals + Number.EPSILON * Math.max(1,Math.abs(intervals)) * 4) + 1;
    lastTable = null;
    if (tableCopyCsvBtn) tableCopyCsvBtn.disabled = true;
    if (![xStart,xEnd,xStep].every(Number.isFinite) || xStep === 0 || intervals < 0 || !Number.isInteger(count) || count < 1 || count > 200) {
      tableHeadEl.replaceChildren();
      tableBodyEl.replaceChildren();
      if (tableErrorEl) {
        tableErrorEl.textContent = t("sci.tableRange");
        tableErrorEl.classList.remove("hidden");
      }
      return;
    }
    if (tableErrorEl) {
      tableErrorEl.textContent = "";
      tableErrorEl.classList.add("hidden");
    }

    const res = await engineCall("graph.table", {
      functions: (plotType === "rect" ? slots : curveSets.get("rect") || []).map(({ id,expression,enabled }) => ({id,expression,enabled})),
      xStart,
      xStep,
      count,
      angleUnit,
      derivatives:true,
    });
    if (seq !== tableSeq) return;
    if (res.ok !== "true" || !res.result) {
      tableHeadEl.replaceChildren();
      tableBodyEl.replaceChildren();
      if (tableErrorEl) {
        tableErrorEl.textContent = res.error?.message || t("sci.invalid");
        tableErrorEl.classList.remove("hidden");
      }
      return;
    }
    lastTable = res.result;

    const activeCols = tableColumns(res.result);

    if (activeCols.length === 0) {
      tableHeadEl.replaceChildren();
      tableBodyEl.replaceChildren(
        el("tr", {}, [
          el("td", { className: "graph-table-undef", text: t("graph.tableEmpty") }),
        ])
      );
      return;
    }

    const headerCells = [
      el("th", { attrs: { scope: "col" }, text: "x" }),
      ...activeCols.map(({ label, title, colorClass }) =>
        el("th", { className: colorClass, attrs: { scope: "col", title }, text: localizeDigits(label) })
      ),
    ];
    tableHeadEl.replaceChildren(el("tr", {}, headerCells));

    const bodyRows = res.result.rows.map((row) => {
      const cells = [
        el("td", { className: "num-ltr", text: localizeDigits(formatNum(row.x, 4)) }),
        ...activeCols.map(({ idx, series, colorClass }) => {
          const val = row[series]?.[idx];
          if (val === null || val === undefined || !Number.isFinite(val)) {
            return el("td", { className: "graph-table-undef " + colorClass, text: "—" });
          }
          return el("td", { className: "num-ltr " + colorClass, text: localizeDigits(formatNum(val, 4)) });
        }),
      ];
      return el("tr", { className: Math.abs(row.x) < 1e-12 ? "is-zero-row" : "" }, cells);
    });
    tableBodyEl.replaceChildren(...bodyRows);
    if (tableCopyCsvBtn) tableCopyCsvBtn.disabled = false;
  }

  function buildPlotHistoryPayload(mode = "graph") {
    const curves = mode === "table" && plotType !== "rect" ? curveSets.get("rect") || [] : slots;
    const active = curves.filter((s) => s.enabled && s.expression.trim().length > 0 && !s.error);
    if (active.length === 0) return null;
    const equations = active.map(s => mode === "table" ? s.id + "(x) = " + s.expression : legend(s));
    const exprText = equations.join("; ");
    const rootCount = (lastSample?.curves || []).reduce((acc, c) => acc + (c.roots?.length || 0), 0);
    const interCount = lastSample?.intersections?.length || 0;
    const resText = mode === "table" ? t("sci.table") + " · " + (lastTable?.rows.length || 0) :
      solveMode && solveResult.textContent ? solveResult.textContent :
      active.length +
      " curve" +
      (active.length === 1 ? "" : "s") +
      " · " +
      rootCount +
      " root" +
      (rootCount === 1 ? "" : "s") +
      " · " +
      interCount +
      " intersection" +
      (interCount === 1 ? "" : "s");
    const traceLines = [
      "Viewport: x in [" + formatTick(view.xMin) + ", " + formatTick(view.xMax) + "], y in [" + formatTick(view.yMin) + ", " + formatTick(view.yMax) + "] (" + angleUnit.toUpperCase() + ")",
      ...equations,
    ];
    if (lastSample?.intersections?.length) {
      traceLines.push(
        "Intersections: " +
          lastSample.intersections
            .slice(0, 6)
            .map((p) => "(" + formatNum(p.x, 4) + ", " + formatNum(p.y, 4) + ")")
            .join(", ")
      );
    }
    const curveInput = ({id,expression,xExpression,enabled,colorIdx}) =>
      ({id,expression,...(xExpression === undefined ? {} : {xExpression}),enabled,colorIdx});
    const inputs = {
      functions: slots.map(curveInput), plotType, view: {...view}, angleUnit,
      otherCurves: Object.fromEntries(Array.from(curveSets, ([kind, curves]) => [kind, curves.map(curveInput)]).filter(([kind]) => kind !== plotType)),
      parameterMin: parameterMin.value, parameterMax: parameterMax.value,
      table: {start:tableStartInput.value, end:tableEndInput.value, step:tableStepInput.value},
      solve: {mode:solveMode, index:solutionIndex, curve:integralCurve.value, a:byId("graphIntegralA").value, b:byId("graphIntegralB").value},
      trace: {active:traceActive, x:traceX, parameter:traceParameter},
    };
    if (mode === "table") traceLines.push("x = " + inputs.table.start + " … " + inputs.table.end + " (Δ " + inputs.table.step + ")");
    return {
      tool: "graphing",
      calculator: "graphing",
      expression: exprText,
      result: resText,
      inputs,
      instrumentState: {version:1, mode, settings:{...instrumentSettings(),angleUnit}, inputs, result:resText, steps:traceLines},
      ref: { traceLines },
      surface,
    };
  }

  async function saveCurrentPlot(savedBy = "manual", mode = "graph") {
    if (savedBy === "manual" && mode === "graph") {
      // A user can press Save before the edit debounce fires. Sample exactly
      // the visible curves before pairing their equations with G-Solv output.
      window.clearTimeout(exprTimer);
      window.clearTimeout(resampleTimer);
      if (!await runSample()) return;
      if (solutionIndex >= 0) stepExtremum(0);
      runTable();
    }
    const payload = buildPlotHistoryPayload(mode);
    if (!payload) return;
    if (savedBy === "auto") {
      scheduleAutoSave("graphing:graphing", payload);
    } else {
      await recordHistory({ ...payload, savedBy: "manual" });
    }
  }

  async function resampleAndTable(autoSave = false) {
    await runSample();
    await runTable();
    if (autoSave) {
      saveCurrentPlot("auto");
    }
  }

  function zoomBy(factor, cx = (view.xMin + view.xMax) / 2, cy = (view.yMin + view.yMax) / 2) {
    const xMin = cx + (view.xMin - cx) * factor;
    const xMax = cx + (view.xMax - cx) * factor;
    const yMin = cy + (view.yMin - cy) * factor;
    const yMax = cy + (view.yMax - cy) * factor;
    const xSpan = xMax - xMin;
    const ySpan = yMax - yMin;
    if (!Number.isFinite(xSpan) || !Number.isFinite(ySpan) || xSpan < 1e-6 || xSpan > 1e8 || ySpan < 1e-6 || ySpan > 1e8) {
      return;
    }
    view = { xMin, xMax, yMin, yMax };
    scheduleSettleResample();
  }

  function resetViewport() {
    view = { xMin: -10, xMax: 10, yMin: -10, yMax: 10 };
    syncBoundsInputs();
    runSample();
  }

  function applyPreset(preset) {
    plotType = "rect";
    solveMode = "";
    updatePlotControls();
    angleUnit = preset.angleUnit || "rad";
    syncAngleButtons();
    view = {
      xMin: preset.bounds[0],
      xMax: preset.bounds[1],
      yMin: preset.bounds[2],
      yMax: preset.bounds[3],
    };
    slots = preset.functions.map((f, idx) => ({
      id: "f" + (idx + 1),
      colorIdx: idx % 6,
      expression: f.expression,
      enabled: f.enabled !== false,
      error: null,
    }));
    nextSlotId = slots.length + 1;
    traceActive = false;
    lastTrace = null;
    syncBoundsInputs();
    renderFunctionList();
    renderTraceReadout();
    resampleAndTable(true);
  }

  function legend(slot) {
    if (plotType === "polar") return slot.id + ": r(θ) = " + slot.expression;
    if (plotType === "parametric") return slot.id + ": (X(t), Y(t)) = (" + (slot.xExpression ?? "cos(t)") + ", " + slot.expression + ")";
    return slot.id + "(x) = " + slot.expression.trim();
  }

  function buildSvgExport() {
    const w = 960;
    const h = 540;
    const pal = readGraphPalette();
    const xStep = niceStep(view.xMax - view.xMin, 10);
    const yStep = niceStep(view.yMax - view.yMin, 8);
    const svgNs = ["http", "://www.w3.org/2000/svg"].join("");
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="' + svgNs + '" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '">',
      '  <rect width="100%" height="100%" fill="' + xmlEscape(pal.bg) + '"/>',
    ];

    const firstX = Math.ceil(view.xMin / xStep) * xStep;
    for (let gx = firstX; gx <= view.xMax + xStep * 0.001; gx += xStep) {
      const [px] = worldToPx(gx, 0, w, h);
      lines.push(
        '  <line x1="' + px.toFixed(1) + '" y1="0" x2="' + px.toFixed(1) + '" y2="' + h + '" stroke="' + xmlEscape(pal.gridMajor) + '" stroke-width="1"/>'
      );
    }
    const firstY = Math.ceil(view.yMin / yStep) * yStep;
    for (let gy = firstY; gy <= view.yMax + yStep * 0.001; gy += yStep) {
      const [, py] = worldToPx(0, gy, w, h);
      lines.push(
        '  <line x1="0" y1="' + py.toFixed(1) + '" x2="' + w + '" y2="' + py.toFixed(1) + '" stroke="' + xmlEscape(pal.gridMajor) + '" stroke-width="1"/>'
      );
    }

    if (view.yMin <= 0 && view.yMax >= 0) {
      const [, py0] = worldToPx(0, 0, w, h);
      lines.push(
        '  <line x1="0" y1="' + py0.toFixed(1) + '" x2="' + w + '" y2="' + py0.toFixed(1) + '" stroke="' + xmlEscape(pal.axis) + '" stroke-width="1.5"/>'
      );
    }
    if (view.xMin <= 0 && view.xMax >= 0) {
      const [px0] = worldToPx(0, 0, w, h);
      lines.push(
        '  <line x1="' + px0.toFixed(1) + '" y1="0" x2="' + px0.toFixed(1) + '" y2="' + h + '" stroke="' + xmlEscape(pal.axis) + '" stroke-width="1.5"/>'
      );
    }

    const integral = lastSample?.curves.find(c => c.integral)?.integral;
    if (integral) {
      if (pal.highContrast) {
        lines.push('<defs><pattern id="integral" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0,9 L9,0" stroke="' + xmlEscape(pal.gold) + '"/></pattern></defs>');
      }
      for (const seg of integral.segments) {
        if (seg.length < 2) continue;
        const polygon = [[seg[0][0], 0], ...seg, [seg[seg.length - 1][0], 0]];
        const points = polygon.map(([x,y]) => worldToPx(x, y, w, h).map(n => n.toFixed(2)).join(",")).join(" ");
        lines.push('<polygon fill="' + xmlEscape(pal.highContrast ? "url(#integral)" : pal.shade) + '" points="' + points + '"/>');
      }
    }

    for (const curve of lastSample?.curves || []) {
      if (!curve.enabled || curve.error) continue;
      const color = pal.curves[getColorIdxForId(curve.id) % pal.curves.length];
      for (const seg of curve.segments || []) {
        if (seg.length < 2) continue;
        const pts = seg
          .map(([wx, wy]) => {
            const [px, py] = worldToPx(wx, wy, w, h);
            return px.toFixed(2) + "," + py.toFixed(2);
          })
          .join(" ");
        lines.push(
          '  <polyline fill="none" stroke="' + xmlEscape(color) + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="' + pts + '"/>'
        );
      }
    }

    // Legend watermark
    let ly = 22;
    for (const slot of slots) {
      if (!slot.enabled || !slot.expression.trim() || slot.error) continue;
      const color = pal.curves[slot.colorIdx % pal.curves.length];
      lines.push(
        '  <text x="16" y="' + ly + '" fill="' + xmlEscape(color) + '" font-family="monospace" font-size="13">' + xmlEscape(legend(slot)) + "</text>"
      );
      ly += 18;
    }

    lines.push("</svg>\n");
    return lines.join("\n");
  }

  function exportPng() {
    if (!canvas) return;
    renderCanvas();
    const stamp = new Date().toISOString().slice(0, 10);
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = el("a", {
          href: url,
          className: "sr-only",
          attrs: { download: "portable-calculator-graph-" + stamp + ".png" },
        });
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, "image/png");
    }
  }

  // Render presets in both toolbar & left notebook rail
  function renderPresets() {
    if (presetsBar) {
      const lbl = presetsBar.querySelector(".graph-presets-label");
      const btns = PRESETS.map((p) => {
        const b = el("button", {
          type: "button",
          className: "graph-preset-btn num-ltr",
          text: p.label,
          dataset: { graphPreset: p.id },
        });
        b.addEventListener("click", () => applyPreset(p));
        return b;
      });
      presetsBar.replaceChildren(...(lbl ? [lbl] : []), ...btns);
    }
    if (railPresetsList) {
      const railBtns = PRESETS.map((p) => {
        const b = el("button", {
          type: "button",
          className: "rail-preset-btn num-ltr",
          text: p.label,
          dataset: { graphPreset: p.id },
        });
        b.addEventListener("click", () => applyPreset(p));
        return b;
      });
      railPresetsList.replaceChildren(...railBtns);
    }
  }

  // Wire toolbar buttons
  byId("card-graph-plot").addEventListener("input", () => { sampleSeq++; });
  for (const btn of angleBtns) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.graphAngle || "rad";
      const turns = { rad: 2 * Math.PI, deg: 360, grad: 400 };
      if (plotType === "polar" && parameterMin.valueAsNumber === 0 && parameterMax.valueAsNumber === turns[angleUnit]) {
        parameterMax.value = String(turns[next]);
      }
      angleUnit = next;
      syncAngleButtons();
      resampleAndTable(false);
    });
  }

  byId("graphZoomInBtn")?.addEventListener("click", () => zoomBy(0.7));
  byId("graphZoomOutBtn")?.addEventListener("click", () => zoomBy(1 / 0.7));
  byId("graphResetViewBtn")?.addEventListener("click", resetViewport);
  byId("graphExportSvgBtn")?.addEventListener("click", () => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile("portable-calculator-graph-" + stamp + ".svg", buildSvgExport(), "image/svg+xml;charset=utf-8");
  });
  byId("graphExportPngBtn")?.addEventListener("click", exportPng);
  byId("graphSaveHistoryBtn")?.addEventListener("click", () => saveCurrentPlot("manual"));

  addFnBtn?.addEventListener("click", () => {
    if (slots.length >= MAX_FUNCTIONS) return;
    const usedColors = new Set(slots.map((s) => s.colorIdx));
    let colorIdx = 0;
    for (let i = 0; i < MAX_FUNCTIONS; i++) {
      if (!usedColors.has(i)) {
        colorIdx = i;
        break;
      }
    }
    const id = "f" + nextSlotId++;
    slots.push({ id, colorIdx, expression: "", enabled: true, error: null });
    renderFunctionList();
    byId("graphExpr-" + id)?.focus();
  });

  applyBoundsBtn?.addEventListener("click", () => {
    const xMin = Number(xMinInput?.value);
    const xMax = Number(xMaxInput?.value);
    const yMin = Number(yMinInput?.value);
    const yMax = Number(yMaxInput?.value);
    if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || !Number.isFinite(yMin) || !Number.isFinite(yMax) || xMin >= xMax || yMin >= yMax) {
      if (boundsErrorEl) {
        boundsErrorEl.textContent = t("graph.errorInvalidBounds");
        boundsErrorEl.classList.remove("hidden");
      }
      return;
    }
    if (boundsErrorEl) {
      boundsErrorEl.textContent = "";
      boundsErrorEl.classList.add("hidden");
    }
    view = { xMin, xMax, yMin, yMax };
    syncBoundsInputs();
    runSample();
  });

  tableUpdateBtn?.addEventListener("click", async () => {
    await runTable();
    if (lastTable && !tableCopyCsvBtn.disabled) await saveCurrentPlot("manual", "table");
  });
  tableCopyCsvBtn?.addEventListener("click", () => {
    if (!lastTable || !Array.isArray(lastTable.rows)) return;
    const activeCols = tableColumns(lastTable);
    if (activeCols.length === 0) return;
    const header = ["x", ...activeCols.map(({ csvLabel, label }) => csvLabel || label)];
    const lines = [escapeCsvRow(header)];
    for (const row of lastTable.rows) {
      lines.push(
        escapeCsvRow([
          String(row.x),
          ...activeCols.map(({idx,series}) => String(row[series]?.[idx] ?? "")),
        ])
      );
    }
    copyToClipboard(lines.join("\r\n") + "\r\n", tableCopyCsvBtn, t("graph.tableCopyCsv"), t("action.copied"));
  });

  // Canvas pointer pan, pinch zoom, wheel zoom, hover/click trace, and keyboard trace
  if (canvas) {
    canvas.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const [wx, wy] = pxToWorld(ev.clientX - rect.left, ev.clientY - rect.top, rect.width, rect.height);
        const factor = ev.deltaY > 0 ? 1.15 : 1 / 1.15;
        zoomBy(factor, wx, wy);
      },
      { passive: false }
    );

    canvas.addEventListener("pointerdown", (ev) => {
      canvas.setPointerCapture?.(ev.pointerId);
      activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const rect = canvas.getBoundingClientRect();
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
        pinchStart = {
          dist: Math.max(10, dist),
          view: { ...view },
          center: pxToWorld(midX, midY, rect.width, rect.height),
        };
        isDragging = false;
        return;
      }

      isDragging = true;
      dragStart = {
        clientX: ev.clientX,
        clientY: ev.clientY,
        moved: false,
        view: { ...view },
      };
    });

    canvas.addEventListener("pointermove", (ev) => {
      if (activePointers.has(ev.pointerId)) {
        activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      }
      const rect = canvas.getBoundingClientRect();
      if (activePointers.size === 2 && pinchStart) {
        const pts = [...activePointers.values()];
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const scale = pinchStart.dist / dist;
        const [cx, cy] = pinchStart.center;
        view = {
          xMin: cx + (pinchStart.view.xMin - cx) * scale,
          xMax: cx + (pinchStart.view.xMax - cx) * scale,
          yMin: cy + (pinchStart.view.yMin - cy) * scale,
          yMax: cy + (pinchStart.view.yMax - cy) * scale,
        };
        scheduleSettleResample();
        return;
      }

      if (isDragging && dragStart) {
        const dxPx = ev.clientX - dragStart.clientX;
        const dyPx = ev.clientY - dragStart.clientY;
        if (Math.hypot(dxPx, dyPx) > 3) {
          dragStart.moved = true;
        }
        if (dragStart.moved) {
          const dxWorld = (dxPx / Math.max(1, rect.width)) * (dragStart.view.xMax - dragStart.view.xMin);
          const dyWorld = (dyPx / Math.max(1, rect.height)) * (dragStart.view.yMax - dragStart.view.yMin);
          view = {
            xMin: dragStart.view.xMin - dxWorld,
            xMax: dragStart.view.xMax - dxWorld,
            yMin: dragStart.view.yMin + dyWorld,
            yMax: dragStart.view.yMax + dyWorld,
          };
          scheduleSettleResample();
          return;
        }
      }

      if (ev.pointerType === "mouse") {
        const [wx, wy] = pxToWorld(ev.clientX - rect.left, ev.clientY - rect.top, rect.width, rect.height);
        scheduleTrace(wx, wy);
      }
    });

    const endPointer = (ev) => {
      activePointers.delete(ev.pointerId);
      if (activePointers.size < 2) {
        pinchStart = null;
      }
      if (isDragging && dragStart && !dragStart.moved) {
        const rect = canvas.getBoundingClientRect();
        const [wx, wy] = pxToWorld(ev.clientX - rect.left, ev.clientY - rect.top, rect.width, rect.height);
        traceActive = true;
        traceX = wx;
        runTrace(wx, wy);
      }
      isDragging = false;
      dragStart = null;
    };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);

    canvas.addEventListener("keydown", (ev) => {
      if (["ArrowLeft","ArrowRight"].includes(ev.key) && stepExtremum(ev.key === "ArrowLeft" ? -1 : 1)) {
        ev.preventDefault();
        return;
      }
      if (plotType !== "rect" && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
        ev.preventDefault();
        const a = parameterMin.valueAsNumber, b = parameterMax.valueAsNumber;
        const delta = (b - a) / (ev.shiftKey ? 240 : 60);
        traceActive = true;
        traceParameter = Math.max(a, Math.min(b, traceParameter + (ev.key === "ArrowLeft" ? -delta : delta)));
        runTrace(traceParameter, null, true);
        return;
      }
      const span = view.xMax - view.xMin;
      const step = span / (ev.shiftKey ? 240 : 60);
      if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        const nextX = traceActive ? traceX - step : (view.xMin + view.xMax) / 2 - step;
        traceActive = true;
        traceX = Math.max(view.xMin, Math.min(view.xMax, nextX));
        runTrace(traceX);
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        const nextX = traceActive ? traceX + step : (view.xMin + view.xMax) / 2 + step;
        traceActive = true;
        traceX = Math.max(view.xMin, Math.min(view.xMax, nextX));
        runTrace(traceX);
      } else if (ev.key === "+" || ev.key === "=") {
        ev.preventDefault();
        zoomBy(0.75);
      } else if (ev.key === "-") {
        ev.preventDefault();
        zoomBy(1 / 0.75);
      } else if (ev.key === "0") {
        ev.preventDefault();
        resetViewport();
      }
    });
  }

  let pendingCanvasFrame = 0;
  function scheduleCanvasFrame() {
    if (pendingCanvasFrame) return;
    pendingCanvasFrame = requestAnimationFrame(() => {
      pendingCanvasFrame = 0;
      renderCanvas();
    });
  }
  let displayRatio = window.devicePixelRatio;
  window.addEventListener("resize", () => {
    if (typeof ResizeObserver === "function" && displayRatio === window.devicePixelRatio) return;
    displayRatio = window.devicePixelRatio;
    scheduleCanvasFrame();
  });
  if (canvas && typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(scheduleCanvasFrame);
    ro.observe(canvas);
  }

  if (typeof MutationObserver === "function") {
    const mo = new MutationObserver(scheduleCanvasFrame);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-contrast", "data-theme"] });
  }

  // Initial setup
  renderPresets();
  syncAngleButtons();
  syncBoundsInputs();
  renderFunctionList();
  renderTraceReadout();

  return {
    getPresets: () => PRESETS.map((p) => ({ id: p.id, label: p.label })),
    applyPresetById(id) {
      const preset = PRESETS.find((p) => p.id === id);
      if (!preset) return false;
      applyPreset(preset);
      return true;
    },
    moveCursor(direction) {
      canvas.focus();
      if (direction === "OK") { runSample(); return; }
      canvas.dispatchEvent(new KeyboardEvent("keydown", {key:"Arrow" + direction, bubbles:true, cancelable:true}));
    },
    onActivated: () => {
      renderCanvas();
      resampleAndTable(false);
    },
    onLocaleChanged: () => {
      renderFunctionList();
      renderFeaturesChips();
      renderSolution();
      renderTraceReadout();
    },
    clearAll: () => {
      plotType = "rect";
      solveMode = "";
      curveSets.clear();
      updatePlotControls();
      angleUnit = "rad";
      view = { xMin: -10, xMax: 10, yMin: -6, yMax: 6 };
      slots = [
        { id: "f1", colorIdx: 0, expression: "sin(x)", enabled: true, error: null },
        { id: "f2", colorIdx: 1, expression: "x^2 / 4 - 2", enabled: true, error: null },
      ];
      nextSlotId = 3;
      traceActive = false;
      lastTrace = null;
      syncAngleButtons();
      syncBoundsInputs();
      renderFunctionList();
      renderTraceReadout();
      resampleAndTable(false);
    },
    restoreEntry: async (entry) => {
      const snap = historySnapshot(entry);
      const inp = snap?.inputs || entry?.inputs;
      if (inp && Array.isArray(inp.functions) && inp.functions.length > 0) {
        if (exprTimer) window.clearTimeout(exprTimer);
        if (resampleTimer) window.clearTimeout(resampleTimer);
        restoreInstrumentMode(snap?.mode === "table" ? "table" : "graph", snap?.settings);
        plotType = ["polar", "parametric"].includes(inp.plotType) ? inp.plotType : "rect";
        parameterMin.value = inp.parameterMin ?? "0";
        parameterMax.value = inp.parameterMax ?? "6.283185307179586";
        solveMode = ["max","min","root","intercept","integral","intersect"].includes(inp.solve?.mode) ? inp.solve.mode : "";
        solutionIndex = Number.isInteger(inp.solve?.index) ? inp.solve.index : -1;
        tableStartInput.value = inp.table?.start ?? "-5";
        tableEndInput.value = inp.table?.end ?? "5";
        tableStepInput.value = inp.table?.step ?? "1";
        byId("graphIntegralA").value = inp.solve?.a ?? "0";
        byId("graphIntegralB").value = inp.solve?.b ?? "1";
        updatePlotControls();
        const restoreCurves = curves => curves.slice(0, MAX_FUNCTIONS).map((f, idx) => ({
          id: /^f\d{1,9}$/.test(f?.id) ? f.id : "f" + (idx + 1),
          colorIdx: Number.isInteger(f?.colorIdx) && f.colorIdx >= 0 ? f.colorIdx % 6 : idx % 6,
          expression: typeof f?.expression === "string" ? f.expression : "",
          xExpression: typeof f?.xExpression === "string" ? f.xExpression : "cos(t)",
          enabled: f?.enabled !== false,
          error: null,
        }));
        curveSets.clear();
        for (const kind of ["rect","polar","parametric"])
          if (Array.isArray(inp.otherCurves?.[kind])) curveSets.set(kind, restoreCurves(inp.otherCurves[kind]));
        slots = restoreCurves(inp.functions);
        const allSlots = [...slots, ...Array.from(curveSets.values()).flat()];
        nextSlotId = Math.max(0, ...allSlots.map((slot) => Number(/^f(\d+)$/.exec(slot.id)?.[1]) || 0)) + 1;
        if (inp.view && ["xMin","xMax","yMin","yMax"].every(k => Number.isFinite(inp.view[k])) &&
          inp.view.xMin < inp.view.xMax && inp.view.yMin < inp.view.yMax) {
          const {xMin,xMax,yMin,yMax} = inp.view;
          view = {xMin,xMax,yMin,yMax};
        }
        if (["deg","rad","grad"].includes(inp.angleUnit)) angleUnit = inp.angleUnit;
        syncAngleButtons();
        syncBoundsInputs();
        renderFunctionList();
        if (inp.solve?.curve) integralCurve.value = inp.solve.curve;
        traceActive = inp.trace?.active === true;
        traceX = Number.isFinite(inp.trace?.x) ? inp.trace.x : 0;
        traceParameter = Number.isFinite(inp.trace?.parameter) ? inp.trace.parameter : 0;
        lastTrace = null;
        renderTraceReadout();
        await resampleAndTable(false);
        if (solutionIndex >= 0) stepExtremum(0);
      }
      return snap?.mode === "table" ? "card-graph-table" : "card-graph-plot";
    },
  };
}

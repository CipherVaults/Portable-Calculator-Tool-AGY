import { el } from "../dom.js";
import { t, localizeDigits } from "../i18n.js";
import { escapeCsvRow } from "../storage-core.js";
import { readGraphPalette } from "./graphing.js";

// Parse CSV in one pass. Limits match the worksheet engine and preserve quoted
// commas, line breaks and doubled quotes. A malformed import never edits cells.
export function worksheetCsvCells(csv) {
  if (csv.length > 1024 * 1024) throw Error(t("sci.invalid"));
  const cells = [];
  let row = 1,
    column = 0,
    raw = "",
    quoted = false,
    closed = false;
  function finish() {
    if (row > 999 || column >= 26 || raw.length > 1024) throw Error(t("sci.invalid"));
    if (raw) cells.push({ address: String.fromCharCode(65 + column) + row, source: raw });
    if (cells.length > 2048) throw Error(t("sci.invalid"));
    column++;
    raw = "";
    closed = false;
  }
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c !== '"') raw += c;
      else if (csv[i + 1] === '"') {
        raw += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ",") finish();
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && csv[i + 1] === "\n") i++;
      finish();
      row++;
      column = 0;
    } else if (c === '"' && !raw && !closed) quoted = true;
    else if (closed || c === '"') throw Error(t("sci.invalid"));
    else raw += c;
  }
  if (quoted) throw Error(t("sci.invalid"));
  if (raw || closed || column) finish();
  return cells;
}

export function worksheetCsvText(cells) {
  if (!cells.length) return "";
  const values = new Map(cells.map((c) => [c.address, c.error ? "#" + c.error : c.value]));
  const rows = Math.max(...cells.map((c) => Number(c.address.slice(1))));
  const cols = Math.max(...cells.map((c) => c.address.charCodeAt(0) - 64));
  return Array.from({ length: rows }, (_, r) => {
    const row = Array.from({ length: cols }, (_, c) => {
      const v = values.get(String.fromCharCode(65 + c) + (r + 1));
      // Numeric exports remain numeric, including negatives. Text cells always
      // pass through the shared spreadsheet formula-injection guard.
      return typeof v === "string" && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v) ? v : escapeCsvRow([v]);
    });
    return row.join(",");
  }).join("\r\n");
}
export function worksheetRangePoints(cells, range) {
  const match = /^([A-Z])([1-9]\d{0,2}):([A-Z])([1-9]\d{0,2})$/i.exec(range.trim());
  if (!match) throw Error(t("sci.invalid"));
  const [first, last] = [match[1], match[3]].map((c) => c.toUpperCase().charCodeAt(0)).sort((a, b) => a - b);
  if (last - first > 1) throw Error(t("sci.invalid"));
  const [lo, hi] = [Number(match[2]), Number(match[4])].sort((a, b) => a - b);
  const vals = new Map(
    cells
      .filter(
        (c) =>
          !c.error &&
          c.value !== null &&
          typeof c.value !== "boolean" &&
          c.value !== "" &&
          Number.isFinite(Number(c.value)),
      )
      .map((c) => [c.address, Number(c.value)]),
  );
  const points = [];
  for (let i = lo; i <= hi; i++) {
    const y = vals.get(String.fromCharCode(last) + i);
    const x = first === last ? i : vals.get(String.fromCharCode(first) + i);
    if (x !== undefined && y !== undefined) points.push([x, y]);
  }
  if (!points.length) throw Error(t("sci.invalid"));
  return points;
}

export function worksheetPlot(series, title) {
  const canvas = el("canvas", { className: "worksheet-chart", attrs: { role: "img", "aria-label": title } });
  canvas.width = 640;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const all = series.flat().filter((p) => p.every(Number.isFinite));
  if (!ctx || !all.length) return canvas;
  const xs = all.map((p) => p[0]),
    ys = all.map((p) => p[1]);
  const xmin = Math.min(...xs),
    xmax = Math.max(...xs),
    ymin = Math.min(...ys),
    ymax = Math.max(...ys);
  const px = (x) => 32 + ((x - xmin) / (xmax - xmin || 1)) * 576,
    py = (y) => 225 - ((y - ymin) / (ymax - ymin || 1)) * 198;
  const palette = readGraphPalette();
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, 640, 256);
  ctx.strokeStyle = palette.gridMajor;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = 27 + i * 49.5;
    ctx.beginPath();
    ctx.moveTo(32, y);
    ctx.lineTo(608, y);
    ctx.stroke();
  }
  ctx.font = "15px " + palette.fontMono;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(localizeDigits(String(Number(ymax.toPrecision(4)))), 1, 18);
  ctx.fillText(localizeDigits(String(Number(xmin.toPrecision(4)))), 32, 249);
  ctx.textAlign = "right";
  ctx.fillText(localizeDigits(String(Number(xmax.toPrecision(4)))), 608, 249);
  series.forEach((points, i) => {
    ctx.beginPath();
    ctx.strokeStyle = palette.curves[i % palette.curves.length];
    ctx.lineWidth = 3;
    let start = true;
    for (const [x, y] of points) {
      if (![x, y].every(Number.isFinite)) {
        start = true;
        continue;
      }
      if (start) ctx.moveTo(px(x), py(y));
      else ctx.lineTo(px(x), py(y));
      start = false;
    }
    ctx.stroke();
    if (points.length === 1) {
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(px(points[0][0]), py(points[0][1]), 3, 0, 2 * Math.PI);
      ctx.fill();
    }
  });
  return canvas;
}

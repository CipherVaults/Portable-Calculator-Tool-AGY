import { el } from "../dom.js";
import { t, localizeDigits } from "../i18n.js";
import { escapeCsvRow } from "../storage-core.js";
import { readGraphPalette } from "./graphing.js";

// Parse CSV in one pass. Limits match the worksheet engine and preserve quoted
// commas, line breaks and doubled quotes. A malformed import never edits cells.
export function worksheetCsvCells(csv, formula = false) {
  if (csv.length > 1024 * 1024) throw Error(t("sci.invalid"));
  const encoder = new TextEncoder();
  const cells = [];
  let row = 1,
    column = 0,
    raw = "",
    quoted = false,
    closed = false;
  function finish() {
    // The apostrophe added by source export belongs to the CSV, not the cell.
    // Apply the engine's UTF-8 limit only after undoing that one escape.
    if (formula && /^'['=+\-@\t\r]/.test(raw)) raw = raw.slice(1);
    if (row > 999 || column >= 26 || raw.length > 1024 || (raw && encoder.encode(raw).length > 1024))
      throw Error(t("sci.invalid"));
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

export function worksheetCsvText(cells, options = null) {
  const heading = options ? escapeCsvRow(["PCT-Worksheet", "1", options.angleUnit, options.mode]) + "\r\n" : "";
  if (!cells.length) return heading;
  const values = new Map(cells.map((c) => [c.address, options?.mode === "formula" ? c.source : c.error ? "#" + c.error : c.value]));
  const rows = Math.max(...cells.map((c) => Number(c.address.slice(1))));
  const cols = Math.max(...cells.map((c) => c.address.charCodeAt(0) - 64));
  const body = Array.from({ length: rows }, (_, r) => {
    const row = Array.from({ length: cols }, (_, c) => {
      const v = values.get(String.fromCharCode(65 + c) + (r + 1));
      if (options?.mode === "formula" && typeof v === "string" && v.startsWith("'"))
        return escapeCsvRow(["'" + v]);
      // Numeric exports remain numeric, including negatives. Text cells always
      // pass through the shared spreadsheet formula-injection guard.
      return typeof v === "string" && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v) ? v : escapeCsvRow([v]);
    });
    return row.join(",");
  }).join("\r\n");
  return heading + body;
}
export function worksheetReadCsv(csv, angleUnit) {
  const header = /^PCT-Worksheet,1,(deg|rad|grad),(formula|value)\r?\n/.exec(csv);
  const cells = worksheetCsvCells(header ? csv.slice(header[0].length) : csv, header?.[2] === "formula");
  return { cells, angleUnit: header?.[1] ?? angleUnit };
}
// Distinguish a well-formed cell beyond the grid from malformed input. The
// separate area, byte and dependency budgets are not address errors.
export function worksheetAddressMessage(value) {
  const cells = value.trim().toUpperCase().split(":").map(cell => /^([A-Z]+)(\d+)$/.exec(cell));
  if (cells.length <= 2 && cells.every(Boolean) &&
      cells.some(([, col, row]) => col.length > 1 || Number(row) < 1 || Number(row) > 999))
    return t("lcd.sheetAddressLimit");
  return t("sci.invalid");
}
export function worksheetBounds(range, maxArea = 2048) {
  const match = /^([A-Z])([1-9]\d{0,2})(?::([A-Z])([1-9]\d{0,2}))?$/.exec(range.trim().toUpperCase());
  if (!match) throw Error(worksheetAddressMessage(range));
  const c0 = match[1].charCodeAt(0) - 65, c1 = (match[3] ?? match[1]).charCodeAt(0) - 65;
  const r0 = Number(match[2]), r1 = Number(match[4] ?? match[2]);
  if ((1 + Math.abs(c1 - c0)) * (1 + Math.abs(r1 - r0)) > maxArea) throw Error(t("sci.invalid"));
  return { col: Math.min(c0, c1), row: Math.min(r0, r1), width: 1 + Math.abs(c1 - c0), height: 1 + Math.abs(r1 - r0) };
}
export function worksheetAddress(col, row) {
  if (col < 0 || col > 25 || row < 1 || row > 999) throw Error(t("lcd.sheetAddressLimit"));
  return String.fromCharCode(65 + col) + row;
}
export function worksheetWalk(rect, visit) {
  for (let r = 0; r < rect.height; r++) {
    for (let c = 0; c < rect.width; c++) visit(worksheetAddress(rect.col + c, rect.row + r), c, r);
  }
}
// Map only tagged addresses. Rust has already sorted the decimal values,
// including ties and blanks, and a sparse sort can span the entire grid.
export function worksheetSortedTags(tags, range, sortedFrom) {
  if (!tags.size) return tags;
  const rect = worksheetBounds(range.replaceAll("$", ""), 26 * 999);
  const horizontal = rect.height === 1;
  const size = horizontal ? rect.width : rect.height;
  if (!Array.isArray(sortedFrom) || sortedFrom.length !== size) throw Error(t("sci.invalid"));
  const destination = new Map();
  for (const [to, from] of sortedFrom.entries()) {
    if (!Number.isInteger(from) || from < 0 || from >= size || destination.has(from)) throw Error(t("sci.invalid"));
    destination.set(from, to);
  }
  const next = new Map();
  for (const [address, tag] of tags) {
    const { col, row } = worksheetBounds(address);
    const c = col - rect.col, r = row - rect.row;
    if (c < 0 || c >= rect.width || r < 0 || r >= rect.height) next.set(address, tag);
    else if (horizontal) next.set(worksheetAddress(rect.col + destination.get(c), row), tag);
    else next.set(worksheetAddress(col, rect.row + destination.get(r)), tag);
  }
  return next;
}
export function worksheetRewrite(source, move) {
  if (!source.startsWith("=")) return source;
  // Read the formula as the engine does. In =2A1 the 2 is a number and A1 a
  // cell, while =2E1 is the number 20.
  return source.replace(/[\d.]+(?:e[+−-]?\d+)?|[a-z_$][\w$]*/gi, (token, at) => {
    const [, fixedC, column, fixedR, row] = /^(\$?)([a-z])(\$?)([1-9]\d{0,2})$/i.exec(token) ?? [];
    if (!column) return token;
    const shifted = move(column.toUpperCase().charCodeAt(0) - 65, Number(row), Boolean(fixedC), Boolean(fixedR));
    if (!shifted) return "#REF!";
    const address = worksheetAddress(...shifted);
    const reference = fixedC + address[0] + fixedR + address.slice(1);
    // After a number, a cell that moves into column E would read as a power of
    // ten: =2D2 must not become =2E2, which is 200.
    return /^E\d/.test(reference) && /[\d.]/.test(source[at - 1]) ? "(" + reference + ")" : reference;
  });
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

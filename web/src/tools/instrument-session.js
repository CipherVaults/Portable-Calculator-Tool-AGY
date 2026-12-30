import { matrixDraftKey, matrixOperandNames, withinKeptLimits } from "./matrix-kept.js";
import { SCI_OPERATIONS } from "./instrument-directory.js";
import { acceptsRectangle, operandSize } from "./matrix-shape.js";
import { validFunctionRecall, validGraphInputs } from "./function-recall.js";
import { validPlotOptions } from "./plot-preferences.js";
import { normalizeLocale, t } from "../i18n.js";
import { DISTRIBUTION_NAMES, isDistributionValue } from "./distribution-data.js";
import { savedRounding } from "./display-rounding.js";
import { isCatalogHistory } from "./catalog-history.js";

/* One local document per named instrument. Store only plain, bounded data,
   preserve envelopes from newer implementations verbatim, and expose explicit
   observable persistence state (saved | saving | unsaved | quota-error | conflict | read-only). */
export const INSTRUMENT_SESSION_LIMIT = 1024 * 1024;
const INSTRUMENT_FORM_LIMIT = 4096;
const instrumentSessionApps = new Set([
  "database",
  "financial",
  "probsim",
  "graph3d",
  "geometry",
  "calculate",
  "graph",
  "dynamic",
  "conic",
  "projected",
  "stat",
  "distribution",
  "equation",
  "sheet",
  "recursion",
  "inequality",
  "matrix",
  "complex",
  "base",
  "calculus",
]);
const numberDraftApps = new Set([
  "distribution", "equation", "calculus", "complex", "stat", "matrix", "financial", "sheet", "recursion", "inequality", "graph3d", "probsim",
]);
const instrumentSessionOwn = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const instrumentSessionText = (v, max = INSTRUMENT_FORM_LIMIT) => typeof v === "string" && v.length <= max;
const instrumentDecimalPart = "(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
const instrumentNumberPattern = new RegExp(
  "^(?:[+-]?" +
    instrumentDecimalPart +
    "|(?:[+-]?" +
    instrumentDecimalPart +
    "[+-]|[+-]?)(?:" +
    instrumentDecimalPart +
    ")?i)$",
);
const instrumentSessionNumber = (v) => instrumentSessionText(v, 192) && instrumentNumberPattern.test(v);
function instrumentNumberLocales(data) {
  return instrumentSessionOwn(data.fields) && instrumentSessionOwn(data.numberLocales) &&
    Object.entries(data.numberLocales).every(([name, locale]) =>
      Object.hasOwn(data.fields, name) && typeof locale === "string" && normalizeLocale(locale) === locale);
}
function instrumentSessionFields(fields, limit = 160) {
  if (!instrumentSessionOwn(fields) || Object.keys(fields).length > limit) return false;
  return Object.entries(fields).every(
    ([k, v]) =>
      /^[a-zA-Z0-9_-]{1,48}$/.test(k) &&
      !["__proto__", "constructor", "prototype"].includes(k) &&
      instrumentSessionText(v),
  );
}
// Hidden matrix and vector cells are editable text. They can contain a
// partial expression and must never be interpreted as committed registers.
function instrumentOperandDrafts(drafts) {
  if (!instrumentSessionOwn(drafts) || Object.keys(drafts).length > 64) return false;
  return Object.entries(drafts).every(([key, draft]) => {
    const shape = /^(square|vector):([1-9]|1[0-6])(:complex)?$/.exec(key);
    const rect = /^rectangle:([1-9]|1[0-6])x([1-9]|1[0-6])(:complex)?$/.exec(key);
    if ((!shape && !rect) || (rect && rect[1] === rect[2]) || !instrumentSessionOwn(draft) ||
        !Object.keys(draft).every(k => ["fields", "numberLocales", "selected"].includes(k)) ||
        !instrumentSessionFields(draft.fields, 512) || !instrumentNumberLocales(draft) ||
        (draft.selected !== undefined && (!(shape ?? rect)[3] || draft.selected !== true))) return false;
    const vector = shape?.[1] === "vector";
    const rows = vector ? 1 : Number(rect?.[1] ?? shape[2]), cols = Number((shape ?? rect)[2]);
    return Object.keys(draft.fields).every(name => {
      const parts = /^([ABuv])(?:(\d)(\d)|(\d|1[0-5])_(\d|1[0-5]))$/.exec(name);
      if (!parts || !(vector ? "uv" : "AB").includes(parts[1])) return false;
      const row = Number(parts[2] ?? parts[4]), col = Number(parts[3] ?? parts[5]);
      return (row >= 10 || col >= 10) === name.includes("_") && row < rows && col < cols;
    });
  });
}
function instrumentMatrixShapes(state) {
  const side = v => typeof v === "string" && /^(?:[1-9]|1[0-6])$/.test(v);
  if (!instrumentSessionOwn(state) || !side(state.square) || !instrumentSessionOwn(state.views) ||
      !Object.keys(state).every(k => ["square", "views"].includes(k))) return false;
  return Object.entries(state.views).every(([op, view]) => {
    if (!acceptsRectangle(op) || !instrumentSessionOwn(view) ||
        !Object.keys(view).every(k => ["fields", "numberLocales"].includes(k)) ||
        !instrumentSessionFields(view.fields, 518) || !instrumentNumberLocales(view)) return false;
    const f = view.fields, pair = ["add", "sub", "mul", "augment"].includes(op);
    const extra = op === "mul" || op === "augment";
    if (!side(f.rows) || !side(f.cols) || (extra ? !side(f.colsB) : f.colsB !== undefined)) return false;
    const shape = { rows: Number(f.rows), cols: Number(f.cols), colsB: Number(f.colsB) };
    // Each grid is bounded above. A legacy [A | B] may still be wider
    // than 16 in total after the first edit. Keep that unfinished draft
    // while the menus and engine continue to limit the result to 16.
    return Object.keys(f).every(name => {
      if (["rows", "cols", "colsB"].includes(name)) return true;
      if (name === "scalar") return ["scale", "rowScale", "rowAdd"].includes(op);
      if (name === "rowA") return ["rowSwap", "rowScale", "rowAdd"].includes(op);
      if (name === "rowB") return ["rowSwap", "rowAdd"].includes(op);
      const parts = /^([AB])(?:(\d)(\d)|(\d|1[0-5])_(\d|1[0-5]))$/.exec(name);
      if (!parts || (!pair && parts[1] === "B")) return false;
      const [rows, cols] = operandSize(op, parts[1], shape);
      const row = Number(parts[2] ?? parts[4]), col = Number(parts[3] ?? parts[5]);
      return (row >= 10 || col >= 10) === name.includes("_") && (row >= rows || col >= cols);
    });
  });
}

// Waiting problems are standalone editor snapshots. Never admit nested
// queues or a replacement register bank through a saved editing shortcut.
function instrumentKeptProblems(entries, controlsOnly = false) {
  if (!Array.isArray(entries) || (controlsOnly ? entries.length > SCI_OPERATIONS.matrix.length * 16 : !withinKeptLimits(entries))) return false;
  const seen = new Set();
  const side = value => typeof value === "string" && /^(?:[1-9]|1[0-6])$/.test(value);
  return entries.every(entry => {
    if (!instrumentSessionOwn(entry) ||
        !Object.keys(entry).every(k => ["op", "size", "fields", "numberLocales", "matrixShapes"].includes(k)) ||
        !SCI_OPERATIONS.matrix.some(([op]) => op === entry.op) ||
        !instrumentSessionFields(entry.fields, 530) || !instrumentNumberLocales(entry)) return false;
    const { op, size, fields: f, matrixShapes } = entry;
    const rect = acceptsRectangle(op), operands = matrixOperandNames(op), vector = operands.includes("u");
    const dimensions = rect || op === "rref", ownB = ["mul", "augment"].includes(op);
    if (controlsOnly) {
      if (op === "rref" || matrixShapes !== undefined || seen.has(matrixDraftKey(entry))) return false;
      seen.add(matrixDraftKey(entry));
    }
    if (!side(size) && !(rect && size === "")) return false;
    if (op === "cross" && !["2", "3"].includes(size)) return false;
    if (dimensions && (!side(f.rows) || !side(f.cols))) return false;
    if (ownB && !side(f.colsB)) return false;
    if (Object.hasOwn(f, "rowText") !== Object.hasOwn(f, "rowSyntax")) return false;
    if (matrixShapes !== undefined) {
      if (!rect || !instrumentMatrixShapes(matrixShapes)) return false;
      for (const [name, view] of Object.entries(matrixShapes.views)) {
        if (op !== name || ["rows", "cols", "colsB"].some(k => f[k] !== view.fields[k])) return false;
      }
    }
    const shape = { rows: Number(f.rows), cols: Number(f.cols), colsB: Number(f.colsB) };
    return Object.keys(f).every(key => {
      const cell = /^([ABuv])(?:(\d)(\d)|(\d|1[0-5])_(\d|1[0-5]))$/.exec(key);
      if (!cell) {
        if (key === "matrixMode") return (!vector || ["vAdd", "vSub", "vScale"].includes(op)) &&
          ["real", "complex"].includes(f.matrixMode);
        if (key === "rows" || key === "cols") return dimensions;
        if (key === "colsB") return ownB;
        if (key === "rowText" || key === "rowSyntax") return op === "rref" && ["point", "comma", "csv"].includes(f.rowSyntax);
        if (key === "rowA") return ["rowSwap", "rowScale", "rowAdd"].includes(op);
        if (key === "rowB") return ["rowSwap", "rowAdd"].includes(op);
        if (key === "scalar") return ["scale", "vScale", "rowScale", "rowAdd"].includes(op);
        if (key === "exponent") return op === "pow";
        if (controlsOnly) return false;
        if (key === "operand") return f.operand.length === 1 && operands.includes(f.operand);
        if (key === "column") return !vector;
        if (key === "register") return /^(?:[A-Z]|Ans)$/.test(f.register);
        return key === "list" && /^(?:[1-9]|1\d|2[0-6])$/.test(f.list);
      }
      if (controlsOnly || !operands.includes(cell[1])) return false;
      const [rows, cols] = rect || op === "rref" ? operandSize(op, cell[1], shape) : [vector ? 1 : Number(size), Number(size)];
      const row = Number(cell[2] ?? cell[4]), col = Number(cell[3] ?? cell[5]);
      return row < rows && col < cols && (row >= 10 || col >= 10) === key.includes("_");
    });
  });
}

const instrumentScalarNames = new Set(["Xbar", "R2", "FResult", "RResult", "SimResult", "PlyResult"]);
function instrumentBindings(v) {
  return (
    instrumentSessionOwn(v) &&
    Object.entries(v).every(
      ([k, n]) =>
        DISTRIBUTION_NAMES.includes(k) ? isDistributionValue(n) :
        (/^[A-Zrθ]$/u.test(k) || instrumentScalarNames.has(k)) &&
        (instrumentSessionNumber(n) ||
          (instrumentScalarNames.has(k) &&
            Array.isArray(n) &&
            n.length <= 1000 &&
            n.every(
              (row) =>
                Array.isArray(row) &&
                row.length <= 26 &&
                row.every((v) => v === null || instrumentSessionNumber(v)),
            ))),
    )
  );
}
function instrumentSeed(n) {
  return (Number.isSafeInteger(n) && n >= 0) ||
    (typeof n === "string" && /^(?:0|[1-9]\d{0,19})$/.test(n) && BigInt(n) <= 18446744073709551615n);
}
export function validNumberedSeries(series) {
  return series == null || (instrumentSessionOwn(series) && Object.keys(series).length === 2 &&
    Number.isInteger(series.id) && series.id >= 1 && series.id <= 9 && instrumentSeed(series.step));
}
function instrumentCells(cells) {
  return Array.isArray(cells) && cells.length <= 2048 && cells.every((cell) =>
    instrumentSessionOwn(cell) && /^[A-Z][1-9]\d{0,2}$/.test(cell.address) &&
    instrumentSessionText(cell.source, 1024));
}
function instrumentCellTags(tags) {
  return instrumentSessionOwn(tags) && Object.keys(tags).length <= 2048 &&
    Object.entries(tags).every(([address, tag]) => /^[A-Z][1-9]\d{0,2}$/.test(address) && [1, 2, 3].includes(tag));
}
function instrumentWorkbooks(books) {
  return Array.isArray(books) && books.length <= 32 &&
    new Set(books.map(book => book?.name)).size === books.length &&
    books.every(book => instrumentSessionOwn(book) && instrumentSessionText(book.name, 64) && book.name.trim() &&
      instrumentCells(book.cells) && instrumentCellTags(book.tags ?? {}));
}
function instrumentRegisterBank(bank) {
  const decimal = v => instrumentSessionNumber(v) && !v.endsWith("i");
  const cell = v => decimal(v) || (Array.isArray(v) && v.length === 2 && v.every(decimal));
  return instrumentSessionOwn(bank) && Object.entries(bank).every(([kind, registers]) =>
    ["mat", "vct"].includes(kind) && instrumentSessionOwn(registers) && Object.entries(registers).every(([key, value]) =>
      /^(?:[A-Z]|Ans)$/.test(key) && Array.isArray(value) && value.length > 0 && value.length <= 16 &&
      (kind === "vct" ? value.every(cell) : value.every(row => Array.isArray(row) && row.length === value[0]?.length &&
        row.length > 0 && row.length <= 16 && row.every(cell)))));
}
function instrumentArrayNames(names) {
  return names === undefined || (Array.isArray(names) && names.length <= 54 &&
    names.every(s => typeof s === "string" && /^(?:mat|vct)\.(?:[A-Z]|Ans)$/.test(s)));
}
const instrumentListId = id => typeof id === "string" && /^(?:[1-9]|1[0-9]|2[0-6]|Ans)$/.test(id);
function instrumentLists(lists) {
  return lists === undefined || (instrumentSessionOwn(lists) && Object.entries(lists).every(
    ([id, values]) => instrumentListId(id) && Array.isArray(values) &&
      values.length <= 999 && values.every(instrumentSessionNumber)));
}
// A register write is a scalar, a clear, or the compact mark of a list.
// Only use recognized distribution names when replaying a saved worksheet.
function instrumentDistributionWrites(marks) {
  return marks === undefined || (instrumentSessionOwn(marks) && Object.entries(marks).every(([name, mark]) =>
    DISTRIBUTION_NAMES.includes(name) && typeof mark === "string" &&
    (mark === "" || isDistributionValue(mark) || /^\{[1-9]\d{0,2}:[0-9a-z]{2,14}\}$/.test(mark))));
}
function instrumentWorksheet(v) {
  return (
    Array.isArray(v) &&
    v.length <= 30 &&
    v.every(
      (row) =>
        instrumentSessionOwn(row) &&
        instrumentSessionText(row.source) &&
        ["rad", "deg", "grad"].includes(row.unit) &&
        instrumentSessionNumber(row.value) &&
        instrumentSessionNumber(row.prior) &&
        (row.ansIsLast === undefined || typeof row.ansIsLast === "boolean") &&
        (row.rounding === undefined || savedRounding(row) !== null) &&
        instrumentSessionText(row.display, 65536) &&
        instrumentSessionText(row.special, 65536) &&
        (row.exact === null || instrumentSessionText(row.exact)) &&
        instrumentBindings(row.bindings) &&
        instrumentDistributionWrites(row.written) && instrumentDistributionWrites(row.outside) &&
        (row.readArrays === undefined || instrumentRegisterBank(row.readArrays)) &&
        instrumentArrayNames(row.arrayWrites) && instrumentArrayNames(row.manualArrays) &&
        instrumentLists(row.readLists) &&
        (row.destination == null || (instrumentListId(row.destination) && row.destination !== "Ans")) &&
        (row.manualLists === undefined || (Array.isArray(row.manualLists) &&
          row.manualLists.length <= 27 && row.manualLists.every(instrumentListId))) &&
        (row.functionGraph === undefined || validFunctionRecall(row.functionGraph)) &&
        validNumberedSeries(row.series) && validNumberedSeries(row.nextSeries) &&
        instrumentSeed(row.seed) &&
        instrumentSeed(row.nextSeed),
    )
  );
}
export function isInstrumentSessionDocument(s) {
  if (
    !instrumentSessionOwn(s) ||
    !instrumentSessionApps.has(s.app) ||
    !instrumentSessionText(s.tab, 24) ||
    !instrumentSessionOwn(s.calculator) ||
    !instrumentSessionOwn(s.options) ||
    !instrumentSessionFields(s.lastTabs) ||
    !instrumentSessionOwn(s.symbols) ||
    !instrumentSessionOwn(s.graph) ||
    !instrumentSessionOwn(s.forms)
  )
    return false;
  if (
    (s.listFile !== undefined && (!Number.isInteger(s.listFile) || s.listFile < 1 || s.listFile > 6)) ||
    (s.worksheet !== undefined && !instrumentWorksheet(s.worksheet)) ||
    (s.catalogHistory !== undefined && !isCatalogHistory(s.catalogHistory)) ||
    (s.variableData !== undefined && !instrumentBindings(s.variableData)) ||
    (s.statLab?.numberLocales !== undefined && !instrumentNumberLocales(s.statLab)) ||
    !validNumberedSeries(s.series) ||
    (s.seed !== undefined && !instrumentSeed(s.seed)) ||
    !instrumentLists(s.lists)
  )
    return false;
  const c = s.calculator,
    o = s.options;
  if (
    !instrumentSessionText(c.expression) ||
    (c.special !== undefined && !instrumentSessionText(c.special, 65536)) ||
    (o.formatKey !== undefined && !["menu", "toggle"].includes(o.formatKey)) ||
    (o.exponentKey !== undefined && !["power", "mantissa", "engineering"].includes(o.exponentKey)) ||
    !instrumentSessionNumber(c.ans) ||
    (c.ansIsLast !== undefined && typeof c.ansIsLast !== "boolean") ||
    !instrumentSessionNumber(c.canonical) ||
    !(c.exact === null || instrumentSessionText(c.exact)) ||
    typeof c.evaluated !== "boolean" ||
    (c.functionGraph !== undefined && !validFunctionRecall(c.functionGraph)) ||
    (c.functionInputs !== undefined && (!c.functionGraph || !validGraphInputs(c.functionInputs, c.expression))) ||
    ![c.start, c.end].every((v) => Number.isInteger(v) && v >= 0 && v <= c.expression.length) ||
    ![o.angleUnit, o.graphAngle].every((v) => ["deg", "rad", "grad"].includes(v)) ||
    (o.plot !== undefined && !validPlotOptions(o.plot)) ||
    (o.confirmGraphWindow !== undefined && typeof o.confirmGraphWindow !== "boolean") ||
    (o.tableWithGraph !== undefined && typeof o.tableWithGraph !== "boolean") ||
    (o.showOptionNumbers !== undefined && typeof o.showOptionNumbers !== "boolean") ||
    (o.fractionResult !== undefined && !["improper", "mixed"].includes(o.fractionResult)) ||
    (o.rootPi !== undefined && typeof o.rootPi !== "boolean") ||
    (o.engineeringSymbols !== undefined && typeof o.engineeringSymbols !== "boolean") ||
    (o.lcdFont !== undefined && !["classic", "book", "mono"].includes(o.lcdFont)) ||
    (o.lcdSize !== undefined && ![100, 115, 130].includes(o.lcdSize)) ||
    (o.lcdLight !== undefined && ![100, 92, 84].includes(o.lcdLight)) ||
    !["NORM", "SCI", "FIX", "ENG"].includes(o.numberFormat) ||
    !["real", "complex", "rect", "polar", "a+bi"].includes(o.complexMode) ||
    !["exact", "decimal", "mixed", "improper", "eng", "sci", "dms"].includes(o.resultFormat)
  )
    return false;
  if (!Object.entries(s.symbols).every(([k, v]) => /^[A-Zrθ]$/u.test(k) && instrumentSessionNumber(v)))
    return false;
  return Object.entries(s.forms).every(
    ([id, data]) =>
      instrumentSessionApps.has(id) &&
      instrumentSessionOwn(data) &&
      instrumentSessionFields(data.fields, id === "matrix" ? 530 : 160) &&
      (data.numberLocales === undefined || (numberDraftApps.has(id) && instrumentNumberLocales(data))) &&
      (data.op === undefined || instrumentSessionText(data.op, 40)) &&
      (data.size === undefined || instrumentSessionText(data.size, 4)) &&
      (data.cells === undefined || (id === "sheet" && instrumentCells(data.cells))) &&
      (data.stale === undefined || (id === "sheet" && typeof data.stale === "boolean")) &&
      (data.tags === undefined || (id === "sheet" && instrumentCellTags(data.tags))) &&
      (data.books === undefined || (id === "sheet" && instrumentWorkbooks(data.books))) &&
      (data.activeBook === undefined || (id === "sheet" && instrumentSessionText(data.activeBook,64) &&
        (data.activeBook === "" || data.books?.some(book => book.name === data.activeBook)))) &&
      (data.unsolved === undefined || (id === "matrix" && typeof data.unsolved === "boolean")) &&
      (data.resumed === undefined || (id === "matrix" && typeof data.resumed === "boolean")) &&
      (data.pendingControls === undefined || (id === "matrix" && instrumentKeptProblems(data.pendingControls, true))) &&
      (data.kept === undefined || (id === "matrix" && instrumentKeptProblems(data.kept))) &&
      (data.matrixShapes === undefined || (id === "matrix" && instrumentMatrixShapes(data.matrixShapes))) &&
      (data.operandDrafts === undefined || (id === "matrix" && instrumentOperandDrafts(data.operandDrafts))) &&
      (data.bank === undefined || (id === "matrix" && instrumentRegisterBank(data.bank))),
  );
}

// A backup contains a bare document. The local limit covers the entire
// compact UTF-8 envelope, including the destination's next revision.
export function planInstrumentSession(doc, revision = 1) {
  const invalid = { ok: false, code: "invalid_scientific_session", part: "session",
    message: "Scientific session payload is invalid." };
  if (!Number.isSafeInteger(revision) || revision < 1) return invalid;
  try {
    if (!isInstrumentSessionDocument(doc)) return invalid;
    const raw = JSON.stringify({ version: 1, revision, document: doc });
    const bytes = new TextEncoder().encode(raw).byteLength;
    if (bytes > INSTRUMENT_SESSION_LIMIT) {
      return { ok: false, code: "session_too_large", part: "session", bytes,
        message: "Scientific session exceeds the 1 MiB local storage limit." };
    }
    return { ok: true, raw, bytes };
  } catch {
    // A text file can parse but still be too deeply nested to serialize.
    return invalid;
  }
}

// Session, list, figure and memory envelopes are independently versioned.
// A matching session version says nothing about a companion document.
export function newerLocalVersion(raw) {
  if (raw === null) return null;
  try {
    const version = JSON.parse(raw)?.version;
    return typeof version === "number" && version > 1 ? version : null;
  } catch {
    return null;
  }
}

// A project import records only writes it made. Recheck after it sets the
// recovery mark, before storing the actual value.
export function writeLocalPart(storage, key, value, expected) {
  const write = () => {
    if (expected && storage.getItem(key) !== expected.get(key)) throw Error();
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  };
  if (expected) expected.write(key, write);
  else write();
}

export function openInstrumentSession(surface, { storageOverride = null } = {}) {
  const named = /^pcalc-mini-([1-9]\d?)$/.exec(typeof window !== "undefined" ? window.name || "" : "");
  const slotParam =
    typeof location !== "undefined" ? new URLSearchParams(location.search).get("slot") : null;
  const number = Number(named?.[1] || slotParam);
  const slotted = Number.isInteger(number) && number >= 1 && number <= 50;
  const key = "pcalc:instrument:" + (surface === "mini" ? (slotted ? "mini-" + number : "mini") : "main");
  let raw = null,
    revision = 0,
    initial = null,
    readOnly = false,
    storage = null,
    timer = null,
    previous = null,
    attachedCapture = null;

  let persistState = "saved";
  let persistReason = null;
  let lastBytes = 0;
  let lastUpdatedAt = Date.now();
  const stateListeners = new Set();

  function snapshotState() {
    return {
      state: persistState,
      reason: persistReason,
      bytes: lastBytes,
      limit: INSTRUMENT_SESSION_LIMIT,
      nextRevision: revision + 1,
      readOnly,
      key,
      updatedAt: lastUpdatedAt,
    };
  }

  function setPersistState(nextState, reason = null, bytes = lastBytes) {
    const changed = nextState !== persistState || reason !== persistReason || bytes !== lastBytes;
    persistState = nextState;
    persistReason = reason;
    lastBytes = bytes;
    lastUpdatedAt = Date.now();
    if (changed) {
      const info = snapshotState();
      for (const fn of stateListeners) {
        try {
          fn(info);
        } catch {
          // isolate subscriber failures
        }
      }
    }
  }

  try {
    storage =
      storageOverride ||
      (surface === "mini" && !slotted ? window.sessionStorage : window.localStorage);
    raw = storage.getItem(key);
    if (raw !== null) {
      lastBytes = new TextEncoder().encode(raw).byteLength;
      if (raw.length > INSTRUMENT_SESSION_LIMIT || lastBytes > INSTRUMENT_SESSION_LIMIT) {
        readOnly = true;
        persistState = "read-only";
        persistReason = "oversize";
      } else {
        let value = null;
        try {
          value = JSON.parse(raw);
        } catch {
          readOnly = true;
          persistState = "read-only";
          persistReason = "corrupt";
        }
        if (!readOnly) {
          if (typeof value?.version === "number" && value.version > 1) {
            readOnly = true;
            persistState = "read-only";
            persistReason = "newer_schema";
          } else if (
            value?.version !== 1 ||
            !Number.isSafeInteger(value.revision) ||
            value.revision < 0 ||
            !isInstrumentSessionDocument(value.document)
          ) {
            readOnly = true;
            persistState = "read-only";
            persistReason = "corrupt";
          } else {
            revision = value.revision;
            initial = value.document;
            persistState = "saved";
            persistReason = null;
          }
        }
      }
    }
  } catch {
    readOnly = true;
    persistState = "read-only";
    persistReason = "storage_unavailable";
  }

  function flush(capture = attachedCapture) {
    clearTimeout(timer);
    timer = null;
    if (typeof capture !== "function") return false;
    if (readOnly || !storage) {
      setPersistState(persistState === "conflict" ? "conflict" : "read-only", persistReason || "storage_unavailable");
      return false;
    }
    setPersistState("saving", null);
    let doc;
    try {
      doc = capture();
    } catch {
      setPersistState("unsaved", "capture_failed");
      return false;
    }
    let serialized;
    try {
      serialized = JSON.stringify(doc);
    } catch {
      setPersistState("unsaved", "invalid_document");
      return false;
    }
    if (serialized === previous) {
      setPersistState("saved", null);
      return true;
    }
    const plan = planInstrumentSession(doc, revision + 1);
    if (!plan.ok) {
      if (plan.code === "session_too_large") setPersistState("quota-error", "oversize", plan.bytes);
      else setPersistState("unsaved", "invalid_document");
      return false;
    }
    const { raw: next, bytes: byteLen } = plan;
    try {
      // Another live window can acquire the same storage namespace during
      // reload or restore. Its newer document wins over our stale generation.
      if (storage.getItem(key) !== raw) {
        readOnly = true;
        setPersistState("conflict", "generation_conflict", byteLen);
        return false;
      }
      storage.setItem(key, next);
      revision++;
      raw = next;
      previous = serialized;
      setPersistState("saved", null, byteLen);
      return true;
    } catch (err) {
      const reason =
        err && (err.name === "QuotaExceededError" || err.code === 22 || err.code === 1014)
          ? "quota_exceeded"
          : "write_failed";
      setPersistState("quota-error", reason, byteLen);
      return false;
    }
  }

  function listChanges(files, expected) {
    const changes = [];
    for (let i = 1; i <= 6; i++) {
      const file = files?.[i];
      if (file === undefined) continue;
      const name = key + ":lists:" + i;
      const before = storage.getItem(name);
      if (newerLocalVersion(before) !== null || (expected && expected.get(name) !== before)) throw Error();
      const after = file === null ? null : JSON.stringify(file);
      if (after !== before) changes.push({ name, before, after });
    }
    return changes;
  }

  const api = {
    initial,
    key,
    getState: snapshotState,
    onStateChange(fn) {
      if (typeof fn !== "function") return () => {};
      stateListeners.add(fn);
      try {
        fn(snapshotState());
      } catch {
        // isolate subscriber failures
      }
      return () => stateListeners.delete(fn);
    },
    flushNow() {
      return flush(attachedCapture);
    },
    readListFile(num) {
      try {
        return storage?.getItem(key + ":lists:" + num) ?? null;
      } catch {
        return null;
      }
    },
    writeListFile(num, original, next) {
      const fileKey = key + ":lists:" + num;
      if (readOnly || !storage) {
        setPersistState(persistState === "conflict" ? "conflict" : "read-only", persistReason || "storage_unavailable");
        throw Error(t("lab.storage"));
      }
      let currentVal = null;
      try {
        currentVal = storage.getItem(fileKey);
      } catch {
        setPersistState("quota-error", "write_failed");
        throw Error(t("lab.storage"));
      }
      if (currentVal !== original) {
        setPersistState("conflict", "list_conflict");
        throw Error(t("lab.storage"));
      }
      try {
        storage.setItem(fileKey, next);
      } catch (err) {
        const reason =
          err && (err.name === "QuotaExceededError" || err.code === 22 || err.code === 1014)
            ? "quota_exceeded"
            : "write_failed";
        setPersistState("quota-error", reason);
        throw Error(t("lab.storage"));
      }
    },
    exportAllListFiles() {
      const out = {};
      if (!storage) return out;
      for (let i = 1; i <= 6; i++) {
        try {
          const item = storage.getItem(key + ":lists:" + i);
          if (item !== null) {
            const parsed = JSON.parse(item);
            if (parsed?.version === 1 && Array.isArray(parsed.lists)) {
              out[String(i)] = parsed;
            }
          }
        } catch {
          // ignore unreadable single list file
        }
      }
      return out;
    },
    snapshotRawListFiles() {
      const snap = {};
      if (!storage) return snap;
      for (let i = 1; i <= 6; i++) {
        try {
          snap[String(i)] = storage.getItem(key + ":lists:" + i);
        } catch {
          snap[String(i)] = null;
        }
      }
      return snap;
    },
    restoreRawListFiles(snap) {
      if (!storage || !snap) return false;
      try {
        for (let i = 1; i <= 6; i++) {
          const k = key + ":lists:" + i;
          const v = snap[String(i)];
          if (v === null || v === undefined) storage.removeItem(k);
          else storage.setItem(k, v);
        }
        return true;
      } catch {
        return false;
      }
    },
    // SA3-07: data written by a newer app version, or by a newer generation in
    // another window, must never be overwritten by a backup import.
    protectsNewerData() {
      return readOnly && (persistReason === "newer_schema" || persistState === "conflict");
    },
    // A second window can replace the envelope after this one opened, even
    // if this window has nothing to autosave. Check again at the write.
    canImport() {
      if (!storage || api.protectsNewerData()) return false;
      try {
        if (storage.getItem(key) === raw) return true;
      } catch {
        return false;
      }
      readOnly = true;
      setPersistState("conflict", "generation_conflict");
      return false;
    },
    importAllListFiles(listFiles) {
      if (!listFiles || typeof listFiles !== "object" || !Object.keys(listFiles).length) return true;
      return api.importProject({ statListFiles: listFiles });
    },
    importProject({ scientificSession, statListFiles } = {}, expected = null) {
      if (scientificSession == null && !Object.keys(statListFiles ?? {}).length) return true;
      if (scientificSession != null && !planInstrumentSession(scientificSession, revision + 1).ok) return false;
      if (!api.canImport()) return false;
      // This very window may have saved since the outer import took its snapshot.
      if (scientificSession != null && expected && expected.get(key) !== raw) return false;
      const written = [];
      try {
        // Read every affected value before writing. Refuse a late change to
        // any slot and keep a record only of the writes that completed.
        for (const change of listChanges(statListFiles, expected)) {
          const { name, before, after } = change;
          if (storage.getItem(name) !== before) throw Error();
          writeLocalPart(storage, name, after, expected);
          written.push(change);
        }
        if (scientificSession == null ? !api.canImport() : !api.replaceDocument(scientificSession, expected)) throw Error();
        return true;
      } catch {
        for (const { name, before, after } of written.reverse()) {
          try {
            if (storage.getItem(name) === after) writeLocalPart(storage, name, before);
          } catch { /* Keep restoring other slots. The outer import also has its recovery record. */ }
        }
        return false;
      }
    },
    importForReload(parts) {
      if (readOnly || !parts?.scientificSession || !api.importProject(parts)) return false;
      // The replacement owns this generation. Keep pagehide and pending
      // debounce callbacks from writing the departing instrument over it.
      clearTimeout(timer);
      readOnly = true;
      return true;
    },
    replaceDocument(doc, expected = null) {
      if (!api.canImport()) return false;
      const plan = planInstrumentSession(doc, revision + 1);
      if (!plan.ok) {
        if (plan.code === "session_too_large") setPersistState("quota-error", "oversize", plan.bytes);
        return false;
      }
      const { raw: next, bytes: byteLen } = plan;
      try {
        writeLocalPart(storage, key, next, expected);
        revision++;
        raw = next;
        previous = JSON.stringify(doc);
        readOnly = false;
        setPersistState("saved", null, byteLen);
        return true;
      } catch {
        setPersistState("quota-error", "quota_exceeded", byteLen);
        return false;
      }
    },
    snapshotRawEnvelope() {
      return raw;
    },
    // After an undone import, continue from the envelope that is stored again.
    // Any other value belongs to another window and still counts as a conflict.
    envelopeRestored(prevRaw) {
      try {
        if (storage?.getItem(key) === prevRaw) raw = prevRaw;
      } catch { /* The next save reports it. */ }
    },
    attach(read, element) {
      // A save can already be queued when composition starts. Freeze the
      // last accepted state for timers, explicit saves and pagehide alike.
      let composing = null;
      const capture = () => composing && element.contains(composing.target) ? composing.snapshot : read();
      attachedCapture = capture;
      if (readOnly) {
        setPersistState(persistState, persistReason);
        return;
      }
      try {
        previous = JSON.stringify(capture());
      } catch {
        previous = null;
      }
      const schedule = () => {
        if (readOnly) {
          setPersistState(persistState === "conflict" ? "conflict" : "read-only", persistReason);
          return;
        }
        clearTimeout(timer);
        setPersistState("unsaved", null);
        timer = setTimeout(() => flush(capture), 180);
      };
      element.addEventListener("compositionstart", event => {
        composing = { target: event.target, snapshot: null };
        try {
          composing.snapshot = read();
        } catch {
          setPersistState("unsaved", "capture_failed");
        }
      }, true);
      element.addEventListener("compositionend", event => {
        if (event.target !== composing?.target) return;
        composing = null;
        schedule();
      }, true);
      for (const event of ["input", "change", "click", "keyup"]) element.addEventListener(event, schedule);
      window.addEventListener("pagehide", () => flush(capture));
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) flush(capture);
      });
      this.schedule = schedule;
    },
    schedule() {},
  };

  return api;
}

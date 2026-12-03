import { t } from "../i18n.js";

/* One local document per named instrument. Store only plain, bounded data and
   preserve envelopes from newer implementations verbatim. */
const INSTRUMENT_SESSION_LIMIT = 384 * 1024;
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
function instrumentSessionFields(fields) {
  if (!instrumentSessionOwn(fields) || Object.keys(fields).length > 96) return false;
  return Object.entries(fields).every(
    ([k, v]) =>
      /^[a-zA-Z0-9_-]{1,48}$/.test(k) &&
      !["__proto__", "constructor", "prototype"].includes(k) &&
      instrumentSessionText(v),
  );
}
const instrumentScalarNames = new Set(["Xbar", "R2", "FResult", "RResult", "SimResult", "PlyResult"]);
function instrumentBindings(v) {
  return (
    instrumentSessionOwn(v) &&
    Object.entries(v).every(
      ([k, n]) =>
        (/^[A-Z]$/.test(k) || instrumentScalarNames.has(k)) &&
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
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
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
        instrumentSessionText(row.display, 65536) &&
        instrumentSessionText(row.special, 65536) &&
        (row.exact === null || instrumentSessionText(row.exact)) &&
        instrumentBindings(row.bindings) &&
        instrumentSeed(row.seed) &&
        instrumentSeed(row.nextSeed),
    )
  );
}
function instrumentSessionDocument(s) {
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
    (s.variableData !== undefined && !instrumentBindings(s.variableData)) ||
    (s.seed !== undefined && !instrumentSeed(s.seed)) ||
    (s.lists !== undefined &&
      !(
        instrumentSessionOwn(s.lists) &&
        Object.entries(s.lists).every(
          ([id, values]) =>
            /^(?:[1-9]|1[0-9]|2[0-6]|Ans)$/.test(id) &&
            Array.isArray(values) &&
            values.length <= 999 &&
            values.every(instrumentSessionNumber),
        )
      ))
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
    !instrumentSessionNumber(c.canonical) ||
    !(c.exact === null || instrumentSessionText(c.exact)) ||
    typeof c.evaluated !== "boolean" ||
    ![c.start, c.end].every((v) => Number.isInteger(v) && v >= 0 && v <= c.expression.length) ||
    ![o.angleUnit, o.graphAngle].every((v) => ["deg", "rad", "grad"].includes(v)) ||
    (o.showOptionNumbers !== undefined && typeof o.showOptionNumbers !== "boolean") ||
    !["NORM", "SCI", "FIX", "ENG"].includes(o.numberFormat) ||
    !["real", "complex", "rect", "polar", "a+bi"].includes(o.complexMode) ||
    !["exact", "decimal", "mixed", "improper", "eng", "sci", "dms"].includes(o.resultFormat)
  )
    return false;
  if (!Object.entries(s.symbols).every(([k, v]) => /^[A-Z]$/.test(k) && instrumentSessionNumber(v)))
    return false;
  return Object.entries(s.forms).every(
    ([id, data]) =>
      instrumentSessionApps.has(id) &&
      instrumentSessionOwn(data) &&
      instrumentSessionFields(data.fields) &&
      (data.op === undefined || instrumentSessionText(data.op, 40)) &&
      (data.size === undefined || instrumentSessionText(data.size, 4)) &&
      (data.cells === undefined ||
        (id === "sheet" &&
          Array.isArray(data.cells) &&
          data.cells.length <= 256 &&
          data.cells.every(
            (c) =>
              instrumentSessionOwn(c) &&
              /^[A-Z][1-9]\d{0,2}$/.test(c.address) &&
              instrumentSessionText(c.source, 1024),
          ))),
  );
}
export function openInstrumentSession(surface) {
  const named = /^pcalc-mini-([1-9]\d?)$/.exec(window.name);
  const number = Number(named?.[1] || new URLSearchParams(location.search).get("slot"));
  const slotted = Number.isInteger(number) && number >= 1 && number <= 50;
  const key = "pcalc:instrument:" + (surface === "mini" ? (slotted ? "mini-" + number : "mini") : "main");
  let raw = null,
    revision = 0,
    initial = null,
    readOnly = false,
    storage = null,
    timer = null,
    previous = null;
  try {
    storage = surface === "mini" && !slotted ? window.sessionStorage : window.localStorage;
    raw = storage.getItem(key);
    if (raw !== null) {
      if (raw.length > INSTRUMENT_SESSION_LIMIT) throw Error();
      const value = JSON.parse(raw);
      if (
        value?.version !== 1 ||
        !Number.isSafeInteger(value.revision) ||
        value.revision < 0 ||
        !instrumentSessionDocument(value.document)
      )
        throw Error();
      revision = value.revision;
      initial = value.document;
    }
  } catch {
    readOnly = true;
  }
  function flush(capture) {
    clearTimeout(timer);
    timer = null;
    if (readOnly || !storage) return;
    try {
      const doc = capture();
      if (!instrumentSessionDocument(doc)) return;
      const serialized = JSON.stringify(doc);
      if (serialized === previous) return;
      const next = JSON.stringify({ version: 1, revision: revision + 1, document: doc });
      if (
        next.length > INSTRUMENT_SESSION_LIMIT ||
        new TextEncoder().encode(next).byteLength > INSTRUMENT_SESSION_LIMIT
      )
        return;
      // Another live window can acquire the same storage namespace during
      // reload or restore. Its newer document wins over our stale generation.
      if (storage.getItem(key) !== raw) {
        readOnly = true;
        return;
      }
      storage.setItem(key, next);
      revision++;
      raw = next;
      previous = serialized;
    } catch {
      /* The previous atomic localStorage write remains available. */
    }
  }
  return {
    initial,
    readListFile(number) {
      return storage?.getItem(key + ":lists:" + number) ?? null;
    },
    writeListFile(number, original, next) {
      const fileKey = key + ":lists:" + number;
      if (readOnly || !storage || storage.getItem(fileKey) !== original)
        throw Error(t("lab.storage"));
      try { storage.setItem(fileKey, next); }
      catch { throw Error(t("lab.storage")); }
    },
    attach(capture, element) {
      if (readOnly) return;
      previous = JSON.stringify(capture());
      const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(() => flush(capture), 180);
      };
      for (const event of ["input", "change", "click", "keyup"]) element.addEventListener(event, schedule);
      window.addEventListener("pagehide", () => flush(capture));
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) flush(capture);
      });
      this.schedule = schedule;
    },
    schedule() {},
  };
}

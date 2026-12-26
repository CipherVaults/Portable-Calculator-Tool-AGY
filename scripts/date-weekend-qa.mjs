#!/usr/bin/env node
// Date weekend settings QA (zero external dependencies, no browser).
// Requires target/engine/engine.wasm (run build-wasm.mjs first).
//
//   node scripts/date-weekend-qa.mjs                  all parts
//   node scripts/date-weekend-qa.mjs --only=flow      one part (spec|display|flow|storage|engine)
//
// Settings lets a user choose any weekend, including none at all: Custom with every day
// unchecked. date-core accepts an empty weekend and refuses a repeated day or all seven days.
// Each check reports on its own; the script exits 1 if any check fails.
//   1. spec:    the calendar the app sends to date-core (extractCalendarSpec) for each stored
//               weekend: kept, left at Saturday and Sunday, or refused by date-core.
//   2. display: the Date calendar summary, the Settings working-days label, preset buttons and
//               day boxes, the mini-calendar weekday headers, and the result rows and copied
//               text of Add / subtract and Business days.
//   3. flow:    the reported steps (Fri only, Custom, uncheck Friday) through the Settings
//               handlers read from modals.js, then a reload and one business day from Friday.
//   4. storage: save, reload, export and import on the desktop store and in a browser profile,
//               and the request the Date tools send to the engine afterwards.
//   5. engine:  controls on the engine alone: one business day after Friday 2026-12-18 is
//               Saturday 2026-12-19 with no weekend and Monday 2026-12-21 with Saturday and Sunday.
//
// Pure modules are imported directly. Settings and Date code that needs the DOM is read from
// its source and run in a separate context with minimal stand-ins, as check-web.mjs does for
// the pre-paint script. The desktop store is an in-memory stand-in for store_load and
// store_save_if that keeps the document the engine's settings.validate returns, as the native
// store keeps its canonical document. The browser profile has no IndexedDB, so storage.js uses
// its localStorage fallback (the same document text). Real browsers, the Rust store and the
// built pages are not run here.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import * as core from "../web/src/storage-core.js";
import * as storage from "../web/src/storage.js";
import { engineCall, initEngine } from "../web/src/engine.js";
import { setLocale, t, tp } from "../web/src/i18n.js";
import { addPresentation, businessPresentation } from "../web/src/tools/date-presentation.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const MODALS = read("web/src/modals.js");
const DATE = read("web/src/tools/date.js");
const CAL_UI = read("web/src/calendar-ui.js");
const STORAGE = read("web/src/storage.js");
const TIME_LIMIT_MS = 120_000;
const VM_LIMIT = { timeout: 2000 };
const PARTS = ["spec", "display", "flow", "storage", "engine"];
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7) ?? null;
if (ONLY !== null && !PARTS.includes(ONLY)) {
  console.error(`date-weekend-qa FAIL: --only must be one of ${PARTS.join(", ")}`);
  process.exit(2);
}

const watchdog = setTimeout(() => {
  console.error(`date-weekend-qa FAIL: time limit of ${TIME_LIMIT_MS / 1000} s exceeded`);
  process.exit(2);
}, TIME_LIMIT_MS);
watchdog.unref();

// ---------------------------------------------------------------------------
// Check runner: every check runs and reports; a thrown error counts as a failure.
// ---------------------------------------------------------------------------
const tally = {};
const failed = [];
async function check(area, label, fn) {
  tally[area] ??= { passed: 0, failed: 0 };
  let problems;
  try {
    problems = (await fn()) || [];
  } catch (err) {
    problems = [`threw ${err?.name || "Error"}: ${String(err?.message || err).slice(0, 160)}`];
  } finally {
    setLocale("en", { persistLocal: false });
  }
  if (problems.length === 0) {
    tally[area].passed += 1;
    console.log(`  ok   [${area}] ${label}`);
  } else {
    tally[area].failed += 1;
    failed.push(`[${area}] ${label}`);
    console.log(`  FAIL [${area}] ${label}`);
    for (const problem of problems.slice(0, 8)) console.log(`         - ${problem}`);
    if (problems.length > 8) console.log(`         - ... ${problems.length - 8} more`);
  }
}
const show = (value) => {
  try {
    return JSON.stringify(value)?.slice(0, 140) ?? String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tick = () => new Promise((done) => setImmediate(done));
const DOT = " \u00b7 ";

// ---------------------------------------------------------------------------
// Source reading helpers
// ---------------------------------------------------------------------------
// Returns the text from `start` through the brace that closes the first block opened after it.
function blockFrom(source, start) {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      if (i < 0) break;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i + 2) + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i += 1; i < source.length && source[i] !== ch; i++) {
        if (source[i] === "\\") i += 1;
        else if (ch === "`" && source[i] === "$" && source[i + 1] === "{") throw new Error("template expression in extracted block");
      }
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error("unbalanced block after offset " + start);
}
function uniqueStart(source, anchor) {
  const start = source.indexOf(anchor);
  if (start < 0) throw new Error(`source anchor not found: ${anchor.split("\n")[0]}`);
  if (source.indexOf(anchor, start + 1) >= 0) throw new Error(`source anchor is not unique: ${anchor.split("\n")[0]}`);
  return start;
}
const sourceBlock = (source, anchor) => blockFrom(source, uniqueStart(source, anchor));
// The text from a unique start anchor through the first end anchor after it.
function sourceSlice(source, startAnchor, endAnchor) {
  const start = uniqueStart(source, startAnchor);
  const end = source.indexOf(endAnchor, start);
  if (end < 0) throw new Error(`source end anchor not found: ${endAnchor}`);
  return source.slice(start, end + endAnchor.length);
}

// syncSettingsUi in modals.js: weekday names, preset buttons, day boxes and working-days label.
const SYNC_WEEKEND = () =>
  sourceSlice(MODALS, 'const weekdays = t("cal.shortWeekdays").split("|");', 'weekendError.classList.add("hidden");');
const APPLY_BLOCK = () => sourceBlock(MODALS, "async function applyCalendarMutation(mutator) {");
const PRESET_HANDLERS = () =>
  sourceBlock(MODALS, 'document.querySelectorAll("#settingsModal [data-weekend]").forEach((btn) => {\n    btn.addEventListener("click"') + ");";
const DAY_HANDLERS = () =>
  sourceBlock(
    MODALS,
    "document.querySelectorAll(\"#weekendCustomFieldset input[type='checkbox']\").forEach((cb) => {\n    cb.addEventListener(\"change\"",
  ) + ");";
const WORKED_RESULT = () => sourceBlock(DATE, "function displayWorkedResult(mode, r, view, resultNode, traceNode, liveNode) {");

// ---------------------------------------------------------------------------
// Engine (real pcalc-api WASM build, raw ABI) and the two storage profiles
// ---------------------------------------------------------------------------
async function loadEngine() {
  if (!existsSync(ENGINE_WASM)) throw new Error("Missing target/engine/engine.wasm - run `node scripts/build-wasm.mjs` first.");
  const bytes = readFileSync(ENGINE_WASM);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exp = instance.exports;
  const enc = new TextEncoder();
  const dec = new TextDecoder("utf-8", { fatal: true });
  const raw = (op, json) => {
    const opBytes = enc.encode(op);
    const reqBytes = enc.encode(json);
    const ptr = exp.pc_in(opBytes.length + reqBytes.length);
    if (ptr === 0) throw new Error("engine input buffer unavailable");
    const mem = new Uint8Array(exp.memory.buffer, ptr, opBytes.length + reqBytes.length);
    mem.set(opBytes, 0);
    mem.set(reqBytes, opBytes.length);
    const outLen = exp.pc_call(opBytes.length, reqBytes.length);
    return dec.decode(new Uint8Array(exp.memory.buffer, exp.pc_out(), outLen));
  };
  return { raw, call: (op, payload) => JSON.parse(raw(op, JSON.stringify(payload))), base64: bytes.toString("base64") };
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

// Desktop: engine_call goes to the real engine (each request is recorded); store_load and
// store_save_if keep the canonical document as the native store does.
function nativeStore(engine) {
  const docs = new Map();
  const requests = [];
  const canonical = (name, json) => {
    if (name !== "settings") return JSON.stringify(JSON.parse(json));
    const res = JSON.parse(engine.raw("settings.validate", json));
    return res.ok === "true" ? JSON.stringify(res.result.doc) : null;
  };
  async function invoke(cmd, args = {}) {
    await tick();
    if (cmd === "engine_call") {
      requests.push({ op: args.op, req: JSON.parse(args.req) });
      return engine.raw(args.op, args.req);
    }
    const name = args.name;
    if (cmd === "store_load") {
      const doc = docs.get(name) ?? null;
      return doc === null
        ? { name, status: "empty", readOnly: false, doc: null, schemaVersion: null }
        : { name, status: "ok", readOnly: false, doc, schemaVersion: JSON.parse(doc).schemaVersion ?? null };
    }
    if (cmd === "store_save_if" || cmd === "store_save") {
      if (cmd === "store_save_if" && (docs.get(name) ?? null) !== (args.expected ?? null)) return { ok: false, error: "conflict" };
      const doc = canonical(name, args.json);
      if (doc === null) return { ok: false, error: "invalid" };
      docs.set(name, doc);
      return { ok: true, doc };
    }
    return { ok: false, error: "unknown_doc" };
  }
  return {
    invoke,
    requests,
    put: (doc) => docs.set("settings", canonical("settings", JSON.stringify(doc))),
    stored: () => JSON.parse(docs.get("settings") ?? "null"),
  };
}

async function useDesktop(engine) {
  const native = nativeStore(engine);
  delete globalThis.document;
  delete globalThis.indexedDB;
  globalThis.window = {
    __TAURI__: { core: { invoke: native.invoke } },
    localStorage: memoryStorage(),
    document: { getElementById: () => null },
    navigator: { maxTouchPoints: 0, userAgent: "node" },
    innerWidth: 1280,
    screen: { width: 1280, height: 800 },
  };
  await initEngine();
  storage.resetStorageCacheForTest();
  return { put: native.put, stored: native.stored, requests: native.requests };
}

async function useBrowser(engine) {
  const local = memoryStorage();
  delete globalThis.indexedDB;
  globalThis.window = { localStorage: local };
  // The single-file page embeds the engine; without a worker the page calls it directly.
  globalThis.document = { getElementById: (id) => (id === "pcalc-wasm-b64" ? { textContent: engine.base64 } : null) };
  try {
    await initEngine();
  } finally {
    delete globalThis.document;
  }
  storage.resetStorageCacheForTest();
  return {
    put: (doc) => local.setItem("pcalc:v1:settings", JSON.stringify(doc)),
    stored: () => JSON.parse(local.getItem("pcalc:v1:settings") ?? "null"),
    requests: null,
  };
}

// ---------------------------------------------------------------------------
// Stored weekends and their settings documents
// ---------------------------------------------------------------------------
const MISSING = "(missing)";
const ALL_SEVEN = [1, 2, 3, 4, 5, 6, 7];
// After one business day from Friday 2026-12-18; business days from Monday 2026-12-14 up to
// Monday 2026-12-21 (end not counted).
const CASES = [
  { name: "Fri only", stored: [5], weekend: [5], next: "2026-12-19", business: 6 },
  { name: "usual weekend", stored: [6, 7], weekend: [6, 7], next: "2026-12-21", business: 5 },
  { name: "no weekend", stored: [], weekend: [], next: "2026-12-19", business: 7 },
  { name: "missing weekend", stored: MISSING, weekend: [6, 7], next: "2026-12-21", business: 5 },
  { name: "completely invalid", stored: ["x", 9], weekend: [6, 7], next: "2026-12-21", business: 5 },
  { name: "all seven days", stored: ALL_SEVEN, weekend: ALL_SEVEN, error: "no_working_days" },
  { name: "partly invalid", stored: [5, 9, "x"], weekend: [5], next: "2026-12-19", business: 6 },
];
const caseNamed = (name) => CASES.find((c) => c.name === name);

function calendarWith(weekend) {
  const calendar = { ...structuredClone(storage.DEFAULT_CALENDAR), firstDayOfWeek: "monday" };
  if (weekend === MISSING) delete calendar.weekend;
  else calendar.weekend = structuredClone(weekend);
  return calendar;
}
const settingsDoc = (weekend) => ({
  schemaVersion: 2, contrast: "high", theme: "terminal", language: "en", digits: "latin", historyMode: "auto",
  dateCalendar: calendarWith(weekend),
});
const storedWeekend = (doc) => (doc?.dateCalendar && "weekend" in doc.dateCalendar ? doc.dateCalendar.weekend : MISSING);
const specOf = (weekend) => storage.extractCalendarSpec({ dateCalendar: calendarWith(weekend) });

// The requests the Date tools build (Add / subtract with business days on, Business days).
const addRequest = (calendar) => ({
  date: "2026-12-18", operation: "add", years: "", months: "", weeks: "", days: "1", businessDays: true, calendar,
});
const businessRequest = (calendar) => ({ startDate: "2026-12-14", endDate: "2026-12-21", includeEndDay: false, calendar });
const outcome = (res, field) => (res.ok === "true" ? res.result[field] : "error " + res.error?.code);

// ---------------------------------------------------------------------------
// Settings dialog stand-ins (weekend controls of #settingsModal)
// ---------------------------------------------------------------------------
function classList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((name) => set.add(name)),
    remove: (...names) => names.forEach((name) => set.delete(name)),
    toggle(name, force) {
      const on = force === undefined ? !set.has(name) : Boolean(force);
      if (on) set.add(name);
      else set.delete(name);
      return on;
    },
    contains: (name) => set.has(name),
  };
}
function control(dataset) {
  const listeners = {};
  return {
    dataset,
    attrs: {},
    checked: false,
    classList: classList(),
    setAttribute(key, value) { this.attrs[key] = String(value); },
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    dispatch(type) { for (const fn of listeners[type] || []) fn({ type, target: this }); },
  };
}
function weekendControls() {
  const presets = ["satSun", "friSat", "friOnly", "custom"].map((kind) => control({ weekend: kind }));
  const boxes = [1, 2, 3, 4, 5, 6, 7].map((iso) => control({ iso: String(iso) }));
  const spans = boxes.map(() => ({ textContent: "" }));
  const fieldset = {
    classList: classList(["weekday-fieldset", "hidden"]),
    querySelectorAll(selector) {
      if (selector !== "label span") throw new SyntaxError(`unexpected selector ${selector}`);
      return spans;
    },
  };
  const document = {
    querySelectorAll(selector) {
      if (selector === "#settingsModal [data-weekend]") return presets;
      if (selector === "#weekendCustomFieldset input[type='checkbox']") return boxes;
      throw new SyntaxError(`unexpected selector ${selector}`);
    },
  };
  return {
    presets, boxes, fieldset, document,
    note: { textContent: "" },
    error: { textContent: "", classList: classList(["settings-error", "hidden"]) },
  };
}
function readControls(ui) {
  return {
    label: ui.note.textContent,
    active: ui.presets.filter((b) => b.classList.contains("active")).map((b) => b.dataset.weekend),
    pressed: ui.presets.filter((b) => b.attrs["aria-pressed"] === "true").map((b) => b.dataset.weekend),
    customShown: !ui.fieldset.classList.contains("hidden"),
    checked: ui.boxes.filter((b) => b.checked).map((b) => Number(b.dataset.iso)),
    error: ui.error.classList.contains("hidden") ? null : ui.error.textContent,
  };
}
function runSyncWeekend(settings) {
  const ui = weekendControls();
  vm.runInNewContext(`(() => {\nconst settings = current;\n${SYNC_WEEKEND()}\n})();`, {
    current: settings, t, tp, extractCalendarSpec: storage.extractCalendarSpec,
    document: ui.document, weekendCustomFieldset: ui.fieldset, weekendNote: ui.note, weekendError: ui.error,
  }, VM_LIMIT);
  return readControls(ui);
}
// What Settings should show for a weekend the engine accepts.
function expectedControls(weekend) {
  const sorted = [...weekend].sort((a, b) => a - b).join(",");
  const preset = { "6,7": "satSun", "5,6": "friSat", "5": "friOnly" }[sorted] ?? "custom";
  return {
    label: tp("plural.workingDays", 7 - weekend.length),
    active: [preset],
    pressed: [preset],
    customShown: preset === "custom",
    checked: [...weekend].sort((a, b) => a - b),
    error: null,
  };
}

// The Settings weekend handlers from modals.js, saving through storage.js as main.js does.
function settingsHandlers(initial) {
  const ui = weekendControls();
  const state = { settings: structuredClone(initial) };
  const pending = [];
  const context = {
    document: ui.document, weekendCustomFieldset: ui.fieldset, weekendNote: ui.note, weekendError: ui.error,
    t, tp, engineCall, extractCalendarSpec: storage.extractCalendarSpec, structuredClone, pending,
    getSettings: () => state.settings,
    // main.js: save the edited fields, then keep the values the store returned.
    updateSettings: async (edits) => {
      const saved = await storage.saveSettings(edits);
      if (!saved) return false;
      for (const key of Object.keys(edits)) state.settings[key] = saved[key];
      return true;
    },
  };
  const code = [
    APPLY_BLOCK(),
    PRESET_HANDLERS(),
    DAY_HANDLERS(),
    `function syncSettingsUi() {\nconst settings = getSettings();\n${SYNC_WEEKEND()}\n}`,
    // The handlers do not wait for the save; keep each one so the checks can.
    "const appliedCalendar = applyCalendarMutation;",
    "applyCalendarMutation = (mutator) => { const done = appliedCalendar(mutator); pending.push(done); return done; };",
    "syncSettingsUi();",
  ].join("\n");
  vm.runInNewContext(code, context, VM_LIMIT);
  const settle = async () => {
    while (pending.length) await pending.shift();
  };
  return {
    controls: () => readControls(ui),
    async press(kind) {
      ui.presets.find((b) => b.dataset.weekend === kind).dispatch("click");
      await settle();
    },
    async setDay(iso, on) {
      const box = ui.boxes.find((b) => b.dataset.iso === String(iso));
      box.checked = on;
      box.dispatch("change");
      await settle();
    },
  };
}

// ---------------------------------------------------------------------------
// Date results: the localized rows and the copied text built by date.js
// ---------------------------------------------------------------------------
function runWorkedResult(mode, locale, r, view) {
  const copyTexts = {};
  const stepTexts = {};
  const node = { querySelectorAll: () => [] };
  vm.runInNewContext(`${WORKED_RESULT()}\ndisplayWorkedResult(mode, r, view, node, node, node);`, {
    mode, r, view, node, copyTexts, stepTexts,
    getCurrentLocale: () => locale,
    renderInlineResult: () => {}, renderTraceList: () => {}, renderSingleLiveResult: () => {},
    isolateDateNumbers: () => {}, byId: () => node,
  }, VM_LIMIT);
  return { copy: copyTexts[mode], steps: stepTexts[mode] };
}
const weekendLabel = () => t("modal.settings.weekend") + ":";
const weekendRowText = (weekend) =>
  t("modal.settings.weekend") + ": " + weekend.map((d) => t("cal.shortWeekdays").split("|")[d - 1]).join("/");
// Problems with the weekend row in a list of lines: an empty row, or a row that differs
// from what the weekend should show.
function weekendRowProblems(where, lines, weekend) {
  const rows = lines.filter((line) => typeof line === "string" && line.startsWith(weekendLabel()));
  if (weekend.length === 0) return rows.length ? [`${where}: shows ${show(rows)} for no weekend`] : [];
  return same(rows, [weekendRowText(weekend)]) ? [] : [`${where}: weekend rows ${show(rows)}, expected ${show([weekendRowText(weekend)])}`];
}

// ---------------------------------------------------------------------------
// PART 1: the calendar sent to date-core
// ---------------------------------------------------------------------------
async function runSpecChecks(engine) {
  const area = "spec";
  const expectWeekend = (pairs) => {
    const problems = [];
    for (const [stored, expected] of pairs) {
      const got = specOf(stored).weekend;
      if (!same(got, expected)) problems.push(`${show(stored)} -> ${show(got)}, expected ${show(expected)}`);
    }
    return problems;
  };

  await check(area, "an empty weekend [] stays empty: every day is a working day", () => expectWeekend([[[], []]]));

  await check(area, "Fri only, Sat/Sun, Fri/Sat and custom weekends are kept as stored", () =>
    expectWeekend([[[5], [5]], [[6, 7], [6, 7]], [[5, 6], [5, 6]], [[1, 3], [1, 3]], [[7, 1], [7, 1]], [[1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6]]]));

  await check(area, "a missing weekend, or one that is not a list, means Saturday and Sunday", () => {
    const problems = expectWeekend([[MISSING, [6, 7]], [null, [6, 7]], ["67", [6, 7]], [6, [6, 7]], [{ 0: 5, length: 1 }, [6, 7]], [true, [6, 7]]]);
    for (const settings of [undefined, null, {}, { dateCalendar: null }, { dateCalendar: 5 }, { dateCalendar: "x" }, { dateCalendar: [] }]) {
      const got = storage.extractCalendarSpec(settings).weekend;
      if (!same(got, [6, 7])) problems.push(`settings ${show(settings)} -> ${show(got)}`);
    }
    return problems;
  });

  await check(area, "a list with entries but no valid ISO weekday means Saturday and Sunday", () =>
    expectWeekend([[["x", 9], [6, 7]], [[0], [6, 7]], [[null], [6, 7]], [[8, -1, 1.5], [6, 7]], [["6", "7"], [6, 7]], [[[5]], [6, 7]]]));

  await check(area, "a partly invalid list keeps its valid ISO weekdays", () =>
    expectWeekend([[[5, 9, "x"], [5]], [[0, 5], [5]], [[1.5, 5, 6], [5, 6]], [[6, "7", 7.5], [6]]]));

  await check(area, "all seven days are passed on, so date-core refuses them (no_working_days)", () => {
    const spec = specOf(ALL_SEVEN);
    const problems = same(spec.weekend, ALL_SEVEN) ? [] : [`weekend became ${show(spec.weekend)}`];
    const res = engine.call("date.validate_calendar", { calendar: spec });
    if (res.ok === "true" || res.error?.code !== "no_working_days") problems.push(`date-core answered ${show(res.ok === "true" ? "ok" : res.error)}`);
    return problems;
  });

  await check(area, "a repeated day is passed on unchanged, so date-core refuses it (invalid_weekend)", () => {
    const spec = specOf([6, 6]);
    const problems = same(spec.weekend, [6, 6]) ? [] : [`weekend became ${show(spec.weekend)}`];
    const res = engine.call("date.validate_calendar", { calendar: spec });
    if (res.error?.code !== "invalid_weekend") problems.push(`date-core answered ${show(res.ok === "true" ? "ok" : res.error)}`);
    return problems;
  });

  await check(area, "date-core accepts the calendar built for every other stored weekend", () => {
    const problems = [];
    for (const c of CASES.filter((item) => !item.error)) {
      const res = engine.call("date.validate_calendar", { calendar: specOf(c.stored) });
      if (res.ok !== "true") problems.push(`${c.name} ${show(c.stored)}: ${show(res.error)}`);
      else if (!same(res.result.calendar.weekend, [...c.weekend].sort((a, b) => a - b))) {
        problems.push(`${c.name}: date-core read ${show(res.result.calendar.weekend)}`);
      }
    }
    return problems;
  });

  await check(area, "every engine request with a calendar builds it with extractCalendarSpec", () => {
    const problems = [];
    let count = 0;
    const sources = [["web/src/tools/date.js", DATE], ["web/src/calendar-ui.js", CAL_UI], ["web/src/modals.js", MODALS], ["web/src/storage.js", STORAGE]];
    for (const [path, source] of sources) {
      for (const match of source.matchAll(/\bcalendar:\s*([^,}\n]+)/g)) {
        count += 1;
        if (!match[1].trim().startsWith("extractCalendarSpec(")) problems.push(`${path}: calendar: ${match[1].trim()}`);
      }
      // A request can also take the calendar from a constant of the same function: { ..., calendar }.
      for (const call of source.matchAll(/engineCall\("(date\.\w+)", \{([^{}]*)\}\)/g)) {
        if (!/(?:^|,)\s*calendar\s*(?:,|$)/.test(call[2])) continue;
        count += 1;
        const before = source.slice(0, call.index);
        const own = before.slice(Math.max(before.lastIndexOf("\n  async function "), before.lastIndexOf("\n  function ")));
        const value = own.match(/\bconst calendar = ([^;\n]+);/)?.[1] ?? "not set in this function";
        if (!value.startsWith("extractCalendarSpec(")) problems.push(`${path}: ${call[1]} takes the calendar ${value}`);
      }
    }
    if (count < 8) problems.push(`expected at least 8 calendar requests (Date modes, mini calendars, Settings checks), found ${count}`);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 2: what the user sees
// ---------------------------------------------------------------------------
async function runDisplayChecks(engine) {
  const area = "display";

  await check(area, "Date calendar summary: no weekend shows the holidays alone, with no leading separator", () => {
    const problems = [];
    for (const locale of ["en", "fr", "de", "ar", "ja"]) {
      setLocale(locale, { persistLocal: false });
      const names = t("cal.shortWeekdays").split("|");
      const holidays = t("cal.noHolidays");
      const satSun = names[5] + "/" + names[6] + DOT + holidays;
      const expected = new Map([[[], holidays], [[5], names[4] + DOT + holidays], [[6, 7], satSun], [[7, 6], satSun]]);
      for (const [weekend, text] of expected) {
        const got = storage.formatCalendarSummary({ dateCalendar: calendarWith(weekend) });
        if (got !== text) problems.push(`${locale} ${show(weekend)}: ${show(got)}, expected ${show(text)}`);
      }
      const custom = [
        { id: "c-0000000a", name: "Company day", kind: "date", date: "2026-05-04" },
        { id: "c-0000000b", name: "Founders", kind: "yearly", month: 9, day: 15 },
      ];
      const withHolidays = { dateCalendar: { ...calendarWith([]), preset: "us", customHolidays: custom } };
      const text = t("modal.settings.presetUs") + " + " + t("cal.customCount", { n: 2 });
      const got = storage.formatCalendarSummary(withHolidays);
      if (got !== text) problems.push(`${locale} no weekend with US holidays and 2 custom: ${show(got)}, expected ${show(text)}`);
    }
    return problems;
  });

  await check(area, "Settings: no weekend shows 7 working days, Custom selected and every day unchecked", () => {
    const problems = [];
    for (const locale of ["en", "fr", "ar"]) {
      setLocale(locale, { persistLocal: false });
      const got = runSyncWeekend({ dateCalendar: calendarWith([]) });
      const expected = expectedControls([]);
      if (!same(got, expected)) problems.push(`${locale}: ${show(got)}, expected ${show(expected)}`);
    }
    setLocale("en", { persistLocal: false });
    if (tp("plural.workingDays", 7) !== "7 working days per week.") problems.push(`English label for 7 is ${show(tp("plural.workingDays", 7))}`);
    return problems;
  });

  await check(area, "Settings: other weekends show their preset, days and working-day count as before", () => {
    const problems = [];
    for (const weekend of [[5], [6, 7], [5, 6], [1, 3], [1, 2, 3, 4, 5, 6]]) {
      const got = runSyncWeekend({ dateCalendar: calendarWith(weekend) });
      const expected = expectedControls(weekend);
      if (!same(got, expected)) problems.push(`${show(weekend)}: ${show(got)}, expected ${show(expected)}`);
    }
    for (const stored of [MISSING, ["x", 9]]) {
      const got = runSyncWeekend({ dateCalendar: calendarWith(stored) });
      if (!same(got, expectedControls([6, 7]))) problems.push(`${show(stored)}: ${show(got)}`);
    }
    return problems;
  });

  await check(area, "mini calendars: no weekend marks no weekday header and no day as weekend", async () => {
    const problems = [];
    const header = /const weekendSet = (new Set\([^;\n]+\));/.exec(CAL_UI)?.[1];
    if (!header) return ["weekday header expression not found in calendar-ui.js"];
    for (const [weekend, days] of [[[], 0], [[6, 7], 8], [[5], 4]]) {
      const spec = specOf(weekend);
      const set = vm.runInNewContext(header, { req: { calendar: spec } }, VM_LIMIT);
      if (!same([...set].sort(), [...weekend].sort())) problems.push(`${show(weekend)}: header marks ${show([...set])}`);
      const grid = await engineCall("date.month_grid", {
        year: 2026, month: 12, firstDayOfWeek: "monday", today: "2026-12-22", rangeStart: null, rangeEnd: null, calendar: spec,
      });
      if (grid.ok !== "true") problems.push(`${show(weekend)}: month grid ${show(grid.error)}`);
      else {
        const marked = grid.result.cells.filter((cell) => cell.inMonth && cell.weekend).length;
        if (marked !== days) problems.push(`${show(weekend)}: ${marked} December days marked weekend, expected ${days}`);
      }
    }
    return problems;
  });

  for (const locale of ["fr", "ar"]) {
    await check(area, `Add / subtract (${locale}): no weekend adds no empty weekend row; 7 working days per week`, async () => {
      setLocale(locale, { persistLocal: false });
      const problems = [];
      for (const weekend of [[], [6, 7]]) {
        const spec = specOf(weekend);
        const res = await engineCall("date.add_subtract", addRequest(spec));
        if (res.ok !== "true") {
          problems.push(`${show(weekend)}: ${show(res.error)}`);
          continue;
        }
        const view = addPresentation(res.result, spec);
        problems.push(...weekendRowProblems(`${show(weekend)} trace`, view.trace, weekend));
        const perWeek = " \u00d7 " + (7 - weekend.length) + " + ";
        const businessRow = view.trace.some((line) => line.startsWith(t("date.business.title") + ":") && line.includes(perWeek));
        if (!businessRow) problems.push(`${show(weekend)}: no business-day row with "${perWeek.trim()}"`);
        const out = runWorkedResult("add", locale, res.result, view);
        problems.push(...weekendRowProblems(`${show(weekend)} steps`, out.steps.split("\n"), weekend));
        if (res.result.resultDate !== (weekend.length ? "2026-12-21" : "2026-12-19")) problems.push(`${show(weekend)}: result ${res.result.resultDate}`);
      }
      return problems;
    });

    await check(area, `Business days (${locale}): no weekend adds no empty weekend row to the steps or copied text`, async () => {
      setLocale(locale, { persistLocal: false });
      const problems = [];
      for (const weekend of [[], [6, 7]]) {
        const spec = specOf(weekend);
        const res = await engineCall("date.business_days", businessRequest(spec));
        if (res.ok !== "true") {
          problems.push(`${show(weekend)}: ${show(res.error)}`);
          continue;
        }
        const view = businessPresentation(res.result, spec);
        problems.push(...weekendRowProblems(`${show(weekend)} trace`, view.trace, weekend));
        problems.push(...weekendRowProblems(`${show(weekend)} copy details`, view.copyDetails, weekend));
        const out = runWorkedResult("business", locale, res.result, view);
        problems.push(...weekendRowProblems(`${show(weekend)} copied text`, out.copy.split("\n"), weekend));
        problems.push(...weekendRowProblems(`${show(weekend)} steps`, out.steps.split("\n"), weekend));
        // Monday 2026-12-14 up to Monday 2026-12-21: 7 business days with no weekend, 5 with Saturday and Sunday.
        if (res.result.businessDays !== (weekend.length ? 5 : 7)) problems.push(`${show(weekend)}: ${res.result.businessDays} business days`);
      }
      return problems;
    });
  }

  await check(area, "English results use the engine's own words: no weekend reads None", async () => {
    const problems = [];
    const spec = specOf([]);
    const add = await engineCall("date.add_subtract", addRequest(spec));
    const biz = await engineCall("date.business_days", businessRequest(spec));
    if (add.ok !== "true" || biz.ok !== "true") return [`engine refused: ${show(add.error || biz.error)}`];
    const addOut = runWorkedResult("add", "en", add.result, addPresentation(add.result, spec));
    const bizOut = runWorkedResult("business", "en", biz.result, businessPresentation(biz.result, spec));
    if (!addOut.steps.includes("Weekend: None (7 working days per week)")) problems.push(`add steps ${show(addOut.steps)}`);
    if (!bizOut.copy.split("\n").includes("Weekend: None")) problems.push(`business copied text ${show(bizOut.copy)}`);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 3: the reported steps in Settings, then a reload
// ---------------------------------------------------------------------------
async function runFlowChecks(engine) {
  const area = "flow";

  await check(area, "Fri only, Custom, uncheck Friday: saves [], shows 7 working days, and the reload adds a Saturday", async () => {
    const desktop = await useDesktop(engine);
    desktop.put(settingsDoc([6, 7]));
    const problems = [];
    const dialog = settingsHandlers(await storage.loadDoc("settings", storage.DEFAULT_SETTINGS));
    await dialog.press("friOnly");
    if (!same(storedWeekend(desktop.stored()), [5])) problems.push(`Fri only saved ${show(storedWeekend(desktop.stored()))}`);
    if (!same(dialog.controls(), expectedControls([5]))) problems.push(`after Fri only: ${show(dialog.controls())}`);
    await dialog.press("custom");
    if (!dialog.controls().customShown) problems.push("Custom did not show the day boxes");
    desktop.requests.length = 0;
    await dialog.setDay(5, false);
    // Settings checks the edited calendar, and the save checks it again.
    const validated = desktop.requests.filter((r) => r.op === "date.validate_calendar").map((r) => r.req.calendar.weekend);
    if (validated.length === 0 || !validated.every((weekend) => same(weekend, []))) {
      problems.push(`Settings asked date-core to check ${show(validated)}, expected []`);
    }
    if (!same(storedWeekend(desktop.stored()), [])) problems.push(`unchecking Friday saved ${show(storedWeekend(desktop.stored()))}`);
    const shown = dialog.controls();
    if (!same(shown, expectedControls([]))) problems.push(`after unchecking Friday: ${show(shown)}, expected ${show(expectedControls([]))}`);

    // Reload: read the document again, then add one business day to Friday 2026-12-18.
    storage.resetStorageCacheForTest();
    const reloaded = await storage.loadDoc("settings", storage.DEFAULT_SETTINGS);
    const spec = storage.extractCalendarSpec(reloaded);
    desktop.requests.length = 0;
    const res = await engineCall("date.add_subtract", addRequest(spec));
    const sent = desktop.requests.find((r) => r.op === "date.add_subtract")?.req.calendar.weekend;
    if (!same(sent, [])) problems.push(`after reload the Add request carried weekend ${show(sent)}`);
    if (outcome(res, "resultDate") !== "2026-12-19") problems.push(`Fri 2026-12-18 + 1 business day = ${outcome(res, "resultDate")}, expected 2026-12-19`);
    if (!same(runSyncWeekend(reloaded), expectedControls([]))) problems.push(`Settings after reload: ${show(runSyncWeekend(reloaded))}`);
    return problems;
  });

  await check(area, "checking a day again from no weekend saves it; the seventh day is refused", async () => {
    const desktop = await useDesktop(engine);
    desktop.put(settingsDoc([]));
    const problems = [];
    const dialog = settingsHandlers(await storage.loadDoc("settings", storage.DEFAULT_SETTINGS));
    if (!same(dialog.controls(), expectedControls([]))) problems.push(`opened with ${show(dialog.controls())}`);
    await dialog.setDay(5, true);
    if (!same(storedWeekend(desktop.stored()), [5])) problems.push(`checking Friday saved ${show(storedWeekend(desktop.stored()))}`);
    await dialog.setDay(5, false);
    if (!same(storedWeekend(desktop.stored()), [])) problems.push(`unchecking Friday again saved ${show(storedWeekend(desktop.stored()))}`);
    for (const iso of [1, 2, 3, 4, 5, 6]) await dialog.setDay(iso, true);
    if (!same(storedWeekend(desktop.stored()), [1, 2, 3, 4, 5, 6])) problems.push(`six days saved ${show(storedWeekend(desktop.stored()))}`);
    await dialog.setDay(7, true);
    const after = dialog.controls();
    const kept = storedWeekend(desktop.stored());
    if (!same(kept, [1, 2, 3, 4, 5, 6])) problems.push(`the seventh day changed the store to ${show(kept)}`);
    if (after.error !== t("modal.settings.weekendError")) problems.push(`no refusal shown (${show(after.error)})`);
    if (after.checked.includes(7)) problems.push("the seventh day box stayed checked");
    if (after.label !== tp("plural.workingDays", 1)) problems.push(`label ${show(after.label)}`);
    return problems;
  });

  await check(area, "the Sat/Sun button still replaces no weekend", async () => {
    const desktop = await useDesktop(engine);
    desktop.put(settingsDoc([]));
    const dialog = settingsHandlers(await storage.loadDoc("settings", storage.DEFAULT_SETTINGS));
    await dialog.press("satSun");
    const problems = [];
    if (!same(storedWeekend(desktop.stored()), [6, 7])) problems.push(`saved ${show(storedWeekend(desktop.stored()))}`);
    if (!same(dialog.controls(), expectedControls([6, 7]))) problems.push(`shows ${show(dialog.controls())}`);
    return problems;
  });
}

// ---------------------------------------------------------------------------
// PART 4: save, reload, export and import on both storage profiles
// ---------------------------------------------------------------------------
async function reload() {
  storage.resetStorageCacheForTest();
  return storage.loadDoc("settings", storage.DEFAULT_SETTINGS);
}
// Problems with a reloaded document: the stored weekend must come back as written, the
// calendar must carry the expected weekend, and the Date requests must use it.
async function readBackProblems(where, profile, doc, c) {
  const problems = [];
  if (!same(storedWeekend(doc), c.stored)) problems.push(`${where}: stored weekend came back as ${show(storedWeekend(doc))}`);
  const spec = storage.extractCalendarSpec(doc);
  if (!same(spec.weekend, c.weekend)) problems.push(`${where}: calendar weekend ${show(spec.weekend)}, expected ${show(c.weekend)}`);
  if (profile.requests) profile.requests.length = 0;
  const add = await engineCall("date.add_subtract", addRequest(spec));
  const biz = await engineCall("date.business_days", businessRequest(spec));
  if (profile.requests) {
    const sent = profile.requests.filter((r) => r.op === "date.add_subtract" || r.op === "date.business_days").map((r) => r.req.calendar.weekend);
    if (!same(sent, [c.weekend, c.weekend])) problems.push(`${where}: requests carried ${show(sent)}`);
  }
  if (c.error) {
    if (add.error?.code !== c.error || biz.error?.code !== c.error) {
      problems.push(`${where}: expected ${c.error}, got ${outcome(add, "resultDate")} / ${outcome(biz, "businessDays")}`);
    }
  } else {
    if (outcome(add, "resultDate") !== c.next) problems.push(`${where}: +1 business day = ${outcome(add, "resultDate")}, expected ${c.next}`);
    if (outcome(biz, "businessDays") !== c.business) problems.push(`${where}: business days = ${outcome(biz, "businessDays")}, expected ${c.business}`);
  }
  const label = runSyncWeekend(doc).label;
  if (label !== tp("plural.workingDays", 7 - c.weekend.length)) problems.push(`${where}: Settings shows ${show(label)}`);
  return problems;
}

async function runStorageChecks(engine) {
  const area = "storage";
  for (const useProfile of [useDesktop, useBrowser]) {
    for (const c of CASES) {
      await check(area, `${useProfile === useDesktop ? "desktop" : "browser"}: ${c.name} ${show(c.stored)} - reload, export and import`, async () => {
        const profile = await useProfile(engine);
        profile.put(settingsDoc(c.stored));
        const problems = [];
        const loaded = await reload();
        problems.push(...(await readBackProblems("reload", profile, loaded, c)));

        // Export the document the app holds, then import the file (main.js: preflight,
        // settings.validate, then a replacing save), then reload again.
        const text = JSON.stringify(core.buildExportBundle({ appVersion: "3.0.0", settings: loaded }), null, 2);
        const exported = JSON.parse(text).parts.settings;
        if (!same(storedWeekend(exported), c.stored)) problems.push(`export wrote weekend ${show(storedWeekend(exported))}`);
        const preflight = await core.validateImportBundle(text, (op, payload) => engineCall(op, payload));
        if (!preflight.ok) return [...problems, `import refused: ${preflight.code} ${preflight.message}`];
        const checked = await engineCall("settings.validate", { ...preflight.bundle.settings });
        if (checked.ok !== "true") return [...problems, `import validation refused: ${show(checked.error)}`];
        profile.put(settingsDoc([6, 7]));
        if (!(await storage.saveDoc("settings", checked.result.doc, { replace: true }))) return [...problems, "import save refused"];
        problems.push(...(await readBackProblems("import", profile, await reload(), c)));
        return problems;
      });
    }

    // The Settings dialog saves a weekend through a calendar edit (updateSettings).
    for (const c of ["Fri only", "usual weekend", "no weekend", "all seven days"].map(caseNamed)) {
      await check(area, `${useProfile === useDesktop ? "desktop" : "browser"}: Settings saves ${c.name} ${show(c.stored)} and reads it back`, async () => {
        const profile = await useProfile(engine);
        profile.put(settingsDoc(c.name === "usual weekend" ? [5] : [6, 7]));
        const before = storedWeekend(profile.stored());
        const saved = await storage.saveSettings({ dateCalendar: (current) => ({ ...current, weekend: structuredClone(c.stored) }) });
        const problems = [];
        if (c.error) {
          // date-core refuses the calendar, so nothing is written.
          if (saved) problems.push(`saved ${show(storedWeekend(saved))}`);
          if (!same(storedWeekend(profile.stored()), before)) problems.push(`store changed to ${show(storedWeekend(profile.stored()))}`);
          return problems;
        }
        if (!saved) return ["save refused"];
        problems.push(...(await readBackProblems("save", profile, await reload(), c)));
        return problems;
      });
    }
  }
}

// ---------------------------------------------------------------------------
// PART 5: engine controls (no app code)
// ---------------------------------------------------------------------------
async function runEngineChecks(engine) {
  const area = "engine";
  const cal = (weekend) => ({ ...structuredClone(storage.DEFAULT_CALENDAR), weekend });
  for (const [weekend, expected] of [[[], "2026-12-19"], [[6, 7], "2026-12-21"]]) {
    await check(area, `one business day after Fri 2026-12-18 with weekend ${show(weekend)} is ${expected}`, () => {
      const res = engine.call("date.add_subtract", addRequest(cal(weekend)));
      return outcome(res, "resultDate") === expected ? [] : [`got ${outcome(res, "resultDate")}`];
    });
  }
  await check(area, "business days 2026-12-14 to 2026-12-21: 7 with no weekend, 5 with Saturday and Sunday", () => {
    const none = outcome(engine.call("date.business_days", businessRequest(cal([]))), "businessDays");
    const usual = outcome(engine.call("date.business_days", businessRequest(cal([6, 7]))), "businessDays");
    return none === 7 && usual === 5 ? [] : [`no weekend ${none}, Sat/Sun ${usual}`];
  });
}

async function main() {
  const started = Date.now();
  const engine = await loadEngine();
  // Each part starts in the desktop profile, which records the engine requests.
  const parts = [
    ["spec", "Part 1: the calendar sent to date-core", runSpecChecks],
    ["display", "Part 2: what the user sees", runDisplayChecks],
    ["flow", "Part 3: Fri only, Custom, uncheck Friday, reload", runFlowChecks],
    ["storage", "Part 4: save, reload, export and import", runStorageChecks],
    ["engine", "Part 5: engine controls", runEngineChecks],
  ];
  for (const [name, title, run] of parts) {
    if (ONLY !== null && ONLY !== name) continue;
    console.log(title);
    await useDesktop(engine);
    await run(engine);
  }
  const summary = Object.entries(tally).map(([area, n]) => `${area}=${n.passed}/${n.passed + n.failed}`).join(" ");
  const seconds = ((Date.now() - started) / 1000).toFixed(2);
  if (failed.length > 0) {
    console.error(`date-weekend-qa FAIL: ${failed.length} check(s) failed (${summary}) in ${seconds} s`);
    process.exit(1);
  }
  console.log(`date-weekend-qa OK: ${summary} in ${seconds} s`);
}

main().catch((err) => {
  console.error(`date-weekend-qa FAIL: ${err.stack || err.message}`);
  process.exit(1);
});

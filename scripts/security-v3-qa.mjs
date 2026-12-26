#!/usr/bin/env node
// SA3-07 · v3.0.0 security, crash-resilience and adversarial boundary QA (zero external dependencies).
// Requires target/engine/engine.wasm and target/web (run build-wasm.mjs and build-web.mjs first).
//
//   node scripts/security-v3-qa.mjs               static policy + Node/WASM probes + headless Chromium fault injection
//   node scripts/security-v3-qa.mjs --no-browser  static policy + Node/WASM probes only
//
// Parts:
//   1. Static policy: Tauri capabilities, desktop/web/single-file/manual CSPs, GitHub Action pinning,
//      checkout credentials and HTML/JS injection sinks.
//   2. Node: CSV formula-injection neutralization, import validation of truncated, corrupt, newer,
//      oversized (> 128 MiB) and prototype-pollution bundles, and protected-history caps.
//   3. WASM: every closed pcalc-api op against malformed, nested, polluted and non-UTF-8 requests.
//   4. Browser: mid-import quota failures with full rollback, session quota banner, truncated and
//      oversized imports, newer-schema read-only guards, protected-history overflow, XSS and
//      prototype-pollution payloads in imported data and URL parameters (including legacy ?mini=).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import {
  MAX_BUNDLE_IMPORT_BYTES,
  MAX_HISTORY_PROTECTED,
  buildExportBundle,
  buildHistoryCsv,
  enforceHistoryCaps,
  escapeCsvRow,
  sanitizeCsvCell,
  setOwnEntry,
  validateImportBundle,
} from "../web/src/storage-core.js";
import { startStaticServer } from "./serve-web.mjs";
import { launchCdpBrowser } from "./browser-boot.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");
const OUT_WEB = join(ROOT, "target", "web");
const NO_BROWSER = process.argv.includes("--no-browser");
const counts = { static: 0, node: 0, wasm: 0, browser: 0 };

function check(area, cond, message) {
  if (!cond) throw new Error(`[${area}] ${message}`);
  counts[area] += 1;
}

const rel = (p) => relative(ROOT, p).split("\\").join("/");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

function walk(dir, filter, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, filter, out);
    else if (filter(p)) out.push(p);
  }
  return out;
}

// ===========================================================================
// PART 1: Static policy
// ===========================================================================
function cspDirectives(csp) {
  const map = new Map();
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length) map.set(tokens[0].toLowerCase(), tokens.slice(1));
  }
  return map;
}

function assertOfflineCsp(label, csp, { wasmEval = false, blob = false, frameAncestors = false } = {}) {
  const d = cspDirectives(csp);
  check("static", isDeepStrictEqual(d.get("connect-src"), ["'none'"]), `${label}: connect-src must be exactly 'none' (got ${d.get("connect-src")})`);
  for (const name of ["object-src", "base-uri", "form-action", ...(frameAncestors ? ["frame-ancestors"] : [])]) {
    check("static", isDeepStrictEqual(d.get(name), ["'none'"]), `${label}: ${name} must be 'none'`);
  }
  check("static", d.has("default-src") && d.has("script-src"), `${label}: default-src and script-src must be explicit`);
  const allowed = (name, s) => {
    if (s === "'self'" || s === "'none'" || /^'sha256-[A-Za-z0-9+/]+=*'$/.test(s)) return true;
    if (s === "'wasm-unsafe-eval'") return wasmEval && name === "script-src";
    if (s === "data:") return name === "img-src";
    if (s === "blob:") return blob && (name === "script-src" || name === "worker-src");
    return false;
  };
  for (const [name, sources] of d) {
    for (const s of sources) check("static", allowed(name, s), `${label}: ${name} must not allow ${s}`);
  }
}

function metaCsp(file) {
  const html = readFileSync(file, "utf8");
  const m = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  check("static", Boolean(m), `${rel(file)}: missing Content-Security-Policy meta`);
  return m[1];
}

function runStaticPolicyChecks() {
  // Tauri capabilities: empty permission list, closed window labels.
  const capDir = join(ROOT, "src-tauri", "capabilities");
  const capFiles = readdirSync(capDir).filter((f) => f.endsWith(".json"));
  check("static", capFiles.length >= 1, "src-tauri/capabilities must contain the default capability");
  for (const f of capFiles) {
    const cap = JSON.parse(readFileSync(join(capDir, f), "utf8"));
    check("static", Array.isArray(cap.permissions) && cap.permissions.length === 0, `${f}: permissions must be []`);
    check("static", Array.isArray(cap.windows) && cap.windows.every((w) => ["main", "mini", "mini-*"].includes(w)),
      `${f}: windows must stay within main, mini and mini-*`);
    check("static", !cap.remote, `${f}: remote URL capabilities are not allowed`);
  }

  // Desktop CSP.
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  const sec = conf.app?.security || {};
  check("static", typeof sec.csp === "string", "tauri.conf.json: app.security.csp must be a string");
  assertOfflineCsp("tauri.conf.json", sec.csp, { frameAncestors: true });
  check("static", !sec.dangerousDisableAssetCspModification && !sec.devCsp, "tauri.conf.json: CSP must not be disabled or overridden");
  check("static", !("dangerousRemoteDomainIpcAccess" in sec), "tauri.conf.json: remote IPC access must stay unset");

  // Web, single-file and manual CSPs (built outputs plus the checked-in manual).
  const builtIndex = join(OUT_WEB, "index.html");
  const single = join(ROOT, "target", "web-single", "portable-calculator-tool.html");
  check("static", existsSync(builtIndex) && existsSync(single), "Missing target/web or target/web-single — run `node scripts/build-web.mjs` first.");
  assertOfflineCsp("target/web/index.html", metaCsp(builtIndex), { wasmEval: true });
  assertOfflineCsp("target/web-single", metaCsp(single), { wasmEval: true, blob: true });
  for (const manual of [join(ROOT, "web", "manual", "index.html"), join(OUT_WEB, "manual", "index.html")]) {
    assertOfflineCsp(rel(manual), metaCsp(manual));
  }

  // GitHub Actions: SHA-pinned, no persisted credentials, read-only default token, no pull_request_target.
  const wfDir = join(ROOT, ".github", "workflows");
  let usesCount = 0;
  let checkoutCount = 0;
  for (const f of readdirSync(wfDir).filter((n) => /\.ya?ml$/.test(n))) {
    const lines = readFileSync(join(wfDir, f), "utf8").split(/\r?\n/);
    check("static", !lines.some((l) => /^\s*pull_request_target\s*:/.test(l)), `${f}: pull_request_target is not allowed`);
    const topPerm = lines.findIndex((l) => /^permissions\s*:/.test(l));
    check("static", topPerm >= 0, `${f}: top-level permissions block is required`);
    if (f === "ci.yml") {
      check("static", /^\s+contents\s*:\s*read\s*$/.test(lines[topPerm + 1] || "") && !/:\s*write/.test(lines[topPerm + 2] || ""),
        "ci.yml: top-level permissions must be contents: read only");
    }
    lines.forEach((line, i) => {
      const m = line.match(/^\s*(?:-\s*)?uses\s*:\s*([^\s#]+)/);
      if (!m) return;
      usesCount += 1;
      const ref = m[1];
      check("static", ref.startsWith("./") || /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(ref), `${f}:${i + 1}: action must be pinned to a 40-character SHA (${ref})`);
      if (/^actions\/checkout@/.test(ref)) {
        checkoutCount += 1;
        const indent = line.search(/\S/);
        let found = false;
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j];
          if (next.trim() && next.search(/\S/) <= indent) break;
          if (/^\s*persist-credentials\s*:\s*false\s*$/.test(next)) found = true;
        }
        check("static", found, `${f}:${i + 1}: actions/checkout must set persist-credentials: false`);
      }
    });
  }
  check("static", usesCount >= 10 && checkoutCount >= 2, `expected pinned actions and checkouts in workflows (uses=${usesCount}, checkouts=${checkoutCount})`);

  // HTML/JS injection sinks (defense in depth alongside check-web.mjs).
  const sinkPatterns = [
    [/\.(?:inner|outer)HTML\s*\+?=/, "innerHTML/outerHTML assignment"],
    [/\binsertAdjacentHTML\s*\(/, "insertAdjacentHTML"],
    [/\bdocument\.write(?:ln)?\s*\(/, "document.write"],
    [/\bcreateContextualFragment\s*\(/, "createContextualFragment"],
    [/(?<![.\w])eval\s*\(/, "eval"],
    [/\bnew\s+Function\s*\(/, "new Function"],
    [/\bset(?:Timeout|Interval)\s*\(\s*["'`]/, "string timer"],
    [/\bsrcdoc\b/, "srcdoc"],
    [/["'`]javascript:/i, "javascript: URL"],
  ];
  const sources = [
    ...walk(join(ROOT, "web", "src"), (p) => p.endsWith(".js") && !p.endsWith("i18n-catalogs.js")),
    ...walk(join(ROOT, "web", "manual"), (p) => p.endsWith(".js")),
  ];
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    for (const [re, label] of sinkPatterns) check("static", !re.test(text), `${rel(file)}: forbidden sink (${label})`);
  }
  check("static", sources.length >= 40, `expected the web sources to be scanned (found ${sources.length})`);

  // Every CSV builder must route through the shared formula-injection guard.
  const csvBuilders = sources.filter((f) => /text\/csv|escapeCsvRow|\.csv["'`]/.test(readFileSync(f, "utf8")));
  for (const file of csvBuilders) {
    const text = readFileSync(file, "utf8");
    const guarded = /escapeCsvRow|sanitizeCsvCell|buildHistoryCsv|worksheetCsvText|exportCsv\(|accept\s*:\s*["'`]\.csv/.test(text);
    check("static", guarded, `${rel(file)}: CSV output must use escapeCsvRow/sanitizeCsvCell or a guarded builder`);
  }
}

// ===========================================================================
// PART 2: Node probes (CSV, import validation, caps)
// ===========================================================================
const CSV_PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const CSV_TRIGGER = /^[=+\-@\t\r]/;

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\r" && text[i + 1] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; i++; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function assertCsvSafe(area, label, text) {
  let cells = 0;
  for (const row of parseCsv(text)) {
    for (const value of row) {
      cells += 1;
      check(area, !CSV_TRIGGER.test(value) || CSV_PLAIN_NUMBER.test(value), `${label}: unneutralized formula cell ${JSON.stringify(value)}`);
    }
  }
  return cells;
}

const now = Date.now();
function historyRow(id, extra = {}) {
  return {
    id, tool: "percent", calculator: "change", expression: "150 -> 180", result: "20.00% increase",
    timestampMs: now - 60_000, pinned: false, mark: null, savedBy: "manual", surface: "main", parentId: null,
    note: null, ref: { traceLines: ["((180 - 150) / 150) * 100"] }, inputs: { originalValue: "150", newValue: "180" },
    ...extra,
  };
}
const noteDoc = (id, headline = "Note", body = "Body") => ({ schemaVersion: 1, id, headline, body, updatedAtMs: now });
const countdown = (id, title = "Release") => ({ id, title, targetDate: "2027-01-15", mark: "milestone", note: null });
function listFile(first) {
  const lists = Array.from({ length: 26 }, () => ({ name: "", values: [], colors: [] }));
  lists[0] = { name: "", values: [], colors: [], ...first };
  return { version: 1, lists };
}
const geoDoc = (label = "") => ({ version: 1, revision: "sa3-" + label, figure: { objects: [], measures: [], constraints: [] }, animation: null });
const project = (extra = {}) => ({ projectVersion: 1, memoryBank: null, scientificSession: null, statListFiles: {}, geometryFigures: {}, ...extra });

async function runNodeProbes(wasmCall) {
  const validator = async (op, payload) => JSON.parse(wasmCall(op, JSON.stringify(payload)).text);

  // CSV formula-injection neutralization with numeric literals preserved.
  const attacks = ["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1", "\r=1", "=HYPERLINK(\"http://example.invalid\",\"x\")",
    "-2+3+cmd|' /C calc'!A0", "=", "+", "-", "@", "--1", "+-1", "-1e5x", "-.5.5", "-1,2", "@@", "+0x10", "-Infinity", "=-2"];
  for (const s of attacks) {
    const out = sanitizeCsvCell(s);
    const value = parseCsv(out)[0]?.[0] ?? "";
    check("node", value === "'" + s, `CSV trigger ${JSON.stringify(s)} must be neutralized (got ${JSON.stringify(out)})`);
  }
  for (const n of ["-2", "+3", "-0.5", "-.5", "+1.5e-3", "-1E+10", "0", "42", "-7.", "123.456"]) {
    check("node", sanitizeCsvCell(n) === n, `numeric literal ${n} must stay numeric (got ${sanitizeCsvCell(n)})`);
  }
  check("node", sanitizeCsvCell('a"b') === '"a""b"' && sanitizeCsvCell("a,b") === '"a,b"' && sanitizeCsvCell("a\nb") === '"a\nb"',
    "CSV cells with quotes, commas or newlines must be RFC 4180 quoted");
  check("node", escapeCsvRow(["=x", "-2", "a,b", null]) === "'=x,-2,\"a,b\",", "escapeCsvRow must neutralize each cell");
  const historyCsv = buildHistoryCsv(
    [historyRow("-1+1", { calculator: "\t=evil", expression: "=cmd|' /C calc'!A0", result: "-5", note: { headline: "@SUM(1)", hasBody: true }, pinned: true })],
    new Map([["-1+1", noteDoc("-1+1", "@SUM(1)", "+1\n=2")]]),
    "instrumentState"
  );
  const historyCells = assertCsvSafe("node", "History CSV", historyCsv);
  check("node", historyCsv.includes(",-5,"), "History CSV must keep a negative numeric result numeric");
  check("node", historyCells >= 24, "History CSV must contain the header and data rows");

  // Import validation: baseline, truncated, wrong roots, wrong format.
  const base = buildExportBundle({
    appVersion: "3.0.0",
    countdowns: { schemaVersion: 1, items: [countdown("cd-n1")] },
    historyEntries: [historyRow("h-n1", { pinned: true, note: { headline: "Q4", hasBody: true } })],
    notes: [noteDoc("h-n1", "Q4", "Body")],
    project: project({ memoryBank: { slots: [{ value: "42" }] }, statListFiles: { 1: listFile({ values: ["-2", "3.5"], colors: [0, 1] }) }, geometryFigures: { alpha: geoDoc("a") } }),
  });
  const baseText = JSON.stringify(base);
  const expectCode = async (label, text, code) => {
    let res;
    try {
      res = await validateImportBundle(text, validator);
    } catch (err) {
      throw new Error(`[node] ${label}: validateImportBundle threw ${err?.message || err}`);
    }
    if (code === "ok") check("node", res.ok === true, `${label}: expected ok, got ${JSON.stringify(res).slice(0, 300)}`);
    else check("node", res.ok === false && res.code === code, `${label}: expected ${code}, got ${JSON.stringify(res).slice(0, 300)}`);
    return res;
  };
  await expectCode("baseline v2 bundle", baseText, "ok");
  for (const cut of [0, 1, Math.floor(baseText.length / 3), Math.floor(baseText.length / 2), baseText.length - 1]) {
    await expectCode(`truncated at ${cut}`, baseText.slice(0, cut), "invalid_json");
  }
  for (const root of ["null", "[]", "42", '"bundle"', "true"]) await expectCode(`root ${root}`, root, "invalid_bundle");
  await expectCode("unknown format", JSON.stringify({ ...base, bundleFormat: "other" }), "unknown_format");

  // Newer schemas anywhere are rejected before any write.
  const mutate = (fn) => { const b = structuredClone(base); fn(b); return JSON.stringify(b); };
  const newer = {
    "bundleVersion 3": (b) => { b.bundleVersion = 3; },
    "schemaVersion 2": (b) => { b.schemaVersion = 2; },
    "projectVersion 2": (b) => { b.parts.project.projectVersion = 2; },
    "list file version 2": (b) => { b.parts.project.statListFiles["1"].version = 2; },
    "geometry figure version 2": (b) => { b.parts.project.geometryFigures.alpha.version = 2; },
    "note schemaVersion 7": (b) => { b.parts.notes[0].schemaVersion = 7; },
    "countdowns schemaVersion 5": (b) => { b.parts.countdowns.schemaVersion = 5; },
    "history schemaVersion 4": (b) => { b.parts.history.schemaVersion = 4; },
    "settings schemaVersion 9": (b) => { b.parts.settings = { schemaVersion: 9 }; },
  };
  for (const [label, fn] of Object.entries(newer)) await expectCode(label, mutate(fn), "newer_schema");

  // Corrupt v2 project parts.
  await expectCode("21 memory slots", mutate((b) => { b.parts.project.memoryBank.slots = Array.from({ length: 21 }, () => ({ value: "1" })); }), "invalid_memory_bank");
  await expectCode("memory slot too long", mutate((b) => { b.parts.project.memoryBank.slots = [{ value: "9".repeat(193) }]; }), "invalid_memory_bank");
  await expectCode("25 lists", mutate((b) => { b.parts.project.statListFiles["1"].lists.pop(); }), "invalid_stat_lists");
  await expectCode("formula list value", mutate((b) => { b.parts.project.statListFiles["1"].lists[0].values = ["=1+1"]; b.parts.project.statListFiles["1"].lists[0].colors = [0]; }), "invalid_stat_lists");
  await expectCode("list file 7", mutate((b) => { b.parts.project.statListFiles["7"] = listFile({}); }), "invalid_stat_lists");
  await expectCode("geometry without figure", mutate((b) => { delete b.parts.project.geometryFigures.alpha.figure; }), "invalid_geometry_figures");
  await expectCode("201 geometry figures", mutate((b) => { for (let i = 0; i < 201; i++) b.parts.project.geometryFigures["g" + i] = geoDoc(); }), "invalid_geometry_figures");
  await expectCode("geometry control name", mutate((b) => { b.parts.project.geometryFigures["a\u0007"] = geoDoc(); }), "invalid_geometry_figures");
  await expectCode("session without tab", mutate((b) => { b.parts.project.scientificSession = { app: "x", calculator: {}, options: {}, graph: {}, forms: {} }; }), "invalid_scientific_session");
  await expectCode("history entry without id", mutate((b) => { delete b.parts.history.entries[0].id; }), "invalid_history_entry");
  await expectCode("history entry unknown field", mutate((b) => { b.parts.history.entries[0].script = "<img src=x>"; }), "invalid_history_entry");
  await expectCode("note body over 6 MiB", mutate((b) => { b.parts.notes[0].body = "a".repeat(6 * 1024 * 1024 + 1); }), "note_too_large");

  // Size gate precedes parsing and counts UTF-8 bytes exactly (128 MiB).
  await expectCode("128 MiB + 1 B", "x".repeat(MAX_BUNDLE_IMPORT_BYTES + 1), "bundle_too_large");
  await expectCode("exactly 128 MiB", "x".repeat(MAX_BUNDLE_IMPORT_BYTES), "invalid_json");
  await expectCode("128 MiB + 1 B of two-byte UTF-8", "\u00e9".repeat(MAX_BUNDLE_IMPORT_BYTES / 2) + "x", "bundle_too_large");

  // Prototype pollution: own "__proto__"/"constructor"/"prototype" keys at every level stay inert.
  const protoNames = Object.getOwnPropertyNames(Object.prototype).sort();
  const pollute = '"__proto__":{"pctPolluted":"yes"},"constructor":{"prototype":{"pctPolluted":"ctor"}},"prototype":{"pctPolluted":"proto"},';
  const inject = (text, anchor) => {
    check("node", text.includes(anchor), `pollution anchor ${anchor} missing`);
    return text.replace(anchor, anchor + pollute);
  };
  await expectCode("polluted root", inject(baseText, "{"), "ok");
  await expectCode("polluted parts", inject(baseText, '"parts":{'), "ok");
  await expectCode("polluted project", inject(baseText, '"project":{'), "ok");
  await expectCode("polluted history entry", inject(baseText, '"entries":[{'), "invalid_history_entry");
  await expectCode("polluted note", inject(baseText, '"notes":[{'), "invalid_note");
  await expectCode("polluted settings", baseText.replace('"settings":null', '"settings":{' + pollute + '"schemaVersion":2}'), "invalid_settings");
  await expectCode("polluted list files", inject(baseText, '"statListFiles":{'), "invalid_stat_lists");
  const slotRes = await expectCode("polluted memory slot", baseText.replace('{"value":"42"}', '{"value":"42",' + pollute.slice(0, -1) + "}"), "ok");
  const slot = slotRes.bundle.project.memoryBank.slots[0];
  check("node", isDeepStrictEqual(Object.keys(slot), ["value"]) && Object.getPrototypeOf(slot) === Object.prototype, "memory slot must be rebuilt from known fields only");
  const geoRes = await expectCode("reserved geometry names", mutate((b) => {
    for (const name of ["__proto__", "constructor", "prototype", "toString"]) setOwnEntry(b.parts.project.geometryFigures, name, geoDoc(name));
  }), "ok");
  const figures = geoRes.bundle.project.geometryFigures;
  check("node", Object.getPrototypeOf(figures) === Object.prototype, "geometry figure map prototype must stay Object.prototype");
  check("node", isDeepStrictEqual(Object.keys(figures).sort(), ["__proto__", "alpha", "constructor", "prototype", "toString"]),
    `every geometry figure, including "__proto__", must survive validation as an own entry (got ${Object.keys(figures)})`);
  check("node", JSON.parse(JSON.stringify(figures))["__proto__"]?.revision === "sa3-__proto__", "figure named __proto__ must round-trip through JSON");
  check("node", ({}).pctPolluted === undefined && !Object.prototype.hasOwnProperty.call(Object.prototype, "pctPolluted") &&
    isDeepStrictEqual(Object.getOwnPropertyNames(Object.prototype).sort(), protoNames) && [].pctPolluted === undefined,
    "Object.prototype must not be polluted by any import probe");

  // Protected history is never silently evicted; overflow is flagged instead.
  const rows = [];
  for (let i = 0; i < MAX_HISTORY_PROTECTED + 1; i++) rows.push({ id: "p" + i, timestampMs: i, pinned: i % 3 === 0, mark: i % 3 === 1 ? "star" : null, note: i % 3 === 2 ? { headline: "n", hasBody: false } : null });
  for (let i = 0; i < 2500; i++) rows.push({ id: "u" + i, timestampMs: 10_000 + i, pinned: false, mark: null, note: null });
  const capped = enforceHistoryCaps(rows);
  check("node", capped.protectedCount === MAX_HISTORY_PROTECTED + 1 && capped.protectedCapExceeded === true, "protected overflow must be flagged, not evicted");
  check("node", capped.evictedIds.length === 500 && capped.evictedIds.every((id) => id.startsWith("u")), "only the oldest unprotected rows may be evicted");
  return { base };
}

// ===========================================================================
// PART 3: WASM pcalc-api boundary probes
// ===========================================================================
async function createWasmCaller() {
  if (!existsSync(ENGINE_WASM)) throw new Error("Missing target/engine/engine.wasm — run `node scripts/build-wasm.mjs` first.");
  const bytes = readFileSync(ENGINE_WASM);
  let exp = null;
  const instantiate = async () => { exp = (await WebAssembly.instantiate(bytes, {})).instance.exports; };
  await instantiate();
  const enc = new TextEncoder();
  const dec = new TextDecoder("utf-8", { fatal: true });
  let traps = 0;
  function rawCall(opBytes, reqBytes, mismatch = 0) {
    try {
      const ptr = exp.pc_in(opBytes.length + reqBytes.length);
      if (ptr === 0) return { text: null, zeroPtr: true };
      const mem = new Uint8Array(exp.memory.buffer, ptr, opBytes.length + reqBytes.length);
      mem.set(opBytes, 0);
      mem.set(reqBytes, opBytes.length);
      const outLen = exp.pc_call(opBytes.length, reqBytes.length + mismatch);
      const outPtr = exp.pc_out();
      return { text: dec.decode(new Uint8Array(exp.memory.buffer, outPtr, outLen)) };
    } catch (err) {
      traps += 1;
      return { trap: String(err?.message || err) };
    }
  }
  const call = (op, req) => rawCall(enc.encode(op), typeof req === "string" ? enc.encode(req) : req);
  return { call, rawCall, exports: () => exp, instantiate, traps: () => traps, enc };
}

async function runWasmProbes(wasm) {
  const ops = [...read("crates/pcalc-api/src/lib.rs").matchAll(/"([A-Za-z0-9_.]+)"\s*=>\s*Some\(Op::/g)].map((m) => m[1]);
  check("wasm", ops.length >= 60 && new Set(ops).size === ops.length, `expected the closed op list (found ${ops.length})`);

  const deepArray = "[".repeat(20000) + "]".repeat(20000);
  const deepObject = '{"a":'.repeat(10000) + "1" + "}".repeat(10000);
  const payloads = [
    ["empty", ""], ["null", "null"], ["array", "[]"], ["number", "42"], ["string", '"x"'], ["object", "{}"],
    ["__proto__", '{"__proto__":{"pctPolluted":1}}'], ["constructor", '{"constructor":{"prototype":{"pctPolluted":1}}}'],
    ["deep array", deepArray], ["deep object", deepObject],
    ["huge numbers", '{"value":1e999999,"x":-1e999999,"n":123456789012345678901234567890}'],
    ["NaN token", '{"x":NaN}'], ["lone surrogate", '{"x":"\\ud800"}'], ["duplicate keys", '{"a":1,"a":2}'],
    ["trailing bytes", "{} trailing"], ["BOM", "\ufeff{}"], ["NUL escape", '{"x":"\\u0000"}'], ["raw control", "{\u0001}"],
    ["markup strings", '{"expression":"<img src=x onerror=alert(1)>","input":"<script>alert(1)</script>","value":"\\"><svg onload=1>"}'],
    ["invalid UTF-8", Uint8Array.of(0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d)],
    ["overlong UTF-8", Uint8Array.of(0x7b, 0x22, 0xc0, 0xaf, 0x22, 0x7d)],
  ];
  let structured = 0;
  for (const op of ops) {
    for (const [label, payload] of payloads) {
      const res = wasm.call(op, payload);
      check("wasm", !res.trap, `${op} × ${label}: WASM trapped (${res.trap})`);
      let env;
      try { env = JSON.parse(res.text); } catch { env = null; }
      check("wasm", env && (env.ok === "true" || (env.ok === "false" && typeof env.error?.code === "string")),
        `${op} × ${label}: response must be a structured envelope (got ${String(res.text).slice(0, 200)})`);
      structured += 1;
    }
  }
  for (const name of ["", "__proto__", "constructor", "toString", "hasOwnProperty", "DATE.DAYS_BETWEEN", "date.days_between ",
    "date.days_between\u0000", "../../etc/passwd", "<script>", "x".repeat(64), "x".repeat(65)]) {
    const res = wasm.call(name, "{}");
    check("wasm", !res.trap, `unknown op ${JSON.stringify(name)} trapped`);
    const env = JSON.parse(res.text);
    check("wasm", env.ok === "false" && ["unknown_op", "request_too_large"].includes(env.error?.code),
      `unknown op ${JSON.stringify(name).slice(0, 40)} must return unknown_op (got ${res.text.slice(0, 160)})`);
  }
  // ABI misuse: oversized reservation and mismatched lengths.
  const exp = wasm.exports();
  const MAX_INPUT = 64 + 8 * 1024 * 1024;
  check("wasm", exp.pc_in(MAX_INPUT + 1) === 0 && exp.pc_in(0xffffffff) === 0, "pc_in must refuse reservations above the input ceiling");
  const mismatch = wasm.rawCall(wasm.enc.encode("meta.versions"), wasm.enc.encode("{}"), 7);
  check("wasm", !mismatch.trap && JSON.parse(mismatch.text).error?.code === "invalid_request", "mismatched pc_call lengths must return invalid_request");
  const healthy = JSON.parse(wasm.call("date.days_between", JSON.stringify({ startDate: "2024-01-01", endDate: "2024-12-31", includeEndDay: false })).text);
  check("wasm", healthy.ok === "true", "engine must stay healthy after adversarial probes");
  check("wasm", wasm.traps() === 0, `no probe may trap the WASM engine (traps=${wasm.traps()})`);
  return { ops: ops.length, structured };
}

// ===========================================================================
// PART 4: Headless Chromium fault injection on the real web app
// ===========================================================================
const PAGE_HELPERS = `(() => {
  const openDb = () => new Promise((res, rej) => {
    const r = indexedDB.open("portable-calculator-tool-v1", 2);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const all = (db, store) => new Promise((res, rej) => {
    const q = db.transaction(store).objectStore(store).getAll();
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
  const getDoc = (db, key) => new Promise((res, rej) => {
    const q = db.transaction("docs").objectStore("docs").get(key);
    q.onsuccess = () => res(q.result ?? null);
    q.onerror = () => rej(q.error);
  });
  const parse = (raw) => { try { return typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return raw; } };
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  window.__sa3 = {
    async dump() {
      const db = await openDb();
      try {
        const local = {};
        // The mark of the latest import is bookkeeping, not saved work.
        for (const k of Object.keys(localStorage).sort()) if (k !== "pcalc:v1:importDone") local[k] = localStorage.getItem(k);
        return {
          history: (await all(db, "history_entries")).sort(byId),
          notes: (await all(db, "notes")).sort(byId),
          docs: { settings: parse(await getDoc(db, "settings")), countdowns: parse(await getDoc(db, "countdowns")) },
          local,
        };
      } finally { db.close(); }
    },
    async seedPinned(count, prefix) {
      const db = await openDb();
      try {
        const tx = db.transaction("history_entries", "readwrite");
        const store = tx.objectStore("history_entries");
        for (let i = 0; i < count; i++) {
          store.put({ id: prefix + i, tool: "percent", calculator: "change", expression: i + " -> " + (i + 1), result: "1.00%",
            timestampMs: Date.now() - 100000 + i, pinned: true, mark: null, savedBy: "manual", surface: "main", parentId: null,
            note: null, ref: { traceLines: ["seed " + i] }, inputs: { originalValue: String(i + 1), newValue: String(i + 2) } });
        }
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      } finally { db.close(); }
    },
    startImport(file) {
      const status = document.getElementById("historyImportStatus");
      status.textContent = "";
      status.classList.add("hidden");
      status.classList.remove("is-error");
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const input = document.getElementById("importFileInput");
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    importText(text) { this.startImport(new File([text], "bundle.json", { type: "application/json" })); },
    importOversized(bytes) { this.startImport(new File([new Uint8Array(bytes)], "huge.json", { type: "application/json" })); },
    status() {
      const s = document.getElementById("historyImportStatus");
      return { shown: !s.classList.contains("hidden") && s.textContent.length > 0, text: s.textContent, error: s.classList.contains("is-error") };
    },
    // Fails the listed matching writes and logs every matching write (call number, outcome,
    // envelope revision and the calling frames), so a failed probe can name the writer.
    injectSetItemFault(source, failOn) {
      const pattern = new RegExp(source);
      const original = Storage.prototype.setItem;
      let calls = 0;
      window.__sa3.faultHits = 0;
      window.__sa3.writeLog = [];
      const describe = (value) => {
        try { const v = JSON.parse(String(value)); return v && typeof v === "object" && "revision" in v ? "rev " + v.revision : String(value).length + " chars"; } catch { return String(value).length + " chars"; }
      };
      Storage.prototype.setItem = function (key, value) {
        if (this === window.localStorage && pattern.test(String(key))) {
          calls += 1;
          const failed = failOn.includes(calls);
          const frames = String(new Error().stack).split("\\n").slice(2, 6).map((l) => l.trim().replace(/^at /, "").replace(/\\(?https?:\\/\\/[^/]+\\//, "(")).join(" < ");
          window.__sa3.writeLog.push("#" + calls + (failed ? " FAILED " : " ok ") + describe(value) + " via " + frames);
          if (failed) {
            window.__sa3.faultHits += 1;
            throw new DOMException("SA3-07 injected storage failure", "QuotaExceededError");
          }
        }
        return original.call(this, key, value);
      };
      window.__sa3.clearFault = () => { Storage.prototype.setItem = original; };
    },
    async exportJson() {
      const blobs = [];
      const originalCreate = URL.createObjectURL;
      URL.createObjectURL = (blob) => { blobs.push(blob); return originalCreate.call(URL, blob); };
      HTMLAnchorElement.prototype.click = function () { if (!this.hasAttribute("download")) HTMLElement.prototype.click.call(this); };
      try {
        document.getElementById("exportJsonBtn").click();
        const t0 = performance.now();
        while (!blobs.length && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 25));
        if (!blobs.length) throw new Error("export produced no file");
        return await blobs[0].text();
      } finally {
        URL.createObjectURL = originalCreate;
        delete HTMLAnchorElement.prototype.click;
      }
    },
    // A later no-op autosave may legitimately return the banner to "saved", so record
    // every banner state the user could see instead of sampling once.
    watchBanner() {
      const banner = document.getElementById("sessionPersistBanner");
      const log = [];
      const snap = () => {
        const btn = document.getElementById("sessionPersistExportBtn");
        log.push({ hidden: banner.classList.contains("hidden"), state: banner.dataset.state,
          text: document.getElementById("sessionPersistText").textContent,
          button: Boolean(btn) && btn.getClientRects().length > 0, root: document.documentElement.dataset.sessionState });
      };
      window.__sa3.bannerObserver?.disconnect();
      window.__sa3.bannerObserver = new MutationObserver(snap);
      window.__sa3.bannerObserver.observe(banner, { attributes: true, childList: true, subtree: true, characterData: true });
      window.__sa3.bannerLog = log;
      snap();
    },
    inertness() {
      const handlers = [...document.querySelectorAll("*")].filter((node) => [...node.attributes].some((a) => /^on/i.test(a.name) || /^\\s*javascript:/i.test(a.value)));
      return {
        xss: window.__pctXss ?? null,
        polluted: ({}).pctPolluted ?? null,
        protoKeys: Object.getOwnPropertyNames(Object.prototype).length,
        handlerNodes: handlers.map((n) => n.tagName).slice(0, 5),
        scripts: document.scripts.length,
        images: document.images.length,
      };
    },
  };
})()`;

// The settings rollback re-saves the live (in-memory) settings, which materialize
// documented defaults the stored document may omit (main.js: a missing
// confirmCountdownEdit means true). Compare settings with that default applied.
function normalizeSettings(doc) {
  if (!doc || typeof doc !== "object") return doc;
  return { ...doc, confirmCountdownEdit: typeof doc.confirmCountdownEdit === "boolean" ? doc.confirmCountdownEdit : true };
}

function diffKeys(a, b) {
  const out = [];
  for (const k of ["history", "notes"]) if (!isDeepStrictEqual(a[k], b[k])) out.push(k);
  for (const k of ["settings", "countdowns"]) {
    const x = k === "settings" ? normalizeSettings(a.docs[k]) : a.docs[k];
    const y = k === "settings" ? normalizeSettings(b.docs[k]) : b.docs[k];
    if (isDeepStrictEqual(x, y)) continue;
    const fields = x && y && typeof x === "object" && typeof y === "object"
      ? [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((f) => !isDeepStrictEqual(x[f], y[f]))
        .map((f) => `${f}: ${JSON.stringify(x[f])} -> ${JSON.stringify(y[f])}`)
      : [`${JSON.stringify(x)} -> ${JSON.stringify(y)}`];
    out.push(`docs.${k} {${fields.join("; ").slice(0, 400)}}`);
  }
  for (const k of new Set([...Object.keys(a.local), ...Object.keys(b.local)])) {
    if (a.local[k] !== b.local[k]) out.push(`localStorage:${k} (${describeValueChange(a.local[k], b.local[k])})`);
  }
  return out;
}

// Names what changed in a stored value: envelope revision and top-level document fields, or sizes.
function describeValueChange(before, after) {
  const parse = (v) => { try { return JSON.parse(v); } catch { return undefined; } };
  const x = before === undefined ? undefined : parse(before);
  const y = after === undefined ? undefined : parse(after);
  if (x?.document && y?.document && typeof x.document === "object" && typeof y.document === "object") {
    const fields = [...new Set([...Object.keys(x.document), ...Object.keys(y.document)])]
      .filter((f) => !isDeepStrictEqual(x.document[f], y.document[f]));
    return `rev ${x.revision} -> ${y.revision}; document fields ${fields.join(", ") || "none"}`;
  }
  return `${before === undefined ? "absent" : before.length + " chars"} -> ${after === undefined ? "absent" : after.length + " chars"}`;
}

async function runBrowserProbes(base) {
  check("browser", existsSync(join(OUT_WEB, "index.html")), "Missing target/web/index.html — run `node scripts/build-web.mjs` first.");
  const en = JSON.parse(read("web/i18n/en.json"));
  const server = await startStaticServer({ dir: OUT_WEB, port: 0 });
  const browser = await launchCdpBrowser();
  const scenarios = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    const boot = async (query = "") => {
      await page.goto(`${server.url}/index.html${query}`);
      await page.waitFor(`document.documentElement.dataset.engineReady === "true"`, 30000);
      await page.evaluate(PAGE_HELPERS);
    };
    const importAndWait = async (expression) => {
      await page.evaluate(expression);
      await page.waitFor(`window.__sa3.status().shown`, 30000);
      return page.evaluate(`window.__sa3.status()`);
    };
    const noErrors = (label) => check("browser", page.getErrors().length === 0, `${label}: page errors ${page.getErrors().join(" | ")}`);
    const protoBaseline = await (async () => { await boot(); return (await page.evaluate(`window.__sa3.inertness()`)).protoKeys; })();

    // Seed a realistic project through the real import path (also proves the "__proto__" figure fix).
    await page.evaluate(`document.getElementById("tabScientificBtn").click()`);
    const seedList = listFile({ name: "=cmd", values: ["-2", "3.5", "1e3"], colors: [0, 1, 0] });
    const seed = buildExportBundle({
      appVersion: "3.0.0",
      countdowns: { schemaVersion: 1, items: [countdown("cd-seed")] },
      historyEntries: [
        historyRow("h-seed-pinned", { pinned: true, note: { headline: "Seed", hasBody: true } }),
        historyRow("h-seed-1"),
        historyRow("h-seed-2", { mark: "star" }),
      ],
      notes: [noteDoc("h-seed-pinned", "Seed", "Seed body")],
      project: project({ memoryBank: { slots: [{ value: "42", display: "42" }] }, statListFiles: { 1: seedList }, geometryFigures: { alpha: geoDoc("alpha") } }),
    });
    setOwnEntry(seed.parts.project.geometryFigures, "__proto__", geoDoc("proto"));
    seed.counts.geometryFigures = 2;
    const seeded = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(seed))})`);
    check("browser", !seeded.error, `seed import must succeed: ${seeded.text}`);
    const afterSeed = await page.evaluate(`window.__sa3.dump()`);
    check("browser", typeof afterSeed.local["pcalc:geometry:figure:__proto__"] === "string", "a figure named __proto__ must be stored by import");
    check("browser", afterSeed.local["pcalc:instrument:main:lists:1"] === JSON.stringify(seedList), "seed list file must be stored");
    const exported = JSON.parse(await page.evaluate(`window.__sa3.exportJson()`));
    const exportedFigures = exported.parts?.project?.geometryFigures || {};
    check("browser", Object.prototype.hasOwnProperty.call(exportedFigures, "__proto__") && Object.prototype.hasOwnProperty.call(exportedFigures, "alpha"),
      `backup export must include every figure, including one named __proto__ (got ${Object.keys(exportedFigures)})`);
    const session = exported.parts?.project?.scientificSession;
    check("browser", session && typeof session === "object", "backup export must include the Scientific session");
    noErrors("seed");
    const S0 = await page.evaluate(`window.__sa3.dump()`);
    const themeBefore = await page.evaluate(`document.documentElement.dataset.theme`);
    scenarios.push("seed import + export round trip (figure named __proto__ kept)");

    // B2 · Quota failure in the middle of a multi-store import: every earlier stage must roll back.
    const settingsDoc = S0.docs.settings && typeof S0.docs.settings === "object" ? structuredClone(S0.docs.settings) : null;
    if (settingsDoc) settingsDoc.theme = themeBefore === "daylight" ? "terminal" : "daylight";
    const midImport = buildExportBundle({
      appVersion: "3.0.0",
      settings: settingsDoc,
      countdowns: { schemaVersion: 1, items: [countdown("cd-mid")] },
      historyEntries: [historyRow("h-mid-1"), historyRow("h-mid-2", { pinned: true, note: { headline: "Mid", hasBody: true } })],
      notes: [noteDoc("h-mid-2", "Mid", "Mid body")],
      project: project({ memoryBank: { slots: [{ value: "99" }] }, geometryFigures: { g1: geoDoc("1"), g2: geoDoc("2"), g3: geoDoc("3") } }),
    });
    await page.evaluate(`window.__sa3.injectSetItemFault("^pcalc:geometry:figure:", [2])`);
    const mid = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(midImport))})`);
    const midHits = await page.evaluate(`(() => { const n = window.__sa3.faultHits; window.__sa3.clearFault(); return n; })()`);
    check("browser", midHits === 1 && mid.error, `mid-import fault must surface an error (hits=${midHits}, status=${mid.text})`);
    const S1 = await page.evaluate(`window.__sa3.dump()`);
    check("browser", diffKeys(S0, S1).length === 0, `mid-import failure left a partial commit: ${diffKeys(S0, S1).join(", ")}`);
    check("browser", (await page.evaluate(`document.documentElement.dataset.theme`)) === themeBefore, "live theme must not change after a failed import");
    noErrors("mid-import fault");
    scenarios.push(`mid-import quota failure rolled back ${settingsDoc ? 5 : 4} committed stages`);

    // B3 · Scientific session write fails after list files were written: lists roll back, banner shows recovery.
    const sessionImport = buildExportBundle({
      appVersion: "3.0.0",
      project: project({ scientificSession: session, statListFiles: { 1: listFile({ values: ["7"], colors: [0] }), 2: listFile({ values: ["8"], colors: [0] }) } }),
    });
    await page.evaluate(`window.__sa3.injectSetItemFault("^pcalc:instrument:main$", [1]); window.__sa3.watchBanner()`);
    const sess = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(sessionImport))})`);
    const { hits: sessHits, log: importWrites } = await page.evaluate(`(() => {
      const out = { hits: window.__sa3.faultHits, log: window.__sa3.writeLog };
      window.__sa3.clearFault();
      window.__sa3.injectSetItemFault("^pcalc:instrument:main$", []);
      return out;
    })()`);
    check("browser", sessHits === 1 && sess.error, `session quota fault must surface an import error (hits=${sessHits}, status=${sess.text})`);
    const S2 = await page.evaluate(`window.__sa3.dump()`);
    const laterWrites = await page.evaluate(`(() => { const log = window.__sa3.writeLog; window.__sa3.clearFault(); return log; })()`);
    check("browser", diffKeys(S0, S2).length === 0, `session quota failure left a partial commit: ${diffKeys(S0, S2).join(", ")}` +
      ` · writes during import: ${importWrites.join(" ; ")} · writes after: ${laterWrites.join(" ; ") || "none"}`);
    const bannerLog = await page.evaluate(`window.__sa3.bannerLog`);
    const shown = bannerLog.find((b) => !b.hidden && b.state === "quota-error");
    check("browser", shown && shown.root === "quota-error" && shown.text === en["persist.quotaError"] && shown.button,
      `#sessionPersistBanner must show the quota recovery status with its export button: ${JSON.stringify(bannerLog)}`);
    noErrors("session quota fault");
    await boot();
    check("browser", await page.evaluate(`document.getElementById("sessionPersistBanner").classList.contains("hidden")`), "banner must clear after a healthy reload");
    scenarios.push("session quota failure rolled back list files and showed #sessionPersistBanner recovery");

    // B4 · Truncated and corrupt v2 backups change nothing.
    const fullText = JSON.stringify(midImport);
    for (const cut of [Math.floor(fullText.length * 0.6), fullText.length - 1]) {
      const st = await importAndWait(`window.__sa3.importText(${JSON.stringify(fullText.slice(0, cut))})`);
      check("browser", st.error && st.text.includes(en["import.reasonDamaged"]), `truncated backup at ${cut} must be rejected: ${st.text}`);
    }
    const corrupt = structuredClone(midImport);
    corrupt.parts.project.memoryBank.slots = Array.from({ length: 21 }, () => ({ value: "1" }));
    const corruptStatus = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(corrupt))})`);
    check("browser", corruptStatus.error, `corrupt v2 project must be rejected: ${corruptStatus.text}`);
    check("browser", diffKeys(S0, await page.evaluate(`window.__sa3.dump()`)).length === 0, "truncated/corrupt imports must not change any store");
    scenarios.push("truncated and corrupt v2 backups rejected without writes");

    // B5 · Oversized payload (> 128 MiB) is refused before reading.
    const huge = await importAndWait(`window.__sa3.importOversized(${MAX_BUNDLE_IMPORT_BYTES + 1})`);
    check("browser", huge.error && huge.text === en["import.errorTooLarge"], `128 MiB + 1 B import must be refused: ${huge.text}`);
    check("browser", diffKeys(S0, await page.evaluate(`window.__sa3.dump()`)).length === 0, "oversized import must not change any store");
    noErrors("oversized import");
    scenarios.push("128 MiB + 1 B import refused before parsing");

    // B6 · Newer schemas: bundle rejected; a newer stored session stays read-only and is never overwritten.
    const newerBundle = { ...structuredClone(midImport), bundleVersion: 3 };
    const nb = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(newerBundle))})`);
    check("browser", nb.error && /newer/i.test(nb.text), `newer bundle must be rejected: ${nb.text}`);
    const futureEnvelope = JSON.stringify({ version: 2, revision: 7, document: { futureFormat: true } });
    await page.evaluate(`localStorage.setItem("pcalc:instrument:main", ${JSON.stringify(futureEnvelope)})`);
    await boot();
    await page.evaluate(`document.getElementById("tabScientificBtn").click()`);
    await page.waitFor(`!document.getElementById("sessionPersistBanner").classList.contains("hidden")`, 10000);
    const ro = await page.evaluate(`(() => { const b = document.getElementById("sessionPersistBanner");
      return { hidden: b.classList.contains("hidden"), state: b.dataset.state, text: document.getElementById("sessionPersistText").textContent }; })()`);
    check("browser", !ro.hidden && ro.state === "read-only" && ro.text === en["persist.newerSchema"], `newer stored session must open read-only: ${JSON.stringify(ro)}`);
    const roImport = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(sessionImport))})`);
    check("browser", roImport.error, `import must not overwrite a newer stored session: ${roImport.text}`);
    const afterRo = await page.evaluate(`window.__sa3.dump()`);
    check("browser", afterRo.local["pcalc:instrument:main"] === futureEnvelope, "newer stored session must stay byte-identical");
    check("browser", afterRo.local["pcalc:instrument:main:lists:1"] === S0.local["pcalc:instrument:main:lists:1"] &&
      afterRo.local["pcalc:instrument:main:lists:2"] === undefined, "list files must not change while the session is read-only");
    noErrors("newer schema");
    await page.evaluate(`localStorage.setItem("pcalc:instrument:main", ${JSON.stringify(S0.local["pcalc:instrument:main"] ?? "")}); ${S0.local["pcalc:instrument:main"] === undefined ? 'localStorage.removeItem("pcalc:instrument:main");' : ""}`);
    await boot();
    scenarios.push("newer bundle rejected; newer stored session kept read-only and byte-identical");

    // B8 · XSS and prototype-pollution payloads inside imported data stay inert text.
    const before = await page.evaluate(`window.__sa3.inertness()`);
    const x = (n) => `<img src=x onerror=window.__pctXss=${n}>`;
    const xss = buildExportBundle({
      appVersion: "3.0.0",
      countdowns: { schemaVersion: 1, items: [countdown("cd-xss", "<svg onload=window.__pctXss=1>")] },
      historyEntries: [
        historyRow("h-xss-1", { expression: x(2), result: "\"><script>window.__pctXss=3</script>" }),
        historyRow("h-xss-2", { expression: "javascript:window.__pctXss=4", note: { headline: x(5), hasBody: true } }),
      ],
      notes: [noteDoc("h-xss-2", x(5), "<iframe srcdoc=\"<script>parent.__pctXss=6</script>\"></iframe>")],
      project: project({ memoryBank: { slots: [{ value: "1", display: x(7) }] }, geometryFigures: { [x(8)]: geoDoc("x") } }),
    });
    const pollutedText = JSON.stringify(xss)
      .replace("{", '{"__proto__":{"pctPolluted":"root"},')
      .replace('"parts":{', '"parts":{"__proto__":{"pctPolluted":"parts"},"constructor":{"prototype":{"pctPolluted":"ctor"}},')
      .replace('"project":{', '"project":{"__proto__":{"pctPolluted":"project"},');
    const xs = await importAndWait(`window.__sa3.importText(${JSON.stringify(pollutedText)})`);
    check("browser", !xs.error, `markup payloads are valid data and must import: ${xs.text}`);
    await page.evaluate(`document.getElementById("historyScopeAllBtn")?.click()`);
    await page.waitFor(`document.getElementById("historyList").textContent.includes("onerror=window.__pctXss=2")`, 10000);
    for (const tab of ["tabDateBtn", "tabScientificBtn", "tabPercentBtn"]) {
      await page.evaluate(`document.getElementById(${JSON.stringify(tab)})?.click()`);
      await new Promise((r) => setTimeout(r, 300));
    }
    const after = await page.evaluate(`window.__sa3.inertness()`);
    check("browser", after.xss === null && after.polluted === null && after.protoKeys === protoBaseline && after.handlerNodes.length === 0 &&
      after.scripts === before.scripts && after.images === before.images,
      `imported markup/pollution must stay inert: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    noErrors("XSS import");
    scenarios.push("XSS and __proto__ payloads in history, notes, countdowns, memory and figure names stayed inert");

    // B7 · Protected-history overflow: refuse the extra protected row, never evict protected rows.
    const live = await page.evaluate(`window.__sa3.dump()`);
    const protectedNow = live.history.filter((r) => r.pinned || r.mark || r.note).length;
    await page.evaluate(`window.__sa3.seedPinned(${MAX_HISTORY_PROTECTED - protectedNow}, "pin-")`);
    await boot();
    const full = await page.evaluate(`window.__sa3.dump()`);
    const fullProtected = full.history.filter((r) => r.pinned || r.mark || r.note).map((r) => r.id);
    check("browser", fullProtected.length === MAX_HISTORY_PROTECTED, `expected ${MAX_HISTORY_PROTECTED} protected rows, got ${fullProtected.length}`);
    const extra = buildExportBundle({ appVersion: "3.0.0", historyEntries: [historyRow("h-over", { pinned: true })] });
    const over = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(extra))})`);
    check("browser", over.error && over.text === en["history.protectedCapReached"].replace("{{max}}", String(MAX_HISTORY_PROTECTED)),
      `protected overflow must be refused visibly: ${over.text}`);
    const plain = buildExportBundle({ appVersion: "3.0.0", historyEntries: [historyRow("h-plain")] });
    const ok = await importAndWait(`window.__sa3.importText(${JSON.stringify(JSON.stringify(plain))})`);
    check("browser", !ok.error, `an unprotected row must still import at the protected cap: ${ok.text}`);
    const finalDump = await page.evaluate(`window.__sa3.dump()`);
    const finalIds = new Set(finalDump.history.map((r) => r.id));
    check("browser", fullProtected.every((id) => finalIds.has(id)) && !finalIds.has("h-over") && finalIds.has("h-plain"),
      "zero protected rows may be evicted and the refused row must not be stored");
    noErrors("protected overflow");
    scenarios.push(`protected cap ${MAX_HISTORY_PROTECTED}: overflow refused, zero protected rows evicted`);
    await page.close();

    // B9 · URL parameters: XSS/pollution strings and legacy ?mini= routes on phone and desktop browsers.
    const legacy = {
      "pcalc:mini-3": JSON.stringify({ legacy: "basic", rows: [1, 2, 3] }),
      "pcalc:instrument:mini-3": JSON.stringify({ version: 1, revision: 2, document: { legacy: true } }),
    };
    const probes = [
      { label: "phone legacy ?mini=3", mobile: true, query: "?mini=3&slot=__proto__&hist=constructor&view=" + encodeURIComponent(x(10)) +
        "&theme=__proto__&lang=constructor&digits=prototype&scale=" + encodeURIComponent("<svg/onload=window.__pctXss=11>") +
        "&contrast=__proto__#" + encodeURIComponent(x(12)), rejected: true },
      { label: "desktop browser ?mini=1", mobile: false, query: "?mini=1&view=scientific&slot=7&hist=1", rejected: true },
      { label: "polluted params", mobile: false, query: "?view=__proto__&lang=__proto__&theme=constructor&__proto__[pctPolluted]=1&constructor[prototype][pctPolluted]=1", rejected: false },
    ];
    for (const probe of probes) {
      const p = await browser.newPage();
      await p.setViewport(probe.mobile ? { width: 390, height: 844, mobile: true, deviceScaleFactor: 3 } : { width: 1280, height: 800 });
      await p.goto(`${server.url}/index.html`);
      await p.evaluate(`(() => { const seed = ${JSON.stringify(legacy)}; for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); })()`);
      const legacyBefore = await p.evaluate(`Object.keys(localStorage).filter((k) => /^pcalc:(?:mini|instrument:mini)/.test(k)).sort().map((k) => [k, localStorage.getItem(k)])`);
      await p.goto(`${server.url}/index.html${probe.query}`);
      await p.waitFor(`document.documentElement.dataset.engineReady === "true"`, 30000);
      await p.evaluate(PAGE_HELPERS);
      await new Promise((r) => setTimeout(r, 500));
      const state = await p.evaluate(`(() => {
        const q = new URLSearchParams(location.search);
        const notice = document.getElementById("miniLaunchStatus");
        return { inert: window.__sa3.inertness(), mini: q.has("mini"), slot: q.has("slot"), hist: q.has("hist"), view: q.get("view"),
          notice: notice.classList.contains("hidden") ? null : notice.dataset.i18n, theme: document.documentElement.dataset.theme,
          lang: document.documentElement.lang,
          legacy: Object.keys(localStorage).filter((k) => /^pcalc:(?:mini|instrument:mini)/.test(k)).sort().map((k) => [k, localStorage.getItem(k)]) };
      })()`);
      check("browser", state.inert.xss === null && state.inert.polluted === null && state.inert.protoKeys === protoBaseline && state.inert.handlerNodes.length === 0,
        `${probe.label}: URL payloads must stay inert ${JSON.stringify(state.inert)}`);
      check("browser", ["terminal", "daylight", "retro"].includes(state.theme) && /^(en|ar|es|fr|de|pt-BR|it|ru|tr|zh-Hans|ja|ko)$/.test(state.lang),
        `${probe.label}: theme/lang must come from allowlists (${state.theme}, ${state.lang})`);
      if (probe.rejected) {
        check("browser", !state.mini && !state.slot && !state.hist && state.view === "scientific" && state.notice === "platform.miniRoute",
          `${probe.label}: browser Mini route must be rejected cleanly ${JSON.stringify(state)}`);
      }
      check("browser", isDeepStrictEqual(state.legacy.filter(([k]) => k in legacy), legacyBefore.filter(([k]) => k in legacy)),
        `${probe.label}: saved browser Mini data must stay byte-identical`);
      check("browser", p.getErrors().length === 0, `${probe.label}: page errors ${p.getErrors().join(" | ")}`);
      await p.close();
    }
    scenarios.push("URL XSS/pollution params and legacy ?mini= routes (phone + desktop browser) stayed inert");
    return scenarios;
  } finally {
    await browser.close();
    await server.close();
  }
}

async function main() {
  runStaticPolicyChecks();
  const wasm = await createWasmCaller();
  const wasmCall = (op, req) => wasm.call(op, req);
  const { base } = await runNodeProbes(wasmCall);
  const fuzz = await runWasmProbes(wasm);
  let scenarios = [];
  if (!NO_BROWSER) scenarios = await runBrowserProbes(base);
  const summary = `static=${counts.static} node=${counts.node} wasm=${counts.wasm} (${fuzz.ops} ops x payloads = ${fuzz.structured} structured envelopes, 0 traps)` +
    (NO_BROWSER ? " browser=skipped (--no-browser)" : ` browser=${counts.browser} (${scenarios.length} scenarios)`);
  console.log(`security-v3-qa OK: ${summary}`);
  for (const s of scenarios) console.log("  - " + s);
}

main().catch((err) => {
  console.error(`security-v3-qa FAIL: ${err.stack || err.message}`);
  process.exit(1);
});

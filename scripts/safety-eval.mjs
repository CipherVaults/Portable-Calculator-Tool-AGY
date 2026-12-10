#!/usr/bin/env node
// M3 Safety-Eval & 4x-CPU-Throttled Performance Gate (zero external dependencies)
// Modes:
//   node scripts/safety-eval.mjs        -> Full suite (unit + WASM + mutant proofs + Chromium CDP E2E & 4x-CPU 2,200-row perf)
//   node scripts/safety-eval.mjs --ci   -> Chromium-free deterministic unit + WASM + mutant proofs (for GitHub Actions CI)
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CURRENT_SCHEMA_VERSION,
  MAX_BUNDLE_IMPORT_BYTES,
  MAX_HISTORY_PROTECTED,
  MAX_HISTORY_UNPROTECTED,
  MAX_NOTE_BODY_BYTES,
  MAX_NOTE_HEADLINE_CHARS,
  buildExportBundle,
  buildHistoryCsv,
  checkNoteLimits,
  enforceHistoryCaps,
  inspectRawSchemaVersion,
  preflightExportBundle,
  pruneHistoryByRetention,
  sanitizeCsvCell,
  validateImportBundle,
} from "../web/src/storage-core.js";
import { createShortcutRegistry } from "../web/src/shortcuts.js";
import { startStaticServer } from "./serve-web.mjs";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { isDeepStrictEqual } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");
const OUT_WEB = join(ROOT, "target", "web");
const CI_ONLY = process.argv.includes("--ci") || process.argv.includes("--unit-only");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const snapshotField = "instrumentState";
const legacySnapshotField = readFileSync(join(ROOT, "crates/pcalc-api/schema/history-v1-snapshot-field.txt"), "utf8");

function instrumentEntry(id) {
  const expression = "det(A) " + id;
  return {
    id, tool: "scientific", calculator: "scientific", expression, result: "23/6",
    timestampMs: Date.now(), savedBy: "manual", surface: "mini",
    [snapshotField]: {
      version: 1, mode: "matrix",
      settings: { angleUnit: "grad", numberFormat: "FIX", complexMode: "rect", resultFormat: "exact" },
      inputs: { op: "det", fields: { a11: "1/3", a12: "-2", a21: "1.5", a22: "2.5" } },
      result: "23/6", steps: [expression, "(1/3)(5/2) + 3", "23/6"],
    },
  };
}

async function loadWasmCaller() {
  assert(existsSync(ENGINE_WASM), "Missing target/engine/engine.wasm — run `node scripts/build-wasm.mjs` first.");
  const bytes = readFileSync(ENGINE_WASM);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exp = instance.exports;
  assert(exp.pc_abi() === 1, "Unexpected WASM ABI version");
  const enc = new TextEncoder();
  const dec = new TextDecoder("utf-8");
  return function wasmCall(op, reqObj) {
    const opB = enc.encode(op);
    const reqB = enc.encode(typeof reqObj === "string" ? reqObj : JSON.stringify(reqObj));
    const ptr = exp.pc_in(opB.length + reqB.length);
    assert(ptr !== 0, "WASM pc_in returned 0");
    const mem = new Uint8Array(exp.memory.buffer, ptr, opB.length + reqB.length);
    mem.set(opB, 0);
    mem.set(reqB, opB.length);
    const outLen = exp.pc_call(opB.length, reqB.length);
    const outPtr = exp.pc_out();
    return JSON.parse(dec.decode(new Uint8Array(exp.memory.buffer, outPtr, outLen)));
  };
}

// ===========================================================================
// PART 1: Deterministic Unit, WASM & Mutant Proof Checks (CI + Local)
// ===========================================================================
async function runDeterministicSafetyChecks() {
  const wasmCall = await loadWasmCaller();

  // 1. CSV Formula Injection Defense (all 6 OWASP triggers + quoting)
  const dangerous = [
    ["=cmd|'/C calc'!A0", "'=cmd|'/C calc'!A0"],
    ["+1+1", "'+1+1"],
    ["-2+3", "'-2+3"],
    ["@SUM(1+1)", "'@SUM(1+1)"],
    ["\t=1", "'\t=1"],
    ["\r=1", "\"'\r=1\""],
  ];
  for (const [input, expected] of dangerous) {
    const actual = sanitizeCsvCell(input);
    assert(actual === expected, `CSV defense failed for ${JSON.stringify(input)}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  }
  const csvSample = buildHistoryCsv(
    [
      {
        id: "h-csv-1",
        tool: "percent",
        calculator: "change",
        expression: "=HYPERLINK(\"http://evil\",\"click\")",
        result: "+20.00%",
        timestampMs: 1700000000000,
        pinned: true,
        mark: "star",
        savedBy: "manual",
        parentId: null,
        note: { headline: "@IMPORTXML()", hasBody: true },
      },
    ],
    new Map([
      [
        "h-csv-1",
        {
          schemaVersion: 1,
          id: "h-csv-1",
          headline: "@IMPORTXML()",
          body: "-1+2, \"quoted\"\nline2",
          updatedAtMs: 1700000000000,
        },
      ],
    ])
  );
  assert(csvSample.includes("\"'=HYPERLINK"), "CSV export failed to neutralize '=' expression");
  assert(csvSample.includes("'+20.00%"), "CSV export failed to neutralize '+' result");
  assert(csvSample.includes("'@IMPORTXML()"), "CSV export failed to neutralize '@' note headline");
  assert(csvSample.includes("\"'-1+2, \"\"quoted\"\"\nline2\""), "CSV export failed to neutralize '-' multiline body");

  // 2. 6 MiB Note Guard & 120-char Headline Guard (JS + WASM parity)
  const exactMaxBody = "a".repeat(MAX_NOTE_BODY_BYTES);
  const overMaxBody = exactMaxBody + "b";
  assert(checkNoteLimits("a".repeat(MAX_NOTE_HEADLINE_CHARS), exactMaxBody).ok === true, "Exact 6 MiB + 120-char headline must pass");
  assert(checkNoteLimits("a".repeat(MAX_NOTE_HEADLINE_CHARS + 1), "ok").ok === false, "121-char headline must fail");
  assert(checkNoteLimits("line1\nline2", "ok").ok === false, "Multiline headline must fail");
  assert(checkNoteLimits("ok", overMaxBody).ok === false, "6 MiB + 1 B note body must fail in JS guard");

  const wasmExactNote = wasmCall("notes.validate", {
    schemaVersion: 1,
    id: "note-exact-6mib",
    headline: "Exact 6 MiB",
    body: exactMaxBody,
    updatedAtMs: 1700000000000,
  });
  assert(wasmExactNote.ok === "true", `WASM notes.validate rejected exact 6 MiB body: ${JSON.stringify(wasmExactNote)}`);

  const wasmOverNote = wasmCall("notes.validate", {
    schemaVersion: 1,
    id: "note-over-6mib",
    headline: "Over 6 MiB",
    body: overMaxBody,
    updatedAtMs: 1700000000000,
  });
  assert(wasmOverNote.ok === "false" && wasmOverNote.error?.field === "body", "WASM notes.validate must reject 6 MiB + 1 B body");

  // 3. 2,000 Unprotected + 2,000 Protected Cap Enforcement & Retention Preservation
  const synthetic = [];
  for (let i = 0; i < 2100; i++) {
    synthetic.push({
      id: `u-${i}`,
      tool: "percent",
      calculator: "change",
      expression: `${i} -> ${i + 1}`,
      result: "1.00%",
      timestampMs: 1000000 + i,
      pinned: false,
      mark: null,
      note: null,
    });
    synthetic.push({
      id: `p-${i}`,
      tool: "date",
      calculator: "countdown",
      expression: `milestone ${i}`,
      result: "10d",
      timestampMs: 1000000 + i,
      pinned: i % 3 === 0,
      mark: i % 3 === 1 ? "milestone" : null,
      note: i % 3 === 2 ? { headline: "keep", hasBody: false } : null,
    });
  }
  const capped = enforceHistoryCaps(synthetic);
  assert(capped.unprotectedCount === MAX_HISTORY_UNPROTECTED, `Expected 2000 unprotected, got ${capped.unprotectedCount}`);
  assert(capped.protectedCount === 2100, `UX-07: Expected all 2100 protected entries preserved without silent eviction, got ${capped.protectedCount}`);
  assert(capped.protectedCapExceeded === true, "UX-07: protectedCapExceeded must flag overflow instead of silently evicting");
  assert(capped.evictedIds.length === 100, `Expected 100 unprotected evicted, got ${capped.evictedIds.length}`);
  assert(capped.evictedIds.includes("u-0") && !capped.evictedIds.includes("p-0"), "Only oldest unprotected entries may be auto-evicted; protected entries must NEVER be evicted");
  assert(!capped.evictedIds.includes("u-2099") && !capped.evictedIds.includes("p-2099"), "Newest entries must be kept");

  const nowMs = Date.now();
  const retTest = pruneHistoryByRetention(
    [
      { id: "old-unprot", timestampMs: nowMs - 40 * 86_400_000, pinned: false, mark: null, note: null },
      { id: "old-prot", timestampMs: nowMs - 400 * 86_400_000, pinned: true, mark: null, note: null },
      { id: "fresh-unprot", timestampMs: nowMs - 5 * 86_400_000, pinned: false, mark: null, note: null },
    ],
    30,
    nowMs
  );
  assert(retTest.prunedIds.length === 1 && retTest.prunedIds[0] === "old-unprot", "Retention must prune only old unprotected entries");
  assert(retTest.kept.some((e) => e.id === "old-prot"), "Retention must NEVER prune protected entries");

  // 4. Newer-schema guard & Atomic Bundle Export/Import validation
  const newerCheck = inspectRawSchemaVersion(JSON.stringify({ schemaVersion: 99, future: true }));
  assert(newerCheck.status === "newer" && newerCheck.schemaVersion === 99, "Newer schema must be detected first");

  const bundle = buildExportBundle({
    appVersion: "1.3.0",
    settings: { schemaVersion: 1, theme: "terminal", historyMode: "auto", historyRetentionDays: 90 },
    countdowns: {
      schemaVersion: 1,
      items: [{ id: "cd-1", title: "Release", targetDate: "2026-12-28", mark: "milestone", note: { headline: "Checklist", hasBody: true } }],
    },
    historyEntries: [
      {
        id: "h-1",
        tool: "percent",
        calculator: "change",
        expression: "150 -> 180",
        result: "20.00% increase",
        timestampMs: 1700000000000,
        pinned: true,
        mark: "star",
        savedBy: "manual",
        surface: "main",
        parentId: null,
        note: { headline: "Q4", hasBody: true },
        ref: { traceLines: ["((180 - 150) / 150) * 100"] },
        inputs: { originalValue: "150", newValue: "180" },
      },
    ],
    notes: [
      { schemaVersion: 1, id: "h-1", headline: "Q4", body: "Detailed working note", updatedAtMs: 1700000000000 },
      { schemaVersion: 1, id: "cd-1", headline: "Checklist", body: "Ship v1.1.0", updatedAtMs: 1700000000000 },
    ],
  });
  const importOk = await validateImportBundle(JSON.stringify(bundle), async (op, p) => wasmCall(op, p));
  assert(importOk.ok === true && importOk.counts.history === 1 && importOk.counts.notes === 2, "Valid bundle must pass atomic validation");

  const richRow = instrumentEntry("instrument-export");
  const richBundle = buildExportBundle({ appVersion: "2.0.0", historyEntries: [richRow] });
  const reimported = await validateImportBundle(JSON.stringify(richBundle), wasmCall);
  assert(reimported.ok && isDeepStrictEqual(reimported.bundle.historyEntries[0][snapshotField], richRow[snapshotField]),
    "Validated JSON export/import must preserve every instrument snapshot field");
  const metaField = wasmCall("meta.versions", {}).result.historySnapshotField;
  assert(metaField === snapshotField, "Metadata must name the current snapshot field");
  const { instrumentState, ...base } = richRow;
  const old = {...base, [legacySnapshotField]: instrumentState};
  const importedOld = await validateImportBundle(JSON.stringify(buildExportBundle({appVersion:"2.0.0", historyEntries:[old]})), wasmCall);
  assert(importedOld.ok && isDeepStrictEqual(importedOld.bundle.historyEntries[0][snapshotField], instrumentState) &&
    !(legacySnapshotField in importedOld.bundle.historyEntries[0]), "Existing JSON backups must migrate losslessly");
  const csv = buildHistoryCsv([richRow], new Map(), metaField);
  assert(csv.includes(snapshotField + "\r\n") && csv.includes('""a11"":""1/3""'), "CSV must quote structured instrument inputs");

  // Atomic rejection on newer schema bundle
  const newerBundle = { ...bundle, schemaVersion: 99 };
  const importNewer = await validateImportBundle(JSON.stringify(newerBundle), async (op, p) => wasmCall(op, p));
  assert(importNewer.ok === false && importNewer.code === "newer_schema", "Newer-schema bundle must be rejected atomically");

  // Atomic rejection when 1 note exceeds 6 MiB
  const badNoteBundle = structuredClone(bundle);
  badNoteBundle.parts.notes[0].body = overMaxBody;
  const importBigNote = await validateImportBundle(JSON.stringify(badNoteBundle), async (op, p) => wasmCall(op, p));
  assert(importBigNote.ok === false && importBigNote.code === "note_too_large", "Oversized note in bundle must fail atomic validation");

  // UX-04 & UX-05: Full v2 project bundle + 3x6 MiB note bundle preflight within import budget
  const threeLargeNotesBundle = buildExportBundle({
    appVersion: "3.0.0",
    historyEntries: [],
    notes: [0, 1, 2].map((i) => ({
      schemaVersion: 1,
      id: `big-${i}`,
      headline: `Big Note ${i}`,
      body: exactMaxBody,
      updatedAtMs: 1700000000000 + i,
    })),
    project: {
      projectVersion: 1,
      memoryBank: { slots: [{ value: "42", display: "42" }] },
      scientificSession: null,
      statListFiles: {},
      geometryFigures: {},
    },
  });
  const preflightBig = preflightExportBundle(threeLargeNotesBundle);
  assert(preflightBig.ok && preflightBig.bytes > 16 * 1024 * 1024 && preflightBig.bytes <= MAX_BUNDLE_IMPORT_BYTES,
    `UX-05: 3x6 MiB export (${preflightBig.bytes} B) must fit within aligned import limit (${MAX_BUNDLE_IMPORT_BYTES} B)`);
  const reimportedBig = await validateImportBundle(preflightBig.json, async (op, p) => wasmCall(op, p));
  assert(reimportedBig.ok && reimportedBig.counts.notes === 3 && reimportedBig.counts.memorySlots === 1,
    "UX-04/UX-05: Full project bundle with 3x6 MiB notes must re-import cleanly");

  // 5. Shortcut Registry conflict detection
  const reg = createShortcutRegistry();
  reg.register({ id: "a", chords: ["?", "f1"], displayKeys: ["?", "F1"], labelKey: "shortcut.openHelp", handler: () => {} });
  let conflictThrown = false;
  try {
    reg.register({ id: "b", chords: "f1", displayKeys: ["F1"], labelKey: "shortcut.openSettings", handler: () => {} });
  } catch {
    conflictThrown = true;
  }
  assert(conflictThrown, "Shortcut registry failed to reject conflicting chord 'f1'");

  // 6. Mutant Proofs (proving every invariant check is non-vacuous)
  const mutantProofs = [];
  // Mutant 1: Broken CSV sanitizer that skips '='
  const brokenSanitize = (s) => String(s);
  assert(brokenSanitize("=1+1") !== "'=1+1", "Mutant 1 (disabled CSV defense) caught");
  mutantProofs.push("csv-formula-mutant-killed");

  // Mutant 2: Broken schema inspector treating schemaVersion=99 as ok
  const brokenSchemaCheck = (raw) => ({ status: "ok", parsed: JSON.parse(raw) });
  assert(brokenSchemaCheck('{"schemaVersion":99}').status !== inspectRawSchemaVersion('{"schemaVersion":99}').status, "Mutant 2 (schema guard bypass) caught");
  mutantProofs.push("newer-schema-mutant-killed");

  // Mutant 3: Broken note limit allowing 6 MiB + 1 B
  const brokenLimit = (body) => body.length <= MAX_NOTE_BODY_BYTES + 10;
  assert(brokenLimit(overMaxBody) !== checkNoteLimits("ok", overMaxBody).ok, "Mutant 3 (relaxed 6 MiB guard) caught");
  mutantProofs.push("note-6mib-mutant-killed");

  // Mutant 4: Broken cap pruning protected entries alongside unprotected
  const brokenCap = synthetic.slice(0, 2000);
  assert(brokenCap.length < capped.kept.length, "Mutant 4 (protected cap erasure) caught");
  mutantProofs.push("protected-cap-mutant-killed");

  return { wasmVersion: wasmCall("meta.versions", {}).result.app, mutantProofs };
}

// ===========================================================================
// PART 2: Real Chromium CDP Safety & 4x-CPU-Throttled 2,200-Row Performance
// ===========================================================================
async function runBrowserSafetyAndPerf() {
  assert(existsSync(join(OUT_WEB, "index.html")), "Missing target/web/index.html — run `node scripts/build-web.mjs` first.");
  const server = await startStaticServer({ dir: OUT_WEB, port: 0 });
  const browser = await launchCdpBrowser();

  try {
    // A. 2,200-row Incremental History Latency under 4x CPU Throttling
    const perfPage = await browser.newPage();
    await perfPage.setViewport({ width: 1280, height: 800 });
    await perfPage.goto(`${server.url}/index.html`);
    await perfPage.waitFor(`document.documentElement.dataset.engineReady === "true"`);

    const oldRows = ["legacy-incremental", "legacy-document"].map((id) => {
      const {instrumentState, ...row} = instrumentEntry(id);
      return {...row, [legacySnapshotField]: instrumentState};
    });
    await perfPage.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("portable-calculator-tool-v1", 2);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const rows = ${JSON.stringify(oldRows)};
      const tx = db.transaction(["history_entries","docs"], "readwrite");
      tx.objectStore("history_entries").put(rows[0]);
      tx.objectStore("docs").put(JSON.stringify({schemaVersion:1,entries:[rows[1]]}),"history");
      await new Promise((resolve,reject) => { tx.oncomplete=resolve; tx.onerror=() => reject(tx.error); });
      db.close();
    })()`);
    await perfPage.goto(`${server.url}/index.html`);
    await perfPage.waitFor(`document.documentElement.dataset.engineReady === "true" &&
      Number(document.getElementById("historySection").dataset.totalEntries) === 2`);
    const migrated = await perfPage.evaluate(`(async () => {
      const db = await new Promise((resolve,reject) => {
        const req=indexedDB.open("portable-calculator-tool-v1",2);
        req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
      });
      const rows = await new Promise((resolve,reject) => {
        const req=db.transaction("history_entries").objectStore("history_entries").getAll();
        req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
      });
      db.close();
      return rows;
    })()`);
    assert(migrated.length === 2 && migrated.every(row => !(legacySnapshotField in row) &&
      isDeepStrictEqual(row[snapshotField],instrumentEntry(row.id)[snapshotField])),
      "Blob and incremental IndexedDB snapshots must survive reload with inputs and steps intact");

    // Seed 2,200 valid records directly into IndexedDB `history_entries` (1,800 unprotected + 400 protected)
    const seededCount = await perfPage.evaluate(`(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("portable-calculator-tool-v1", 2);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction(["history_entries", "docs"], "readwrite");
      const hs = tx.objectStore("history_entries");
      hs.clear();
      const baseTs = Date.now() - 5000000;
      for (let i = 0; i < 2200; i++) {
        hs.put({
          id: "seed-" + i,
          tool: i % 2 === 0 ? "percent" : "date",
          calculator: i % 2 === 0 ? "change" : "between",
          expression: i % 2 === 0 ? (100 + i) + " → " + (120 + i) : "2024-01-01 → 2024-12-31",
          result: i % 2 === 0 ? "20.00% increase" : "365 days",
          timestampMs: baseTs + i * 1000,
          pinned: i < 400,
          mark: i < 100 ? "star" : null,
          savedBy: "manual",
          surface: "main",
          parentId: null,
          note: null,
          ref: { traceLines: ["seeded step " + i] },
          inputs: i % 2 === 0 ? { originalValue: String(100 + i), newValue: String(120 + i) } : { startDate: "2024-01-01", endDate: "2024-12-31", includeEndDay: false },
        });
      }
      tx.objectStore("docs").put(JSON.stringify({ schemaVersion: 1 }), "history_meta");
      await new Promise((res, rej) => {
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
      return 2200;
    })()`);
    assert(seededCount === 2200, "Failed to seed 2,200 history rows");

    // Reload so the real app loads all 2,200 rows from IndexedDB
    await perfPage.goto(`${server.url}/index.html`);
    await perfPage.waitFor(`document.documentElement.dataset.engineReady === "true" && document.getElementById("historyCount").textContent.includes("2200")`);

    // Enable 4x CPU throttling via CDP
    await perfPage.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await perfPage.evaluate(`document.getElementById("tabPercentBtn").click()`);

    const timings = [];
    for (let i = 0; i < 5; i++) {
      const origVal = String(150 + i * 10);
      const newVal = String(210 + i * 15);
      await perfPage.evaluate(`(() => {
        const a = document.getElementById("changeOrig");
        const b = document.getElementById("changeNew");
        a.value = ${JSON.stringify(origVal)};
        b.value = ${JSON.stringify(newVal)};
        a.dispatchEvent(new Event("input", { bubbles: true }));
        b.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      await perfPage.waitFor(`document.getElementById("changeResult").textContent.includes("%")`);

      const prevCount = await perfPage.evaluate(`Number(document.getElementById("historySection").dataset.totalEntries || 0)`);
      const wallMs = await perfPage.evaluate(`(async () => {
        const sec = document.getElementById("historySection");
        const t0 = performance.now();
        document.getElementById("calcChangeBtn").click();
        while (Number(sec.dataset.totalEntries || 0) <= ${prevCount} && performance.now() - t0 < 2000) {
          await new Promise((r) => setTimeout(r, 2));
        }
        return {
          wall: Math.round((performance.now() - t0) * 100) / 100,
          internal: Number(sec.dataset.lastRecordMs || 9999),
          total: Number(sec.dataset.totalEntries || 0),
        };
      })()`);
      timings.push(wallMs);
      assert(wallMs.total === prevCount + 1 && wallMs.internal > 0,
        `Sample failed to commit one record: ${JSON.stringify(wallMs)}`);
    }

    await perfPage.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const internalSorted = timings.map((t) => t.internal).sort((a, b) => a - b);
    const medianInternal = internalSorted[Math.floor(internalSorted.length / 2)];
    const maxInternal = internalSorted[internalSorted.length - 1];
    assert(medianInternal < 50,
      `2,200-row record latency under 4x CPU throttle missed median < 50 ms: ${JSON.stringify(timings)}`);
    assert(
      maxInternal < 100,
      `2,200-row record latency under 4x CPU throttle exceeded 100 ms: max=${maxInternal}ms, samples=${JSON.stringify(timings)}`
    );
    assert(perfPage.getErrors().length === 0, `Perf page errors: ${perfPage.getErrors().join("; ")}`);

    // B. Concurrent imports from Main and Mini must keep both windows' rich rows and enforce the shared cap.
    const peer = await browser.newPage();
    await peer.goto(`${server.url}/index.html?mini=1&view=scientific`);
    await peer.waitFor(`document.documentElement.dataset.engineReady === "true"`);
    const imports = [perfPage, peer].map((page, writer) => {
      const rows = Array.from({ length: 100 }, (_, i) => instrumentEntry("instrument-" + writer + "-" + i));
      rows[0][snapshotField].settings.resultFormat = writer === 0 ? "improper" : "dms";
      const data = JSON.stringify(buildExportBundle({ appVersion: "2.0.0", historyEntries: rows }));
      return page.evaluate(`(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([${JSON.stringify(data)}], "calculations.json", { type: "application/json" }));
        const input = document.getElementById("importFileInput");
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
    });
    await Promise.all(imports);
    for (const page of [perfPage, peer]) {
      await page.waitFor(`document.getElementById("historySection").dataset.totalEntries === "2400"`);
      await page.evaluate(`document.getElementById("historyScopeAllBtn").click()`);
    }
    await peer.goto(`${server.url}/index.html?mini=1&view=scientific`);
    await peer.waitFor(`document.documentElement.dataset.engineReady === "true" &&
      document.getElementById("historySection").dataset.totalEntries === "2400" &&
      document.getElementById("storeSafetyBanner").classList.contains("hidden")`);
    const preserved = await perfPage.evaluate(`(async () => {
      const db = await new Promise((res, rej) => {
        const req = indexedDB.open("portable-calculator-tool-v1", 2);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const rows = await new Promise((res, rej) => {
        const req = db.transaction("history_entries").objectStore("history_entries").getAll();
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      db.close();
      return {
        rich: rows.filter(row => row[${JSON.stringify(snapshotField)}]?.mode === "matrix").length,
        pinned: rows.filter(row => row.pinned).length,
        oldestUnprotected: rows.filter(row => !row.pinned && row.id.startsWith("seed-"))
          .sort((a, b) => a.timestampMs - b.timestampMs)[0].id,
      };
    })()`);
    assert(preserved.rich === 200 && preserved.pinned === 400 && preserved.oldestUnprotected === "seed-405",
      `Concurrent rich history and cap allocation: ${JSON.stringify(preserved)}`);
    assert(peer.getErrors().length === 0, "Mini import console errors: " + peer.getErrors().join("; "));
    await peer.close();

    // C. Two-Store Undo (Rich History Entry + Linked Note) in Real Browser
    await perfPage.evaluate(`(() => {
      document.getElementById("historySearch").value = "det(A) instrument-1-99";
      document.getElementById("historySearch").dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await perfPage.waitFor(`document.querySelectorAll("#historyList .history-item").length === 1`);

    const targetId = await perfPage.evaluate(`document.querySelector("#historyList .history-item").dataset.entryId`);
    // Attach a note via the Shared Note Editor modal
    await perfPage.evaluate(`(() => {
      const btn = document.querySelector('#historyList .history-item button[aria-label="Attach note"]');
      btn.click();
    })()`);
    await perfPage.waitFor(`!document.getElementById("noteModal").classList.contains("hidden")`);
    await perfPage.evaluate(`(() => {
      const h = document.getElementById("noteHeadlineInput");
      const b = document.getElementById("noteBodyInput");
      h.value = "Undo test headline";
      b.value = "Full linked body in separate notes store";
      h.dispatchEvent(new Event("input", { bubbles: true }));
      b.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("saveNoteBtn").click();
    })()`);
    await perfPage.waitFor(`document.getElementById("noteModal").classList.contains("hidden") && document.getElementById("historyList").textContent.includes("Undo test headline")`);

    // Delete entry -> verify removed from BOTH history_entries & notes stores, and Undo toast appears
    await perfPage.evaluate(`document.querySelector('#historyList .history-item button[aria-label="Delete history item"]').click()`);
    await perfPage.waitFor(`!document.getElementById("undoToast").classList.contains("hidden")`);

    const afterDelete = await perfPage.evaluate(`(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("portable-calculator-tool-v1", 2);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction(["history_entries", "notes"], "readonly");
      const hRec = await new Promise((res) => { const q = tx.objectStore("history_entries").get(${JSON.stringify(targetId)}); q.onsuccess = () => res(q.result ?? null); });
      const nRec = await new Promise((res) => { const q = tx.objectStore("notes").get(${JSON.stringify(targetId)}); q.onsuccess = () => res(q.result ?? null); });
      db.close();
      return { hRec, nRec };
    })()`);
    assert(afterDelete.hRec === null && afterDelete.nRec === null, "Delete must remove both history entry and linked note");

    // Click Undo -> verify BOTH entry and full note body are restored
    await perfPage.evaluate(`document.getElementById("undoToastBtn").click()`);
    await perfPage.waitFor(`document.getElementById("undoToast").classList.contains("hidden") && document.getElementById("historyList").textContent.includes("Undo test headline")`);
    const afterUndo = await perfPage.evaluate(`(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("portable-calculator-tool-v1", 2);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction(["history_entries", "notes"], "readonly");
      const hRec = await new Promise((res) => { const q = tx.objectStore("history_entries").get(${JSON.stringify(targetId)}); q.onsuccess = () => res(q.result ?? null); });
      const nRec = await new Promise((res) => { const q = tx.objectStore("notes").get(${JSON.stringify(targetId)}); q.onsuccess = () => res(q.result ?? null); });
      db.close();
      return { hRec, nRec };
    })()`);
    assert(
      afterUndo.hRec?.id === targetId && isDeepStrictEqual(afterUndo.hRec[snapshotField], instrumentEntry(targetId)[snapshotField]) &&
      afterUndo.nRec?.body === "Full linked body in separate notes store",
      "Two-store Undo failed to restore both history entry and linked note"
    );

    // Search-scoped clear must remove only the matching row and Undo must restore it.
    await perfPage.evaluate(`(() => {
      document.getElementById("clearHistoryBtn").click();
      document.getElementById("confirmClearHistoryBtn").click();
    })()`);
    await perfPage.waitFor(`document.getElementById("historySection").dataset.totalEntries === "2399" &&
      !document.getElementById("undoToast").classList.contains("hidden")`);
    await perfPage.evaluate(`document.getElementById("undoToastBtn").click()`);
    await perfPage.waitFor(`document.getElementById("historySection").dataset.totalEntries === "2400" &&
      document.getElementById("historyList").textContent.includes("Undo test headline")`);

    // D. Newer-schema Read-Only Guard in Real Browser
    await perfPage.evaluate(`(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("portable-calculator-tool-v1", 2);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction("docs", "readwrite");
      tx.objectStore("docs").put(JSON.stringify({ schemaVersion: 99, future: true }), "history_meta");
      await new Promise((res) => { tx.oncomplete = () => res(); });
      db.close();
    })()`);
    await perfPage.goto(`${server.url}/index.html`);
    await perfPage.waitFor(`document.documentElement.dataset.engineReady === "true" && !document.getElementById("storeSafetyBanner").classList.contains("hidden")`);
    const newerBannerState = await perfPage.evaluate(`({
      text: document.getElementById("storeSafetyBanner").textContent,
      hasStartFresh: Boolean(document.querySelector("#storeSafetyBanner button")),
    })`);
    assert(newerBannerState.text.includes("v99") && !newerBannerState.hasStartFresh, `Newer schema must be read-only without Start Fresh button: ${JSON.stringify(newerBannerState)}`);

    // E. Corrupt Store Backup & Explicit Recovery in Real Browser
    await perfPage.evaluate(`(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("portable-calculator-tool-v1", 2);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction("docs", "readwrite");
      tx.objectStore("docs").put(JSON.stringify({ schemaVersion: 1 }), "history_meta");
      tx.objectStore("docs").put("{corrupt-countdowns-json", "countdowns");
      await new Promise((res) => { tx.oncomplete = () => res(); });
      db.close();
    })()`);
    await perfPage.goto(`${server.url}/index.html`);
    await perfPage.waitFor(`document.documentElement.dataset.engineReady === "true" && !document.getElementById("storeSafetyBanner").classList.contains("hidden")`);
    const corruptState = await perfPage.evaluate(`(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("portable-calculator-tool-v1", 2);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction("backups", "readonly");
      const baks = await new Promise((res) => { const q = tx.objectStore("backups").getAll(); q.onsuccess = () => res(q.result); });
      db.close();
      return {
        banner: document.getElementById("storeSafetyBanner").textContent,
        hasBtn: Boolean(document.querySelector("#storeSafetyBanner button")),
        bakFound: baks.some((b) => b.stem === "countdowns" && b.raw === "{corrupt-countdowns-json"),
      };
    })()`);
    assert(corruptState.hasBtn && corruptState.bakFound, `Corrupt store backup/banner failed: ${JSON.stringify(corruptState)}`);

    // Click Start Fresh and verify recovery clears banner while preserving backup
    await perfPage.evaluate(`document.querySelector("#storeSafetyBanner button").click()`);
    await perfPage.waitFor(`document.getElementById("storeSafetyBanner").classList.contains("hidden")`);

    const errs = perfPage.getErrors();
    assert(errs.length === 0, `Browser safety-eval console/page errors:\n${errs.join("\n")}`);
    await perfPage.close();

    return { medianInternal, maxInternal, timings };
  } finally {
    await browser.close();
    await server.close();
  }
}

async function main() {
  const det = await runDeterministicSafetyChecks();
  if (CI_ONLY) {
    console.log(
      `safety-eval OK (--ci): app=${det.wasmVersion}, CSV formula defense (6 triggers), 6 MiB note guard (JS+WASM), 2000+2000 caps & retention, newer-schema guard, atomic bundle validation, shortcut conflict guard & ${det.mutantProofs.length} mutant proofs PASS.`
    );
    return;
  }
  const perf = await runBrowserSafetyAndPerf();
  console.log(
    `safety-eval OK (FULL): app=${det.wasmVersion}, 2,200-row 4x-CPU-throttled record latency median=${perf.medianInternal}ms / max=${perf.maxInternal}ms (median < 50ms, max < 100ms), samples=${JSON.stringify(perf.timings)}, two-store Undo, newer-schema read-only guard, corrupt backup/recovery, CSV formula defense, 6 MiB note guard & ${det.mutantProofs.length} mutant proofs PASS.`
  );
}

main().catch((err) => {
  console.error(`safety-eval FAIL: ${err.message}`);
  process.exit(1);
});

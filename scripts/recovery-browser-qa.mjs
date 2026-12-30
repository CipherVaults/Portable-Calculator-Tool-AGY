#!/usr/bin/env node
// Real storage, WASM and UI, synthetic data in fresh, muted browser contexts.
//   node scripts/recovery-browser-qa.mjs [--engine chromium|firefox|webkit] [--single] [case ...]
// Run build-web first. Both builds use the loopback server so tabs share an origin.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { json } from "node:stream/consumers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, firefox, webkit } from "playwright-core";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { buildExportBundle } from "../web/src/storage-core.js";
import { findLocalBrowser } from "./browser-boot.mjs";
import { row } from "./import-reasons-cases.mjs";
import { preferLastApp } from "./instrument-start-qa.mjs";
import { startStaticServer } from "./serve-web.mjs";

const en = I18N_CATALOGS.en;
const bundle = parts => buildExportBundle({ appVersion: "3.0.0", ...parts });
const note = id => ({ schemaVersion: 1, id, headline: "Check " + id, body: "النسخة التجريبية\nπ ≈ 3.14159", updatedAtMs: 1766000000001 });
const pinned = id => ({ ...row(id), expression: "saved " + id, pinned: true, note: null });
const linked = id => ({ ...pinned(id), note: { headline: note(id).headline, hasBody: true } });
const ready = page => page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
const reload = async page => { await page.reload({ waitUntil: "domcontentloaded" }); await ready(page); };

async function profile(browser, url, run) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 920 }, acceptDownloads: true });
  const errors = [];
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  await context.addInitScript(() => {
    for (const key of ["AudioContext", "webkitAudioContext"]) Object.defineProperty(window, key, { value: undefined });
  });
  const open = async () => {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await ready(page);
    return page;
  };
  try {
    const result = await run(context, open);
    assert.deepEqual(errors, [], "Uncaught page errors: " + errors.join(", "));
    return result;
  } finally {
    await context.close();
  }
}

// Start both imports before releasing either file read. The browser still
// decides when each window obtains the Web Lock or the IndexedDB transaction.
async function choose(page, file, hold = false) {
  await page.evaluate(hold => {
    document.getElementById("historyImportStatus").textContent = "";
    if (hold) {
      const read = File.prototype.text;
      File.prototype.text = async function () {
        File.prototype.text = read;
        await new Promise(resolve => { window.releaseFile = resolve; });
        return read.call(this);
      };
    }
  }, hold);
  await page.locator("#importFileInput").setInputFiles({
    name: "synthetic.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
  });
  if (hold) await page.waitForFunction(() => typeof window.releaseFile === "function");
}

async function answer(page) {
  await page.waitForFunction(() => {
    const status = document.getElementById("historyImportStatus");
    return !status.classList.contains("hidden") && status.textContent;
  });
  return page.locator("#historyImportStatus").evaluate(el => ({ text: el.textContent, error: el.classList.contains("is-error") }));
}

async function restore(page, file) {
  await choose(page, file);
  const result = await answer(page);
  assert(!result.error, result.text);
}

// Read one consistent snapshot, including the records which guard an unfinished import.
function snapshot(page) {
  return page.evaluate(async () => {
    const request = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const db = await request(indexedDB.open("portable-calculator-tool-v1"));
    try {
      const tx = db.transaction(["history_entries", "notes", "docs", "backups"]);
      const doc = name => request(tx.objectStore("docs").get(name));
      const [rows, notes, counts, writer, open, undo] = await Promise.all([
        request(tx.objectStore("history_entries").getAll()), request(tx.objectStore("notes").getAll()),
        doc("history_counts"), doc("import_writer"), doc("import_open"), request(tx.objectStore("backups").get("import-undo")),
      ]);
      return { rows, notes, counts, pending: Boolean(writer || open || undo) };
    } finally { db.close(); }
  });
}

async function capacity(useLocks, context, open) {
  if (!useLocks) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined }));
  const first = await open();
  await restore(first, bundle({ historyEntries: Array.from({ length: 1999 }, (_, i) => pinned("p" + i)) }));
  const before = await snapshot(first);
  assert.deepEqual(before.counts, { total: 1999, protected: 1999 });
  assert.equal(before.rows.length, 1999);
  const tabs = [first, await open()];
  const ids = ["A", "B"];
  await Promise.all(tabs.map(async (tab, i) => {
    assert.equal(await tab.evaluate(() => Boolean(navigator.locks)), useLocks);
    await choose(tab, bundle({ historyEntries: [linked(ids[i])], notes: [note(ids[i])] }), true);
  }));
  await Promise.all(tabs.map(tab => tab.evaluate(() => window.releaseFile())));
  const outcomes = await Promise.all(tabs.map(answer));
  assert.equal(outcomes.filter(o => o.error).length, 1, JSON.stringify(outcomes));
  const reason = en["history.protectedCapReached"].replace("{{max}}", "2000");
  assert(outcomes.find(o => o.error).text.includes(reason), JSON.stringify(outcomes));
  const winner = ids[outcomes.findIndex(o => !o.error)];
  for (const reopened of [false, true]) {
    if (reopened) await reload(tabs[1]);
    const state = await snapshot(tabs[1]);
    assert.deepEqual(state.counts, { total: 2000, protected: 2000 });
    assert(isDeepStrictEqual(state.rows.filter(r => r.id !== winner), before.rows), "A previously protected row changed");
    const added = state.rows.filter(r => r.id === winner);
    assert.equal(added.length, 1);
    assert.equal(added[0].pinned, true);
    assert.deepEqual(added[0].note, linked(winner).note);
    assert.deepEqual(state.notes, [note(winner)]);
    // A completed write can leave a committed marker until the next startup.
    if (reopened) assert.equal(state.pending, false);
  }
}

// Keep the WASM worker and the app's deadline. Change only the delivery
// of a request. Observe both real reply IDs so a dropped message cannot pass.
function holdCalculation() {
  const send = Worker.prototype.postMessage;
  const stop = Worker.prototype.terminate;
  const workers = new Set();
  const state = window.calculation = { hold: false, starts: 0, stops: 0, sent: [], replies: [] };
  Worker.prototype.postMessage = function (msg, ...rest) {
    if (msg?.op === "calc.calculus") {
      if (!workers.has(this)) {
        workers.add(this);
        state.starts++;
        this.addEventListener("message", e => {
          if (state.sent.some(request => request.id === e.data?.id)) state.replies.push(e.data.id);
        });
      }
      state.sent.push({ id: msg.id, expression: JSON.parse(msg.req).expression });
      if (state.hold) {
        state.hold = false;
        window.releaseCalculation = () => send.call(this, msg, ...rest);
        return;
      }
    }
    return send.call(this, msg, ...rest);
  };
  Worker.prototype.terminate = function (...args) {
    if (workers.has(this)) state.stops++;
    return stop.call(this, ...args);
  };
}

async function worker(context, open) {
  await context.addInitScript(holdCalculation);
  const page = await open();
  const key = id => page.locator('[data-key-id="' + id + '"]').click();
  const field = id => page.locator("#sci-calculus-" + id);
  const result = page.locator(".lcd-content .area-result bdi");
  const hold = () => page.evaluate(() => { window.calculation.hold = true; });
  const saved = async () => (await snapshot(page)).rows.map(r => r.inputs.fields.expression).sort();
  async function checkHistory(expected) {
    // History is saved after the result is shown.
    const deadline = Date.now() + 5000;
    let rows = await saved();
    while (rows.length < expected.length && Date.now() < deadline) {
      await page.waitForTimeout(25);
      rows = await saved();
    }
    assert.deepEqual(rows, expected);
  }
  await key("home");
  await page.locator('#sciHomeGrid [data-app="calculate"]').click();
  await key("tools");
  await page.locator("#sciLcdMenu").getByRole("button", { name: en["sci.calculus"], exact: true }).click();
  await field("action").selectOption("integral");
  await field("expression").fill("x^2");
  await field("a").fill("0");
  await field("b").fill("1");
  await hold();
  await key("exe");
  await page.waitForFunction(() => window.calculation.sent.length === 1);
  await field("expression").fill("x");
  await key("exe");
  assert.equal(Number(await result.innerText()), 0.5);
  await page.evaluate(() => window.releaseCalculation());
  await page.waitForFunction(() => window.calculation.replies.length === 2);
  const { sent, replies } = await page.evaluate(() => window.calculation);
  assert.deepEqual(replies, [sent[1].id, sent[0].id]);
  assert.equal(Number(await result.innerText()), 0.5);
  await checkHistory(["x"]);

  await key("prev");
  await field("expression").fill("2*x");
  await hold();
  const started = performance.now();
  await key("exe");
  await page.waitForFunction(() => window.calculation.stops === 1, null, { timeout: 25000 });
  const elapsed = Math.round(performance.now() - started);
  assert(elapsed >= 14900, "Worker stopped early after " + elapsed + " ms");
  assert.match(await page.locator("#sci-calculus-submit + .field-error").innerText(), /timed out/i);
  assert.equal(await field("expression").inputValue(), "2*x");
  assert.deepEqual(await saved(), ["x"]);
  await key("exe");
  assert.equal(Number(await result.innerText()), 1);
  const final = await page.evaluate(() => window.calculation);
  assert.equal(final.starts, 2);
  assert.equal(final.stops, 1);
  assert.deepEqual(final.sent.map(r => r.expression), ["x^2", "x", "2*x", "2*x"]);
  assert.deepEqual(final.replies, [...replies, final.sent[3].id]);
  await checkHistory(["2*x", "x"]);
  await reload(page);
  assert.deepEqual(await saved(), ["2*x", "x"]);
  console.log("  reply IDs", final.replies.join(", "), "timeout", elapsed, "ms");
}

const faults = {
  corrupt: ["read-only", "readOnly"], future: ["read-only", "newerSchema"],
  oversized: ["read-only", "readOnly"], denied: ["read-only", "readOnly"],
  quota: ["quota-error", "quotaError"], conflict: ["conflict", "conflict"],
};

async function autosave(mode, _context, open) {
  const page = await open();
  const key = "pcalc:instrument:main";
  const input = page.locator("#sciExprInput");
  await input.fill("73+");
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.document?.calculator?.expression === "73+" &&
    document.getElementById("sessionPersistBanner").dataset.state === "saved", key);

  // Keep access to the original bytes even when the page cannot read storage.
  function inject({ key, mode }) {
    if (!sessionStorage.getItem("fault")) return;
    sessionStorage.removeItem("fault");
    const store = window.localStorage;
    const raw = store.getItem(key);
    if (mode === "corrupt") store.setItem(key, '{"version":');
    if (mode === "future") store.setItem(key, JSON.stringify({ version: 23, revision: 19, document: { future: true } }));
    // Whitespace keeps the valid document intact. Only the byte budget is exceeded.
    if (mode === "oversized") store.setItem(key, raw + " ".repeat(1048577 - new TextEncoder().encode(raw).length));
    if (mode === "denied") Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("No storage", "SecurityError"); },
    });
    if (mode === "quota") {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (this === store && k === key) throw new DOMException("Full", "QuotaExceededError");
        return set.call(this, k, v);
      };
    }
    if (mode === "conflict") {
      const newer = JSON.parse(raw);
      newer.revision++;
      newer.document.calculator.expression = "82+";
      store.setItem(key, JSON.stringify(newer));
    }
    window.original = store.getItem(key);
    window.readSaved = () => store.getItem(key);
  }
  await page.evaluate(() => sessionStorage.setItem("fault", "yes"));
  if (mode === "quota" || mode === "conflict") await page.evaluate(inject, { key, mode });
  else {
    await page.addInitScript(inject, { key, mode });
    await reload(page);
  }
  await input.fill("54+");
  const [state, reason] = faults[mode];
  await page.locator('#sessionPersistBanner[data-state="' + state + '"]').waitFor();
  assert(await page.locator("#sessionPersistExportBtn").isVisible());
  assert.equal(await page.locator("#sessionPersistText").textContent(), en["persist." + reason]);
  const original = await page.evaluate(() => window.original);
  assert(original && await page.evaluate(() => window.readSaved() === window.original));
  await reload(page); // Also exercise the pagehide save attempt.
  if (["denied", "quota", "conflict"].includes(mode)) assert.equal(await input.inputValue(), mode === "conflict" ? "82+" : "73+");
  assert(await page.evaluate(({ key, original }) => localStorage.getItem(key) === original, { key, original }));
}

// Read the real JSON download inside Playwright's disposable profile.
async function backup(page) {
  const [file] = await Promise.all([
    page.waitForEvent("download"), page.locator("#exportJsonBtn").evaluate(button => button.click()),
  ]);
  assert.match(file.suggestedFilename(), /^portable-calculator-bundle-.*\.json$/);
  const status = await answer(page);
  assert(!status.error, status.text);
  return json(await file.createReadStream());
}

async function project(browser, url, _context, open) {
  const page = await open();
  await preferLastApp(page);
  const initial = await backup(page);
  const countdown = { id: "a", title: "Study", targetDate: "2031-05-06", targetTime: null, targetUtcOffsetMinutes: null,
    startDate: null, startTime: null, mark: null, note: null, savedAtMs: 1766000000000, finishedSeenAtMs: null };
  const lists = { version: 1, lists: Array.from({ length: 26 }, (_, i) => i
    ? { name: "", values: [], colors: [] } : { name: "Sample", values: ["2", "7", "11"], colors: [0, 2, 1] }) };
  const figures = { shapeA: { version: 1, figure: { objects: [], measures: [], constraints: [], title: "First figure" } } };
  await restore(page, bundle({
    settings: { ...initial.parts.settings, theme: "daylight" }, countdowns: { schemaVersion: 1, items: [countdown] },
    historyEntries: [linked("r1")], notes: [note("r1")], project: {
      projectVersion: 1, memoryBank: { slots: [{ value: "23" }] }, scientificSession: null,
      statListFiles: { 2: lists }, geometryFigures: figures,
    },
  }));
  const click = selector => page.locator(selector).first().evaluate(el => el.click());
  const view = async app => { await click('[data-key-id="home"]'); await click('#sciHomeGrid [data-app="' + app + '"]'); };
  const edit = (selector, value) => page.locator(selector).first().evaluate((el, value) => {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
  await view("calculate");
  await edit("#sciExprInput", "47+");
  await view("sheet");
  await page.waitForFunction(() => document.querySelector('[data-address="C3"]')?.textContent === "12");
  await click('[data-address="A3"]');
  await edit('[data-field="source"]', "7");
  await click('[data-key-id="exe"]');
  await page.waitForFunction(() => document.querySelector('[data-address="C3"]')?.textContent === "21");
  await click('[data-address="A3"]');
  await edit('[data-field="source"]', "99+");
  await view("graph");
  if (await page.locator("#card-scientific").getAttribute("data-lcd-tab") === "graph") await click('[data-key-id="prev"]');
  await edit('[data-graph-field="y0"]', "x^2+");
  const draft = () => document.querySelector('[data-graph-field="y0"]')?.value === "x^2+";
  await page.waitForFunction(() => localStorage.getItem("pcalc:instrument:main")?.includes("x^2+"));
  const live = await backup(page);
  await reload(page);
  await page.waitForFunction(draft);
  const source = await backup(page);
  // Opening the source itself can fill in the draft's implicit language.
  const expected = structuredClone(live.parts);
  expected.project.scientificSession.graph.documents.graph.draftLocales.functions.y0 ??= "en";
  assert.deepEqual(source.parts, expected);
  const doc = source.parts.project.scientificSession;
  assert.equal(doc.app, "graph");
  assert.equal(doc.tab, "functions");
  assert.equal(doc.calculator.expression, "47+");
  assert.equal(doc.forms.sheet.fields.source, "99+");
  assert.equal(doc.forms.sheet.cells.find(c => c.address === "A3").source, "7");
  assert.equal(doc.graph.documents.graph.functions[0].expression, "x^3-x");
  assert.deepEqual(source.parts.notes, [note("r1")]);
  assert.equal(source.parts.settings.theme, "daylight");
  assert.equal(source.parts.countdowns.items[0].title, "Study");
  assert.equal(source.parts.project.memoryBank.slots[0].value, "23");
  assert.deepEqual(source.parts.project.statListFiles[2], lists);
  assert.deepEqual(source.parts.project.geometryFigures, figures);

  await profile(browser, url, async (_ctx, fresh) => {
    const other = await fresh();
    const empty = await backup(other);
    assert.equal(empty.parts.notes.length, 0);
    assert.equal(empty.parts.history.entries.length, 0);
    await restore(other, live);
    assert.deepEqual((await backup(other)).parts, source.parts);
    await reload(other);
    await other.waitForFunction(draft);
    assert.deepEqual((await backup(other)).parts, source.parts);
  });
}

export async function verifyRecovery(browser, url, names = []) {
  const cases = {
    capacity: capacity.bind(null, true),
    "capacity-no-locks": capacity.bind(null, false),
    worker,
    project: project.bind(null, browser, url),
    ...Object.fromEntries(Object.keys(faults).map(mode => [mode, autosave.bind(null, mode)])),
  };
  const selected = names.length ? names : Object.keys(cases);
  for (const name of selected) assert(Object.hasOwn(cases, name), "Unknown recovery case " + name);
  for (const name of selected) {
    const started = Date.now();
    await profile(browser, url, cases[name]);
    console.log("PASS", name, Date.now() - started, "ms");
  }
  console.log("recovery-browser-qa OK", selected.length, "cases");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const index = args.indexOf("--engine");
  const engine = index < 0 ? "chromium" : args.splice(index, 2)[1];
  const engines = { chromium, firefox, webkit };
  assert(Object.hasOwn(engines, engine), "Unknown browser " + engine);
  const single = args.includes("--single");
  if (single) args.splice(args.indexOf("--single"), 1);
  const browser = await engines[engine].launch(engine === "chromium"
    ? { headless: true, executablePath: findLocalBrowser(), args: ["--mute-audio"] } : { headless: true });
  let server;
  try {
    server = await startStaticServer(single ? { dir: fileURLToPath(new URL("../target/web-single/", import.meta.url)) } : {});
    console.log(engine, browser.version(), single ? "single" : "web");
    const path = single ? "/portable-calculator-tool.html" : "/";
    await verifyRecovery(browser, server.url + path + "?view=scientific&lang=en", args);
  } finally {
    await browser.close();
    await server?.close();
  }
}

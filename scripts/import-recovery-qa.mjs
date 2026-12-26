#!/usr/bin/env node
// Import, backup and recovery QA on the built web app, with made-up data only.
// Requires target/web (run build-wasm.mjs and build-web.mjs first).
//
//   node scripts/import-recovery-qa.mjs
//
// 1. Stops the page at every storage write of an import and opens it again. The stores must
//    match the state before the import, and the app must say that it put the data back.
// 2. Refuses storage from each write onwards. The import must fail, and after the next start
//    everything must match the state before it.
// 3. Checks "start fresh", refused writes and incomplete backups for truthful results.
// 4. Imports into a full history. Saved entries must stay, and the app must say that it is
//    working and what did not fit.
// 5. Stops an import that brings a shorter History period, and refuses to put the settings
//    back at the next start. That start must not remove old entries by the import's period.
// 6. The same import, but the next start cannot read the undo record: once, twice or at all.
//    That is not "no record". Nothing may be removed, and the undo must follow later.
// 7. Two more windows (frames of the same app) share a History with one free place. One stops in
//    an import, the other saves results, imports again or picks a shorter period. No entry may
//    go that would have stayed without the import. After a finished import the limit works as usual.
// 8. The other window deletes an entry while an import has stored its new note, but not yet the
//    new entry. The imported entry must come with its note. note-compare.test.mjs has the desktop.
//
// Reloading the page stands in for a crash. Killing the browser process, power loss and the
// desktop store need their own tests.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { buildExportBundle } from "../web/src/storage-core.js";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { expectedText } from "./import-reasons-cases.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const row = (id, text, extra = {}) => ({ id, tool: "percent", calculator: "change", expression: text, result: "1.00%",
  timestampMs: 1766000000000, pinned: false, mark: null, savedBy: "manual", surface: "main", parentId: null, note: null,
  ref: { traceLines: [text] }, inputs: { originalValue: "1", newValue: "2" }, ...extra });
const countdown = (id, title) => ({ id, title, targetDate: "2031-05-06", targetTime: null, targetUtcOffsetMinutes: null,
  startDate: null, startTime: null, mark: null, note: null, savedAtMs: 1766000000000, finishedSeenAtMs: null });
const note = (id, text) => ({ schemaVersion: 1, id, headline: text, body: text + " body", updatedAtMs: 1766000000001 });
const figure = (title) => ({ version: 1, figure: { objects: [], measures: [], constraints: [], title } });
const list = (values) => ({ version: 1, lists: Array.from({ length: 26 }, (_, i) => ({ name: "", values: i ? [] : values, colors: i ? [] : values.map(() => 0) })) });
const linked = (headline) => ({ note: { headline, hasBody: true } });
const project = (value, lists, figures, session = null) =>
  ({ projectVersion: 1, memoryBank: { slots: [{ value }] }, scientificSession: session, statListFiles: lists, geometryFigures: figures });
const bundle = (settings, countdowns, historyEntries, notes, parts) => buildExportBundle({ appVersion: "3.0.0", settings,
  countdowns: { schemaVersion: 1, items: countdowns }, historyEntries, notes, project: parts });

const OLD = bundle(null, [countdown("a", "old A"), countdown("b", "old B")],
  [row("r1", "old 1", linked("old")), row("r2", "old 2")], [note("r1", "old")],
  project("11", { 1: list(["1", "2"]) }, { alpha: figure("old"), beta: figure("old") }));

// Runs in the page. Numbers every durable write and stops the page, or refuses storage, at one.
const HOOKS = `(() => {
  const S = window.__rec = { n: 0, stopAt: 0, stopOn: null, refuseFrom: 0, refuse: null, stopped: false, log: [] };
  const full = () => new DOMException("test: storage refused", "QuotaExceededError");
  // Kept across reloads of this tab, so an error just before one still counts.
  const keep = Storage.prototype.setItem;
  const uncaught = (text) => keep.call(sessionStorage, "rec:uncaught", JSON.stringify([...JSON.parse(sessionStorage.getItem("rec:uncaught") ?? "[]"), text]));
  addEventListener("error", (event) => uncaught("error: " + (event.error?.stack || event.message)));
  addEventListener("unhandledrejection", (event) => uncaught("unhandled rejection: " + (event.reason?.message || event.reason)));
  const point = (what) => {
    if (S.stopped) throw full();
    S.n += 1; S.log.push(what);
    if (S.n === S.stopAt || (S.stopOn && new RegExp(S.stopOn).test(what))) { S.stopped = true; location.reload(); throw full(); }
    if ((S.refuseFrom && S.n >= S.refuseFrom) || (S.refuse && new RegExp(S.refuse).test(what))) throw full();
  };
  for (const name of ["setItem", "removeItem"]) {
    const original = Storage.prototype[name];
    Storage.prototype[name] = function (...args) { if (this === localStorage) point(name + " " + args[0]); return original.apply(this, args); };
  }
  for (const name of ["put", "add", "delete", "clear"]) {
    const original = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function (...args) {
      try { point(name + " " + this.name + " " + (args[1] ?? args[0]?.id ?? args[0])); } catch (err) { try { this.transaction.abort(); } catch {} throw err; }
      return original.apply(this, args);
    };
  }
  const open = () => new Promise((ok, no) => { const q = indexedDB.open("portable-calculator-tool-v1", 2); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const all = (db, store) => new Promise((ok, no) => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const get = (db, key) => new Promise((ok, no) => { const q = db.transaction("docs").objectStore("docs").get(key); q.onsuccess = () => ok(q.result ?? null); q.onerror = () => no(q.error); });
  const parse = (raw) => typeof raw === "string" ? JSON.parse(raw) : raw;
  const status = document.getElementById("historyImportStatus");
  S.dump = async () => {
    const db = await open();
    try {
      const local = {};
      for (const key of Object.keys(localStorage).sort()) if (/^pcalc:(geometry|instrument|v1:memoryBank)/.test(key)) local[key] = localStorage.getItem(key);
      const byId = (a, b) => a.id < b.id ? -1 : 1;
      return { settings: parse(await get(db, "settings")), countdowns: parse(await get(db, "countdowns")),
        history: (await all(db, "history_entries")).sort(byId), notes: (await all(db, "notes")).sort(byId), local };
    } finally { db.close(); }
  };
  S.write = async (store, value, key) => { const db = await open(); const tx = db.transaction(store, "readwrite"); tx.objectStore(store).put(value, key);
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  S.clear = async (store) => { const db = await open(); const tx = db.transaction(store, "readwrite"); tx.objectStore(store).clear();
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  // Stands in for a note that cannot be read for a moment.
  const read = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (key) { if (S.hideNotes && this.name === "notes") throw new DOMException("test: read refused", "UnknownError"); return read.call(this, key); };
  S.count = async (store) => { const db = await open(); try { return (await all(db, store)).length; } finally { db.close(); } };
  S.import = (text) => { status.textContent = ""; status.classList.add("hidden"); status.classList.remove("is-error");
    const files = new DataTransfer(); files.items.add(new File([text], "bundle.json", { type: "application/json" }));
    const input = document.getElementById("importFileInput"); input.files = files.files; input.dispatchEvent(new Event("change", { bubbles: true })); };
  // The line that stands where the result will appear while an import runs.
  S.working = () => { const line = status.previousElementSibling; return line?.getAttribute("role") === "status" && !line.classList.contains("hidden") ? line.textContent : ""; };
  S.said = () => ({ shown: !status.classList.contains("hidden") && status.textContent.length > 0, text: status.textContent, error: status.classList.contains("is-error") });
  S.banner = () => { const b = document.getElementById("storeSafetyBanner"); return b.classList.contains("hidden") ? "" : b.textContent; };
  S.export = async () => {
    const blobs = []; const create = URL.createObjectURL; URL.createObjectURL = (b) => { blobs.push(b); return create.call(URL, b); };
    const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () {};
    try { document.getElementById("exportJsonBtn").click(); for (let i = 0; i < 400 && !blobs.length; i++) await new Promise((r) => setTimeout(r, 25));
      await new Promise((r) => setTimeout(r, 100)); return { file: JSON.parse(await blobs[0].text()), said: S.said() };
    } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
  };
  return true;
})()`;

// Runs before the app. Fails chosen reads of the undo record, at once or later.
const FAIL_READS = `if (sessionStorage.getItem("rec:failReads")) {
  const { how, reads } = JSON.parse(sessionStorage.getItem("rec:failReads"));
  const get = IDBObjectStore.prototype.get;
  let n = 0;
  IDBObjectStore.prototype.get = function (key) {
    if (this.name !== "backups" || key !== "import-undo" || !(n += 1) || !(reads === "all" || reads.includes(n))) return get.call(this, key);
    window.__failedReads = (window.__failedReads ?? 0) + 1;
    const error = new DOMException("test: read failed", "UnknownError");
    if (how === "throw") throw error;
    if (how === "abort") { const request = get.call(this, key); this.transaction.abort(); return request; }
    const request = { error, result: undefined };
    setTimeout(() => request.onerror?.({ target: request }), 5);
    return request;
  };
}`;
// Refuses every write of the settings while the test asks for it.
const HOLD_SETTINGS = `if (sessionStorage.getItem("rec:holdSettings")) {
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === "docs" && args[1] === "settings") { try { this.transaction.abort(); } catch {} throw new DOMException("test: storage refused", "QuotaExceededError"); }
    return put.apply(this, args);
  };
}`;

// Runs in the page. Opens the app again in frames, which stand in for more windows.
const WINDOWS = `(() => {
  const pause = (ms) => new Promise((done) => setTimeout(done, ms)); const frames = {};
  const until = async (test, what) => { for (let i = 0; i < 1000; i++) { if (await test()) return; await pause(20); } throw Error("timed out: " + what); };
  const at = (name) => frames[name].contentWindow; const el = (name, id) => at(name).document.getElementById(id);
  const open = () => new Promise((ok, no) => { const q = indexedDB.open("portable-calculator-tool-v1", 2); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const T = window.__win = { rows: () => window.__rec.dump().then((d) => d.history) };
  T.fill = async (rows) => { const db = await open(); const tx = db.transaction(["history_entries", "docs"], "readwrite");
    tx.objectStore("history_entries").clear(); for (const row of rows) tx.objectStore("history_entries").put(row);
    tx.objectStore("docs").put({ total: rows.length, protected: 0 }, "history_counts");
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  T.open = async (name) => { const f = frames[name] = document.createElement("iframe"); f.width = 1200; f.height = 800; f.src = location.pathname + "?w=" + name; document.body.append(f);
    await until(() => f.contentDocument?.documentElement?.dataset.engineReady === "true", "window " + name); };
  T.close = async (name) => { frames[name].remove(); await pause(200); };
  // Keeps the news that a write is stored from the window that made it, as a crash would.
  T.hold = (name, store, key) => { const w = at(name); const put = w.IDBObjectStore.prototype.put; w.__held = null;
    w.IDBObjectStore.prototype.put = function (...args) {
      if (!w.__held && this.name === store && [args[1], args[0]?.id, args[0]?.key].includes(key)) {
        const tx = this.transaction; w.IDBObjectStore.prototype.put = put;
        const early = tx.oncomplete; tx.oncomplete = null; // Set before the write, or after it.
        tx.addEventListener("complete", (event) => { event.stopImmediatePropagation(); w.__held = () => (early ?? tx.oncomplete).call(tx, event); });
      }
      return put.apply(this, args);
    }; };
  T.held = (name) => until(() => at(name).__held, "the held write");
  T.release = (name, next) => { at(name).__held(); if (next) T.hold(name, ...next); };
  T.import = (name, text) => { const w = at(name); el(name, "historyImportStatus").textContent = "";
    const files = new w.DataTransfer(); files.items.add(new w.File([text], "bundle.json", { type: "application/json" }));
    const input = el(name, "importFileInput"); input.files = files.files; input.dispatchEvent(new w.Event("change", { bubbles: true })); };
  T.said = async (name) => { const s = el(name, "historyImportStatus"); await until(() => !s.classList.contains("hidden") && s.textContent, "the import result"); return { text: s.textContent, error: s.classList.contains("is-error") }; };
  T.save = async (name, value) => { const w = at(name); el(name, "tabPercentBtn").click(); await pause(50);
    for (const [id, v] of [["changeOrig", "5"], ["changeNew", value]]) { const i = el(name, id); i.value = v; i.dispatchEvent(new w.Event("input", { bubbles: true })); }
    el(name, "calcChangeBtn").click(); await until(async () => (await T.rows()).some((row) => row.inputs?.newValue === value), "the saved result " + value); };
  T.remove = async (name, id) => { el(name, "tabPercentBtn").click(); const find = () => at(name).document.querySelector('[data-entry-id="' + id + '"] .hcard-del-btn');
    await until(find, "the entry " + id); find().click(); await until(async () => !(await T.rows()).some((row) => row.id === id), "the deletion of " + id); };
  T.period = async (name, value) => { const s = el(name, "historyRetentionSelect"); s.value = value; s.dispatchEvent(new (at(name).Event)("change", { bubbles: true })); await pause(400); };
  return true;
})()`;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
// Native and web stores may leave out empty fields. Nothing else may differ.
const plain = (value) => JSON.parse(JSON.stringify(value, (key, v) => v === null || key === "revision" ? undefined : v));
function local(dump) {
  return { ...dump, local: Object.fromEntries(Object.entries(dump.local).map(([key, raw]) => [key, JSON.parse(raw)])) };
}
const same = (a, b) => isDeepStrictEqual(plain(local(a)), plain(local(b)));
// After an import the app soon saves the session again in its own words.
// Compare which app that session opens.
function opened(dump) {
  const session = JSON.parse(dump.local["pcalc:instrument:main"]);
  return { ...dump, local: { ...dump.local, "pcalc:instrument:main": JSON.stringify(session.document.app) } };
}

export async function verifyImportRecovery(page, url) {
  let checks = 0;
  const check = (ok, message) => { checks += 1; if (!ok) throw Error("import-recovery: " + message); };
  const boot = async () => {
    await page.goto(url + "/index.html?r=" + Math.random());
    await page.waitFor(`document.documentElement.dataset.engineReady === "true"`, 30000);
    await page.evaluate(HOOKS);
  };
  const waitSaid = async () => { await page.waitFor(`window.__rec.said().shown`, 30000); return page.evaluate(`window.__rec.said()`); };
  const load = async (data) => { await page.evaluate(`window.__rec.import(${JSON.stringify(JSON.stringify(data))})`); return waitSaid(); };
  const dump = () => page.evaluate(`window.__rec.dump()`);
  // A refused write must be handled where it happens. Nothing here hides an
  // uncaught error: the page and the browser still report it as usual.
  const calm = async (when) => {
    await pause(50);
    const seen = [...(page.getErrors?.() ?? []).filter((text) => !/^(console|log)\.error/.test(text)), ...await page.evaluate(`JSON.parse(sessionStorage.getItem("rec:uncaught") ?? "[]")`)];
    check(seen.length === 0, `${when}: ${seen.length} uncaught errors, first: ${seen[0]}`);
  };

  await boot();
  await page.evaluate(`document.getElementById("tabScientificBtn").click()`);
  check(!(await load(OLD)).error, "the starting data must import");
  const first = (await page.evaluate(`window.__rec.export()`)).file;
  const session = first.parts.project.scientificSession;
  check(!(await load(bundle(null, [], [], [], project("11", {}, {}, session)))).error, "the starting session must import");
  await pause(500);
  await boot();
  await pause(500);
  const before = await dump();
  const NEW = bundle({ ...first.parts.settings, theme: "daylight" }, [countdown("a", "new A"), countdown("n", "new N")],
    [row("r1", "new 1", linked("new")), row("r3", "new 3", linked("new"))], [note("r1", "new"), note("r3", "new")],
    project("99", { 1: list(["7"]), 2: list(["8"]) }, { alpha: figure("new"), delta: figure("new") }, { ...session, app: session.app === "graph" ? "calculate" : "graph" }));

  // How many writes does this import make?
  await page.evaluate(`window.__rec.n = 0`);
  check(!(await load(NEW)).error, "the test import must succeed");
  const after = await dump();
  check(!same(before, after), "the test import must change the stores");
  const log = await page.evaluate(`window.__rec.log`);
  const writes = await page.evaluate(`window.__rec.n`);
  const start = log.slice(-writes).findIndex((what) => what.startsWith("put backups")) + 1;
  check(start > 0, "the import must store its undo record before anything else");
  // The mark for other windows belongs to the same transaction. Before it is stored there is nothing to undo.
  const begun = Math.max(start, log.slice(-writes).findIndex((what) => what === "put docs import_open") + 1);
  const last = log.slice(-writes).findLastIndex((what) => what.startsWith("put backups")) + 1;

  const reset = async () => {
    await page.evaluate(`(() => { for (const key of Object.keys(localStorage)) if (/^pcalc:(geometry|instrument|v1:memoryBank)/.test(key)) localStorage.removeItem(key); })()`);
    for (const [key, raw] of Object.entries(before.local)) await page.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(raw)})`);
    for (const store of ["history_entries", "notes", "backups"]) await page.evaluate(`window.__rec.clear("${store}")`);
    for (const item of before.history) await page.evaluate(`window.__rec.write("history_entries", ${JSON.stringify(item)})`);
    for (const item of before.notes) await page.evaluate(`window.__rec.write("notes", ${JSON.stringify(item)})`);
    for (const key of ["settings", "countdowns"]) await page.evaluate(`window.__rec.write("docs", ${JSON.stringify(JSON.stringify(before[key]))}, "${key}")`);
    // Keep the departing page from saving its own session over the restored one.
    await page.evaluate(`window.__rec.stopped = true`);
    await boot();
    check(same(before, await dump()), "the test could not restore its starting data");
  };

  await reset();
  // Up to the finished mark the import must not have happened. The write after
  // it repeats the mark in the database, so by then the import is complete.
  for (let at = start; at <= last; at++) {
    await page.evaluate(`window.__rec.n = 0; window.__rec.stopAt = ${at}; window.__rec.import(${JSON.stringify(JSON.stringify(NEW))})`);
    await page.waitFor(`!window.__rec && document.documentElement.dataset.engineReady === "true"`, 30000);
    await page.evaluate(HOOKS);
    const now = await dump();
    check(at < last ? same(before, now) : same(opened(after), opened(now)), `stopped at write ${at} (${log[at - 1 + log.length - writes]}): old and new data are mixed`);
    const told = (await page.evaluate(`window.__rec.banner()`)).length > 0;
    await calm(`stopped at write ${at}`);
    if (at > begun) check(told === at < last, `stopped at write ${at}: the app must say so if it undid the import, and only then`);
  }
  await reset();
  for (let from = start; from <= last; from++) {
    await page.evaluate(`window.__rec.n = 0; window.__rec.refuseFrom = ${from}`);
    const said = await load(NEW);
    check(said.error === from < last, `storage refused from write ${from}: the import must ${from < last ? "fail" : "succeed"}`);
    await calm(`storage refused from write ${from}`);
    await page.evaluate(`window.__rec.stopped = true`);
    await boot();
    const now = await dump();
    check(from < last ? same(before, now) : same(opened(after), opened(now)), `storage refused from write ${from}: the message and the data after a restart differ`);
  }
  await reset();

  // A refused write is not a saved one.
  await page.evaluate(`window.__rec.refuse = "^put docs countdowns"`);
  check((await load(NEW)).error, "a refused countdown list must not be reported as imported");
  await page.evaluate(`window.__rec.refuse = null`);
  await boot();
  check(same(before, await dump()), "a refused countdown list must leave everything as it was");

  // Start fresh keeps damaged history while its safety copy cannot be stored.
  await page.evaluate(`window.__rec.write("history_entries", { id: "bad", tool: 5 })`);
  await boot();
  await page.evaluate(`window.__rec.clear("backups")`);
  await page.evaluate(`window.__rec.refuse = "^put backups"; document.querySelector("#storeSafetyBanner button").click()`);
  await pause(600);
  check(await page.evaluate(`window.__rec.count("history_entries")`) === before.history.length + 1, "start fresh deleted history without a safety copy");
  const partial = await page.evaluate(`window.__rec.export()`);
  check(partial.said.error, "a backup without the damaged history must say so");
  await page.evaluate(`window.__rec.refuse = null; document.querySelector("#storeSafetyBanner button").click()`);
  await pause(600);
  check(await page.evaluate(`window.__rec.count("history_entries")`) === 0 && await page.evaluate(`window.__rec.count("backups")`) > 0,
    "start fresh must move damaged history into a safety copy");
  // A full history keeps what was saved, whether the import succeeds or not.
  const fill = Array.from({ length: 1999 }, (_, i) => row("full" + i, "saved " + i, { timestampMs: 1766000000000 + i }));
  await page.evaluate(`window.__rec.clear("docs")`);
  await page.evaluate(`window.__rec.stopped = true`);
  await boot();
  const working = await page.evaluate(`window.__rec.import(${JSON.stringify(JSON.stringify(bundle(null, [], fill, [])))}), window.__rec.working()`);
  check(working.length > 0, "the app must show that a large import is running");
  check(!(await waitSaid()).error, "the full history must import");
  await pause(100);
  check(await page.evaluate(`window.__rec.working()`) === "", "the running message must go when the result is known");
  const kept = async () => (await dump()).history.filter((item) => item.id.startsWith("full")).length;
  const newer = Array.from({ length: 5 }, (_, i) => row("newer" + i, "newer " + i, { timestampMs: 1767000000000 + i }));
  const middle = newer.concat(fill.slice(0, 60)).map((item, i) => i === 40 ? { ...item, tool: "nothing" } : item);
  const refused = await load(bundle(null, [], middle, []));
  check(refused.error && refused.text === expectedText(I18N_CATALOGS.en, "reasonItem", "history", 41) && await kept() === 1999 && (await dump()).history.length === 1999, "one bad entry inside a group must stop the import before anything is stored: " + refused.text);
  const broken = await load(bundle(null, [], newer, [], project("11", {}, {}, { ...session, seed: "not a seed" })));
  check(broken.error && await kept() === 1999, "a rejected import must not remove entries from a full history");
  const full = await load(bundle(null, [], newer, []));
  const rows = (await dump()).history;
  check(await kept() === 1999 && rows.length === 2000 && rows.some((item) => item.id === "newer4"), "an import must not push saved entries out of a full history");
  check(full.error && full.text.includes("4") && full.text.includes("2000"), "an import must say how many entries did not fit: " + full.text);

  // Undo can only bring back a note that was read before it was deleted.
  await reset();
  await page.evaluate(`document.getElementById("tabPercentBtn").click()`);
  await page.waitFor(`document.querySelector('[data-entry-id="r1"] .hcard-del-btn')`, 30000);
  await page.evaluate(`window.__rec.hideNotes = true; document.querySelector('[data-entry-id="r1"] .hcard-del-btn').click()`);
  await pause(600);
  await page.evaluate(`document.getElementById("clearHistoryBtn").click(); document.getElementById("confirmClearHistoryBtn").click()`);
  await pause(600);
  await page.evaluate(`window.__rec.hideNotes = false`);
  check(same(before, await dump()), "an entry was deleted although its note could not be read");

  // An import that never finished must not decide what the start-up clean-up removes.
  for (const source of [HOLD_SETTINGS, FAIL_READS]) await (page.addInitScript ? page.addInitScript(source) : page.send("Page.addScriptToEvaluateOnNewDocument", { source }));
  const period = (days) => ({ ...first.parts.settings, historyRetentionDays: days });
  const old = row("old62", "62 days old", { timestampMs: Date.now() - 62 * 86_400_000 });
  check(!(await load(bundle(period(90), [], [old], []))).error, "the 90-day period must import");
  await page.evaluate(`sessionStorage.setItem("rec:holdSettings", "1"); window.__rec.stopOn = "^put docs countdowns"; window.__rec.import(${JSON.stringify(JSON.stringify(bundle(period(30), [countdown("p", "with a period")], [], [])))})`);
  await page.waitFor(`!window.__rec && document.documentElement.dataset.engineReady === "true"`, 30000);
  await page.evaluate(HOOKS);
  const stuck = await dump();
  check(stuck.settings.historyRetentionDays === 30 && (await page.evaluate(`window.__rec.banner()`)).length > 0, "the test must leave an import that is not undone yet");
  check(stuck.history.some((item) => item.id === "old62"), "a start removed an old entry by the period of an import that never finished");
  await page.evaluate(`sessionStorage.removeItem("rec:holdSettings")`);
  await boot();
  const back = await dump();
  check(back.settings.historyRetentionDays === 90 && back.history.some((item) => item.id === "old62"), "the next start must put the period back and keep the entry");

  // A read that fails says nothing about whether an unfinished import is waiting.
  const importLeft = () => page.evaluate(`new Promise((ok, no) => { const q = indexedDB.open("portable-calculator-tool-v1", 2); q.onerror = () => no(q.error);
    q.onsuccess = () => { const r = q.result.transaction("backups").objectStore("backups").getAllKeys(); r.onsuccess = () => { q.result.close(); ok(r.result.includes("import-undo")); }; }; })`);
  const said = () => page.evaluate(`window.__rec.banner()`);
  const undone = await (async () => { // The text for a finished undo, from an ordinary restart.
    await interrupt(null);
    check((await dump()).settings.historyRetentionDays === 90, "an ordinary restart must undo the import");
    return said();
  })();
  check(undone.length > 0, "an ordinary restart must say that the import was undone");
  async function interrupt(fault) {
    await page.evaluate(`sessionStorage.removeItem("rec:failReads")`);
    await boot();
    check(!(await load(bundle(period(90), [], [old], []))).error, "the 90-day period must import");
    await boot(); // This start drops the record of that finished import.
    const flag = fault ? `sessionStorage.setItem("rec:failReads", ${JSON.stringify(JSON.stringify(fault))});` : "";
    await page.evaluate(`${flag} window.__rec.stopOn = "^put docs countdowns"; window.__rec.import(${JSON.stringify(JSON.stringify(bundle(period(30), [countdown("p", "with a period")], [], [])))})`);
    await page.waitFor(`!window.__rec && document.documentElement.dataset.engineReady === "true"`, 30000);
    await page.evaluate(HOOKS);
  }
  for (const how of ["throw", "error", "abort"]) for (const reads of [[1], [2], [1, 2], [2, 3], "all"]) {
    const name = `undo record not readable (${how}, reads ${reads})`;
    await interrupt({ how, reads });
    check(await page.evaluate(`window.__failedReads ?? 0`) > 0 || reads[0] !== 1, name + ": the test must fail a read");
    const kept = async (when) => check((await dump()).history.some((item) => item.id === "old62"), `${name}: ${when} removed an old entry`);
    await kept("the start");
    if (await importLeft()) {
      check((await said()).length > 0 && await said() !== undone, name + ": the start must say that something is open, and not that all was put back");
      // Neither a new period nor another setting may lead to a removal, now or later.
      await page.evaluate(`(async () => { const s = document.getElementById("historyRetentionSelect"); for (const value of ["forever", "30"]) { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 300)); } })()`);
      await kept("choosing a period");
      if (how === "error") {
        await page.evaluate(`document.getElementById("settingsConfirmCdCheckbox")?.click()`);
        await pause(300);
      }
      check(await importLeft(), name + ": the undo record must stay");
    } else check((await dump()).settings.historyRetentionDays === 90 && await said() === undone, name + ": an undo that is finished must be complete, and must be told");
    await page.evaluate(`sessionStorage.removeItem("rec:failReads")`);
    for (const again of ["next", "second"]) {
      await boot();
      check((await dump()).settings.historyRetentionDays === 90 && !await importLeft(), `${name}: the ${again} start must have the 90 days back`);
      await kept(`the ${again} start`);
    }
  }

  // More windows share the limit. Only what would go without the import may go.
  const win = (call) => page.evaluate(`window.__win.${call}`);
  const text = (value) => JSON.stringify(JSON.stringify(value));
  const base = Date.now() - 10 * 86_400_000;
  const most = Array.from({ length: 1999 }, (_, i) => row("most" + i, "saved " + i, { timestampMs: base + i }));
  const one = (id) => bundle(null, [], [row(id, "imported " + id, { timestampMs: Date.now() - 60_000 })], []);
  const share = async (rows) => { await page.evaluate(`window.__rec.stopped = true`); await boot(); await page.evaluate(WINDOWS); await win(`fill(${JSON.stringify(rows)})`); };
  // "gone" oldest entries may be missing, and nothing else. "extra" imported ones are there too.
  const holds = async (name, { gone, saved, extra = [], total }) => {
    const ids = new Set((await win("rows()")).map((item) => item.id)); const lost = most.filter((item) => !ids.has(item.id)).map((item) => item.id);
    check(isDeepStrictEqual(lost, most.slice(0, gone).map((item) => item.id)), `${name}: ${lost.length} saved entries are gone, not ${gone}: ${lost.slice(0, 3)}`);
    for (const id of ["in", "again"]) check(ids.has(id) === extra.includes(id), `${name}: the imported entry "${id}" must ${extra.includes(id) ? "stay" : "go"}`);
    check(ids.size === most.length - gone + saved + extra.length && ids.size === total, `${name}: ${ids.size} entries, not ${total}`);
  };
  const restart = async () => { await page.evaluate(`window.__rec.stopped = true`); await boot(); await page.evaluate(WINDOWS); return said(); };
  await reset();
  await share(most);
  await win(`open("b")`);
  await win(`save("b", "701")`);
  await holds("no import", { gone: 0, saved: 1, total: 2000 });
  for (const when of ["before", "during"]) {
    const name = `a window opened ${when} an import that was cut off`;
    await share(most);
    if (when === "before") await win(`open("b")`);
    await win(`open("a")`);
    await win(`hold("a", "history_entries", "in")`);
    await win(`import("a", ${text(one("in"))})`);
    await win(`held("a")`);
    if (when === "during") await win(`open("b")`);
    await win(`close("a")`);
    await holds(name + ", the import", { gone: 0, saved: 0, extra: ["in"], total: 2000 });
    for (const [i, value] of ["701", "702", "703"].entries()) {
      await win(`save("b", "${value}")`);
      await holds(`${name}, save ${i + 1}`, { gone: i, saved: i + 1, extra: ["in"], total: 2001 });
    }
    await win(`close("b")`);
    check(await restart() === undone, name + ": the next start must say that the import was undone");
    await holds(name + ", the next start", { gone: 2, saved: 3, total: 2000 });
  }
  // Importing again undoes the unfinished import first.
  await share(most);
  await win(`open("b")`);
  await win(`open("a")`);
  await win(`hold("a", "history_entries", "in")`);
  await win(`import("a", ${text(one("in"))})`);
  await win(`held("a")`);
  await win(`close("a")`);
  await win(`import("b", ${text(one("again"))})`);
  check(!(await win(`said("b")`)).error, "importing again after an import was cut off must succeed");
  await holds("importing again", { gone: 0, saved: 0, extra: ["again"], total: 2000 });
  await win(`save("b", "701")`);
  await holds("a save after a finished import", { gone: 1, saved: 1, extra: ["again"], total: 2000 });
  // A result saved while an import runs takes the last free place.
  for (const cut of [true, false]) {
    const name = `a result saved while an import runs that is ${cut ? "cut off" : "finished"}`;
    await share(most);
    await win(`open("b")`);
    await win(`open("a")`);
    await win(`hold("a", "backups", "import-undo")`);
    await win(`import("a", ${text(one("in"))})`);
    await win(`held("a")`);
    await win(`save("b", "701")`);
    await win(`release("a", ${cut ? `["history_entries", "in"]` : "null"})`);
    if (cut) {
      await win(`held("a")`);
      await win(`close("a")`);
      await holds(name, { gone: 0, saved: 1, extra: ["in"], total: 2001 });
      check(await restart() === undone, name + ": the next start must say so");
      await holds(name + ", the next start", { gone: 0, saved: 1, total: 2000 });
    } else {
      check(!(await win(`said("a")`)).error, name + ": the import must succeed");
      await holds(name, { gone: 0, saved: 1, extra: ["in"], total: 2001 });
      await win(`save("b", "702")`);
      await holds(name + ", the next save", { gone: 2, saved: 2, extra: ["in"], total: 2000 });
    }
  }
  // A shorter period picked in another window cleans up only when no import is open.
  for (const running of [false, true]) {
    const name = `a shorter period while an import ${running ? "runs" : "waits to be undone"}`;
    await reset();
    check(!(await load(bundle(period(90), [], [old], []))).error, "the 90-day period must import");
    await page.evaluate(`window.__rec.stopped = true`);
    await boot();
    await page.evaluate(WINDOWS);
    await win(`open("b")`);
    await win(`open("a")`);
    await win(`hold("a", "docs", "countdowns")`);
    await win(`import("a", ${text(bundle(period(30), [countdown("p", "with a period")], [], []))})`);
    await win(`held("a")`);
    if (!running) await win(`close("a")`);
    await win(`period("b", "forever")`);
    await win(`period("b", "30")`);
    check((await win("rows()")).some((item) => item.id === "old62"), name + " removed an old entry");
    await restart();
    const now = await dump();
    check(now.settings.historyRetentionDays === 90 && now.history.some((item) => item.id === "old62"), name + ": the next start must have the 90 days and the entry");
  }
  // Rows and notes of an import are stored one after the other. A delete in between takes both old ones.
  for (const [body, count] of [["new", 1], ["old", 1], ["new", 2]]) {
    const name = `an entry deleted while ${count} imported notes (${body} text) are stored`;
    await reset();
    await page.evaluate(WINDOWS);
    await win(`open("b")`);
    await win(`open("a")`);
    const notes = [note("r1", body), ...count > 1 ? [note("r4", body)] : []];
    await win(`hold("a", "notes", "r1")`);
    await win(`import("a", ${text(bundle(null, [], notes.map((item) => row(item.id, "imported", { ...linked(body), pinned: true })), notes))})`);
    await win(`held("a")`);
    await win(`remove("b", "r1")`);
    await win(`release("a")`);
    check(!(await win(`said("a")`)).error, name + ": the import must succeed");
    const now = await dump();
    check(now.history.find((item) => item.id === "r1")?.pinned === true, name + ": the imported entry is missing");
    for (const item of notes) check(isDeepStrictEqual(plain(now.notes.filter((n) => n.id === item.id)), [plain(item)]), `${name}: the note of ${item.id} is missing`);
  }
  await page.evaluate(`sessionStorage.removeItem("rec:failReads")`);
  await calm("at the end");
  return { checks, stopped: last - start + 1, refused: last - start + 1 };
}

async function main() {
  const server = await startStaticServer({ dir: join(ROOT, "target", "web"), port: 0 });
  const browser = await launchCdpBrowser();
  try {
    const result = await verifyImportRecovery(await browser.newPage(), server.url);
    console.log(`import-recovery-qa OK: ${result.checks} checks, page stopped at ${result.stopped} writes, storage refused from ${result.refused} writes.`);
  } finally {
    await browser.close();
    await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}

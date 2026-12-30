#!/usr/bin/env node
// The storage worker of a large import: late, silent although alive, or dead. Made-up data only.
// Requires target/web and target/web-single (build-wasm.mjs, then build-web.mjs).
//
//   node scripts/storage-worker-qa.mjs [web|single] [case ...]
//
// The real worker runs with a few lines in front of it (FAULTS). They make it stop answering, wait
// or close at one point of its first job (the notes) or its second one (the History entries):
//   before  it has the job, but has not started to write
//   during  its transaction is open and has written one row
//   after   everything is stored, but the answer is not sent
// What has to hold in every case:
//   1. The app gives a result within the usual 30 seconds. A silent worker must not make it wait on.
//   2. The result is true: all of the import is stored, or everything is as before.
//   3. A late worker is not a dead one: an import that only takes longer still succeeds.
//   4. A write that is stored counts, also without an answer. One in progress is not cut off.
//   5. The page asks once for each write, and never makes the same write itself after asking.
//   6. When the worker wakes up after the result, nothing changes any more.
//   7. The next start finds the same data. It finishes an undo that was still open, and says so once.
// A failure of 1 alone is marked "only late": the machine was too slow for the limit, and the data is right.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { buildExportBundle } from "../web/src/storage-core.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIMIT = 30_000; // The limit of import-recovery-qa.mjs. It must not grow.
const PATIENCE = 4 * LIMIT; // On a busy machine a case goes on after LIMIT. That is a failure, but then its data is still checked.
const LATE = 8_000; // Longer than any wait for a sign of life in the app so far (5 s), well inside LIMIT.
const MANY = 205; // The app uses the worker above 200.

// "slow" is a long write that is stored in the end, but without an answer.
export const CASES = {
  "control": { want: "new" },
  "late before notes": { at: "before", how: "late", job: "notes", want: "new" },
  "late before history": { at: "before", how: "late", job: "history", want: "new" },
  "late during history": { at: "during", how: "late", job: "history", want: "new" },
  "late after history": { at: "after", how: "late", job: "history", want: "new" },
  "dead before history": { at: "before", how: "dead", job: "history", want: "old" },
  "dead during history": { at: "during", how: "dead", job: "history", want: "old" },
  "dead after history": { at: "after", how: "dead", job: "history", want: "new" },
  "silent before notes": { at: "before", how: "silent", job: "notes", want: "old" },
  "silent before history": { at: "before", how: "silent", job: "history", want: "old" },
  "silent during notes": { at: "during", how: "silent", job: "notes", want: "old" },
  "silent during history": { at: "during", how: "silent", job: "history", want: "old" },
  "silent after notes": { at: "after", how: "silent", job: "notes", want: "new" },
  "silent after history": { at: "after", how: "silent", job: "history", want: "new" },
  "slow and silent notes": { at: "during", how: "slow", job: "notes", want: "new" },
  "slow and silent history": { at: "during", how: "slow", job: "history", want: "new" },
  // The undo has its own worker, which can fail in the same ways. "open" keeps the undo for the next start.
  "silent, and undo late": { at: "before", how: "silent", job: "history", then: { at: "before", how: "late", late: 3000, job: "undo notes" }, want: "old" },
  "silent, and undo silent before": { at: "before", how: "silent", job: "history", then: { at: "before", how: "silent", job: "undo notes" }, want: "open" },
  "silent, and undo silent after": { at: "before", how: "silent", job: "history", then: { at: "after", how: "silent", job: "undo notes" }, want: "old" },
  // Answers just around the end of the 10 seconds that the app waits.
  "answer at 9.9 s": { at: "after", how: "late", late: 9900, job: "history", want: "new" },
  "answer at 10.05 s": { at: "after", how: "late", late: 10_050, job: "history", want: "new" },
  "start at 9.95 s": { at: "before", how: "late", late: 9950, job: "history", want: "either" },
  // After the answer is overdue, the page can no longer read, or never sees the worker end.
  "silent, reads hang": { at: "before", how: "silent", job: "history", page: "reads", want: "open" },
  "silent, reads fail": { at: "before", how: "silent", job: "history", page: "read errors", want: "open" },
  "silent, lock stays": { at: "before", how: "silent", job: "history", page: "lock", want: "old" },
  // Stopping the worker has no effect, so it does wake up and try to write after the result.
  "silent before notes, not stopped": { at: "before", how: "silent", job: "notes", page: "no stop", want: "old" },
  "silent before history, not stopped": { at: "before", how: "silent", job: "history", page: "no stop", want: "old" },
  "lock not visible": { at: "before", how: "silent", job: "none", page: "no lock", want: "new" },
  // Another window changes imported entries after the write, before the page looks.
  "silent after, one entry left": { at: "after", how: "silent", job: "history", page: "edit", want: "new" },
  // Another window deletes an old entry with its note after the import has stored its notes. Both must be there in the end.
  "late, note deleted meanwhile": { at: "before", how: "late", job: "history", meanwhile: "dropFirst", want: "new" },
  // Another window saves a note of an old entry after the import has stored its own version. The newest one stays, whatever comes of the import.
  "late, note edited meanwhile": { at: "before", how: "late", job: "history", meanwhile: "editNote", edited: true, want: "new" },
  "silent, note edited meanwhile": { at: "before", how: "silent", job: "history", meanwhile: "editNote", edited: true, want: "old" },
  "dead, note edited meanwhile": { at: "before", how: "dead", job: "history", meanwhile: "editNote", edited: true, want: "old" },
  // One note was saved by a newer version. The import may change nothing and must say why.
  "note from a newer version": { newer: true, want: "old" },
  // The import takes the last free places in History, and another window adds an entry. None of the 1,795 older ones may go.
  "late, full History": { at: "before", how: "late", job: "history", meanwhile: "addOne", full: true, want: "new" },
  "silent, full History": { at: "before", how: "silent", job: "history", meanwhile: "addOne", full: true, want: "old" },
  "silent, full History, one note": { at: "before", how: "silent", job: "history", meanwhile: "addOne", full: true, oneNote: true, mayWrite: true, want: "old" },
  "no worker, full History": { page: "no worker+slow page", job: "none", meanwhile: "addOne", full: true, mayWrite: true, want: "new" },
  // Every imported entry and note replaces a stored one.
  "all replaced, silent before": { at: "before", how: "silent", job: "history", replace: true, want: "old" },
  "all replaced, silent after": { at: "after", how: "silent", job: "history", replace: true, want: "new" },
  // The largest import. "close" opens the app again while the worker keeps its answer back.
  "1,999": { many: 1999, want: "new" },
  "1,999, silent during history": { at: "during", how: "silent", job: "history", many: 1999, want: "old" },
  "1,999, closed after notes": { at: "after", how: "silent", job: "notes", many: 1999, page: "close" },
  "1,999, closed after history": { at: "after", how: "silent", job: "history", many: 1999, page: "close" },
  // Some browsers keep the worker of a reloaded page alive. Here it wakes up after the undo of the next start.
  "closed before notes": { at: "before", how: "silent", job: "notes", page: "close" },
  "closed before history": { at: "before", how: "silent", job: "history", page: "close" },
  // After a worker was stopped, no other one can be started, or the new one says nothing. The page stores what was not asked for yet.
  "silent after notes, no new worker": { at: "after", how: "silent", job: "notes", page: "one worker", mayWrite: true, want: "new" },
  "silent after notes, new worker mute": { at: "after", how: "silent", job: "notes", page: "mute worker", mayWrite: true, want: "new" },
  "silent before history, no new worker": { at: "before", how: "silent", job: "history", page: "one worker", want: "old" },
  "silent after notes, the page's write hangs": { at: "after", how: "silent", job: "notes", page: "one worker+write hangs", mayWrite: true, want: "open" },
  // It cannot be stopped and holds its transaction. Nobody can read or write the store until it ends. "held" says so.
  "silent during notes, not stopped": { at: "during", how: "silent", job: "notes", page: "no stop", held: true },
  "silent during history, not stopped": { at: "during", how: "silent", job: "history", page: "no stop", held: true },
  // The user imports the file again in the same window after an unknown result. "stuck" tries once before storage answers again.
  "unknown, then again": { at: "before", how: "silent", job: "history", page: "reads held", held: true, again: true },
  "unknown after the write, then again": { at: "after", how: "silent", job: "history", page: "reads held", held: true, again: true },
  "unknown and not stopped, then again": { at: "before", how: "silent", job: "history", page: "reads held+no stop", held: true, again: true },
  "undo unknown, then again": { at: "before", how: "silent", job: "history", then: { at: "before", how: "silent", job: "undo notes" }, again: true, want: "open" },
  "transaction held, again while stuck and after": { at: "during", how: "silent", job: "history", page: "no stop", held: true, again: "stuck" },
  // No worker can be started at all, so nothing was ever asked. The page stores everything itself, however long that takes, and
  // the limit for a silent worker says nothing about it. "clock" moves the page's clock on by 30 s when its first write has ended,
  // "28 s" really takes that long. An undo must stay one transaction, not one for each note (Codex's C review 06).
  "no worker, slow page": { page: "no worker+clock", mayWrite: true, few: true, want: "new" },
  "no worker, notes refused midway": { page: "no worker+notes midway", halfway: true, mayWrite: true, want: "old" },
  "no worker, notes request error midway": { page: "no worker+notes midway+duplicate key", halfway: true, mayWrite: true, want: "old" },
  "no worker, history refused midway": { page: "no worker+history_entries midway", halfway: true, mayWrite: true, want: "old" },
  "no worker, history request error midway": { page: "no worker+history_entries midway+duplicate key", halfway: true, mayWrite: true, want: "old" },
  "no worker, undo request error midway": { page: "no worker+history refused+undo midway", halfway: true, mayWrite: true, want: "open" },
  "no worker, 1,999 notes undone": { page: "no worker+history_entries midway", halfway: true, many: 1999, few: true, mayWrite: true, want: "old" },
  "no worker, 1,999 notes restored": { page: "no worker+history_entries midway", halfway: true, many: 1999, replace: true, few: true, mayWrite: true, want: "old" },
  "no worker, 28 s, 1,999": { page: "no worker+28 s", mayWrite: true, few: true, many: 1999, limit: 60_000, want: "new" },
  "no worker, slow page, history refused": { page: "no worker+clock+history refused", mayWrite: true, few: true, want: "old" },
  "no worker, slow page, undo refused too": { page: "no worker+clock+history refused+undo refused", mayWrite: true, few: true, want: "open" },
  "no worker, history refused, undo refused once": { page: "no worker+history refused+batch refused", mayWrite: true, want: "old" },
  "no worker, slow page, undo at the next start": { at: "after", how: "silent", job: "history", page: "close", next: "no worker+clock undo", few: true },
  "unknown, then again, no worker, slow page": { at: "after", how: "silent", job: "history", page: "reads held", held: true, again: true, next: "no worker+clock undo", few: true },
  "the worker answers, then the time is up": { at: "before", how: "late", late: 100, job: "notes", page: "clock answer", mayWrite: true, few: true, want: "new" },
  // The file holds only what is stored already. The user then edits an entry and its note, and the old worker wakes up.
  "same data, silent before notes": { at: "before", how: "silent", job: "notes", page: "no stop", same: true },
  "same data, silent before history": { at: "before", how: "silent", job: "history", page: "no stop", same: true },
  // A second window, while the first one's worker has not written yet. "first" is what the first window's import must come to.
  "two windows, the second starts": { at: "before", how: "late", job: "history", two: "start", first: "new" },
  "two windows, the second starts, first silent": { at: "before", how: "silent", job: "history", two: "start", first: "old" },
  "two windows, the second imports": { at: "before", how: "late", job: "history", two: "import", first: "new" },
  "two windows, the second imports, first silent": { at: "before", how: "silent", job: "history", two: "import", first: "old" },
  "two windows, first closed, the second imports": { at: "before", how: "silent", job: "history", two: "import", closed: true, first: "old" },
  "two windows, first unknown, the second starts": { at: "before", how: "silent", job: "history", page: "reads+no stop", two: "start after", first: "old" },
  "two windows, first unknown, the second imports": { at: "before", how: "silent", job: "history", page: "reads+no stop", two: "import after", first: "old" },
  "two windows without locks, the second starts": { at: "before", how: "silent", job: "none", page: "slow page", locks: "none", two: "start", first: "new" },
};

// Runs in the worker, before its own code. The plan comes with the first message.
export const FAULTS = `(() => {
  let plan = null, plans = [], active = false, woken = false, writing = false, ready = false; const waiting = [], paced = [];
  const news = new BroadcastChannel("storage-worker-qa");
  news.onmessage = ({ data }) => { if (data === "end") self.close(); if (data === "go") { ready = true; for (const go of paced.splice(0)) go(); } if (data === "wake") { woken = true; for (const go of waiting.splice(0)) go(); } };
  const hold = (go) => plan.how === "dead" ? self.close() : plan.how === "late" ? setTimeout(() => plan.paced && !ready ? paced.push(go) : go(), plan.late) : waiting.push(go);
  self.addEventListener("message", (event) => {
    if (event.data?.open) { plans = event.data.open.test ?? []; return; }
    const { history, notes } = event.data ?? {};
    if (!history && !notes) return; // The single file starts its engine worker from a Blob too.
    const undo = history ? history.uncapped : notes.undo;
    const job = (undo ? "undo " : "") + (history ? "history" : "notes");
    plan = plans.find((item) => item.job === job) ?? null; active = Boolean(plan); writing = false;
    if (active) news.postMessage("reached " + job);
    if (active && plan.at === "before") { event.stopImmediatePropagation(); const { data } = event; hold(() => self.onmessage({ data })); }
  });
  const post = self.postMessage.bind(self);
  self.postMessage = (message) => active && message?.answer && (plan.at === "after" || plan.how === "slow") ? hold(() => post(message)) : post(message);
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args);
    if (active && plan.at === "during" && !writing) {
      writing = true; const store = this; const end = performance.now() + plan.late;
      if (plan.how === "dead") self.close();
      else (function keepOpen() { if (plan.how === "silent" ? !woken : performance.now() < end) store.count().onsuccess = keepOpen; })();
    }
    return request;
  };
})();
`;

// Runs in the page before the app. Hands the plan to the worker, and counts who writes what.
const PAGE = `(() => {
  if (location.href === "about:blank") return; // The page between two tests. It has no storage in some browsers.
  const Q = window.__q = { asked: [], pageWrites: 0, errors: [], reached: 0 };
  addEventListener("error", (event) => Q.errors.push(String(event.message)));
  addEventListener("unhandledrejection", (event) => Q.errors.push("rejection: " + (event.reason?.message ?? event.reason)));
  if (/locks=none/.test(location.search)) Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true });
  new BroadcastChannel("storage-worker-qa").onmessage = ({ data }) => { if (/^reached/.test(data)) Q.reached += 1; if (data === "go") Q.go(); };
  const plans = JSON.parse(sessionStorage.getItem("wq:plan") ?? "[]"); const troubles = (plans[0]?.page ?? "").split("+"); const trouble = (what) => troubles.includes(what); let opened = 0;
  let held = false; let skew = 0; Q.noteTx = 0; const late = []; const now = performance.now.bind(performance); performance.now = () => (stopped ?? now()) + skew;
  // "paced": this window must still wait for its worker when the test looks at the second one. If that takes longer than the app's
  // own wait, the wait begins again when the test says "go". For the app's clock, the time until then did not pass.
  let stopped = null; let asking = false; let ready = !plans[0]?.paced; const paced = new Map(); Q.paced = 0; const wait = window.setTimeout, stop = window.clearTimeout;
  window.setTimeout = (act, ms, ...rest) => {
    if (!asking) return wait(act, ms, ...rest);
    asking = false; // The first timer after the job was sent is the app's wait for the answer.
    const run = () => { if (ready) return act(...rest); stopped = now() - ms; paced.set(id, { again: () => wait(run, ms) }); };
    const id = wait(run, ms); return id;
  };
  window.clearTimeout = (id) => { stop(paced.get(id)?.timer ?? id); paced.delete(id); };
  Q.go = () => { ready = true; if (stopped !== null) { Q.paced = now() - stopped; skew -= Q.paced; stopped = null; } for (const item of paced.values()) item.timer = item.again(); };
  // From now on only the troubles in "next". A read that hung is answered.
  Q.heal = (next) => { plans.length = troubles.length = 0; if (next) troubles.push(...next.split("+")); Q.asked = []; Q.pageWrites = Q.noteTx = 0; opened = 0; for (const go of late.splice(0)) go(); };
  const begin = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
    const tx = begin.call(this, stores, mode, ...rest); const names = [stores].flat();
    if (mode === "readwrite" && names.includes("notes")) Q.noteTx += 1;
    if (mode === "readwrite" && (names.includes("notes") && trouble("clock") || names.includes("history_entries") && trouble("clock undo")))
      tx.addEventListener("complete", () => { skew = 30_000; });
    return tx;
  };
  const drop = IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.delete = function (...args) {
    if (this.name === "notes" && trouble("undo midway") && args[0] === "r105") {
      Q.midway = true;
      return this.add({ id: "r0" }); // Also refuse the individual retry until reload.
    }
    if (this.name === "notes" && (trouble("undo refused") || trouble("batch refused") && Q.noteTx < 3)) throw new DOMException("test: refused", "UnknownError");
    return drop.apply(this, args);
  };
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (/^(history_entries|notes)$/.test(this.name) && /^new /.test(args[0]?.expression ?? args[0]?.headline ?? "")) Q.pageWrites += 1;
    if (trouble(this.name + " midway") && args[0]?.id === "r105" &&
        /^new /.test(args[0]?.expression ?? args[0]?.headline ?? "")) {
      Q.midway = true;
      // r0 is already present. add fails asynchronously with a duplicate key.
      if (trouble("duplicate key")) return this.add({ ...args[0], id: "r0" });
      throw new DOMException("test: full halfway", "QuotaExceededError");
    }
    if (this.name === "history_entries" && trouble("history refused") && /^new /.test(args[0]?.expression ?? "")) throw new DOMException("test: full", "QuotaExceededError");
    const request = put.apply(this, args);
    if (this.name === "notes" && !held && trouble("28 s")) {
      held = true; const store = this; const start = now();
      (function keepOpen() { if (now() - start < 28_000) again(store, keepOpen); else Q.delay = now() - start; })();
    }
    if (this.name === "history_entries" && /^new /.test(args[0]?.expression ?? "") && !held && (trouble("write hangs") || trouble("slow page"))) {
      held = true; Q.reached += 1; const store = this; const end = now() + 5000;
      (function keepOpen() { if (trouble("write hangs") || now() < end) again(store, keepOpen); })();
    }
    return request;
  };
  const Plain = window.Blob;
  window.Blob = function (parts, options) { return new Plain(options?.type === "text/javascript" ? [sessionStorage.getItem("wq:faults") ?? "", ...parts] : parts, options); };
  window.Blob.prototype = Plain.prototype;
  const get = IDBObjectStore.prototype.getAll;
  // A request that keeps its transaction open. When the app rolls it back, there is nothing left to keep.
  const again = (store, next) => { try { store.count().onsuccess = next; } catch (error) { if (error.name !== "TransactionInactiveError" && error.name !== "InvalidStateError") throw error; } };
  const hang = (store, args) => { // Its transaction stays open, like one that waits for the disk. A write waits behind it, so that no later read can run beside it.
    const q = {}; let go = false; late.push(() => { go = true; });
    const behind = begin.call(store.transaction.db, "history_entries", "readwrite").objectStore("history_entries");
    (function keepOpen() { if (!go) again(behind, keepOpen); })();
    (function keepOpen() { if (!go) return again(store, keepOpen); const real = get.apply(store, args); real.onsuccess = () => { q.result = real.result; q.onsuccess?.({ target: q }); }; })();
    return q;
  };
  IDBObjectStore.prototype.getAll = function (...args) { if (trouble("read errors") && Q.reached && this.name === "history_entries" && !Q.testing) throw new DOMException("test: read refused", "UnknownError");
    if (Q.reached && this.name === "history_entries" && !Q.testing && trouble("reads held")) return hang(this, args);
    return trouble("reads") && Q.reached && this.name === "history_entries" && !Q.testing ? {} : get.apply(this, args); };
  const request = LockManager.prototype.request;
  LockManager.prototype.request = function (name, ...rest) {
    if (!name.startsWith("pcalc-storage-worker-") || !(trouble("lock") || trouble("no lock"))) return request.call(this, name, ...rest);
    if (rest.length === 2) return trouble("no lock") ? Promise.resolve(rest[1]({ name })) : request.call(this, name, ...rest);
    return new Promise(() => {});
  };
  const Real = window.Worker;
  window.Worker = function (url, options) {
    const worker = new Real(url, options);
    if (!/storage-worker|^blob:/.test(String(url))) return worker;
    if (trouble("no stop")) worker.terminate = () => {};
    const post = worker.postMessage.bind(worker);
    worker.postMessage = (message, ...rest) => {
      if (message?.open && trouble("no worker")) { worker.terminate(); throw new DOMException("test: no worker", "InvalidStateError"); }
      if (message?.open && ++opened > 1 && trouble("mute worker")) return;
      if (message?.open && opened > 1 && trouble("one worker")) return void setTimeout(() => worker.onmessage({ data: { ready: false } }));
      if (message?.open) { const sent = now(); Q.started = null; worker.addEventListener("message", ({ data }) => { if (data?.ready) Q.started = now() - sent; }); }
      if (message?.open) message = { ...message, open: { ...message.open, test: plans } };
      else if (message?.history || message?.notes) Q.asked.push((message.history?.uncapped || message.notes?.undo ? "undo " : "") + (message.history ? "history" : "notes"));
      asking = !ready && !message?.open && Q.asked.at(-1) === plans[0].job;
      return post(message, ...rest);
    };
    worker.addEventListener("message", ({ data }) => { if (data?.answer && trouble("clock answer")) skew = 30_000; });
    return worker;
  };
  window.Worker.prototype = Real.prototype;
})();`;

const TOOLS = `(() => {
  const status = document.getElementById("historyImportStatus"); const Q = window.__q;
  const open = () => new Promise((ok, no) => { const q = indexedDB.open("portable-calculator-tool-v1", 2); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const all = (db, store) => new Promise((ok, no) => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  Q.edit = async () => { const db = await open(); const tx = db.transaction("history_entries", "readwrite"); const store = tx.objectStore("history_entries");
    for (let i = 0; i < 205; i++) if (i !== 100) store.delete("r" + i); await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  Q.editNote = async () => { const db = await open(); const tx = db.transaction("notes", "readwrite"); const s = tx.objectStore("notes"); s.get("r0").onsuccess = ({ target: { result } }) => s.put({ ...result, headline: "two edit", body: "typed later", updatedAtMs: Date.now() });
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  Q.newer = async () => { const db = await open(); const tx = db.transaction("notes", "readwrite"); const s = tx.objectStore("notes"); s.get("r0").onsuccess = ({ target: { result } }) => s.put({ ...result, schemaVersion: 99 });
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  // Like another window: the entry and the counts in one write.
  const count = (tx, n, kept) => { const d = tx.objectStore("docs"); d.get("history_counts").onsuccess = ({ target: { result: c } }) => d.put({ total: c.total + n, protected: c.protected + kept }, "history_counts"); };
  Q.dropFirst = async () => { const db = await open(); const tx = db.transaction(["history_entries", "notes", "docs"], "readwrite");
    tx.objectStore("history_entries").delete("r0"); tx.objectStore("notes").delete("r0"); count(tx, -1, -1); await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  Q.addOne = async () => { const db = await open(); const tx = db.transaction(["history_entries", "docs"], "readwrite"); const h = tx.objectStore("history_entries");
    h.get("p0").onsuccess = ({ target: { result } }) => h.put({ ...result, id: "t0", expression: "two t0", timestampMs: result.timestampMs + 1 }); count(tx, 1, 0); await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  // Like a user who changes one entry and its note after the import.
  Q.mine = async () => { const db = await open(); const tx = db.transaction(["history_entries", "notes"], "readwrite");
    for (const [store, field] of [["history_entries", "expression"], ["notes", "headline"]]) { const s = tx.objectStore(store); s.get("r5").onsuccess = ({ target }) => s.put({ ...target.result, [field]: "mine" }); }
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); };
  const get = (db, store, key) => new Promise((ok, no) => { const q = db.transaction(store).objectStore(store).get(key); q.onsuccess = () => ok(q.result ?? null); q.onerror = () => no(q.error); });
  Q.docs = async () => { const db = await open(); try {
    return { writer: await get(db, "docs", "import_writer"), undo: Boolean(await get(db, "backups", "import-undo")) }; } finally { db.close(); } };
  Q.contents = async () => { const db = await open(); try {
    return [await all(db, "history_entries"), await all(db, "notes"), await get(db, "docs", "history_counts")]; } finally { db.close(); } };
  Q.stored = async () => { Q.testing = true; const db = await open(); try {
    const rows = await all(db, "history_entries"), notes = await all(db, "notes"), kept = await all(db, "backups");
    const is = (word, list, field) => list.filter((item) => item[field].startsWith(word + " ")).length;
    const undo = kept.find((item) => item.key === "import-undo");
    return { newRows: is("new", rows, "expression"), oldRows: is("old", rows, "expression"), newNotes: is("new", notes, "headline"), oldNotes: is("old", notes, "headline"), twoRows: is("two", rows, "expression"), twoNotes: is("two", notes, "headline"),
      open: Boolean(undo) && !undo.committed && localStorage.getItem("pcalc:v1:importDone") !== undo.id };
  } finally { db.close(); Q.testing = false; } };
  Q.import = (text) => { status.textContent = ""; status.classList.add("hidden"); status.classList.remove("is-error");
    const files = new DataTransfer(); files.items.add(new File([text], "bundle.json", { type: "application/json" }));
    const input = document.getElementById("importFileInput"); input.files = files.files; input.dispatchEvent(new Event("change", { bubbles: true })); };
  Q.said = () => status.classList.contains("hidden") || !status.textContent ? null : { text: status.textContent, error: status.classList.contains("is-error") };
  Q.banner = () => { const b = document.getElementById("storeSafetyBanner"); return b.classList.contains("hidden") ? "" : b.textContent; };
  Q.tell = (what) => { const c = new BroadcastChannel("storage-worker-qa"); c.postMessage(what); c.close(); };
  return true;
})()`;

const row = (id, text) => ({ id, tool: "percent", calculator: "change", expression: text, result: "1.00%", timestampMs: 1766000000000, pinned: false, mark: null,
  savedBy: "manual", surface: "main", parentId: null, note: { headline: text, hasBody: true }, ref: { traceLines: [text] }, inputs: { originalValue: "1", newValue: "2" } });
const note = (id, text) => ({ schemaVersion: 1, id, headline: text, body: text + " body", updatedAtMs: 1766000000001 });
const bundle = (word, ids) => buildExportBundle({ appVersion: "3.0.0", settings: null, countdowns: { schemaVersion: 1, items: [] },
  historyEntries: ids.map((id) => row(id, `${word} ${id}`)), notes: ids.map((id) => note(id, `${word} ${id}`)), project: null });
const plain = (word, ids, oneNote = false) => buildExportBundle({ appVersion: "3.0.0", settings: null, countdowns: { schemaVersion: 1, items: [] },
  historyEntries: ids.map((id, i) => ({ ...row(id, `${word} ${id}`), ...(oneNote && i === 0 ? {} : { note: null }) })), notes: oneNote ? [note(ids[0], `${word} ${ids[0]}`)] : [], project: null });
// The import replaces one of two stored entries and adds the rest.
const ids = (many) => Array.from({ length: many }, (_, i) => "r" + i);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const judge = (many, olds) => (s) => !s ? "not readable" : s.newRows === many && s.newNotes === many && s.oldRows === 1 && s.oldNotes === 1 ? "new"
  : s.newRows === 0 && s.newNotes === 0 && s.oldRows === olds && s.oldNotes === olds ? "old" : `mixed (${s.newRows} new entries, ${s.newNotes} new notes)`;

// `target` is the address of the page. In the served build the worker file must start with FAULTS.
// `openSecond` opens another window of the same browser profile, for the cases with two windows.
export async function verifyStorageWorker(page, target, names = Object.keys(CASES), report = () => {}, openSecond = null) {
  const prepare = (it) => it.addInitScript ? it.addInitScript(PAGE) : it.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE });
  await prepare(page);
  let other = null;
  const boot = async (it = page, extra = "") => {
    await it.goto(target + "?w=" + Math.random() + extra);
    await it.waitFor(`document.documentElement.dataset.engineReady === "true"`, PATIENCE);
    await it.evaluate(TOOLS);
  };
  const said = async (limit, it = page) => { for (const end = Date.now() + limit; Date.now() < end; await pause(50)) { const now = await it.evaluate(`window.__q.said()`); if (now) return now; } return null; };
  // null when the store does not answer. That is what a "held" case waits for, and otherwise only a slow machine.
  const stored = async (it = page, limit = PATIENCE) => { await it.evaluate(`void (window.__q.reading = null)`); for (const end = Date.now() + limit; ;) {
    const state = await it.evaluate(`(() => { const Q = window.__q; Q.reading ??= Q.stored(); return Promise.race([Q.reading, new Promise((ok) => setTimeout(() => ok(null), 5000))]); })()`);
    if (state || Date.now() >= end) return state;
  } };
  // The result that a window shows. One that comes after the limit is a failure of 1, and the case goes on with it.
  const answer = async (expect, who, it = page, limit = LIMIT) => { const start = Date.now(); const result = await said(PATIENCE, it); const took = Date.now() - start;
    expect(result, `${who} has no result at all, not even after ${PATIENCE / 1000} s`);
    if (result) expect(took <= limit, `1. ${who} has its result only after ${(took / 1000).toFixed(1)} s`);
    return result; };
  // False when the import is over and its worker never got the job that the case is about.
  const reach = async (expect) => { const start = Date.now(); await page.waitFor(`window.__q.reached > 0 || window.__q.said()`, PATIENCE);
    if (!await page.evaluate(`window.__q.reached`)) return false;
    expect(Date.now() - start < LIMIT, `1. the storage worker got its first job only after ${((Date.now() - start) / 1000).toFixed(1)} s`);
    return true; };
  const load = (data, it = page) => it.evaluate(`window.__q.import(${JSON.stringify(JSON.stringify(data))})`);
  const wipe = () => page.evaluate(`(async () => { sessionStorage.clear(); const db = await new Promise((ok, no) => { const q = indexedDB.open("portable-calculator-tool-v1", 2); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    const tx = db.transaction([...db.objectStoreNames], "readwrite"); for (const name of db.objectStoreNames) tx.objectStore(name).clear(); await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); }); db.close(); })()`);
  const results = [];
  for (const name of names) {
    const wrong = [];
    try {
      await runCase(name, wrong);
    } catch (error) {
      wrong.push("the test stopped: " + error.message);
      results.push({ name, took: 0, wrong });
      report(name, 0, wrong);
    }
  }
  return results;

  // The app waits 5 seconds for a new worker and then stores the file itself. On a busy machine that can happen in any case.
  // The situation of the case never came, so it did not pass, but what the app did instead must be right.
  async function withoutWorker(which, expect) {
    const result = await answer(expect, "the window"); const state = await stored(); const now = which(state);
    const started = await page.evaluate(`window.__q.started`); // Undefined: none was asked to start. Null: it did not answer in time.
    const slow = started === null || started >= 5000;
    expect(false, `${slow ? "1. " : ""}the case did not happen: ${slow ? "the storage worker needed more than 5 s to start" : "no storage worker was used, start: " + started}. The app stored the file without it.`);
    expect(result && (result.error ? now === "old" || state?.open : now === "new"), `2. it said "${result?.text}", but storage is ${now}`);
    await page.evaluate(`sessionStorage.clear()`);
    await boot();
    expect(which(await stored()) === (result?.error ? "old" : "new"), "7. the next start has " + which(await stored()));
  }

  async function runCase(name, wrong) {
    const plan = CASES[name];
    const replace = plan.replace || plan.same;
    const many = plan.many ?? MANY; const which = plan.full ? (s) => !s ? "not readable" : s.oldRows !== 1795 || s.twoRows > 1 ? `mixed (${s.oldRows} old entries)` : s.newRows === many && s.newNotes === Number(Boolean(plan.oneNote)) ? "new" : s.newRows + s.newNotes === 0 ? "old" : "mixed"
      : plan.edited ? (s) => !s ? "not readable" : s.twoNotes === 0 ? judge(many, 2)(s) : judge(many, 2)({ ...s, newNotes: s.newRows ? s.newNotes + 1 : s.newNotes, oldNotes: s.newRows ? s.oldNotes : s.oldNotes + 1 })
      : judge(many, replace ? many + 1 : 2);
    const expect = (ok, message) => { if (!ok) wrong.push(message); };
    await boot();
    await wipe();
    await boot();
    await load(plan.full ? plain("old", Array.from({ length: 1795 }, (_, i) => "p" + i)) : bundle("old", [...ids(replace ? many : 1), "keep"]));
    if ((await said(PATIENCE))?.error !== false) throw Error(name + ": the starting data must import");
    await page.evaluate(`sessionStorage.setItem("wq:faults", ${JSON.stringify(FAULTS)}); sessionStorage.setItem("wq:plan", ${JSON.stringify(JSON.stringify(plan.at || plan.page ? [plan, plan.then].filter(Boolean).map((item) => ({ late: LATE, paced: Boolean(plan.two && !plan.closed && !plan.locks && !plan.two.endsWith("after")), ...item })) : []))})`);
    await boot(); // Finishes the first import.
    if (which(await stored()) !== "old") throw Error(name + ": the starting data is not stored");
    const original = plan.halfway && await page.evaluate("window.__q.contents()");
    const done = (took) => { results.push({ name, took, wrong }); report(name, took, wrong); };
    if (plan.locks) await boot(page, "&locks=" + plan.locks);
    if (plan.two && !other) { other = await openSecond(); await prepare(other); }
    if (plan.newer) await page.evaluate(`window.__q.newer()`);
    if (plan.two === "import") await boot(other); // Open before the import has to wait for its lock.
    const from = Date.now();
    await load((plan.full ? plain : bundle)(plan.same ? "old" : "new", ids(many), plan.oneNote));
    if (plan.two) {
      done(await secondWindow(plan, { from, many, expect, which }));
      return;
    }
    if (plan.same) {
      const result = await answer(expect, "the window"); const took = Date.now() - from;
      expect(result && !result.error, "2. the data is there, but it said: " + result?.text);
      await page.evaluate(`window.__q.mine()`);
      const before = await stored();
      expect(before.oldRows === many && before.oldNotes === many && !before.open, "the edit is not stored: " + JSON.stringify(before));
      await page.evaluate(`window.__q.tell("wake")`);
      await pause(1500);
      expect(JSON.stringify(await stored()) === JSON.stringify(before), "6. the old worker wrote over a later edit: " + JSON.stringify(await stored()));
      await page.evaluate(`sessionStorage.clear()`);
      await boot();
      expect(JSON.stringify(await stored()) === JSON.stringify(before), "7. the next start changed the later edit");
      done(took);
      return;
    }
    if (plan.page === "close") {
      if (!await reach(expect)) { await withoutWorker(which, expect); done(Date.now() - from); return; }
      await pause(1500);
      await page.evaluate(plan.next ? `sessionStorage.setItem("wq:plan", ${JSON.stringify(JSON.stringify([{ page: plan.next }]))})` : `sessionStorage.clear()`);
      const closed = Date.now();
      await boot();
      if (plan.few) expect(await page.evaluate(`window.__q.noteTx`) < 5, `5. the undo took ${await page.evaluate(`window.__q.noteTx`)} separate writes of notes`);
      await page.evaluate(`sessionStorage.clear()`);
      const took = Date.now() - closed;
      for (const again of ["next", "second"]) {
        if (again === "second") {
          await page.evaluate(`window.__q.tell("wake")`);
          await pause(1000);
          expect(which(await stored()) === "old", "6. the old worker still wrote after the undo");
          await boot();
        }
        const [now, told] = [which(await stored()), await page.evaluate(`window.__q.banner()`)];
        expect(now === "old", `7. the ${again} start has ${now}, not old`);
        expect(Boolean(told) === (again === "next"), `7. the ${again} start must ${again === "next" ? "say that it finished the undo" : "say nothing"}: ${told}`);
      }
      expect(took < LIMIT, `1. the next start took ${took} ms`);
      results.push({ name, took, wrong });
      report(name, took, wrong);
      return;
    }
    if (plan.meanwhile) {
      if (!await reach(expect)) { await withoutWorker(which, expect); done(Date.now() - from); return; }
      await page.evaluate(`window.__q.${plan.meanwhile}()`);
    }
    if (plan.page === "edit") {
      if (!await reach(expect)) { await withoutWorker(which, expect); done(Date.now() - from); return; }
      await pause(2000);
      await page.evaluate(`window.__q.edit()`);
    }
    const limit = plan.limit ?? LIMIT;
    const result = await answer(expect, "the window", page, limit);
    const took = Date.now() - from;
    if (plan.halfway) expect(await page.evaluate("window.__q.midway === true"), "the middle write was not exercised");
    if (plan.page?.includes("28 s")) expect(await page.evaluate("window.__q.delay >= 28000"), "the 28-second delay did not run");
    if (plan.newer) expect(result?.text.includes("This note is read-only because it was saved by a newer version or could not be verified."), "the reason is missing: " + result?.text);
    const seen = await page.evaluate(`({ asked: window.__q.asked, reached: window.__q.reached, pageWrites: window.__q.pageWrites })`);
    if (plan.at && plan.job !== "none" && !(seen.asked.length && seen.reached)) { await withoutWorker(which, expect); done(took); return; }
    let before = await stored(page, plan.held ? 0 : PATIENCE);
    if (plan.held && result) {
      expect(before === null, "the test must hold the store until now");
      expect(result.error, "2. nobody can know the result, but it said: " + result.text);
      if (plan.again === "stuck") {
        const start = Date.now();
        await load(bundle("new", ids(many)));
        const next = await answer(expect, "the new try");
        expect(next?.error, `2. a new try while storage is stuck must say that it cannot be done: ${next?.text ?? "no result"}`);
        expect(next?.text === result.text, `the new try must give the same message: ${next?.text}`);
        expect(Date.now() - start < LIMIT, "1. the new try took too long");
      }
      await page.evaluate(`window.__q.tell("wake")`);
      if (/reads held/.test(plan.page)) await page.evaluate(`window.__q.heal(${JSON.stringify(plan.next ?? "")})`);
      await pause(1500);
      before = await stored();
      expect(before?.open, "7. the undo must stay open: " + JSON.stringify(before));
    } else if (result) {
      const edited = plan.page === "edit" && before?.newRows === 1 && before.oldRows === 1 && before.newNotes === many;
      const now = edited ? "new" : which(before);
      if (plan.edited) expect(before.twoNotes === 1, "the note that was edited meanwhile is gone");
      if (plan.full) expect(before.twoRows === 1, "the entry of the other window is gone");
      if (result.error) expect(now === "old" || before?.open, `2. said that it failed, but storage is ${now} and no undo is open`);
      else expect(now === "new", `2. said that it is imported, but storage is ${now}`);
      const got = !result.error ? "new" : before?.open ? "open" : "old";
      if (plan.halfway && !before?.open) expect(isDeepStrictEqual(await page.evaluate("window.__q.contents()"), original), "2. rollback changed History, notes or counts");
      expect(plan.want === got || plan.want === "either", `${plan.how === "late" ? 3 : 4}. the end must be "${plan.want}", not "${got}": ${result.text}`);
      await page.evaluate(`window.__q.tell("wake")`);
      await pause(1500);
      expect(JSON.stringify(await stored()) === JSON.stringify(before), "6. storage changed when the worker woke up after the result");
      expect(JSON.stringify(await page.evaluate(`window.__q.said()`)) === JSON.stringify(result), "6. the message changed when the worker woke up");
    } else {
      // Closing the app ends its worker. After a reload, WebKitGTK can leave it running with its transaction open.
      await page.evaluate(`window.__q.tell("end")`);
      await pause(500);
    }
    let again = null;
    if (plan.again && result) {
      await page.evaluate(`window.__q.heal(${JSON.stringify(plan.next ?? "")})`);
      const start = Date.now();
      await load(bundle("new", ids(many)));
      again = await answer(expect, "the second import");
      expect(again && !again.error, "importing again must work: " + again?.text);
      expect(Date.now() - start < LIMIT, "1. importing again took too long");
      await page.evaluate(`window.__q.tell("wake")`);
      await pause(1500);
      before = await stored();
      expect(which(before) === "new" && !before.open, "after importing again, storage is " + which(before) + ", undo open: " + before?.open);
    }
    const end = await page.evaluate(`({ asked: window.__q.asked, pageWrites: window.__q.pageWrites, errors: window.__q.errors, noteTx: window.__q.noteTx })`);
    if (plan.few) expect(end.noteTx < 5, `5. notes were written in ${end.noteTx} separate steps`);
    expect(new Set(end.asked).size === end.asked.length, "5. asked twice: " + end.asked);
    expect(end.pageWrites === 0 || plan.job === "none" || plan.mayWrite || plan.next, `5. the page wrote ${end.pageWrites} imported entries or notes itself after asking`);
    expect(end.errors.length === 0, "uncaught: " + end.errors[0]);
    await page.evaluate(`sessionStorage.clear()`);
    await boot();
    const after = await stored();
    const next = plan.page === "edit" && after?.newRows === 1 && after.oldRows === 1 ? "new" : which(after); const told = await page.evaluate(`window.__q.banner()`);
    const wanted = again || (result && !result.error) ? "new" : "old";
    if (plan.halfway) expect(isDeepStrictEqual(await page.evaluate("window.__q.contents()"), original), "7. recovered History, notes or counts differ");
    if (plan.page?.startsWith("no worker")) {
      const { writer, undo } = await page.evaluate("window.__q.docs()");
      expect(writer === null && !undo, "7. a writer name or undo record survived recovery");
    }
    if (plan.edited) expect(after.twoNotes === 1, "7. the note that was edited meanwhile is gone at the next start");
    expect(next === wanted, `7. the next start has ${next}, not ${wanted}`);
    if (result) expect(Boolean(told) === Boolean(before?.open), `7. the next start must ${before?.open ? "say that it finished the undo" : "not speak of an import that was already settled"}`);
    done(took);
  }

  // While the first window's import runs, or after it ended with an unknown result, the second window starts or imports 205 other entries.
  async function secondWindow(plan, { from, many, expect, which }) {
    const later = plan.two.endsWith("after"); const query = plan.locks ? "&locks=" + plan.locks : "";
    const two = bundle("two", ids(MANY).map((id) => "t" + id));
    if (!await reach(expect)) { await withoutWorker(which, expect); await other.goto("about:blank"); return Date.now() - from; }
    let first = later ? await answer(expect, "the first window") : null; let took = Date.now() - from;
    if (later) expect(first?.error, "the first window must not know the result: " + first?.text);
    const docs = () => page.evaluate(`Promise.race([window.__q.docs(), new Promise((ok) => setTimeout(() => ok(null), 20_000))])`);
    const paced = () => page.evaluate(`window.__q.paced`); // Not the app's time.
    const mark = later || plan.locks ? null : (await docs())?.writer;
    if (!later && !plan.locks) expect(mark, "the first window's worker has no mark");
    if (plan.closed) await page.goto("about:blank");
    const start = Date.now(); let second = null; let banner = "";
    if (plan.two.startsWith("start") || later) {
      await boot(other, query);
      banner = await other.evaluate(`window.__q.banner()`);
      expect(Date.now() - start < LIMIT, `1. the second window took ${((Date.now() - start) / 1000).toFixed(1)} s to start`);
      expect(Boolean(banner) === later, `7. the second window must ${later ? "finish the undo and say so" : "leave the running import alone"}: ${banner}`);
    }
    if (plan.two === "start" && !plan.locks) {
      expect((await docs())?.writer === mark, "the second window took the first worker's right to write away");
      expect(!await page.evaluate(`window.__q.said()`), "the first import must still run");
      await page.evaluate(`window.__q.tell("go")`);
    }
    if (plan.two.startsWith("import")) {
      await load(two, other);
      if (!later && !plan.closed) {
        await pause(1000);
        expect((await docs())?.writer === mark, "the second import took the first worker's right to write away");
        expect(!await page.evaluate(`window.__q.said()`), "the first import must still run");
        await page.evaluate(`window.__q.tell("go")`);
      }
      const wait = said(PATIENCE, other);
      if (!later && !plan.closed) {
        first = await answer(expect, "the first window"); took = Date.now() - from - await paced();
      }
      second = await wait;
      const all = Date.now() - start - (plan.closed ? 0 : await paced());
      expect(second && !second.error, "the second import must work: " + second?.text);
      expect(all < LIMIT, `1. the second window has its result only after ${(all / 1000).toFixed(1)} s`);
    } else if (!later) {
      first = await answer(expect, "the first window"); took = Date.now() - from - await paced();
    }
    if (!plan.closed && !later) expect(first && first.error === (plan.first === "old"), `2. the first window must end with "${plan.first}": ${first?.text}`);
    const state = await stored(other);
    const right = (s) => judge(many, 2)(s) === plan.first && s.twoRows === (second ? MANY : 0) && s.twoNotes === s.twoRows && !s.open;
    expect(right(state), "2. wrong data: " + JSON.stringify(state));
    if (plan.locks) {
      const seen = await other.evaluate(`window.__q.docs()`);
      expect(seen.writer === null && !seen.undo, "without locks there must be no mark and no undo record: " + JSON.stringify(seen));
      expect(await page.evaluate(`window.__q.asked.length`) === 0, "without locks the page must store everything itself");
    }
    await other.evaluate(`window.__q.tell("wake")`);
    await pause(1500);
    expect(JSON.stringify(await stored(other)) === JSON.stringify(state), "6. storage changed when the first worker woke up");
    for (const it of plan.closed ? [other] : [page, other]) expect((await it.evaluate(`window.__q.errors`)).length === 0, "uncaught: " + await it.evaluate(`window.__q.errors[0]`));
    await other.goto("about:blank");
    await boot();
    await page.evaluate(`sessionStorage.clear()`);
    expect(JSON.stringify(await stored()) === JSON.stringify(state), "7. the next start changed something");
    expect(!await page.evaluate(`window.__q.banner()`), "7. the next start must say nothing");
    return took;
  }
}

// Every problem of a case is about the time (1), and none about the data or what the app said.
export const onlyLate = (wrong) => wrong.length > 0 && wrong.every((text) => text.startsWith("1. "));

// A copy of the served build whose storage worker starts with FAULTS.
export function withFaults(dir) {
  const copy = mkdtempSync(join(tmpdir(), "pct-storage-worker-"));
  cpSync(dir, copy, { recursive: true });
  const file = join(copy, "src", "worker", "storage-worker.js");
  writeFileSync(file, FAULTS + readFileSync(file, "utf8"));
  return { dir: copy, remove: () => rmSync(copy, { recursive: true, force: true }) };
}

async function main() {
  const [kind = "web", ...names] = process.argv.slice(2);
  const build = kind === "single" ? { dir: join(ROOT, "target", "web-single"), remove() {} } : withFaults(join(ROOT, "target", "web"));
  const server = await startStaticServer({ dir: build.dir, port: 0 });
  const browser = await launchCdpBrowser();
  try {
    const results = await verifyStorageWorker(await browser.newPage(), server.url + (kind === "single" ? "/portable-calculator-tool.html" : "/index.html"), names.length ? names : undefined,
      (name, took, wrong) => console.log(`${wrong.length ? "FAIL" : "ok  "} ${name} (${(took / 1000).toFixed(1)} s)${onlyLate(wrong) ? " only late" : ""}${wrong.map((text) => "\n       " + text).join("")}`), () => browser.newPage());
    const failed = results.filter((item) => item.wrong.length).length; const late = results.filter((item) => onlyLate(item.wrong)).length;
    console.log(`storage-worker-qa ${failed ? "FAIL" : "OK"} (${kind}): ${results.length - failed} of ${results.length} cases.${late ? ` Only late: ${late}.` : ""}`);
    if (failed) process.exitCode = 1;
  } finally {
    await browser.close();
    await server.close();
    build.remove();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}

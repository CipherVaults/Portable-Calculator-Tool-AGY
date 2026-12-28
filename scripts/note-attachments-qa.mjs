// Real, disposable same-origin windows. Fail individual writes inside
// IndexedDB and compare all related records before and after the attempt.
import assert from "node:assert/strict";

export function failWrite() {
  window.rejectStore = null;
  for (const name of ["put", "delete"]) {
    const original = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function (...args) {
      const store = this.name === "docs" ? args[1] : this.name;
      if (store === window.rejectStore && (store !== "history_entries" || args[0]?.note)) {
        throw new DOMException("Disposable note test", "QuotaExceededError");
      }
      return original.apply(this, args);
    };
  }
}

export async function records() {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("portable-calculator-tool-v1", 2);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    const tx = db.transaction(["history_entries", "notes", "docs"], "readonly");
    const get = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const [rows, notes, counts, calendar] = await Promise.all([
      get(tx.objectStore("history_entries").getAll()), get(tx.objectStore("notes").getAll()),
      get(tx.objectStore("docs").get("history_counts")), get(tx.objectStore("docs").get("countdowns")),
    ]);
    return { rows, notes, counts, calendar };
  } finally { db.close(); }
}

// Countdown saves a finished date by itself a moment later. That row is right, but it must not
// arrive between two snapshots. Return the first one that holds it, once it is the only new row
// and the counts agree.
export async function countdownSaved(page, before, label, target, ms = 8000) {
  const known = new Set(before.rows.map(row => row.id));
  const until = Date.now() + ms;
  while (true) {
    const now = await page.evaluate(records);
    const added = now.rows.filter(row => !known.has(row.id));
    if (added.length) {
      assert.deepEqual(added.map(row => [row.tool, row.calculator, row.savedBy, row.inputs.label, row.inputs.targetDate]),
        [["date", "countdown", "auto", label, target]], "one automatic countdown row");
      assert.deepEqual(now.rows.filter(row => known.has(row.id)), before.rows, "earlier rows");
      assert.deepEqual(now.notes, before.notes, "earlier notes");
      assert.deepEqual(now.counts, { ...before.counts, total: before.counts.total + 1 }, "History counts");
      assert.equal(now.counts.total, now.rows.length, "total count");
      return now;
    }
    assert.ok(Date.now() < until, "the automatic countdown row was not saved");
    await page.waitForTimeout(25);
  }
}

export async function verifyNoteAttachments(browser, server) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 880 } });
  const errors = [];
  await context.addInitScript(failWrite);
  context.on("page", page => page.on("pageerror", e => errors.push(e.message)));
  const a = await context.newPage();
  const b = await context.newPage();
  const visit = async page => {
    await page.goto(server.url + "/?view=standard");
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const historyNote = async page => {
    await page.locator("#historyList [data-note-entry]").first().click();
    await page.locator("#noteBodyInput").waitFor();
  };
  const fill = (page, text) => page.locator("#noteBodyInput").fill(text);
  const save = async (page, ok = true) => {
    await page.locator("#saveNoteBtn").click();
    if (ok) await page.locator("#noteModal").waitFor({ state: "hidden" });
    else await page.locator("#noteModalError").waitFor();
  };
  const reject = name => a.evaluate(n => { window.rejectStore = n; }, name);
  const discard = async page => {
    await page.locator("#cancelNoteBtn").click();
    await page.locator("#noteProceedBtn").click();
  };
  try {
    await visit(a);
    for (const key of ["4", "add", "2", "equals"]) await a.locator('[data-std-key="' + key + '"]').click();
    await historyNote(a);
    await visit(b);
    await historyNote(b);
    await fill(a, "First window");
    await fill(b, "Other window");
    const empty = await a.evaluate(records);
    assert.equal(empty.notes.length, 0);
    assert.equal(empty.rows.length, 1);
    for (const target of ["history_entries", "notes", "history_counts"]) {
      await reject(target);
      await save(a, false);
      assert.equal(await a.locator("#noteBodyInput").inputValue(), "First window");
      assert.deepEqual(await a.evaluate(records), empty, "refused " + target);
    }
    await reject(null);
    await save(a);
    const first = await a.evaluate(records);
    assert.equal(first.notes.length, 1);
    assert.equal(first.notes[0].body, "First window");
    assert.equal(first.rows[0].note.headline, "First window");
    assert.equal(first.counts.protected, 1);
    await save(b, false);
    assert.match(await b.locator("#noteModalError").textContent(), /another window/);
    assert.equal(await b.locator("#noteBodyInput").inputValue(), "Other window");
    assert.equal(await b.locator("#copyNoteDraft").isVisible(), true);
    assert.deepEqual(await a.evaluate(records), first);
    await discard(b);
    await historyNote(b);
    await historyNote(a);
    await fill(a, "Corrected result");
    await save(a);
    const changed = await a.evaluate(records);
    await b.locator("#deleteNoteBtn").click();
    await b.locator("#noteProceedBtn").click();
    await b.locator("#noteModalError").waitFor();
    assert.deepEqual(await a.evaluate(records), changed, "stale delete");
    await b.locator("#cancelNoteBtn").click();

    await a.locator("#tabDateBtn").click();
    await a.locator("#cdLabel").fill("Class");
    await a.locator("#cdTarget").fill("2032-04-18");
    await a.waitForFunction(() => !document.getElementById("cdNoteBtn").disabled);
    await a.locator("#cdNoteBtn").click();
    await fill(a, "Prepare unit conversions");
    const initial = await countdownSaved(a, changed, "Class", "2032-04-18");
    for (const target of ["countdowns", "notes"]) {
      await reject(target);
      await save(a, false);
      assert.deepEqual(await a.evaluate(records), initial, "refused " + target + " in countdown");
    }
    await reject(null);
    await save(a);
    const withDate = await a.evaluate(records);
    assert.equal(withDate.notes.length, 2);
    const item = JSON.parse(withDate.calendar).items.find(row => row.title === "Class");
    assert.equal(item.note.headline, "Prepare unit conversions");
    assert.equal(withDate.notes.find(note => note.id === item.id).body, item.note.headline);
    await a.locator("#cdNoteBtn").click();
    await a.locator("#noteBodyInput").waitFor();
    assert.equal(await a.locator("#noteBodyInput").inputValue(), item.note.headline);
    await reject("notes");
    await a.locator("#deleteNoteBtn").click();
    await a.locator("#noteProceedBtn").click();
    await a.locator("#noteModalError").waitFor();
    assert.deepEqual(await a.evaluate(records), withDate, "failed calendar note deletion");
    await reject(null);
    await a.locator("#deleteNoteBtn").click();
    await a.locator("#noteProceedBtn").click();
    await a.locator("#noteModal").waitFor({ state: "hidden" });
    const removed = await a.evaluate(records);
    assert.deepEqual(removed.notes, changed.notes);
    assert.equal(JSON.parse(removed.calendar).items.find(row => row.id === item.id).note, null);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
  console.log("Note attachments OK. Two windows, stale save and delete, six rejected writes, History counts and countdown links.");
}

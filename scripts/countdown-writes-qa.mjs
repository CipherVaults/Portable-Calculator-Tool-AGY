// Use disposable same-origin windows, real stores and the real engine.
import assert from "node:assert/strict";
import { failWrite, records } from "./note-attachments-qa.mjs";

export async function verifyCountdownWrites(browser, server) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
  const errors = [];
  await context.addInitScript(failWrite);
  context.on("page", page => page.on("pageerror", e => errors.push(e.message)));
  const tab = async () => {
    const page = await context.newPage();
    await page.goto(server.url + "/?view=date");
    await page.waitForSelector("html[data-engine-ready=true]");
    return page;
  };
  const edit = async (page, name) => {
    await page.locator("#cdLabel").fill(name);
    await page.locator("#cdLabel").press("Tab");
  };
  const stored = async page => {
    const { calendar, notes } = await page.evaluate(records);
    return { items: JSON.parse(calendar || '{"items":[]}').items, notes };
  };
  const ready = (page, title) => page.waitForFunction(t => {
    const select = document.getElementById("cdSavedSelect");
    return select.selectedOptions[0]?.textContent.includes(t);
  }, title);
  const warning = page => page.locator("#cdWriteMessage").waitFor();
  const remove = async page => {
    await page.locator("#cdForgetBtn").click();
    await page.locator("#cdConfirmDeleteBtn").click();
  };
  const note = async (page, text) => {
    await page.locator("#cdNoteBtn").click();
    await page.locator("#noteBodyInput").fill(text);
    await page.locator("#saveNoteBtn").click();
    await page.locator("#noteModal").waitFor({ state: "hidden" });
  };
  const reload = async page => {
    await page.reload();
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const replace = (page, doc) => page.evaluate(async doc => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("portable-calculator-tool-v1", 2);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const tx = db.transaction("docs", "readwrite");
      tx.objectStore("docs").put(JSON.stringify(doc), "countdowns");
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    } finally { db.close(); }
  }, doc);

  try {
    const a = await tab();
    const fault = name => a.evaluate(name => { window.rejectStore = name; }, name);
    await a.locator("#cdNewBtn").click();
    await edit(a, "Physics");
    await ready(a, "Physics");
    const b = await tab();
    await note(a, "Bring notebooks");
    await edit(b, "Class");
    await ready(b, "Class");
    const original = await stored(a);
    assert.equal(original.items[0].note.headline, "Bring notebooks");
    assert.equal(original.notes.length, 1);
    assert.equal(original.notes[0].id, original.items[0].id);

    // This older form cannot overwrite a concurrent rename. Keep both.
    await edit(a, "Chemistry");
    await warning(a);
    assert.deepEqual(await stored(a), original);
    assert.equal(await a.inputValue("#cdLabel"), "Chemistry");
    await a.locator("#cdSaveNew").click();
    await ready(a, "Chemistry");
    assert.deepEqual((await stored(a)).items.map(row => row.title), ["Chemistry", "Class"]);
    await edit(b, "New name");
    await ready(b, "New name");
    const both = await stored(b);
    assert.equal(both.items.length, 2);
    assert.equal(both.items[1].note.headline, "Bring notebooks");
    await a.locator("#cdSavedSelect").selectOption(original.items[0].id);
    await edit(a, "Stale");
    await warning(a);
    await a.locator("#cdReviewSaved").click();
    assert.equal(await a.inputValue("#cdLabel"), "New name");
    await a.locator("#cdForgetBtn").click();
    await a.locator("#cdConfirmDeleteBtn").waitFor();
    assert.match(await a.locator("#cdConfirmBody").textContent(), /New name.*note/);
    assert.equal(await a.evaluate(() => document.activeElement.id), "cdConfirmCancelBtn");
    assert.equal(await a.locator("#cdConfirmDontShow").isVisible(), false);
    await a.keyboard.press("Escape");
    assert.equal(await a.evaluate(() => document.activeElement.id), "cdForgetBtn");
    assert.deepEqual(await stored(a), both);

    for (const store of ["countdowns", "notes"]) {
      for (const action of ["copy", "delete"]) {
        await reload(a);
        await a.locator("#cdSavedSelect").selectOption(original.items[0].id);
        await fault(store);
        if (action === "copy") await a.locator("#cdDuplicateBtn").click();
        else await remove(a);
        await warning(a);
        assert.deepEqual(await stored(a), both, store + " " + action);
        assert.equal(await a.inputValue("#cdLabel"), "New name");
        assert.equal(await a.evaluate(() => localStorage.getItem("pcalc:v1:countdowns")), null);
      }
    }
    await fault(null);
    await a.locator("#cdDuplicateBtn").click();
    await ready(a, "(copy)");
    const copied = await stored(a);
    assert.equal(copied.items.length, 3);
    assert.equal(copied.notes.length, 2);
    assert.equal(copied.notes.find(n => n.id === copied.items[0].id).body, "Bring notebooks");
    await remove(a);
    await ready(a, "Chemistry");
    assert.deepEqual(await stored(a), both);

    // The body changed, even though its separate title did not.
    await a.locator("#cdSavedSelect").selectOption(original.items[0].id);
    await a.locator("#cdForgetBtn").click();
    await a.locator("#cdConfirmDeleteBtn").waitFor();
    await note(b, "Bring notebooks and pens");
    await a.locator("#cdConfirmDeleteBtn").click();
    await warning(a);
    assert.equal((await stored(a)).notes[0].body, "Bring notebooks and pens");
    await b.close();

    const name = "計".repeat(66) + "AB";
    await reload(a);
    await edit(a, name);
    await ready(a, name);
    const fits = await stored(a);
    await edit(a, name + "X");
    await a.locator("#cdLabel-error").waitFor();
    assert.deepEqual(await stored(a), fits);
    await edit(a, name);
    await a.locator("#cdLabel-error").waitFor({ state: "hidden" });
    await a.locator("#cdDuplicateBtn").click();
    await ready(a, "(copy)");
    const shortened = (await stored(a)).items[0].title;
    assert.ok(Buffer.byteLength(shortened) <= 200 && !shortened.includes("\uFFFD"));
    const rows = Array.from({ length: 200 }, (_, i) => ({
      ...fits.items[0], id: "cd-limit-" + i, title: "Example " + i, note: null,
    }));
    rows[199] = fits.items[1];
    await replace(a, { schemaVersion: 1, items: rows });
    await reload(a);
    const full = await stored(a);
    await a.locator("#cdDuplicateBtn").click();
    await warning(a);
    assert.match(await a.locator("#cdWriteMessage").textContent(), /200/);
    assert.deepEqual(await stored(a), full);
    await a.locator("#cdNewBtn").click();
    await edit(a, "No eviction");
    await warning(a);
    assert.deepEqual(await stored(a), full);
    await a.locator("#cdSavedSelect").selectOption(rows[0].id);
    await edit(a, "Within cap");
    await ready(a, "Within cap");
    assert.equal((await stored(a)).items.length, 200);
    await replace(a, { schemaVersion: 42, items: [] });
    const newer = await a.evaluate(records);
    await edit(a, "Refused");
    await warning(a);
    assert.equal((await a.evaluate(records)).calendar, newer.calendar);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
  console.log("Countdown writes OK. Stale edits, linked notes, cancel, four refused writes, copy, delete, name and capacity limits, newer data.");
}

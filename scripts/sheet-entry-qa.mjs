// Type numbers and formulas straight into Spreadsheet cells. Every value goes
// in through the calculator's keys, a real keyboard or the formula field.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

const saveKey = "pcalc:instrument:main";
const sample = { A1: "2", B1: "6", C1: "=A1*B1", A2: "3", B2: "5", C2: "=A2*B2", A3: "4", B3: "3", C3: "=A3*B3" };

// Test only. Hold real worksheet answers for sheetDelay.ms, in order.
function delaySheetAnswers() {
  const post = Worker.prototype.postMessage;
  const listen = Worker.prototype.addEventListener;
  const ids = new Set();
  const state = { ms: 0, asked: 0, answered: 0 };
  window.sheetDelay = state;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.type === "call" && message.op === "calc.sheet.recalculate") {
      ids.add(message.id);
      state.asked++;
    }
    return post.call(this, message, ...rest);
  };
  Worker.prototype.addEventListener = function (type, listener, ...rest) {
    if (type !== "message" || typeof listener !== "function") return listen.call(this, type, listener, ...rest);
    return listen.call(this, type, function (event) {
      if (!ids.has(event.data?.id)) return listener.call(this, event);
      setTimeout(async () => {
        if (state.hold) await state.hold;
        state.answered++;
        listener.call(this, event);
      }, state.ms);
    }, ...rest);
  };
}

export async function openSheet(browser, server, { phone = false, saved = null } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    for (const key of ["AudioContext", "webkitAudioContext"]) Object.defineProperty(window, key, { value: undefined });
  });
  await page.addInitScript(delaySheetAnswers);
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=en");
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const lcd = page.locator("#sciLcd");
  const press = async keys => {
    for (const id of keys.trim().split(/\s+/)) await page.locator('[data-key-id="' + id + '"]').click();
  };
  const app = async () => {
    await press("home");
    await page.locator("#sciHomeGrid [data-app=sheet]").click();
  };
  const settle = () => page.waitForFunction(() => window.sheetDelay.asked === window.sheetDelay.answered);
  const tab = async name => {
    for (let i = 0; i < 4; i++) {
      if (await page.locator("#card-scientific").getAttribute("data-lcd-tab") === name) return;
      await press(name === "cells" ? "prev" : "next");
    }
    throw Error("No tab " + name);
  };
  const cells = async () => {
    await settle();
    return page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#sciLcd [data-address]")]
      .filter(cell => cell.textContent).map(cell => [cell.dataset.address, cell.textContent])));
  };
  const document = () => page.evaluate(key => {
    window.dispatchEvent(new Event("pagehide"));
    const data = JSON.parse(localStorage.getItem(key)).document.forms.sheet;
    return { ...data, cells: Object.fromEntries(data.cells.map(cell => [cell.address, cell.source])) };
  }, saveKey);
  const s = {
    page, lcd, press, app, load, settle, tab, cells, document,
    cell: address => lcd.locator('[data-address="' + address + '"]'),
    source: lcd.locator("[data-field=source]"),
    address: lcd.locator("[data-field=address]"),
    selected: () => page.evaluate(() => document.querySelector('#sciLcd [data-address][aria-selected="true"]')?.dataset.address),
    delay: ms => page.evaluate(ms => { window.sheetDelay.ms = ms; }, ms),
    // Finish the next edit before answering, even on a slow runner.
    hold: () => page.evaluate(() => {
      window.sheetDelay.hold = new Promise(resolve => { window.sheetDelay.release = resolve; });
    }),
    release: () => page.evaluate(() => {
      window.sheetDelay.hold = null;
      window.sheetDelay.release();
    }),
    // Press the keys in one go, with no pause for the page or the engine.
    burst: keys => page.evaluate(ids => {
      for (const id of ids) document.querySelector('[data-key-id="' + id + '"]').click();
    }, keys.trim().split(/\s+/)),
    async close() {
      assert.deepEqual(errors, []);
      await page.close();
    },
  };
  await load();
  if (saved) {
    // Open the app once, so the saved document around the sheet is a real one.
    await app();
    await s.cell("A1").waitFor();
    const doc = await page.evaluate(({ key, saved }) => {
      window.dispatchEvent(new Event("pagehide"));
      const envelope = JSON.parse(localStorage.getItem(key));
      envelope.revision++;
      envelope.document.forms.sheet = saved;
      return JSON.stringify(envelope);
    }, { key: saveKey, saved });
    // The page saves again as it leaves. Put the older sheet in place after that.
    await page.addInitScript({ content: "if (!sessionStorage.sheetSeeded) { sessionStorage.sheetSeeded = 1; localStorage.setItem(" +
      JSON.stringify(saveKey) + "," + JSON.stringify(doc) + "); }" });
    await load();
  }
  await app();
  await tab("cells");
  await s.cell("A1").waitFor();
  await settle();
  return s;
}

const cellList = cells => Object.entries(cells).map(([address, source]) => ({ address, source }));
export const earlier = (cells, fields = {}) => ({
  // A document saved before a sheet could be typed into directly.
  fields: { address: "A1", source: cells.A1 ?? "", range: "A1", ...fields }, cells: cellList(cells), tags: {}, books: [], activeBook: "", stale: false,
});

export const sheetEntryCases = {
  async column(open) {
    const s = await open();
    await s.press("1 0 exe 2 0 exe");
    assert.deepEqual(await s.cells(), { A1: "10", A2: "20" });
    assert.equal(await s.selected(), "A3");
    assert.deepEqual((await s.document()).cells, { A1: "10", A2: "20" });
    await s.press("decimal 5 exe shift minus 4 exe 2 exp10 3 exe");
    assert.deepEqual(await s.cells(), { A1: "10", A2: "20", A3: "0.5", A4: "-4", A5: "2000" });
    await s.tab("formula");
    assert.equal(await s.address.inputValue(), "A6");
    assert.equal(await s.source.inputValue(), "");
    return s;
  },
  async correct(open) {
    const s = await open();
    await s.press("1 0 exe 2 0 exe 3 0 exe");
    // Go back to an earlier number and type over it. The rest stays.
    await s.press("up up");
    assert.equal(await s.selected(), "A2");
    await s.press("2 5");
    assert.equal(await s.source.inputValue(), "25");
    await s.press("exe");
    assert.deepEqual(await s.cells(), { A1: "10", A2: "25", A3: "30" });
    // Repair a digit while typing.
    await s.press("up up 1 2 4 delete 3 left left left 9 right right right exe");
    assert.deepEqual(await s.cells(), { A1: "9123", A2: "25", A3: "30" });
    // BACK, AC and an emptied line leave the cell as it was.
    await s.press("up 7 7 back");
    assert.equal(await s.selected(), "A1");
    assert.equal(await s.source.count(), 0);
    await s.press("7 7 ac exe");
    assert.equal(await s.source.inputValue(), "9123");
    await s.press("prev 7 delete delete");
    assert.deepEqual(await s.cells(), { A1: "9123", A2: "25", A3: "30" });
    // DOWN and a tap on another cell keep what was typed.
    await s.press("1 1 down 2 2");
    await s.cell("C5").click();
    await s.tab("cells");
    assert.deepEqual(await s.cells(), { A1: "11", A2: "22", A3: "30" });
    assert.equal(await s.selected(), "C5");
    return s;
  },
  async formulas(open) {
    const s = await open();
    await s.press("1 0 exe 2 0 exe");
    await s.press("shift open alpha var-x 1 plus alpha var-x 2 exe");
    await s.press("shift open 1 divide 0 exe 7 exe");
    const found = await s.cells();
    assert.equal(found.A3, "30");
    assert.equal(found.A5, "7");
    assert.equal(await s.cell("A4").getAttribute("data-sheet-cause"), "divide_by_zero");
    // The message names the cell and stays while the cursor waits below it.
    await s.press("up up 5 exe");
    assert.equal((await s.cells()).A4, "5");
    await s.press("up shift open 1 divide 0 exe");
    await s.settle();
    assert.equal(await s.selected(), "A5");
    assert.match(await s.lcd.locator(".sheet-output .sheet-context").innerText(), /A4 · .*zero/i);
    // A change reaches the formula that uses the number.
    await s.press("up up up up 1 1 exe");
    assert.equal((await s.cells()).A3, "31");
    assert.equal((await s.document()).cells.A3, "=A1+A2");
    return s;
  },
  async stay(open) {
    const s = await open();
    await s.press("1 0 exe 2 0 exe 3 5");
    // HOME, another app and back. The number being typed is still there.
    await s.press("home");
    await s.page.locator("#sciHomeGrid [data-app=calculate]").click();
    await s.app();
    assert.equal(await s.source.inputValue(), "35");
    assert.equal(await s.selected(), "A3");
    await s.document();
    await s.load();
    await s.app();
    await s.source.waitFor();
    assert.equal(await s.source.inputValue(), "35");
    await s.press("exe");
    assert.deepEqual(await s.cells(), { A1: "10", A2: "20", A3: "35" });
    // Leave at once after EXE, before the engine has answered.
    await s.delay(1500);
    await s.burst("4 5 exe");
    assert.equal((await s.document()).cells.A4, "45");
    await s.load();
    await s.app();
    await s.cell("A4").filter({ hasText: "45" }).waitFor();
    assert.deepEqual(await s.cells(), { A1: "10", A2: "20", A3: "35", A4: "45" });
    return s;
  },
  async tap(open, phone = false) {
    const s = await open({ phone });
    await s.cell("B2").click();
    await s.press("4 exe 5 exe");
    assert.deepEqual(await s.cells(), { B2: "4", B3: "5" });
    // A tapped number is replaced. The address never takes the digits.
    await s.cell("B2").click();
    assert.equal(await s.address.inputValue(), "B2");
    await s.press("6");
    assert.equal(await s.address.inputValue(), "B2");
    assert.equal(await s.source.inputValue(), "6");
    await s.press("exe");
    assert.deepEqual(await s.cells(), { B2: "6", B3: "5" });
    // An arrow first means an edit.
    await s.cell("B2").click();
    await s.press("right 7 exe");
    assert.deepEqual(await s.cells(), { B2: "67", B3: "5" });
    return s;
  },
  phone: open => sheetEntryCases.tap(open, true),
  async fast(open) {
    const s = await open();
    await s.delay(300);
    const values = Array.from({ length: 12 }, (_, i) => String(37 * i + 10));
    await s.burst(values.map(v => [...v].join(" ") + " exe").join(" "));
    await s.burst("8 8");
    await s.settle();
    // Answers that arrive late neither drop a number nor disturb the next one.
    assert.equal(await s.source.inputValue(), "88");
    await s.press("exe");
    await s.settle();
    const expected = Object.fromEntries([...values, "88"].map((v, i) => ["A" + (i + 1), v]));
    assert.deepEqual((await s.document()).cells, expected);
    // The same from a tapped cell, where the editor is a different screen.
    await s.cell("A11").click();
    await s.burst("1 exe 2 exe 3 exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...expected, A11: "1", A12: "2", A13: "3" });
    return s;
  },
  async keyboard(open) {
    const s = await open();
    for (const key of ["1", "0", "Enter", "2", "0", "Enter", "=", "A", "1", "*", "2", "Enter", "9", "9", "Escape"])
      await s.page.keyboard.press(key);
    assert.deepEqual(await s.cells(), { A1: "10", A2: "20", A3: "20" });
    assert.equal((await s.document()).cells.A3, "=A1*2");
    return s;
  },
  async existing(open) {
    const mine = { A1: "5", A2: "6", B1: "=SUM(A1:A2)", D9: "'kept" };
    let s = await open({ saved: earlier(mine) });
    assert.deepEqual(await s.cells(), { A1: "5", A2: "6", B1: "11", D9: "kept" });
    await s.press("7 exe 8 exe 9 exe");
    assert.deepEqual((await s.document()).cells, { ...mine, A1: "7", A2: "8", A3: "9" });
    assert.equal((await s.cells()).B1, "15");
    await s.close();
    // Someone who already keeps the sample sheet keeps all of it.
    s = await open({ saved: earlier(sample) });
    await s.press("1 0 exe");
    assert.deepEqual((await s.document()).cells, { ...sample, A1: "10" });
    assert.equal((await s.cells()).C1, "60");
    return s;
  },
  async example(open) {
    // The sample is there to read and to try in the formula field.
    const s = await open();
    assert.equal((await s.cells()).C1, "12");
    await s.cell("A1").click();
    await s.source.fill("3");
    await s.press("exe");
    assert.equal((await s.cells()).C1, "18");
    assert.deepEqual((await s.document()).cells, { ...sample, A1: "3" });
    await s.close();
    // So is a formula that reads it. Looking around changes nothing either.
    const f = await open();
    await f.press("down right home");
    await f.page.locator("#sciHomeGrid [data-app=calculate]").click();
    await f.app();
    await f.document();
    await f.load();
    await f.app();
    await f.cell("D1").click();
    await f.press("shift open alpha var-x 1 plus alpha radical 1 exe");
    assert.equal((await f.cells()).D1, "14");
    assert.deepEqual((await f.document()).cells, { ...sample, D1: "=A1+C1" });
    await f.close();
    // AC first, as many readers do, is still a plain first number.
    const a = await open();
    await a.cell("A1").click();
    await a.press("ac 1 0 exe 2 0 exe");
    assert.deepEqual((await a.document()).cells, { A1: "10", A2: "20" });
    await a.close();
    // The untouched sample still gives way to a first number after a reload.
    const n = await open();
    await n.document();
    await n.load();
    await n.app();
    await n.press("1 0 exe 2 0 exe");
    assert.deepEqual((await n.document()).cells, { A1: "10", A2: "20" });
    return n;
  },
  async editor(open) {
    const s = await open({ saved: earlier({ A1: "=1+1", A2: "=A1*3" }) });
    // A new address opens that cell. It must not copy the formula there.
    await s.tab("formula");
    await s.address.fill("C5");
    await s.press("exe");
    assert.deepEqual((await s.document()).cells, { A1: "=1+1", A2: "=A1*3" });
    assert.equal(await s.selected(), "C5");
    await s.press("4 exe");
    assert.deepEqual((await s.document()).cells, { A1: "=1+1", A2: "=A1*3", C5: "4" });
    // A clicked field keeps its caret and its text.
    await s.cell("A2").click();
    await s.source.click();
    await s.source.evaluate(field => field.setSelectionRange(4, 5));
    await s.press("5 exe");
    assert.equal((await s.document()).cells.A2, "=A1*5");
    assert.equal((await s.cells()).A2, "10");
    // EXE with nothing changed keeps the cell and the cursor.
    await s.cell("A2").click();
    await s.press("exe");
    assert.equal(await s.selected(), "A2");
    // AC then EXE empties a cell, as before.
    await s.cell("C5").click();
    await s.press("ac exe");
    assert.deepEqual((await s.document()).cells, { A1: "=1+1", A2: "=A1*5" });
    return s;
  },
  async refused(open) {
    const s = await open({ saved: earlier({ A1: "5", A2: "6" }) });
    const long = "=1" + "+1".repeat(520);
    await s.press("shift open");
    await s.source.fill(long);
    await s.press("exe");
    // Too long. The cell keeps its number and the text stays for a repair.
    assert.deepEqual((await s.document()).cells, { A1: "5", A2: "6" });
    assert.equal(await s.source.inputValue(), long);
    assert.ok((await s.lcd.locator("[role=alert]:visible").innerText()).trim());
    await s.source.fill("=1+1");
    await s.press("exe");
    assert.deepEqual(await s.cells(), { A1: "2", A2: "6" });
    assert.equal(await s.lcd.locator("[role=alert]:visible").innerText().catch(() => ""), "");
    // The engine itself refuses a sheet that reads too many cells.
    const wide = "=SUM(B1:Z999)+SUM(B1:Z999)";
    await s.press("8 exe 9");
    await s.source.fill(wide);
    await s.press("exe");
    await s.settle();
    assert.equal(await s.source.inputValue(), wide);
    assert.deepEqual((await s.document()).cells, { A1: "=1+1", A2: "8" });
    await s.press("back 3 exe");
    assert.deepEqual(await s.cells(), { A1: "2", A2: "8", A3: "3" });
    // Refused while the next number is being typed. Neither text is lost.
    await s.press("9");
    await s.source.fill(wide);
    await s.delay(400);
    await s.burst("exe 4 4");
    await s.settle();
    await s.press("5");
    assert.equal(await s.source.inputValue(), "445");
    assert.match(await s.lcd.locator(".sheet-output").innerText(), /A4: =SUM\(B1:Z999\)/);
    await s.delay(0);
    await s.press("exe");
    assert.deepEqual((await s.document()).cells, { A1: "=1+1", A2: "8", A3: "3", A5: "445" });
    return s;
  },
  async together(open) {
    // An entry that is still waiting must not undo a paste made after it.
    const s = await open({ saved: earlier({ A1: "5", B1: "7" }) });
    await s.cell("B1").click();
    await s.lcd.locator("details:has([data-i18n='sci.keyPaste'])").first().locator("summary").click();
    const button = key => s.lcd.locator("button[data-i18n='" + key + "']");
    await button("action.copy").click();
    await s.tab("cells");
    await s.press("left down down down down");
    assert.equal(await s.selected(), "A5");
    await s.delay(300);
    await s.press("1 2 exe next");
    await button("sci.keyPaste").click();
    await s.settle();
    await s.delay(0);
    assert.deepEqual((await s.document()).cells, { A1: "5", B1: "7", A5: "12", A6: "7" });
    await s.tab("cells");
    await s.press("9");
    await s.source.fill("=SUM(B1:Z999)+SUM(B1:Z999)");
    await s.press("exe");
    await s.settle();
    await s.press("back");
    assert.deepEqual((await s.document()).cells, { A1: "5", B1: "7", A5: "12", A6: "7" });
    return s;
  },
  async pick(open) {
    const s = await open({ saved: earlier({ A1: "5", B1: "7" }) });
    // Picking a cell for a formula keeps the formula, even if a digit slips in.
    await s.cell("C1").click();
    await s.press("shift open");
    await s.lcd.locator("button[data-i18n='bundle.grab']").click();
    await s.press("4");
    await s.cell("B1").click();
    assert.equal(await s.source.inputValue(), "=B1");
    await s.press("times 2 exe");
    assert.equal((await s.cells()).C1, "14");
    // Nothing types into the chart. The unfinished number waits on the grid.
    await s.press("3 3");
    for (let i = 0; i < 2; i++) await s.press("next");
    await s.press("4 4 prev prev");
    assert.equal(await s.source.inputValue(), "33");
    await s.press("exe");
    assert.equal((await s.cells()).C2, "33");
    return s;
  },
  async language(open) {
    const s = await open();
    await s.press("1 0 exe 2");
    for (const [code, word] of [["ar", null], ["de", "Formel"]]) {
      await s.page.evaluate(code => {
        const menu = document.getElementById("settingsLangSelect");
        menu.value = code;
        menu.dispatchEvent(new Event("change", { bubbles: true }));
      }, code);
      await s.page.waitForFunction(code => document.documentElement.lang === code, code);
      assert.equal(await s.source.inputValue(), "2");
      if (word) assert.equal(await s.lcd.locator(".sheet-entry label span").innerText(), word);
    }
    await s.press("5 exe");
    assert.deepEqual((await s.document()).cells, { A1: "10", A2: "25" });
    return s;
  },
  async csv(open) {
    const s = await open();
    await s.tab("formula");
    await s.lcd.locator("input[type=file]").setInputFiles({ name: "in.csv", mimeType: "text/csv", buffer: Buffer.from('3,4,"=A1*B1"\r\n4,5,0') });
    await s.cell("C1").filter({ hasText: "12" }).waitFor();
    await s.press("6 exe");
    assert.deepEqual(await s.cells(), { A1: "6", B1: "4", C1: "24", A2: "4", B2: "5", C2: "0" });
    await s.tab("formula");
    const download = s.page.waitForEvent("download");
    await s.lcd.getByRole("button", { name: /export csv/i }).click();
    const { readFile } = await import("node:fs/promises");
    const csv = (await readFile(await (await download).path(), "utf8")).replace(/^\uFEFF/, "");
    assert.equal(csv, "PCT-Worksheet,1,deg,value\r\n6,4,24\r\n4,5,0");
    return s;
  },
  async manual(open) {
    const s = await open({ saved: earlier({ A1: "5", B1: "=A1*2" }) });
    await s.tab("formula");
    await s.lcd.locator("[data-field=recalc]").selectOption("manual");
    await s.tab("cells");
    await s.press("7 exe 8 exe");
    // The numbers show at once, although the formula waits.
    assert.deepEqual(await s.cells(), { A1: "7", B1: "10", A2: "8" });
    const doc = await s.document();
    assert.deepEqual(doc.cells, { A1: "7", B1: "=A1*2", A2: "8" });
    assert.equal(doc.stale, true);
    await s.tab("formula");
    await s.lcd.locator("[data-field=recalc]").selectOption("auto");
    await s.tab("cells");
    assert.deepEqual(await s.cells(), { A1: "7", B1: "14", A2: "8" });
    return s;
  },
  async history(open) {
    // Each EXE is a step in History, so an overwritten number can come back.
    const s = await open();
    await s.press("1 0 exe");
    await s.settle();
    await s.press("up 9 9 exe");
    await s.settle();
    await s.page.waitForFunction(() => /A1 = 10\b/.test(document.querySelector("#historyList, .history-list, .right-dock")?.textContent || ""));
    return s;
  },
};

export async function verifySheetEntry(browser, server, names, cases = sheetEntryCases) {
  const results = [];
  for (const name of names ?? Object.keys(cases)) {
    const opened = [];
    try {
      const s = await cases[name](async options => {
        const next = await openSheet(browser, server, options);
        opened.push(next);
        return next;
      });
      await s.close();
      results.push({ name, ok: true });
    } catch (error) {
      results.push({ name, ok: false, why: String(error.message).split("\n").slice(0, 14).join("\n") });
      for (const s of opened) await s.page.close().catch(() => {});
    }
  }
  for (const { name, ok, why } of results) console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  " + why));
  const failed = results.filter(r => !r.ok);
  assert.equal(failed.length, 0, "Spreadsheet entry failed: " + failed.map(r => r.name).join(", "));
  console.log("Spreadsheet entry OK. " + results.length + " cases.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser(), args: ["--mute-audio"] } : {});
  try {
    await verifySheetEntry(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}

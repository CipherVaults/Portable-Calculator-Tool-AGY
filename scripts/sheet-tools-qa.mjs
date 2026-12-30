// Copy, paste and fill Spreadsheet cells from the TOOLS key. The arrows or a
// tap choose the cells. Filled cells are named before anything replaces them.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { earlier, openSheet, verifySheetEntry } from "./sheet-entry-qa.mjs";
import { statsDriver } from "./stats-workbench-qa.mjs";

const mine = { A1: "10", A2: "20", A3: "30", B1: "=A1*2+$A$1", D5: "'kept" };

// Everything a reader could see or lose, apart from the cursor.
const kept = async s => {
  const { cells, tags, books } = await s.document();
  return { cells, tags, books };
};
const note = s => s.lcd.locator(".sheet-aim");
async function tools(s, name) {
  await s.press("tools");
  const item = s.lcd.locator("#sciLcdMenu button").filter({ hasText: name });
  assert.equal(await item.count(), 1, "TOOLS has no " + name);
  await item.click();
}

async function offered(s, name) {
  await s.press("tools");
  const count = await s.lcd.locator("#sciLcdMenu button").filter({ hasText: name }).count();
  await s.press("back");
  return count === 1;
}
const button = (s, key) => s.lcd.locator("button[data-i18n='" + key + "']");
const fillGroup = s => s.lcd.locator("details", { has: s.page.locator("summary[data-i18n='lcd.fill']") }).last();
async function place(s, address) {
  await s.address.fill(address);
  await s.address.evaluate(field => field.dispatchEvent(new Event("change", { bubbles: true })));
}
async function fillButton(s, range) {
  if (!await fillGroup(s).locator("input").isVisible()) await fillGroup(s).locator("summary").click();
  await fillGroup(s).locator("input").fill(range);
  await fillGroup(s).locator("button").click();
}
async function sequence(s, range, fields) {
  await s.lcd.locator("[data-field=range]").fill(range);
  await button(s, "sci.sequenceFill").click();
  const boxes = s.lcd.locator("dialog input");
  for (const [i, value] of fields.entries()) await boxes.nth(i).fill(value);
}
const tabOf = s => s.page.locator("#card-scientific").getAttribute("data-lcd-tab");
const editing = s => s.lcd.locator("details", { has: s.page.locator("[data-i18n='sci.keyPaste']") }).first().locator("summary").click();

const sheetOf = async s => {
  const { cells, tags, books, activeBook } = await s.document();
  return { cells, tags, books, activeBook };
};
const cellRows = cells => Object.entries(cells).map(([address, source]) => ({ address, source }));
const book = (name, cells, tags = {}) => ({ name, cells: cellRows(cells), tags });
const plan = { A1: "10", A2: "20", B1: "=A1*2" };
const other = { A1: "7", C3: "8" };
const measurements = { A1: "1", B1: "1", C1: "1", A2: "2", B2: "2", C2: "2", A3: "3", B3: "5", C3: "1" };
async function exportMeasurements(s) {
  const edit = await group(s, "sci.range");
  await s.lcd.locator("[data-field=range]").fill("A1:C3");
  await edit.locator("button[data-i18n='geo.exportLists']").click();
  const g = statsDriver(s.page);
  for (const [i, expected] of [[1, "1, 2, 3"], [2, "1, 2, 5"], [3, "1, 2, 1"]]) {
    await g.edit("list", i);
    await g.reveal(g.field("batch"));
    assert.equal(await g.field("batch").inputValue(), expected);
  }
  return g;
}
// Two saved workbooks. The first one is open.
const shelf = (cells, more = {}) => ({ ...earlier(cells, { bookName: "Plan" }), activeBook: "Plan", books: [book("Plan", plan), book("Other", other)], ...more });
const alertText = s => s.lcd.locator("#sciLcdViewport output[role=alert]:visible, [role=alert]:visible").allInnerTexts().then(list => list.join(" ").trim());
async function group(s, key) {
  await s.tab("formula");
  const details = s.lcd.locator("details", { has: s.page.locator("summary[data-i18n='" + key + "']") }).first();
  if (await details.getAttribute("open") === null) await details.locator("summary").first().click();
  return details;
}
async function library(s, action, name) {
  const details = await group(s, "sci.workbook");
  if (name !== undefined) {
    if (action === "sci.open") await details.locator("select").selectOption(name);
    else await details.locator("input").first().fill(name);
  }
  await details.locator("button[data-i18n='" + action + "']").click();
}
async function manage(s, savedName, newName) {
  const details = await group(s, "sci.workbook");
  await details.locator("select").selectOption(savedName);
  if (newName !== undefined) await details.locator("input").first().fill(newName);
  await button(s, newName === undefined ? "sci.deleteWorkbook" : "sci.renameWorkbook").click();
}
async function setLanguage(s, code) {
  await s.page.evaluate(code => {
    const menu = document.getElementById("settingsLangSelect");
    menu.value = code;
    menu.dispatchEvent(new Event("change", { bubbles: true }));
  }, code);
  await s.page.waitForFunction(code => document.documentElement.lang === code, code);
}
async function importCsv(s, text, name = "in.csv") {
  await s.tab("formula");
  await s.lcd.locator("input[type=file]").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
}
// Insert or delete the row or column of one cell.
async function shift(s, address, key, axis) {
  const details = await group(s, "sci.range");
  await place(s, address);
  await details.locator("button", { has: s.page.locator("[data-i18n='" + key + "']") })
    .filter({ has: s.page.locator("[data-i18n='" + axis + "']") }).click();
}
async function sort(s, range, column, key = "lab.sortUp") {
  const details = await group(s, "sci.range");
  await s.lcd.locator("[data-field=range]").fill(range);
  await details.locator("label", { has: s.page.locator("[data-i18n='sci.column']") }).locator("input").fill(column);
  await details.locator("button[data-i18n='" + key + "']").click();
}
const recall = (s, nth) => s.page.locator("#historyList [data-entry-id]").nth(nth).locator(".hcard-replay-btn").first().evaluate(button => button.click());
async function elements(s) {
  await s.press("home");
  await s.page.locator("#sciHomeGrid [data-app=database]").click();
  for (let i = 0; i < 6 && await tabOf(s) !== "elements"; i++) await s.press("next");
  const back = s.lcd.getByRole("button", { name: "Back", exact: true });
  if (await back.count()) await back.click();
}
async function gold(s, cell) {
  await elements(s);
  await s.lcd.locator('[data-element="Au"]').click();
  await s.lcd.locator('[data-db-field="cell"]').fill(cell);
  await s.lcd.getByRole("button", { name: "Store to cell" }).click();
}

export const sheetToolsCases = {
  async menu(open) {
    const s = await open({ saved: earlier(mine) });
    await s.press("tools");
    const names = async () => (await s.lcd.locator("#sciLcdMenu button").allInnerTexts()).map(text => text.replace(/\s+/g, " ").trim());
    // The earlier items keep their numbers. Paste appears once something is copied.
    assert.deepEqual(await names(), ["Calculus", "Complex", "Base-N", "Copy selection", "Fill range", "clear"]);
    await s.press("back tools 4 exe back tools");
    assert.deepEqual(await names(), ["Calculus", "Complex", "Base-N", "Copy selection", "Fill range", "Paste selection", "clear"]);
    await s.press("1");
    assert.equal(await s.page.locator("#card-scientific").getAttribute("data-lcd-app"), "calculus");
    // Other apps keep their own TOOLS.
    await s.press("tools");
    assert.ok(!(await names()).includes("Copy selection"));
    return s;
  },
  async keys(open) {
    // Only calculator keys. A formula follows its row, a $ stays.
    const s = await open({ saved: earlier(mine) });
    await s.press("right tools 4");
    assert.match(await note(s).innerText(), /Copy selection B1/);
    await s.press("exe down");
    assert.match(await note(s).innerText(), /Paste selection B1 → B2/);
    // EXE again goes on down the column. BACK ends.
    await s.press("exe exe back");
    await s.settle();
    const cells = { ...mine, B2: "=A2*2+$A$1", B3: "=A3*2+$A$1" };
    assert.deepEqual((await s.document()).cells, cells);
    assert.equal(await note(s).count(), 0);
    assert.equal(await s.selected(), "B4");
    assert.deepEqual(await s.cells(), { A1: "10", A2: "20", A3: "30", B1: "30", B2: "50", B3: "70", D5: "kept" });
    // The copies are live formulas.
    await s.press("left up 7 exe");
    assert.equal((await s.cells()).B3, "24");
    assert.equal((await s.cells()).B2, "50");
    await s.press("up up up 1 exe");
    assert.deepEqual(await s.cells(), { A1: "1", A2: "20", A3: "7", B1: "3", B2: "41", B3: "15", D5: "kept" });
    return s;
  },
  async block(open) {
    // Several cells at once, with the colors, to two places.
    const s = await open({ saved: { ...earlier(mine), tags: { A2: 2 } } });
    await tools(s, "Copy selection");
    await s.press("down down right");
    assert.match(await note(s).innerText(), /A1:B3/);
    assert.equal(await s.lcd.locator('[data-address][aria-selected="true"]').count(), 6);
    await s.press("exe right right down down down down down down down down");
    assert.match(await note(s).innerText(), /A1:B3 → C9:D11/);
    await s.press("exe");
    await s.settle();
    const once = { ...mine, C9: "10", C10: "20", C11: "30", D9: "=C9*2+$A$1" };
    assert.deepEqual((await s.document()).cells, once);
    assert.deepEqual((await s.document()).tags, { A2: 2, C10: 2 });
    await s.press("down down down exe back");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...once, C12: "10", C13: "20", C14: "30", D12: "=C12*2+$A$1" });
    return s;
  },
  async question(open) {
    const s = await open({ saved: earlier(mine) });
    const before = await kept(s);
    await tools(s, "Copy selection");
    await s.press("exe down exe");
    // A2 is filled. EXE only asks, and names the cell with its content.
    assert.match(await note(s).innerText(), /Confirm replacement A1 → A2/);
    assert.match(await note(s).innerText(), /A2: 20/);
    assert.deepEqual(await kept(s), before);
    // BACK, an arrow or a tap elsewhere leaves the question. Nothing changes.
    await s.press("back");
    assert.match(await note(s).innerText(), /Paste selection A1 → A2/);
    await s.press("exe down");
    assert.match(await note(s).innerText(), /Paste selection A1 → A3/);
    await s.press("up exe");
    await s.cell("D5").click();
    assert.match(await note(s).innerText(), /Paste selection A1 → D5/);
    assert.deepEqual(await kept(s), before);
    // Empty cells in the copy would empty filled ones. They count too.
    await s.press("back up up up left left left");
    await tools(s, "Copy selection");
    assert.match(await note(s).innerText(), /Copy selection A2/);
    await s.press("right exe up exe");
    assert.match(await note(s).innerText(), /→ A1:B1/);
    const text = await note(s).innerText();
    assert.match(text, /B1: =A1\*2\+\$A\$1/);
    assert.deepEqual(await kept(s), before);
    await s.press("exe");
    await s.settle();
    const { B1, ...rest } = mine;
    assert.deepEqual((await s.document()).cells, { ...rest, A1: "20" });
    return s;
  },
  async wayback(open) {
    // Opening the row from before a replacement brings every cell back.
    const s = await open({ saved: { ...earlier(mine), tags: { A3: 1 } } });
    const before = await kept(s);
    await tools(s, "Fill range");
    await s.press("down down exe");
    assert.match(await note(s).innerText(), /A2: 20 · A3: 30/);
    await s.press("exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A2: "10", A3: "10" });
    // Newest first: the sheet after the fill, then the sheet before it.
    const rows = s.page.locator("#historyList [data-entry-id]");
    await s.page.waitForFunction(() => document.querySelectorAll("#historyList [data-entry-id]").length === 2);
    await rows.nth(1).locator(".hcard-replay-btn").first().evaluate(button => button.click());
    await s.cell("A2").filter({ hasText: "20" }).waitFor();
    await s.settle();
    assert.deepEqual(await kept(s), before);
    return s;
  },
  async cancel(open) {
    const s = await open({ saved: earlier(mine) });
    const before = await kept(s);
    const same = async () => {
      await s.settle();
      assert.equal(await note(s).count(), 0);
      assert.deepEqual(await kept(s), before);
    };
    await tools(s, "Copy selection");
    await s.press("down back");
    await same();
    assert.equal(await s.selected(), "A1");
    await tools(s, "Fill range");
    await s.press("down down exe back back");
    await same();
    await tools(s, "Fill range");
    await s.press("down");
    await note(s).locator("[data-i18n='action.cancel']").click();
    await same();
    // HOME and another app, the Formula tab, and a reload halfway.
    await tools(s, "Fill range");
    await s.press("down down exe home");
    await s.page.locator("#sciHomeGrid [data-app=calculate]").click();
    await s.app();
    await s.cell("A1").waitFor();
    await same();
    await s.press("exe");
    await same();
    await s.tab("cells");
    await tools(s, "Fill range");
    await s.press("down next prev");
    await same();
    await tools(s, "Fill range");
    await s.press("down exe");
    assert.deepEqual(await kept(s), before);
    await s.load();
    await s.app();
    await s.cell("A1").waitFor();
    await same();
    // A digit starts a number in the selected cell, not in the marked ones.
    await tools(s, "Fill range");
    await s.press("down down 5");
    assert.equal(await note(s).count(), 0);
    await s.press("back");
    await same();
    await tools(s, "Fill range");
    await s.press("down down 5 exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A1: "5" });
    return s;
  },
  async fill(open) {
    // Past the ten rows on the screen, with the same cells as the Fill button.
    const cells = { A1: "1", A2: "2", A12: "12", B1: "=A1*2+$A$1+A$1+$A1+CellSum(A1:A2)" };
    const s = await open({ saved: earlier(cells) });
    await s.press("right");
    await tools(s, "Fill range");
    await s.press("down down down down down down down down down down down");
    assert.match(await note(s).innerText(), /Fill range B1 → B1:B12/);
    assert.equal(await s.cell("B12").getAttribute("aria-selected"), "true");
    await s.press("exe");
    await s.settle();
    assert.equal(await s.selected(), "B1");
    const filled = (await s.document()).cells;
    assert.equal(Object.keys(filled).length, 15);
    assert.equal(filled.B12, "=A12*2+$A$1+A$1+$A12+CellSum(A12:A13)");
    await s.close();
    const b = await open({ saved: earlier(cells) });
    await b.cell("B1").click();
    await b.lcd.locator("summary[data-i18n='lcd.fill']").click();
    const group = b.lcd.locator("details", { has: b.page.locator("summary[data-i18n='lcd.fill']") }).last();
    await group.locator("input").fill("B1:B12");
    await group.locator("button").click();
    await b.settle();
    assert.deepEqual((await b.document()).cells, filled);
    return b;
  },
  async product(open) {
    // =2A1 doubles A1, so A1 must move with every copy. =2E1 is the number 20.
    const s = await open({ saved: earlier({ A1: "1", A2: "2", A3: "3", B1: "=2A1+1.5$A1", C1: "=2E1+E1" }) });
    await s.press("right");
    await tools(s, "Fill range");
    await s.press("down down exe");
    await s.settle();
    assert.deepEqual(await s.cells(), { A1: "1", A2: "2", A3: "3", B1: "3.5", B2: "7", B3: "10.5", C1: "20" });
    await s.press("up right");
    await tools(s, "Copy selection");
    await s.press("exe down exe back");
    await s.settle();
    assert.equal((await s.document()).cells.C2, "=2E1+E2");
    // The buttons that move formulas follow the same rule.
    await s.cell("B1").click();
    await editing(s);
    await s.lcd.locator("button[data-i18n='action.copy']").click();
    await s.address.fill("D2");
    await s.address.evaluate(field => field.dispatchEvent(new Event("change", { bubbles: true })));
    await s.lcd.locator("button[data-i18n='sci.keyPaste']").click();
    await s.settle();
    assert.equal((await s.document()).cells.D2, "=2C2+1.5$A2");
    await s.address.fill("A1");
    await s.address.evaluate(field => field.dispatchEvent(new Event("change", { bubbles: true })));
    await s.lcd.locator("details[open] button").filter({ hasText: "Insert · Row" }).click();
    await s.settle();
    const { cells } = await s.document();
    assert.equal(cells.B2, "=2A2+1.5$A2");
    assert.equal(cells.B4, "=2A4+1.5$A4");
    return s;
  },
  async edge(open) {
    // A copy that would point above row 1 is refused as a whole.
    const s = await open({ saved: earlier({ A1: "4", A2: "=A1+1", A3: "6" }) });
    const before = await kept(s);
    await s.press("down");
    await tools(s, "Copy selection");
    await s.press("down exe up exe");
    assert.match(await note(s).locator("[role=alert]").innerText(), /A1:Z999/);
    assert.deepEqual(await kept(s), before);
    // Another place still works.
    await s.press("right down exe back");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { A1: "4", A2: "=A1+1", A3: "6", B2: "=B1+1", B3: "6" });
    // An empty cell has nothing to fill with.
    await s.press("up");
    await tools(s, "Fill range");
    await s.press("down exe");
    assert.ok((await note(s).locator("[role=alert]").innerText()).trim());
    await s.press("back");
    assert.equal((await s.document()).cells.B2, "=B1+1");
    return s;
  },
  async fast(open) {
    // Presses that come before the engine answers neither get lost nor land elsewhere.
    const s = await open({ saved: earlier({ A1: "=1+1" }) });
    await s.delay(400);
    await s.burst("tools 4 exe down exe exe exe 7 exe 8 exe tools 4 up up exe right up exe back 9 exe");
    await s.settle();
    await s.delay(0);
    assert.deepEqual((await s.document()).cells,
      { A1: "=1+1", A2: "=1+1", A3: "=1+1", A4: "=1+1", A5: "7", A6: "8", B4: "9", B5: "8" });
    assert.equal((await s.cells()).A4, "2");
    // The number being typed is stored before a copy starts from it.
    await s.press("5 5 tools 4 exe down exe");
    await s.settle();
    const { cells } = await s.document();
    assert.equal(Object.values(cells).filter(source => source === "55").length, 2);
    return s;
  },
  async late(open) {
    // With manual recalculation, the answer to an earlier paste must not
    // take away a number typed while it was on its way.
    const s = await open({ saved: earlier({ A1: "5", B1: "7" }, { recalc: "manual" }) });
    await s.cell("B1").click();
    await s.lcd.locator("details", { has: s.page.locator("[data-i18n='sci.keyPaste']") }).first().locator("summary").click();
    await s.lcd.locator("button[data-i18n='action.copy']").click();
    await s.address.fill("C1");
    await s.address.evaluate(field => field.dispatchEvent(new Event("change", { bubbles: true })));
    await s.delay(700);
    await s.lcd.locator("button[data-i18n='sci.keyPaste']").click();
    await s.burst("prev 4 4 exe");
    await s.settle();
    assert.equal((await s.document()).cells.C1, "44");
    return s;
  },
  async undo(open) {
    // Undo puts back exactly the cells that changed, with formulas and colors.
    const s = await open({ saved: { ...earlier(mine), tags: { A1: 2, B1: 3 } } });
    const before = await kept(s);
    await tools(s, "Copy selection");
    await s.press("exe right exe exe back");
    await s.settle();
    assert.deepEqual(await kept(s), { ...before, cells: { ...mine, B1: "10" }, tags: { A1: 2, B1: 2 } });
    await s.press("tools");
    const item = s.lcd.locator("#sciLcdMenu button").filter({ hasText: "Undo" });
    assert.match(await item.innerText(), /Undo B1$/);
    await item.click();
    await s.settle();
    assert.deepEqual(await kept(s), before);
    assert.equal(await s.selected(), "B1");
    assert.equal((await s.cells()).B1, "30");
    // One step only. Nothing is left to undo, and the formula is still live.
    assert.equal(await offered(s, "Undo"), false);
    await s.press("left 4 exe");
    assert.equal((await s.cells()).B1, "12");
    // An empty cell that was filled is empty again, not zero.
    await s.press("up right");
    await tools(s, "Fill range");
    await s.press("down down down exe");
    await s.settle();
    assert.equal(Object.keys((await s.document()).cells).length, 8);
    await tools(s, "Undo B1:B4");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A1: "4" });
    return s;
  },
  async undolater(open) {
    // Whatever was typed after the fill stays, even the same text again.
    const s = await open({ saved: earlier({ ...mine, A4: "40", A5: "50" }) });
    await tools(s, "Fill range");
    await s.press("down down down down exe exe");
    await s.settle();
    await s.press("down 7 exe 1 0 exe");
    await s.cell("D1").click();
    await s.press("9 exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A2: "7", A3: "10", A4: "10", A5: "10", D1: "9" });
    await tools(s, "Undo");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A2: "7", A3: "10", A4: "40", A5: "50", D1: "9" });
    // Rows that move take the addresses with them, so the fill can't be undone any more.
    await s.cell("D1").click();
    await s.tab("cells");
    await tools(s, "Fill range");
    await s.press("down down exe");
    await s.settle();
    assert.equal(await offered(s, "Undo"), true);
    await s.cell("A3").click();
    await editing(s);
    await s.lcd.locator("details[open] button").filter({ hasText: "Insert · Row" }).click();
    await s.settle();
    const moved = await kept(s);
    assert.equal(await offered(s, "Undo D1:D3"), false);
    assert.deepEqual(await kept(s), moved);
    // An emptied cell was changed later too.
    await s.tab("cells");
    await s.cell("B8").click();
    await s.press("6 exe up");
    await tools(s, "Copy selection");
    await s.press("exe down exe back");
    await s.settle();
    await s.cell("B9").click();
    await s.press("ac exe");
    await s.settle();
    assert.equal(await offered(s, "Undo"), false);
    return s;
  },
  async undobuttons(open) {
    // The Paste, Fill and sequence buttons on the Formula tab can be undone too.
    const s = await open({ saved: earlier(mine) });
    const back = async (range, changed) => {
      await s.settle();
      assert.deepEqual((await s.document()).cells, changed);
      await tools(s, "Undo " + range);
      await s.settle();
      assert.deepEqual((await s.document()).cells, mine);
    };
    await s.cell("A1").click();
    await editing(s);
    await s.lcd.locator("button[data-i18n='action.copy']").click();
    await s.address.fill("A2");
    await s.address.evaluate(field => field.dispatchEvent(new Event("change", { bubbles: true })));
    await s.lcd.locator("button[data-i18n='sci.keyPaste']").click();
    await s.press("exe");
    await back("A2", { ...mine, A2: "10" });
    await s.cell("A1").click();
    const group = s.lcd.locator("details", { has: s.page.locator("summary[data-i18n='lcd.fill']") }).last();
    await group.locator("summary").click();
    await group.locator("input").fill("a2:a4");
    await group.locator("button").click();
    await s.press("exe");
    await back("A2:A4", { ...mine, A2: "10", A3: "10", A4: "10" });
    // Cut and paste: both ends go back.
    await s.cell("A3").click();
    await s.lcd.locator("button[data-i18n='sci.cut']").click();
    await s.tab("cells");
    await tools(s, "Paste selection");
    await s.press("up exe exe");
    const { A3, ...rest } = mine;
    await back("A2", { ...rest, A2: A3 });
    // A refused fill leaves the earlier step to undo.
    await tools(s, "Fill range");
    await s.press("down exe exe");
    await s.settle();
    const filled = (await s.document()).cells;
    await s.cell("A1").click();
    await group.locator("input").fill("A1:Z999");
    await group.locator("button").click();
    await s.settle();
    assert.deepEqual((await s.document()).cells, filled);
    assert.equal(await offered(s, "Undo"), true);
    return s;
  },
  async undofast(open) {
    const s = await open({ saved: earlier(mine) });
    await s.delay(500);
    // Undo before the engine has answered the fill, then type on at once.
    await s.burst("tools 5 down down exe exe tools 6");
    await s.burst("down down down 8 exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A5: "8" });
    // Four quick pastes. Undo takes back the last one only.
    await s.burst("up up up up up tools 4 exe right right exe exe exe exe tools 7");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A5: "8", C1: "10", C2: "10", C3: "10" });
    // The paste goes on from the same place.
    assert.match(await note(s).innerText(), /→ C4/);
    await s.press("exe back");
    await s.settle();
    assert.equal((await s.document()).cells.C4, "10");
    // While the Fill button still waits for answers, Undo already means that fill.
    await s.cell("B1").click();
    const group = s.lcd.locator("details", { has: s.page.locator("summary[data-i18n='lcd.fill']") }).last();
    await group.locator("summary").click();
    await group.locator("input").fill("B1:B3");
    await s.delay(1500);
    await group.locator("button").click();
    await s.burst("tools");
    assert.match(await s.lcd.locator("#sciLcdMenu button").filter({ hasText: "Undo" }).innerText(), /Undo B1:B3$/);
    await s.press("back");
    await s.settle();
    await s.delay(0);
    assert.equal((await s.document()).cells.B3, "=A3*2+$A$1");
    await tools(s, "Undo B1:B3");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A5: "8", C1: "10", C2: "10", C3: "10", C4: "10" });
    return s;
  },
  async undostate(open) {
    const s = await open({ saved: earlier(mine) });
    const keys = Object.keys(await s.document()).sort();
    await tools(s, "Fill range");
    await s.press("down exe exe");
    await s.settle();
    // A number being typed is still there after Undo.
    await s.cell("C1").click();
    await s.press("6 6");
    await tools(s, "Undo");
    await s.settle();
    assert.equal(await s.source.inputValue(), "66");
    await s.press("exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, C1: "66" });
    // A text that the engine refuses takes back itself, not the way back.
    await s.cell("A1").click();
    await s.tab("cells");
    await tools(s, "Fill range");
    await s.press("down exe exe");
    await s.settle();
    await s.cell("A2").click();
    await s.source.fill("=SUM(B1:Z999)+SUM(B1:Z999)");
    await s.press("exe");
    await s.settle();
    await s.press("back");
    await tools(s, "Undo A1:A2");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, C1: "66" });
    // Undo is for the open page. Nothing about it is saved.
    await tools(s, "Fill range");
    await s.press("down down exe exe");
    await s.settle();
    const doc = await s.document();
    assert.deepEqual(Object.keys(doc).sort(), keys);
    await s.load();
    await s.app();
    await s.cell("A1").waitFor();
    assert.equal(await offered(s, "Undo"), false);
    assert.deepEqual((await s.document()).cells, doc.cells);
    return s;
  },
  async buttonask(open) {
    // Paste and Fill on the Formula tab ask on the grid, in the same words as TOOLS.
    const s = await open({ saved: { ...earlier(mine), tags: { A1: 2 } } });
    const before = await kept(s);
    await s.cell("A1").click();
    await editing(s);
    await button(s, "action.copy").click();
    await place(s, "A2");
    await button(s, "sci.keyPaste").click();
    assert.equal(await tabOf(s), "cells");
    assert.match(await note(s).innerText(), /Confirm replacement A1 → A2\n+A2: 20/);
    assert.equal(await s.selected(), "A2");
    assert.deepEqual(await kept(s), before);
    // BACK leaves the question, then the paste. An arrow moves the target, as with TOOLS.
    await s.press("back");
    assert.match(await note(s).innerText(), /Paste selection A1 → A2/);
    await s.press("back");
    assert.equal(await note(s).count(), 0);
    assert.deepEqual(await kept(s), before);
    await s.cell("A2").click();
    await button(s, "sci.keyPaste").click();
    await s.press("down");
    assert.match(await note(s).innerText(), /Paste selection A1 → A3/);
    await s.press("exe");
    assert.match(await note(s).innerText(), /A3: 30/);
    await s.press("exe");
    await s.settle();
    // One press of the button is one paste.
    assert.equal(await note(s).count(), 0);
    assert.deepEqual(await kept(s), { ...before, cells: { ...mine, A3: "10" }, tags: { A1: 2, A3: 2 } });
    await tools(s, "Undo A3");
    await s.settle();
    assert.deepEqual(await kept(s), before);
    await s.cell("A1").click();
    await fillButton(s, "A1:A3");
    assert.match(await note(s).innerText(), /Confirm replacement A1 → A1:A3\n+A2: 20 · A3: 30/);
    await note(s).locator("[data-i18n='action.cancel']").click();
    assert.match(await note(s).innerText(), /Fill range A1 → A1:A3/);
    await note(s).locator("[data-i18n='action.cancel']").click();
    assert.equal(await note(s).count(), 0);
    assert.deepEqual(await kept(s), before);
    // HOME and a reload in the middle change nothing either.
    await s.cell("A1").click();
    await fillButton(s, "A1:A3");
    await s.press("home");
    await s.page.locator("#sciHomeGrid [data-app=calculate]").click();
    await s.app();
    await s.cell("A1").waitFor();
    assert.equal(await note(s).count(), 0);
    await s.cell("A1").click();
    await fillButton(s, "A1:A3");
    assert.deepEqual(await kept(s), before);
    await s.load();
    await s.app();
    await s.cell("A1").waitFor();
    assert.deepEqual(await kept(s), before);
    return s;
  },
  async buttonplain(open) {
    // An empty place, or the same content again, needs no question.
    const s = await open({ saved: earlier(mine) });
    await s.cell("B1").click();
    await editing(s);
    await button(s, "action.copy").click();
    await place(s, "C1");
    await button(s, "sci.keyPaste").click();
    await s.settle();
    assert.notEqual(await tabOf(s), "cells");
    assert.equal(await s.source.inputValue(), "=B1*2+$A$1");
    assert.equal((await s.document()).cells.C1, "=B1*2+$A$1");
    await button(s, "sci.keyPaste").click();
    await s.settle();
    assert.notEqual(await tabOf(s), "cells");
    await place(s, "B1");
    await fillButton(s, "b3:b1");
    await s.settle();
    assert.equal(await tabOf(s), "cells");
    assert.equal(await note(s).count(), 0);
    const cells = { ...mine, B2: "=A2*2+$A$1", B3: "=A3*2+$A$1", C1: "=B1*2+$A$1" };
    assert.deepEqual((await s.document()).cells, cells);
    // A place outside the sheet, an empty source and a bad range say so and change nothing.
    await s.cell("B1").click();
    for (const range of ["A1", "X1:Z999", "nonsense"]) {
      await fillButton(s, range);
      await s.settle();
      assert.ok((await s.lcd.locator("form > .lcd-error").innerText()).trim(), range);
      assert.notEqual(await tabOf(s), "cells");
    }
    await place(s, "D9");
    await fillButton(s, "D9:D12");
    assert.ok((await s.lcd.locator("form > .lcd-error").innerText()).trim());
    assert.deepEqual((await s.document()).cells, cells);
    return s;
  },
  async buttondraft(open) {
    // A formula typed just before is stored first, as before a TOOLS fill.
    const s = await open({ saved: earlier(mine) });
    await s.cell("D9").click();
    await s.source.fill("=A9+1");
    await fillButton(s, "D9:D10");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, D9: "=A9+1", D10: "=A10+1" });
    return s;
  },
  async buttonfast(open) {
    // Quick presses never answer the question, and slow answers lose nothing.
    const s = await open({ saved: earlier(mine) });
    await s.delay(500);
    await s.cell("A1").click();
    await editing(s);
    await button(s, "action.copy").click();
    await place(s, "A2");
    await button(s, "sci.keyPaste").evaluate(node => { for (let i = 0; i < 5; i++) node.click(); });
    assert.match(await note(s).innerText(), /A2: 20/);
    assert.deepEqual((await s.document()).cells, mine);
    await s.burst("exe exe exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A2: "10" });
    await s.tab("cells");
    await tools(s, "Undo A2");
    await s.cell("B1").click();
    await fillGroup(s).locator("summary").click();
    await fillGroup(s).locator("input").fill("B1:B3");
    await fillGroup(s).locator("button").evaluate(node => { for (let i = 0; i < 3; i++) node.click(); });
    // Type on before the fill has its answers.
    await s.burst("down down down 4 exe");
    await s.settle();
    await s.delay(0);
    const cells = { ...mine, B2: "=A2*2+$A$1", B3: "=A3*2+$A$1", B4: "4" };
    assert.deepEqual((await s.document()).cells, cells);
    assert.equal((await s.cells()).B3, "70");
    await tools(s, "Undo B1:B3");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, B4: "4" });
    return s;
  },
  async sequence(open) {
    const s = await open({ saved: earlier(mine) });
    await s.cell("C1").click();
    await editing(s);
    // Into empty cells at once, as before.
    await sequence(s, "C1:C3", ["x^2", "x", "1", "1"]);
    await s.lcd.locator("dialog [data-i18n='lcd.fill']").click();
    await s.page.waitForFunction(() => !document.querySelector("#sciLcd dialog").open);
    await s.settle();
    const cells = { ...mine, C1: "1", C2: "4", C3: "9" };
    assert.deepEqual((await s.document()).cells, cells);
    assert.notEqual(await tabOf(s), "cells");
    // Over filled cells it asks. BACK, an arrow or a tap gives the sequence up.
    await s.tab("cells");
    for (const leave of [() => s.press("back"), () => s.press("down"), () => s.cell("D4").click()]) {
      await s.cell("C1").click();
      await sequence(s, "C2:C4", ["x*100", "x", "1", "1"]);
      await s.lcd.locator("dialog [data-i18n='lcd.fill']").click();
      await note(s).waitFor();
      assert.match(await note(s).innerText(), /Confirm replacement C2:C4\n+C2: 4 · C3: 9/);
      await leave();
      assert.equal(await note(s).count(), 0);
      assert.deepEqual((await s.document()).cells, cells);
    }
    await s.cell("C1").click();
    await sequence(s, "C2:C4", ["x*100", "x", "1", "1"]);
    await s.lcd.locator("dialog [data-i18n='lcd.fill']").click();
    await note(s).waitFor();
    await s.press("exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...cells, C2: "100", C3: "200", C4: "300" });
    await tools(s, "Undo C2:C4");
    await s.settle();
    assert.deepEqual((await s.document()).cells, cells);
    // Cancel while the values are still being worked out.
    await s.cell("C1").click();
    await sequence(s, "D1:D3", ["x", "x", "1", "1"]);
    await s.lcd.locator("dialog").evaluate(dialog => {
      dialog.querySelector("[data-i18n='lcd.fill']").click();
      dialog.querySelector("[data-i18n='action.cancel']").click();
    });
    await s.page.waitForTimeout(400);
    assert.deepEqual((await s.document()).cells, cells);
    return s;
  },
  async buttoncut(open) {
    // Cut changes nothing by itself. Its paste asks only for cells that would be lost.
    const s = await open({ saved: earlier(mine) });
    await s.cell("A2").click();
    await editing(s);
    await s.lcd.locator("[data-field=range]").fill("A2:A3");
    await button(s, "sci.cut").click();
    assert.deepEqual((await s.document()).cells, mine);
    // One row up: A2 is part of the cut, so only A1 would be lost.
    await place(s, "A1");
    await button(s, "sci.keyPaste").click();
    assert.match(await note(s).innerText(), /A2:A3 → A1:A2\n+A1: 10\n/);
    await s.press("back back");
    assert.deepEqual((await s.document()).cells, mine);
    await s.cell("D1").click();
    await button(s, "sci.keyPaste").click();
    await s.settle();
    const { A2, A3, ...rest } = mine;
    assert.deepEqual((await s.document()).cells, { ...rest, D1: A2, D2: A3 });
    await tools(s, "Undo D1:D2");
    await s.settle();
    assert.deepEqual((await s.document()).cells, mine);
    // Nothing is left to paste. The button says so.
    await s.cell("D1").click();
    await button(s, "sci.keyPaste").click();
    assert.ok((await s.lcd.locator("form > .lcd-error").innerText()).trim());
    return s;
  },
  async marked(open) {
    // Cells marked with SHIFT and a click are the ones the Fill button uses.
    const s = await open({ saved: earlier(mine) });
    await s.cell("B1").click();
    await s.tab("cells");
    await s.cell("B3").click({ modifiers: ["Shift"] });
    await s.tab("formula");
    await fillGroup(s).locator("summary").click();
    assert.equal(await fillGroup(s).locator("input").inputValue(), "B1:B3");
    await fillGroup(s).locator("button").click();
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, B2: "=A2*2+$A$1", B3: "=A3*2+$A$1" });
    return s;
  },
  async clear(open) {
    // Contents only. The cells and what they hold are shown before they go.
    const s = await open({ saved: { ...earlier({ ...mine, C1: "=A1+A2" }), tags: { A2: 2 } } });
    const before = await kept(s);
    await s.press("down");
    await tools(s, "clear");
    await s.press("down");
    assert.match(await note(s).innerText(), /^clear A2:A3/);
    await s.press("exe");
    assert.match(await note(s).innerText(), /^clear A2:A3\n+A2: 20 · A3: 30/);
    assert.deepEqual(await kept(s), before);
    // BACK goes back to choosing, then out. So do HOME, a digit and a reload.
    await s.press("back");
    assert.doesNotMatch(await note(s).innerText(), /A2: 20/);
    await s.press("back");
    assert.equal(await note(s).count(), 0);
    await tools(s, "clear");
    await s.press("down exe home");
    await s.page.locator("#sciHomeGrid [data-app=calculate]").click();
    await s.app();
    await s.cell("A1").waitFor();
    assert.equal(await note(s).count(), 0);
    await tools(s, "clear");
    await s.press("down exe 7 back");
    assert.deepEqual(await kept(s), before);
    await tools(s, "clear");
    await s.press("down exe");
    assert.deepEqual(await kept(s), before);
    await s.load();
    await s.app();
    await s.cell("A1").waitFor();
    assert.deepEqual(await kept(s), before);
    // Confirmed. Formulas that read the cells are worked out again.
    assert.equal(await s.selected(), "A2");
    await tools(s, "clear");
    await s.press("down exe exe");
    await s.settle();
    const { A2, A3, ...rest } = before.cells;
    assert.deepEqual(await kept(s), { ...before, cells: rest });
    assert.equal((await s.cells()).C1, "10");
    await tools(s, "Undo A2:A3");
    await s.settle();
    assert.deepEqual(await kept(s), before);
    assert.equal((await s.cells()).C1, "30");
    // Nothing there, nothing to ask and nothing new to undo.
    await s.cell("D9").click();
    await s.tab("cells");
    await tools(s, "clear");
    await s.press("up exe");
    assert.equal(await note(s).count(), 0);
    assert.equal(await offered(s, "Undo"), false);
    assert.deepEqual(await kept(s), before);
    return s;
  },
  async clearlater(open) {
    // Undo brings back cleared cells, but never over something typed since.
    const s = await open({ saved: earlier({ ...mine, A4: "40" }) });
    await s.delay(400);
    await tools(s, "clear");
    await s.press("down down down exe");
    assert.match(await note(s).innerText(), /A1: 10 · A2: 20 · A3: 30 · A4: 40/);
    // Type on before the engine has answered.
    await s.burst("exe down 2 1 exe");
    await s.settle();
    await s.delay(0);
    assert.deepEqual((await s.document()).cells, { A2: "21", B1: mine.B1, D5: mine.D5 });
    await tools(s, "Undo A1:A4");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, A2: "21", A4: "40" });
    // A cell typed into and emptied again was changed later too. It stays empty.
    await s.cell("A3").click();
    await s.tab("cells");
    await tools(s, "clear");
    await s.press("down exe exe");
    await s.press("5 exe");
    await s.cell("A3").click();
    await s.press("ac exe");
    await s.settle();
    await tools(s, "Undo");
    await s.settle();
    const { A3, ...rest } = mine;
    assert.deepEqual((await s.document()).cells, { ...rest, A2: "21", A4: "40" });
    // After a reload the History row from before the clearing brings all of it back.
    const full = (await s.document()).cells;
    await s.cell("A1").click();
    await s.tab("cells");
    await tools(s, "clear");
    await s.press("down down down right exe exe");
    await s.settle();
    assert.deepEqual((await s.document()).cells, { D5: mine.D5 });
    await s.load();
    await s.app();
    await s.cell("A1").waitFor();
    assert.equal(await offered(s, "Undo"), false);
    await s.page.locator("#historyList [data-entry-id]").nth(1).locator(".hcard-replay-btn").first().evaluate(button => button.click());
    await s.cell("A4").filter({ hasText: "40" }).waitFor();
    await s.settle();
    assert.deepEqual((await s.document()).cells, full);
    return s;
  },
  async touch(open) {
    const s = await open({ phone: true, saved: earlier(mine) });
    await tools(s, "Copy selection");
    await s.cell("A3").click();
    assert.match(await note(s).innerText(), /A1:A3/);
    const go = () => note(s).locator("[data-i18n='sci.keyConfirm']").click();
    await go();
    await s.cell("C1").click();
    assert.match(await note(s).innerText(), /A1:A3 → C1:C3/);
    await go();
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, C1: "10", C2: "20", C3: "30" });
    await s.press("back");
    // The note and its buttons stay inside the screen, and the grid stays visible.
    await s.cell("B1").click();
    await s.tab("cells");
    await tools(s, "Fill range");
    await s.cell("D3").click();
    await go();
    const fits = await s.page.evaluate(() => {
      const box = document.querySelector("#sciLcdViewport").getBoundingClientRect();
      const parts = [...document.querySelectorAll(".sheet-aim, .sheet-aim button")].map(node => node.getBoundingClientRect());
      const grid = document.querySelector(".sheet-scroll").getBoundingClientRect();
      return { inside: parts.every(r => r.top >= box.top && r.bottom <= box.bottom + 1 && r.right <= box.right + 1), grid: grid.height };
    });
    assert.ok(fits.inside && fits.grid > 30, JSON.stringify(fits));
    assert.match(await note(s).innerText(), /C1: 10 · C2: 20 · C3: 30/);
    await go();
    await s.settle();
    assert.equal((await s.document()).cells.D3, "=C3*2+$A$1");
    return s;
  },
  async reload(open) {
    const s = await open({ saved: earlier(mine) });
    await s.press("right");
    await s.delay(1500);
    // Leave before the engine has answered.
    await s.burst("tools 5 down down exe");
    const cells = { ...mine, B2: "=A2*2+$A$1", B3: "=A3*2+$A$1" };
    assert.deepEqual((await s.document()).cells, cells);
    await s.load();
    await s.app();
    await s.cell("B3").filter({ hasText: "70" }).waitFor();
    assert.deepEqual((await s.document()).cells, cells);
    // Nothing waits on the clipboard after a reload.
    await s.press("tools");
    assert.equal(await s.lcd.locator("#sciLcdMenu button").filter({ hasText: "Paste selection" }).count(), 0);
    return s;
  },
  async cut(open) {
    // Cut stays on the Formula tab. Its cells leave only when they arrive elsewhere.
    const s = await open({ saved: earlier(mine) });
    await s.cell("A3").click();
    await s.lcd.locator("details", { has: s.page.locator("[data-i18n='sci.keyPaste']") }).first().locator("summary").click();
    await s.lcd.locator("button[data-i18n='sci.cut']").click();
    await s.tab("cells");
    await tools(s, "Paste selection");
    await s.press("right right exe");
    await s.settle();
    const { A3, ...rest } = mine;
    assert.deepEqual((await s.document()).cells, { ...rest, C3: A3 });
    assert.equal(await note(s).count(), 0);
    await s.press("tools");
    assert.equal(await s.lcd.locator("#sciLcdMenu button").filter({ hasText: "Paste selection" }).count(), 0);
    return s;
  },
  async clipboard(open) {
    // The copy stays inside the sheet. It never asks for the computer's clipboard.
    const s = await open({ saved: earlier(mine) });
    await s.page.evaluate(() => {
      window.clipboardCalls = 0;
      const count = () => { window.clipboardCalls++; return Promise.reject(Error("no")); };
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: count, read: count, writeText: count, write: count } });
      document.execCommand = () => { window.clipboardCalls++; return false; };
    });
    await s.press("tools 4 down exe right right exe");
    await s.settle();
    assert.equal((await s.document()).cells.C2, "20");
    assert.equal(await s.page.evaluate(() => window.clipboardCalls), 0);
    return s;
  },
  async keyboard(open) {
    const s = await open({ saved: earlier(mine) });
    await tools(s, "Copy selection");
    for (const key of ["ArrowDown", "Enter", "ArrowRight", "ArrowRight", "Enter", "Escape"]) await s.page.keyboard.press(key);
    await s.settle();
    assert.deepEqual((await s.document()).cells, { ...mine, C1: "10", C2: "20" });
    assert.equal(await note(s).count(), 0);
    // Cells marked with SHIFT and a click are the ones that count.
    await s.cell("A1").click();
    await s.tab("cells");
    await s.cell("A3").click({ modifiers: ["Shift"] });
    await tools(s, "Copy selection");
    assert.match(await note(s).innerText(), /A1:A3/);
    return s;
  },
  async sample(open) {
    // A copy on the sample sheet changes the sample. It doesn't clear it.
    const s = await open();
    await s.press("right right");
    await tools(s, "Copy selection");
    await s.press("exe down down down exe back");
    await s.settle();
    const { cells } = await s.document();
    assert.equal(cells.C4, "=A4*B4");
    assert.equal(Object.keys(cells).length, 10);
    await s.press("1 0 exe");
    assert.equal(Object.keys((await s.document()).cells).length, 11);
    return s;
  },
  async language(open) {
    const s = await open({ saved: earlier(mine) });
    for (const [code, copy, ask] of [["ar", "نسخ التحديد", "تأكيد الاستبدال"], ["de", "Auswahl kopieren", "Ersetzen bestätigen"]]) {
      await setLanguage(s, code);
      await tools(s, copy);
      assert.ok((await note(s).innerText()).includes(copy));
      await s.press("exe down exe");
      assert.ok((await note(s).innerText()).includes(ask));
      // Addresses read from left to right in Arabic too.
      assert.equal(await note(s).locator("bdi").getAttribute("dir"), "ltr");
      await s.press("back back up");
    }
    assert.deepEqual((await s.document()).cells, mine);
    return s;
  },
  async bookopen(open) {
    // Opening a workbook over changes that no workbook holds names them first.
    const edited = { ...plan, A2: "21", D4: "new" };
    const s = await open({ saved: shelf(edited, { tags: { A1: 1 } }) });
    const before = await sheetOf(s);
    for (const leave of ["back", "tap", "cancel", "arrow"]) {
      await library(s, "sci.open", "Other");
      const text = await note(s).innerText();
      assert.match(text, /Confirm replacement\s+Plan → Other/);
      // Only what would be lost. A1 counts for its new color.
      assert.match(text, /A2: 21 · D4: new/);
      assert.match(text, /A1: 10/);
      assert.doesNotMatch(text, /B1/);
      assert.equal(await tabOf(s), "cells");
      if (leave === "tap") await s.cell("C2").click();
      else if (leave === "cancel") await note(s).locator("button").nth(1).click();
      else await s.press(leave === "back" ? "back" : "down");
      assert.equal(await note(s).count(), 0, leave);
      assert.deepEqual(await sheetOf(s), before);
    }
    await library(s, "sci.open", "Other");
    await s.press("exe");
    await s.settle();
    assert.deepEqual(await sheetOf(s), { ...before, cells: other, tags: {}, activeBook: "Other" });
    assert.equal(await note(s).count(), 0);
    // Undo brings back the sheet, its colors and the workbook it belongs to.
    await tools(s, "Undo Open");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    assert.deepEqual(await s.cells(), { A1: "10", A2: "21", B1: "20", D4: "new" });
    assert.equal(await offered(s, "Undo"), false);
    return s;
  },
  async bookplain(open) {
    // Nothing would be lost, so there is no question.
    const s = await open({ saved: shelf(plan) });
    await library(s, "sci.open", "Other");
    assert.equal(await note(s).count(), 0);
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, other);
    await library(s, "sci.open", "Plan");
    assert.equal(await note(s).count(), 0);
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, plan);
    // An empty sheet, and the sample nobody has touched.
    for (const saved of [{ ...shelf({}), activeBook: "" }, null]) {
      const t = await open(saved ? { saved } : {});
      await library(t, "sci.newWorkbook", "First");
      assert.equal(await note(t).count(), 0);
      await t.settle();
      const now = await sheetOf(t);
      assert.deepEqual(now.cells, {});
      assert.equal(now.activeBook, "First");
      assert.equal(now.books.length, saved ? 3 : 1);
      // The new workbook is empty too.
      await importCsv(t, "3,4");
      await t.cell("B1").filter({ hasText: "4" }).waitFor();
      assert.equal(await note(t).count(), 0);
    }
    return s;
  },
  async booknew(open) {
    // A sheet that was never saved.
    const s = await open({ saved: earlier(mine) });
    const before = await sheetOf(s);
    await library(s, "sci.newWorkbook", "Fresh");
    assert.match(await note(s).innerText(), /Confirm replacement\s+Spreadsheet → Fresh/);
    assert.match(await note(s).innerText(), /A1: 10 · A2: 20 · A3: 30 · B1: =A1\*2\+\$A\$1 · … \(5\)/);
    // Nothing is made before the answer.
    await s.press("back");
    assert.deepEqual(await sheetOf(s), before);
    await library(s, "sci.newWorkbook", "Fresh");
    await s.press("exe 5 exe");
    await s.settle();
    // A number typed since then ends Undo. The History row still has the old sheet.
    assert.equal((await sheetOf(s)).cells.A1, "5");
    assert.equal(await offered(s, "Undo New"), false);
    const rows = await s.page.locator("#historyList [data-entry-id]").count();
    await recall(s, rows - 1);
    await s.cell("D5").filter({ hasText: "kept" }).waitFor();
    await s.settle();
    const now = await sheetOf(s);
    assert.deepEqual(now.cells, mine);
    // The new workbook is still in the list.
    assert.deepEqual(now.books.map(({ name }) => name), ["Fresh"]);
    assert.equal(now.activeBook, "");
    return s;
  },
  async booknames(open) {
    const s = await open({ saved: earlier(mine) });
    const names = async () => (await sheetOf(s)).books.map(({ name }) => name);
    const long = "x".repeat(64), odd = "تقرير <b>1</b> & “2” 📊";
    for (const name of ["  Plan  ", long, odd, "plan", "__proto__"]) {
      await library(s, "db.save", name);
      assert.match(await alertText(s), /Saved/);
    }
    // Spaces around a name don't count. Capitals do.
    assert.deepEqual(await names(), ["Plan", long, odd, "plan", "__proto__"]);
    const before = await sheetOf(s);
    // No name, too long, and a name that is taken change nothing.
    for (const [action, name] of [["db.save", "Plan"], ["sci.newWorkbook", " Plan "], ["db.save", " "], ["sci.newWorkbook", ""],
      ["db.save", "x".repeat(65)], ["sci.newWorkbook", "x".repeat(65)], ["sci.replaceWorkbook", "Nobody"]]) {
      // The field itself may stop at 64 characters.
      await library(s, action, name);
      assert.ok(await alertText(s), action + " " + name);
      assert.equal(await note(s).count(), 0);
      assert.deepEqual(await sheetOf(s), before);
    }
    // The question shows an odd name as plain text and shortens a long one.
    await place(s, "A1");
    await s.tab("cells");
    await s.press("9 exe");
    await library(s, "sci.open", odd);
    assert.ok((await note(s).innerText()).includes("__proto__ → تقرير <b>1</b> & “2” 📊"));
    assert.equal(await note(s).locator("b").count(), 0);
    await s.press("exe");
    await s.settle();
    assert.equal((await sheetOf(s)).activeBook, odd);
    await s.cell("A1").click();
    await s.press("8 exe");
    await library(s, "sci.open", long);
    assert.ok((await note(s).innerText()).includes("x".repeat(23) + "…"));
    const box = await note(s).boundingBox(), screen = await s.lcd.boundingBox();
    assert.ok(box.width <= screen.width + 1);
    await s.press("back");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, { ...mine, A1: "8" });
    return s;
  },
  async bookreplace(open) {
    // Saving over the open workbook is the usual step. Over another one it asks.
    const s = await open({ saved: shelf({ ...plan, A2: "21" }) });
    await library(s, "sci.replaceWorkbook", "Plan");
    assert.equal(await note(s).count(), 0);
    let now = await sheetOf(s);
    assert.deepEqual(now.books[0], book("Plan", { ...plan, A2: "21" }));
    await library(s, "sci.replaceWorkbook", "Other");
    assert.match(await note(s).innerText(), /Replace saved workbook\s+Other/);
    assert.match(await note(s).innerText(), /A1: 7 · C3: 8/);
    await s.press("back");
    assert.deepEqual(await sheetOf(s), now);
    await library(s, "sci.replaceWorkbook", "Other");
    await s.press("exe");
    const after = await sheetOf(s);
    assert.deepEqual(after.books[1].cells, now.books[0].cells);
    assert.equal(after.activeBook, "Other");
    assert.deepEqual(after.cells, now.cells);
    await tools(s, "Undo Replace saved workbook");
    assert.deepEqual(await sheetOf(s), now);
    // The same contents under the other name lose nothing.
    await library(s, "sci.replaceWorkbook", "Other");
    await s.press("exe");
    await library(s, "sci.replaceWorkbook", "Plan");
    assert.equal(await note(s).count(), 0);
    now = await sheetOf(s);
    assert.equal(now.activeBook, "Plan");
    return s;
  },
  async bookdraft(open) {
    // A formula still on the entry line belongs to the sheet.
    const s = await open({ saved: shelf(plan) });
    await s.cell("A2").click();
    await s.source.fill("=A1+5");
    await library(s, "sci.open", "Other");
    assert.match(await note(s).innerText(), /A2: =A1\+5/);
    await s.press("back");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, { ...plan, A2: "=A1+5" });
    // One that can't be stored stops the opening, and stays for a repair.
    const long = "=1" + "+1".repeat(520);
    await s.cell("A2").click();
    await s.source.fill(long);
    await library(s, "sci.open", "Other");
    assert.equal(await note(s).count(), 0);
    assert.ok(await alertText(s));
    assert.equal(await s.source.inputValue(), long);
    assert.deepEqual((await sheetOf(s)).cells, { ...plan, A2: "=A1+5" });
    return s;
  },
  async bookrefused(open) {
    // The engine refuses the whole workbook. Everything goes back, with a number typed meanwhile named.
    const wide = { A1: "=SUM(B1:Z999)+SUM(B1:Z999)" };
    const s = await open({ saved: shelf({ ...plan, A2: "21" }, { books: [book("Plan", plan), book("Wide", wide)] }) });
    const before = await sheetOf(s);
    await library(s, "sci.open", "Wide");
    await s.press("exe");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    assert.match(await s.lcd.locator(".sheet-output").innerText(), /Open · \S/);
    assert.deepEqual(await s.cells(), { A1: "10", A2: "21", B1: "20" });
    assert.equal(await offered(s, "Undo"), false);
    await library(s, "sci.open", "Wide");
    await s.delay(400);
    await s.burst("exe down 7 7 exe");
    await s.settle();
    await s.delay(0);
    assert.deepEqual(await sheetOf(s), before);
    assert.match(await s.lcd.locator(".sheet-output").innerText(), /Open · [A-Z]\d+: 77 · \S/);
    // An entry that waits for its own answer is not lost with the workbook.
    await s.cell("A2").click();
    await s.delay(400);
    await s.burst("2 2 exe");
    await library(s, "sci.open", "Wide");
    await s.press("exe");
    await s.settle();
    await s.delay(0);
    assert.deepEqual((await sheetOf(s)).cells, { ...plan, A2: "22" });
    assert.equal((await sheetOf(s)).activeBook, "Plan");
    return s;
  },
  async booklate(open) {
    // Typing goes on in the workbook that was opened, before the engine answers.
    const s = await open({ saved: shelf(plan) });
    await library(s, "sci.open", "Other");
    await s.settle();
    await s.delay(400);
    await library(s, "sci.open", "Plan");
    await s.tab("cells");
    await s.burst("5 5 exe");
    await s.settle();
    await s.delay(0);
    assert.deepEqual((await sheetOf(s)).cells, { ...plan, A1: "55" });
    assert.equal((await s.cells()).B1, "110");
    // Undo would mix the two workbooks now.
    assert.equal(await offered(s, "Undo"), false);
    return s;
  },
  async csvask(open) {
    const s = await open({ saved: { ...shelf({ ...plan, A2: "21" }), tags: { B1: 2 } } });
    const before = await sheetOf(s);
    const file = 'PCT-Worksheet,1,rad,formula\r\n3,"=2*A1"\r\n4,5';
    await importCsv(s, file, "sales 2026.csv");
    await note(s).waitFor();
    assert.match(await note(s).innerText(), /Confirm replacement\s+Plan → sales 2026\.csv/);
    assert.match(await note(s).innerText(), /A2: 21 · B1: =A1\*2/);
    await s.press("back");
    assert.deepEqual(await sheetOf(s), before);
    // The same file can be chosen again.
    await importCsv(s, file, "sales 2026.csv");
    await note(s).waitFor();
    await s.press("exe");
    await s.settle();
    const now = await sheetOf(s);
    assert.deepEqual(now, { ...before, cells: { A1: "3", B1: "=2*A1", A2: "4", B2: "5" }, tags: {}, activeBook: "" });
    const unit = () => s.page.evaluate(() => document.querySelector("#sciLcd").innerText.match(/\b(DEG|RAD|GRAD)\b/i)?.[1].toUpperCase());
    const imported = await unit();
    // The workbook that was open is not the imported one. Saving over it asks.
    await library(s, "sci.replaceWorkbook", "Plan");
    assert.match(await note(s).innerText(), /Replace saved workbook\s+Plan/);
    await s.press("back");
    await tools(s, "Undo Import CSV");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    if (imported) assert.notEqual(await unit(), imported);
    return s;
  },
  async csvbad(open) {
    // A damaged file changes nothing and says so.
    const s = await open({ saved: shelf({ ...plan, A2: "21" }) });
    const before = await sheetOf(s);
    for (const [name, text] of Object.entries({
      empty: "", blank: "\r\n", workbook: "PK\x03\x04\x14\0\x06\0", quote: '1,2\r\n3,"4',
      wide: Array(27).fill("1").join(","), tall: "1\r\n".repeat(1000) + "1", many: ("1," + Array(25).fill("2").join(",") + "\r\n").repeat(90),
      long: "9".repeat(1100), big: null,
    })) {
      if (text !== null) await importCsv(s, text, name + ".csv");
      else await s.lcd.locator("input[type=file]").evaluate(input => {
        // More than a megabyte, made in the page.
        const data = new DataTransfer();
        data.items.add(new File(["1,".repeat(600000)], "big.csv", { type: "text/csv" }));
        input.files = data.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await s.page.waitForFunction(() => [...document.querySelectorAll("#sciLcd [role=alert]")].some(node => node.textContent.trim()));
      assert.equal(await note(s).count(), 0, name);
      assert.deepEqual(await sheetOf(s), before, name);
    }
    // The next good file works.
    await importCsv(s, "1,2");
    await note(s).waitFor();
    assert.equal(await alertText(s), "");
    await s.press("exe");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, { A1: "1", B1: "2" });
    return s;
  },
  async csvlater(open) {
    // A number typed after an import ends Undo. History has the sheet from before.
    const s = await open({ saved: earlier(mine) });
    const before = await sheetOf(s);
    await importCsv(s, "3,4");
    await note(s).waitFor();
    await s.press("exe");
    await s.settle();
    await s.press("6 exe");
    await s.settle();
    assert.equal(await offered(s, "Undo"), false);
    const rows = s.page.locator("#historyList [data-entry-id]");
    await s.page.waitForFunction(() => document.querySelectorAll("#historyList [data-entry-id]").length === 3);
    await recall(s, 2);
    await s.cell("D5").filter({ hasText: "kept" }).waitFor();
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    assert.equal(await rows.count(), 3);
    return s;
  },
  async recallbooks(open) {
    // An earlier sheet from History doesn't take newer workbooks away.
    const s = await open({ saved: earlier(mine) });
    await s.press("1 1 exe");
    await s.settle();
    await library(s, "db.save", "Later");
    await s.tab("cells");
    await s.cell("A2").click();
    await s.press("2 2 exe");
    await s.settle();
    await library(s, "sci.replaceWorkbook", "Later");
    const newer = await sheetOf(s);
    await recall(s, 1);
    await s.tab("cells");
    await s.cell("A2").filter({ hasText: "20" }).waitFor();
    await s.settle();
    const now = await sheetOf(s);
    assert.deepEqual(now.cells, { ...mine, A1: "11" });
    assert.deepEqual(now.books, newer.books);
    await tools(s, "Undo History");
    await s.settle();
    assert.deepEqual(await sheetOf(s), newer);
    return s;
  },
  async fromapps(open) {
    // Another app stores one value. A filled cell asks first.
    const s = await open({ saved: earlier(mine) });
    const before = await sheetOf(s);
    await gold(s, "A2");
    await note(s).waitFor();
    assert.match(await note(s).innerText(), /Confirm replacement A2\s+A2: 20/);
    await s.press("back");
    assert.deepEqual(await sheetOf(s), before);
    await gold(s, "A2");
    await note(s).waitFor();
    await s.press("exe");
    await s.settle();
    const value = (await sheetOf(s)).cells.A2;
    assert.match(value, /^196\.9665/);
    await tools(s, "Undo A2");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    // An empty cell needs no question.
    await gold(s, "F8");
    await s.cell("F8").filter({ hasText: "196" }).waitFor();
    assert.equal(await note(s).count(), 0);
    assert.deepEqual((await sheetOf(s)).cells, { ...mine, F8: value });
    return s;
  },
  async tables(open) {
    // The periodic table goes to A1:D118. The database asks, so the sheet doesn't ask again.
    const s = await open({ saved: { ...earlier(mine), tags: { A2: 1 } } });
    await s.press("9");
    const typed = { ...mine, A1: "9" };
    await elements(s);
    await s.lcd.locator("[data-db-export-table]").click();
    assert.deepEqual((await sheetOf(s)).cells, mine);
    await s.lcd.locator("[data-db-confirm]").click();
    await s.cell("A2").filter({ hasText: "2" }).waitFor();
    await s.settle();
    assert.equal(await note(s).count(), 0);
    const now = await sheetOf(s);
    assert.ok(Object.keys(now.cells).length > 400);
    // A number typed in the table stays. Everything else goes back, the half-typed 9 included.
    await s.tab("cells");
    await s.cell("A3").click();
    await s.press("3 3 exe");
    await s.settle();
    await tools(s, "Undo A1:D118");
    await s.settle();
    assert.deepEqual(await sheetOf(s), { cells: { ...typed, A3: "33" }, tags: { A2: 1 }, books: [], activeBook: "" });
    return s;
  },
  async tableoutside(open) {
    // The table occupies A1:D118. F8 is outside it and hasn't had EXE yet.
    const tags = { A2: 1, F8: 3 };
    const s = await open({ saved: { ...earlier({ ...mine, F8: "17" }), tags } });
    await s.cell("F8").click();
    await s.press("9");
    assert.equal(await s.source.inputValue(), "9");
    await elements(s);
    await s.lcd.locator("[data-db-export-table]").click();
    await s.lcd.locator("[data-db-confirm]").click();
    await s.cell("A2").filter({ hasText: "2" }).waitFor();
    await s.settle();
    const now = await sheetOf(s);
    assert.equal(now.cells.F8, "9");
    assert.deepEqual(now.tags, tags);
    await tools(s, "Undo A1:D118");
    await s.settle();
    const kept = { cells: { ...mine, F8: "9" }, tags, books: [], activeBook: "" };
    assert.deepEqual(await sheetOf(s), kept);
    await s.load();
    await s.app();
    await s.settle();
    assert.deepEqual(await sheetOf(s), kept);
    return s;
  },
  async tabletyping(open) {
    // While the table is on its way, the grid is already taking keys.
    const s = await open({ saved: earlier({ ...mine, F8: "17" }) });
    await s.cell("F8").click();
    await s.press("9");
    await elements(s);
    await s.lcd.locator("[data-db-export-table]").click();
    await s.hold();
    await s.lcd.locator("[data-db-confirm]").click();
    await s.press("9 8");
    assert.equal(await s.source.inputValue(), "98");
    await s.release();
    await s.settle();
    const draft = await s.document();
    assert.equal(draft.cells.A2, "2");
    assert.equal(draft.fields.source, "98");
    assert.equal(draft.fields.address, "F8");
    assert.equal(await s.source.inputValue(), "98");
    await s.press("exe");
    await s.settle();
    assert.equal((await sheetOf(s)).cells.F8, "98");
    return s;
  },
  async tablecolor(open) {
    // A color picked while the Database table is arriving belongs to the
    // reader, even if that address is outside the incoming A1:D118.
    const s = await open({ saved: { ...earlier(mine), tags: { A1: 1, F8: 2 } } });
    await elements(s);
    await s.lcd.locator("[data-db-export-table]").click();
    await s.hold();
    await s.lcd.locator("[data-db-confirm]").click();
    const edit = await group(s, "sci.range");
    for (const address of ["F8", "A1"]) {
      await s.lcd.locator("[data-field=range]").fill(address);
      await edit.locator("label:has([data-i18n='lab.color']) select").selectOption("3");
      await edit.locator("button[data-i18n='lab.color']").click();
    }
    const tags = { A1: 3, F8: 3 };
    assert.deepEqual((await sheetOf(s)).tags, tags);
    await s.release();
    await s.settle();
    assert.deepEqual((await sheetOf(s)).tags, tags);
    const history = s.page.locator("#historyList [data-entry-id]");
    await history.first().waitFor({ state: "attached" });
    const saved = await history.last().getAttribute("data-entry-id");
    await s.tab("cells");
    await tools(s, "Undo A1:D118");
    await s.settle();
    assert.deepEqual(await sheetOf(s), { cells: mine, tags, books: [], activeBook: "" });
    await s.cell("A1").click();
    await s.press("7 exe");
    await s.settle();
    // Publishing the latest entry can move the original card between two
    // browser calls. Replay the captured ID without carrying over a row index.
    await history.evaluateAll((rows, id) => {
      const row = rows.find(row => row.dataset.entryId === id);
      if (!row) throw Error("The sheet from before the transfer is missing");
      row.querySelector(".hcard-replay-btn").click();
    }, saved);
    await s.cell("A1").filter({ hasText: "10" }).waitFor();
    await s.settle();
    assert.deepEqual(await sheetOf(s), { cells: mine, tags, books: [], activeBook: "" });
    return s;
  },
  async rowinsert(open) {
    // Rows and columns move their formulas and lose nothing, so they don't ask.
    const cells = { A1: "1", A2: "2", A3: "3", B1: "=A2+$A$3", B2: "=2A2", B3: "=SUM(A1:A3)", D4: "=B$3+$B2" };
    const s = await open({ saved: { ...earlier(cells), tags: { A2: 3 } } });
    const before = await sheetOf(s), shown = await s.cells();
    await shift(s, "A2", "lcd.insert", "lab.row");
    assert.equal(await note(s).count(), 0);
    await s.settle();
    let now = await sheetOf(s);
    assert.deepEqual(now.cells, { A1: "1", A3: "2", A4: "3", B1: "=A3+$A$4", B3: "=2A3", B4: "=SUM(A1:A4)", D5: "=B$4+$B3" });
    assert.deepEqual(now.tags, { A3: 3 });
    await s.tab("cells");
    assert.equal((await s.cells()).D5, shown.D4);
    await tools(s, "Undo Insert A2:Z2");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    await shift(s, "A2", "lcd.insert", "sci.column");
    await s.settle();
    now = await sheetOf(s);
    assert.deepEqual(now.cells, { B1: "1", B2: "2", B3: "3", C1: "=B2+$B$3", C2: "=2B2", C3: "=SUM(B1:B3)", E4: "=C$3+$C2" });
    // Something typed in the moved sheet is safe. Undo ends, History has the sheet from before.
    await s.tab("cells");
    await s.cell("A1").click();
    await s.press("6 exe");
    await s.settle();
    assert.equal(await offered(s, "Undo"), false);
    await recall(s, await s.page.locator("#historyList [data-entry-id]").count() - 1);
    await s.cell("A2").filter({ hasText: "2" }).waitFor();
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async rowdelete(open) {
    // Deleting a row names what it holds and the formulas that read it.
    const cells = { A1: "1", A2: "2", A3: "3", B1: "=A2+$A$3", C3: "=2A3", D9: "=$A$2" };
    const s = await open({ saved: { ...earlier(cells), tags: { A2: 3 } } });
    const before = await sheetOf(s);
    await shift(s, "A2", "sci.delete", "lab.row");
    const text = await note(s).innerText();
    assert.match(text, /Delete\s+A2:Z2/);
    assert.match(text, /A2: 2 · B1: =A2\+\$A\$3 · D9: =\$A\$2/);
    assert.doesNotMatch(text, /C3/);
    for (const leave of ["back", "down"]) {
      await s.press(leave);
      assert.equal(await note(s).count(), 0);
      assert.deepEqual(await sheetOf(s), before);
      await shift(s, "A2", "sci.delete", "lab.row");
    }
    await s.press("exe");
    await s.settle();
    const now = await sheetOf(s);
    assert.deepEqual(now.cells, { A1: "1", A2: "3", B1: "=#REF!+$A$2", C2: "=2A2", D8: "=#REF!" });
    assert.deepEqual(now.tags, {});
    await tools(s, "Undo Delete A2:Z2");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    // An empty row above others has nothing to lose.
    await shift(s, "A5", "sci.delete", "lab.row");
    assert.equal(await note(s).count(), 0);
    await s.settle();
    assert.equal((await sheetOf(s)).cells.D8, "=$A$2");
    // A column, with the keys that type numbers in between.
    await shift(s, "A1", "sci.delete", "sci.column");
    assert.match(await note(s).innerText(), /Delete\s+A1:A999/);
    await s.press("4 5 exe");
    await s.settle();
    assert.equal(await note(s).count(), 0);
    assert.equal(Object.values((await sheetOf(s)).cells).includes("45"), true);
    assert.equal((await sheetOf(s)).cells.B1, "=A2+$A$3");
    return s;
  },
  async rowedge(open) {
    // A cell or a reference that would leave the sheet stops the step.
    const s = await open({ saved: earlier({ A1: "1", Z2: "2", B999: "3" }) });
    const before = await sheetOf(s);
    for (const axis of ["lab.row", "sci.column"]) {
      await shift(s, "A1", "lcd.insert", axis);
      assert.ok(await alertText(s));
      await s.settle();
      assert.deepEqual(await sheetOf(s), before);
      assert.equal(await offered(s, "Undo"), false);
    }
    return s;
  },
  async sorttags(open) {
    // Exact decimal order, stable ties, blank keys and a reversed selection.
    // Tags on blank cells move too. Columns outside the rectangle stay put.
    const cells = { D3: "9007199254740993", C4: "4", D5: "9007199254740993", D6: "9007199254740992", C7: "7", F8: "17" };
    const tags = { C3: 1, D3: 2, C4: 3, E6: 1, D5: 2, D7: 3, F8: 2, A1: 3 };
    const s = await open({ saved: { ...earlier(cells), tags } });
    const before = await sheetOf(s);
    await sort(s, "$E$7:C3", "D");
    await s.settle();
    const sorted = await sheetOf(s);
    assert.deepEqual(sorted.cells, { D3: cells.D6, D4: cells.D3, D5: cells.D5, C6: "4", C7: "7", F8: "17" });
    assert.deepEqual(sorted.tags, { C4: 1, D4: 2, C6: 3, E3: 1, D5: 2, D7: 3, F8: 2, A1: 3 });
    await s.tab("cells");
    await tools(s, "Undo Sort ascending");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async sortcolumns(open) {
    const cells = { A1: "9", B1: "-2", D1: "12", E1: "2", A2: "5" };
    const tags = { B1: 1, C1: 2, D1: 3, A2: 2 };
    const s = await open({ saved: { ...earlier(cells), tags } });
    const before = await sheetOf(s);
    await sort(s, "E1:B1", "B", "lab.sortDown");
    await s.settle();
    const sorted = await sheetOf(s);
    assert.deepEqual(sorted.cells, { A1: "9", B1: "12", C1: "2", D1: "-2", A2: "5" });
    assert.deepEqual(sorted.tags, { D1: 1, E1: 2, B1: 3, A2: 2 });
    await s.tab("cells");
    await tools(s, "Undo Sort descending");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async sortwide(open) {
    const cells = { A1: "2", A999: "1", Z999: "9" };
    const s = await open({ saved: { ...earlier(cells), tags: { Z999: 2, F500: 3 } } });
    await sort(s, "A1:Z999", "A");
    await s.settle();
    const sorted = await sheetOf(s);
    assert.deepEqual(sorted.cells, { A1: "1", A2: "2", Z1: "9" });
    assert.deepEqual(sorted.tags, { Z1: 2, F501: 3 });
    await s.load();
    await s.app();
    await s.settle();
    assert.deepEqual(await sheetOf(s), sorted);
    return s;
  },
  async sortpending(open) {
    const s = await open({ saved: earlier({ A1: "3", A2: "1", A3: "2" }) });
    await s.tab("formula");
    await s.source.fill("4");
    await s.hold();
    await sort(s, "A1:B3", "A");
    await s.tab("formula");
    await s.source.fill("77");
    await s.release();
    await s.settle();
    const draft = await s.document();
    assert.deepEqual(draft.cells, { A1: "1", A2: "2", A3: "4" });
    assert.equal(draft.fields.source, "77");
    assert.equal(await s.source.inputValue(), "77");
    await s.press("exe");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, { A1: "77", A2: "2", A3: "4" });
    return s;
  },
  async sortcancel(open) {
    // A newly stored value supersedes a sort whose answer is still on the way.
    const s = await open({ saved: earlier({ A1: "3", A2: "1", A3: "2" }) });
    await s.hold();
    await sort(s, "A1:B3", "A");
    await s.source.fill("55");
    await s.press("exe");
    await s.release();
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, { A1: "55", A2: "1", A3: "2" });
    return s;
  },
  async sortcolor(open) {
    const cells = { A1: "3", A2: "1", A3: "2", F8: "4" };
    const s = await open({ saved: { ...earlier(cells), tags: { A1: 1, F8: 2 } } });
    await s.hold();
    await sort(s, "A1:B3", "A");
    const edit = await group(s, "sci.range");
    for (const address of ["F8", "A2"]) {
      await s.lcd.locator("[data-field=range]").fill(address);
      await edit.locator("label:has([data-i18n='lab.color']) select").selectOption("3");
      await edit.locator("button[data-i18n='lab.color']").click();
    }
    await s.release();
    await s.settle();
    const sorted = await sheetOf(s);
    assert.equal(sorted.cells.A1, "1");
    assert.deepEqual(sorted.tags, { A3: 1, A1: 3, F8: 3 });
    await s.tab("cells");
    await tools(s, "Undo Sort ascending");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).tags, { A1: 1, A2: 3, F8: 3 });
    return s;
  },
  async sortpowers(open) {
    const s = await open({ saved: earlier({ A1: "=2D2", B1: "1", D2: "7", E2: "5" }) });
    await sort(s, "A1:B1", "A");
    await s.settle();
    assert.equal((await sheetOf(s)).cells.B1, "=2(E2)");
    await s.tab("cells");
    assert.equal((await s.cells()).B1, "10");
    return s;
  },
  async sortundo(open) {
    const cells = { A1: "3", A2: "1", A3: "2", B1: "=A1*10", B2: "=A2*10+$A$1", B3: "=2A3", D1: "=SUM(A1:A3)", D2: "=B1" };
    const s = await open({ saved: earlier(cells) });
    const before = await sheetOf(s);
    // Sorting loses nothing, so it doesn't ask.
    await sort(s, "A1:B3", "A");
    assert.equal(await note(s).count(), 0);
    await s.settle();
    const sorted = await sheetOf(s);
    assert.deepEqual([sorted.cells.A1, sorted.cells.A2, sorted.cells.A3], ["1", "2", "3"]);
    await s.tab("cells");
    assert.equal((await s.cells()).B2, "4");
    assert.equal((await s.cells()).B3, "30");
    await tools(s, "Undo Sort ascending");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    // Sorting again what is in order changes nothing and leaves no Undo.
    await sort(s, "A1:B3", "A");
    await s.settle();
    await sort(s, "A1:B3", "A");
    await s.settle();
    // A number typed since ends Undo, because the rows no longer match.
    await s.tab("cells");
    await s.cell("D4").click();
    await s.press("5 exe");
    await s.settle();
    assert.equal(await offered(s, "Undo"), false);
    await recall(s, await s.page.locator("#historyList [data-entry-id]").count() - 1);
    await s.cell("A1").filter({ hasText: "3" }).waitFor();
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    // A wrong column sorts nothing.
    await sort(s, "A1:B3", "D");
    await s.page.waitForFunction(() => [...document.querySelectorAll("#sciLcd [role=alert]")].some(node => node.textContent.trim()));
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async powers(open) {
    // =2D2 is twice D2. One column on, =2E2 would be 200.
    const s = await open({ saved: earlier({ A1: "=2D2", A2: "=1/2D2^2+$D2", D2: "7", E2: "5" }) });
    await tools(s, "Copy selection");
    await s.press("down exe right exe back");
    await s.settle();
    let now = await sheetOf(s);
    assert.equal(now.cells.B1, "=2(E2)");
    assert.equal(now.cells.B2, "=1/2(E2)^2+$D2");
    assert.equal((await s.cells()).B1, "10");
    // A new column moves D2 to E2. The results stay.
    const shown = await s.cells();
    assert.equal(shown.B2, "7.02"); // 7 + 1 / (2 × 5²)
    await shift(s, "C1", "lcd.insert", "sci.column");
    await s.settle();
    now = await sheetOf(s);
    assert.equal(now.cells.A1, "=2(E2)");
    assert.equal(now.cells.B1, "=2(F2)");
    await s.tab("cells");
    const moved = await s.cells();
    for (const address of ["A1", "A2", "B1", "B2"]) assert.equal(moved[address], shown[address], address);
    // Moving on or back stays right too, and a $ needs no brackets.
    await shift(s, "C1", "sci.delete", "sci.column");
    await s.settle();
    await s.tab("cells");
    assert.deepEqual(await s.cells(), shown);
    return s;
  },
  async csvtypes(open) {
    // W03. Import both text markers. A literal quote in a quoted CSV field
    // is written twice. Neither numeric-looking text nor =1+2 is a number.
    const s = await open();
    const quoted = '"""012""","""=1+2"""';
    await importCsv(s, "'0012,''tag,'=1+2,4,=SUM(A1:D1),TRUE," + quoted + ",=SUM(G1:H1)");
    await s.cell("E1").filter({ hasText: "4" }).waitFor();
    await s.settle();
    const before = await sheetOf(s);
    assert.deepEqual(before.cells, {
      A1: "'0012", B1: "''tag", C1: "'=1+2", D1: "4", E1: "=SUM(A1:D1)", F1: "TRUE",
      G1: '"012"', H1: '"=1+2"', I1: "=SUM(G1:H1)",
    });
    const shown = await s.cells();
    assert.deepEqual([shown.A1, shown.B1, shown.C1, shown.E1], ["0012", "'tag", "=1+2", "4"]);
    assert.deepEqual([shown.G1, shown.H1, shown.I1], ["012", "=1+2", "0"]);
    await s.tab("formula");
    await s.lcd.locator("[data-field=csvMode]").selectOption("formula");
    const download = s.page.waitForEvent("download");
    await button(s, "action.exportCsv").click();
    const { readFile } = await import("node:fs/promises");
    const csv = await readFile(await (await download).path(), "utf8");
    assert.equal(csv, "PCT-Worksheet,1,deg,formula\r\n''0012,'''tag,''=1+2,4,'=SUM(A1:D1),TRUE," + quoted + ",'=SUM(G1:H1)");
    // Reimport into a clean document so that none of the original values can mask a failure.
    await s.close();
    const t = await open();
    await importCsv(t, csv);
    await t.cell("E1").filter({ hasText: "4" }).waitFor();
    await t.settle();
    assert.deepEqual(await sheetOf(t), before);
    assert.deepEqual(await t.cells(), shown);
    return t;
  },
  async fillboundary(open) {
    // W04. The final target would point past row 999. No earlier destination can change.
    const cells = { A1: "=A2+$A2+A$2+$A$2", A2: "1", A999: "2", Y2: "3", Z2: "4", Y999: "5", Z999: "6" };
    const s = await open({ saved: { ...earlier(cells), tags: { Y998: 2, Z999: 3 } } });
    const before = await sheetOf(s);
    await s.cell("A1").click();
    await fillButton(s, "Y998:Z999");
    assert.match(await alertText(s), /A1:Z999/);
    assert.deepEqual(await sheetOf(s), before);
    await fillButton(s, "Y998:Z998");
    await s.settle();
    const filled = await sheetOf(s);
    assert.deepEqual(filled.cells, { ...cells, Y998: "=Y999+$A999+Y$2+$A$2", Z998: "=Z999+$A999+Z$2+$A$2" });
    assert.deepEqual(filled.tags, before.tags);
    await s.tab("formula");
    await place(s, "Y998");
    await s.tab("cells");
    assert.equal(await s.selected(), "Y998");
    assert.equal((await s.cells()).Y998, "11");
    assert.equal((await s.cells()).Z998, "13");
    await tools(s, "Undo Y998:Z998");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async filldraftlimit(open) {
    // A failure at the far corner must leave the formula on the entry line
    // and the previous committed cell, colors and saved copy untouched.
    const s = await open({ saved: shelf(plan, { tags: { A1: 2, Z998: 1 } }) });
    const before = await sheetOf(s);
    await s.cell("A1").click();
    await s.source.fill("=A2+$A2+A$2+$A$2");
    await fillButton(s, "Y998:Z999");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    assert.equal(await tabOf(s), "formula");
    assert.equal(await s.source.inputValue(), "=A2+$A2+A$2+$A$2");
    const { I18N_CATALOGS } = await import("../web/src/i18n-catalogs.js");
    for (const [code, catalog] of Object.entries(I18N_CATALOGS)) {
      await setLanguage(s, code);
      await fillButton(s, "Y998:Z999");
      const warning = await alertText(s);
      assert.match(warning, /A1:Z999/);
      assert.equal(warning, catalog["lcd.sheetAddressLimit"], code);
      const alert = s.lcd.locator("form > [role=alert]").filter({ hasText: "A1:Z999" });
      assert.ok(await alert.evaluate(node => {
        const frame = node.closest("#sciLcdViewport").getBoundingClientRect(), box = node.getBoundingClientRect();
        return box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1 && node.scrollWidth <= node.clientWidth + 1;
      }), code + " address warning must be readable in the LCD");
      assert.equal(await s.source.inputValue(), "=A2+$A2+A$2+$A$2");
    }
    await setLanguage(s, "en");
    for (const range of ["A0", "AA1", "B1:A1000"]) {
      await fillButton(s, range);
      assert.match(await alertText(s), /A1:Z999/);
    }
    // Syntax and area limits have different causes.
    for (const range of ["oops", "A1:Z999"]) {
      await fillButton(s, range);
      assert.equal(await alertText(s), I18N_CATALOGS.en["sci.invalid"]);
    }
    await place(s, "AA1");
    await s.press("exe");
    assert.equal(await alertText(s), I18N_CATALOGS.en["lcd.sheetAddressLimit"]);
    await place(s, "A1");
    await s.tab("cells");
    assert.doesNotMatch(await alertText(s), /A1:Z999/);
    await s.tab("formula");
    assert.equal(await s.source.inputValue(), "=A2+$A2+A$2+$A$2");
    assert.deepEqual(await sheetOf(s), before);
    // Repair the destination, without having to retype the formula.
    await fillButton(s, "Y998:Z998");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, {
      ...plan, A1: "=A2+$A2+A$2+$A$2", Y998: "=Y999+$A999+Y$2+$A$2", Z998: "=Z999+$A999+Z$2+$A$2",
    });
    return s;
  },
  async cuttwice(open) {
    // W08. A cut is consumed once. Cut again to move the same record twice.
    const cells = { A1: "5", B1: "=A1+$F$1", F1: "2", G1: "=A1+B1", H1: "=C2+D2", I1: "=E3+F3" };
    const s = await open({ saved: { ...earlier(cells), tags: { B1: 2 } } });
    await group(s, "sci.range");
    const cut = async range => {
      await s.lcd.locator("[data-field=range]").fill(range);
      await button(s, "sci.cut").click();
    };
    const paste = async address => {
      await place(s, address);
      await button(s, "sci.keyPaste").click();
      await s.settle();
    };
    await cut("A1:B1");
    const before = await sheetOf(s);
    await paste("Z999");
    assert.match(await alertText(s), /A1:Z999/);
    assert.deepEqual(await sheetOf(s), before);
    await paste("C2");
    const once = await sheetOf(s);
    assert.equal(once.cells.A1, undefined);
    assert.equal(once.cells.B1, undefined);
    assert.equal(once.cells.C2, "5");
    assert.equal(once.cells.D2, "=C2+$F$1");
    assert.deepEqual(once.tags, { D2: 2 });
    await s.tab("cells");
    const shown = await s.cells();
    assert.deepEqual([shown.G1, shown.H1, shown.I1], ["0", "12", "0"]);
    await group(s, "sci.range");
    await paste("E3");
    assert.ok(await alertText(s));
    assert.deepEqual(await sheetOf(s), once);
    await cut("C2:D2");
    await paste("E3");
    const twice = await sheetOf(s);
    assert.equal(twice.cells.C2, undefined);
    assert.equal(twice.cells.D2, undefined);
    assert.equal(twice.cells.E3, "5");
    assert.equal(twice.cells.F3, "=E3+$F$1");
    assert.deepEqual(twice.tags, { F3: 2 });
    await s.tab("cells");
    const after = await s.cells();
    assert.deepEqual([after.G1, after.H1, after.I1], ["0", "0", "12"]);
    await tools(s, "Undo E3:F3");
    await s.settle();
    assert.deepEqual(await sheetOf(s), once);
    return s;
  },
  async sequencecapacity(open) {
    // W09. Cross both 999-item batch boundaries, cancel and then fill all 2,048 cells.
    const s = await open({ saved: earlier({ A1: "7", H256: "9" }) });
    const before = await sheetOf(s);
    const preview = async () => {
      await group(s, "sci.range");
      await sequence(s, "A1:H256", ["x", "x", "1", "1", "2048"]);
      await s.lcd.locator("dialog [data-i18n='lcd.fill']").click();
      await note(s).waitFor();
      assert.match(await note(s).innerText(), /A1: 7 · H256: 9/);
      assert.deepEqual(await sheetOf(s), before);
    };
    await preview();
    await s.press("back");
    assert.deepEqual(await sheetOf(s), before);
    await preview();
    await s.press("exe");
    await s.settle();
    const filled = await sheetOf(s);
    assert.equal(Object.keys(filled.cells).length, 2048);
    for (let i = 0; i < 2048; i++)
      assert.equal(filled.cells[String.fromCharCode(65 + i % 8) + (1 + Math.floor(i / 8))], String(i + 1));
    await tools(s, "Undo A1:H256");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async booksaveedit(open) {
    // W11. Save As and Replace must include the active formula even before EXE.
    const s = await open({ saved: shelf(plan) });
    await s.cell("A2").click();
    await s.source.fill("=A1+5");
    await library(s, "db.save", "Copy");
    await s.settle();
    const copy = { ...plan, A2: "=A1+5" };
    const saved = await sheetOf(s);
    assert.deepEqual(saved.books.at(-1), book("Copy", copy));
    assert.deepEqual(saved.cells, copy);
    assert.equal(saved.activeBook, "Copy");
    await s.tab("formula");
    await s.source.fill("=A1+6");
    await library(s, "sci.replaceWorkbook", "Copy");
    await s.settle();
    const replaced = { ...plan, A2: "=A1+6" };
    assert.deepEqual((await sheetOf(s)).books.at(-1), book("Copy", replaced));
    await library(s, "sci.open", "Plan");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, plan);
    await library(s, "sci.open", "Copy");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, replaced);
    await s.tab("cells");
    assert.equal((await s.cells()).A2, "16");
    // Save the committed value, not an expression that might evaluate
    // differently when the book is next opened.
    await s.cell("A2").click();
    await s.source.fill("10+10");
    await s.hold();
    await library(s, "db.save", "Constant");
    assert.equal((await sheetOf(s)).books.length, 3);
    await s.release();
    await s.settle();
    assert.deepEqual((await sheetOf(s)).books.at(-1), book("Constant", { ...plan, A2: "20" }));
    const before = await sheetOf(s);
    // The engine can reject the sheet after a valid-looking entry.
    await s.tab("formula");
    await s.source.fill("=SUM(B1:Z999)+SUM(B1:Z999)");
    await library(s, "sci.replaceWorkbook", "Constant");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    assert.equal(await s.source.inputValue(), "=SUM(B1:Z999)+SUM(B1:Z999)");
    return s;
  },
  async bookrename(open) {
    // Renaming the saved copy must never overwrite it with the live cells.
    const s = await open({ saved: shelf({ ...plan, A2: "99" }, {
      tags: { A2: 3 }, books: [book("Plan", plan, { B1: 1 }), book("Other", other)],
    }) });
    const before = await sheetOf(s);
    for (const bad of ["", "   ", " Plan ", "Other", "x".repeat(65)]) {
      await manage(s, "Plan", bad);
      assert.match(await alertText(s), /unused name/);
      assert.equal(await note(s).count(), 0);
      assert.deepEqual(await sheetOf(s), before);
    }
    const odd = "تقرير <b>1</b> & “2” 📊";
    await manage(s, "Plan", "  " + odd + "  ");
    assert.deepEqual(await note(s).locator(".sheet-book-names bdi").allTextContents(), ["Plan", odd]);
    assert.equal(await note(s).locator("b").count(), 0);
    await s.press("back");
    assert.deepEqual(await sheetOf(s), before);
    await manage(s, "Plan", odd);
    await s.press("exe");
    const renamed = { ...before, activeBook: odd, books: [{ ...before.books[0], name: odd }, before.books[1]] };
    assert.deepEqual(await sheetOf(s), renamed);
    await tools(s, "Undo Rename workbook");
    assert.deepEqual(await sheetOf(s), before);
    await manage(s, "Other", "__proto__");
    await s.press("exe");
    assert.deepEqual(await sheetOf(s), { ...before, books: [before.books[0], book("__proto__", other)] });
    await tools(s, "Undo Rename workbook");
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async bookdelete(open) {
    const s = await open({ saved: shelf(plan, {
      books: [book("Plan", plan, { B1: 2 }), book("Other", other), book("Empty", {})],
    }) });
    const before = await sheetOf(s);
    // Empty and inactive books still need confirmation.
    await manage(s, "Empty");
    assert.match(await note(s).innerText(), /Delete this saved workbook[\s\S]*Empty/);
    await s.press("back");
    assert.deepEqual(await sheetOf(s), before);
    await manage(s, "Other");
    await s.press("exe");
    assert.deepEqual(await sheetOf(s), { ...before, books: [before.books[0], before.books[2]] });
    await tools(s, "Undo Delete workbook");
    assert.deepEqual(await sheetOf(s), before);
    // The active book can be removed without losing an unfinished formula.
    await s.cell("A2").click();
    await s.source.fill("=A1+7");
    await manage(s, "Plan");
    await s.press("exe");
    assert.equal(await s.source.inputValue(), "=A1+7");
    assert.deepEqual(await sheetOf(s), { ...before, books: before.books.slice(1), activeBook: "" });
    await s.press("exe");
    await s.settle();
    await tools(s, "Undo Delete workbook");
    assert.deepEqual(await sheetOf(s), { ...before, cells: { ...plan, A2: "=A1+7" } });
    assert.equal((await s.cells()).A2, "17");
    return s;
  },
  async bookcollision(open) {
    const books = Array.from({ length: 32 }, (_, i) => book(i ? "Book" + i : "Plan", { A1: String(i) }));
    const s = await open({ saved: shelf(plan, { books }) });
    // At capacity rename uses an existing slot. Undo cannot take a 33rd slot.
    await manage(s, "Book31", "Last");
    await s.press("exe");
    const full = (await sheetOf(s)).books;
    assert.deepEqual(full, [...books.slice(0, -1), book("Last", { A1: "31" })]);
    await manage(s, "Last");
    await s.press("exe");
    await library(s, "db.save", "New");
    await s.tab("cells");
    assert.equal(await offered(s, "Undo Delete workbook"), false);
    assert.deepEqual((await sheetOf(s)).books, [...books.slice(0, -1), book("New", plan)]);
    // Reusing a deleted name also blocks stale Undo, even with a free slot.
    await manage(s, "Book30");
    await s.press("exe");
    await manage(s, "Book29");
    await s.press("exe");
    await library(s, "db.save", "Book29");
    await s.tab("cells");
    assert.equal(await offered(s, "Undo Delete workbook"), false);
    await manage(s, "Book28", "Last");
    await s.press("exe");
    await library(s, "db.save", "Book28");
    await s.tab("cells");
    assert.equal(await offered(s, "Undo Rename workbook"), false);
    assert.deepEqual((await sheetOf(s)).books, [
      ...books.slice(0, 28), book("Last", { A1: "28" }), book("New", plan), book("Book29", plan), book("Book28", plan),
    ]);
    return s;
  },
  async bookrecall(open) {
    const s = await open({ saved: shelf(plan) });
    await s.press("1 1 exe");
    await s.settle();
    await s.press("2 2 exe");
    await s.settle();
    await manage(s, "Plan", "Current");
    await s.press("exe");
    await manage(s, "Other");
    await s.press("exe");
    const latest = await sheetOf(s);
    assert.deepEqual(latest.books, [book("Current", plan)]);
    assert.equal(latest.activeBook, "Current");
    await s.load();
    await s.app();
    await s.settle();
    assert.deepEqual(await sheetOf(s), latest);
    // History brings back the cells without recreating former names.
    await recall(s, 1);
    await s.tab("cells");
    await s.cell("A2").filter({ hasText: "20" }).waitFor();
    await s.settle();
    assert.deepEqual(await sheetOf(s), { ...latest, cells: { ...plan, A1: "11" }, activeBook: "" });
    assert.equal((await s.document()).fields.bookName, "");
    await tools(s, "Undo History");
    await s.settle();
    assert.deepEqual(await sheetOf(s), latest);
    await manage(s, "Current");
    await s.press("exe");
    const details = await group(s, "sci.workbook");
    assert.equal(await details.locator("option").count(), 0);
    for (const key of ["sci.renameWorkbook", "sci.deleteWorkbook"]) assert.ok(await button(s, key).isDisabled());
    return s;
  },
  async bookpending(open) {
    const s = await open({ saved: shelf(plan) });
    await s.hold();
    await s.press("1 1 exe");
    await manage(s, "Plan", "Revised");
    assert.equal(await note(s).count(), 0);
    await s.release();
    await note(s).waitFor();
    await s.press("exe");
    const updated = await sheetOf(s);
    assert.equal(updated.cells.A1, "11");
    assert.deepEqual(updated.books, [book("Revised", plan), book("Other", other)]);
    await s.hold();
    await s.press("2 2 exe");
    await manage(s, "Other");
    await s.tab("cells");
    await s.release();
    await s.settle();
    // A late answer cannot bring up an old confirmation over a different tab.
    assert.equal(await note(s).count(), 0);
    assert.deepEqual(await sheetOf(s), { ...updated, cells: { ...updated.cells, A2: "22" } });
    // Saving too soon must not capture the old grid or interrupt the sort.
    await s.cell("A1").click();
    await s.source.fill("33");
    await s.hold();
    await sort(s, "A1:A2", "A");
    await library(s, "db.save", "Sorted");
    assert.match(await alertText(s), /finish updating/);
    await manage(s, "Other");
    assert.match(await alertText(s), /finish updating/);
    await s.release();
    await s.settle();
    assert.deepEqual(await sheetOf(s), { ...updated, cells: { ...plan, A1: "22", A2: "33" } });
    return s;
  },
  async booklocales(open) {
    const { I18N_CATALOGS } = await import("../web/src/i18n-catalogs.js");
    const oldName = "x".repeat(63) + "A", name = "x".repeat(63) + "B";
    const s = await open({ phone: true, saved: shelf(plan, { books: [book("Plan", plan), book(oldName, other)] }) });
    const before = await sheetOf(s);
    for (const [code, catalog] of Object.entries(I18N_CATALOGS)) {
      await setLanguage(s, code);
      for (const [key, newName] of [["sci.renameWorkbook", name], ["sci.deleteWorkbook", undefined]]) {
        await group(s, "sci.workbook");
        assert.equal(await button(s, key).textContent(), catalog[key]);
        await manage(s, oldName, newName);
        assert.ok((await note(s).textContent()).includes(catalog[key + "Prompt"]), code + " " + key);
        // Both names agree through character 63. The only difference must still be readable.
        assert.deepEqual(await note(s).locator(".sheet-book-names bdi").allTextContents(), newName ? [oldName, name] : [oldName]);
        const box = await note(s).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= 390.5, code + " " + key);
        await note(s).locator("button").last().tap();
        assert.equal(await note(s).count(), 0);
      }
    }
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
  async bookrestore(open) {
    // W11. Start from a new profile and transfer the actual project download.
    const s = await open();
    await library(s, "sci.newWorkbook", "Original");
    await s.settle();
    await s.tab("cells");
    await s.press("7 exe");
    await s.settle();
    await library(s, "sci.replaceWorkbook", "Original");
    await library(s, "db.save", "Copy");
    await s.source.fill("=A1*3");
    await library(s, "sci.replaceWorkbook", "Copy");
    await s.settle();
    const before = await sheetOf(s);
    assert.deepEqual(before.books, [book("Original", { A1: "7" }), book("Copy", { A1: "7", A2: "=A1*3" })]);
    const download = s.page.waitForEvent("download");
    await s.page.locator("#exportJsonBtn").evaluate(button => button.click());
    const { readFile } = await import("node:fs/promises");
    const buffer = await readFile(await (await download).path());
    await s.close();
    const t = await open();
    assert.deepEqual((await sheetOf(t)).books, []);
    await t.page.locator("#importFileInput").setInputFiles({ name: "books.json", mimeType: "application/json", buffer });
    await t.page.waitForFunction(() => {
      const status = document.querySelector("#historyImportStatus");
      return status.textContent && !status.classList.contains("hidden");
    });
    const status = t.page.locator("#historyImportStatus");
    assert.equal(await status.evaluate(node => node.classList.contains("is-error")), false, await status.textContent());
    await t.app();
    await t.settle();
    assert.deepEqual(await sheetOf(t), before);
    await library(t, "sci.open", "Original");
    await t.settle();
    assert.deepEqual((await sheetOf(t)).cells, { A1: "7" });
    await library(t, "sci.open", "Copy");
    await t.settle();
    await t.tab("cells");
    assert.deepEqual(await t.cells(), { A1: "7", A2: "21" });
    return t;
  },
  async colorlabels(open) {
    // W12. A value, an error and an empty cell can all carry a highlight.
    const cells = { A1: "10", A2: "=1/0", B1: "=A1*2" };
    const s = await open({ saved: { ...earlier(cells), tags: { A1: 1, A2: 2, A3: 3 } } });
    const pane = s.page.locator("#sciWbSolverPane");
    const marks = scope => scope.locator(".lcd-data td[data-stat-color]").evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return { tag: node.dataset.statColor, text: node.textContent, label: node.getAttribute("aria-label"), title: node.title,
        pattern: style.borderInlineStartStyle, width: parseFloat(style.borderInlineStartWidth) };
    }));
    const check = async () => {
      const lcd = await marks(s.lcd), copy = await marks(pane);
      for (const list of [lcd, copy]) {
        assert.deepEqual(list.map(item => item.pattern), ["solid", "dashed", "double"]);
        assert.ok(list.every(item => item.width >= 3 && item.label === item.title && item.label.endsWith("Highlight " + item.tag)));
        assert.equal(list[0].label, "A1 · 10 · Highlight 1");
        assert.match(list[1].label, /^A2 · The divisor is zero\..+ · Highlight 2$/);
        assert.equal(list[2].label, "A3 · Highlight 3");
      }
      assert.deepEqual(lcd.map(item => item.label), copy.map(item => item.label));
    };
    await check();
    if (s.page.context().browser().browserType().name() === "chromium") {
      await s.page.emulateMedia({ forcedColors: "active" });
      assert.ok(await s.page.evaluate(() => matchMedia("(forced-colors: active)").matches));
      await check();
      await s.page.emulateMedia({ forcedColors: "none" });
    }
    const edit = await group(s, "sci.range");
    const apply = async value => {
      await s.lcd.locator("[data-field=range]").fill("A2");
      await edit.locator("label:has([data-i18n='lab.color']) select").selectOption(value);
      await edit.locator("button[data-i18n='lab.color']").click();
    };
    // The companion updates without a tab change. Clearing the color keeps the error.
    await apply("3");
    assert.match((await marks(pane))[1].label, / · Highlight 3$/);
    await apply("0");
    assert.deepEqual((await marks(pane)).map(item => item.tag), ["1", "3"]);
    await s.tab("cells");
    const message = await s.cell("A2").getAttribute("aria-label");
    assert.match(message, /^A2 · The divisor is zero\./);
    assert.doesNotMatch(message, /Highlight/);
    await group(s, "sci.range");
    await apply("2");
    await s.tab("cells");
    const { I18N_CATALOGS } = await import("../web/src/i18n-catalogs.js");
    for (const [code, catalog] of Object.entries(I18N_CATALOGS)) {
      await setLanguage(s, code);
      for (const scope of [s.lcd, pane]) {
        const labels = await marks(scope);
        assert.deepEqual(labels.map(item => item.label), [
          "A1 · " + labels[0].text + " · " + catalog["sci.colorOne"],
          "A2 · " + catalog["lcd.sheetZeroHelp"] + " · " + catalog["sci.colorTwo"],
          "A3 · " + catalog["sci.colorThree"],
        ], code);
      }
    }
    assert.deepEqual(await sheetOf(s), { cells, tags: { A1: 1, A2: 2, A3: 3 }, books: [], activeBook: "" });
    return s;
  },
  async colorthemes(open) {
    // W12. Value, source and color survive a theme change, reload and named reopen.
    const s = await open({ saved: { ...earlier(plan), tags: { A1: 2 } } });
    await s.press("7 exe");
    await s.settle();
    const cells = { ...plan, A1: "7" }, tags = { A1: 2 };
    await library(s, "db.save", "Colored");
    await s.tab("cells");
    const check = async (otherBooks = []) => {
      const now = await sheetOf(s);
      assert.deepEqual(now.cells, cells);
      assert.deepEqual(now.tags, tags);
      assert.deepEqual(now.books, [book("Colored", cells, tags), ...otherBooks]);
      assert.match(await s.cell("A1").getAttribute("class"), /sheet-highlight-2/);
      assert.equal((await s.cells()).A1, "7");
      assert.equal((await s.cells()).B1, "14");
    };
    for (const theme of ["daylight", "retro", "terminal"]) {
      await s.page.locator("#settingsBtn").click();
      await s.page.locator("[data-settings-target=appearance]").click();
      await s.page.locator('[data-theme-choice="' + theme + '"]').click();
      await s.page.locator('html[data-theme="' + theme + '"]').waitFor();
      await s.page.keyboard.press("Escape");
      await s.page.locator("#settingsModal").waitFor({ state: "hidden" });
      await check();
    }
    await s.load();
    await s.app();
    await s.settle();
    await library(s, "sci.newWorkbook", "Empty");
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, {});
    await library(s, "sci.open", "Colored");
    await s.settle();
    await s.tab("cells");
    await check([book("Empty", {})]);
    return s;
  },
  async weightedlists(open) {
    // W14. Repeat the middle point twice. The mean point is (2, 2.5)
    // and the two outside points set the slope to (5 - 1) / (3 - 1).
    const s = await open({ saved: earlier(measurements) });
    const g = await exportMeasurements(s);
    await g.tab("models");
    for (const [key, val] of Object.entries({ model: "linearABx", x: 1, y: 2, freq: 3 })) await g.edit(key, val);
    await g.run();
    const number = text => Number(text.replaceAll("−", "-"));
    for (const scope of [g.lcd, g.pane]) {
      const a = number(await scope.locator("[data-stat-result=coefficient0]").innerText());
      const b = number(await scope.locator("[data-stat-result=coefficient1]").innerText());
      const rows = await scope.locator("table[data-stat-table=fit] tbody tr")
        .evaluateAll(rows => rows.map(row => [...row.cells].map(c => c.textContent)));
      assert.deepEqual([a, b], [-1.5, 2]);
      assert.deepEqual(rows.map(row => row.map(number)), [[1, 0.5, 0.5], [2, 2.5, -0.5], [3, 4.5, 0.5]]);
    }
    const formula = await g.pane.locator(".stat-stored-expression").textContent();
    await g.edit("functionSlot", 6);
    await g.action("saveFunction").click();
    await g.edit("residualList", 26);
    await g.action("saveResiduals").click();
    await g.tab("lists");
    await g.edit("list", 26);
    await g.reveal(g.field("batch"));
    assert.deepEqual((await g.field("batch").inputValue()).split(",").map(number), [0.5, -0.5, 0.5]);
    await s.press("home");
    await s.page.locator("#sciHomeGrid [data-app=graph]").click();
    for (let i = 0; i < 4 && await tabOf(s) !== "functions"; i++) await s.press("next");
    assert.equal(await s.lcd.locator("[data-graph-field=y5]").inputValue(), formula);
    await s.app();
    await s.tab("cells");
    await s.settle();
    assert.deepEqual((await s.document()).cells, measurements);
    return s;
  },
  async chartlists(open) {
    // W15. Spreadsheet has a range plot. The other charts are in Statistics.
    const s = await open({ saved: earlier(measurements) });
    for (const range of ["A1:A3", "A1:B3"]) {
      await s.tab("formula");
      await s.lcd.locator("[data-field=chartRange]").fill(range);
      await s.tab("chart");
      assert.equal(await s.lcd.locator(".worksheet-chart[role=img]").getAttribute("aria-label"), range);
      await s.press("prev");
    }
    const g = await exportMeasurements(s);
    await g.tab("chart");
    const read = scope => scope.locator(".stat-result").evaluate(root => {
      const chart = root.querySelector("svg.stat-plot");
      return {
        kind: chart.dataset.statPlot, title: chart.querySelector("title").textContent, label: chart.getAttribute("aria-label"),
        tables: [...root.querySelectorAll("table[data-stat-table]")].map(table => ({
          name: table.dataset.statTable,
          headers: [...table.tHead.rows[0].cells].map(cell => cell.textContent),
          rows: [...table.tBodies[0].rows].map(row => [...row.cells].map(cell => cell.textContent)),
        })),
      };
    });
    for (const kind of ["scatter", "box", "histogram", "brokenLine", "pie", "bar", "qq", "density"]) {
      await g.edit("graph-kind", kind);
      await g.edit("graph-x", 1);
      const hasFrequency = Boolean(await g.field("graph-freq").count());
      assert.equal(hasFrequency, !["pie", "bar", "qq"].includes(kind), kind);
      for (const frequency of hasFrequency ? [0, 3] : [null]) {
        if (hasFrequency) await g.edit("graph-freq", frequency);
        const binned = ["histogram", "brokenLine"].includes(kind);
        if (binned) {
          await g.edit("start", 1);
          await g.edit("width", 1);
        }
        await g.run();
        const chart = await read(g.lcd);
        assert.deepEqual(chart, await read(g.pane));
        assert.equal(chart.kind, kind);
        assert.ok(chart.label && chart.title === chart.label);
        assert.ok(chart.tables.some(t => t.headers.length && t.rows.length));
        if (binned) assert.deepEqual(chart.tables.find(t => t.name === "bins").rows.map(row => Number(row[2])),
          frequency === 3 ? [1, 2, 1] : [1, 1, 1]);
      }
    }
    return s;
  },
  async phonebooks(open) {
    // The same question by touch on a phone.
    const s = await open({ phone: true, saved: shelf({ ...plan, A2: "21" }) });
    const before = await sheetOf(s);
    await library(s, "sci.open", "Other");
    const box = await note(s).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390.5);
    await note(s).locator("button").nth(1).tap();
    assert.deepEqual(await sheetOf(s), before);
    await library(s, "sci.open", "Other");
    await note(s).locator("button").first().tap();
    await s.settle();
    assert.deepEqual((await sheetOf(s)).cells, other);
    await tools(s, "Undo Open");
    await s.settle();
    assert.deepEqual(await sheetOf(s), before);
    return s;
  },
};

export const verifySheetTools = (browser, server, names) => verifySheetEntry(browser, server, names, sheetToolsCases);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser(), args: ["--mute-audio"] } : {});
  try {
    await verifySheetTools(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}

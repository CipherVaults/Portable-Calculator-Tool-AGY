// Copy, paste and fill Spreadsheet cells from the TOOLS key. The arrows or a
// tap choose the cells. Filled cells are named before anything replaces them.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { earlier, openSheet, verifySheetEntry } from "./sheet-entry-qa.mjs";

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
    assert.ok((await note(s).locator("[role=alert]").innerText()).trim());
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
    // Rows that move take the addresses with them, so Undo is no longer offered.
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
    assert.equal(await offered(s, "Undo"), false);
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
      await s.page.evaluate(code => {
        const menu = document.getElementById("settingsLangSelect");
        menu.value = code;
        menu.dispatchEvent(new Event("change", { bubbles: true }));
      }, code);
      await s.page.waitForFunction(code => document.documentElement.lang === code, code);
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
};

export const verifySheetTools = (browser, server, names) => verifySheetEntry(browser, server, names, sheetToolsCases);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() } : {});
  try {
    await verifySheetTools(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}

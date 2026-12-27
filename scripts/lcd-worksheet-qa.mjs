#!/usr/bin/env node
// Run after build-web. Pass browser names to include the optional Playwright engines.
// Each test gets a new origin store in a private browser context.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { runBrowserGroups } from "./browser-groups.mjs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";
import { startStaticServer } from "./serve-web.mjs";

const line = kind => '[data-lcd-line="' + kind + '"]';
const row = n => '[data-lcd-row="' + n + '"]';
const selected = "[data-lcd-selected]";
const cursor = "[data-lcd-cursor]";

async function insideLCD(node, label) {
  const geometry = await node.evaluate(el => {
    const a = el.getBoundingClientRect(), v = el.closest(".lcd-content").getBoundingClientRect();
    return { width: a.width, height: a.height, top: a.top - v.top, bottom: v.bottom - a.bottom,
      left: a.left - v.left, right: v.right - a.right };
  });
  const { width, height, top, bottom, left, right } = geometry;
  assert(width > 0 && height > 0 && Math.min(top, bottom, left, right) >= -1.5,
    label + " outside the LCD " + JSON.stringify(geometry));
}

async function checkSheet(sheet, expected) {
  const layout = await sheet.evaluate(root => {
    const viewport = root.closest(".lcd-content");
    const rows = Array.from(root.querySelectorAll("[data-lcd-row]"));
    const clips = [document.documentElement, viewport, root, ...rows].filter(node =>
      node.scrollWidth > node.clientWidth + 1).map(node => [node.id || node.className, node.clientWidth, node.scrollWidth]);
    const pairs = rows.map(pair => {
      const [source, answer] = pair.querySelectorAll("[data-lcd-line]");
      const a = source?.getBoundingClientRect(), b = answer?.getBoundingClientRect();
      const inOrder = a?.height > 0 && b?.height > 0 && b.top >= a.bottom - 1 &&
        source.dataset.lcdLine === "source" && answer.dataset.lcdLine === "answer";
      const ltr = inOrder && [source, answer].every(el => getComputedStyle(el).direction === "ltr");
      return [Number(pair.dataset.lcdRow), inOrder, ltr];
    });
    return { clips, pairs };
  });
  assert.deepEqual(layout.clips, [], "Horizontal overflow");
  assert.deepEqual(layout.pairs, expected.map(n => [n, true, true]), "Chronological left-to-right expression and answer pairs");
  assert.doesNotMatch(await sheet.innerText(), /\{\{|\b(?:sci|lcd)\.|undefined|\[object Object\]/);
  await insideLCD(sheet.locator(cursor), "New line");
}

function controls(page, phone) {
  const expr = page.locator("#sciExprInput");
  const sheet = page.locator("#sciWorksheet");
  const tap = async (...keys) => {
    for (const key of keys) {
      const button = page.locator('[data-key-id="' + key + '"]');
      if (phone) await button.tap();
      else await button.click();
    }
  };
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
  const caret = () => expr.evaluate(input => [input.value, input.selectionStart, input.selectionEnd]);
  // Repeated equal answers must wait for the new saved pair. A matching
  // display alone may still belong to the previous calculation.
  const committed = async (count, source) => {
    await page.waitForFunction(([n, value]) => {
      const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true" ||
        (document.documentElement.dataset.sessionState === "saved" && d?.calculator.evaluated &&
        d.worksheet.length === n && d.worksheet.at(-1)?.source === value);
    }, [count, source]);
    assert.notEqual(await expr.getAttribute("aria-invalid"), "true", source + " " + await page.locator("#sciError").innerText());
    return state();
  };
  const submit = async (source, count) => {
    await expr.fill(source);
    await tap("exe");
    return committed(count, source);
  };
  const expectSelected = async (n, kind) => {
    assert.equal(await sheet.locator(selected).count(), 1, "One line selected");
    await insideLCD(sheet.locator(row(n) + " " + line(kind) + selected), "Row " + n + " " + kind);
  };
  return { page, phone, expr, sheet, tap, state, caret, committed, submit, expectSelected };
}

async function simple({ sheet, tap, committed, expr, caret, expectSelected, digits }) {
  await tap("3", "exe");
  await committed(1, "3");
  await tap("times", "3", "exe");
  await committed(2, "Ans*3");
  await tap("6", "2", "minus", "1", "4", "5", "decimal", "5", "exe");
  const saved = await committed(3, "62-145.5");
  assert.deepEqual(saved.worksheet.map(r => r.value), ["3", "9", "-83.5"]);
  await checkSheet(sheet, [1, 2, 3]);
  const decimal = sheet.locator(row(3) + " " + line("answer"));
  assert.equal((await decimal.innerText()).replace("−", "-"), digits === "latin" ? "-83.5" : "-٨٣.٥");
  const first = sheet.locator(row(1));
  const second = sheet.locator(row(2));
  assert.equal((await first.locator(line("source")).innerText()).trim(), digits === "latin" ? "3" : "٣");
  assert.equal((await second.locator(line("answer")).innerText()).trim(), digits === "latin" ? "9" : "٩");
  await tap("up");
  await expectSelected(3, "answer");
  await tap("up");
  await expectSelected(3, "source");
  await tap("down", "down");
  assert.equal(await sheet.locator(selected).count(), 0);
  await insideLCD(sheet.locator(cursor), "Restored input");
  await expr.fill("7+8");
  await tap("left");
  const draft = await caret();
  assert.deepEqual(draft, ["7+8", 2, 2]);
  await tap("up", "up", "up");
  await expectSelected(2, "answer");
  await tap("down", "down", "down");
  assert.deepEqual(await caret(), draft, "Browsing must preserve the unfinished input and its caret");
  await insideLCD(expr, "Draft");
  await tap("ac");
  assert.equal(await expr.inputValue(), "");
  assert.equal(await sheet.locator("[data-lcd-row]").count(), 3, "AC erased previous work");
}

async function fractionSlots({ sheet, tap, committed, submit, expectSelected, caret }) {
  await submit("2+1", 1);
  await tap("fraction", "1", "down", "5", "up");
  assert.deepEqual(await caret(), ["((1)/(5))", 2, 3]);
  assert.equal(await sheet.locator(selected).count(), 0);
  await tap("down");
  assert.deepEqual(await caret(), ["((1)/(5))", 6, 7]);
  await tap("exe");
  const saved = await committed(2, "((1)/(5))");
  assert.equal(saved.worksheet[1].value, "0.2");
  await checkSheet(sheet, [1, 2]);
  await tap("up");
  await expectSelected(2, "answer");
  await tap("up");
  await expectSelected(2, "source");
  await tap("back");
  assert.equal(await sheet.locator(selected).count(), 0);
}

async function keyboardReplay({ page, expr, sheet, submit, committed, expectSelected, caret, state }) {
  await submit("3", 1);
  await submit("Ans*3", 2);
  await submit("Ans+1", 3);
  await expr.focus();
  for (let n = 3; n >= 1; n--) {
    await page.keyboard.press("ArrowUp");
    await expectSelected(n, "answer");
    await page.keyboard.press("ArrowUp");
    await expectSelected(n, "source");
  }
  await page.keyboard.press("ArrowLeft");
  assert.deepEqual(await caret(), ["3", 1, 1]);
  await page.keyboard.press("Backspace");
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  const corrected = await committed(3, "Ans+1");
  assert.deepEqual(corrected.worksheet.map(r => [r.source, r.prior, r.value]),
    [["5", "0", "5"], ["Ans*3", "5", "15"], ["Ans+1", "15", "16"]]);
  assert.equal(corrected.calculator.ans, "16");
  assert.equal(await expr.inputValue(), "Ans+1");
  await checkSheet(sheet, [1, 2, 3]);
  assert.equal(await sheet.locator(row(2) + " " + line("answer")).innerText(), "15");
  assert.equal(await sheet.locator(row(3) + " " + line("answer")).innerText(), "16");
  await expr.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await caret(), ["Ans*3", 0, 0]);
  await expr.fill("1/0");
  await expr.press("Enter");
  await page.waitForSelector('#sciExprInput[aria-invalid="true"]');
  await page.waitForSelector('html[data-session-state="saved"]');
  const rejected = await state();
  assert.deepEqual(rejected.worksheet, corrected.worksheet);
  assert.equal(rejected.calculator.ans, "16");
  assert.equal(await expr.inputValue(), "1/0");
}

// Calculate stopping distance in metres from speed in km/h, reaction time
// and deceleration. An in-place edit must replay all dependent registers.
async function variableReplay({ page, expr, sheet, tap, submit, committed, expectSelected, state, caret }) {
  const sources = ["120.0→O", "1.00→T", "7.00→D", "O/3.6→V", "(V^2)/(2D)→B", "V*T→F", "B+F"];
  let original;
  for (const [i, source] of sources.entries()) original = await submit(source, i + 1);
  const close = (actual, expected) => assert(Math.abs(Number(actual) - expected) < 1e-12, actual + " ≠ " + expected);
  close(original.calculator.ans, 7100 / 63);
  assert.equal(original.symbols.O, "120");
  assert.equal(original.exacts.Ans, "7100/63");
  assert.deepEqual(original.worksheet.slice(3).map(r => r.exact), ["100/3", "5000/63", "100/3", "7100/63"]);
  const answer = sheet.locator("#sciDisplay");
  const more = sheet.locator("#sciMoreDigits");
  assert.equal(await answer.getAttribute("aria-label"), "≈ 112.6984127");
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  const before = await page.evaluate(() => window.scrollY);
  for (let n = 7; n >= 1; --n) {
    await tap("up", "up");
    await expectSelected(n, "source");
  }
  assert.equal(await page.evaluate(() => window.scrollY), before);
  await tap("left", "left", "left", "left", "left");
  assert.deepEqual(await caret(), ["120.0→O", 3, 3]);
  await tap("delete", "delete", "delete", "6", "0");
  assert.equal(await expr.inputValue(), "60.0→O");
  await tap("exe");
  const corrected = await committed(7, "B+F");
  assert.deepEqual(corrected.worksheet.map(r => r.source), ["60.0→O", ...sources.slice(1)]);
  const values = [60, 1, 7, 50 / 3, 1250 / 63, 50 / 3, 2300 / 63];
  for (const [i, key] of Array.from("OTDVBF").entries()) close(corrected.symbols[key], values[i]);
  for (const [i, r] of corrected.worksheet.entries()) close(r.value, values[i]);
  close(corrected.calculator.ans, 2300 / 63);
  assert.equal(corrected.exacts.Ans, "2300/63");
  assert.deepEqual(corrected.worksheet.slice(3).map(r => r.exact), ["50/3", "1250/63", "50/3", "2300/63"]);
  assert.equal(await expr.inputValue(), "B+F");
  await checkSheet(sheet, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(await answer.getAttribute("aria-label"), "≈ 36.50793651");
  assert.equal(await sheet.locator(row(6) + " " + line("answer")).innerText(), "≈ 16.66666667");
  await insideLCD(more, "More digits");
  await more.tap();
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  assert.equal(await answer.innerText(), corrected.calculator.ans);
  await more.tap();
  assert.equal(await answer.getAttribute("aria-label"), "≈ 36.50793651");
  await page.waitForSelector('html[data-session-state="saved"]');
  assert.deepEqual((await state()).worksheet, corrected.worksheet);
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual((await state()).worksheet, corrected.worksheet);
  await checkSheet(sheet, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(await answer.getAttribute("aria-label"), "≈ 36.50793651");
  await tap("format");
  const exact = sheet.locator("#sciExactDisplay");
  assert.equal(await exact.isVisible(), true);
  assert.equal(await exact.getAttribute("aria-label"), "2300/63");
  assert.equal(await more.isVisible(), false);
  assert.deepEqual((await state()).worksheet, corrected.worksheet);
}

async function bounded({ sheet, expr, tap, committed }) {
  // Thirty equal calculations must remain individually addressable.
  for (let i = 1; i <= 32; i++) {
    await tap("7", "exe");
    await sheet.locator(row(i)).waitFor();
  }
  const keep = Array.from({ length: 30 }, (_, i) => i + 3);
  const saved = await committed(30, "7");
  assert.deepEqual(saved.worksheet.map(r => r.source), Array(30).fill("7"));
  await checkSheet(sheet, keep);
  for (let i = 0; i < 10; ++i) await tap("page-up");
  await insideLCD(sheet.locator(row(3) + " " + line("source") + selected), "First retained row");
  await tap("down", "down", "left");
  await expr.fill("8");
  await tap("exe");
  const corrected = await committed(30, "7");
  assert.deepEqual(corrected.worksheet.map(r => r.value), ["7", "8", ...Array(28).fill("7")]);
  assert.equal(await sheet.locator(row(4) + " " + line("answer")).innerText(), "8");
  await checkSheet(sheet, keep);
}

async function reuse({ page, tap, submit, expr, sheet }) {
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: { async writeText(value) { window.lcdClipboard = value; } },
  }));
  await submit("1/7", 1);
  await submit("3", 2);
  await expr.fill("2+");
  await tap("up", "up", "up", "ok");
  assert.equal(await expr.inputValue(), "2+", "Copying a value must not change the draft");
  assert.equal(await page.evaluate(() => window.lcdClipboard), undefined, "Internal copy touched the system clipboard");
  await tap("shift", "decimal");
  assert.equal(await expr.inputValue(), "2+0.1428571428571428571428571428571429");
  await tap("ac");
  await submit("Seq(X,X,1,999)^2", 3);
  await submit("42", 4);
  await checkSheet(sheet, [1, 2, 3, 4]);
  const list = sheet.locator(row(3) + " " + line("answer"));
  assert((await list.innerText()).length < 175, "A long list took over the entire screen");
  await list.click();
  await page.locator("#sciLcdMenu").waitFor();
  await tap("back");
  assert.equal(await expr.inputValue(), "42");
  await sheet.locator(cursor).click();
  assert.equal(await expr.inputValue(), "");
  assert.equal(await sheet.locator("[data-lcd-row]").count(), 4);
  const long = "1234567+".repeat(24) + "1";
  await submit(long, 5);
  await submit("15", 6);
  await checkSheet(sheet, [1, 2, 3, 4, 5, 6]);
  await sheet.locator(row(5) + " " + line("source")).click();
  assert.equal(await expr.inputValue(), long);
  await insideLCD(expr, "Long expression in the editor");
}

async function alphaRegisterKeys({ page, tap, expr, committed, submit, state, sheet }) {
  const arrow = ["shift", "var-x"], r = ["shift", "1"], theta = ["shift", "2"];
  const a = ["alpha", "var-x"], f = ["alpha", "exp"];
  const choose = label => page.locator('#sciLcdMenu button[aria-label="' + label + '"]').tap();
  await tap("5", ...arrow, ...r, "exe");
  assert.equal((await committed(1, "5→r")).symbols.r, "5");
  await tap("3", ...arrow, ...theta, "exe");
  assert.equal((await committed(2, "3→θ")).symbols.θ, "3");
  await tap(...r, "times", ...theta, "exe");
  assert.equal((await committed(3, "r*θ")).calculator.ans, "15");
  await tap("1", "0", ...arrow, ...a, "catalog");
  await choose("Symbols");
  await choose("~");
  await tap(...f);
  assert.equal(await expr.inputValue(), "10→A~F");
  await tap("exe");
  const ten = await committed(4, "10→A~F");
  const values = { r:"5", θ:"3", A:"10", B:"10", C:"10", D:"10", E:"10", F:"10" };
  assert.deepEqual(ten.symbols, values);
  assert.equal(ten.calculator.ans, "10");
  await tap(...a, "plus", ...f, "exe");
  assert.equal((await committed(5, "A+F")).calculator.ans, "20");
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  assert.deepEqual((await state()).symbols, values);
  await sheet.locator(row(4) + " " + line("source")).tap();
  await expr.fill("7→A~F");
  await tap("exe");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
    .document.worksheet.at(-1).value === "14");
  const seven = await state();
  assert.equal(seven.worksheet.length, 5);
  for (const name of "ABCDEF") assert.equal(seven.symbols[name], "7");
  assert.equal(seven.symbols.r, "5");
  assert.equal(seven.symbols.θ, "3");
  await tap("ac");
  await expr.fill("1→F~A");
  await tap("exe");
  await page.waitForSelector('#sciExprInput[aria-invalid="true"]', { state: "attached" });
  assert.deepEqual((await state()).symbols, seven.symbols);
  await tap("ac");
  await submit("1/3→r~θ", 6);
  const exact = await submit("r+θ+θ", 7);
  assert.equal(exact.calculator.ans, "1");
  assert.equal(exact.worksheet.at(-1).exact, "1");
}

async function deleteRows({ page, sheet, tap, expr, submit, state, committed, expectSelected }) {
  const menu = label => page.locator('#sciLcdMenu button[aria-label="' + label + '"]');
  const archive = () => page.locator("#historyList .history-result").allTextContents();
  const remaining = async n => {
    await page.waitForFunction(count =>
      document.documentElement.dataset.sessionState === "saved" &&
      JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.worksheet.length === count, n);
    assert.equal(await sheet.locator("[data-lcd-row]").count(), n);
    return state();
  };
  await submit("2→A", 1);
  await submit("A+1", 2);
  await submit("2→A", 3);
  await submit("A*2", 4);
  await page.waitForSelector("#historyList .history-result", { state: "attached" });
  const history = await archive();
  await tap("up", "up", "up", "up");
  await expectSelected(3, "source");
  await tap("tools");
  await menu("Delete row 3").waitFor();
  await tap("back", "down");
  await expectSelected(3, "answer");
  await tap("tools");
  await menu("Delete row 3").click();
  const kept = await remaining(3);
  assert.deepEqual(kept.worksheet.map(r => r.source), ["2→A", "A+1", "A*2"]);
  assert.deepEqual(await archive(), history);
  // The deleted write assigned the same value already in A. A correction
  // above it must still respect that later assignment's boundary.
  await sheet.locator(row(1) + " " + line("source")).click();
  await expr.fill("6→A");
  await tap("exe");
  const corrected = await committed(3, "A*2");
  assert.deepEqual(corrected.worksheet.map(r => r.value), ["6", "7", "4"]);
  assert.equal(corrected.symbols.A, "2");
  const previous = await archive();
  await tap("tools");
  await menu("Clear worksheet").click();
  await menu("cancel").click();
  await tap("back");
  assert.deepEqual((await remaining(3)).worksheet, corrected.worksheet);
  await tap("tools");
  await menu("Clear worksheet").click();
  await menu("cancel").waitFor();
  await menu("Clear worksheet").click();
  const cleared = await remaining(0);
  assert.equal(cleared.calculator.ans, "4");
  assert.deepEqual(cleared.symbols, corrected.symbols);
  assert.deepEqual(await archive(), previous);
  await submit("Ans+A", 1);
  await tap("ac");
  assert.equal(await expr.inputValue(), "");
  assert.equal(await sheet.locator("[data-lcd-row]").count(), 1);
  await tap("ac");
  const empty = await remaining(0);
  assert.equal(empty.calculator.ans, "6");
  assert.deepEqual(empty.symbols, corrected.symbols);
}

async function ansAndEngineering({ page, sheet, expr, submit, tap, state, committed }) {
  await submit("7", 1);
  await tap("ac", "plus", "1", "exe");
  assert.equal((await committed(2, "Ans+1")).calculator.ans, "8");
  await tap("ac", "shift", "minus", "2", "exe");
  assert.equal((await committed(3, "-2")).calculator.ans, "-2");
  const saved = await submit("1234", 4);
  const decimal = sheet.locator("#sciDisplay");
  const step = async (reverse, expected) => {
    await tap("shift", "format");
    await page.locator("#sciLcdMenu button").filter({ hasText: reverse ? "Reverse ENG" : "Engineering" }).click();
    assert.equal(await decimal.innerText(), expected);
    assert.equal(await expr.inputValue(), "1234");
    await page.waitForSelector('html[data-session-state="saved"]');
    const current = await state();
    assert.equal(current.calculator.ans, "1234");
    assert.deepEqual(current.worksheet, saved.worksheet);
  };
  await step(false, "1.234 × 10^3");
  await step(false, "1234 × 10^0");
  await step(true, "1.234 × 10^3");
  await step(true, "0.001234 × 10^6");
  await tap("times", "2", "exe");
  const doubled = await committed(5, "Ans*2");
  assert.equal(doubled.calculator.ans, "2468");
  assert.equal(await decimal.innerText(), "2.468 × 10^3");
}

async function afterResult(page, phone, mode, change = false) {
  const hit = locator => phone ? locator.tap() : locator.click();
  const workspace = page.locator("#sciPhoneWorkspaces");
  if (phone) await hit(workspace);
  await hit(page.locator("#settingsBtn"));
  const jump = page.locator("#settingsSectionSelect");
  if (await jump.isVisible()) await jump.selectOption("scientific");
  else await hit(page.locator("[data-settings-target=scientific]"));
  const choice = page.locator("#sciAfterResult");
  if (change) {
    await choice.selectOption(mode);
    await page.waitForFunction(() => !document.getElementById("sciAfterResult").disabled);
  }
  assert.equal(await choice.inputValue(), mode);
  assert.equal(await page.locator(mode === "edit" ? "#afterResultEdit" : "#afterResultAnswer").isVisible(), true);
  await hit(page.locator("#closeSettingsBtn"));
  if (phone && await workspace.getAttribute("aria-expanded") === "true") await hit(workspace);
}

// The preference changes where a key goes immediately after EXE. Once AC
// starts a new line, both modes use the same arithmetic operator keys.
async function answerMemory({ page, phone, expr, sheet, tap, state, committed, edit }) {
  if (edit) await afterResult(page, phone, "edit", true);
  const result = async (n, formula, value) => {
    assert.equal(await expr.inputValue(), formula);
    await tap("exe");
    const saved = await committed(n, formula);
    assert.equal(saved.calculator.ans, value);
    return saved;
  };
  const cleared = async expected => {
    await page.waitForFunction(() => document.documentElement.dataset.sessionState === "saved" &&
      JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.worksheet.length === 0);
    assert.equal(await sheet.locator("[data-lcd-row]").count(), 0);
    assert.equal(await expr.inputValue(), "");
    assert.equal((await state()).calculator.ans, expected);
  };
  await tap("7");
  await result(1, "7", "7");
  await tap("ac", "plus", "1");
  await result(2, "Ans+1", "8");
  await tap("ac", "minus", "1");
  await result(3, "Ans-1", "7");
  await tap("ac", "shift", "minus", "8", "times", "7", "minus", "shift", "minus", "6");
  await result(4, "-8*7--6", "-50");
  await tap("ac", "ac");
  await cleared("-50");
  await tap("divide", "2");
  await result(1, "Ans/2", "-25");
  await tap("ac");
  await expr.focus();
  await page.keyboard.type("+1");
  await result(2, "Ans+1", "-24");
  await tap("ac");
  await expr.focus();
  await page.keyboard.type("-4");
  await result(3, "-4", "-4");
  await tap("ac");
  await expr.focus();
  await page.keyboard.press("NumpadSubtract");
  await page.keyboard.type("3");
  await result(4, "Ans-3", "-7");
  await tap("ac", "1", "divide", "3", "exe");
  const third = await committed(5, "1/3");
  assert.equal(third.exacts.Ans, "1/3");
  const clear = page.locator('#sciLcdMenu button[aria-label="Clear worksheet"]');
  await tap("tools");
  await clear.click();
  await page.locator('#sciLcdMenu button[aria-label="cancel"]').waitFor();
  await clear.click();
  await cleared(third.calculator.ans);
  await tap("shift", "ac");
  const lcd = page.locator("#sciLcd");
  assert.equal(await lcd.getAttribute("data-power"), "off");
  await page.keyboard.press("9");
  await tap("on");
  assert.equal(await lcd.getAttribute("data-power"), "on");
  await cleared(third.calculator.ans);
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  await cleared(third.calculator.ans);
  assert.equal((await state()).exacts.Ans, "1/3");
  // The settings modal refreshes its fields when opened.
  await afterResult(page, phone, edit ? "edit" : "answer");
  await tap("times", "3");
  await result(1, "Ans*3", "1");
  await tap("ac", "2", "plus", "3");
  await result(2, "2+3", "5");
  await tap("times", "4");
  await result(3, edit ? "2+3*4" : "Ans*4", edit ? "14" : "20");
}

async function copyEarlierResult({ page, phone, sheet, tap, state, committed, caret, expectSelected, edit }) {
  if (edit) await afterResult(page, phone, "edit", true);
  await tap("7", "times", "8", "exe");
  await committed(1, "7*8");
  await tap("ac", "9", "exe");
  const before = await committed(2, "9");
  await tap("shift", "decimal");
  assert.deepEqual(await caret(), ["9", 1, 1], "An empty clipboard must leave the answer alone");
  await tap("ac", "2", "plus", "up", "down");
  assert.equal(await sheet.locator(selected).count(), 0);
  assert.deepEqual(await caret(), ["2+", 2, 2]);
  await tap("up", "up", "up");
  await expectSelected(1, "answer");
  await tap("ok");
  assert.equal(await sheet.locator(selected).count(), 0);
  assert.deepEqual(await caret(), ["2+", 2, 2]);
  assert.deepEqual((await state()).worksheet, before.worksheet);
  assert.equal((await state()).calculator.ans, "9");
  await tap("shift", "decimal", "exe");
  assert.equal((await committed(3, "2+56")).calculator.ans, "58");
  await tap("ac", "1", "minus", "4", "exe");
  assert.equal((await committed(4, "1-4")).calculator.ans, "-3");
  await tap("ac", "9", "exe");
  const rows = await committed(5, "9");
  // TOOLS manages the pair. Back returns to the same selected result.
  await tap("up", "up", "up");
  await expectSelected(4, "answer");
  await tap("tools");
  await page.locator('#sciLcdMenu button[aria-label="Delete row 4"]').waitFor();
  await tap("back");
  await expectSelected(4, "answer");
  await tap("ok");
  assert.deepEqual(await caret(), ["9", 1, 1]);
  if (edit) await tap("ac");
  await tap("shift", "decimal");
  assert.deepEqual(await caret(), ["-3", 2, 2], "Pasting a signed value must not subtract it from Ans");
  await tap("ac", "2", "plus", "times", "3", "left", "left");
  const draft = ["2+*3", 2, 2];
  assert.deepEqual(await caret(), draft);
  await tap("up", "up", "up", "ok");
  assert.deepEqual(await caret(), draft);
  await tap("shift", "decimal");
  assert.deepEqual(await caret(), ["2+-3*3", 4, 4]);
  await tap("exe");
  const copied = await committed(6, "2+-3*3");
  assert.equal(copied.calculator.ans, "-7");
  assert.deepEqual(copied.worksheet.slice(0, 5), rows.worksheet);
  // The separate History tab recalls a formula for correction.
  await tap("ac", "2", "plus", "next", "down", "down", "ok");
  assert.equal((await caret())[0], "1-4");
  assert.deepEqual((await state()).worksheet, copied.worksheet);
  assert.equal((await state()).calculator.ans, "-7");
}

// Count the two separators in mixed fractions. Crossing the ten-character
// threshold changes the initial presentation, never the saved operand.
async function formatAndPrecision({ page, sheet, expr, submit, tap, state }) {
  const exact = sheet.locator("#sciExactDisplay");
  const decimal = sheet.locator("#sciDisplay");
  const more = sheet.locator("#sciMoreDigits");
  await submit("123457/123456", 1);
  assert.equal(await exact.isVisible(), true);
  assert.equal(await exact.getAttribute("aria-label"), "123457/123456");
  assert.equal(await more.isVisible(), false);
  const saved = await submit("1234568/1234567", 2);
  assert.equal(await exact.isVisible(), false);
  assert.equal(await decimal.getAttribute("aria-label"), "≈ 1.00000081");
  assert.equal(await decimal.evaluate(el => getComputedStyle(el, "::before").content.includes("≈")), true);
  await tap("format");
  assert.equal(await exact.isVisible(), true);
  assert.equal(await exact.getAttribute("aria-label"), "1234568/1234567");
  assert.equal(await more.isVisible(), false);
  await page.waitForSelector('html[data-session-state="saved"]');
  assert.deepEqual((await state()).worksheet, saved.worksheet);
  await expr.fill("2+");
  await tap("up", "ok", "shift", "decimal");
  assert.equal(await expr.inputValue(), "2+" + saved.calculator.ans);
}

async function runCase(browser, server, task, options = {}) {
  const { phone = false, lang = "en", theme = "terminal", scale = 100, width = 414, edit = false } = options;
  const digits = lang === "ar" ? "arabic-indic" : "latin";
  const page = await browser.newPage({
    viewport: phone ? { width, height: 896 } : { width: 1366, height: 812 },
    hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox",
  });
  page.setDefaultTimeout(15000);
  const faults = [];
  page.on("pageerror", e => faults.push(e.message));
  try {
    const query = new URLSearchParams({ view: "scientific", lang, scale, theme, digits });
    await page.goto(server.url + "/?" + query);
    await page.waitForSelector("html[data-engine-ready=true]");
    await page.evaluate(() => document.fonts.ready);
    // The sound feature has its own QA. Mute only this disposable profile.
    await page.locator("#keySoundEnabled").evaluate(toggle => { if (toggle.checked) toggle.click(); });
    await page.waitForFunction(() => document.getElementById("keySoundOptions").hidden);
    assert.deepEqual(await page.locator("html").evaluate(el => [el.lang, el.dataset.theme, el.dataset.digits, el.dataset.scale]),
      [lang, theme, digits, String(scale)]);
    await task({ ...controls(page, phone), digits, edit });
    assert.deepEqual(faults, []);
  } catch (error) {
    throw new Error([task.name, lang, theme, scale, phone ? width : "desktop"].join(" ") + " " + error.message, { cause: error });
  } finally {
    await page.close();
  }
}

async function replaceInline({ page, tap, expr, sheet, committed, expectSelected, state }) {
  await tap("2", "exe");
  await committed(1, "2");
  await tap("times", "3", "exe");
  await committed(2, "Ans*3");
  await tap("plus", "1", "exe");
  const original = await committed(3, "Ans+1");
  const selectFirst = async () => {
    await tap("up", "up", "up", "up", "up", "up");
    await expectSelected(1, "source");
    await tap("left");
    assert.equal(await expr.inputValue(), "2");
  };
  async function verifyDraft(value, editing) {
    await page.waitForFunction(([text, active]) => {
      const d = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
      return document.documentElement.dataset.sessionState === "saved" && d.calculator.expression === text &&
        (active ? d.calculator.correction?.index === 0 : !d.calculator.correction);
    }, [value, editing]);
    const latest = await state();
    assert.deepEqual(latest.worksheet, original.worksheet);
    assert.equal(latest.calculator.ans, "7");
    assert.equal(await expr.inputValue(), value);
  }
  await selectFirst();
  await tap("ac", "ac");
  await verifyDraft("", false);
  await tap("ac");
  await verifyDraft("", false);
  await selectFirst();
  await tap("ac", "8", "back");
  await verifyDraft("", false);
  await selectFirst();
  await tap("ac");
  await verifyDraft("", true);
  await page.reload();
  await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
  await verifyDraft("", true);
  assert.equal((await state()).calculator.correction.inline, true);
  await tap("5", "exe");
  await page.waitForFunction(() => {
    const d = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
    return document.documentElement.dataset.sessionState === "saved" && d.calculator.ans === "16";
  });
  const after = await state();
  assert.deepEqual(after.worksheet.map(r => r.value), ["5", "15", "16"]);
  assert.equal(after.calculator.expression, "Ans+1");
  assert.equal(after.calculator.correction, undefined);
  await checkSheet(sheet, [1, 2, 3]);
}


async function simplifySteps({ expr, tap, committed, page, state }) {
  const type = async () => {
    await tap("ac", "1", "5", "fraction", "6", "0", "right");
    assert.equal(await expr.inputValue(), "((15)/(60))");
    await tap("tools", "5");
    assert.equal(await expr.inputValue(), "((15)/(60))▶Simp");
  };
  const result = async (count, expected) => {
    const source = await expr.inputValue();
    await tap("exe");
    const doc = await committed(count, source);
    assert.equal(doc.worksheet.at(-1).special, expected);
    assert.equal(doc.calculator.special, expected);
  };
  await type();
  await result(1, "5/20");
  await tap("tools", "5");
  assert.equal(await expr.inputValue(), "5/20▶Simp");
  await result(2, "1/4");
  await type();
  await tap("5");
  assert.equal(await expr.inputValue(), "((15)/(60))▶Simp5");
  await result(3, "3/12");
  await type();
  await tap("7", "exe");
  await page.locator('#sciExprInput[aria-invalid="true"]').waitFor({ state: "attached" });
  assert.equal((await state()).worksheet.length, 3);
  assert.equal(await expr.inputValue(), "((15)/(60))▶Simp7");
  await tap("back", "ac", "2", "plus", "3", "tools", "5");
  assert.equal(await expr.inputValue(), "2+3");
  assert.equal((await state()).worksheet.length, 3);
  await tap("ac", "5", "shift", "comma", "6", "exe");
  await page.locator('#sciExprInput[aria-invalid="true"]').waitFor({ state: "attached" });
  const guidance = await page.locator("#sciError").innerText();
  assert(guidance.includes("EXE") && guidance.includes("÷"), guidance);
  assert.equal(await expr.inputValue(), "5:6");
  assert.equal((await state()).worksheet.length, 3);
}

export async function verifySimplifySteps(browser, server) {
  await runCase(browser, server, simplifySteps);
  await runCase(browser, server, simplifySteps, { phone: true, lang: "ar", theme: "retro" });
}

async function factorHistory({ page, tap, state, committed, submit, expectSelected, digits }) {
  const paint = text => digits === "latin" ? text : text.replace(/\d/g, n => "٠١٢٣٤٥٦٧٨٩"[Number(n)]);
  const answer = page.locator("#sciLcdMenu button");
  const read = async () => {
    await tap("tools", "4");
    await answer.first().waitFor();
    assert.equal(await answer.count(), 1);
    return answer.getAttribute("aria-label");
  };
  await tap("1", "2", "exe");
  await committed(1, "12");
  await tap("7", "exe");
  const saved = await committed(2, "7");
  await tap("up", "up", "up");
  await expectSelected(1, "answer");
  assert.equal(await read(), paint("2^2 × 3"));
  assert((await page.locator("[data-menu] > header").textContent()).includes(paint("12")));
  await tap("back");
  await expectSelected(1, "answer");
  await tap("back");
  assert.equal(await read(), paint("7"));
  await tap("back");
  assert.deepEqual((await state()).worksheet, saved.worksheet);
  assert.equal((await state()).calculator.ans, "7");
  await submit("12.0000000000000000001", 3);
  const invalid = await read();
  assert(invalid.includes(paint("999999999999")), invalid);
  await tap("back");
  await submit("{1,2}", 4);
  await tap("up", "up", "up", "up", "up");
  await expectSelected(2, "answer");
  assert.equal(await read(), paint("7"));
}

export async function verifyFactorHistory(browser, server) {
  await runCase(browser, server, factorHistory);
  await runCase(browser, server, factorHistory, { phone: true, lang: "ar", theme: "retro" });
}

async function factorKeys({ tap, expr, committed, submit, page, state }) {
  const a = ["alpha", "var-x"], b = ["alpha", "fraction"], e = ["alpha", "square"];
  const sign = ["shift", "minus"], arrow = ["shift", "var-x"], pi = ["shift", "7"];
  let count = 0;
  const line = async (source, expected, ...keys) => {
    await tap("ac", ...keys);
    assert.equal(await expr.inputValue(), source);
    await tap("exe");
    const saved = await committed(++count, source);
    assert.equal(saved.worksheet.at(-1).source, source);
    const value = saved.calculator.ans;
    if (typeof expected === "string") assert.equal(value, expected, source);
    else assert(Math.abs(Number(value) - expected) <= 4e-14, source + " gave " + value);
  };
  await line("-2^2", "-4", ...sign, "2", "square");
  await line("(-2)^2", "4", "open", ...sign, "2", "close", "square");
  await line("-3^(4)", "-81", ...sign, "3", "power", "4");
  await line("10+-3^2", "1", "1", "0", "plus", ...sign, "3", "square");
  await line("5→A", "5", "5", ...arrow, ...a);
  await line("πA^2", 25 * Math.PI, ...pi, ...a, "square");
  await line("-A^2", "-25", ...sign, ...a, "square");
  await line("2π^2", 2 * Math.PI ** 2, "2", ...pi, "square");
  await line("3→A", "3", "3", ...arrow, ...a);
  await line("((4)/(3))πA^(3)", 36 * Math.PI, "fraction", "4", "down", "3", "right", ...pi, ...a, "power", "3");
  await line("4→E", "4", "4", ...arrow, ...e);
  await line("2 E+3", "11", "2", ...e, "plus", "3");
  await line("2 E-1", "7", "2", ...e, "minus", "1");
  await line("1/2 E", "0.125", "1", "divide", "2", ...e);
  assert.equal((await submit("2E+3", ++count)).calculator.ans, "2000");
  await line("6→B", "6", "6", ...arrow, ...b);
  await line("A B", "18", ...a, ...b);
  await line("2→x", "2", "2", ...arrow, "var-x");
  await line("A x^2", "12", ...a, "var-x", "square");
  // Selecting a signed literal deliberately squares the entire selection.
  await expr.fill("-7");
  await expr.selectText();
  await tap("square");
  assert.equal(await expr.inputValue(), "(-7)^2");
  await tap("exe");
  const before = await committed(++count, "(-7)^2");
  assert.equal(before.calculator.ans, "49");
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  assert.deepEqual((await state()).worksheet, before.worksheet);
}

export async function verifyFactorKeys(browser, server) {
  await runCase(browser, server, factorKeys);
  await runCase(browser, server, factorKeys, { phone:true, lang:"ar", theme:"retro" });
}

export async function verifyInlineReplacement(browser, server) {
  await runCase(browser, server, replaceInline);
  await runCase(browser, server, replaceInline, { phone: true, edit: true, lang: "ar", theme: "retro" });
}

export async function verifyAlphaRegisterKeys(browser, server) {
  await runCase(browser, server, alphaRegisterKeys, { phone: true });
}

export async function verifyLcdWorksheet(browser, server) {
  const tests = [
    ...[answerMemory, copyEarlierResult].flatMap(task => [
      () => runCase(browser, server, task),
      () => runCase(browser, server, task, { phone: true, edit: true }),
    ]),
    () => verifyAlphaRegisterKeys(browser, server),
    () => verifyFactorKeys(browser, server),
    () => verifyFactorHistory(browser, server),
    () => verifySimplifySteps(browser, server),
    () => verifyInlineReplacement(browser, server),
    () => runCase(browser, server, ansAndEngineering, { phone: true }),
    () => runCase(browser, server, formatAndPrecision),
    () => runCase(browser, server, deleteRows),
    () => runCase(browser, server, fractionSlots),
    () => runCase(browser, server, keyboardReplay),
    () => runCase(browser, server, variableReplay, { phone: true }),
    () => runCase(browser, server, bounded),
    () => runCase(browser, server, reuse, { phone: true, width: 360 }),
    ...SHIPPING_LOCALES.map((lang, i) => () => runCase(browser, server, simple, {
      phone: true, lang, theme: ["terminal", "daylight", "retro"][i % 3],
      scale: i % 2 === 0 ? 100 : 150, width: [414, 390, 360][i % 3],
    })),
  ];
  await runBrowserGroups("Calculate LCD " + browser.browserType().name(), tests);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const names = process.argv.slice(2);
  const engines = { chromium, firefox, webkit };
  const server = await startStaticServer({ dir: process.env.PCT_WEB_QA_DIR });
  try {
    for (const name of names.length ? names : ["chromium"]) {
      assert(Object.hasOwn(engines, name), "Unknown browser " + name);
      const browser = await engines[name].launch(name === "chromium"
        ? { executablePath: findLocalBrowser(), args: ["--mute-audio"] } : {});
      try { await verifyLcdWorksheet(browser, server); }
      finally { await browser.close(); }
    }
  } finally { await server.close(); }
}

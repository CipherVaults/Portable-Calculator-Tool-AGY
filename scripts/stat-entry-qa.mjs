#!/usr/bin/env node
// Exercise the built List Editor through real deck and form events. All
// profile contents belong to the disposable context, including list files.
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

function controls(page, phone, digits) {
  const lcd = page.locator("#sciLcdViewport .stat-lcd");
  const field = key => lcd.locator('[data-stat-field="' + key + '"]');
  const action = key => lcd.locator('[data-stat-action="' + key + '"]');
  const cell = (list, row) => lcd.locator('[data-stat-cell="' + list + "," + row + '"]');
  const activate = el => phone ? el.tap() : el.click();
  const key = async (...ids) => {
    for (const id of ids) await activate(page.locator('[data-key-id="' + id + '"]'));
  };
  const app = async name => {
    await key("home");
    await activate(page.locator('#sciHomeGrid [data-app="' + name + '"]'));
    if (name === "stat") await page.locator('#card-scientific[data-lcd-app="stat"]').waitFor();
  };
  const values = (file = 1, list = 1) => page.evaluate(([number, id]) =>
    JSON.parse(localStorage.getItem("pcalc:instrument:main:lists:" + number))?.lists[id - 1].values ?? [], [file, list]);
  const selected = async (list, row) => {
    const expected = digits === "latin" ? String(row) : String(row).replace(/\d/g, n => "٠١٢٣٤٥٦٧٨٩"[n]);
    assert.equal(await field("row").inputValue(), expected, "The row field must show the selected index");
    assert.equal(await cell(list, row).getAttribute("aria-current"), "true");
  };
  return { page, lcd, field, action, cell, activate, key, app, values, selected };
}

async function statTab({ page, key, activate }, destination) {
  const shortcut = page.locator('#sciWbSolverPane [data-stat-action="tab-' + destination + '"]');
  if (await shortcut.isVisible()) {
    await activate(shortcut);
    return;
  }
  const tabs = ["lists", "setup", "models", "chart", "tests", "intervals", "parameters", "result"];
  const card = page.locator("#card-scientific");
  for (let step = 0; step < tabs.length; step++) {
    const tab = await card.getAttribute("data-lcd-tab");
    if (tab === destination) return;
    assert(tabs.includes(tab), "Unexpected Statistics tab " + tab);
    await key(tabs.indexOf(tab) < tabs.indexOf(destination) ? "next" : "prev");
  }
  assert.fail("Cannot reach Statistics " + destination);
}

async function summary({ page, key }, n, mean, sum) {
  await key("exe");
  const table = page.locator("#sciLcdViewport .book-stats");
  await table.waitFor();
  const read = async index => Number((await table.locator("dd").nth(index).textContent())
    .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 1632)).replace(/[٫,]/, "."));
  assert.equal(await read(0), n);
  assert.equal(await read(1), mean);
  assert.equal(await read(2), sum);
  // The earlier two-pair grid pushed sx off the LCD and split Σx²
  // vertically when both standard deviations had many digits.
  const clipping = await table.evaluate(root => {
    const panel = root.closest(".lcd-content");
    const problems = [];
    if (panel.scrollWidth > panel.clientWidth + 1)
      problems.push("LCD " + panel.scrollWidth + " > " + panel.clientWidth);
    for (const label of root.querySelectorAll("dt")) {
      const value = label.nextElementSibling;
      const a = label.getBoundingClientRect();
      const b = value.getBoundingClientRect();
      if (Math.abs(a.top - b.top) > 1 || (a.right > b.left + 1 && b.right > a.left + 1))
        problems.push("Misaligned " + label.textContent);
      for (const item of [label, value]) {
        const lines = document.createRange();
        lines.selectNodeContents(item);
        const tops = Array.from(lines.getClientRects(), rect => rect.top);
        if (Math.max(...tops) - Math.min(...tops) > 5 || item.scrollWidth > item.clientWidth + 1)
          problems.push("Wrapped or clipped " + item.textContent);
      }
    }
    return problems;
  });
  assert.deepEqual(clipping, []);
}

const reading = (lcd, key) => lcd.locator('[data-stat-result="' + key + '"]');
async function statNumber(lcd, name) {
  const text = (await reading(lcd, name).innerText()).replace(/^≈\s*/, "")
    .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 1632)).replace(/[٫,]/, ".");
  return Number(text);
}

async function weighted({ page, lcd, key, field, values, selected }) {
  // Use only the actual deck, including the list picker on the LCD.
  await key("2", "decimal", "5", "exe", "3", "decimal", "5", "exe", "4", "decimal", "5", "exe",
    "right", "8", "exe", "1", "6", "exe", "3", "exe");
  assert.deepEqual(await values(), ["2.5", "3.5", "4.5"]);
  assert.deepEqual(await values(1, 2), ["8", "16", "3"]);
  await key("next");
  assert.equal(await lcd.getAttribute("data-stat-tab"), "setup", "List Editor must offer Setup before Regression");
  assert.equal(await lcd.locator(".stat-type button").count(), 4);
  await key("ok");
  assert.equal(await field("summaryFreq").inputValue(), "0", "Default counts each observation once");
  await key("down", "down", "ok", "3");
  assert.equal(await field("summaryFreq").inputValue(), "2");
  await key("next");
  await lcd.locator(".stat-summary").waitFor();
  for (const [name, n] of Object.entries({ mean:3.31481481, sum:89.5, sumSquares:306.75, populationStd:0.61083046,
    sampleStd:0.62246637, n:27, min:2.5, q1:2.5, median:3.5, q3:3.5, max:4.5, mode:3.5, modeCount:1, modeFrequency:16 }))
    assert(Math.abs(await statNumber(lcd, name) - n) < 1e-8, name);
  const view = page.locator("#sciLcdViewport .lcd-content");
  assert(await view.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollTop === 0));
  await key("page-down");
  assert(await view.evaluate(el => el.scrollTop > 0));
  await key("ok");
  assert(await reading(lcd, "full.mean").isVisible());
  assert.equal(await statNumber(lcd, "full.mean"), 89.5 / 27);
  await key("prev");
  assert.equal(await field("summaryFreq").inputValue(), "2");
  await key("prev");
  await selected(2, 4);
  await key("next");
  assert.equal(await field("summaryFreq").inputValue(), "2");
}

async function pairedSetup({ page, lcd, key, field, action, activate }) {
  await key("1", "exe", "2", "exe", "3", "exe", "4", "exe",
    "right", "2", "exe", "4", "exe", "6", "exe", "8", "exe",
    "right", "0", "exe", "1", "exe", "1", "exe", "2", "exe");
  await key("next", "1", "exe");
  await reading(lcd, "q1").waitFor();
  assert.equal(await statNumber(lcd, "q1"), 1.5);
  await key("prev");
  await field("summaryQuartiles").selectOption("onData");
  await activate(action("run"));
  assert.equal(await statNumber(lcd, "q1"), 1);
  await key("prev");
  await field("summaryFreq").selectOption("3");
  await field("summaryKind").selectOption("paired");
  assert.equal(await field("pairedFreq").inputValue(), "0", "A Y series must not inherit the other mode's frequencies");
  await field("pairedFreq").selectOption("3");
  await key("next");
  for (const [name, n] of Object.entries({
    n:4, mean:3.25, "y.mean":6.5, sumXY:90, correlation:1, min:2, max:4, "y.min":4, "y.max":8,
  })) assert.equal(await statNumber(lcd, name), n, name);
  await key("prev");
  await field("summaryKind").selectOption("summary");
  assert.equal(await field("summaryFreq").inputValue(), "3");
  assert.equal(await field("summaryQuartiles").inputValue(), "onData");
  await key("next");
  assert.equal(await statNumber(lcd, "min"), 2);
  await key("prev");
  await field("summaryKind").selectOption("quadratic");
  assert.equal(await lcd.getAttribute("data-stat-tab"), "models");
  assert.equal(await field("model").inputValue(), "quadratic");
  await key("prev");
  await activate(action("procedure"));
  await key("down", "ok");
  assert.equal(await lcd.getAttribute("data-stat-tab"), "chart");
  assert(await page.locator('#sciLcdViewport .lcd-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
}

async function setupSafety({ page, lcd, key, field, app, values }) {
  const result = lcd.locator(".stat-result");
  const expectError = async message => {
    await key("next");
    await lcd.locator(".stat-error").waitFor();
    assert.match(await lcd.locator(".stat-error").innerText(), message);
    assert.equal(await result.count(), 0);
  };
  const replace = async (id, data) => {
    await app("calculate");
    await page.locator("#sciExprInput").fill("{" + data.join(",") + "}→List " + id);
    await key("exe");
    const wanted = data.map(String);
    await page.waitForFunction(([id, values]) =>
      JSON.stringify(JSON.parse(localStorage.getItem("pcalc:instrument:main:lists:1"))?.lists[id - 1].values)
      === JSON.stringify(values), [id, wanted]);
    await app("stat");
  };
  await key("next", "1");
  await expectError(/List 1.*empty/i);
  await replace(1, [1, 3, 5]);
  await field("summaryFreq").selectOption("2");
  await expectError(/List 2.*empty/i);
  await replace(2, [2, 4]);
  await expectError(/same number/i);
  await replace(2, [0, 0, 0]);
  await expectError(/positive/i);
  await replace(2, [0, -1, 2]);
  await expectError(/positive/i);
  await replace(2, [0.5, 0.25, 0.25]);
  await key("next");
  assert.equal(await statNumber(lcd, "n"), 1);
  assert.equal(await statNumber(lcd, "mean"), 2.5);
  // The answer can render before its History write completes on WebKit.
  const stored = page.locator("#historyList .history-item").filter({ hasText: "x̄ = 2.5 " });
  await stored.first().waitFor({ state: "attached" });
  await key("next");
  assert.equal(await stored.count(), 1);
  await replace(3, [1, 1, 1]);
  assert.equal(await statNumber(lcd, "mean"), 2.5);
  await replace(2, [1, 2, 1]);
  assert.equal(await result.count(), 0, "A different frequency distribution needs a new result");
  assert.match(await lcd.innerText(), /Recalculation needed/);
  await key("next");
  assert.equal(await statNumber(lcd, "mean"), 3);
  assert.equal(await stored.count(), 1, "Next on a settled result must not log a duplicate");
  const original = stored.first();
  await original.locator(".hcard-replay-btn").first().evaluate(button => button.click());
  await lcd.locator(".stat-saved").waitFor();
  assert.match(await lcd.locator(".stat-saved").textContent(), /x̄ = 2\.5 /);
  assert.deepEqual(await values(1, 2), ["1", "2", "1"]);
  await key("prev", "prev");
  await field("file").selectOption("2");
  await key("next");
  await expectError(/List 1.*empty/i);
  assert.deepEqual(await values(1, 2), ["1", "2", "1"]);
}

async function regressionNotes(ui) {
  const { page, lcd, key, field, activate, action } = ui;
  const labels = I18N_CATALOGS[await page.locator("html").getAttribute("lang")];
  await key("1", "exe", "2", "exe", "3", "exe", "4", "exe",
    "right", "1", "exe", "4", "exe", "9", "exe", "1", "6", "exe");
  const check = (text, model, method) => {
    assert(text.includes(labels["lab." + method]), model + " method");
    assert(text.includes(labels["lab.extrapolation"]), model + " extrapolation");
    assert.equal(text.includes(labels["lab.logPredictor"]), model === "power", model + " x");
    assert.equal(text.includes(labels["lab.logResponse"]), model === "power", model + " y");
    assert(!text.includes("Transformed fits minimize errors"));
  };
  await statTab(ui, "models");
  for (const model of ["linearAxB", "quadratic", "power"]) {
    // After a fit the model selector is inside the closed Parameters section.
    if (!(await field("model").isVisible()))
      await activate(lcd.locator("details.stat-tools").filter({ has:page.locator('[data-stat-field="model"]') }).locator("summary"));
    await field("model").selectOption(model);
    await activate(action("run"));
    const result = lcd.locator(".stat-result");
    await result.waitFor();
    check(await result.textContent(), model, model === "linearAxB" ? "methodWeightedLine" : "methodQR");
  }
  await statTab(ui, "parameters");
  for (const model of ["quadratic", "power"]) {
    await page.locator("#sci-stat-action").selectOption(model + "Reg");
    await key("exe");
    const output = page.locator("#sciLcdViewport .book-results").first();
    await output.waitFor();
    check(await output.textContent(), model, "methodCentered");
    await key("prev");
  }
}

async function direct(ui) {
  const { page, key, values, selected } = ui;
  // HOME 4 opens Lists. Begin immediately, with no tap on the editor.
  const entries = ["11", "21", "32", "43", "59"];
  for (const entry of entries) await key(...entry, "exe");
  await selected(1, 6);
  assert.deepEqual(await values(), entries);
  await statTab(ui, "parameters");
  assert.equal(await page.locator("#sci-stat-source").inputValue(), "list");
  await summary(ui, 5, 33.2, 166);
  await statTab(ui, "lists");
  await key("1", "decimal", "2", "3", "4", "exe");
  await selected(1, 7);
  assert.deepEqual(await values(), [...entries, "1.234"]);
}

async function compare(ui) {
  const { page, key, field, activate, cell, values } = ui;
  const source = page.locator("#sci-stat-source");
  const input = page.locator("#sci-stat-values");
  await statTab(ui, "parameters");
  assert.equal(await source.inputValue(), "list");
  assert.equal(await input.inputValue(), "");
  await key("exe");
  await page.locator("#sciLcdViewport .field-error").filter({ hasText: /\S/ }).waitFor();
  await statTab(ui, "lists");
  await activate(cell(1, 1));
  await key("1", "decimal", "5", "exe", "2", "decimal", "5", "exe");
  await statTab(ui, "parameters");
  await summary(ui, 2, 2, 4);
  await statTab(ui, "parameters");
  await source.selectOption("sample");
  await summary(ui, 4, 4, 16);
  assert.deepEqual(await values(), ["1.5", "2.5"]);
  await statTab(ui, "parameters");
  await input.fill("5; 10; 15");
  assert.equal(await source.inputValue(), "manual");
  await summary(ui, 3, 10, 30);
  await statTab(ui, "parameters");
  await source.selectOption("sample");
  await source.selectOption("manual");
  assert.equal(await input.inputValue(), "5; 10; 15", "An example replaced the manual draft");
  await source.selectOption("list");
  await summary(ui, 2, 2, 4);
  await statTab(ui, "lists");
  await field("file").selectOption("2");
  await key("5", "exe", "7", "exe");
  await statTab(ui, "parameters");
  await summary(ui, 2, 6, 12);
  await statTab(ui, "parameters");
  await page.locator("#sci-stat-action").selectOption("paired");
  assert.equal(await page.locator("#sci-stat-ys").inputValue(), "");
  await statTab(ui, "lists");
  await activate(cell(2, 1));
  await key("4", "exe", "8", "exe");
  await statTab(ui, "parameters");
  assert.deepEqual(await values(2, 1), ["5", "7"]);
  assert.deepEqual(await values(2, 2), ["4", "8"]);
  await key("exe");
  const results = page.locator("#sciLcdViewport .book-results").first();
  await results.waitFor();
  const answer = (await results.innerText()).replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 1632));
  assert(answer.includes("x · x̄ = 6") && answer.includes("y · x̄ = 6"), answer);
}

async function consecutive({ page, field, cell, activate, key, values, selected }) {
  await activate(cell(1, 1));
  const before = await page.evaluate(() => window.scrollY);
  for (const n of [2, 3, 4]) {
    await key(String(n), "decimal", "5");
    await selected(1, n - 1);
    await key("exe");
    await selected(1, n);
    assert.equal(await field("value").inputValue(), "");
    assert.deepEqual(await values(), ["2.5", "3.5", "4.5"].slice(0, n - 1));
  }
  assert.equal(await page.evaluate(() => window.scrollY), before, "The whole page scrolled during data entry");
  // Existing observations must be replaced, not appended to.
  await activate(cell(1, 1));
  await key("9", "exe", "8", "exe");
  await selected(1, 3);
  assert.deepEqual(await values(), ["9", "8", "4.5"]);
  await key("down", "7", "exe");
  assert.deepEqual(await values(), ["9", "8", "4.5", "7"]);
  for (const n of [5, 6, 7, 8]) await key(String(n), "exe");
  await selected(1, 9);
  await key("9", "exe");
  assert.deepEqual(await values(), ["9", "8", "4.5", "7", "5", "6", "7", "8", "9"]);
  assert.equal(await cell(1, 10).evaluate(el => {
    const box = el.closest(".lcd-content").getBoundingClientRect(), r = el.getBoundingClientRect();
    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  }), true, "The next cell is outside the LCD");
  // A decimal key is never a thousands separator, even in a locale where
  // a pasted ASCII dot in "1.234" could represent a grouped integer.
  await key("1", "decimal", "2", "3", "4", "exe");
  assert.equal((await values()).at(-1), "1.234", "Deck decimal interpreted as a thousands separator");
  if (await page.locator("html").getAttribute("lang") === "de") {
    await field("value").fill("1.234");
    await key("exe");
    assert.equal((await values()).at(-1), "1234", "Manual input must retain local grouping rules");
  }
}

async function drafts({ page, lcd, field, action, cell, activate, key, app, values, selected }) {
  await field("value").fill("2.5");
  await activate(action("saveCell"));
  await selected(1, 1);
  assert.deepEqual(await values(), ["2.5"]);
  await activate(cell(1, 1));
  await field("value").fill("42.125");
  await app("equation");
  await app("stat");
  assert.equal(await field("value").inputValue(), "42.125");
  assert.deepEqual(await values(), ["2.5"]);
  // A different application can change the same list. Refresh only the
  // stale draft, never write the old observation over the new list.
  await app("calculate");
  await page.locator("#sciExprInput").fill("{17,18}→List 1");
  await key("exe");
  await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "{17, 18}");
  await app("stat");
  assert.equal(await field("value").inputValue(), "17");
  assert.deepEqual(await values(), ["17", "18"]);
  await field("value").fill("3+4");
  await key("exe");
  await cell(1, 1).filter({ hasText: /^7$/ }).waitFor();
  await selected(1, 2);
  await field("value").fill("1/0");
  await key("exe");
  await lcd.locator(".stat-error").waitFor();
  await selected(1, 2);
  assert.equal(await field("value").inputValue(), "1/0");
  assert.deepEqual(await values(), ["7", "18"]);
  await key("6", "exe");
  await selected(1, 3);
  assert.deepEqual(await values(), ["7", "6"]);
  await field("value").fill("7+8");
  // Change files before an asynchronous expression can resolve.
  await page.evaluate(() => {
    document.querySelector('[data-key-id="exe"]').click();
    const file = document.querySelector('.stat-lcd [data-stat-field="file"]');
    file.value = "2";
    file.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForSelector('html[data-session-state="saved"]');
  assert.equal(await field("file").inputValue(), "2");
  assert.equal(await field("value").inputValue(), "");
  assert.deepEqual(await values(2), []);
  assert.deepEqual(await values(), ["7", "6"]);
}

async function resume({ page, lcd, field, cell, activate, key, app, values, selected }) {
  // The deck defaults to a value both on first entry and after reattaching
  // the screen. Typing 4 after HOME used to replace row 1 with row 14.
  await key("3", "decimal", "1");
  await selected(1, 1);
  await app("calculate");
  await app("stat");
  assert.equal(await field("value").inputValue(), "3.1");
  await key("4", "exe");
  await selected(1, 2);
  assert.deepEqual(await values(), ["3.14"]);
  // Editing the row number on purpose must still work.
  await field("row").focus();
  await field("row").selectText();
  await key("1");
  assert.equal(await field("row").inputValue(), "1");
  await key("exe");
  await selected(1, 1);
  assert.equal(await field("value").inputValue(), "3.14");
  await field("row").focus();
  await field("row").selectText();
  await key("2", "ok");
  await selected(1, 2);
  assert.deepEqual(await values(), ["3.14"]);
  await activate(cell(1, 1));
  await selected(1, 1);
  await field("value").fill("88");
  // Simulate another tab changing the list after this editor was populated.
  await page.evaluate(() => {
    const k = "pcalc:instrument:main:lists:1";
    const data = JSON.parse(localStorage.getItem(k));
    data.lists[0].values[0] = "56";
    localStorage.setItem(k, JSON.stringify(data));
  });
  await key("exe");
  await lcd.locator(".stat-error").waitFor();
  assert.deepEqual(await values(), ["56"], "Stale edit overwrote a later observation");
  await selected(1, 1);
  assert.equal(await field("value").inputValue(), "56");
}

async function confidence(ui) {
  const { page, lcd, field, activate, action } = ui;
  const lang = await page.locator("html").getAttribute("lang");
  const example = { en: "0.95", de: "0,95", ar: "٠٫٩٥" }[lang];
  const level = field("level");
  await statTab(ui, "intervals");
  // Select the summary explicitly. These inputs don't require any list file.
  await field("source").selectOption("summary");
  const invalid = async value => {
    await level.fill(value);
    await activate(action("run"));
    const problem = lcd.locator(".stat-error[role=status]");
    await problem.waitFor();
    const note = await problem.innerText();
    assert(note.includes(await level.getAttribute("aria-label")), note);
    assert(note.includes(example) && !note.includes("domain_error"), note);
    assert.equal(await level.getAttribute("aria-invalid"), "true");
    assert.equal(await level.getAttribute("aria-describedby"), await problem.getAttribute("id"));
    assert.equal(await level.inputValue(), value, "Do not silently convert percentages or replace mistakes");
    assert.equal(await lcd.locator(".stat-result").count(), 0);
    assert(await lcd.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Confidence hint is wider than the LCD");
  };
  for (const value of ["95", "0", "1", "", "bad", "0.9999999999999999999999"]) await invalid(value);
  for (const kind of lang === "en" ? ["z1", "z2", "propZ1", "propZ2", "t1", "t2"] : ["z1"]) {
    if (!(await field("interval").isVisible()))
      await activate(lcd.locator("details.stat-tools").filter({ has: page.locator('[data-stat-field="interval"]') }).locator("summary"));
    await field("interval").selectOption(kind);
    await invalid(lang === "ar" ? "٩٥" : "95%");
    await level.fill(example);
    assert.equal(await level.getAttribute("aria-invalid"), null);
    assert.equal(await level.getAttribute("aria-describedby"), null);
    assert.equal(await lcd.locator(".stat-error").count(), 0);
    await activate(action("run"));
    await lcd.locator(".stat-result").waitFor();
    assert.equal(await lcd.locator(".stat-error").count(), 0);
  }
}

async function stale(ui) {
  const { page, key, app, lcd, action, field, activate, values } = ui;
  const live = lcd.locator(".stat-result");
  const estimate = lcd.locator('[data-stat-result="estimate"]');
  const replace = async (id, observations) => {
    await app("calculate");
    await page.locator("#sciExprInput").fill("{" + observations.join(",") + "}→List " + id);
    await key("exe");
    await page.waitForFunction(wanted => document.getElementById("sciDisplay").textContent === wanted,
      "{" + observations.join(", ") + "}");
    await app("stat");
  };
  const run = async () => {
    await activate(action("run"));
    await live.waitFor();
  };
  const cleared = async () => {
    assert.equal(await live.count(), 0);
    assert.match(await lcd.innerText(), /Recalculation needed/);
    assert.equal(await page.locator("#sciWbSolverPane .stat-companion .stat-result").count(), 0);
  };
  await replace(1, [1, 3, 5]);
  await statTab(ui, "intervals");
  await run();
  assert.equal(await estimate.textContent(), "3");
  await replace(2, [2, 5, 11]);
  assert.equal(await estimate.textContent(), "3", "Unrelated list edits should not erase the interval");
  await replace(1, [4, 5, 6]);
  await cleared();
  await run();
  assert.equal(await estimate.textContent(), "5");
  await statTab(ui, "models");
  await run();
  await replace(2, [8, 13, 19]);
  await cleared();
  await statTab(ui, "chart");
  await field("graph-kind").selectOption("box");
  await run();
  await replace(1, [7, 10, 12]);
  await cleared();
  // Reopening the stored interval must show the historical answer, not
  // recompute it from the latest observations or erase newer list edits.
  const old = page.locator("#historyList .history-item").filter({ hasText: "θ̂ = 3 " }).first();
  await old.waitFor({ state: "attached" });
  await old.locator(".hcard-replay-btn").first().evaluate(button => button.click());
  await lcd.locator(".stat-saved").waitFor();
  assert.match(await lcd.locator(".stat-saved").textContent(), /^θ̂ = 3 /);
  assert.deepEqual(await values(), ["7", "10", "12"]);
}

async function pinned(ui) {
  const { page, key, app, activate } = ui;
  const panel = page.locator("#sciWbSolverPane");
  const replace = async (observations) => {
    await app("calculate");
    await page.locator("#sciExprInput").fill("{" + observations.join(",") + "}→List 1");
    await key("exe");
    await page.waitForFunction(wanted => document.getElementById("sciDisplay").textContent === wanted,
      "{" + observations.join(", ") + "}");
  };
  await replace([1, 3, 5]);
  await app("stat");
  await statTab(ui, "parameters");
  await summary(ui, 3, 3, 9);
  await activate(page.locator("#companionPinBtn"));
  await panel.locator(".book-stats").waitFor();
  await replace([40, 60]);
  assert.equal(await panel.locator(".book-stats").count(), 0, "Pinned summary still shows old data");
  assert.match(await panel.innerText(), /Recalculation needed/);
  await app("stat");
  assert.equal(await page.locator("#card-scientific").getAttribute("data-lcd-tab"), "parameters");
  assert.equal(await page.locator("#sci-stat-values").inputValue(), "40; 60");
  await summary(ui, 2, 50, 100);
  // A manually entered series does not depend on subsequent List 1 changes.
  await key("prev");
  await page.locator("#sci-stat-values").fill("4; 6");
  await summary(ui, 2, 5, 10);
  await replace([100, 200]);
  assert.equal(await panel.locator(".book-stats dd").nth(1).textContent(), "5");
}

async function wide(ui) {
  const { page, field, action, activate, values, key } = ui;
  const entries = Array(600).fill("10000.25");
  const batch = field("batch");
  await batch.locator("xpath=ancestor::details[1]/summary").click();
  await batch.fill(entries.join("; "));
  await activate(action("saveList"));
  await statTab(ui, "parameters");
  const observations = page.locator("#sci-stat-values");
  assert.equal(await observations.inputValue(), entries.join("; "));
  await summary(ui, 600, 10000.25, 6000150);
  await page.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem("pcalc:instrument:main"));
    const fields = saved?.document?.forms?.stat?.fields;
    return fields?.values?.length === 4096 && fields?.values_4096?.length > 0;
  });
  // Reopen the historical sample after replacing the underlying list.
  const old = page.locator("#historyList .history-item").filter({ hasText: "n=600" }).first();
  await old.waitFor({ state: "attached" });
  await key("home");
  await activate(page.locator('#sciHomeGrid [data-app="calculate"]'));
  await page.locator("#sciExprInput").fill("{40,42}→List 1");
  await key("exe");
  await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "{40, 42}");
  await old.locator(".hcard-replay-btn").first().evaluate(button => button.click());
  await page.locator("#sciLcdViewport .sci-saved-answer").filter({ hasText: "n=600" }).waitFor();
  await statTab(ui, "parameters");
  assert.equal(await observations.inputValue(), entries.join("; "));
  assert.deepEqual(await values(), ["40", "42"]);
}

async function boundary({ page, field, action, cell, activate, key, selected, values, app }) {
  const batch = field("batch");
  await batch.locator("xpath=ancestor::details[1]/summary").click();
  await batch.fill(Array(998).fill("1").join(", "));
  await activate(action("saveList"));
  await field("row").fill("999");
  await field("row").blur();
  await activate(cell(1, 999));
  await key("2", "exe");
  await selected(1, 999);
  assert.deepEqual(await values(), [...Array(998).fill("1"), "2"]);
  // A replacement list may be much shorter than the one we were editing.
  await app("calculate");
  await page.locator("#sciExprInput").fill("{81,82}→List 1");
  await key("exe");
  await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "{81, 82}");
  await app("stat");
  await selected(1, 3);
  assert.equal(await field("value").inputValue(), "");
}

async function exercise(browser, server, task, lang = "en", phone = false) {
  const digits = lang === "ar" ? "arabic-indic" : "latin";
  const page = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox" });
  page.setDefaultTimeout(45000);
  const issues = [];
  page.on("pageerror", error => issues.push(error.message));
  try {
    const query = new URLSearchParams({ view: "scientific", lang, digits });
    await page.goto(server.url + "/?" + query, { timeout: 60000 });
    await page.waitForSelector("html[data-engine-ready=true]", { timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);
    await page.locator("#keySoundEnabled").evaluate(el => { if (el.checked) el.click(); });
    await page.waitForFunction(() => document.getElementById("keySoundOptions").hidden);
    assert.equal(await page.locator("html").getAttribute("lang"), lang);
    const ui = controls(page, phone, digits);
    if (task === direct) {
      await ui.key("home", "4");
      await ui.lcd.waitFor();
    } else await ui.app("stat");
    await task(ui);
    assert.deepEqual(issues, []);
  } finally {
    await page.close();
  }
}

const engines = { chromium, firefox, webkit };
const names = process.argv.slice(2);
const server = await startStaticServer({ dir: process.env.PCT_WEB_QA_DIR });
try {
  for (const name of names.length ? names : ["chromium"]) {
    assert(Object.hasOwn(engines, name), "Unknown browser " + name);
    const browser = await engines[name].launch(name === "chromium"
      ? { executablePath: findLocalBrowser(), args: ["--mute-audio"] } : {});
    try {
      for (const [task, lang, phone] of [
        [direct, "de", true], [direct, "en", false], [direct, "ar", true], [direct, "ja", true],
        [compare, "en", false], [compare, "ar", true],
        [regressionNotes, "en", false], [regressionNotes, "ar", true],
        [weighted, "en", false], [weighted, "de", true], [weighted, "ar", true], [weighted, "ja", true],
        [pairedSetup, "en", false], [pairedSetup, "ar", true], [setupSafety, "en", false],
        [consecutive, "de", true], [consecutive, "en", false], [consecutive, "en", true],
        [consecutive, "ar", true], [consecutive, "ja", true], [drafts, "en", false],
        [confidence, "en", false], [confidence, "de", true], [confidence, "ar", true],
        [resume, "en", false], [resume, "en", true], [boundary, "en", false], [stale, "en", false], [wide, "en", false], [pinned, "en", false],
      ]) {
        await exercise(browser, server, task, lang, phone);
        console.log(name, task.name, lang, phone ? "phone" : "desktop", "passed");
      }
    } finally { await browser.close(); }
  }
} finally { await server.close(); }

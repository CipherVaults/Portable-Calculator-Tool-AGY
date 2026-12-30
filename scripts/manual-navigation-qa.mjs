// Exercise the independent reader and replay the answer tables in the actual offline app.
// Smoke tests of transcribed examples are separate from numerical acceptance limits.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { getLocaleMeta } from "../web/src/i18n.js";
import { findLocalBrowser } from "./browser-boot.mjs";
import { operationCases, conicExamples, sheetExamples, financialExamples } from "./manual-operations.mjs";
import { chapterOrder, languageMenu, functionExamples } from "../Documentation/manual-source/examples.mjs";

function numbers(value) {
  return value.replaceAll("−","-").replace(/- +(?=\d)/g, "-").match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g) || [];
}

function verify(label, actual, expected) {
  const values = numbers(actual).map(Number);
  const context = label + " → " + actual + " (expected " + expected + ")";
  assert(values.length && values.every(Number.isFinite), context);
  const [value] = values;
  if (label === "RanList#(3)") {
    assert(values.length === 3 && values.every(x => x >= 0 && x < 1), context);
    return;
  }
  if (label === "Ran#") return assert(values.length === 1 && value >= 0 && value < 1, context);
  if (label === "RanInt#(1,6)") return assert(values.length === 1 && Number.isInteger(value) && value >= 1 && value <= 6, context);
  if (label === "RanBin#(10,0.5)") return assert(values.length === 1 && Number.isInteger(value) && value >= 0 && value <= 10, context);
  if (label === "RanNorm#(1,0)") return assert.equal(values.length, 1, context);
  const wanted = numbers(expected.split("→").at(-1));
  assert.equal(values.length, wanted.length, context);
  for (const [i, target] of wanted.entries()) {
    const digits = target.split(".")[1]?.length;
    // Allow half of the last printed decimal place only where the example
    // explicitly rounds. Approximate integers have no such allowance.
    const allowance = expected.includes("≈") && digits ? 0.5 * 10 ** -digits : 0;
    assert(Math.abs(values[i] - Number(target)) <= allowance + 1e-9, context);
  }
  if (label === "15/60▶Simp") assert.equal(actual, "5/20", context);
}

async function answers(page) {
  const keys = (...ids) => page.evaluate(list => {
    for (const id of list) document.querySelector('[data-key-id="' + id + '"]').click();
  }, ids);
  const formula = page.locator("#sciExprInput");
  async function calculate(text) {
    await keys("ac");
    await formula.fill(text);
    const result = await page.evaluate(() => new Promise(resolve => {
      const display = document.querySelector("#sciDisplay");
      const error = document.querySelector("#sciError");
      const finish = failed => {
        output.disconnect();
        errors.disconnect();
        clearTimeout(timeout);
        resolve({ value: display.textContent, error: failed });
      };
      const output = new MutationObserver(() => { if (display.textContent) finish(""); });
      const errors = new MutationObserver(() => {
        if (!error.classList.contains("hidden") && error.textContent) finish(error.textContent);
      });
      output.observe(display, { childList: true, characterData: true, subtree: true });
      errors.observe(error, { childList: true, attributes: true, characterData: true, subtree: true });
      const timeout = setTimeout(() => finish("timeout"), 8000);
      document.querySelector('[data-key-id="exe"]').click();
    }));
    assert(!result.error, text + " → " + result.error);
    return result.value;
  }
  let entries = 0;
  for (const [text, expected] of [
    ["6/2(1+2)", "1"], ["6/2*(1+2)", "9"], ["(-8)^(1/3)", "−2"], ["(-8)^(2/3)", "4"],
  ]) verify(text, await calculate(text), expected);
  for (const [text, expected] of Object.values(functionExamples)) {
    if (text === "Ans+1") assert.equal(await calculate("5"), "5");
    if (text === "List 1") await calculate("{1,2,3}→List 1");
    if (text === "Ran#1" || text === "RanList#(3,1)") await calculate("Ran#0");
    // The central inverse normal prints the lower limit and saves the
    // upper limit in x2InvN. Read it back through Calculate. The digit
    // in the variable name is not part of either numerical answer.
    const limits = expected.split(" · x2InvN ");
    const central = text === 'InvNormCD("C",0.95,35,2)';
    assert.equal(limits.length, central ? 2 : 1, expected);
    verify(text, await calculate(text), limits[0]);
    if (central) {
      assert.deepEqual(limits, ["≈ 31.080072", "≈ 38.919928"]);
      verify("x1InvN", await calculate("x1InvN"), limits[0]);
      verify("x2InvN", await calculate("x2InvN"), limits[1]);
      // Four times Φ⁻¹(0.975), computed independently at high precision.
      verify("x2InvN-x1InvN", await calculate("x2InvN-x1InvN"), "≈ 7.83985594");
    }
    ++entries;
  }

  let panels = 0;
  for (const [app, cases] of Object.entries(operationCases)) {
    await keys("home");
    const tools = app === "complex" || app === "calculus";
    await page.locator("#sciHomeGrid [data-app=" + (tools ? "calculate" : app) + "]").click();
    if (tools) await keys("tools", app === "complex" ? "2" : "1");
    const prefix = "sci-" + app + "-";
    const field = id => page.locator("#" + prefix + id);
    for (const [id, [args, , expected]] of Object.entries(cases)) {
      if (!await field("action").isVisible()) await keys("prev");
      await field("action").selectOption(id);
      if (await field("size").isVisible()) await field("size").selectOption(["dot","cross"].includes(id) ? "3" : "2");
      await page.evaluate(({ prefix, args }) => {
        const elements = [...document.querySelectorAll('input[id^="' + prefix + '"]')].filter(n => n.getBoundingClientRect().height);
        for (const [i, value] of args.entries()) {
          const node = elements[i];
          node.value = value;
          node.dispatchEvent(new Event("input", { bubbles: true }));
          node.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }, { prefix, args });
      // EXE can advance a coefficient. OK evaluates the whole form.
      await keys(app === "equation" || app === "matrix" ? "ok" : "exe");
      try {
        await page.locator('#card-scientific[data-lcd-tab="result"]').waitFor({ state: "attached" });
      } catch (error) {
        throw new Error("No result for " + app + "." + id, { cause: error });
      }
      const lcd = await page.locator("#sciLcdViewport").innerText();
      let result = lcd.split(/\n(?:Method|Arithmetic precision|Lft)/)[0].replace(/λ\d+ = /g, "");
      if (app === "matrix") {
        result = (await page.locator("#sciLcdViewport .matrix-answer > .matrix-scroll").first().innerText()).replace(/λ\d+ = /g, "");
        if (id === "inverse") {
          assert.deepEqual(result.replaceAll("−", "-").trim().split(/\s+/), ["-2", "1", "3/2", "-1/2"]);
          const decimal = page.locator("#sciLcdViewport .matrix-decimal");
          await decimal.locator("summary").click();
          result = await decimal.locator(".matrix-scroll").innerText();
        }
        if (id === "rref") {
          assert.deepEqual(await page.locator("#sciLcdViewport .matrix-facts bdi").allTextContents(), ["2", "1 · 2"]);
        }
      }
      if (app === "distribution") {
        assert(result.startsWith("P(X ≤ "), result);
        result = result.split("≈")[1].split("\np")[0];
      }
      verify(app + "." + id, result, expected);
      ++panels;
    }
  }
  return { entries, panels };
}

async function checkForms(page) {
  const lcd = page.locator("#sciLcd");
  const key = id => page.locator('[data-key-id="' + id + '"]').click();
  const pick = async id => {
    await key("home");
    await lcd.locator("[data-app=" + id + "]").click();
  };
  await pick("conic");
  const field = id => lcd.locator("[data-graph-field=" + id + "]");
  for (const [id, [values, results]] of Object.entries(conicExamples)) {
    await field("model").selectOption(id);
    const label = await field("model").locator("option:checked").textContent();
    if (id === "hyperbolaY") assert.equal(label, "(y−k)²/a²−(x−h)²/b²=1");
    if (id === "hyperbolaX") assert.equal(label, "(x−h)²/a²−(y−k)²/b²=1");
    if (id === "general") {
      for (const [i, name] of [..."ABCDEF"].entries()) await field(name).fill(String(values[i]));
    } else {
      await field("params").fill(values.join(";"));
    }
    await key("exe");
    await lcd.locator(".ig-canvas").waitFor();
    await key("next");
    await lcd.locator(".ig-features div").first().waitFor();
    const lines = (await lcd.locator(".ig-features").innerText()).replaceAll("−", "-").split("\n");
    assert(!lines.some(line => line.includes("+ -")), lines.join(" / "));
    for (const expected of results) assert(lines.includes(expected), id + ": " + expected + " missing in " + lines.join(" / "));
    await key("prev");
    await key("prev");
  }
  console.log("Conic forms OK: " + Object.keys(conicExamples).length + " equations and feature sets.");

  for (const [mode, [args, expected]] of Object.entries(financialExamples)) {
    await pick("financial");
    for (const [name, value] of Object.entries({ mode, ...args })) {
      const node = lcd.locator("[data-finance-field=" + name + "]");
      if (await node.evaluate(n => n.tagName) === "SELECT") await node.selectOption(value);
      else await node.fill(value);
    }
    const names = await lcd.locator("[data-finance-field]").evaluateAll(nodes => nodes.map(n => n.dataset.financeField));
    assert.deepEqual(names.sort(), Object.keys({ mode, ...args }).sort(), mode + " inputs");
    await key("exe");
    for (const [id, result] of Object.entries(expected)) {
      const node = lcd.locator("[data-finance-result=" + id + "]");
      await node.waitFor();
      assert.equal(await node.textContent(), result, mode + "." + id);
    }
    await key("prev");
  }
  console.log("Financial OK: " + Object.keys(financialExamples).length + " modes, inputs and answers.");
  await pick("sheet");
  const cell = addr => lcd.locator("[data-address=" + addr + "]").first();
  const put = async (addr, expression, value) => {
    await cell(addr).click();
    await lcd.locator("[data-field=source]").fill(expression);
    await key("exe");
    await page.waitForFunction(([addr, prefix]) => document.querySelector(
      "#sciLcd [data-address=" + addr + "]")?.textContent?.trim().startsWith(prefix),
      [addr, value.startsWith("≈") ? numbers(value)[0].slice(0, 7) : value]);
    verify(addr + " " + expression, await cell(addr).textContent(), value);
  };
  await put("A1", "2", "2");
  await put("A2", "4", "4");
  await put("A3", "6", "6");
  for (const [expr, value] of sheetExamples) await put("B1", expr, value);
  for (const [addr, source] of [["A1", "=1/0"], ["B1", "=A1+2"]]) {
    await cell(addr).click();
    await lcd.locator("[data-field=source]").fill(source);
    await key("exe");
    await lcd.locator('[data-address="' + addr + '"][data-sheet-error]').waitFor();
  }
  await put("C1", "=IF(1,7,A1)", "7");
  await cell("B1").click();
  await lcd.locator('[data-sheet-jump="A1"]:visible').click();
  const source = lcd.locator("[data-field=source]");
  assert.equal(await source.inputValue(), "=1/0");
  await source.fill("3");
  await key("exe");
  await lcd.locator('[data-sheet-jump="B1"]:visible').click();
  assert.equal(await cell("B1").textContent(), "5");
  assert.equal(await cell("B1").getAttribute("data-sheet-error"), null);
  console.log("Spreadsheet OK: " + sheetExamples.length + " cell formulas, conditional and repair.");
}

// Keep live labels and the actual input in sync when the user switches
// languages. Rebuilding the form would lose the draft, selection or focus.
async function checkSheetLanguage(page) {
  const lcd = page.locator("#sciLcd");
  const field = lcd.locator("[data-field=source]");
  const pick = addr => lcd.locator('[data-address="' + addr + '"]').click();
  const choose = async lang => {
    await page.evaluate(code => {
      const menu = document.getElementById("settingsLangSelect");
      menu.value = code;
      menu.dispatchEvent(new Event("change", { bubbles: true }));
    }, lang);
    await page.waitForFunction(code => document.documentElement.lang === code, lang);
  };
  for (const [addr, source] of [["A8", "=1/0"], ["B8", "=A8+2"]]) {
    await pick(addr);
    await field.fill(source);
    await page.locator('[data-key-id="exe"]').click();
    await lcd.locator('[data-address="' + addr + '"][data-sheet-error]').waitFor();
  }
  await pick("B8");
  for (const [lang] of languageMenu) {
    await choose(lang);
    const labels = I18N_CATALOGS[lang];
    assert.equal(await field.evaluate(f => f.closest("label").querySelector("span").textContent), labels["lcd.formula"]);
    assert.equal(await lcd.locator('[data-sheet-jump="A8"]').textContent(), labels["lcd.sheetGo"].replace("{{cell}}", "A8"));
    assert.equal(await field.inputValue(), "=A8+2");
  }
  await field.fill("=A8+21");
  await field.focus();
  await field.evaluate(f => f.setSelectionRange(2, 4));
  for (const lang of ["ja", "ar", "en"]) {
    await choose(lang);
    assert.deepEqual(await field.evaluate(f => [f.value, f.selectionStart, f.selectionEnd,
      document.activeElement === f, f.hasAttribute("aria-invalid")]), ["=A8+21", 2, 4, true, false]);
    assert.equal(await lcd.locator("[data-sheet-jump]").count(), 0);
  }
  console.log("Spreadsheet labels and repair links in all languages, draft and selection preserved.");
}

async function checkStatistics(page) {
  const lcd = page.locator("#sciLcd");
  const press = key => page.locator('[data-key-id="' + key + '"]').click();
  await press("home");
  await lcd.locator("[data-app=stat]").click();
  await lcd.locator("[data-stat-field=csv]").setInputFiles({
    name: "pairs.csv", mimeType: "text/csv", buffer: Buffer.from("1,3\n2,5\n3,7\n4,9\n"),
  });
  await lcd.locator("[data-stat-cell]").filter({ hasText: "9" }).first().waitFor();
  await press("next");
  await lcd.locator("[data-stat-action=choose-summaryStats]").click();
  await lcd.locator("[data-stat-field=summaryKind]").selectOption("linearAxB");
  assert.equal(await lcd.locator("[data-stat-field=model]").inputValue(), "linearAxB");
  await lcd.locator("[data-stat-field=forecast]").fill("5");
  await press("exe");
  for (const [key, expected] of Object.entries({ coefficient0: 2, coefficient1: 1, mse: 0, forecast: 11 })) {
    const output = lcd.locator("[data-stat-result=" + key + "]");
    await output.waitFor();
    assert.equal(await output.innerText(), String(expected), key);
  }
  const chart = lcd.locator("svg[data-stat-plot]");
  await chart.waitFor();
  assert.equal(await chart.locator("circle.stat-mark").count(), 4);
  assert.match(await chart.locator("path.stat-line").first().getAttribute("d"), /[LM].*[LM]/);
  assert(!/NaN|Infinity|undefined|not defined/.test(await lcd.innerText()));
  console.log("Offline Statistics OK: four paired values, line, coefficients, MSe and prediction.");
}

// Both distribution formats use the compact templates. The independently
// published HTML remains the reference for all elements, SVG namespaces,
// alternate text and image bytes. Only the dialog has a return button.
async function compareReaders(page) {
  const published = await page.context().newPage();
  const separate = await page.context().newPage();
  const source = pathToFileURL(resolve("web/manual/index.html")).href;
  const url = pathToFileURL(resolve("target/web/manual/index.html")).href;
  const signature = tab => tab.evaluate(async () => {
    const root = document.querySelector(".reader-live").cloneNode(true);
    root.querySelector("[data-return]").removeAttribute("hidden");
    const markup = new XMLSerializer().serializeToString(root);
    const bytes = new TextEncoder().encode(markup);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest));
  });
  try {
    await published.goto(source + "?lang=en");
    await separate.goto(url + "?lang=en");
    await page.locator("#manualTopBtn").click();
    await page.locator(".reader-dialog[open]").waitFor();
    for (const tab of [published, separate, page]) {
      await tab.locator(".reader-live .reader-pane").waitFor();
      assert.equal(await tab.locator("template[data-reader-forms]").count(), tab === published ? 0 : 1);
    }
    for (const [lang] of languageMenu) {
      for (const tab of [published, separate, page]) {
        await tab.locator(".reader-lang-select").selectOption(lang);
        await tab.locator('.reader-live .reader-pane[lang="' + lang + '"]').waitFor();
      }
      const reader = published.locator(".reader-live");
      const powers = reader.locator('[data-anchor="expressions--powers"] + p + div tbody tr');
      assert.deepEqual(await powers.evaluateAll(rows => rows.map(r => Array.from(r.cells, c => c.textContent))), [
        ["x^23", "x²³", "8388608"], ["x^2^3", "x^(2³)", "256"], ["(x^2)^3", "(x²)³", "64"],
      ], lang + " graph powers");
      const listHeading = reader.locator('[data-anchor="memory--functions"]');
      assert.equal(await listHeading.count(), 1, lang + " missing list reference");
      const listRows = reader.locator('[data-anchor="memory--functions"] + .reader-illustrated + .reader-table-wrap tbody tr');
      assert.deepEqual(await listRows.evaluateAll(rows => rows.map(r => Array.from(r.cells, c => c.textContent))), [
        ["sin({30,45,60})", "≈ {0.5, 0.70710678, 0.86602540}"],
        ["sin(30 × List 1)", "≈ {0.5, 0.86602540, 1}"],
        ["sin(30 × List 1[1])", "0.5"], ["sqrt({1,4,9})", "{1, 2, 3}"], ["List Ans[2]", "2"],
      ], lang + " list answers");
      assert.equal(await reader.locator('[data-anchor="memory--real"] + ul bdi').count(), 26);
      const paging = await reader.locator('[data-anchor="memory--rows"] + .reader-illustrated').textContent();
      assert(paging.includes(I18N_CATALOGS[lang]["sci.copyAnswer"]) && paging.includes("Seq(X,X,1,31)^2"), lang);
      const listKeys = await reader.locator('[data-anchor="memory--rows"] + .reader-illustrated + p').textContent();
      for (const key of ["FORMAT", "21–30", "VARIABLE", "List 1–26", "List Ans", "× 2 EXE"])
        assert(listKeys.includes(key), lang + " missing " + key);
      const errorList = reader.locator('[data-anchor="memory--functions"] + .reader-illustrated + .reader-table-wrap + .reader-note strong bdi');
      assert.equal(await errorList.textContent(), "tan({0,90}) → List 1");
      assert.equal(await errorList.getAttribute("dir"), "ltr");
      const guide = reader.locator('[data-anchor="calculus--endpoint"]');
      assert.equal(await guide.textContent(), I18N_CATALOGS[lang]["sci.improper"]);
      const [step, limits] = await guide.evaluate(h => [h.nextElementSibling.textContent, h.nextElementSibling.nextElementSibling.textContent]);
      assert(step.includes("1/sqrt(x)") && step.includes(I18N_CATALOGS[lang]["sci.areaOpen"]), lang + " endpoint action");
      assert(limits.includes("−2") && limits.includes("1/x"), lang + " reversed interval");
      const reference = await signature(published);
      assert.deepEqual(await signature(page), reference, lang + " embedded reader mismatch");
      assert.deepEqual(await signature(separate), reference, lang + " separate reader mismatch");
    }
    await page.locator(".reader-live [data-return]").click();
    await page.locator(".reader-dialog").waitFor({ state: "hidden" });
    console.log("Reader parity OK in all " + languageMenu.length + " languages.");
  } finally {
    await separate.close();
    await published.close();
  }
}

async function interruptedOpening(page) {
  // Reproduce an expensive assembly without depending on the runner's CPU.
  // Use the real controls, renderer, history and asynchronous paint callbacks.
  const start = (lang, action) => page.evaluate(async ({ lang, action }) => {
    const trigger = document.getElementById("manualTopBtn");
    trigger.focus();
    const original = performance.now.bind(performance);
    let offset = 0;
    try {
      performance.now = () => original() + (offset += 100);
      if (lang === "en") trigger.click();
      else window.dispatchEvent(new CustomEvent("pcalc-open-manual", { detail: { lang } }));
    } finally {
      delete performance.now;
    }
    const card = document.querySelector(".reader-dialog[open] .pct-opening");
    if (!card) return null;
    const meter = card.querySelector("progress");
    const first = [meter.value, meter.max, card.lang, card.querySelector(".launch-label").textContent];
    if (action === "read") {
      const stages = [meter.value];
      const dialog = card.closest("dialog");
      await new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (stages.at(-1) !== meter.value) stages.push(meter.value);
          if (!card.isConnected) {
            clearTimeout(timer);
            observer.disconnect();
            resolve();
          }
        });
        const timer = setTimeout(() => {
          observer.disconnect();
          reject(Error("Manual remained busy"));
        }, 8000);
        observer.observe(dialog, { childList: true, subtree: true, attributes: true, attributeFilter: ["value"] });
      });
      dialog.querySelector("[data-return]").click();
      return stages;
    }
    if (action === "button") card.querySelector("button").click();
    if (action === "cancel") card.closest("dialog").dispatchEvent(new Event("cancel", { cancelable: true }));
    if (action === "back") history.back();
    return first;
  }, { lang, action });
  for (const [lang, action] of [["en", "button"], ["ar", "cancel"], ["ja", "back"]]) {
    const first = await start(lang, action);
    assert.deepEqual(first?.slice(0, 3), [1, 3, lang]);
    assert(first[3].length);
    await page.locator(".reader-dialog").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !location.hash && document.activeElement?.id === "manualTopBtn");
    assert.equal(await page.locator(".reader-dialog .pct-opening, .reader-dialog [aria-busy=true]").count(), 0);
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
  }
  assert.deepEqual(await start("it", "read"), [1, 2]);
  await page.locator(".reader-dialog").waitFor({ state: "hidden" });
}

async function navigation(page) {
  const loc = selector => page.locator(selector);
  const key = value => page.keyboard.press(value);
  const tick = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const anchor = async (value) => {
    await page.waitForFunction(id => document.querySelector(".reader-live nav [aria-current]")?.dataset.id === id, value);
  };
  const set = (selector, value) => loc(selector).selectOption(value);
  const focus = selector => loc(selector).evaluate(el => el === document.activeElement);
  const host = () => page.evaluate(() => {
    const { lang, dir, dataset: { theme, scale, contrast } } = document.documentElement;
    return { lang, dir, theme, scale, contrast, title: document.title, hash: location.hash };
  });
  const initial = await host();
  await key("F1");
  await loc("#shortcutsModal").waitFor();
  await key("Escape");
  await loc("#shortcutsModal").waitFor({ state: "hidden" });
  await loc("#manualTopBtn").click();
  const reader = loc(".reader-dialog");
  await reader.waitFor();
  await loc(".reader-live [data-contents]").waitFor();
  await key("/");
  const search = loc(".reader-live nav input");
  assert(await focus(".reader-live nav input"));
  await search.fill("does-not-exist-122345");
  assert(await loc("[data-empty]").isVisible());
  await key("Escape");
  assert.equal(await search.inputValue(), "");
  assert(await reader.isVisible());
  await search.fill("RanNorm#");
  assert(await loc('nav a[data-id="functions"] .reader-snippet').isVisible());
  await key("Enter");
  await loc(".reader-hit").waitFor();
  assert.match(await loc(".reader-hit").innerText(), /RanNorm#/);
  const fragment = (await host()).hash;
  assert.match(fragment, /^#\/manual\/functions--/);
  await anchor("functions");
  const sub = loc("[data-outline] a").nth(1);
  const section = await sub.getAttribute("data-chapter");
  await sub.click();
  assert.equal((await host()).hash, "#/manual/" + section);
  await page.goBack();
  await page.waitForFunction(hash => location.hash === hash, fragment);
  await page.goForward();
  await page.waitForFunction(hash => location.hash === hash, "#/manual/" + section);
  await loc('nav a[data-id="scientific"]').click();
  await anchor("scientific");
  const decks = new Set();
  for (const finish of ["obsidian", "retro", "daylight"]) {
    await set("[data-finish]", finish);
    const size = await loc("[data-deck] img").evaluate(async img => {
      await img.decode();
      return img.src.length;
    });
    decks.add(size);
  }
  assert.equal(decks.size, 3);
  await loc("[data-deck]").click();
  assert(await focus("[data-close-photo]"));
  await loc("[data-zoom]").click();
  assert(await loc(".reader-photo.unscaled img").isVisible());
  await key("Escape");
  await loc(".reader-zoom").waitFor({ state: "hidden" });
  assert(await reader.isVisible() && await focus("[data-deck]"));
  await set("[data-theme-select]", "retro");
  assert.equal((await host()).theme, "retro");
  assert.equal(await loc("[data-finish]").inputValue(), "daylight");
  await set(".reader-lang-select", "ar");
  assert.equal((await host()).dir, "rtl");
  assert.equal(await loc("[data-finish]").inputValue(), "daylight");
  await page.setViewportSize({ width: 390, height: 844 });
  await tick();
  await loc("article[data-id=scientific] [data-find]").click();
  await loc(".reader-index-dialog").waitFor();
  await loc('nav a[data-id="distribution"]').click();
  await anchor("distribution");
  await loc("article[data-id=distribution] [data-magnify]").first().click();
  await loc(".reader-zoom").waitFor();
  await key("Escape");
  await loc(".reader-zoom").waitFor({ state: "hidden" });
  await loc("[data-return]").click();
  await reader.waitFor({ state: "hidden" });
  assert.deepEqual(await host(), initial);
  assert(await page.evaluate(() => document.activeElement !== document.body && document.activeElement.getClientRects().length > 0));
  await loc("#sciPhoneWorkspaces").click();
  await loc("#manualTopBtn").click();
  await reader.waitFor();
  await loc(".reader-live .reader-pane").waitFor();
  await page.evaluate(() => {
    const pane = document.querySelector(".reader-live");
    const input = pane.querySelector("nav input");
    input.value = "RanNorm#";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    pane.querySelector("details").open = true;
  });
  assert(await loc(".reader-live .reader-snippet").count());
  await loc(".reader-category [data-leave]").first().click();
  await reader.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await tick();
  await loc("#manualTopBtn").click();
  await reader.waitFor();
  await loc(".reader-rail [data-leave]").waitFor();
  assert.equal(await search.inputValue(), "");
  assert.equal(await loc(".reader-live .reader-snippet, .reader-live details[open]").count(), 0);
  await loc(".reader-rail [data-leave]").click();
  await reader.waitFor({ state: "hidden" });
  assert(await focus("#manualTopBtn"));
  const url = pathToFileURL(resolve("target/web/manual/index.html")).href;
  await page.goto(url + "?lang=en#trials-sheets");
  await anchor("spreadsheet");
  await page.evaluate(() => { location.hash = "#shortcuts-privacy"; });
  await anchor("shortcuts");
  await loc(".reader-about").click();
  await anchor("about-credits");
  await page.emulateMedia({ media:"print" });
  const credits = page.locator(".reader-live article[data-id=about-credits]");
  assert.equal(await credits.evaluate(el => getComputedStyle(el).breakInside), "avoid");
  assert(await credits.locator(".reader-related a").first().isVisible());
  await page.emulateMedia({ media:"screen" });
  const totals = { screenshots: 0, anchors: 0, links: 0 };
  let expected;
  for (const [lang] of languageMenu) {
    await set(".reader-lang-select", lang);
    await tick();
    const { shots, anchors, links, missing, chapters } = await page.evaluate(async () => {
      const root = document.querySelector(".reader-live");
      const shots = [...root.querySelectorAll("[data-plate] img")];
      await Promise.all(shots.map(async img => {
        img.loading = "eager";
        await img.decode();
        if (!(img.alt && img.naturalWidth === Number(img.getAttribute("width")) &&
          img.naturalHeight === Number(img.getAttribute("height")))) throw Error(img.alt);
      }));
      const ids = selector => [...root.querySelectorAll(selector)];
      const chapters = ids("article").map(a => a.dataset.id);
      const anchors = ids("article [data-anchor]").map(h => h.dataset.anchor);
      const destinations = new Set([...chapters, ...anchors]);
      const links = ids("a[data-chapter]").map(a => a.dataset.chapter);
      return { shots: new Set(shots.map(s => s.closest("[data-plate]").dataset.plate)).size,
        anchors, links: links.length, missing: links.filter(id => !destinations.has(id)), chapters };
    });
    if (lang === "ar") {
      const samples = await page.locator(".reader-live article bdi[dir=ltr]").allTextContents();
      for (const phrase of ["−2", "−50", "−9999", "n − 1", "t = π/2", "x = 3", "10.25%", "25 − 9 = 16"])
        assert(samples.includes(phrase), phrase);
      assert(!await page.locator(".reader-live article").evaluateAll(articles =>
        articles.some(article => article.textContent.includes("`"))));
    }
    assert.deepEqual(chapters, chapterOrder);
    assert.deepEqual(missing, []);
    assert.equal(shots, 73);
    for (const anchor of ["percentage--bill", "percentage--rate", "spreadsheet--fault", "spreadsheet--address",
      "statistics-lab--test-mean", "statistics-lab--mean-range",
      "statistics-lab--counts", "statistics-lab--one-way", "statistics-lab--two-way",
      "scientific-graph-table--roots", "expressions--implicit"]) assert(anchors.includes(anchor), lang + " " + anchor);
    const bill = page.locator(".reader-live article[data-id=percentage]");
    const labels = I18N_CATALOGS[lang];
    const inference = page.locator(".reader-live article[data-id=statistics-lab]");
    const tail = "t = 1 · df = 1 · p = 0.5".replace(".", getLocaleMeta(lang).decimal);
    const bounds = "95" + (lang === "ar" ? "٪" : "%") +
      " · ≈ [48.04 … 51.96]".replaceAll(".", getLocaleMeta(lang).decimal);
    for (const [id, expected] of [["stat-tails", tail], ["stat-interval", bounds]]) {
      assert.equal(await inference.locator("[data-plate=" + id + "] img").getAttribute("alt"), expected, lang);
    }
    const text = await inference.textContent();
    for (const term of [labels["lab.meanDifference"], labels["lab.isolate"], "F = 100", "F = 1201", "F = 49", "A[1]"])
      assert(text.includes(term), lang + " " + term);
    assert.equal(await inference.locator("[data-plate=stat-groups] img").getAttribute("alt"),
      "B = 0 → 0, 10, 20 · B = 1 → 2, 13, 22", lang);
    const split = "1 × 3.34 + 2 × 3.33 = 10.00".replaceAll(".", getLocaleMeta(lang).decimal);
    assert.equal(await bill.locator("[data-plate=bill] img").getAttribute("alt"), split);
    const small = "+0.0001".replace(".", getLocaleMeta(lang).decimal) + (lang === "ar" ? "٪" : "%");
    assert.equal(await bill.locator("[data-plate=percent-small] img").getAttribute("alt"),
      "1000000 → 1000001 · " + small, lang);
    const billText = await bill.textContent();
    assert(billText.includes("−100") && billText.includes("−80") && billText.includes("−20%"), lang);
    for (const label of ["pct.paymentGroups", "pct.averageShare", "percent.tip.title",
      "percent.change.digits", "action.copySteps", "label.history"])
      assert(billText.includes(labels[label]), lang + " " + label);
    const sheet = await page.locator(".reader-live article[data-id=spreadsheet]").textContent();
    for (const sample of [labels["lcd.sheetGo"].replace("{{cell}}", "A1"),
      labels["lcd.sheetBack"].replace("{{cell}}", "B1"), "=IF(1,7,A1)", "=2*E2", "=2E2", "=A1+2"])
      assert(sheet.includes(sample), lang + " " + sample);
    const cycles = page.locator(".reader-live article[data-id=scientific-graph-table]");
    assert(anchors.includes("scientific-graph-table--cycles"), lang);
    const cycleText = await cycles.textContent();
    const upper = ["fr","it","ru","pt-BR","tr","de","es"].includes(lang) ? "0,001953125" : "0.001953125";
    for (const item of ["sin(1024*pi*x)", "2/π ≈ 0.6366198", "T = 1/512", upper,
      labels["graph.absoluteIntegral"], labels["graph.oneCycle"], labels["graph.viewBack"]])
      assert(cycleText.includes(item), lang + " missing " + item);
    assert.equal(await cycles.locator("[data-plate=graph-band] img").getAttribute("alt"), "y ∈ [−1, 1] · 0 ≤ x ≤ 1");
    assert.equal(await cycles.locator("[data-plate=graph-cycle] img").getAttribute("alt"), "y = sin(1024πx) · T = 1/512");
    const shared = page.locator(".reader-live article[data-id=dynamic-graph]");
    assert(anchors.includes("distribution--tails"));
    const distribution = page.locator(".reader-live article[data-id=distribution]");
    const tailText = await distribution.textContent();
    for (const item of ["t(ν)", "P(X > x)", "ν = 999", "x = 100", "5.60646 × 10⁻⁵²³", "p*10^523", "< 1 × 10⁻⁹⁹⁹⁹"])
      assert(tailText.includes(item), lang + " missing " + item);
    assert(anchors.includes("dynamic-graph--playback"));
    const decimal = ["fr", "de", "it", "es", "pt-BR", "ru", "tr"].includes(lang) ? "," : ".";
    const tenth = i => "0" + decimal + i;
    assert.equal(await shared.locator("[data-plate=sweep] img").getAttribute("alt"),
      "A+B*x · A = 1 · B = 0 → " + tenth(3) + " · ΔB = " + tenth(1));
    const frames = shared.locator("table").filter({ hasText: "y (x = 2)" });
    assert.deepEqual(await frames.locator("tbody tr th bdi").allTextContents(), ["0", tenth(1), tenth(2), tenth(3)]);
    assert.deepEqual(await frames.locator("tbody tr td:last-child bdi").allTextContents(),
      ["1", "1" + decimal + "2", "1" + decimal + "4", "1" + decimal + "6"]);
    assert(anchors.includes("dynamic-graph--ranges"));
    assert.equal(await shared.locator("[data-plate=moving-region] img").getAttribute("alt"),
      "A = −1 · y > x − 1 · −1 ≤ x ≤ 1 · x = 2");
    const relations = shared.locator("table").filter({ hasText: "A*x+B,[B=1,2]" });
    assert.deepEqual(await relations.locator("tbody tr th bdi").allTextContents(),
      ["y>A+x,[-1,1]", "x=2", "A+x,[-1,1]", "A*x+B,[B=1,2]"]);
    assert.deepEqual(await relations.locator("tbody tr td bdi").allTextContents(),
      ["x = 0", "(0, 0)", "(0, −1)", "−2", "0", "−1 ≤ x ≤ 0", "y = −x + 1", "y = −x + 2"]);
    assert.equal(await relations.getByRole("rowheader").count(), 3);
    assert.equal(await relations.getByRole("columnheader").count(), 2);
    assert.equal(await relations.getByRole("cell").count(), 3);
    assert(anchors.includes("dynamic-graph--shared"));
    const caption = await shared.locator("[data-plate=graph-drafts] img").getAttribute("alt");
    assert(caption.includes("A*x^2") && caption.endsWith("x+4"));
    const choices = shared.locator("table").filter({ hasText: "x+4" });
    assert.equal(await choices.locator("tbody tr").count(), 2);
    assert.deepEqual(await choices.locator("tbody tr td bdi").allTextContents(), ["x+4", "A*x^2"]);
    const fractions = page.locator(".reader-live article[data-id=expressions]");
    assert.equal(await fractions.locator("svg.reader-fraction-key[aria-label]").count(), 4);
    assert.equal(await fractions.locator("[data-plate=mixed-number] img").getAttribute("alt"), "3 × 2¼ = 27/4");
    const controls = fractions.locator("table").filter({ has: page.locator("svg.reader-fraction-key") });
    assert.deepEqual(await controls.locator("tbody tr td:last-child").allTextContents(), ["27/4", "−9/4", "9", "1/4"]);
    const registerTable = page.locator(".reader-live article[data-id=matrices] table")
      .filter({ hasText: "Vct Ans" });
    assert.equal(await registerTable.locator("tbody tr").count(), 4);
    assert.deepEqual(await registerTable.locator("tbody tr").last().locator("th, td").allTextContents(),
      ["det([1,2;3,4]) = −2", "[1,0;0,1]", "[1,0,0]"]);
    assert.equal(new Set(anchors).size, anchors.length, lang);
    expected ??= anchors;
    assert.deepEqual(anchors, expected, lang);
    totals.screenshots += shots;
    totals.anchors += anchors.length;
    totals.links += links;
  }
  console.log("Manual navigation OK:", totals);
}

// A short key sequence can fit in a paragraph but overrun its last
// line when the border is repeated across wrapped fragments.
async function checkSmallType(page) {
  const url = pathToFileURL(resolve("target/web/manual/index.html")).href;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + "?lang=en&theme=terminal&scale=150#expressions--order");
  for (const [lang] of languageMenu) {
    await page.locator(".reader-live .reader-lang-select").selectOption(lang, { force: true });
    await page.locator('.reader-live .reader-pane[lang="' + lang + '"]').waitFor();
    const issues = await page.evaluate(async () => {
      await document.fonts.ready;
      const root = document.querySelector(".reader-live");
      const lines = [...root.querySelectorAll("article p")];
      if (!lines.length || document.documentElement.dataset.scale !== "150") return ["missing large text"];
      const errors = lines.filter(p => p.scrollWidth > p.clientWidth + 2).map(p => p.textContent.slice(0, 50));
      for (const unit of root.querySelectorAll("article p :is(kbd,bdi)")) {
        const next = unit.nextSibling;
        if (next?.nodeType !== Node.TEXT_NODE || !/^[.,!?،؛؟。，！？、：:;…%)）»”」』]/u.test(next.textContent)) continue;
        const rect = [...unit.getClientRects()].at(-1);
        if (!rect) continue;
        const range = document.createRange();
        range.setStart(next, 0);
        range.setEnd(next, 1);
        if (range.getBoundingClientRect().top >= rect.bottom) errors.push(unit.textContent + next.textContent[0]);
      }
      return errors;
    });
    assert.deepEqual(issues, [], lang + " reader paragraph width and punctuation");
  }
  console.log("Manual large text OK: paragraph widths and punctuation in all languages.");
}

export async function checkReference() {
  const browser = await chromium.launch({ executablePath: findLocalBrowser(), args: ["--mute-audio"] });
  try {
    const context = await browser.newContext({ offline: true, viewport: { width: 1504, height: 950 } });
    const problems = [];
    context.on("page", page => {
      page.setDefaultTimeout(8000);
      page.on("pageerror", error => problems.push(error.message));
      page.on("request", request => { if (/^https?:/.test(request.url())) problems.push(request.url()); });
    });
    const page = await context.newPage();
    const app = pathToFileURL(resolve("target/web-single/portable-calculator-tool.html")).href;
    await page.goto(app + "?lang=en&view=scientific");
    await page.locator('html[data-engine-ready="true"]').waitFor({ state: "attached" });
    await interruptedOpening(page);
    await compareReaders(page);
    const { entries, panels } = await answers(page);
    console.log("Offline answer tables OK: " + entries + " CATALOG examples, " + panels + " menu results.");
    await checkForms(page);
    await checkSheetLanguage(page);
    await checkStatistics(page);
    await navigation(page);
    await checkSmallType(page);
    assert.deepEqual(problems, []);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await checkReference();

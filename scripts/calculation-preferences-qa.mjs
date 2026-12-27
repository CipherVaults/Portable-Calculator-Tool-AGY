// Run against the packaged worksheet. No system clipboard or saved profile.
import assert from "node:assert/strict";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

export async function verifyCalculationPreferences(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { async writeText(text) { window.answerCopy = text; } } });
  });
  const input = page.locator("#sciExprInput");
  const menu = page.locator("#sciLcdMenu");
  const panel = page.locator("#sciWbSettings");
  const key = async (...names) => {
    for (const name of names) await page.locator('[data-key-id="' + name + '"]').click();
  };
  const done = () => page.locator("#companionSettingsBtn").click();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
  const saved = () => page.waitForSelector("html[data-session-state=saved]");
  const ready = () => page.waitForSelector("html[data-engine-ready=true]");
  const exact = page.locator("#sciExactDisplay");
  const display = page.locator("#sciDisplay");
  const primary = page.locator(".sheet-value");
  let count = 0;
  const submit = async (source, approximate = false) => {
    await input.fill(source);
    if (approximate) await key("shift");
    await key("exe");
    await page.waitForFunction(([n, text]) => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return doc?.worksheet.length === n && doc.worksheet.at(-1).source === text;
    }, [++count, source]);
    return state();
  };
  const check = async (expected, structured = false) => {
    assert.equal(await exact.isVisible(), structured, expected);
    assert.equal(structured ? await exact.getAttribute("aria-label") : await display.textContent(), expected);
    assert.equal(await primary.getAttribute("aria-label"), expected);
  };
  const copy = async text => {
    await page.evaluate(() => { window.answerCopy = null; });
    await page.locator("[data-sheet-action=copy]").click();
    await page.waitForFunction(() => window.answerCopy !== null);
    assert.equal(await page.evaluate(() => window.answerCopy), text);
  };
  const format = async label => {
    await key("shift", "format");
    await menu.locator("button").filter({ hasText: label }).click();
  };
  try {
    await page.goto(server.url + "/?view=scientific&lang=en");
    await ready();
    const before = await submit("7/3");
    await check("7/3", true);
    await key("settings", "3", "5", "2", "back");
    await check("2 1/3", true);
    await copy("7/3");
    await saved();
    assert.deepEqual((await state()).worksheet, before.worksheet);
    await format("Improper fraction");
    await check("7/3", true);
    await submit("-7/3");
    await check("-2 1/3", true);
    await submit("1/3");
    await check("1/3", true);
    await submit("7.0/3");
    assert.equal(await display.textContent(), "2.333333333");
    assert.equal(await page.locator(".sheet-other").getAttribute("aria-label"), "2 1/3");
    await submit("Ans+1");
    assert.equal(await display.textContent(), "3.333333333");
    await key("format");
    await check("3 1/3", true);
    await submit("7/3", true);
    assert.equal(await exact.isVisible(), false);
    await submit("10/3");
    await check("3 1/3", true);
    const root = await submit("sqrt(2)");
    await check("sqrt(2)", true);
    await done();
    await panel.locator("[data-setting=number]").click();
    await panel.locator("[data-setting=rootPi]").click();
    await done();
    assert.equal(await display.textContent(), "1.414213562");
    assert.equal(await page.locator(".sheet-other").count(), 0);
    await page.locator("#sciMoreDigits").click();
    assert.equal(await display.getAttribute("aria-label"), "≈ " + root.calculator.ans);
    await copy(root.calculator.ans);
    await saved();
    assert.deepEqual((await state()).worksheet, root.worksheet);
    const square = await submit("Ans*Ans");
    assert.equal(square.calculator.ans, "2");
    assert.match(await page.locator(".sheet-equation").first().textContent(), /≈ 1\.414/);
    await submit("pi/6");
    assert.equal(await display.textContent(), "0.5235987756");
    assert.equal(await page.locator(".sheet-other").count(), 0);
    await key("shift", "format");
    assert.equal(await menu.getByText("Exact", { exact: true }).count(), 0);
    await key("back", "settings", "3", "7", "back", "back");
    await saved();
    await page.reload();
    await ready();
    const restored = await state();
    assert.equal(restored.options.fractionResult, "mixed");
    assert.equal(restored.options.rootPi, false);
    assert.equal(restored.options.engineeringSymbols, true);
    assert.equal(await exact.isVisible(), false);
    await submit("7/3");
    await check("2 1/3", true);
    for (const [source, expected] of [
      ["1000", "1\u00a0k"], ["-1250000", "-1.25\u00a0M"], ["1e-3", "1\u00a0m"],
      ["1e-6", "1\u00a0μ"], ["1e-15", "1\u00a0f"], ["1e18", "1\u00a0E"],
    ]) {
      const doc = await submit(source);
      await check(expected);
      await copy(doc.calculator.ans);
    }
    await key("settings", "3", "6", "back", "back");
    await submit("pi/6");
    await check("pi/6", true);
    const value = await submit("1234");
    await check("1.234\u00a0k");
    for (const [item, expected] of [
      ["Engineering", "1.234 × 10^3"], ["Engineering", "1234 × 10^0"],
      ["Reverse ENG", "1.234 × 10^3"], ["Reverse ENG", "0.001234 × 10^6"],
    ]) {
      await format(item);
      await check(expected);
      await saved();
      assert.deepEqual((await state()).worksheet, value.worksheet);
    }
    const doubled = await submit("Ans*2");
    assert.equal(doubled.calculator.ans, "2468");
    await check("2.468 × 10^3");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

export async function verifyCalculationPreferenceMenus(browser, server) {
  for (const lang of SHIPPING_LOCALES) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    try {
      await page.goto(server.url + "/?view=scientific&scale=150&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await page.locator("#phoneCompanionBtn").click();
      await page.locator("#companionSettingsBtn").click();
      const panel = page.locator("#sciWbSettings");
      await panel.locator("[data-setting=number]").click();
      const choices = await panel.locator("button").evaluateAll(buttons => buttons.map(node =>
        [node.dataset.setting, node.getAttribute("aria-pressed"), node.scrollWidth <= node.clientWidth + 1]));
      assert.deepEqual(choices.slice(4), [
        ["fractionResult", null, true], ["rootPi", "true", true], ["engineeringSymbols", "false", true],
      ], lang);
      assert.doesNotMatch(await panel.innerText(), /\{\{|\bsci\.|undefined|\[object Object\]/);
      await panel.locator("[data-setting=engineeringSymbols]").click();
      assert.equal(await panel.locator("[data-setting=engineeringSymbols]").getAttribute("aria-pressed"), "true");
      await panel.locator("[data-setting=fractionResult]").click();
      const values = await panel.locator("button").evaluateAll(rows => rows.map(row => row.getAttribute("aria-pressed")));
      assert.deepEqual(values, ["true", "false"]);
      await panel.locator("[data-setting=fractionResult]").last().click();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.options.fractionResult === "mixed");
    } finally { await page.close(); }
  }
}

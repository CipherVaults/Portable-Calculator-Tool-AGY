import assert from "node:assert/strict";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

export async function verifyLcdSettings(browser, server) {
  for (const [idx, lang] of SHIPPING_LOCALES.entries()) {
    const phone = ["es", "ru", "zh-Hans", "ko", "it", "tr"].includes(lang);
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      hasTouch: phone, isMobile: phone, reducedMotion: "reduce",
    });
    const faults = [];
    page.on("pageerror", e => faults.push(e.message));
    const pane = page.locator("#sciWbSettings");
    const menu = page.locator("#sciLcdMenu");
    const click = sel => page.locator(sel).first().click();
    const keys = key => click('[data-key-id="' + key + '"]');
    const open = async () => {
      if (!await page.locator("#sciRightWorkbench").isVisible()) await click("#phoneCompanionBtn");
    };
    const change = async (key, i = 0) => {
      const choice = pane.locator('[data-setting="' + key + '"]').nth(i);
      await choice.click();
    };
    const back = () => click("#companionBackBtn");
    const settings = () => click("#companionSettingsBtn");
    const ready = () => page.waitForSelector('html[data-engine-ready="true"]');
    const face = () => page.locator("#sciLcd").evaluate(lcd => {
      const { lcdFont, lcdSize, lcdLight } = lcd.dataset;
      return [lcdFont, lcdSize, lcdLight];
    });
    const deck = () => page.locator("[data-key-id=exe]").evaluate(k => [k.offsetWidth, k.offsetTop, k.offsetLeft]);
    const check = async () => {
      const result = await page.evaluate(() => {
        const large = document.querySelector("#sciWbSettings");
        const work = document.querySelector("#sciRightWorkbench");
        const small = document.querySelector("#sciLcdMenu");
        const rows = [...large.querySelectorAll("button")];
        const active = small.querySelector('[aria-current="true"]');
        const inBounds = (node, parent) => {
          const b = node.getBoundingClientRect(), p = parent.getBoundingClientRect();
          return b.width === 0 || (b.left >= p.left - 1 && b.right <= p.right + 1);
        };
        return [
          rows.length > 0 && rows.length === small.children.length,
          active?.dataset.setting === large.querySelector('[aria-current="true"]')?.dataset.setting,
          rows.every(el => el.clientHeight >= 42 && el.scrollWidth <= el.clientWidth + 1),
          rows.every(el => inBounds(el.querySelector(".instrument-marker"), el)),
          [...small.children].every(el => inBounds(el, small)),
          work.scrollWidth <= work.clientWidth + 1,
        ];
      });
      assert.deepEqual(result, Array(6).fill(true), lang + " settings alignment " + (await pane.locator("h2").textContent()));
    };
    try {
      const theme = ["terminal", "daylight", "retro"][idx % 3];
      await page.goto(server.url + "/?view=scientific&scale=150&lang=" + lang + "&theme=" + theme);
      await ready();
      await page.locator("[data-key-id=home]").click();
      await open();
      await settings();
      await check();
      await change("numbers");
      assert.equal(await pane.locator("kbd").count(), 0);
      assert.equal(await menu.locator("[data-option]").count(), 0);
      await change("numbers");
      await change("angle");
      await change("angle", 1);
      assert.equal(await pane.isVisible(), false);
      assert.ok((await page.locator("#sciLcdStatus").textContent()).includes("Rad"));
      await click("[data-launch-app=calculate]");
      await page.waitForFunction(() => !history.state?.companion);
      const input = page.locator("#sciExprInput");
      await input.fill("12+35");
      await input.evaluate(node => node.setSelectionRange(1, 3));
      const pos = await deck();
      const original = await page.locator("#sciLcdViewport").evaluate(node => parseFloat(getComputedStyle(node).fontSize));
      await open();
      await settings();
      await change("display");
      await check();
      for (const [key, value] of [["font", 1], ["font", 2], ["size", 2], ["light", 2]]) {
        await change(key);
        await change(key, value);
        await check();
        assert.equal(await pane.locator('[aria-pressed="true"]').count(), 1);
        await back();
      }
      assert.deepEqual(await face(), ["mono", "130", "84"]);
      await check();
      await back();
      await check();
      await settings();
      if (phone) {
        await click("#phoneInstrumentBtn");
        await page.waitForFunction(() => !history.state?.companion);
      }
      assert.deepEqual(await deck(), pos, lang + " shifted keys");
      assert.equal(await input.inputValue(), "12+35");
      assert.deepEqual(await input.evaluate(n => [n.selectionStart, n.selectionEnd]), [1, 3], lang + " settings moved caret");
      const large = await page.locator("#sciLcdViewport").evaluate(node => parseFloat(getComputedStyle(node).fontSize));
      assert.ok(Math.abs(large / original - 1.3) < 0.01);
      await page.waitForFunction(() =>
        JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.options.lcdLight === 84);
      await page.reload();
      await ready();
      assert.deepEqual(await face(), ["mono", "130", "84"]);
      assert.equal(await input.inputValue(), "12+35");
      await open();
      await settings();
      await change("display");
      await change("resetDisplay");
      assert.deepEqual(await face(), ["classic", "100", "100"]);
      await settings();
      assert.equal(await input.inputValue(), "12+35");
      assert.ok((await page.locator("#sciLcdStatus").textContent()).includes("Rad"));
      if (!phone) {
        await click("#companionPinBtn");
        await click("#sciWbTab-history");
        await keys("settings");
        await menu.waitFor();
        assert.equal(await pane.isVisible(), false);
        await settings();
        await pane.waitFor();
        await page.keyboard.press("End");
        assert.equal(await pane.locator(":focus").getAttribute("data-setting"), "holdDelete");
        await page.keyboard.press("ArrowUp");
        assert.equal(await pane.locator(":focus").getAttribute("data-setting"), "display");
        await page.keyboard.press("Enter");
        await page.keyboard.press("Escape");
        await pane.locator("[data-setting=display]").waitFor();
        await back();
        assert.equal(await page.locator("#sciRightWorkbench").getAttribute("data-panel"), "history");
        assert.equal(await menu.count(), 0);
        await keys("settings");
        const choices = menu.locator("button[data-setting]");
        await keys("up");
        assert.equal(await choices.last().getAttribute("aria-current"), "true");
        await keys("down");
        assert.equal(await choices.first().getAttribute("aria-current"), "true");
        await keys("2");
        await keys("1");
        assert.equal(await menu.locator('[data-setting=angle]').getAttribute("aria-current"), "true");
        await keys("back");
        assert.equal(await menu.count(), 0);
        assert.ok((await page.locator("#sciLcdStatus").textContent()).includes("Deg"));
        assert.equal(await input.inputValue(), "12+35");
      }
      assert.deepEqual(faults, [], lang);
    } finally { await page.close(); }
  }
  console.log("Instrument settings OK. Twelve locales at 150%, three finishes, linked navigation, independent history, shared LCD choices, draft, physical keys, reload and display reset.");
}

import assert from "node:assert/strict";
import { observeSound } from "./key-sound-qa.mjs";

// Exercise real keyboard, pointer and touch input. Observe the emitted signal,
// not a screenshot or the volume of the system playback device.
export async function verifyInstrumentPower(browser, server) {
  for (const [theme, finish, language] of [
    ["retro", "obsidian", "en"], ["terminal", "daylight", "ar"], ["daylight", "retro", "ja"],
  ]) {
    const touch = language !== "en";
    const reduce = language === "ar";
    const context = await browser.newContext({
      viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: touch, hasTouch: touch, reducedMotion: reduce ? "reduce" : "no-preference",
    });
    const errors = [];
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(observeSound);
      await page.goto(server.url + "/?view=scientific&theme=" + theme + "&lang=" + language);
      await page.waitForSelector("html[data-engine-ready=true]");
      const hit = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
      const button = id => "[data-key-id='" + id + "']";
      const key = async id => {
        const cap = page.locator(button(id));
        if (!await cap.getAttribute("aria-disabled")) return hit(button(id));
        // An off key has no accessible action. Exercise the actual hardware
        // surface by location, with full hit testing and trusted events.
        await cap.scrollIntoViewIfNeeded();
        const box = await cap.boundingBox();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
      };
      const sounds = () => page.evaluate(() => window.keyProbe.starts.length);
      const state = () => page.evaluate(() => [document.getElementById("sciLcd").dataset.power,
        document.getElementById("sciExprInput").value, document.getElementById("sciDisplay").textContent]);
      const lcd = page.locator("#sciLcd");
      const mark = lcd.locator(".lcd-signature");
      if (finish !== "obsidian") {
        if (touch) await hit("#sciPhoneWorkspaces");
        await hit("#settingsBtn");
        const jump = page.locator("#settingsSectionSelect");
        if (await jump.isVisible()) await jump.selectOption("scientific");
        else await hit("[data-settings-target=scientific]");
        await hit("[data-sci-finish-choice=" + finish + "]");
        await hit("#closeSettingsBtn");
        if (touch && await page.locator("#sciPhoneWorkspaces").getAttribute("aria-expanded") === "true")
          await hit("#sciPhoneWorkspaces");
      }
      await page.waitForFunction(() => window.keyProbe.decoded === 1);
      assert.equal(await page.locator("html").getAttribute("data-sci-finish"), finish);
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
      assert.equal(await page.evaluate(() => window.keyProbe.contexts), 0);
      await key("6");
      await key("times");
      await key("7");
      assert.equal(await sounds(), 6);
      const draft = await state();
      assert.equal(draft[1], "6*7");
      const off = ["off", ...draft.slice(1)];
      // Time the 900 ms mark on the calculator's clock. With actual
      // wall time, a busy runner can spend the whole interval checking
      // the image and locating a key before the first press even arrives.
      const now = Date.now();
      await page.clock.install({ time: new Date(now) });
      await page.clock.pauseAt(new Date(now + 10000));
      const signature = () => lcd.evaluate(node => node.hasAttribute("data-signature"));
      const powerDown = async () => {
        await key("shift");
        await key("ac");
        assert.deepEqual(await state(), off);
        assert.equal(await lcd.evaluate(node => node.inert), true);
        assert.equal(await signature(), true);
        assert.equal(await mark.isVisible(), true);
        const logo = mark.locator("img:visible");
        assert.equal(await logo.count(), 1);
        assert.equal(await logo.getAttribute("class"), "lcd-" + finish);
        assert.equal(await logo.evaluate(img => img.complete && img.naturalWidth > 0), true);
        assert.equal(await mark.evaluate(e => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight), true);
      };
      await powerDown();
      let before = await sounds();
      await page.clock.runFor(400);
      await key("8");
      assert.equal(await sounds(), before + 2, "sleep still has down and up");
      assert.deepEqual(await state(), off);
      assert.equal(await signature(), true, "ordinary presses cannot skip the mark");
      assert.equal(await mark.isVisible(), true);
      await key("on");
      assert.equal(await mark.isVisible(), false, "ON can interrupt it");
      assert.deepEqual(await state(), draft);
      await powerDown();
      // The previous timer would fire 500 ms into this second cycle.
      // A passive key must neither dismiss nor restart the new mark.
      await page.clock.runFor(400);
      await key("8");
      await page.clock.runFor(499);
      assert.equal(await signature(), true, "the second mark survives until 899 ms");
      assert.equal(await mark.isVisible(), true);
      await page.clock.runFor(1);
      assert.equal(await signature(), false, "the mark expires at 900 ms");
      await page.clock.resume();
      if (reduce) assert.equal(await mark.evaluate(el => getComputedStyle(el).transitionDuration), "0s");
      await mark.waitFor({ state: "hidden" });
      assert.equal(await lcd.evaluate(el => getComputedStyle(el).visibility), "visible");
      assert.equal(await page.locator(".instrument-key[aria-disabled=true]").count(), 49);
      before = await sounds();
      for (const id of ["page-up", "page-down", "shift", "ac", "home", "exe", "back"]) await key(id);
      assert.deepEqual(await state(), off);
      assert.equal(await sounds(), before + 14);
      if (!touch) {
        const five = page.locator(button("5"));
        const box = await five.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForSelector(button("5") + ".is-key-held");
        assert.equal(await sounds(), before + 15, "exactly one press before release");
        assert.equal(await five.evaluate(e => e.classList.contains("is-pointer-down")), true);
        await page.mouse.up();
        assert.equal(await sounds(), before + 16);
        await page.keyboard.press("9");
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("Alt+F2");
        assert.equal(await sounds(), before + 20);
        assert.deepEqual(await state(), off);
        // Keep the old finger down across an ON from another device.
        await page.mouse.down();
        await page.keyboard.press("Enter");
        await page.mouse.up();
      } else await key("on");
      assert.equal(await lcd.evaluate(node => node.inert), false);
      assert.deepEqual(await state(), draft);
      assert.equal(await page.locator(".instrument-key[aria-disabled]").count(), 0);
      await key("exe");
      await page.waitForFunction(() => /42|٤٢/.test(document.getElementById("sciDisplay").textContent));
      assert.deepEqual(await page.evaluate(() => window.keyProbe.failures), []);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log("AGY power OK. Three independent finishes, prompt wake, reduced motion, passive keys, sound, holds and drafts.");
}

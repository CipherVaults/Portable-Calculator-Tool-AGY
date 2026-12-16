import assert from "node:assert/strict";

// The answer has to be visible and usable. A correct value under a modal
// backdrop still leaves a touch user unable to continue the calculation.
export async function verifyHistoryRestore(browser, server) {
  for (const [lang, width, theme] of [["en", 1366, "terminal"], ["ar", 390, "daylight"], ["ja", 820, "retro"]]) {
    const touch = width < 960;
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const dock = page.locator("#rightHistoryDock");
    const shade = page.locator("#dockDrawerBackdrop");
    const replay = page.locator("#historySection .hcard-replay-btn").first();
    const key = id => page.locator('#tool-standard [data-std-key="' + id + '"]');
    const press = el => touch ? el.tap() : el.click();
    const answer = n => page.waitForFunction(v => document.getElementById("stdDisplay").textContent.trim() === v, String(n));
    try {
      await page.goto(server.url + "/?view=standard&lang=" + lang + "&theme=" + theme + "&scale=" + (touch ? 150 : 100));
      await page.locator('html[data-engine-ready="true"]').waitFor({ state: "attached" });
      for (const k of ["clear", "7", "mul", "9", "equals"]) await press(key(k));
      await answer(63);
      await press(key("clear"));
      await press(key("2"));
      await answer(2);
      if (touch) {
        await key("2").focus();
        await page.keyboard.press("Alt+h");
        await shade.waitFor();
        assert.equal(await dock.getAttribute("aria-modal"), "true");
        assert.equal(await page.locator("#phoneHistoryBtn").getAttribute("aria-expanded"), "true");
        await press(page.locator("#dockTabMemoryBtn"));
        assert.equal(await shade.isVisible(), true);
        await press(page.locator("#dockTabHistoryBtn"));
      }
      await replay.waitFor();
      if (width === 820) await replay.press("Enter");
      else await press(replay);
      await answer(63);
      await shade.waitFor({ state: "hidden" });
      assert.equal(await dock.getAttribute("aria-modal"), null);
      assert.equal(await dock.isVisible(), !touch);
      assert.equal(await page.locator("#historyDockToggleBtn").getAttribute("aria-expanded"), String(!touch));
      assert.equal(await page.locator("#phoneHistoryBtn").getAttribute("aria-expanded"), String(!touch));
      assert.equal(await page.evaluate(() => document.activeElement.closest("#card-standard") !== null), true);
      assert.equal(await page.locator("#stdDisplay").evaluate(el => {
        const r = el.getBoundingClientRect();
        return Boolean(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("#card-standard"));
      }), true);
      for (const k of ["add", "2", "equals"]) await press(key(k));
      await answer(65);
      if (width === 820) {
        await page.setViewportSize({ width: 1300, height: 900 });
        await page.locator('.workspace-shell[data-dock-open="true"]').waitFor();
        assert.equal(await dock.isVisible(), true);
        assert.equal(await shade.isVisible(), false);
      }
      if (width === 390) {
        await key("2").focus();
        await page.keyboard.press("Alt+h");
        await shade.waitFor();
        await page.keyboard.press("Escape");
        await shade.waitFor({ state: "hidden" });
        assert.equal(await key("2").evaluate(el => el === document.activeElement), true);
        await answer(65);
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

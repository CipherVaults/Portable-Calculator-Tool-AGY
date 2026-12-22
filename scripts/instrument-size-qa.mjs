import assert from "node:assert/strict";

// Follow the physical keys through the layout change. Neither a translated
// header nor a tall keypad should stretch the companion or displace the LCD.
export async function verifyInstrumentSize(browser, server) {
  for (const [lang, width, height, theme, split] of [
    ["ja", 375, 667, "retro", false],
    ["zh-Hans", 360, 800, "daylight", false],
    ["ar", 820, 1180, "terminal", false],
    ["ko", 960, 640, "terminal", true],
    ["ja", 960, 640, "daylight", true],
    ["es", 960, 640, "retro", true],
    ["de", 1024, 768, "retro", true],
    ["fr", 1366, 768, "daylight", true],
  ]) {
    const tag = lang + " " + width + "x" + height;
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: width <= 1024 });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const read = () => page.evaluate(() => {
      const box = node => node.getBoundingClientRect();
      const get = id => document.getElementById(id);
      const slot = document.querySelector(".instrument-slot");
      const keys = [...slot.querySelectorAll("button[data-key-id]")];
      const nav = box(document.querySelector(".instrument-phone-nav"));
      const companion = box(get("sciRightWorkbench"));
      const lcd = box(get("sciLcd"));
      const status = get("sciLcdStatus");
      return {
        cap: box(keys.at(-1).querySelector(".instrument-cap")).width,
        target: Math.min(...keys.map(k => Math.min(box(k).width, box(k).height))),
        count: keys.length, nav: nav.height, top: slot.scrollTop,
        companion: [companion.top, companion.height],
        overflow: Math.max(document.documentElement.scrollWidth - innerWidth, slot.scrollWidth - slot.clientWidth),
        extra: document.documentElement.scrollHeight - innerHeight,
        status: Math.max(status.scrollWidth - status.clientWidth, status.scrollHeight - status.clientHeight),
        gap: Math.min(innerHeight, box(slot).bottom) - lcd.bottom,
        lcdVisible: lcd.top >= box(slot).top - 1 && lcd.bottom <= Math.min(innerHeight, box(slot).bottom) + 1,
        focused: document.activeElement.id, text: get("sciExprInput").value,
      };
    });
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=150");
      await page.waitForSelector("html[data-engine-ready=true]");
      await page.locator("[data-key-id=home]").tap();
      await page.locator("#sciHomeGrid [data-app=calculate]").tap();
      await page.locator("#sciExprInput").fill("12+34");
      const normal = await read();
      assert.equal(normal.companion[1] > 0, split, tag);
      assert.equal(normal.nav > 0, !split, tag);
      const zoom = page.locator("#sciPhoneZoom");
      if (split) {
        await page.locator("#sciSetupKey").click();
        await page.locator("#sciLcdMenu [data-setting=enlarge]").click();
      } else {
        await zoom.tap();
      }
      await page.waitForSelector(".instrument-enlarged");
      const big = await read();
      assert.equal(big.text, "12+34", tag);
      assert.equal(big.count, 50, tag);
      assert(big.cap > normal.cap && big.target >= 44, tag + " enlarge keys");
      assert(big.top === 0 && big.lcdVisible && big.status <= 1, tag + " show complete display");
      assert(big.overflow <= 1 && big.extra <= 1 && big.nav <= 58, tag + " fit workspace");
      assert.deepEqual(big.companion, normal.companion, tag);
      if (split && height === 640) {
        // Fonts differ between systems. Taller lines in the header and buttons
        // must take room from the display, never push its last row out of view.
        for (const line of [1.5, 1.8]) {
          await page.evaluate(value => {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(".header *, .instrument-zoom-bar *, .instrument-brand * { line-height: " + value + " !important; }");
            window.tallText = sheet;
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
          }, line);
          const tall = await read();
          const at = tag + " line height " + line + " gap " + tall.gap;
          assert(tall.top === 0 && tall.lcdVisible && tall.gap >= 0 && tall.status <= 1, at);
          // The panels keep their minimum height, so the page itself may scroll.
          assert(tall.target >= 44 && tall.count === 50 && tall.overflow <= 1, at);
          assert.equal(tall.focused, "sciRestoreFace", at);
          await page.evaluate(() => {
            document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== window.tallText);
          });
        }
        assert(big.gap >= 0, tag + " gap " + big.gap);
      }
      assert.equal(big.focused, "sciRestoreFace", tag);
      assert.equal(await zoom.getAttribute("aria-pressed"), "true", tag);
      await page.locator('[data-key-id="exe"]').tap();
      await page.waitForFunction(() =>
        document.querySelector(".sheet-value")?.getAttribute("aria-label") === "46" ||
        document.getElementById("sciDisplay").textContent === "46");
      await page.locator("#sciShowDisplay").tap();
      const returned = await read();
      assert.equal(returned.focused, "sciLcd", tag);
      assert(returned.lcdVisible, tag + " return to display");
      assert.deepEqual(returned.companion, normal.companion, tag);
      if (!split) {
        await zoom.tap();
        await page.waitForSelector(".instrument-enlarged", { state: "detached" });
        await zoom.tap();
        await page.waitForSelector(".instrument-enlarged");
        assert.equal((await read()).top, 0, tag);
      }
      await page.locator("#sciRestoreFace").tap();
      await page.waitForSelector(".instrument-enlarged", { state: "detached" });
      const restored = await read();
      assert.equal(restored.focused, "sciSetupKey", tag);
      assert.equal(restored.cap, normal.cap, tag);
      assert.equal(await zoom.getAttribute("aria-pressed"), "false", tag);
      assert.deepEqual(errors, [], tag);
    } finally {
      await page.close();
    }
  }
}

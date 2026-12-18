import assert from "node:assert/strict";

// Desktop WebKit and Chromium generally include padding in the picker size.
// Repeat with content-box to catch the iOS overhang even on non-Apple CI.
export async function verifyPhoneControls(browser, server, { mobile = true } = {}) {
  const page = await browser.newPage({ viewport: { width: 414, height: 896 }, hasTouch: true, isMobile: mobile });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await page.goto(server.url + "/?view=date&lang=en");
    await page.waitForSelector('html[data-engine-ready="true"]');
    await page.locator("#cdStartCustomBtn").tap();
    await page.waitForSelector("#cdStartTime");
    for (const [width, height, lang, scale] of [[414, 896, "en", 100], [360, 780, "ar", 150], [896, 414, "ja", 100]]) {
      await page.setViewportSize({ width, height });
      await page.selectOption("#settingsLangSelect", lang, { force: true });
      await page.locator('[data-scale-choice="' + scale + '"]').evaluate(b => b.click());
      await page.waitForFunction(([code, value]) => document.documentElement.lang === code &&
        document.documentElement.dataset.scale === String(value), [lang, scale]);
      for (const stress of [false, true]) {
        const where = [width, lang, scale, stress ? "extra native padding" : "browser defaults"].join(" / ");
        await page.evaluate(stress => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('input:is([type="date"],[type="time"]) { box-sizing: content-box !important }');
          document.adoptedStyleSheets = stress ? [sheet] : [];
        }, stress);
        const issues = await page.evaluate(() => {
          const issues = [];
          for (const input of [cdTarget, cdTime, cdStartDate, cdStartTime]) {
            const a = input.getBoundingClientRect();
            const row = input.parentElement.getBoundingClientRect();
            if (!a.width || a.height < 44 || a.left < row.left - 1 || a.right > row.right + 1 ||
                a.left < -1 || a.right > innerWidth + 1) issues.push(input.id);
          }
          if (document.documentElement.scrollWidth > innerWidth + 1) issues.push("page overflow");
          return issues;
        });
        assert.deepEqual(issues, [], where);
        await page.locator("#settingsBtn").tap();
        const picker = page.locator("#customHolidayDate");
        await picker.scrollIntoViewIfNeeded();
        const problem = await picker.evaluate(input => {
          const pane = document.getElementById("settingsScroll");
          const row = input.parentElement.getBoundingClientRect();
          const rect = input.getBoundingClientRect();
          if (rect.left < row.left - 1 || rect.right > row.right + 1 || rect.height < 44) return "holiday date";
          if (pane.scrollWidth > pane.clientWidth + 1) return "settings overflow";
          if (pane.scrollTop <= 0 || rect.top < 0 || rect.bottom > innerHeight + 1) return "vertical scroll";
          for (const side of [400, -400]) {
            pane.scrollLeft = side;
            if (Math.abs(pane.scrollLeft) > 1) return "sideways scroll";
          }
          const controls = pane.querySelectorAll("select.history-filter, input.settings-input");
          for (const el of controls) {
            if (!el.offsetWidth) continue;
            const box = el.getBoundingClientRect();
            const area = pane.getBoundingClientRect();
            if (box.height < 44 || box.left < area.left - 1 || box.right > area.right + 1 ||
                parseFloat(getComputedStyle(el).fontSize) < 16) return el.id;
          }
          return null;
        });
        assert.equal(problem, null, where + " / " + problem);
        await page.locator("#closeSettingsXBtn").tap();
        await page.locator("#settingsScroll").waitFor({ state: "hidden" });
        assert.equal(await page.evaluate(() => document.activeElement === settingsBtn &&
          document.documentElement.scrollHeight > innerHeight && getComputedStyle(document.documentElement).overflowY !== "hidden"), true,
        where + " / return to the scrollable calculator");
      }
    }
    assert.deepEqual(errors, []);
    console.log("Phone controls OK. Countdown and custom start, holiday, scrolling, focus and target sizes at six layouts.");
  } finally {
    await page.close();
  }
}

// The menu at the top changes the workspace. All choices inside Date and
// Percentage must be visible together, with one corresponding form.
export async function verifyModeTabs(browser, server, { mobile = true } = {}) {
  const page = await browser.newPage({ viewport: { width: 414, height: 896 }, isMobile: mobile, hasTouch: true });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await page.goto(server.url + "/?view=date&lang=en");
    await page.waitForSelector('html[data-engine-ready="true"]');
    for (const [lang, width, height, scale] of [["en", 414, 896, 100], ["ar", 360, 780, 150]]) {
      await page.setViewportSize({ width, height });
      await page.selectOption("#settingsLangSelect", lang, { force: true });
      await page.locator('[data-scale-choice="' + scale + '"]').evaluate(button => button.click());
      await page.waitForFunction(([code, size]) => document.documentElement.lang === code &&
        document.documentElement.dataset.scale === String(size), [lang, scale]);
      for (const [tool, stripId, count, field, sample] of [
        ["date", "#dctModeStrip", 6, "#cdTime", "14:25"],
        ["percent", "#pctModeStrip", 8, "#changeOrig", "217"],
      ]) {
        await page.selectOption("#phoneWorkspace", tool);
        const strip = page.locator(stripId);
        const tabs = strip.getByRole("tab");
        const active = strip.getByRole("tab", { selected: true });
        await strip.waitFor();
        await tabs.first().tap();
        await page.locator(field).fill(sample);
        await page.evaluate(() => window.scrollTo(0, 0));
        assert.equal(await tabs.count(), count);
        const geometry = () => tabs.evaluateAll(buttons => buttons.map(tab => {
          const { left, top, width, height } = tab.getBoundingClientRect();
          const visible = left >= 0 && top >= 0 && left + width <= innerWidth + 1 && top + height <= innerHeight + 1;
          return { left, top, width, height, fits: visible && width >= 44 && height >= 44 &&
            tab.scrollWidth <= tab.clientWidth + 1 && tab.scrollHeight <= tab.clientHeight + 1 };
        }));
        const initial = await geometry();
        assert(initial.every(box => box.fits), lang + " / " + tool + " mode visibility");
        for (let index = count - 1; index >= 0; --index) {
          const tab = tabs.nth(index);
          const control = await tab.getAttribute("aria-controls");
          const id = await tab.getAttribute("id");
          await tab.tap();
          assert.equal(await active.getAttribute("id"), id);
          assert.equal(await strip.locator('[tabindex="0"]').getAttribute("id"), id);
          const panel = page.locator("#tool-" + tool + ' article[role="tabpanel"]:visible');
          assert.equal(await panel.getAttribute("id"), control);
          assert.equal(await panel.getAttribute("aria-labelledby"), id);
          assert.deepEqual(await geometry(), initial, "Mode selection kept buttons in place in " + lang);
        }
        assert.equal(await page.inputValue(field), sample, "Kept the original draft");
        const columns = initial.filter(box => box.top === initial[0].top).length;
        await active.focus();
        const step = async (key, index) => {
          await page.keyboard.press(key);
          assert.equal(await tabs.nth(index).evaluate(tab =>
            document.activeElement === tab && tab.getAttribute("aria-selected") === "true"), true, lang + " " + tool + " " + key);
        };
        await step(lang === "ar" ? "ArrowLeft" : "ArrowRight", 1);
        await step("ArrowDown", columns + 1);
        await step("ArrowUp", 1);
        await step("End", count - 1);
        await step("Home", 0);
      }
    }
    assert.deepEqual(errors, []);
    console.log("Phone modes OK. All 14 tabs, one active form, stable positions, drafts, arrow keys and Arabic at 150%.");
  } finally {
    await page.close();
  }
}

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// The answer has to be visible and usable. A correct value under a modal
// backdrop still leaves a touch user unable to continue the calculation.
export async function verifyHistoryRestore(browser, server) {
  await verifySavedQuestions(browser, server);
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

// Ask two different questions with identical headings and complete answers.
// A second press on the same question is still a repeat. Reopen each row
// after reload to verify that the operands survived, not just the count.
async function verifySavedQuestions(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const ready = () => page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
  const key = name => page.locator('[data-key-id="' + name + '"]').click();
  const app = async name => {
    await key("home");
    await page.locator('#sciHomeGrid [data-app="' + name + '"]').click();
  };
  const rows = page.locator("#historyList [data-entry-id]");
  const submit = async minimumRows => {
    await key("exe");
    await page.locator('#card-scientific[data-lcd-tab="result"]').waitFor();
    await rows.nth(minimumRows - 1).waitFor({ state: "attached" });
    await page.locator('#sessionPersistBanner[data-state="saved"]').waitFor({ state: "attached" });
  };
  try {
    await page.goto(server.url + "/?view=scientific&lang=en");
    await ready();
    await app("distribution");
    await page.locator("#sci-distribution-query").selectOption("survival");
    for (const mean of [0, 1, 1]) {
      if (mean) await key("prev");
      await page.fill("#sci-distribution-mean", String(mean));
      await page.fill("#sci-distribution-x", mean ? "2;2" : "1;1");
      await submit(1 + mean);
    }

    // Both systems solve to x = 1 and y = 2.
    await app("equation");
    await page.selectOption("#sci-equation-action", "linear");
    for (const scale of [1, 2]) {
      if (scale === 2) await key("prev");
      for (const [name, value] of Object.entries({ A00: 1, A01: 0, A10: 0, A11: 1, b00: 1, b10: 2 })) {
        await page.fill("#sci-equation-" + name, String(scale * value));
      }
      await submit(2 + scale);
    }
    await page.reload();
    await ready();
    const download = page.waitForEvent("download");
    await page.locator("#exportJsonBtn").evaluate(button => button.click());
    const saved = JSON.parse(await readFile(await (await download).path(), "utf8")).parts.history.entries;
    assert.equal(saved.length, 4);
    for (const [name, field, expected] of [["equation", "A00", ["1", "2"]], ["distribution", "mean", ["0", "1"]]]) {
      const pair = saved.filter(row => row.inputs?.workbench === name);
      assert.deepEqual(pair.map(row => row.inputs.fields[field]).sort(), expected);
      assert.equal(pair[0].expression, pair[1].expression);
      assert.equal(pair[0].result, pair[1].result);
      for (const entry of pair) {
        await page.locator('[data-entry-id="' + entry.id + '"] .hcard-replay-btn[aria-label="Restore original"]')
          .evaluate(button => button.click());
        await page.locator(".lcd-content .sci-saved-answer").waitFor();
        await key("prev");
        assert.equal(await page.inputValue("#sci-" + name + "-" + field), entry.inputs.fields[field]);
      }
    }
    assert.equal(await rows.count(), 4);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

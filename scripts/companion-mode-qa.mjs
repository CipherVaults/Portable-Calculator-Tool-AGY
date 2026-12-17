import assert from "node:assert/strict";

// Drive the real LCD and side panel. Browsing is never a reason to reset
// an editor, submit a form or change the current calculation.
export async function verifyCompanionModes(browser, server) {
  for (const [width, height, lang, theme, scale] of [
    [1536, 864, "en", "terminal", 100],
    [1280, 800, "ar", "terminal", 150],
    [1180, 820, "de", "retro", 150],
    [1366, 768, "ja", "daylight", 100],
    [390, 844, "zh-Hans", "terminal", 150],
    [412, 915, "ru", "daylight", 150],
  ]) {
    const phone = width < 700;
    const page = await browser.newPage({
      viewport: { width, height }, hasTouch: phone, isMobile: phone, reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const click = selector => page.locator(selector).first().click();
    const input = page.locator("#sciExprInput");
    const open = async () => {
      if (!await page.locator("#sciRightWorkbench").isVisible()) await click("#phoneCompanionBtn");
    };
    const returnToKeys = async () => {
      if (await page.locator("#phoneInstrumentBtn").isVisible()) {
        await click("#phoneInstrumentBtn");
        await page.waitForFunction(() => !history.state?.companion);
      }
    };
    const panel = async (screen, mode = "linked") => {
      const state = await page.locator("#sciRightWorkbench").evaluate(pane => [
        pane.dataset.panel, pane.dataset.mode,
        pane.querySelector("#companionLinkBtn").getAttribute("aria-pressed"),
        pane.querySelector("#companionPinBtn").getAttribute("aria-pressed"),
        pane.querySelectorAll('[role="tab"][aria-selected="true"]').length,
        pane.scrollWidth <= pane.clientWidth + 1,
        !!pane.querySelector("#companionBackBtn").getAttribute("aria-label"),
      ]);
      assert.deepEqual(state, [screen, mode, String(mode === "linked"), String(mode !== "linked"), 1, true, true], lang);
    };
    const screen = () => page.locator("#card-scientific").evaluate(card => {
      const input = card.querySelector("#sciExprInput");
      return [card.dataset.lcdApp, card.dataset.lcdTab, input?.value, input?.selectionStart, input?.selectionEnd];
    });
    const tab = id => click("#sciWbTab-" + id);
    const back = () => click("#companionBackBtn");
    try {
      await page.goto(server.url + "/?view=scientific&digits=latin&" + new URLSearchParams({ lang, theme, scale }));
      await page.locator('html[data-engine-ready="true"]').waitFor();
      await open();
      await click("#companionHomeBtn");
      await panel("home");
      await click("[data-launch-app=calculate]");
      await page.waitForFunction(() => !history.state?.companion);
      await input.fill("6*7");
      await input.press("Enter");
      await page.waitForFunction(() => document.querySelector(".sheet-value")?.getAttribute("aria-label") === "42");
      await input.fill("21+4");
      await input.evaluate(node => node.setSelectionRange(1, 2));
      assert.equal(await page.locator("#sciDisplay").isVisible(), false, lang + " stale answer");
      await open();
      const before = await screen();
      assert.equal(before[2], "21+4");
      await click("#companionPinBtn");
      await tab("history");
      await panel("history", "independent");
      await page.locator(".companion-history strong").filter({ hasText: /^42$/ }).first().waitFor();
      await tab("graph");
      await panel("graph", "independent");
      await page.locator("#sciWbGraphPane .companion-launch").waitFor();
      await tab("table");
      await panel("table", "independent");
      await tab("variable");
      await panel("variable", "independent");
      assert.deepEqual(await screen(), before, lang + " browsing affected the draft");
      await back();
      await panel("table", "independent");
      await back();
      await back();
      await panel("history", "independent");
      await returnToKeys();
      await input.press("Enter");
      await page.waitForFunction(() => document.querySelector(".companion-history strong")?.textContent === "25");
      await open();
      await panel("history", "independent");
      assert.equal(await page.locator(".companion-history").count(), 2);
      await click("#companionLinkBtn");
      await panel("calculate");
      await tab("graph");
      await page.locator("#sciWbGraphPane canvas").first().waitFor();
      await panel("graph");
      await tab("table");
      await page.locator("#sciWbGraphPane table tr").first().waitFor();
      await panel("table");
      assert.deepEqual((await screen()).slice(0, 2), ["graph", "table"]);
      if (phone) await back();
      else await page.keyboard.press("Escape");
      await panel("graph");
      assert.deepEqual((await screen()).slice(0, 2), ["graph", "graph"]);
      await tab("history");
      await panel("history");
      assert.deepEqual((await screen()).slice(0, 2), ["calculate", "history"]);
      await back();
      await panel("graph");
      await click("#companionPinBtn");
      await tab("history");
      await click(".companion-history:last-child");
      await page.waitForFunction(() => !history.state?.companion);
      await input.waitFor();
      assert.equal(await input.inputValue(), "6*7");
      await open();
      await panel("history", "independent");
      await back();
      await panel("graph", "independent");
      await page.locator("#sciWbGraphPane canvas").first().waitFor();
      assert.deepEqual((await screen()).slice(0, 3), ["calculate", "worksheet", "6*7"]);
      await click("#companionLinkBtn");
      await panel("calculate");
      await click("#companionHomeBtn");
      await panel("home");
      await back();
      await panel("calculate");
      assert.equal(await input.inputValue(), "6*7");
      assert.deepEqual(errors, [], lang);
    } finally { await page.close(); }
  }
  console.log("Linked and independent panels OK. Six locales, touch, Back, drafts, graph, variables and live history.");
}

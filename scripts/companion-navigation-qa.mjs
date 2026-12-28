import assert from "node:assert/strict";
import { LCD_APPS } from "../web/src/tools/instrument-directory.js";

// Moving focus along the tab strip must not navigate the instrument or
// change an answer. Enter or Space activates a panel explicitly.
export async function verifyCompanionNavigation(browser, server) {
  for (const [lang, width, height, theme] of [
    ["ja", 1280, 720, "terminal"], ["ar", 1440, 900, "daylight"],
    ["ko", 1180, 820, "terminal"], ["zh-Hans", 390, 844, "retro"],
    ["ja", 360, 800, "daylight"],
  ]) {
    const touch = width <= 1180;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: touch, hasTouch: touch });
    const faults = [];
    page.on("pageerror", err => faults.push(err.message));
    const tab = name => page.locator("[data-wb-choice=" + name + "]");
    const open = async () => {
      if (!await page.locator("#sciRightWorkbench").isVisible()) await page.click("#phoneCompanionBtn");
    };
    const bounds = () => page.evaluate(() => {
      const box = document.querySelector("[data-key-id=exe]").getBoundingClientRect();
      return [box.left, box.top, box.width, box.height];
    });
    const checkTab = async (focus, selected) => {
      const state = await page.evaluate(() => {
        const active = document.querySelector("[data-wb-choice][aria-selected=true]");
        const panel = document.getElementById(active.getAttribute("aria-controls"));
        return [document.activeElement.dataset.wbChoice, active.dataset.wbChoice,
          document.querySelectorAll('[data-wb-choice][tabindex="0"]').length,
          panel.getAttribute("role"), panel.getAttribute("aria-labelledby") === active.id, panel.hidden];
      });
      assert.deepEqual(state, [focus, selected, 1, "tabpanel", true, false], lang);
    };
    const reachLast = async selector => {
      const last = page.locator(selector).last();
      await last.scrollIntoViewIfNeeded();
      assert.ok(await last.evaluate(node => {
        const r = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }), lang + " cannot reach " + selector);
      const covered = await page.locator("#sciRightWorkbench").evaluate(panel => {
        const header = panel.querySelector(".companion-header");
        const top = header.getBoundingClientRect().top + panel.scrollTop;
        panel.scrollTop = 0;
        return Math.abs(top - header.getBoundingClientRect().top);
      });
      assert.ok(covered < 2, lang + " header obscured the content");
    };
    try {
      // A scroll assignment during initial construction forces a synchronous
      // layout of the entire shell. Keep real scrolling on later tab changes.
      await page.addInitScript(() => {
        const top = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
        window.earlyPanelScrolls = [];
        Object.defineProperty(Element.prototype, "scrollTop", {
          ...top,
          set(value) {
            if (!document.documentElement.dataset.engineReady &&
                (this.id === "sciRightWorkbench" || this.id === "sciWbSolverPane"))
              window.earlyPanelScrolls.push(this.id);
            top.set.call(this, value);
          },
        });
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=150&digits=latin");
      await page.waitForSelector("html[data-engine-ready=true]");
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual(await page.evaluate(() => window.earlyPanelScrolls), [], lang);
      const initial = await bounds();
      if (width <= 390) {
        const hitAreas = await page.evaluate(() => {
          const keys = [...document.querySelectorAll("[data-key-id]")].map(n => n.getBoundingClientRect());
          const overlap = keys.some((a, i) => keys.slice(i + 1).some(b =>
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.05 &&
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.05));
          return { count: keys.length, overlap, smallest: Math.min(...keys.map(k => Math.min(k.width, k.height))) };
        });
        assert.equal(hitAreas.count, 50);
        assert.equal(hitAreas.overlap, false, lang + " overlapping targets");
        assert.ok(hitAreas.smallest >= 44, lang + " key target below 44 CSS pixels");
      }
      const stable = async step => {
        const now = await bounds();
        assert.ok(now.every((v, i) => Math.abs(v - initial[i]) <= 1), lang + " EXE moved " + step);
      };
      await open();
      await page.click("#companionHomeBtn");
      await reachLast("[data-launch-app]");
      await page.click("[data-launch-app=calculate]");
      await page.waitForFunction(() => !history.state?.companion);
      const input = page.locator("#sciExprInput");
      await input.waitFor();
      await stable("entering Calculate");
      await input.fill("6*7");
      await stable("typing");
      await input.press("Enter");
      await page.waitForFunction(() => document.querySelector(".sheet-value")?.getAttribute("aria-label") === "42");
      await stable("after EXE");
      await open();
      await tab("app").focus();
      const forward = lang === "ar" ? "ArrowLeft" : "ArrowRight";
      const back = lang === "ar" ? "ArrowRight" : "ArrowLeft";
      const press = async (key, focused, selected = "app") => {
        await page.keyboard.press(key);
        await checkTab(focused, selected);
      };
      await press(forward, "graph");
      await press(back, "app");
      await press(back, "variable");
      await press(forward, "app");
      await press("End", "variable");
      await press("Enter", "variable", "variable");
      await reachLast("#sciWbSolverPane button");
      await page.evaluate(() => {
        for (const id of ["sciRightWorkbench", "sciWbSolverPane"]) {
          const pane = document.getElementById(id);
          pane.scrollTop = pane.scrollHeight;
        }
      });
      await press(back, "history", "variable");
      await press("Space", "history", "history");
      assert.deepEqual(await page.evaluate(() =>
        ["sciRightWorkbench", "sciWbSolverPane"].map(id => document.getElementById(id).scrollTop)), [0, 0], lang);
      assert.equal(await input.inputValue(), "6*7");
      await press("Home", "app", "history");
      await press("Enter", "app");
      await press(forward, "graph");
      await press("Enter", "graph", "graph");
      await press(forward, "table", "graph");
      await press("Space", "table", "table");
      await page.locator("#sciWbGraphPane table tr").first().waitFor();
      await press("Home", "app", "table");
      await press("Enter", "app");
      // Returning from Graph and Table must restore every shortcut in order.
      const shortcuts = await page.locator("[data-launch-app]").evaluateAll(
        buttons => buttons.map(button => button.dataset.launchApp),
      );
      assert.deepEqual(shortcuts, LCD_APPS.map(([id]) => id), lang);
      await page.click("[data-launch-app=calculate]");
      await page.waitForFunction(() => !history.state?.companion);
      await input.waitFor();
      await stable("returning from Graph and Table");
      assert.equal(await input.inputValue(), "6*7");
      assert.equal(await page.locator(".sheet-value").getAttribute("aria-label"), "42");
      assert.deepEqual(faults, [], lang);
    } finally { await page.close(); }
  }
  await verifyShortPhone(browser, server);
  console.log("Companion OK. Stable EXE, scrolling, directional tab navigation and Graph/Table return at 150%.");
}

async function verifyShortPhone(browser, server) {
  const p = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
  try {
    await p.goto(server.url + "/?view=scientific&lang=zh-Hans&theme=retro&scale=150");
    await p.waitForSelector("html[data-engine-ready=true]");
    const open = async () => {
      const before = await p.locator("#phoneCompanionBtn").evaluate(button => {
        button.scrollIntoView({ block: "end" });
        return scrollY;
      });
      await p.locator("#phoneCompanionBtn").tap();
      await p.waitForSelector("#phoneInstrumentBtn");
      return before;
    };
    const settle = async () => {
      await p.waitForFunction(() => !history.state?.companion);
      await p.waitForSelector("#sciLcd");
      return p.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const lcd = document.getElementById("sciLcd").getBoundingClientRect();
        return { top: scrollY, whole: lcd.top >= -1 && lcd.bottom <= innerHeight + 1 };
      });
    };
    const before = await open();
    await p.locator("#phoneInstrumentBtn").tap();
    assert.equal((await settle()).top, before, "Back must preserve the scroll position");
    await open();
    await p.locator("#companionHomeBtn").tap();
    await p.locator("[data-launch-app=calculate]").tap();
    assert.ok((await settle()).whole, "Opening Calculate must show the whole LCD");
    await open();
    await p.locator("[data-sheet-action=try]").first().tap();
    assert.ok((await settle()).whole, "Choosing an example must show its numerator");
    assert.equal(await p.locator("#sciExprInput").inputValue(), "1/3+1/6");
  } finally { await p.close(); }
}

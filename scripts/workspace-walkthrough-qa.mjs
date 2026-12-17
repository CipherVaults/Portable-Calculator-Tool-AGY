// Exercise the built app's workspace routes, narrow navigation and contextual panels.
// Pass an output directory to retain the case ledger and representative browser images.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";

const output = process.argv[2];
if (output) mkdirSync(output, { recursive: true });
const dist = resolve(process.env.PCT_WALKTHROUGH_DIST || "target/web");
const manifest = JSON.parse(readFileSync(join(dist, "build-manifest.json"), "utf8"));
const server = await startStaticServer({ dir: dist });
const browser = await chromium.launch({ executablePath: findLocalBrowser() });
const cases = [];
const issues = [];
const sizes = [[1280, 800], [1920, 1080], [390, 844], [820, 1180], [380, 590]];
const themes = ["terminal", "daylight", "retro"];
const checks = ["standard", "programmer", "units", "date", "percent"];
const ready = 'html[data-engine-ready="true"]';

async function walkthrough(config) {
  const { width, height, theme, lang, contrast } = config;
  // The browser rejects Windows Mini routes. Cover the fallback here.
  // Native Mini tabs and the actual Windows drawer run in desktop-workflows-qa.
  const legacyMiniLink = width === 380;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width <= 820 });
  const page = await context.newPage();
  const faults = [];
  page.on("pageerror", error => faults.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") faults.push(msg.text()); });
  const label = [width, lang, theme, contrast].join("-");
  try {
    const params = new URLSearchParams({ theme, lang, contrast, view: "standard" });
    if (legacyMiniLink) params.set("mini", "1");
    await page.goto(server.url + "/?" + params);
    await page.locator(ready).waitFor();
    assert.deepEqual(await page.locator("html").evaluate(n => [n.lang, n.dir, n.dataset.theme, n.dataset.contrast]),
      [lang, lang === "ar" ? "rtl" : "ltr", theme, contrast === "high" ? "more" : "normal"]);
    if (legacyMiniLink) {
      assert.equal(await page.locator("body.is-mini-mode").count(), 0);
      await page.locator("#tool-scientific").waitFor();
      await page.locator('[data-i18n="platform.miniRoute"]').waitFor();
      if (await page.locator("#sciPhoneWorkspaces").isVisible()) {
        await page.locator("#sciPhoneWorkspaces").click();
        await page.locator("#phoneWorkspace").waitFor();
      }
      assert.ok(await page.locator("#miniTabScientificBtn").isHidden());
    }
    const openTool = async tool => {
      const mobile = page.locator("#phoneWorkspace");
      if (await mobile.isVisible()) await mobile.selectOption(tool);
      else await page.locator('[data-tool-tab="' + tool + '"]').click();
      await page.locator("#tool-" + tool).waitFor();
      assert.equal(await page.locator("html").getAttribute("data-active-tool"), tool);
    };
    for (const tool of checks) {
      await openTool(tool);
      assert.equal(await page.locator('[data-tool-tab="' + tool + '"]').getAttribute("aria-selected"), "true");
      const catalog = tool === "units" ? JSON.parse(readFileSync(join(dist, "i18n", lang + ".json"), "utf8")) : {};
      const tested = await page.evaluate(({ tool, catalog }) => {
        const q = s => document.querySelector(s);
        const all = s => Array.from(document.querySelectorAll(s));
        const assertFit = (el) => {
          if (el.scrollWidth > el.clientWidth + 2) throw Error("Clipped label: " + el.textContent);
        };
        const strip = (attr, expected) => {
          const picker = q({ "data-unit-cat": "#phoneUnitCategory", "data-pct-mode": "#phonePctMode",
            "data-dct-mode": "#phoneDateMode" }[attr]);
          const keys = all("[" + attr + "]").map(n => n.getAttribute(attr));
          if (keys.length !== expected) throw Error("Unexpected control count: " + attr);
          for (const key of keys) {
            const selector = "[" + attr + '="' + key + '"]';
            const control = q(selector);
            if (picker.getClientRects().length) {
              picker.value = key;
              if (picker.value !== key) throw Error("Missing selector option " + key);
              picker.dispatchEvent(new Event("change", { bubbles: true }));
            } else {
              if (!control.getClientRects().length) throw Error("Missing control " + key);
              assertFit(control);
              control.click();
            }
            const selected = q(selector);
            if ((selected.getAttribute("aria-selected") || selected.getAttribute("aria-pressed")) !== "true") {
              throw Error("Inactive selection: " + selected.textContent);
            }
            if (attr === "data-unit-cat") {
              const options = all("#unitsFromSelect option");
              if (!options.length) throw Error("Empty category: " + key);
              for (const option of options) {
                const name = catalog["units.name." + option.value.replaceAll("_", ".")];
                if (!name || !option.text.startsWith(name + " (")) throw Error("Missing unit label: " + option.value);
              }
            }
          }
          return keys.length;
        };
        if (document.documentElement.scrollWidth > innerWidth + 1) throw Error("Page overflows horizontally");
        all("#mainToolTabs .tool-tab").forEach(assertFit);
        if (tool === "units") return strip("data-unit-cat", 12);
        if (tool === "date") return strip("data-dct-mode", 6);
        if (tool === "percent") return strip("data-pct-mode", 8);
        if (tool === "programmer") {
          if (all(".prog-nibble").length !== 16 || all("[data-bit-index]").length !== 64) throw Error("Bit panel is incomplete");
        }
        return 1;
      }, { tool, catalog });
      assert.ok(tested);
      if (tool === "percent") {
        if (await page.locator("#phonePctMode").isVisible()) await page.selectOption("#phonePctMode", "change");
        else await page.locator("[data-pct-mode=change]").click();
        await page.locator("#changeOrig").fill("-100");
        await page.locator("#changeNew").fill("-50");
        await page.locator('#changeRatioBar[data-ratio-dir="neg"]').waitFor();
        await page.locator("#changeOrig").fill("0");
        await page.locator('#changeRatioBar[data-ratio-dir="neutral"]').waitFor();
      }
      if (await page.locator("#rightHistoryDock").isHidden()) {
        await page.locator("#historyDockToggleBtn").click();
      }
      for (const [button, panel] of [
        ["dockTabHistoryBtn", "historySection"],
        ["dockTabMemoryBtn", "dockMemoryPane"],
        ["dockTabContextBtn", "dockContextPane"],
      ]) {
        const trigger = page.locator("#" + button);
        if (await trigger.isHidden()) continue;
        await trigger.click();
        await page.locator("#" + panel).waitFor();
      }
      if (tool === "programmer") {
        const highBit = page.locator('[data-bit-index="63"]');
        await highBit.click();
        await page.locator('[data-bit-index="63"][aria-pressed=true]').waitFor();
      }
      if (tool === "units") {
        await page.locator("#unitsAllGrid .is-target").waitFor();
        const tile = page.locator("#unitsAllGrid button").last();
        const id = await tile.getAttribute("data-unit-id");
        await tile.click();
        assert.equal(await page.locator("#unitsToSelect").inputValue(), id);
      }
      if (await page.locator("#rightHistoryDock").getAttribute("data-dock-drawer") === "true") {
        await page.locator("#dockCloseBtn").click();
      }
    }
    await page.locator("#focusProfileChipBtn").click();
    await page.locator("#settingsModal").waitFor();
    for (const section of ["workspace", "appearance", "scientific", "date", "percentage", "history"]) {
      if (await page.locator("#settingsSectionSelect").isVisible()) {
        await page.locator("#settingsSectionSelect").selectOption(section);
      } else {
        await page.locator('[data-settings-target="' + section + '"]').click();
      }
      const top = await page.locator("#settings-" + section).evaluate(n => {
        const r = n.getBoundingClientRect(), pane = document.querySelector("#settingsScroll").getBoundingClientRect();
        return r.top >= pane.top - 2 && r.top < pane.bottom;
      });
      assert.ok(top, "Settings section not in view: " + section);
      assert.equal(await page.evaluate(() => document.activeElement.id), "settings-" + section);
      await page.locator("#settings-" + section + " + .settings-up").click();
      assert.equal(await page.locator("#settingsScroll").evaluate(n => n.scrollTop), 0);
    }
    await page.keyboard.press("Escape");
    for (const name of ["shortcuts", "about"]) {
      await page.locator("#" + name + "Btn").click();
      await page.locator("#" + name + "Modal").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("#" + name + "Modal").waitFor({ state: "hidden" });
    }
    await page.keyboard.press("Control+k");
    await page.locator("#paletteInput").waitFor();
    assert.ok(await page.locator("#paletteList [role=option]").count() > 0);
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.locator("#paletteInput").getAttribute("aria-activedescendant"), "palette-opt-1");
    await page.keyboard.press("Escape");
    if (output && width === 390 && contrast === "high" && [["de","daylight"],["ar","terminal"],["ja","retro"]].some(([l,t]) => l === lang && t === theme)) {
      await openTool("units");
      await page.selectOption("#phoneUnitCategory", "length");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: join(output, label + ".png") });
    }
    assert.deepEqual(faults, []);
    cases.push(config);
  } catch (error) {
    issues.push({ ...config, error: String(error.message).split("\n").slice(0, 4).join(" ") });
    console.error(label + " " + issues.at(-1).error);
  } finally { await context.close(); }
}

try {
  // Isolated profiles prevent cross-locale storage or service worker leakage.
  for (const [lang] of languageMenu) {
    for (const theme of themes) {
      for (const contrast of ["high", "normal"]) {
        await Promise.all(sizes.map(([width, height]) => walkthrough({ lang, theme, contrast, width, height })));
      }
    }
    console.log(lang + " complete: " + cases.length + " passed, " + issues.length + " failed");
  }
} finally {
  await browser.close();
  await server.close();
  if (output) writeFileSync(join(output, "matrix.json"), JSON.stringify({ build: manifest.cacheName, cases, issues }, null, 2) + "\n");
}
assert.equal(issues.length, 0, "Workspace matrix failures");
console.log(cases.length + " workspace configurations passed.");

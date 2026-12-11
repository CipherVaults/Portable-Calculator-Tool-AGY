// The parent captures the actual HWND and owns process cleanup.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { statsDriver } from "./stats-workbench-qa.mjs";

const [port, name] = process.argv.slice(2);
assert(/^\d{1,5}$/.test(port) && Number(port) <= 65535);
const scene = name.replace(/^stat-/, "");
let browser;
for (let i = 0; i < 90 && !browser; i++) {
  try {
    browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { timeout: 1500 });
  } catch {
    await delay(200);
  }
}
assert(browser, "Release WebView2 did not start");
try {
  let page;
  for (let n = 0; n < 150 && !page; n++) {
    page = browser
      .contexts()[0]
      .pages()
      .find((p) => /^https?:\/\/tauri\.localhost\//.test(p.url()) && !/[?&]standby=/.test(p.url()));
    if (!page) await delay(100);
  }
  assert(page, "Application window unavailable");
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector('html[data-engine-ready="true"][data-engine-mode="tauri"]');
  await page.bringToFront();
  await page.locator('[data-key-id="home"]').click();
  await page.locator('[data-app="stat"]').click();
  const mini = scene === "mini-stat";
  assert.equal(new URL(page.url()).searchParams.get("mini") === "1", mini);
  const g = statsDriver(page, mini);
  await g.tab("lists");
  const groups = ["anova", "interaction"].includes(scene);
  await g.list(1, groups ? [1, 1, 2, 2, 1, 1, 2, 2] : [1, 2, 2, 3, 4, 4, 5, 13]);
  if (groups || ["lists", "regression", "three-graphs"].includes(scene))
    await g.list(2, groups ? [1, 1, 1, 1, 2, 2, 2, 2] : [3, 5, 6, 8, 9, 10, 12, 27]);
  if (scene === "lists") {
    await g.edit("list", 1);
    await g.edit("color", 2);
    await g.action("saveCell").click();
    await g.pane.locator('[data-stat-cell="1,1"][data-stat-color="2"]').waitFor();
  } else {
    if (scene === "three-graphs") {
      await g.list(3, [5, 4, 5, 7, 9, 10, 12, 16]);
      await g.tab("chart");
      for (const [slot, model, y] of [
        [1, "linearAxB", 2],
        [2, "quadratic", 3],
        [3, "logarithmic", 3],
      ]) {
        await g.edit("slot", slot);
        await g.edit("graph-kind", model);
        await g.edit("graph-y", y);
      }
    } else if (groups) {
      await g.list(3, [1, 3, 5, 7, 2, 4, 10, 12]);
      await g.tab("tests");
      await g.edit("test", "anova2");
    } else if (scene === "regression") {
      await g.tab("models");
      await g.edit("model", "linearAxB");
      await g.edit("forecast", "6");
    } else if (scene === "test" || scene === "interval") {
      const interval = scene === "interval";
      await g.tab(interval ? "intervals" : "tests");
      await g.edit(interval ? "interval" : "test", "t1");
      if (!interval) await g.edit("nullMean", "1");
    } else {
      await g.tab("chart");
      await g.edit("graph-kind", mini ? "box" : scene);
      if (scene === "histogram" || scene === "brokenLine") {
        await g.edit("start", "0");
        await g.edit("width", "2");
        await g.edit("overlay", 1);
      }
    }
    await g.run();
    if (scene === "three-graphs") {
      await g.action("trace").click();
      await g.action("nextPoint").click();
    }
    for (const host of mini ? [g.lcd] : [g.lcd, g.pane]) {
      const result = host.locator(".stat-result");
      const focus =
        scene === "anova"
          ? result.locator('[data-stat-table="anova"]')
          : scene === "interaction"
            ? result.locator('svg[data-stat-plot^="interaction"]')
            : result;
      if (scene === "three-graphs")
        assert.equal(await host.locator('[data-stat-layer="regression"]').count(), 3);
      await focus.evaluate((n) => n.scrollIntoView({ block: "start" }));
    }
  }
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.deepEqual(errors, []);
  console.log("Native statistics scene ready", scene);
} finally {
  await browser.close();
}

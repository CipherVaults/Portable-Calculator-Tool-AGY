import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { geometryDriver } from "./math-stress-geometry.mjs";
import { verifyInstrumentRegistration } from "./instrument-geometry-qa.mjs";

const [port, scene] = process.argv.slice(2);
assert(/^\d{1,5}$/.test(port) && +port <= 65535);
const scenes = {
  "geometry-euler": "geo-euler", "geometry-lock": "geo-locked-angle-B",
  "geometry-lens": "geo-lens", "geometry-locus": "geo-locus-circle",
  "mini-geometry": "geo-tangent",
};
assert(Object.hasOwn(scenes, scene), "Unknown Geometry scene");
const mini = scene === "mini-geometry";
const fixture = JSON.parse(execFileSync(process.env.PYTHON || "python",
  [fileURLToPath(new URL("./geometry_oracle.py", import.meta.url)), scenes[scene]], {encoding:"utf8"}));
let browser;
try {
  for (let i=0; i<90 && !browser; i++) {
    try { browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {timeout:1500}); }
    catch { await delay(200); }
  }
  assert(browser, "Release WebView2 did not open its QA endpoint");
  const context = browser.contexts()[0];
  let page;
  const deadline = Date.now() + 15000;
  do {
    page = context.pages().find(p => /^https?:\/\/tauri\.localhost\//.test(p.url()) && !/[?&]standby=/.test(p.url()));
    if (!page) await delay(75);
  } while (!page && Date.now() < deadline);
  assert(page, "No native calculator window");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.waitForSelector('html[data-engine-ready="true"][data-engine-mode="tauri"]');
  assert.equal(new URL(page.url()).searchParams.get("mini") === "1", mini);
  await page.bringToFront();
  const g = geometryDriver(page, mini);
  await g.open();
  if (mini) await verifyInstrumentRegistration(page, {fittedMini:true});
  await g.create(fixture.request);
  if (fixture.request.drag) await g.drag(fixture.request.drag);
  if (scene === "geometry-lock") {
    await g.object({ kind:"polygon", id:"ABC", refs:["A","B","C"] });
  } else if (scene === "geometry-euler") {
    await g.object({ kind:"line", id:"GH", refs:["G","H"] });
  }
  if (fixture.request.animation) await g.form("animate", "record", fixture.request.animation);
  for (const scope of g.scopes) {
    if (fixture.request.animation) {
      const data = await g.animation(scope);
      assert.equal(data.locus.length, fixture.checks.locus.length);
      data.rows.forEach((row, i) => row.forEach((value, j) =>
        assert(Math.abs(value-fixture.checks.rows[i][j]) < 2e-7)));
    } else {
      const values = await g.values(scope);
      if (fixture.request.drag) {
        assert(Math.abs(values[3]) < 2e-7 && Math.abs(values[4]-90) < 2e-7);
      } else {
        assert.equal(values.length, fixture.checks.values.length);
        values.forEach((value, i) => assert(Math.abs(value-fixture.checks.values[i]) < 2e-7));
      }
    }
    assert(await scope.locator("svg.geo-canvas").isVisible());
  }
  await g.pane.locator("svg.geo-canvas").scrollIntoViewIfNeeded();
  assert.deepEqual(errors, []);
  console.log("Native Geometry scene ready: " + scene);
} finally {
  if (browser) await browser.close();
}

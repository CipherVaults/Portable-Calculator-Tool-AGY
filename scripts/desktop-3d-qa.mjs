// One process per scene. desktop-visual-qa.ps1 captures the HWND after this
// driver disconnects and verifies that every isolated WebView2 process exits.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { graph3dDriver } from "./math-stress-3d.mjs";
import { verifyInstrumentRegistration } from "./instrument-geometry-qa.mjs";

const [port, scene] = process.argv.slice(2);
assert(/^\d{1,5}$/.test(port) && +port <= 65535);
const host = "http://127.0.0.1:" + port;
let browser;
for (let i = 0; i < 90 && !browser; i++) {
  try { browser = await chromium.connectOverCDP(host, { timeout: 1500 }); }
  catch { await delay(200); }
}
assert(browser, "Release WebView2 did not open its QA endpoint");
const mini = scene === "mini-3d";
const errors = [];
try {
  const context = browser.contexts()[0];
  let page;
  const deadline = Date.now() + 15000;
  do {
    page = context.pages().find(p => /^https?:\/\/tauri\.localhost\//.test(p.url()) && !/[?&]standby=/.test(p.url()));
    if (!page) await delay(75);
  } while (!page && Date.now() < deadline);
  assert(page, "Release window did not navigate to the application");
  page.on("pageerror", e => errors.push(e.message));
  await page.waitForSelector('html[data-engine-ready="true"][data-engine-mode="tauri"]');
  assert.equal(new URL(page.url()).searchParams.get("mini") === "1", mini);
  await page.bringToFront();
  const g = graph3dDriver(page, mini);
  const painted = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await g.open();
  if (mini) {
    await verifyInstrumentRegistration(page, { fittedMini: true });
    await g.tab("graph");
    const before = await g.signature(g.lcd);
    await g.key("right");
    await painted();
    assert.notEqual(await g.signature(g.lcd), before, "rotating the standalone Mini did not redraw it");
  } else if (scene === "line-plane") {
    await g.object(0, {kind:"line", point:[1,2,0], direction:[1,0,1]});
    await g.object(1, {kind:"plane", normal:[0,0,1], offset:2});
    await g.tab("relations");
    await g.readback([g.lcd, g.pane], {classification:"INTERSECT", point:[3,2,2], distance:0, angle:45});
  } else if (scene === "cross-section") {
    await g.object(0, {kind:"sphere", center:[0,0,0], radius:5});
    await g.object(1, {kind:"none"});
    await g.tab("slice");
    await g.input("axis", "z");
    await g.input("value", 3);
    await g.readback([g.pane, g.lcd].map(scope => scope.locator('[data-g3-section="0"]')),
      {kind:"CIRCLE", radius:4, center:[0,0]});
  } else if (scene === "surface-plane") {
    await g.object(0, {kind:"explicit", z:"(x^2+y^2)/3-2"});
    await g.object(1, {kind:"plane", normal:[0,0,1], offset:0});
    await g.tab("graph");
    await painted();
    await Promise.all([g.signature(g.pane), g.signature(g.lcd)]);
  } else if (scene === "synchronized-3d") {
    await g.object(0, {kind:"parametric", x:"(2+cos(t))*cos(s)", y:"(2+cos(t))*sin(s)",
      z:"sin(t)", sRange:[0,Math.PI*2], tRange:[0,Math.PI*2]});
    await g.object(1, {kind:"none"});
    await g.tab("graph");
    const scopes = [g.pane, g.lcd];
    const before = await Promise.all(scopes.map(g.signature));
    await g.key("right");
    await painted();
    for (const [i, scope] of scopes.entries()) assert.notEqual(await g.signature(scope), before[i]);
    await g.action("zoomIn").click();
    await g.action("zoomIn").click();
    await g.action("trace").click();
    // This exact angle avoids a near-zero cosine residual in the published readout.
    await g.input("s", 0);
    await g.input("t", 0);
    await g.readback(scopes, {point:[3,0,0]});
    await g.pane.locator("[data-g3-result=point]").scrollIntoViewIfNeeded();
  } else throw Error("Unknown release scene " + scene);
  await painted();
  assert.deepEqual(errors, []);
  console.log("Native 3D scene ready: " + scene);
} finally {
  await browser.close(); // disconnect Playwright; the PowerShell parent owns the process.
}

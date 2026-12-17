#!/usr/bin/env node
// Run after build-web. Each browser gets its own origin and profile. The two
// workers differ only in cache identity, so both use the same real engine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

const read = file => readFileSync(new URL("../target/web/" + file, import.meta.url), "utf8");
const { cacheName } = JSON.parse(read("build-manifest.json"));
const previous = cacheName + "-previous";
const initial = Buffer.from(read("sw.js").replace(cacheName, previous));
const engines = { chromium, firefox, webkit };

async function verify(name) {
  assert(Object.hasOwn(engines, name), "Unknown browser " + name);
  let updated = false;
  const app = await startStaticServer({
    fixture: path => !updated && path === "sw.js" ? { body: initial } : undefined,
  });
  let browser;
  try {
    browser = await engines[name].launch(name === "chromium" ? { executablePath: findLocalBrowser() } : {});
    const context = await browser.newContext({
      locale: "en-US", viewport: { width: 390, height: 844 }, hasTouch: true,
    });
    context.setDefaultTimeout(60000);
    const errors = [];
    const open = async () => {
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(app.url + "/?view=standard&lang=en");
      await page.waitForFunction(() => navigator.serviceWorker.controller &&
        document.documentElement.dataset.engineReady === "true");
      return page;
    };
    const page = await open();
    const versions = () => page.evaluate(async () => (await caches.keys())
      .filter(k => k.startsWith("pcalc:")).map(k => k.split(":").pop()).sort());
    const save = page.locator('[data-i18n="platform.saveReload"]');
    assert.deepEqual(await versions(), [previous]);
    assert.equal(await save.count(), 0, name + " offered an update on first installation");

    const keys = async (...items) => {
      for (const k of items) await page.locator('[data-std-key="' + k + '"]').tap();
    };
    await keys("7", "mul", "6", "equals");
    await page.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "42");
    const other = await open();
    updated = true;
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await save.waitFor();
    assert.deepEqual(await versions(), [cacheName, previous]);

    await save.tap();
    await page.locator('[data-i18n="platform.otherTabs"]').waitFor();
    await other.close();
    await Promise.all([page.waitForEvent("load"), save.tap()]);
    await page.waitForFunction(() => document.documentElement.dataset.engineReady === "true");
    assert.deepEqual(await versions(), [cacheName]);
    assert.equal(await save.count(), 0);
    await context.setOffline(true);
    await page.goto(app.url + "/index.html?view=standard&lang=en");
    await page.waitForFunction(() => !!document.documentElement.dataset.engineReady);
    assert.equal(await page.locator("html").getAttribute("data-engine-ready"), "true", name + " offline engine");
    await keys("clear", "9", "mul", "9", "equals");
    await page.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "81");
    await page.goto(app.url + "/manual/index.html?lang=ar#units");
    await page.locator('nav a[aria-current][data-id="units"]').waitFor({ state: "attached" });
    assert.equal(await page.locator("html").getAttribute("lang"), "ar");
    assert.deepEqual(errors, []);
    console.log(name, browser.version(), "passed first install, two-tab update, offline calculation and Arabic manual");
  } finally {
    await browser?.close();
    await app.close();
  }
}

const requested = process.argv.slice(2);
for (const name of requested.length ? requested : ["chromium"]) await verify(name);

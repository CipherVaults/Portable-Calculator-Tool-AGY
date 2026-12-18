#!/usr/bin/env node
// Run after build-showcase.mjs. Exercise only loopback content in a fresh
// profile. Release URLs are checked as data and never fetched by CI.
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

// Simulate a browser which already controls the app, manual and demo with
// the old cache-first worker. Keep the production worker and all new app
// assets intact, including their integrity checks and real activation gate.
async function checkUpgrade(browser, dir, route) {
  let legacy = true;
  const marker = '<span id="appFooter">Portable Calculator Tool · v2.3.0</span>';
  const stub = `
    self.addEventListener("install", e => e.waitUntil((async () => {
      const cache = await caches.open("pcalc-legacy");
      await cache.addAll(["./", "./index.html", "./manual/index.html", "./showcase/index.html"]);
      await self.skipWaiting();
    })()));
    self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
    self.addEventListener("fetch", e => e.respondWith(caches.open("pcalc-legacy")
      .then(c => c.match(e.request, {ignoreSearch:true})).then(hit => hit || fetch(e.request))));
  `;
  const site = await startStaticServer({ dir, fixture(rel) {
    if (!legacy) return;
    if (rel === "sw.js") return { body: Buffer.from(stub) };
    if (rel.endsWith("index.html")) return { body: Buffer.from(marker) };
  } });
  const context = await browser.newContext({ viewport: { width:390, height:844 } });
  const errors = [];
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(site.url);
    await page.evaluate(async () => {
      localStorage.setItem("test:kept", "42");
      await navigator.serviceWorker.register("./sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    assert.match(await page.locator("#appFooter").innerText(), /v2\.3\.0/);
    legacy = false;
    if (route === "manual") {
      await page.goto(site.url + "/showcase/beta-1.html");
      await page.locator('a[lang="ja"]').click();
      await page.locator('nav a[aria-current][data-id="geometry"]').waitFor({ state: "attached" });
      assert.equal(await page.locator("html").getAttribute("lang"), "ja");
      assert.equal(await page.locator(".reader-live article").count(), 44);
    } else {
      const inUse = await context.newPage();
      await inUse.goto(site.url + "/?view=scientific");
      await page.goto(site.url + "/open-beta-1.html?view=standard");
      await page.locator("#actions:visible").waitFor();
      assert.match(await page.locator("h1").innerText(), /Close the other/);
      assert.match(await inUse.locator("#appFooter").innerText(), /v2\.3\.0/);
      const retry = page.getByRole("button", { name: "Try again" });
      if (route === "offline-retry") {
        await inUse.evaluate(() => {
          const draft = document.createElement("input");
          draft.id = "testDraft";
          document.body.append(draft);
        });
        await inUse.locator("#testDraft").fill("unsaved");
        await page.evaluate(() => {
          window.blocked = 0;
          navigator.serviceWorker.addEventListener("message", event => {
            if (event.data === "pcalc-other-tabs") window.blocked++;
          });
        });
        // The offline bundle is complete but does not contain this launcher.
        // Keep the other tab open through a whole retry. It must stay usable.
        await context.setOffline(true);
        await retry.click();
        await page.waitForFunction(() => window.blocked > 0);
        await page.locator("#actions:visible").waitFor();
        assert.match(await page.locator("h1").innerText(), /Close the other/);
        assert.equal(await inUse.locator("#testDraft").inputValue(), "unsaved");
        assert.match(await inUse.locator("#appFooter").innerText(), /v2\.3\.0/);
        // Close during the next retry, only after a real refusal. No sleep
        // or timing guess about when the worker still sees this client.
        await page.evaluate(() => { window.blocked = 0; });
        await retry.click();
        await page.waitForFunction(() => window.blocked > 0);
        await inUse.close();
      } else {
        await inUse.close();
        await retry.click();
      }
      await page.locator('html[data-engine-ready="true"]').waitFor({ state:"attached" });
      assert.match(await page.locator("#appFooter").textContent(), /v3\.0\.0-beta\.1/);
      assert.equal(new URL(page.url()).searchParams.get("view"), "standard");
    }
    assert.equal(new URL(page.url()).searchParams.get("build"), "3.0.0-beta.1");
    assert.equal(await page.evaluate(() => localStorage.getItem("test:kept")), "42");
    await context.setOffline(true);
    await page.goto(site.url + "/manual/index.html?lang=ar#worksheet-lists");
    await page.locator('nav a[aria-current][data-id="worksheet-lists"]').waitFor({ state: "attached" });
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(await page.locator(".reader-live article").count(), 44);
    await page.goto(site.url + "/index.html?view=standard");
    await page.locator('html[data-engine-ready="true"]').waitFor({ state: "attached" });
    assert.match(await page.locator("#appFooter").textContent(), /v3\.0\.0-beta\.1/);
    assert.deepEqual(errors, []);
  } catch (error) {
    const status = await page?.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration();
      return {
        path: location.pathname,
        title: document.querySelector("h1")?.textContent,
        ready: document.documentElement.dataset.engineReady,
        online: navigator.onLine,
        worker: navigator.serviceWorker?.controller?.state,
        waiting: reg?.waiting?.state,
        installing: reg?.installing?.state,
      };
    }).catch(() => null);
    console.error("Offline upgrade check failed", { route, status, errors });
    throw error;
  } finally {
    await context.close();
    await site.close();
  }
}

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "target", "pages");
const site = await startStaticServer({ dir });
const start = site.url + "/showcase/index.html";
const errors = [];
let browser;
try {
  browser = await chromium.launch({ executablePath: findLocalBrowser() });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    if (response.status() >= 400) errors.push(response.url());
  });
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(start);
  const links = await page.locator("a").evaluateAll(nodes => nodes.map(a => a.href));
  const internal = [...new Set(links)].map(value => new URL(value)).filter(url => url.origin === site.url);
  const assets = links.filter(link => link.includes("/releases/download/"));
  assert.equal(new Set(assets).size, 8);
  assert(assets.every(link => link.startsWith(
    "https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/releases/download/v3.0.0-beta.1/")));
  const broken = await page.evaluate(async () => {
    const images = [...document.images];
    await Promise.all(images.map(img => {
      img.loading = "eager";
      return img.decode();
    }));
    const ids = new Set();
    const bad = [];
    for (const { id } of document.querySelectorAll("[id]")) {
      if (ids.has(id)) bad.push(id);
      ids.add(id);
    }
    for (const a of document.querySelectorAll('a[href^="#"]')) if (!ids.has(a.hash.slice(1))) bad.push(a.href);
    return bad.concat(images.filter(i => i.naturalWidth !== Number(i.getAttribute("width")) ||
      i.naturalHeight !== Number(i.getAttribute("height")) || !i.hasAttribute("alt")).map(i => i.src));
  });
  assert.deepEqual(broken, []);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  for (const [width, height] of [[1366, 768], [768, 1024], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    assert(await fits(), "Overflow at " + width);
    await page.locator("#obsidian").focus();
    for (const finish of ["daylight", "retro", "obsidian"]) {
      await page.keyboard.press("ArrowRight");
      assert(await page.locator("#" + finish).isChecked());
      assert.equal(await page.locator(".face:visible").getAttribute("href"), finish + ".png");
    }
    const first = page.locator('[role="tab"]').first();
    await first.click();
    await first.press("ArrowRight");
    assert.equal(await page.locator('[role="tabpanel"]:visible').getAttribute("id"), "geometry");
    assert.equal(new URL(page.url()).hash, "#geometry");
    const art = page.locator("#geometry .art");
    await art.press("Enter");
    const viewer = page.locator("dialog[open]");
    await viewer.waitFor();
    const size = viewer.locator("#size");
    for (const label of ["Actual size", "Fit image"]) {
      assert.equal(await size.innerText(), label);
      assert(await size.evaluate(el => el.scrollWidth <= el.clientWidth), "Scale button clipped at " + width);
      assert.equal(await viewer.locator(".canvas").evaluate(el =>
        el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight), label === "Fit image");
      await size.click();
    }
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    assert(await art.evaluate(el => el === document.activeElement));
  }
  await page.goto(start + "#statistics");
  await page.locator("#statistics:not([hidden])").waitFor();
  assert.equal(await page.locator('[role="tab"][aria-selected="true"]').getAttribute("href"), "#statistics");
  for (const tab of await page.getByRole("tab").all()) {
    await tab.click();
    const active = await tab.getAttribute("aria-controls");
    assert.equal(await page.locator('[role="tabpanel"]:visible').getAttribute("id"), active);
  }
  const plain = await browser.newPage({ javaScriptEnabled: false });
  await plain.goto(start);
  assert.equal(await plain.locator(".panel:visible").count(), 6);
  await plain.close();

  // Verify the actual reader and app resolve the destinations in the tour.
  const views = internal.filter(url => url.searchParams.has("view"));
  const guides = internal.filter(url => url.pathname === "/manual-beta-1.html" && url.hash);
  assert.equal(views.length, 6);
  assert.equal(guides.length, 8);
  for (const url of guides) {
    await page.goto(url.href);
    const slug = url.hash.slice(1);
    await page.locator('nav a[aria-current][data-id="' + slug + '"]').waitFor({ state: "attached" });
    assert.equal(await page.locator("html").getAttribute("lang"), url.searchParams.get("lang") || "en");
  }
  for (const url of views) {
    await page.goto(url.href);
    const tool = url.searchParams.get("view");
    await page.locator('[data-active-tool="' + tool + '"]').waitFor({ state: "attached" });
  }
  assert.deepEqual(errors, []);
  for (const route of ["manual", "app", "offline-retry"]) await checkUpgrade(browser, dir, route);
  console.log("Old offline routes upgraded via demo and main, with a second tab, offline retry and offline reopen");
  console.log("Showcase verified — 4 viewport sizes, 3 finishes, 6 panels, 6 workspaces, 8 chapters and 8 downloads");
} finally {
  await browser?.close();
  await site.close();
}

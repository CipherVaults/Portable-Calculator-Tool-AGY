// Exercise the built Settings dialog and its durable IndexedDB migration in Chromium.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { startStaticServer } from "./serve-web.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";

const server = await startStaticServer();
const browser = await chromium.launch({ executablePath: findLocalBrowser() });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const failures = [];
page.on("pageerror", error => failures.push(error.message));
const ready = async () => page.locator('html[data-engine-ready="true"]').waitFor();

// Store raw bytes just as a previous app would. Read them back independently of the app.
async function settingsRecord(raw, mirror) {
  return page.evaluate(async ({ raw, mirror }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("portable-calculator-tool-v1", 2);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      if (raw !== undefined) {
        const tx = db.transaction("docs", "readwrite");
        const store = tx.objectStore("docs");
        if (raw === null) store.delete("settings");
        else store.put(raw, "settings");
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        });
        if (mirror === null) localStorage.removeItem("pcalc:v1:contrast");
        else localStorage.setItem("pcalc:v1:contrast", mirror);
      }
      const tx = db.transaction("docs");
      return await new Promise((resolve, reject) => {
        const req = tx.objectStore("docs").get("settings");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } finally { db.close(); }
  }, { raw, mirror });
}

try {
  await page.goto(server.url);
  await ready();
  assert.equal(JSON.parse(await settingsRecord()).contrast, "high");
  const legacy = { schemaVersion: 1, theme: "retro", miniSciWidth: 390, miniSciHeight: 680,
    visibleTools: ["date", "percent"], focusProfile: "custom", confirmCountdownEdit: false };
  for (const [mirror, expected] of [[null, "high"], ["broken", "high"], ["more", "high"], ["system", "system"], ["normal", "normal"]]) {
    await settingsRecord(JSON.stringify(legacy), mirror);
    await page.reload();
    await ready();
    assert.deepEqual(JSON.parse(await settingsRecord()), { ...legacy, schemaVersion: 2, contrast: expected });
    assert.equal(await page.locator("html").getAttribute("data-contrast-pref"), expected);
  }
  const durable = { ...legacy, schemaVersion: 2, contrast: "normal" };
  await settingsRecord(JSON.stringify(durable), "more");
  await page.goto(server.url + "/?contrast=aaa");
  await ready();
  assert.equal(await page.locator("html").getAttribute("data-contrast"), "more");
  assert.deepEqual(JSON.parse(await settingsRecord()), durable);
  await page.goto(server.url);
  await ready();
  assert.equal(await page.locator("html").getAttribute("data-contrast"), "normal");
  assert.equal(await page.evaluate(() => localStorage.getItem("pcalc:v1:contrast")), "normal");
  for (const raw of ['{"schemaVersion":3,"future":true}', '{"schemaVersion":2,"contrast":"unknown"}', '{bad']) {
    await settingsRecord(raw, null);
    await page.reload();
    await ready();
    assert.equal(await settingsRecord(), raw);
  }
  await settingsRecord(null, null);
  await page.reload();
  await ready();
  await page.locator("#settingsBtn").click();
  assert.equal(await page.locator(".settings-category").count(), 6);
  const sections = ["workspace", "appearance", "scientific", "date", "percentage", "history"];
  assert.deepEqual(await page.locator(".settings-category h2").evaluateAll(nodes => nodes.map(n => n.id)), sections.map(s => "settings-" + s));
  await page.locator("[data-settings-target=appearance]").click();
  // Hold a real IDB write transaction while the two controls receive independent
  // clicks. The Mini dimensions model a second writer committing before either edit.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("portable-calculator-tool-v1", 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("docs", "readwrite");
    const store = tx.objectStore("docs");
    const read = store.get("settings");
    let release = false;
    window.releaseQaSettingsLock = () => { release = true; };
    tx.oncomplete = tx.onabort = () => db.close();
    const deadline = Date.now() + 20000;
    function hold() {
      if (!release && Date.now() < deadline) store.get("settings").onsuccess = hold;
    }
    read.onsuccess = () => {
      const existing = JSON.parse(read.result);
      store.put(JSON.stringify({ ...existing, miniSciWidth: 398, miniSciHeight: 735 }), "settings");
      hold();
    };
  });
  try {
    await page.locator("[data-theme-choice=daylight]").click();
    await page.locator("[data-contrast-choice=normal]").click();
    assert.equal(await page.evaluate(() => localStorage.getItem("pcalc:v1:contrast")), "more");
  } finally {
    await page.evaluate(() => window.releaseQaSettingsLock());
  }
  await page.waitForFunction(() => document.documentElement.dataset.themePref === "daylight" &&
    document.documentElement.dataset.contrastPref === "normal");
  const overlap = JSON.parse(await settingsRecord());
  assert.deepEqual([overlap.theme, overlap.contrast, overlap.miniSciWidth, overlap.miniSciHeight],
    ["daylight", "normal", 398, 735]);

  // A newer writer can replace a valid record after this window opens. The
  // attempted changes must keep its bytes, the checked controls and both mirrors.
  const future = '{"schemaVersion":3,"future":"other writer"}';
  await settingsRecord(future, "normal");
  await page.locator("[data-theme-choice=retro]").click();
  await page.locator("#settingsSaveError").waitFor();
  await page.locator("[data-contrast-choice=high]").click();
  await page.waitForFunction(() => document.querySelector("[data-contrast-choice=normal]").checked);
  assert.equal(await settingsRecord(), future);
  assert.deepEqual(await page.evaluate(() => [
    document.documentElement.dataset.themePref, document.documentElement.dataset.contrastPref,
    localStorage.getItem("pcalc:v1:theme"), localStorage.getItem("pcalc:v1:contrast"),
  ]), ["daylight", "normal", "daylight", "normal"]);
  await settingsRecord(JSON.stringify(overlap), "normal");
  for (const theme of ["daylight", "retro", "system", "terminal"]) {
    await page.locator('[data-theme-choice="' + theme + '"]').click();
    await page.waitForFunction(value => document.documentElement.dataset.themePref === value, theme);
    assert.equal(await page.locator("#settingsFinishField").isHidden(), theme !== "retro");
  }
  const radio = page.locator('input[data-contrast-choice=system]');
  await radio.check();
  await page.waitForFunction(() => localStorage.getItem("pcalc:v1:contrast") === "system");
  await page.emulateMedia({ contrast: "more" });
  await page.waitForFunction(() => document.documentElement.dataset.contrast === "more");
  assert.equal(JSON.parse(await settingsRecord()).contrast, "system");
  await page.emulateMedia({ contrast: "no-preference" });
  await page.locator('input[data-contrast-choice=high]').check();
  await page.waitForFunction(() => localStorage.getItem("pcalc:v1:contrast") === "more");

  const peer = await context.newPage();
  peer.on("pageerror", error => failures.push(error.message));
  try {
    await peer.goto(server.url);
    await peer.locator('html[data-engine-ready="true"]').waitFor();
    await page.locator('[data-settings-target="scientific"]').click();
    assert.equal(await peer.locator("#sciAfterResult").inputValue(), "answer");
    for (const mode of ["edit", "answer"]) {
      await page.locator("#sciAfterResult").selectOption(mode);
      await peer.waitForFunction(value => document.getElementById("sciAfterResult").value === value, mode);
      assert.equal(JSON.parse(await settingsRecord()).cardLayouts.scientific.postResultMode, mode);
    }
  } finally {
    await peer.close();
  }
  await page.locator('[data-settings-target="appearance"]').click();

  const locales = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"];
  for (const lang of locales) {
    await page.locator("#settingsLangSelect").selectOption(lang);
    await page.waitForFunction(code => document.documentElement.lang === code, lang);
    for (const width of [390, 1020, 1280]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : width === 1020 ? 740 : 800 });
      for (const scale of ["100", "150"]) {
        await page.locator('[data-scale-choice="' + scale + '"]').click();
        const clipped = await page.locator(".settings-scroll").evaluate(n => n.scrollWidth > n.clientWidth + 1);
        assert.equal(clipped, false, [lang, width, scale].join(" / "));
      }
    }
  }
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#settingsBtn").evaluate(n => n === document.activeElement), true);
  assert.deepEqual(failures, []);
  console.log("Settings QA passed: 5 legacy migrations, durable preference and override, 3 protected documents, overlapping theme/contrast and Mini writes, failed-write controls and mirrors, 4 theme transitions, OS contrast, focus restoration, both Scientific choices in a second open window and 72 locale/size/scale combinations.");
} finally {
  await browser.close();
  await server.close();
}

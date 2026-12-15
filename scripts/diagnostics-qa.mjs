// Inspect the same report a user can save in the PWA and offline file.
// All storage, downloads and clipboard writes stay in an isolated context.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

const record = "pcalc:diagnostics:v1";
const privateText = "not_for_a_report_1048291";
const standalone = new URL("../target/web-single/portable-calculator-tool.html", import.meta.url).href;
const ready = page => page.locator('html[data-engine-ready="true"]').waitFor({ timeout: 45000 });
const stored = page => page.evaluate(key => localStorage.getItem(key), record);
const review = async page => {
  await page.click("#diagnosticReview");
  const report = page.locator("#diagnosticReport");
  await report.waitFor();
  const text = await report.inputValue();
  assert(!text.includes(privateText));
  assert(!text.includes("file:///"));
  assert(!text.includes("Mozilla"));
  assert.equal(await report.evaluate(el => el.readOnly && el.dir === "ltr" && document.activeElement === el), true);
  return { text, data: JSON.parse(text) };
};
async function openPanel(page) {
  await page.click("#settingsBtn");
  const menu = page.locator("#settingsSectionSelect");
  if (await menu.isVisible()) await menu.selectOption("diagnostics");
  else await page.click("[data-settings-target=diagnostics]");
  await page.locator("#diagnosticReview").waitFor();
}
async function enterFault(page) {
  await page.evaluate(secret => {
    dispatchEvent(new ErrorEvent("error", {
      message: secret, filename: "file:///" + secret + "/src/tools/scientific.js",
      error: new TypeError(secret), lineno: 802, colno: 17,
    }));
  }, privateText);
}
async function download(page, text) {
  const pending = page.waitForEvent("download");
  await page.click("#diagnosticSave");
  const download = await pending;
  assert.equal(download.suggestedFilename(), "PCT-diagnostics.json");
  const chunks = [];
  for await (const part of await download.createReadStream()) chunks.push(part);
  assert.deepEqual(Buffer.concat(chunks), Buffer.from(text, "utf8"));
  await page.click("#diagnosticCopy");
  await page.waitForFunction(() => window.copiedReport !== undefined);
  assert.equal(await page.evaluate(() => window.copiedReport), text);
}

async function withSession(browser, run) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: value => { window.copiedReport = value; },
      } });
      document.execCommand = () => false;
    });
    const page = await context.newPage();
    const failures = [];
    page.on("pageerror", e => failures.push(e.message));
    await run(page, context);
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
  }
}

async function verifySharing(page, url, build, context) {
  const network = [];
  page.on("request", request => {
    if (request.method() !== "GET" || /^https?:/.test(request.url()) &&
        new URL(request.url()).origin !== new URL(url).origin) network.push(request.method());
  });
  await page.goto(url + "?view=standard&lang=en&theme=terminal&sample=" + privateText);
  await ready(page);
  for (const key of ["6", "*", "7", "Enter"]) await page.keyboard.press(key);
  await page.waitForFunction(() => document.querySelector("#stdDisplay").textContent.trim() === "42");
  assert.equal(await stored(page), null);
  await enterFault(page);
  assert(!(await stored(page)).includes(privateText));
  await openPanel(page);
  assert(!await page.locator("#diagnosticSave").isVisible());
  const { data, text } = await review(page);
  assert.equal(data.host, url === standalone ? "single_file" : "browser_pwa");
  assert.equal(data.engine, url === standalone ? "worker-single" : "worker");
  assert.equal(data.phase, "ready");
  assert.equal(data.enabled, true);
  assert.equal(data.storage, "local");
  assert(data.startupMs >= 0 && Number.isInteger(data.startupMs));
  assert(data.engineRoundTrip.samples > 0);
  assert(data.engineRoundTrip.maxMs >= data.engineRoundTrip.medianMs);
  assert.equal(data.incidents.length, 1);
  const incident = data.incidents[0];
  assert.equal(incident.kind, "ui_error");
  assert.equal(incident.type, "TypeError");
  assert.equal(incident.area, "scientific");
  assert.equal(incident.workspace, "standard");
  assert.equal(incident.line, 802);
  assert.match(data.build, /^[0-9a-f]{16}$/);
  if (build.value) assert.equal(data.build, build.value);
  build.value = data.build;
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "diagnosticSave");
  // A subsequent error should never change bytes the user already reviewed.
  await page.waitForFunction(key => performance.now() > JSON.parse(localStorage.getItem(key)).incidents[0].afterMs + 230, record);
  await page.evaluate(secret => {
    dispatchEvent(new PromiseRejectionEvent("unhandledrejection", {
      promise: Promise.resolve(), reason: new ReferenceError(secret),
    }));
  }, privateText);
  assert.equal(JSON.parse(await stored(page)).incidents[1].kind, "unhandled_rejection");
  await download(page, text);
  assert.equal(await page.locator("#diagnosticReport").inputValue(), text);
  assert.deepEqual(network, []);
  await page.click("#diagnosticReview");
  assert.equal((await review(page)).data.incidents.length, 2);
  let peer;
  if (url !== standalone) {
    peer = await context.newPage();
    await peer.goto(url + "?view=standard");
    await ready(peer);
    await openPanel(peer);
    assert.equal((await review(peer)).data.incidents.length, 2);
  }
  await page.click("#diagnosticClear");
  await page.locator("#diagnosticStatus:not(:empty)").waitFor();
  assert.equal(await page.locator("#diagnosticReport").inputValue(), "");
  assert.deepEqual(JSON.parse(await stored(page)).incidents, []);
  if (peer) {
    await peer.locator("#diagnosticPreview").waitFor({ state: "hidden" });
    const actual = (await review(peer)).data;
    assert.deepEqual(actual.incidents, []);
    assert.equal(actual.startupMs, null);
  }
  await page.click("#recordDiagnostics");
  await page.locator("#recordDiagnostics:enabled:not(:checked)").waitFor();
  assert.equal(JSON.parse(await stored(page)).enabled, false);
  if (peer) {
    await peer.locator("#recordDiagnostics:not(:checked)").waitFor();
    await enterFault(peer);
    assert.deepEqual(JSON.parse(await stored(peer)).incidents, []);
    await peer.close();
  }
  await page.reload();
  await ready(page);
  await enterFault(page);
  await openPanel(page);
  const disabled = (await review(page)).data;
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.incidents, []);
  assert.equal(disabled.engineRoundTrip.samples, 0);
  assert.equal(disabled.startupMs, null);
  await page.click("#recordDiagnostics");
  await page.locator("#recordDiagnostics:enabled:checked").waitFor();
  assert.equal(JSON.parse(await stored(page)).enabled, true);
  assert.equal(await page.locator("#diagnosticPreview").isVisible(), false);
}

async function verifyStorage(page, url, blocked) {
  const raw = JSON.stringify({ schemaVersion: 2, privateText });
  await page.addInitScript(({ key, blocked, raw }) => {
    if (blocked) {
      for (const method of ["getItem", "setItem"]) {
        const original = Storage.prototype[method];
        Storage.prototype[method] = function (name, ...args) {
          if (name === key) throw new DOMException(raw, "SecurityError");
          return original.call(this, name, ...args);
        };
      }
    } else localStorage.setItem(key, raw);
  }, { key: record, blocked, raw });
  await page.goto(url + "?view=standard");
  await ready(page);
  await enterFault(page);
  await openPanel(page);
  await page.locator("#diagnosticNote").waitFor();
  const { data } = await review(page);
  assert.equal(data.storage, blocked ? "memory" : "incompatible");
  assert.equal(data.incidents.length, Number(blocked));
  assert.equal(await page.locator("#diagnosticClear").isDisabled(), !blocked);
  assert.equal(await page.locator("#recordDiagnostics").isDisabled(), !blocked);
  if (!blocked) assert.equal(await stored(page), raw);
}

async function verifyWorker(page, url) {
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(...args) { super(...args); window.lastWorker = this; }
    };
  });
  await page.goto(url + "?view=standard&lang=en");
  await ready(page);
  await page.evaluate(secret => window.lastWorker.dispatchEvent(new ErrorEvent("error", { message: secret })), privateText);
  await page.waitForFunction(key => !!localStorage.getItem(key), record);
  for (const key of ["6", "*", "7", "Enter"]) await page.keyboard.press(key);
  await page.waitForFunction(() => document.querySelector("#stdDisplay").textContent.trim() === "42");
  await openPanel(page);
  const { data } = await review(page);
  assert.equal(data.incidents[0].kind, "worker_crashed");
  assert.equal(data.workerRestarts, 1);
}

async function verifyRescue(page, url) {
  await page.addInitScript(() => Object.defineProperty(window, "WebAssembly", { value: undefined }));
  await page.goto(url + "?view=scientific&lang=ar");
  await page.locator("#rescuePanel #diagnosticReview").waitFor();
  const { data, text } = await review(page);
  assert.equal(data.phase, "rescue");
  assert.equal(data.incidents[0].kind, "engine_start");
  await download(page, text);
}

async function verifyLayout(page, url, languages, proof) {
  if (proof) mkdirSync(proof, { recursive: true });
  for (const [i, lang] of languages.entries()) {
    const theme = ["terminal", "daylight", "retro"][i % 3];
    await page.setViewportSize({ width: 1366, height: 820 });
    await page.goto(url + "?view=standard&scale=150&theme=" + theme + "&lang=" + lang);
    await ready(page);
    await openPanel(page);
    const { data } = await review(page);
    assert.equal(data.language, lang);
    for (const [width, height] of [[1366, 820], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => document.fonts.ready);
      const violations = await page.evaluate(() => {
        const panel = document.querySelector("#diagnosticSection");
        return [panel, ...panel.querySelectorAll("dt,dd,.utility-btn,p,label,textarea")].filter(el =>
          el.clientWidth && el.scrollWidth > el.clientWidth + 2).map(el => [el.tagName, el.id, el.scrollWidth, el.clientWidth]);
      });
      assert.deepEqual(violations, [], "Report overflow " + lang + " " + width + " " + JSON.stringify(violations));
      if (proof) {
        await page.locator("#diagnosticReport").scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(proof, lang + "-" + width + ".png") });
      }
    }
    await page.click("#closeSettingsBtn");
    await openPanel(page);
    assert.equal(await page.locator("#diagnosticReport").inputValue(), "");
    await review(page);
  }
}

export async function verifyDiagnostics(browser, server, languages = SHIPPING_LOCALES, proof) {
  const url = server.url + "/index.html";
  const build = {};
  for (const host of [url, standalone]) {
    await withSession(browser, (page, context) => verifySharing(page, host, build, context));
    await withSession(browser, page => verifyRescue(page, host));
  }
  for (const blocked of [true, false]) await withSession(browser, page => verifyStorage(page, url, blocked));
  await withSession(browser, page => verifyWorker(page, url));
  await withSession(browser, page => verifyLayout(page, url, languages, proof));
  console.log("Diagnostics OK. Matched previews, downloads and clipboard on both hosts, boot failures, worker recovery, " +
    "shared opt-out, protected data and " + languages.length + " languages at 150% on desktop and phone. Build " + build.value);
}

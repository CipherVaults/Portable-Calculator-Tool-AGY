// Exercise the shipping player with real trusted browser input. Capture the
// signal at its AudioBufferSourceNode, independent of volume on the runner.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

export function observeSound() {
  const targets = new WeakMap();
  const trace = window.keyProbe = { contexts: 0, decoded: 0, starts: [], states: [], failures: [] };
  const Context = window.AudioContext;
  window.AudioContext = class extends Context {
    constructor(...args) {
      super(...args);
      trace.contexts++;
      this.addEventListener("statechange", () => trace.states.push(this.state));
    }
  };
  const decoded = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = async function () {
    const bytes = await decoded.call(this);
    if (bytes.byteLength === 433152) trace.decoded++;
    return bytes;
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (destination, ...args) {
    targets.set(this, destination);
    return connect.call(this, destination, ...args);
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const to = targets.get(this);
    const gain = to instanceof BiquadFilterNode ? targets.get(to) : to;
    const data = this.buffer.getChannelData(0);
    let id = 0;
    for (let i = 0; i < data.length; i++) id = (Math.imul(id, 31) + Math.round(data[i] * 32768)) | 0;
    trace.starts.push({ id, rate: this.playbackRate.value, level: gain.gain.value, frames: data.length,
      sampleRate: this.buffer.sampleRate, delay: args[0] - this.context.currentTime });
    return start.apply(this, args);
  };
  addEventListener("unhandledrejection", e => trace.failures.push(String(e.reason)));
}

const ready = page => page.waitForSelector("html[data-engine-ready=true]");
const decoded = (page, n) => page.waitForFunction(n => window.keyProbe.decoded >= n, n);
const trace = page => page.evaluate(() => window.keyProbe);
const count = page => page.evaluate(() => window.keyProbe.starts.length);
const open = async page => {
  await page.locator("#settingsBtn").click();
  const jump = page.locator("#settingsSectionSelect");
  if (await jump.isVisible()) await jump.selectOption("scientific");
  else await page.locator("[data-settings-target=scientific]").click();
};
const close = page => page.locator("#closeSettingsBtn").click();
const level = (page, key, value) => page.locator("#keySound" + key).evaluate((el, val) => {
  el.value = val;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}, value);

async function controls(page, lang, t) {
  assert.equal(await page.locator("#keySoundEnabled").isChecked(), true);
  await page.locator("#testKeySound").waitFor();
  assert.equal(await page.locator("#keySoundTouch").inputValue(), "auto");
  assert.equal(await page.locator("#keySoundSurface").inputValue(), "stone");
  assert.equal(await page.locator("#keySoundAuto").textContent(), t["modal.sound.auto"] + " · " + t["modal.sound.pad"]);
  for (const [key, value] of [["Volume", "24"], ["Release", "50"]]) {
    const field = page.locator("#keySound" + key);
    assert.equal(await field.inputValue(), value);
    const visible = await page.locator("#keySound" + key + "Value").textContent();
    assert.equal(await field.getAttribute("aria-valuetext"), visible);
    assert.ok(visible.length >= 3);
  }
  const clipped = await page.locator("#keySoundOptions").evaluate(box => {
    const fields = Array.from(box.querySelectorAll(".settings-label, .settings-hint, button, select, input"));
    return fields.filter(el => el.clientWidth && (el.scrollWidth > el.clientWidth + 2 ||
      el.getBoundingClientRect().right > box.getBoundingClientRect().right + 2 ||
      el.getBoundingClientRect().left < box.getBoundingClientRect().left - 2)).map(el => el.id || el.textContent);
  });
  assert.deepEqual(clipped, [], lang);
  assert.equal(await page.locator("#keySoundError").isVisible(), false);
}

async function exerciseKeys(page) {
  const tester = page.locator("#testKeySound");
  await tester.scrollIntoViewIfNeeded();
  const b = await tester.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  assert.equal(await count(page), 1);
  await page.waitForTimeout(420);
  assert.equal(await count(page), 1, "no return until release");
  await page.mouse.up();
  let samples = (await trace(page)).starts;
  assert.equal(samples.length, 2);
  const [down, up] = samples;
  assert.notEqual(down.id, up.id);
  assert.ok(Math.abs(down.level - .24) < .0001);
  assert.ok(up.level / down.level >= .41 && up.level / down.level <= .5);
  assert.equal(down.rate, 1);
  for (const sample of samples) {
    assert.equal(sample.sampleRate, 48000);
    assert.equal(sample.frames, 4512);
    assert.ok(Number.isFinite(sample.delay) && sample.delay < .001);
  }
  await tester.press("Space");
  await tester.press("Enter");
  assert.equal(await count(page), 6, "focused buttons sound once per press and release");
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y - 12);
  await page.mouse.up();
  assert.equal(await count(page), 7, "cancelled drag");
  await level(page, "Release", 0);
  await page.waitForFunction(() => document.getElementById("keySoundRelease").getAttribute("aria-valuetext") === "0%");
  await close(page);
  const five = page.locator('[data-std-key="5"]');
  await five.click();
  assert.equal(await count(page), 8, "release muted");
  await page.keyboard.down("5");
  await page.keyboard.down("5");
  await page.keyboard.up("5");
  assert.equal(await count(page), 9, "repeat does not retrigger a physical strike");
  await open(page);
  await level(page, "Volume", 0);
  await page.waitForFunction(() => window.keyProbe.states.includes("closed"));
  await tester.click();
  assert.equal(await count(page), 9, "mute is immediate");
  await page.locator("#resetKeySound").click();
  await decoded(page, 2);
  await close(page);
  const first = await count(page);
  for (let i = 0; i < 7; i++) await five.click();
  samples = (await trace(page)).starts.slice(first);
  assert.equal(samples.length, 14);
  assert.equal(new Set(samples.slice(0, 12).map(v => v.id)).size, 12);
  assert.equal(samples[0].id, samples[12].id);
  await page.keyboard.down("3");
  await page.keyboard.down("4");
  assert.equal(await count(page), first + 16);
  await page.keyboard.up("3");
  await page.keyboard.up("4");
  assert.equal(await count(page), first + 18);
  await page.keyboard.down("7");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.up("7");
  assert.equal(await count(page), first + 19);
  await page.locator("#tabProgrammerBtn").click();
  await page.locator('[data-prog-key="3"]').click();
  await page.keyboard.press("4");
  await page.locator("#tabScientificBtn").click();
  assert.equal(await page.locator(".lcd-overlay").count(), 0);
  await page.locator('[data-key-id="5"]').click();
  await page.locator("#sciExprInput").focus();
  await page.keyboard.press("2");
  await page.keyboard.press("Enter");
  await page.locator('[data-key-id="up"]').click();
  samples = (await trace(page)).starts.slice(first + 19);
  assert.equal(samples.length, 12);
  assert.notEqual(samples[0].rate, samples[2].rate);
  assert.equal(samples[4].rate, 1);
  assert.ok(samples[8].rate < 1 && samples[10].rate > 1);
}

async function persistence(page, context, url) {
  await open(page);
  const tester = page.locator("#testKeySound");
  const silent = await count(page);
  await page.locator("#keySoundTouch").selectOption("tap");
  await decoded(page, 3);
  await tester.click();
  const tap = (await trace(page)).starts[silent];
  assert.notEqual(tap.id, (await trace(page)).starts[0].id, "touch changes sound");
  await page.locator("#keySoundSurface").selectOption("hand");
  await decoded(page, 4);
  await tester.click();
  assert.notEqual(tap.id, (await trace(page)).starts[silent + 2].id, "surface changes sound");
  await page.locator("#keySoundVolume").press("ArrowRight");
  await page.locator("#keySoundRelease").press("ArrowLeft");
  await close(page);
  await page.reload();
  await ready(page);
  await open(page);
  for (const [key, value] of [["Touch", "tap"], ["Surface", "hand"], ["Volume", "25"], ["Release", "49"]]) {
    assert.equal(await page.locator("#keySound" + key).inputValue(), value, key + " saved");
  }
  await decoded(page, 1);
  assert.equal((await trace(page)).contexts, 0, "no hardware stream on reload");
  const peer = await context.newPage();
  try {
    await peer.addInitScript(observeSound);
    await peer.goto(url);
    await ready(peer);
    // A new window can calculate before its samples are decoded. Here
    // we need a known audible stroke to check the subsequent mute.
    await decoded(peer, 1);
    await peer.locator('[data-std-key="5"]').click();
    await peer.waitForFunction(() => window.keyProbe.starts.length === 2);
    await open(peer);
    await peer.locator("#keySoundEnabled").click();
    await page.waitForFunction(() => !document.getElementById("keySoundEnabled").checked);
    await close(page);
    await page.bringToFront();
    await page.locator('[data-std-key="5"]').click();
    assert.equal(await count(page), 0, "mute shared across windows");
    const banks = [];
    page.on("request", request => { if (request.url().endsWith("/key-samples.js")) banks.push(request.url()); });
    await page.reload();
    await ready(page);
    await page.locator('[data-std-key="5"]').click();
    await open(page);
    assert.equal(await page.locator("#keySoundEnabled").isChecked(), false, "explicit mute survives reload");
    assert.equal(await page.locator("#keySoundOptions").isVisible(), false);
    assert.equal((await trace(page)).contexts, 0);
    assert.deepEqual(banks, [], "muted reload skips the sound bank");
  } finally {
    await peer.close();
  }
}

async function delayedKeyBank(browser, url) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  try {
    await page.addInitScript(observeSound);
    // Hold only the lazy sound module. The keypad and engine must still
    // work, and an old press must not sound after a later calculation.
    await page.route("**/key-samples.js", async route => {
      await gate;
      await route.continue();
    });
    await page.goto(url);
    await ready(page);
    await page.locator('[data-std-key="5"]').click();
    await page.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "5");
    assert.equal((await trace(page)).decoded, 0);
    assert.equal(await count(page), 0);
    // Release the module beyond the player's 130 ms stale-stroke limit.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 180)));
    unblock();
    await decoded(page, 1);
    assert.equal(await count(page), 0, "no late playback of the first press");
    await page.locator('[data-std-key="7"]').click();
    await page.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "57");
    const result = await trace(page);
    assert.equal(result.starts.length, 2, "only the second press and return should sound");
    assert.deepEqual(result.failures, []);
  } finally {
    unblock();
    await page.close();
  }
}

async function offlineAndFaults(browser, url) {
  const standalone = new URL("../target/web-single/portable-calculator-tool.html", import.meta.url).href;
  for (const mode of ["file", "offline", "no audio"]) {
    const page = await browser.newPage({ offline: mode === "file" });
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    try {
      await page.addInitScript(observeSound);
      if (mode === "no audio") await page.addInitScript(() => {
        Object.defineProperty(window, "AudioContext", { value: undefined, writable: true });
      });
      await page.goto(mode === "file" ? standalone + "?view=standard" : url);
      await ready(page);
      if (mode === "offline") {
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await page.context().setOffline(true);
        await page.reload();
        await ready(page);
      }
      await open(page);
      assert.equal(await page.locator("#keySoundEnabled").isChecked(), true, mode);
      await decoded(page, 1);
      await page.locator("#testKeySound").click();
      if (mode === "no audio") {
        await page.locator("#keySoundError").waitFor();
        await close(page);
        for (const key of ["2", "+", "3", "Enter"]) await page.keyboard.press(key);
        await page.waitForFunction(() => document.getElementById("stdDisplay")?.textContent.trim() === "5");
        assert.equal(await count(page), 0);
      } else assert.equal(await count(page), 2, mode);
      assert.deepEqual(faults, []);
    } finally {
      await page.close();
    }
  }
}

export async function verifyKeySounds(browser, server, languages = SHIPPING_LOCALES) {
  for (const [i, lang] of languages.entries()) {
    const phone = lang !== "en" && i % 3 !== 2;
    const theme = ["terminal", "retro", "daylight"][i % 3];
    const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: phone, hasTouch: phone, reducedMotion: "reduce" });
    const page = await context.newPage();
    const t = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    const faults = [];
    let banks = 0;
    page.on("pageerror", error => faults.push(error.message));
    page.on("request", request => { if (request.url().endsWith("/key-samples.js")) banks++; });
    const hit = selector => phone ? page.locator(selector).tap() : page.locator(selector).click();
    const url = server.url + "/?view=standard&theme=" + theme + "&lang=" + lang + "&scale=" + (phone ? 150 : 100);
    try {
      await page.addInitScript(observeSound);
      await page.goto(url);
      await ready(page);
      await decoded(page, 1);
      assert.equal(banks, 1, "only one sound-bank import");
      assert.equal((await trace(page)).contexts, 0, "startup never opens audio");
      await open(page);
      assert.equal(await page.locator("#keySoundOptions").isVisible(), true);
      await controls(page, lang, t);
      assert.equal((await trace(page)).contexts, 0, "a key creates the audio context");
      if (lang === "en") {
        await exerciseKeys(page);
        await persistence(page, context, url);
      } else {
        await hit("#testKeySound");
        await close(page);
        await hit('[data-std-key="5"]');
        assert.equal(await count(page), 4, lang + " tester and keypad");
      }
      assert.deepEqual((await trace(page)).failures, []);
      assert.deepEqual(faults, []);
    } finally {
      await context.close();
    }
  }
  await delayedKeyBank(browser, server.url + "/?view=standard");
  await offlineAndFaults(browser, server.url + "/?view=standard");
  console.log("Key sounds OK. " + languages.length + " languages, held and overlapping keys, release, mute, delayed samples, offline, saved controls and unavailable audio.");
}

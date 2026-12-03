#!/usr/bin/env node
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { languageMenu, chapterOrder, examples } from "../Documentation/manual-source/examples.mjs";

const proof = process.argv[2];
if (proof) mkdirSync(proof, { recursive: true });
const server = await startStaticServer({ port: 0 });
const browser = await launchCdpBrowser();
const isolated = mkdtempSync(join(tmpdir(), "pcalc-manual-"));
const page = await browser.newPage();
const selector = "document.querySelector";
const readAll = "document.querySelectorAll";
const ready = selector + '(".reader-live article")';
const tick = () => page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
const clean = () => assert.deepEqual(page.getErrors(), []);
const click = (loc) => page.evaluate(selector + "(" + JSON.stringify(loc) + ").click()", true);
const filter = async value => {
  await page.evaluate(`(() => { const el = document.querySelector(".reader-live input"); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("input", {bubbles:true})); })()`);
};
async function pointAt(loc, offset = 10) {
  const coords = await page.evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(loc)}).getBoundingClientRect(); return {x:rect.x+${offset},y:rect.y+${offset}}; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...coords });
  await tick();
}
async function checkRails(chapter, lang) {
  const rails = await page.evaluate(`(() => {
    const nav = document.querySelector(".reader-layout nav");
    const theme = getComputedStyle(nav);
    const color = token => {
      const channels = theme.getPropertyValue(token).trim().slice(1).match(/../g);
      return "rgb(" + channels.map(channel => parseInt(channel, 16)).join(", ") + ")";
    };
    const gold = color("--reader-gold"), emerald = color("--reader-emerald");
    return {gold, emerald, edges: [...document.querySelectorAll(".reader-layout [data-id]")].map(el => {
      const s = getComputedStyle(el);
      return {id: el.dataset.id, reading: el.classList.contains("reading"),
        direction: s.direction, color: s.borderInlineStartColor, width: s.borderInlineStartWidth,
        left: s.borderLeftWidth, right: s.borderRightWidth};
    })};
  })()`);
  assert.equal(rails.edges.length, 2 * chapterOrder.length);
  assert.notEqual(rails.gold, rails.emerald);
  assert.equal(rails.edges.filter(r => r.reading).length, 2);
  for (const edge of rails.edges) {
    const selected = edge.id === chapter;
    assert.equal(edge.reading, selected, edge.id + " reading state");
    assert.equal(edge.color, selected ? rails.emerald : rails.gold, edge.id + " accent");
    assert.equal(edge.width, "4px");
    assert.equal(edge.direction, lang === "ar" ? "rtl" : "ltr");
    assert.notEqual(lang === "ar" ? edge.left : edge.right, "4px", edge.id + " opposite edge");
  }
}
try {
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(server.url + "/manual/index.html?theme=terminal&lang=en#scientific-graph-table");
  await page.waitFor(ready);
  for (const [lang] of languageMenu) {
    await click('[data-lang="' + lang + '"]');
    assert.equal(await page.evaluate("document.documentElement.lang"), lang);
    assert.equal(await page.evaluate("document.documentElement.dir"), lang === "ar" ? "rtl" : "ltr");
    assert.equal(await page.evaluate(readAll + '(".reader-live article").length'), chapterOrder.length);
    assert.equal(await page.evaluate(readAll + '(".reader-live [data-lang]").length'), 12);
    assert.equal(await page.evaluate(readAll + '(".reader-live article tbody tr").length'), 120 + examples["graph-3d"].length + examples["statistics-lab"].length + examples.geometry.length);
    for (const [chapter, example] of [["worksheet-lists","Factor(360)"],["database","196.966570"],
      ["financial","−95.886162"],["graph-sketch","[A=1,2,3]"],["trials-sheets","CellProd(A1:A2)"],
      ["geometry","3x + 4y = 25"],["statistics-lab","107.9199"],["graph-3d","x² + y² = 16"]]) {
      await click('nav a[data-id="' + chapter + '"]');
      await page.waitFor('location.hash === "#' + chapter + '"');
      const selected = await page.evaluate('document.querySelector(".reader-live nav [aria-current]").dataset.id');
      assert.equal(selected,chapter);
      const text = await page.evaluate(selector + '(' + JSON.stringify('.reader-live article[data-id="' + chapter + '"]') + ').innerText');
      assert(text.includes(example),lang + " / " + chapter + " missing worked result");
    }
    const phrase = await page.evaluate(selector + '("[data-anchor]").textContent');
    await filter(phrase);
    assert.equal(await page.evaluate(readAll + '(".reader-live article:not([hidden])").length'), 1);
    assert.equal(await page.evaluate(readAll + '("nav a:not([hidden])").length'), 1);
    await filter("___invalid___");
    assert.equal(await page.evaluate(selector + '("[data-empty]").hidden'), false);
    await page.send("Emulation.setEmulatedMedia", { media: "print" });
    assert.equal(await page.evaluate('[...document.querySelectorAll("article")].filter(e=>getComputedStyle(e).display!=="none").length'), chapterOrder.length);
    await page.send("Emulation.setEmulatedMedia", { media: "screen" });
    await click("[data-clear]");
    clean();
  }
  for (const [lang, theme, filename] of [
    ["en", "terminal", "terminal_hover"], ["en", "daylight", "daylight_hover"], ["en", "retro", "retro_hover"],
    ["ar", "terminal", "arabic_rtl"], ["ja", "daylight", "japanese"],
  ]) {
    await page.goto(server.url + "/manual/index.html?lang=" + lang + "&theme=" + theme + "#scientific-graph-table");
    await page.waitFor(ready);
    await pointAt("header");
    await checkRails("scientific", lang);
    await pointAt('nav a[data-id="units"]');
    await checkRails("units", lang);
    assert.equal(await page.evaluate('document.querySelector("nav [aria-current]").dataset.id'), "scientific");
    await pointAt("header");
    await checkRails("scientific", lang);
    // Tabbing from the search box focuses Quick start even when the mouse is over Units.
    await page.evaluate('document.querySelector("nav input").focus()');
    for (const type of ["keyDown","keyUp"]) {
      await page.send("Input.dispatchKeyEvent", {type, key:"Tab", code:"Tab", windowsVirtualKeyCode:9});
    }
    await pointAt('nav a[data-id="units"]');
    await checkRails("quick-start", lang);
    await page.evaluate('document.activeElement.blur()');
    await checkRails("units", lang);
    await pointAt('article[data-id="scientific"] h3');
    await checkRails("scientific", lang);
    await pointAt('nav a[data-id="scientific"]');
    await checkRails("scientific", lang);
    const overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth");
    assert.equal(overflow,false);
    clean();
    if (proof) writeFileSync(join(proof, "web_c3_manual_" + filename + ".png"), Buffer.from(await page.screenshotBase64(), "base64"));
  }
  await page.setViewport({ width: 390, height: 844, mobile: true });
  assert.notEqual(await page.evaluate('getComputedStyle(document.querySelector(".reader-lang-select")).display'), "none");
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".reader-lang-buttons")).display'), "none");
  assert.equal(await page.evaluate("document.documentElement.scrollWidth > innerWidth"),false);
  await page.evaluate('document.querySelector(\'nav a[data-id="units"]\').scrollIntoView({block:"center"})');
  const tap = await page.evaluate(`(() => {
    const r = document.querySelector('nav a[data-id="units"]').getBoundingClientRect();
    return {x:r.x+12,y:r.y+r.height/2};
  })()`);
  await page.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[tap]});
  await page.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
  await page.waitFor('location.hash === "#units"');
  await checkRails("units", "ja");
  await page.setViewport({ width: 1280, height: 800 });
  // Install through the real PWA entry, then navigate to the manual with the origin offline.
  await page.goto(server.url + "/index.html");
  await page.waitFor("!!navigator.serviceWorker.controller", 20000);
  await page.send("Network.enable");
  await page.send("Network.emulateNetworkConditions", {offline:true, latency:0, downloadThroughput:0, uploadThroughput:0});
  await page.goto(server.url + "/manual/index.html?lang=ar&theme=retro#units");
  await page.waitFor(ready);
  await click('[data-lang="ja"]');
  assert.equal(await page.evaluate("document.documentElement.lang"),"ja");
  clean();
  // Prove both deliverables survive copying just the HTML file.
  const calculator = join(isolated, "calculator.html");
  copyFileSync(resolve("target/web-single/portable-calculator-tool.html"), calculator);
  await page.goto(pathToFileURL(calculator).href + "?lang=ja&theme=daylight");
  await page.waitFor('document.documentElement.dataset.engineReady==="true"');
  await click("#manualTopBtn");
  await page.waitFor('document.querySelector(".reader-dialog")?.open');
  assert.equal(await page.evaluate("document.documentElement.lang"),"ja");
  await click('[data-lang="ar"]');
  await click('nav a[data-id="financial"]');
  await click("[data-return]");
  await page.waitFor('!document.querySelector(".reader-dialog").open');
  assert.equal(await page.evaluate("document.documentElement.lang"),"ja");
  clean();
  const manual = join(isolated, "manual.html");
  copyFileSync(resolve("target/web/manual/index.html"), manual);
  await page.goto(pathToFileURL(manual).href + "?lang=de&theme=retro#scientific");
  await page.waitFor(ready);
  assert.equal(await page.evaluate("document.documentElement.lang"),"de");
  clean();
  console.log(`Manual QA OK: ${chapterOrder.length * languageMenu.length} chapters, ${(120 + examples["graph-3d"].length + examples["statistics-lab"].length + examples.geometry.length) * languageMenu.length} table rows, 96 chapter links and examples, search and print in 12 languages; all ${chapterOrder.length * 2} painted rails, keyboard/pointer precedence, touch and RTL; 5 visual scenes; narrow, PWA offline restart, isolated calculator and manual HTML.`);
} finally {
  await page.close();
  await browser.close();
  await server.close();
  rmSync(isolated, { recursive: true, force: true });
}

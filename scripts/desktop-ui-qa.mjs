// Drive the release WebView2 through the same controls as the user. The parent
// process supplies an ephemeral localhost port and an isolated QA profile.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cdpPages, verifyMiniWindow } from "./browser-boot.mjs";
import { verifyInstrumentRegistration } from "./instrument-geometry-qa.mjs";

const APP_VERSION = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")).version;

const [port, scene] = process.argv.slice(2);
assert(/^\d{1,5}$/.test(port) && Number(port) <= 65535);

async function verifyConcurrentHistory(main, mini) {
  await main.evaluate('document.getElementById("tabStandardBtn").click()');
  const square = (page, n) => page.evaluate(`for (const key of ["clear", "1", "${n}", "mul", "1", "${n}", "equals"]) document.querySelector('[data-std-key="' + key + '"]').click()`);
  await Promise.all([square(main, 2), square(mini, 3)]);
  const rows = '[...document.querySelectorAll("#historyList .history-result")].map(row => row.textContent)';
  const both = '["144","169"].every(result => ' + rows + '.includes(result))';
  await Promise.all([main.waitFor(both), mini.waitFor(both)]);
  await main.evaluate(`(async () => {
    const snapshot = await window.__TAURI__.core.invoke("store_load", {name: "history"});
    const original = JSON.parse(snapshot.doc).entries.find(e => e.result === "169");
    const entry = {...original, id: "qa-imported-square", expression: "29 × 29", result: "841"};
    const bundle = {bundleFormat: "portable-calculator-bundle", bundleVersion: 1, schemaVersion: 1,
      parts: {history: {schemaVersion: 1, entries: [entry]}}};
    const data = new DataTransfer();
    data.items.add(new File([JSON.stringify(bundle)], "history.json", {type: "application/json"}));
    const input = document.getElementById("importFileInput");
    input.files = data.files;
    input.dispatchEvent(new Event("change", {bubbles: true}));
  })()`);
  const imported = '["144","169","841"].every(result => ' + rows + '.includes(result))';
  await Promise.all([main.waitFor(imported), mini.waitFor(imported)]);
  await main.evaluate('document.getElementById("clearHistoryBtn").click(); document.getElementById("confirmClearHistoryBtn").click()');
  await Promise.all([main.waitFor(rows + '.length === 0'), mini.waitFor(rows + '.length === 0')]);
  await main.evaluate('document.getElementById("undoToastBtn").click()');
  await Promise.all([main.waitFor(imported), mini.waitFor(imported)]);
  const actual = await mini.evaluate('window.__TAURI__.core.invoke("store_load", {name:"history"}).then(s => JSON.parse(s.doc).entries.map(e => e.result))');
  for (const result of ["144", "169", "841", "88", "49", "63"]) assert(actual.includes(result));
}

const browser = cdpPages("http://127.0.0.1:" + port);
// A parked standby Mini (?standby=1) is hidden and is never the Main window.
const main = await browser.waitForPage((t) => /^https?:\/\/tauri\.localhost\//.test(t.url) && !/[?&]standby=/.test(t.url));
try {
  await main.waitFor('document.documentElement?.dataset.engineReady === "true" && document.documentElement.dataset.engineMode === "tauri"');
  if (scene === "mini") {
    const mini = await verifyMiniWindow(main, browser, true);
    await verifyConcurrentHistory(main, mini);
    await mini.send("Page.bringToFront");
    mini.disconnect();
  } else if (scene === "mini-scientific") {
    await main.evaluate(`settingsBtn.click(); settingsMiniModeSelect.value = "scientific";
      settingsMiniModeSelect.dispatchEvent(new Event("change", { bubbles: true })); closeSettingsBtn.click();`);
    await main.waitFor(`window.__TAURI__.core.invoke("store_load", {name:"settings"}).then(s => JSON.parse(s.doc).miniDefaultMode === "scientific")`);
    await main.evaluate('miniPopoutBtn.click()', true);
    const mini = await browser.waitForPage(t => new URL(t.url).searchParams.get("mini") === "1");
    try {
      await mini.waitFor('document.documentElement?.dataset.engineReady === "true" && sciHomeBtn.getBoundingClientRect().width > 0');
      await verifyInstrumentRegistration(mini, { fittedMini: true });
      await mini.evaluate(`sciHomeBtn.click();document.querySelector('[data-app="calculate"]').click()`);
      await mini.evaluate('sciExprInput.value = "7/3"; sciExprInput.dispatchEvent(new Event("input", { bubbles: true })); sciEvalBtn.click(); window.scrollTo(0,0)');
      await mini.waitFor('sciDisplay.textContent.includes("2.333") && document.documentElement.scrollWidth <= innerWidth');
      assert.deepEqual(mini.getErrors(), []);
      await mini.send("Page.bringToFront");
    } finally {
      mini.disconnect();
    }
  } else if (scene === "about") {
    await main.evaluate("aboutBtn.click()");
    await main.waitFor('!aboutModal.classList.contains("hidden") && aboutVersionPill.textContent.includes(' + JSON.stringify("v" + APP_VERSION + " · Native Rust") + ')');
    const engines = await main.evaluate('[...aboutEngines.children].map(n => n.textContent).sort()');
    assert.deepEqual(engines, ["calc-core 1.0.0", "calc-num 1.0.0", "date-core 1.0.0", "graph-core 1.0.0", "percent-core 2.3.0", "units-core 1.0.0"]);
    assert.deepEqual(await main.evaluate('[...aboutModal.querySelectorAll("a")].map(n => n.href)'), [
      "https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/",
      "https://github.com/CipherVaults/Portable-Calculator-Tool-AGY",
    ]);
  } else if (scene === "date" || scene === "arabic-rtl") {
    await main.evaluate(`(() => {
      document.getElementById("cdLabel").value = "Release review";
      document.getElementById("cdTime").value = "18:00";
      document.getElementById("cdMarkSelect").value = "milestone";
      document.querySelector('#card-countdown [data-quick="plus30"]').click();
      window.scrollTo(0, 0);
    })()`);
    await main.waitFor('cdClock.textContent !== "—" && cdStatus.textContent.includes("Release review") && cdCalGrid.children.length === 42 && !cdMarkBadge.classList.contains("hidden")');
    if (scene === "arabic-rtl") {
      await main.waitFor('document.documentElement.dir === "rtl"');
      const ar = JSON.parse(readFileSync(new URL("../web/i18n/ar.json", import.meta.url), "utf8"));
      const badge = await main.evaluate('document.querySelector(".dock-cd-card.is-latest .history-calc").textContent');
      const open = await main.evaluate('document.querySelector(".dock-cd-card.is-latest .hcard-replay-btn").textContent');
      assert(badge.includes(ar["date.countdown.phaseActive"]));
      assert.equal(open, ar["palette.hintOpen"] + " ↗");
      // Arabic prose in the FROM bar and weekday headers uses the UI sans-serif, never the mono stack.
      const fonts = await main.evaluate(`[".cd-from-prose", ".cd-from-label", ".mini-cal-dow"].map(sel =>
        getComputedStyle(document.querySelector(sel)).fontFamily)`);
      for (const family of fonts) assert(/Segoe UI|Tahoma|Noto Sans Arabic/.test(family) && !/^'?SF Mono|^'?Consolas/.test(family), "Arabic prose font: " + family);
      assert.equal(await main.evaluate('getComputedStyle(document.querySelector(".cd-from-stamp")).direction'), "ltr");
    }
  } else if (scene === "palette") {
    await main.send("Page.bringToFront");
    await main.evaluate('document.getElementById("tabUnitsBtn").focus()');
    const ctrlK = { key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 };
    await main.send("Input.dispatchKeyEvent", { type: "keyDown", ...ctrlK });
    await main.send("Input.dispatchKeyEvent", { type: "keyUp", ...ctrlK });
    await main.waitFor('!paletteModal.classList.contains("hidden") && document.activeElement === paletteInput');
    assert.equal(await main.evaluate('paletteInput.getAttribute("role")'), "combobox");
    await main.send("Input.insertText", { text: "temp" });
    await main.waitFor('paletteList.querySelector("[role=option]")?.textContent.includes("Temperature")');
    const active = await main.evaluate('paletteInput.getAttribute("aria-activedescendant")');
    assert(active && (await main.evaluate('document.getElementById(' + JSON.stringify(active) + ').getAttribute("aria-selected")')) === "true");
    // Enter runs the highlighted command, Escape-close restores focus to the opener.
    await main.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await main.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await main.waitFor('paletteModal.classList.contains("hidden") && unitsActiveCategoryBadge.textContent.includes("Temperature")');
    await main.evaluate('document.getElementById("paletteBtn").click()');
    await main.waitFor('!paletteModal.classList.contains("hidden")');
    await main.send("Input.insertText", { text: "scientific" });
    await main.waitFor('paletteList.querySelectorAll("[role=option]").length >= 2');
  } else if (scene === "aaa-contrast") {
    await main.waitFor('document.documentElement.dataset.contrast === "more" && document.documentElement.dataset.scale === "150"');
    await main.waitFor('cdCalGrid.children.length === 42');
    const canvas = await main.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--bg-canvas").trim()');
    assert.equal(canvas.toUpperCase(), "#000000");
    assert.equal(await main.evaluate('getComputedStyle(document.documentElement).fontSize'), "24px");
    assert(await main.evaluate("document.documentElement.scrollWidth <= innerWidth"), "AAA 150% horizontal overflow");
  } else if (scene === "scientific") {
    await main.waitFor('sciHomeBtn.getBoundingClientRect().width > 0');
    await main.evaluate(`sciHomeBtn.click();document.querySelector('[data-app="calculate"]').click()`);
    await main.evaluate(`(() => {
      const expr = document.getElementById("sciExprInput");
      expr.value = "sqrt(8)/3 + 2^3";
      expr.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("sciEvalBtn").click();
    })()`);
    await main.waitFor('document.querySelector("#sciNatural .book-fraction") && document.querySelector("#sciNatural .book-radicand") && document.querySelector("#sciNatural sup")');
  } else if (scene === "graphing" || scene === "daylight") {
    await main.waitFor('document.querySelector("#sciLcdViewport canvas")?.getBoundingClientRect().width > 100 && document.querySelector(".ig-analysis output")?.textContent.includes("0.25")');
    if (scene === "graphing") {
      await main.evaluate(`sciToolsKey.click();[...sciLcdMenu.children].find(b=>b.textContent.includes("G-Solv")).click();
        [...sciLcdMenu.children].find(b=>b.textContent.includes("Integral")).click();
        document.querySelector("[data-graph-field=a]").value="0";document.querySelector("[data-graph-field=b]").value="-1";sciEqualsBtn.click();`);
      await main.waitFor('document.querySelector(".ig-analysis output")?.textContent.includes("-0.25") && document.querySelector(".lcd-content .ig-readout")?.textContent.includes("-0.25")');
    }
    if (scene === "daylight") await main.waitFor('document.documentElement.dataset.theme === "daylight"');
  } else {
    const tool = scene === "retro" ? "standard" : scene;
    await main.waitFor('document.getElementById("tool-" + ' + JSON.stringify(tool) + ').getBoundingClientRect().height > 0');
    if (scene === "retro") await main.waitFor('document.documentElement.dataset.theme === "retro"');
  }
  assert.deepEqual(main.getErrors(), [], scene + " WebView2 errors");
  console.log("desktop-ui-qa OK " + scene);
} finally {
  main.disconnect();
}

// Exercise the built Settings dialog and its durable IndexedDB migration in Chromium.
import assert from "node:assert/strict";
import { runBrowserGroups } from "./browser-groups.mjs";
import { verifyStartupRecovery } from "./startup-recovery-qa.mjs";
import { verifyOpeningScreen } from "./instrument-start-qa.mjs";
import { verifyInstrumentFinish } from "./instrument-finish-qa.mjs";
import { verifyInstrumentSpeech, verifySleepingKeys } from "./instrument-speech-qa.mjs";
import { verifyConstants } from "./constants-qa.mjs";
import { verifyCsvDownloads } from "./csv-download-qa.mjs";
import { verifyCatalogHistory } from "./catalog-history-qa.mjs";
import { verifyLauncherIcons } from "./launcher-icons-qa.mjs";
import { verifyThemeLogos } from "./theme-logos-qa.mjs";
import { verifySurfaces } from "./surface-qa.mjs";
import { verifyProgrammerQueue } from "./programmer-queue-qa.mjs";
import { verifyIntegrationLimits } from "./integration-limit-qa.mjs";
import { verifySolverOutcomes } from "./solver-outcomes-qa.mjs";
import { verifyNormalTails } from "./normal-tail-qa.mjs";
import { verifyInstrumentSize } from "./instrument-size-qa.mjs";
import { verifyInstrumentInput } from "./instrument-input-qa.mjs";
import { verifyCountdownWrites } from "./countdown-writes-qa.mjs";
import { verifyNoteAttachments } from "./note-attachments-qa.mjs";
import { verifyNoteEditing } from "./note-editing-qa.mjs";
import { verifyDialogDismissal } from "./dialog-dismissal-qa.mjs";
import { verifyInstrumentPower } from "./instrument-power-qa.mjs";
import { verifyDiagnostics } from "./diagnostics-qa.mjs";
import { verifyKeySounds } from "./key-sound-qa.mjs";
import { verifyGraphZoom } from "./graph-zoom-qa.mjs";
import { verifyPlotOptions } from "./plot-options-qa.mjs";
import { verifyFinancialRoots } from "./financial-roots-qa.mjs";
import { verifyFunctionRecall } from "./function-recall-qa.mjs";
import { verifyCoefficientEntry } from "./coefficient-entry-qa.mjs";
import { verifyEngineMessages } from "./engine-messages-qa.mjs";
import { verifyDateTimers } from "./date-timer-qa.mjs";
import { verifyCountdownBusinessDays, verifyCountdownTimer } from "./countdown-timer-qa.mjs";
import { verifyDateReplies } from "./date-replies-qa.mjs";
import { verifyDateParents } from "./date-parent-qa.mjs";
import { verifyCalendarKeys } from "./calendar-keys-qa.mjs";
import { verifyHistoryRestore } from "./history-restore-qa.mjs";
import { verifyDistributionHistory, verifyProbabilityNotes } from "./distribution-history-qa.mjs";
import { verifyHistoryRepeats, verifyRepeatsInEveryTool } from "./history-repeats-qa.mjs";
import { verifyDynamicGraph } from "./dynamic-graph-qa.mjs";
import { verifyGraphLines } from "./graph-lines-qa.mjs";
import { verifyGraphRows } from "./graph-rows-qa.mjs";
import { verifyGraphCorrection } from "./graph-correction-qa.mjs";
import { verifyLcdSettings } from "./lcd-settings-qa.mjs";
import { verifyHoldDelete } from "./hold-delete-qa.mjs";
import { verifyCompanionModes } from "./companion-mode-qa.mjs";
import { verifyCompanionNavigation } from "./companion-navigation-qa.mjs";
import { verifyComposition } from "./composition-qa.mjs";
import { chromium } from "playwright-core";
import { startStaticServer } from "./serve-web.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";

const suite = process.argv[2] ?? "--all";
assert(["--all", "--settings", "--recovery"].includes(suite), "Unknown settings QA group");
const server = await startStaticServer();
const browser = await chromium.launch({ executablePath: findLocalBrowser() });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const failures = [];
page.on("pageerror", error => failures.push(error.message));
async function ready() {
  // Distinguish a reported startup failure from a navigation timeout. Emit
  // only finite-state labels so paths, storage contents and errors stay local.
  try {
    const root = page.locator('html:is([data-engine-ready="true"], [data-engine-ready="error"])');
    await root.waitFor();
    assert.equal(await root.getAttribute("data-engine-ready"), "true");
  } catch (error) {
    const state = await page.evaluate(() => {
      const root = document.documentElement;
      const known = (key, options) => options.includes(root.dataset[key]) ? root.dataset[key] : "other";
      return {
        document: document.readyState,
        engine: known("engineReady", ["true", "error", "false"]),
        mode: known("engineMode", ["worker", "worker-single", "wasm-single"]),
        pending: root.hasAttribute("data-settings-pending"),
        view: known("activeTool", ["standard", "scientific", "programmer", "units", "date", "percent"]),
        rescue: !!document.querySelector("#rescuePanel:not(.hidden)"),
      };
    }).catch(() => null);
    throw new Error("Shared profile startup failed " + JSON.stringify(state), { cause: error });
  }
}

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

async function checkSharedLanguage() {
  const group = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const start = async suffix => {
    const tab = await group.newPage();
    tab.on("pageerror", e => failures.push(e.message));
    await tab.goto(server.url + "/?view=scientific" + suffix);
    await tab.locator('html[data-engine-ready="true"]').waitFor();
    return tab;
  };
  const choose = (tab, lang) => tab.evaluate(code => {
    const menu = document.getElementById("settingsLangSelect");
    menu.value = code;
    menu.dispatchEvent(new Event("change", { bubbles: true }));
  }, lang);
  const digit = (tab, mode) => tab.locator('[data-digits-choice="' + mode + '"]').evaluate(b => b.click());
  const check = async (tab, lang, mode = "latin") => {
    await tab.waitForFunction(([lang, digits]) => {
      const root = document.documentElement;
      return root.lang === lang && root.dataset.digits === digits &&
        document.getElementById("settingsLangSelect").value === lang &&
        document.querySelector("[data-digits-choice][aria-pressed=true]")?.dataset.digitsChoice === digits;
    }, [lang, mode], { timeout: 8000 });
    assert.equal(await tab.getAttribute("html", "dir"), lang === "ar" ? "rtl" : "ltr");
  };
  try {
    const writer = await start("");
    const reader = await start("");
    const fixed = await start("&lang=ja&digits=latin");
    await fixed.locator("#settingsBtn").click();
    await writer.locator("#settingsBtn").click();
    await reader.locator("[data-key-id=home]").click();
    await reader.locator("#sciHomeGrid [data-app=calculate]").click();
    await reader.locator("#sciExprInput").fill("18+6*4");
    await reader.locator("#sciExprInput").evaluate(input => input.setSelectionRange(2, 4, "backward"));
    for (const lang of ["ja", "zh-Hans", "ko", "de", "es", "fr", "it", "pt-BR", "ru", "tr", "en", "ar"]) {
      await choose(writer, lang);
      await check(writer, lang);
      await check(reader, lang);
      assert.deepEqual(await reader.evaluate(() => {
        const current = document.activeElement;
        return [current.id, current.value, current.selectionStart, current.selectionEnd, current.selectionDirection];
      }), ["sciExprInput", "18+6*4", 2, 4, "backward"], lang);
    }
    await digit(writer, "arabic-indic");
    await check(reader, "ar", "arabic-indic");
    await check(fixed, "ja");
    await reader.locator("[data-key-id=exe]").click();
    await reader.waitForFunction(() => document.getElementById("sciDisplay").textContent === "٤٢");
    await digit(reader, "latin");
    await check(writer, "ar");
    await reader.waitForFunction(() => document.getElementById("sciDisplay").textContent === "42");
    await reader.locator("[data-key-id=shift]").click();
    await reader.locator("[data-key-id=ac]").click();
    const instrument = reader.locator("#card-scientific");
    assert.equal(await instrument.getAttribute("data-lcd-power"), "off");
    await choose(writer, "ko");
    await check(reader, "ko");
    assert.equal(await instrument.getAttribute("data-lcd-power"), "off");
    await verifySleepingKeys(reader, "ko");
    // A deliberate selection in a launch-overridden window rejoins live updates.
    await choose(fixed, "fr");
    await check(reader, "fr");
    await check(writer, "fr");
    await choose(reader, "zh-Hans");
    await check(fixed, "zh-Hans");
    await check(writer, "zh-Hans");
    await writer.reload();
    await writer.locator('html[lang="zh-Hans"][data-engine-ready="true"]').waitFor();
    console.log("Language sync OK. Twelve languages, Arabic digits, selection, sleep, launch override, reverse change and reload.");
  } finally { await group.close(); }
}

// Exercise the finish on a working calculator. A second window must observe
// the committed preference without replacing the expression or other settings.
async function checkScientificFinish() {
  await page.goto(server.url + "/?view=scientific");
  await ready();
  await page.locator("[data-key-id=home]").click();
  await page.locator("#sciHomeGrid [data-app=calculate]").click();
  await page.locator("#sciExprInput").fill("18+6*4");
  await page.locator("[data-key-id=exe]").click();
  await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "42");
  await page.locator("#settingsBtn").click();
  const theme = name => page.locator('[data-theme-choice="' + name + '"]').click();
  await page.locator("[data-settings-target=appearance]").click();
  await theme("retro");
  await page.locator('html[data-theme=retro][data-sci-finish=obsidian]').waitFor();
  await page.locator("[data-settings-target=scientific]").click();
  await page.locator("#sciAfterResult").selectOption("edit");
  await page.waitForFunction(() => document.getElementById("sciAfterResult").disabled === false);
  const peer = await context.newPage();
  peer.on("pageerror", error => failures.push(error.message));
  try {
    await peer.goto(server.url + "/?view=scientific");
    await peer.locator('html[data-engine-ready="true"][data-sci-finish=obsidian]').waitFor();
    await peer.locator("#settingsBtn").click();
    const shells = new Map();
    const choices = ["daylight", "retro", "obsidian"];
    const select = async choice => {
      await page.locator('[data-sci-finish-choice="' + choice + '"]').press("Space");
      const mirror = "pin-" + choice;
      await page.waitForFunction(value => localStorage.getItem("pcalc:v1:sciFinish") === value, mirror);
    };
    const verify = async (name, choice) => {
      const finish = choice;
      for (const tab of [page, peer]) {
        await tab.locator('html[data-theme="' + name + '"][data-sci-finish="' + finish + '"]').waitFor();
        await tab.locator('[data-sci-finish-choice="' + choice + '"][aria-pressed=true]').waitFor({ state: "attached" });
        assert.deepEqual(await tab.locator('[data-sci-finish-choice][aria-pressed=true]')
          .evaluateAll(nodes => nodes.map(n => n.dataset.sciFinishChoice)), [choice]);
      }
      const skin = await page.locator("#card-scientific").evaluate(n => {
        const style = getComputedStyle(n);
        return ["--face-coat", "--face-cap", "--face-glass", "--face-teal-ink", "--face-seam",
          "--face-graphite", "--face-ink", "--face-strip", "--face-off"].map(k => style.getPropertyValue(k).trim());
      });
      assert(skin.every(Boolean));
      if (shells.has(finish)) assert.deepEqual(skin, shells.get(finish), name + " changed " + finish);
      shells.set(finish, skin);
      const settings = JSON.parse(await settingsRecord());
      assert.equal(settings.cardLayouts.scientific.finish, choice);
      assert.equal(settings.cardLayouts.scientific.postResultMode, "edit");
      assert(["obsidian", "daylight"].includes(settings.sciFinish));
      assert.equal(await page.locator("#sciExprInput").inputValue(), "18+6*4");
      assert.equal(await page.locator("#sciDisplay").textContent(), "42");
    };
    for (const name of ["retro", "daylight", "terminal"]) {
      await theme(name);
      assert(await page.locator("#settingsFinishField").isVisible());
      for (const choice of choices) {
        await select(choice);
        await verify(name, choice);
      }
    }
    assert.equal(new Set([...shells.values()].map(skin => skin[0])).size, 3);
    await select("retro");
    await peer.reload();
    await peer.locator('html[data-engine-ready="true"][data-sci-finish=retro]').waitFor();
    await peer.locator("#settingsBtn").click();
    await verify("terminal", "retro");
    for (const name of ["daylight", "terminal"]) {
      await theme(name);
      await verify(name, "retro");
    }
    await peer.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    for (const [name, choice] of [["terminal", "obsidian"], ["daylight", "daylight"], ["retro", "retro"]]) {
      await theme(name);
      await select(choice);
      await verify(name, choice);
      const outlines = await peer.locator('.instrument-key:not([data-key-id^="page-"]) .instrument-cap, .instrument-rocker, .instrument-lcd')
        .evaluateAll(nodes => nodes.filter(n => {
          const style = getComputedStyle(n);
          return style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0 && style.transitionDuration === "0s";
        }).length);
      assert.equal(outlines, 50, name + " needs 48 keys, one rocker and one LCD in forced colors");
    }
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#sciDisplay").textContent(), "42");
  } finally {
    await peer.close();
  }
  // Neither stored finish can be reinterpreted as an old default. Missing
  // layout metadata and an upgraded v1 document are both common.
  for (const schemaVersion of [1, 2]) for (const sciFinish of ["daylight", "obsidian"]) {
    const saved = { schemaVersion, theme: "retro", sciFinish, ...(schemaVersion === 2 ? { contrast: "high" } : {}) };
    await settingsRecord(JSON.stringify(saved), "more");
    await page.goto(server.url);
    await ready();
    assert.equal(await page.locator("html").getAttribute("data-sci-finish"), sciFinish);
    assert.deepEqual(JSON.parse(await settingsRecord()), { ...saved, schemaVersion: 2, contrast: "high" });
  }
  // This older "auto" record has a stale two-color field. Its theme and
  // a temporary launch override must never recolor a fixed instrument.
  const old = { schemaVersion: 2, theme: "daylight", contrast: "normal", sciFinish: "daylight",
    cardLayouts: { scientific: { finish: "auto", postResultMode: "edit" } } };
  await settingsRecord(JSON.stringify(old), "normal");
  await page.goto(server.url + "/?view=scientific&theme=retro");
  await ready();
  assert.equal(await page.locator("html").getAttribute("data-sci-finish"), "obsidian");
  assert.deepEqual(JSON.parse(await settingsRecord()), old);
  assert.equal(await page.evaluate(() => localStorage.getItem("pcalc:v1:sciFinish")), "pin-obsidian");
  console.log("Scientific finishes OK. Nine pairs, two windows, answer, layout, keyboard, reload, forced colors and five existing records.");
}

async function checkStartRecords() {
  const visit = async () => {
    await page.goto(server.url + "/?view=scientific");
    await ready();
  };
  for (const [existing, expected] of [
    [{resumeOnPowerOn:true}, "resume"], [{resumeOnPowerOn:false}, "home"],
    [{startScreen:"unsupported"}, "calculate"], [{startScreen:"home", resumeOnPowerOn:true}, "home"],
  ]) {
    const scientific = { ...existing, finish: "retro", postResultMode: "edit" };
    const raw = JSON.stringify({ schemaVersion:2, contrast:"normal", cardLayouts:{ scientific } });
    await settingsRecord(raw, "normal");
    await visit();
    await page.locator("#settingsBtn").click();
    await page.locator("[data-settings-target=scientific]").click();
    assert.equal(await page.locator("#sciStartScreen").inputValue(), expected);
    await page.locator("#closeSettingsBtn").click();
    assert.equal(await page.locator("#sciHomeGrid").count(), Number(expected === "home"));
    assert.equal(await settingsRecord(), raw, "reading an older choice should not rewrite it");
  }
  // Changing the choice from another workspace affects the first activation.
  await page.goto(server.url + "/?view=date");
  await ready();
  await page.locator("#settingsBtn").click();
  await page.locator("[data-settings-target=scientific]").click();
  await page.locator("#sciStartScreen").selectOption("calculate");
  await page.waitForSelector("#sciStartScreen:enabled");
  await page.locator("#closeSettingsBtn").click();
  await page.locator("#tabScientificBtn").click();
  assert.equal(await page.locator(".lcd-overlay").count(), 0);
  assert.deepEqual(JSON.parse(await settingsRecord()).cardLayouts.scientific,
    { finish:"retro", postResultMode:"edit", startScreen:"calculate" });
  const protectedDoc = '{"schemaVersion":3,"future":true}';
  await settingsRecord(protectedDoc, null);
  await visit();
  await page.locator("[data-key-id=home]").click();
  await page.locator("#sciHomeGrid [data-app=settings]").click();
  await page.locator("#sciLcdMenu [data-setting=start]").click();
  await page.locator("#sciLcdMenu [data-setting=start]").nth(1).click();
  await page.locator(".lcd-settings-page [role=alert]").waitFor();
  assert.equal(await page.locator('#sciLcdMenu [aria-pressed="true"]').getAttribute("data-option"), "1");
  assert.equal(await settingsRecord(), protectedDoc);
  await settingsRecord(null, null);
  await page.goto(server.url);
  await ready();
  console.log("Start preferences OK. Legacy choices, safe fallback, first activation, preserved neighbors and a refused write.");
}

// The shared profile is a single sequential task. Other groups use
// fresh contexts. Locale-specific input checks run with Units and dates.
async function checkBrowserContexts() {
  const settings = [
    checkSharedProfile,
    () => verifyLcdSettings(browser, server),
    () => verifyHoldDelete(browser, server),
    () => verifyFunctionRecall(browser, server),
    () => verifySurfaces(browser, server.url),
    () => verifyStartupRecovery(browser, server),
    () => verifyOpeningScreen(browser, server),
    () => verifyInstrumentFinish(browser, server),
    () => verifyLauncherIcons(browser, server),
    () => verifyNormalTails(browser, server),
    () => verifyIntegrationLimits(browser, server),
    () => verifySolverOutcomes(browser, server),
    () => verifyCompanionModes(browser, server),
    () => verifyComposition(browser, server),
    () => verifyInstrumentSpeech(browser, server),
    () => verifyInstrumentPower(browser, server),
    () => verifyGraphZoom(browser, server, ["en", "ar", "ja"]),
    () => verifyDiagnostics(browser, server, ["en", "ar", "ja"]),
    () => verifyKeySounds(browser, server, ["en", "ar", "ja"]),
    () => verifyDialogDismissal(browser, server),
    () => verifyNoteEditing(browser, server, ["en", "ar", "ja"]),
    () => verifyNoteAttachments(browser, server),
    () => verifyCountdownWrites(browser, server),
    () => verifyPlotOptions(browser, server, ["en", "ar", "ja"]),
    () => verifyHistoryRestore(browser, server),
    () => verifyDynamicGraph(browser, server),
    () => verifyGraphCorrection(browser, server),
    () => verifyGraphLines(browser, server),
    () => verifyGraphRows(browser, server),
    () => verifyCoefficientEntry(browser, server),
    () => verifyFinancialRoots(browser, server),
    () => verifyCompanionNavigation(browser, server),
    () => verifyInstrumentInput(browser, server),
    () => verifyInstrumentSize(browser, server),
    () => verifyCatalogHistory(browser, server),
    () => verifyConstants(browser, server),
    () => verifyProgrammerQueue(browser, server),
    () => verifyThemeLogos(browser, server.url),
  ];
  const recovery = [
    () => verifyDateTimers(browser, server),
    () => verifyCountdownTimer(browser, server),
    () => verifyCountdownBusinessDays(browser, server),
    () => verifyDateReplies(browser, server),
    () => verifyDateParents(browser, server),
    () => verifyCalendarKeys(browser, server),
    () => verifyEngineMessages(browser, server),
    () => verifyDistributionHistory(browser, server),
    () => verifyProbabilityNotes(browser, server),
    () => verifyHistoryRepeats(browser, server),
    () => verifyRepeatsInEveryTool(browser, server),
    () => verifyCsvDownloads(browser, server),
  ];
  // CI times these groups separately. Running the script directly covers both.
  if (suite !== "--recovery") await runBrowserGroups("Settings", settings);
  if (suite !== "--settings") await runBrowserGroups("Recovery", recovery);
}

async function checkSharedProfile() {
  await page.goto(server.url);
  await ready();
  assert.equal(JSON.parse(await settingsRecord()).contrast, "high");
  await checkSharedLanguage();
  await checkScientificFinish();
  await checkStartRecords();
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
  assert.equal(await page.locator(".settings-category").count(), 7);
  const sections = ["workspace", "appearance", "scientific", "date", "percentage", "history", "diagnostics"];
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
  const alert = page.locator("#settingsSaveError");
  await alert.waitFor();
  await page.waitForFunction(() => {
    const el = document.getElementById("settingsSaveError");
    const r = el.getBoundingClientRect();
    const pane = document.getElementById("settingsScroll").getBoundingClientRect();
    return el.previousElementSibling.contains(document.getElementById("settingsThemeToggle")) &&
      r.height && r.top >= pane.top && r.bottom <= pane.bottom;
  });
  await page.locator("[data-contrast-choice=high]").click();
  await page.waitForFunction(() => document.querySelector("[data-contrast-choice=normal]").checked);
  await page.waitForFunction(() =>
    document.getElementById("settingsSaveError").previousElementSibling.id === "settingsContrastToggle");
  assert.equal(await settingsRecord(), future);
  assert.deepEqual(await page.evaluate(() => [
    document.documentElement.dataset.themePref, document.documentElement.dataset.contrastPref,
    localStorage.getItem("pcalc:v1:theme"), localStorage.getItem("pcalc:v1:contrast"),
  ]), ["daylight", "normal", "daylight", "normal"]);
  await settingsRecord(JSON.stringify(overlap), "normal");
  for (const theme of ["daylight", "retro", "system", "terminal"]) {
    await page.locator('[data-theme-choice="' + theme + '"]').click();
    await page.waitForFunction(value => document.documentElement.dataset.themePref === value, theme);
    assert(await page.locator("#settingsFinishField").isVisible());
  }
  await alert.waitFor({ state: "hidden" });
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

  await page.locator("[data-theme-choice=retro]").click();
  await page.locator("html[data-theme=retro][data-sci-finish=obsidian]").waitFor();
  const locales = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"];
  for (const lang of locales) {
    await page.locator("#settingsLangSelect").selectOption(lang);
    await page.waitForFunction(code => document.documentElement.lang === code, lang);
    for (const [width, height] of [[320, 640], [390, 844], [844, 390], [1020, 740], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      for (const scale of ["100", "150"]) {
        await page.locator('[data-scale-choice="' + scale + '"]').click();
        await page.locator('html[data-scale="' + scale + '"]').waitFor();
        const layout = await page.locator(".settings-shell").evaluate(shell => {
          const bounds = shell.getBoundingClientRect();
          const selectors = ".modal-header, #settingsModalTitle, #closeSettingsXBtn, #settingsSectionSelect, #closeSettingsBtn, .settings-modal-footer, .settings-sections, .settings-up, [data-settings-target]";
          const clipped = [...shell.querySelectorAll(selectors)].filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.left < bounds.left - 1 || r.right > bounds.right + 1 ||
              r.top + shell.scrollTop < bounds.top - 1 ||
              r.bottom + shell.scrollTop > bounds.top + shell.clientTop + shell.scrollHeight + 2);
          }).map(n => n.id || n.className);
          const choices = [...shell.querySelectorAll("[data-sci-finish-choice]")];
          const fits = choices.filter(el => {
            const rect = el.getBoundingClientRect();
            return rect.width >= 44 && rect.height >= 44 &&
              el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
          });
          // At the finish field the header, jump controls and footer should
          // have completely scrolled away even in landscape.
          shell.querySelector("#settingsFinishField").scrollIntoView({ block: "center" });
          const covered = [...shell.querySelectorAll(".modal-header, .settings-rail, .settings-mobile-nav, .settings-modal-footer")].filter(el => {
            const r = el.getBoundingClientRect();
            return r.height && r.bottom > bounds.top && r.top < bounds.bottom;
          });
          return { clipped, overflow: shell.scrollWidth > shell.clientWidth + 1,
            fits: fits.length, obstruction: covered.map(el => el.className) };
        });
        assert.deepEqual(layout, { clipped: [], overflow: false, fits: 3, obstruction: [] }, [lang, width, scale].join(" / "));
      }
    }
  }
  for (const [width, height] of [[390, 844], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    const menu = page.locator("#settingsSectionSelect");
    if (width === 390) {
      await menu.focus();
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      assert.equal(await menu.inputValue(), "scientific");
      assert.ok(await menu.evaluate(n => n === document.activeElement));
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "settings-scientific");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
    }
    for (const id of ["scientific", "scientific", "workspace", "appearance", "date", "percentage", "history", "diagnostics"]) {
      const link = page.locator('[data-settings-target="' + id + '"]');
      if (await menu.isVisible()) await menu.selectOption(id);
      else {
        await link.focus();
        await page.keyboard.press("Enter");
      }
      const title = page.locator("#settings-" + id);
      assert.ok(await title.evaluate(n => {
        const bounds = n.closest("#settingsScroll").getBoundingClientRect();
        const r = n.getBoundingClientRect();
        return document.activeElement === n && r.top >= bounds.top && r.bottom <= bounds.bottom;
      }), id);
      await page.keyboard.press("Tab");
      assert.ok(await page.locator(".settings-up:focus").isVisible());
      await page.keyboard.press("Enter");
      assert.ok(await (width === 390 ? menu : link).evaluate(n => document.activeElement === n));
    }
  }
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#settingsBtn").evaluate(n => n === document.activeElement), true);
  assert.deepEqual(failures, []);
}

try {
  await checkBrowserContexts();
  if (suite !== "--recovery") console.log("Settings QA passed: 5 legacy migrations, durable preference and override, 3 protected documents, overlapping theme/contrast and Mini writes, failed-write controls and mirrors, 4 theme transitions, OS contrast, focus restoration, Scientific preferences in a second open window, forced colors across three finishes and 120 locale/size/scale combinations.");
} finally {
  await browser.close();
  await server.close();
}

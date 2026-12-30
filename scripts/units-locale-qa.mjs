// Check the Units catalog first, then localized number entry and display
// across the other tools using separate browser contexts.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";
import { runBrowserGroups } from "./browser-groups.mjs";
import { verifyWorksheetView } from "./worksheet-view-qa.mjs";
import { verifyGraphWindow } from "./graph-window-qa.mjs";
import { verifyStatisticsLocales } from "./statistics-locales-qa.mjs";
import { verifyMatrixEntry } from "./matrix-entry-qa.mjs";
import { verifyNumberDrafts } from "./number-drafts-qa.mjs";
import { verifyDecimalDeck, verifyDecimalKeyboard, verifyDecimalHints, verifyDecimalGraph, verifyGroupedDraft }
  from "./decimal-entry-qa.mjs";
import { verifyDistributionData } from "./distribution-data-qa.mjs";
import { verifyProbabilityLocales } from "./probability-locales-qa.mjs";
import { verifySpatialNumbers } from "./spatial-locales-qa.mjs";
import { verifyStandardClipboard, verifyUnitTransfers, verifyUnitsClipboard } from "./unit-transfers-qa.mjs";
import { verifyPercentageLocales } from "./percentage-qa.mjs";

const server = await startStaticServer({ dir: process.env.PCT_WEB_QA_DIR });
const browser = await chromium.launch({ executablePath: findLocalBrowser() });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", err => errors.push(err.message));
page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });

try {
  let conversions = 0;
  for (const [locale] of languageMenu) {
    await page.goto(server.url + "/?view=units&lang=" + locale);
    await page.waitForFunction(() => document.documentElement.dataset.engineReady === "true" &&
      document.getElementById("unitsExactDefText").children.length > 0);
    const checked = await page.evaluate(async locale => {
      const { engineCall, t, localizeDigits, getLocaleMeta, getDigitsMode } = await import("./src/main.js");
      const separators = locale === "ar" && getDigitsMode() === "arabic-indic"
        ? { decimal: "٫", group: "٬" } : getLocaleMeta(locale);
      // Derive the expected punctuation directly from the engine string.
      // Check every digit without converting long values to JavaScript numbers.
      const shown = raw => localizeDigits(raw.replace(/(\d)([.,])(?=\d)/g,
        (_, digit, mark) => digit + (mark === "." ? separators.decimal : separators.group)));
      const catalog = (await engineCall("units.catalog")).result;
      let count = 0;
      for (const cat of catalog.categories) {
        document.querySelector('[data-unit-cat="' + cat.id + '"]').click();
        for (const unit of cat.units) {
          const target = cat.units.find(u => u.id !== unit.id);
          const value = cat.affine ? "-999" : String(count + 2);
          const req = { category: cat.id, from: unit.id, to: target.id, value };
          const result = (await engineCall("units.convert", req)).result;
          const input = document.getElementById("unitsValueInput");
          input.value = value;
          document.getElementById("unitsFromSelect").value = unit.id;
          document.getElementById("unitsToSelect").value = target.id;
          input.dispatchEvent(new Event("input", { bubbles:true }));
          const strip = document.getElementById("unitsExactDefText");
          const expected = shown(result.steps.find(s => s.kind === "result").text);
          const ready = () => [...strip.children].some(child => child.textContent === expected);
          const deadline = performance.now() + 5000;
          while (!ready() && performance.now() < deadline) await new Promise(requestAnimationFrame);
          const text = strip.textContent;
          const hero = document.querySelector("#unitsResult .units-result-num");
          if (hero?.textContent !== shown(result.display) || hero.title !== result.value + " " + result.toSymbol)
            throw Error(JSON.stringify({ locale, req, expected: shown(result.display), actual: hero?.textContent }));
          const wanted = [
            expected, shown(result.baseValue), t("units.trace.base"),
            t(cat.affine ? "units.trace.formula" : "units.trace.factor"),
            t("units.name." + unit.id.replaceAll("_", ".")),
          ];
          if (result.steps.some(s => s.text.startsWith("Note:"))) wanted.push(t("units.trace.belowZero"));
          if (result.factor) wanted.push(shown(result.factor), shown(result.inverseFactor));
          if (wanted.some(word => !text.includes(word)) ||
            /(?:Via SI base \(|Exact factor:|Definition:|Formula:|value is below absolute zero)/.test(text)) {
            throw Error(JSON.stringify({ locale, req, wanted, text }));
          }
          count++;
        }
      }
      return count;
    }, locale);
    conversions += checked;
    console.log(locale + " · " + checked + " source units with live conversion traces");
  }
  // Save in one language. The native trace stays canonical in history. Its
  // expanded working changes language from the same row on the next boot.
  await page.goto(server.url + "/?view=units&lang=en");
  await page.waitForSelector("html[data-engine-ready=true]");
  await page.locator("#unitsValueInput").fill("12345");
  await page.locator("#calcUnitsBtn").click();
  // Poll from Node until the row is saved. An async waitForFunction predicate
  // returns a Promise, which is truthy at once, so it raced the history write.
  const savedRow = async () => {
    const { loadHistoryEntries } = await import("./src/main.js");
    return (await loadHistoryEntries()).entries.find(row => row.tool === "units" && row.inputs.value === "12345") ?? null;
  };
  let canonical = null;
  for (const deadline = Date.now() + 10000; !canonical && Date.now() < deadline;) {
    canonical = await page.evaluate(savedRow);
    if (!canonical) await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(canonical, "the Units conversion must be saved to history");
  assert.ok(canonical.ref.traceLines.some(line => line.startsWith("Via SI base (")));
  await page.locator("#settingsBtn").click();
  await page.locator("[data-settings-target=appearance]").click();
  await page.locator("#settingsLangSelect").selectOption("ar");
  await page.waitForFunction(() => document.getElementById("unitsExactDefText").textContent.includes("معامل التحويل"));
  await page.locator("#closeSettingsBtn").click();
  await page.goto(server.url + "/?view=units&lang=ar");
  await page.waitForSelector("html[data-engine-ready=true]");
  await page.locator("#dockTabHistoryBtn").click();
  const row = page.locator('[data-entry-id="' + canonical.id + '"]');
  await row.locator("button[aria-expanded]").click();
  assert.ok((await row.locator(".working-steps-list").innerText()).includes("معامل التحويل"));
  assert.deepEqual(errors, []);
  console.log("units-locale-qa OK: " + conversions + " rendered conversions and canonical history replay in Arabic.");

  await page.close();
  await runBrowserGroups("Localized input and display", [
    () => verifyWorksheetView(browser, server),
    () => verifyGraphWindow(browser, server),
    () => verifyStatisticsLocales(browser, server),
    () => verifyMatrixEntry(browser, server),
    () => verifyNumberDrafts(browser, server),
    () => verifyDecimalDeck(browser, server),
    () => verifyDecimalKeyboard(browser, server),
    () => verifyDecimalHints(browser, server),
    () => verifyDecimalGraph(browser, server),
    () => verifyGroupedDraft(browser, server),
    () => verifyDistributionData(browser, server),
    () => verifyProbabilityLocales(browser, server),
    () => verifySpatialNumbers(browser, server),
    () => verifyUnitTransfers(browser, server),
    () => verifyUnitsClipboard(browser, server),
    () => verifyStandardClipboard(browser, server),
    () => verifyPercentageLocales(browser, server),
  ]);
} finally {
  await browser.close();
  await server.close();
}

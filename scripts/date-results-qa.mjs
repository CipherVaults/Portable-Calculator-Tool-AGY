import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const cases = [
  [
    "countdown",
    "Cd",
    "cd",
    { cdStartDate: "2024-02-27", cdStartTime: "12:02", cdTarget: "2024-03-01", cdTime: "13:03" },
    "date.countdown.fromLabel",
  ],
  [
    "between",
    "Between",
    "between",
    { betweenStart: "2024-03-31", betweenEnd: "2023-02-01" },
    "date.result.reversed",
  ],
  ["add", "Add", "add", { addStart: "2024-01-31", addMonths: "1" }, "date.result.monthEnd"],
  ["business", "Biz", "biz", { bizStart: "2024-03-01", bizEnd: "2024-03-12" }, "date.result.skippedWeekend"],
  ["age", "Age", "age", { ageBirth: "2000-02-29", ageAsOf: "2024-02-28" }, "date.result.nextBirthday"],
  ["info", "Info", "info", { infoDate: "2000-02-29" }, "date.result.leapYear"],
];
const browser = await chromium.launch({ executablePath: findLocalBrowser() });
const server = await startStaticServer();
let tested = 0;
try {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.capturedDateCopy = text;
        },
      },
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  for (const [lang] of languageMenu) {
    await page.goto(server.url + "/index.html?view=date&lang=" + lang);
    await page.waitForFunction(() => document.documentElement.dataset.engineReady === "true");
    for (const [mode, command, prefix, values, labelKey] of cases) {
      const actual = await page.evaluate(
        async ({ mode, command, prefix, values }) => {
          const id = (s) => document.getElementById(s);
          document.querySelector('[data-dct-mode="' + mode + '"]').click();
          if (mode === "countdown") id("cdStartCustomBtn").click();
          for (const [name, value] of Object.entries(values)) {
            id(name).value = value;
            id(name).dispatchEvent(new Event("input", { bubbles: true }));
          }
          id("calc" + command + "Btn").click();
          const steps = id("copySteps" + command + "Btn");
          const disclosure = steps.closest("details");
          if (!disclosure.open) disclosure.querySelector("summary").click();
          if (!steps.getClientRects().length) throw new Error("Worked steps are out of view: " + mode);
          const deadline = performance.now() + 8000;
          while (
            (steps.disabled || !id(prefix + "Trace").querySelector("li:not(.trace-hint)")) &&
            performance.now() < deadline
          )
            await new Promise((resolve) => setTimeout(resolve, 20));
          steps.click();
          const copySteps = window.capturedDateCopy;
          const lines = [...id(prefix + "Trace").children].map((line) => line.textContent);
          id("copy" + command + "Btn").click();
          return { lines, copySteps, copy: window.capturedDateCopy, output: id(prefix + "Result").textContent };
        },
        { mode, command, prefix, values },
      );
      const scope = lang + "/" + mode;
      assert(
        actual.lines.length > 1 && actual.lines.every((line) => actual.copySteps.includes(line)),
        scope + " copied steps",
      );
      assert(actual.copy && actual.copy !== actual.copySteps && actual.output, scope + " result");
      if (lang !== "en") {
        const combined = [actual.output, actual.copy, actual.copySteps].join(" ");
        assert(combined.includes(I18N_CATALOGS[lang][labelKey]), scope + "/" + labelKey);
        assert(
          !/\b(?:calendar days|born on|weekend days|elapsed|common year|next birthday|Unix time|Months first|From \d{4}|(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday))\b/i.test(
            combined,
          ),
          scope + " saw an English label",
        );
      }
      tested++;
    }
  }
  // A saved record keeps the original computation; replay uses the current language.
  const replay = await browser.newPage();
  replay.on("pageerror", (err) => errors.push(String(err)));
  await replay.goto(server.url + "/index.html?view=date&lang=en");
  await replay.waitForFunction(() => document.documentElement.dataset.engineReady === "true");
  await replay.locator('[data-dct-mode="info"]').click();
  await replay.locator("#infoDate").fill("2000-02-29");
  await replay.locator("#calcInfoBtn").click();
  const entry = replay.locator("#historyList [data-entry-id]").filter({hasText:"2000-02-29"}).first();
  await entry.waitFor({state:"attached"});
  const recorded = await entry.locator(".history-result").textContent();
  assert.match(recorded, /Tuesday/);
  await replay.evaluate(() => {
    const select = document.getElementById("settingsLangSelect");
    select.value = "de";
    select.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await replay.waitForFunction(() => document.documentElement.lang === "de");
  await replay.locator("#resetInfoBtn").click();
  await entry.locator(".hcard-replay-btn").evaluate(button => button.click());
  await replay.waitForFunction(() => document.getElementById("infoTrace").textContent.includes("Schaltjahr"));
  assert.equal(await entry.locator(".history-result").textContent(),recorded);
  await replay.close();
  assert.deepEqual(errors, []);
  console.log("date-results-qa OK: " + tested + " populated results, Copy and Copy Steps across 12 languages; original record replayed in German.");
} finally {
  await browser.close();
  await server.close();
}

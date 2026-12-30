import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { verifyDateResponses } from "./date-responses-qa.mjs";
import { verifyCalendarNavigation } from "./date-navigation-qa.mjs";
import { verifyCalendarWeekend, verifyCalendarWriteOrder } from "./date-weekend-qa.mjs";
import { verifyModeTabs, verifyPhoneControls, verifySavedCountdowns } from "./phone-controls-qa.mjs";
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
  await verifyCalendarWeekend(browser, server);
  await verifyCalendarWriteOrder(browser, server);
  await verifyCalendarNavigation(browser, server);
  await verifyDateResponses(browser, server);
  await verifyPhoneCalendar(browser, server, errors);
  await verifyPhoneControls(browser, server);
  await verifyModeTabs(browser, server);
  await verifySavedCountdowns(browser, server);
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

// Follow focus through a month replacement as well as a change of language.
// Use a touch viewport so Chromium applies the coarse-pointer calendar rules.
async function verifyPhoneCalendar(browser, server, errors) {
  const phone = await browser.newPage({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
  phone.on("pageerror", err => errors.push(String(err)));
  await phone.goto(server.url + "/?view=date&lang=fr&scale=150");
  await phone.waitForFunction(() => document.documentElement.dataset.engineReady === "true");
  const modes = phone.locator("#dctModeStrip");
  const mode = modes.locator('[role="tab"][aria-selected="true"]');
  const day = date => phone.locator('#infoCalGrid [data-date="' + date + '"]');
  const focusDay = async date => {
    await phone.waitForFunction(iso => document.activeElement?.dataset?.date === iso, date);
    assert.equal(await phone.locator('#infoCalGrid button[tabindex="0"]').count(), 1);
    assert.equal(await day(date).getAttribute("tabindex"), "0");
  };
  const move = async (key, date) => {
    await phone.keyboard.press(key);
    await focusDay(date);
  };
  const language = async lang => {
    await phone.selectOption("#settingsLangSelect", lang, { force: true });
    await phone.waitForFunction(code => document.documentElement.lang === code, lang);
  };

  assert.equal(await modes.locator('[role="tab"]:visible').count(), 6);
  assert.equal(await mode.count(), 1);
  await phone.locator("#cdMarkSelect").selectOption("event");
  await modes.locator('[data-dct-mode="info"]').tap();
  await phone.locator("#infoDate").fill("2024-01-31");
  await phone.waitForSelector('#infoCalGrid .selected[data-date="2024-01-31"]');
  await day("2024-01-31").focus();
  await move("PageDown", "2024-02-29");
  await move("ArrowRight", "2024-03-01");
  await move("ArrowLeft", "2024-02-29");
  await move("ArrowUp", "2024-02-22");
  await move("ArrowDown", "2024-02-29");
  assert.equal(await phone.inputValue("#infoDate"), "2024-01-31");
  await phone.keyboard.press("Enter");
  await phone.waitForSelector('#infoCalGrid .selected[data-date="2024-02-29"]');
  await focusDay("2024-02-29");
  await phone.keyboard.press("Tab");
  assert.equal(await phone.evaluate(() => infoCalGrid.contains(document.activeElement)), false);
  await day("2024-02-29").focus();
  await move("PageUp", "2024-01-29");
  await move("PageDown", "2024-02-29");

  for (const [lang] of languageMenu) {
    const catalog = I18N_CATALOGS[lang];
    await language(lang);
    const weekday = catalog["date.weekdays"].split("|")[3];
    await phone.waitForFunction(word =>
      document.querySelector('#infoCalGrid [data-date="2024-02-29"]')?.getAttribute("aria-label")?.includes(word), weekday);
    const label = await day("2024-02-29").getAttribute("aria-label");
    assert(label.includes(catalog["cal.monthsInDate"].split("|")[1]), lang + " spoken month");
    assert.equal(await day("2024-02-29").getAttribute("aria-pressed"), "true");
    assert.equal(await phone.getByRole("button", { name: label, exact: true }).count(), 1, lang + " date name");
    assert.equal(await phone.inputValue("#cdMarkSelect"), "event");
    assert((await phone.locator("#cdMarkSelect option:checked").textContent()).includes(catalog["mark.event"]));
    assert.equal(await mode.getAttribute("data-dct-mode"), "info");
    assert.equal(await mode.textContent(), catalog["nav.info"]);
    assert.equal(await phone.inputValue("#infoDate"), "2024-02-29");
    const fit = await phone.evaluate(() => {
      const buttons = [...infoCalGrid.querySelectorAll("button")];
      const inside = btn => {
        const rect = btn.getBoundingClientRect();
        return rect.width >= 24 && rect.height >= 44 && rect.x >= -1 && rect.right <= 361 &&
          rect.width <= infoCalGrid.clientWidth / 7 + .1 && btn.scrollWidth <= btn.clientWidth + 1;
      };
      return document.documentElement.scrollWidth <= 361 && buttons.length === 42 &&
        buttons.every(inside) && infoCalTodayBtn.scrollWidth <= infoCalTodayBtn.clientWidth + 1;
    });
    assert(fit, lang + " large-text calendar and Today control");
    if (lang === "ar") {
      await day("2024-02-29").focus();
      await move("ArrowLeft", "2024-03-01");
      await move("ArrowRight", "2024-02-29");
    }
  }

  await mode.focus();
  await phone.setViewportSize({ width: 1024, height: 768 });
  await phone.waitForFunction(() => document.activeElement?.dataset.dctMode === "info");
  await phone.keyboard.press("Home");
  await phone.waitForFunction(() => document.activeElement?.dataset.dctMode === "countdown");
  await phone.setViewportSize({ width: 360, height: 780 });
  await phone.waitForFunction(() => document.activeElement === dctModeStrip.querySelector('[aria-selected="true"]'));
  assert.equal(await mode.getAttribute("data-dct-mode"), "countdown");
  assert.equal(await phone.inputValue("#cdMarkSelect"), "event");
  // A complete result should fit on the first phone screen. Inspect glyph
  // positions too. The text alone is correct even if bidi reverses the date.
  await language("ar");
  await phone.evaluate(() => {
    cdTarget.value = "2090-03-01";
    cdTarget.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await phone.waitForFunction(() => cdStatus.textContent.includes("2090-03-01") && !!cdAnnouncement.textContent);
  const inOrder = async () => phone.evaluate(() => {
    const stamp = cdStatus.querySelector(".date-number");
    if (!stamp) return false;
    const range = document.createRange();
    let x = -1;
    for (let i = 0; i < 10; i++) {
      range.setStart(stamp.firstChild, i);
      range.setEnd(stamp.firstChild, i + 1);
      const next = range.getBoundingClientRect().x;
      if (next <= x) return false;
      x = next;
    }
    return true;
  });
  assert.equal(await inOrder(), true, "Year, month, day in Arabic");
  assert.equal(await phone.evaluate(() => cdDetails.hidden && cdTarget.getBoundingClientRect().bottom < innerHeight), true);
  await phone.locator("#cdDetailsBtn").tap();
  const prior = await phone.evaluate(() => ({ timer: cdClock.textContent, spoken: cdAnnouncement.textContent }));
  await phone.waitForFunction(time => cdClock.textContent !== time, prior.timer);
  assert.deepEqual(await phone.evaluate(() => [cdDetails.hidden, cdAnnouncement.textContent]), [false, prior.spoken]);
  await phone.evaluate(() => document.querySelector('#settingsDigitsToggle [data-digits-choice="arabic-indic"]').click());
  await phone.waitForFunction(() => cdStatus.textContent.includes("٢٠٩٠-٠٣-٠١"));
  assert.equal(await inOrder(), true, "Year, month, day with Arabic-Indic digits");
  await phone.locator("#cdDetailsBtn").tap();
  assert.equal(await phone.locator("#cdDetails").isVisible(), false);
  await phone.close();
  console.log("Date navigation OK. 12 localized calendars, leap day, keyboard, RTL, mark, resize and touch layout.");
}

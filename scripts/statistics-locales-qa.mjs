import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { formatLocaleScalarInput, parseLocalizedNumber, splitLocalizedList } from "../web/src/locale-number.js";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const observations = ["1.234", "2.345", "3.456"];

export async function verifyStatisticsLocales(browser, server) {
  for (const lang of Object.keys(I18N_CATALOGS)) {
    const target = ["ja", "zh-Hans", "ko", "en", "ar"].includes(lang) ? "de" : "ja";
    const page = await browser.newPage({ viewport: { width: 1340, height: 880 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const pane = page.locator("#sciWbSolverPane .stat-companion");
    const lcd = page.locator("#sciLcdViewport .stat-lcd");
    const action = key => pane.locator('[data-stat-action="' + key + '"]');
    const field = (name, host = pane) => host.locator('[data-stat-field="' + name + '"]');
    const switchTo = async next => {
      await page.evaluate(code => {
        const choose = document.getElementById("settingsLangSelect");
        choose.value = code;
        choose.dispatchEvent(new Event("change", { bubbles: true }));
      }, next);
      await page.waitForFunction(code => document.documentElement.lang === code, next);
    };
    const open = async lang => {
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
    };
    const read = async (name, host) => {
      const value = await host.locator('[data-stat-result="' + name + '"]').first().textContent();
      return Number(value.replace(/[٠-٩]/g, x => String(x.charCodeAt(0) - 1632)).replace(/[,٫]/, "."));
    };
    const expectedMean = 2.345;
    const infer = async (sigma, locale = lang) => {
      await action("run").click();
      for (const host of [pane, lcd]) {
        assert.equal(await read("estimate", host), expectedMean, lang + " saved decimals");
        const answer = host.locator(".stat-result");
        const catalog = I18N_CATALOGS[locale];
        const expected = formatLocaleScalarInput("2.345", locale);
        assert.equal(await answer.locator('[data-stat-result="estimate"]').textContent(), expected);
        assert.equal(await answer.locator(".stat-tools summary").first().textContent(), catalog["lab.explainP"]);
        const text = await answer.textContent();
        for (const name of ["estimate", "statistic", "pValue", "pMeaning", "scope", "knownSigma"])
          assert(text.includes(catalog["lab." + name]), locale + " " + name);
        assert(!/normal_known_sigma|procedure|Known population SD|undefined/.test(text), locale);
        assert(await answer.evaluate(root => {
          const primary = root.querySelector(".stat-primary");
          const ticks = [...root.querySelectorAll(".stat-ordinate")].map(e => e.textContent);
          return root.firstElementChild === primary && !!primary?.querySelector('[data-stat-result="p"]') &&
            ticks.length === 5 && /^[0٠۰]$/.test(ticks[0]) && root.scrollWidth <= root.clientWidth + 1;
        }), locale + " visible answer and nonnegative density");
        assert(Math.abs(await read("statistic", host) - expectedMean * Math.sqrt(3) / sigma) < 1e-12, lang);
      }
    };
    try {
      await open(lang);
      await preferLastApp(page);
      await page.locator("[data-key-id=home]").click();
      await page.locator("#sciHomeGrid [data-app=stat]").click();
      const batch = field("batch");
      const reveal = async () => batch.evaluate(el => { el.closest("details").open = true; });
      await reveal();
      const format = x => formatLocaleScalarInput(x, lang);
      await batch.fill(observations.map(format).join("; "));
      await action("saveList").click();
      assert.equal(parseLocalizedNumber(await field("value").inputValue(), lang).canonical, "1.234");
      assert.deepEqual(splitLocalizedList(await batch.inputValue(), lang).values, observations);
      // Saving a value again must never change its size.
      await action("saveCell").click();
      await action("tab-tests").click();
      await infer(1);
      const lesson = lcd.locator(".stat-result .stat-tools").first();
      const pageTop = await page.evaluate(() => scrollY);
      await lesson.locator("summary").click();
      await page.waitForFunction(() => {
        const note = document.querySelector(".stat-lcd .stat-lesson[open]");
        if (!note) return false;
        const frame = note.closest(".lcd-content").getBoundingClientRect();
        const row = note.getBoundingClientRect();
        return row.top <= frame.top + 1 || row.bottom <= frame.bottom + 1;
      });
      assert.equal(await page.evaluate(() => scrollY), pageTop);
      await switchTo(target);
      assert(await lesson.evaluate(el => el.open));
      assert.equal(await lesson.locator("p").textContent(), I18N_CATALOGS[target]["lab.pMeaning"]);
      assert.equal(await lcd.locator('[data-stat-result="estimate"]').textContent(),
        formatLocaleScalarInput("2.345", target));
      await switchTo(lang);
      assert(await lesson.evaluate(el => el.open));
      await action("tab-lists").click();
      const pending = ["9.876", ...observations.slice(1)];
      await field("value").fill(format(pending[0]));
      await reveal();
      await batch.fill(pending.map(format).join("; "));
      await batch.evaluate(el => { el.focus(); el.setSelectionRange(1, 2, "backward"); });
      await switchTo(target);
      assert.deepEqual(await batch.evaluate(el =>
        [el === document.activeElement, el.closest("details").open, el.selectionStart, el.selectionEnd, el.selectionDirection]),
      [true, true, 1, 2, "backward"]);
      for (const host of [pane, lcd]) {
        assert.deepEqual(splitLocalizedList(await field("batch", host).inputValue(), target).values, pending);
        assert.equal(parseLocalizedNumber(await field("value", host).inputValue(), target).canonical, pending[0]);
      }
      assert.equal(await action("tab-lists").textContent(), I18N_CATALOGS[target]["lab.lists"]);
      // Leave without saving. The computation must still use the committed list.
      await action("tab-tests").click();
      const sigma = field("sigma");
      await sigma.fill(formatLocaleScalarInput("1.234", target));
      await switchTo(lang);
      assert(await sigma.evaluate(el => el === document.activeElement));
      await infer(1.234);
      if (lang === "de") {
        await page.waitForFunction(() => {
          const stat = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.statLab;
          return stat?.fields?.sigma === "1,234" && stat.numberLocales?.sigma === "de";
        });
        await open("ja");
        assert.equal(await sigma.inputValue(), "1.234");
        await infer(1.234, "ja");
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Statistics locales OK. Twelve list editors, saved and pending decimals, selection, Z statistics, localized answers, open explanations, graph baselines and reload.");
}

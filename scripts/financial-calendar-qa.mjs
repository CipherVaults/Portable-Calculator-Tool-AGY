// Browser checks supplementary to financial-entry-cases. These exercise real
// text fields and the PCT month grid. They never operate a system date picker.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const languages = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"];
const labels = lang => JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
const lcd = "#sciLcdViewport ";
const field = key => lcd + '[data-finance-field="' + key + '"]';
const button = key => lcd + '[data-finance-calendar="' + key + '"]';
const picker = lcd + ".financial-picker:visible";
const day = iso => picker + ' [data-date="' + iso + '"]';
const key = name => '[data-key-id="' + name + '"]';
const selectLanguage = async (page, lang) => {
  await page.locator("#settingsLangSelect").selectOption(lang, { force: true });
  await page.waitForFunction(code => document.documentElement.lang === code, lang);
};

async function withDates(browser, server, run, { touch = false, noPopover = false, fallback = false } = {}) {
  const page = await browser.newPage({
    viewport: touch ? { width: 320, height: 568 } : { width: 1500, height: 1150 },
    hasTouch: touch, isMobile: touch && browser.browserType().name() !== "firefox",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.addInitScript(({ touch, noPopover, fallback }) => {
      // Capability simulations only. Leave actual unsupported browsers alone.
      const probe = document.createElement("input");
      probe.type = "date";
      const native = probe.type === "date" && typeof probe.showPicker === "function";
      if (touch) Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone)" });
      else if (fallback && native) HTMLInputElement.prototype.showPicker = undefined;
      if (noPopover) HTMLElement.prototype.showPopover = undefined;
      const post = Worker.prototype.postMessage;
      window.dateCalls = [];
      Worker.prototype.postMessage = function (message, ...rest) {
        if (["financial.calculate", "date.month_grid"].includes(message?.op))
          window.dateCalls.push({ op: message.op, request: JSON.parse(message.req) });
        return post.call(this, message, ...rest);
      };
    }, { touch, noPopover, fallback });
    await page.goto(server.url + "/?view=scientific&lang=en&scale=" + (touch ? "150" : "100"));
    await page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
    await page.locator(key("home")).click();
    await page.locator("#sciHomeGrid [data-app=financial]").click();
    await page.locator(field("mode")).selectOption("days");
    await page.locator(field("solve")).selectOption("between");
    await page.evaluate(() => { window.dateCalls.length = 0; });
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function type(page, selector, value) {
  await page.locator(selector).focus();
  await page.keyboard.press("Control+a");
  if (/[^\x20-\x7e]/.test(value)) await page.keyboard.insertText(value);
  else await page.keyboard.type(value);
  assert.equal(await page.locator(selector).inputValue(), value);
}

export async function verifyFinancialDateKeyboard(browser, server) {
  await withDates(browser, server, async page => {
    const calls = () => page.evaluate(() => window.dateCalls.filter(c => c.op === "financial.calculate").map(c => c.request));
    for (const [index, lang] of languages.entries()) {
      await selectLanguage(page, lang);
      const t = labels(lang), yearFirst = ["zh-Hans", "ja", "ko"].includes(lang);
      const valid = yearFirst ? "2024/3/5" : lang === "en" ? "3/5/2024" : "5/3/2024";
      const bad = yearFirst ? "2024/2/30" : lang === "en" ? "2/30/2024" : "30/2/2024";
      for (const [text, error] of [["2024-02", "dateFormat"], [bad, "dateCalendar"]]) {
        await type(page, field("start"), text);
        await page.keyboard.press("Enter");
        await page.locator(field("start") + "[aria-invalid=true]").waitFor();
        assert.equal(await page.locator(field("start")).inputValue(), text);
        const actual = await page.locator(lcd + '[data-finance-note="start"]').textContent();
        assert.equal(actual, t["finance." + error].replace("{{field}}", "d₁").replace("{{date}}", text), lang);
        assert.equal((await calls()).length, index);
      }
      await type(page, field("start"), valid);
      const note = await page.locator(lcd + '[data-finance-note="start"]').textContent();
      assert.ok(note.includes(t["cal.monthsInDate"].split("|")[2]), lang + " " + note);
      await page.keyboard.press("Tab");
      await page.locator(button("start") + ":focus").waitFor();
      await page.keyboard.press("Tab");
      await page.locator(field("end") + ":focus").waitFor();
      const end = { ar: "٦/٣/٢٠٢٤", ja: "２０２４／３／６", tr: "۶/۳/۲۰۲۴" }[lang] || "2024-03-06";
      await type(page, field("end"), end);
      await page.keyboard.press("Enter");
      const answer = page.locator(lcd + "[data-finance-result=days]");
      await page.locator(lcd + "[data-finance-result=days], " + lcd + '[role="alert"]:not(:empty)').first().waitFor();
      if (!await answer.count()) throw Error(lang + " " + await page.locator(lcd + '[role="alert"]').textContent());
      assert.equal(await answer.textContent(), "1");
      const requests = await calls();
      assert.equal(requests.length, index + 1);
      assert.deepEqual(requests.at(-1), { mode: "days", solve: "between", start: "2024-03-05", end: "2024-03-06", basis: 365 });
      await page.locator(key("prev")).click();
    }
  });
}

export async function verifyFinancialCalendar(browser, server) {
  await withDates(browser, server, async page => {
    const start = page.locator(field("start")), end = page.locator(field("end"));
    const open = async (name, iso) => {
      await page.locator(button(name)).press("Enter");
      await page.locator((iso ? day(iso) : picker + " [aria-current=date]") + ":focus").waitFor();
    };
    const restored = async (name, text) => {
      await page.locator(button(name) + '[aria-expanded=false]:focus').waitFor();
      assert.equal(await page.locator(field(name)).inputValue(), text);
      assert.equal(await page.locator(picker).count(), 0);
    };
    const press = key => page.keyboard.press(key);
    assert.equal(await page.locator(lcd + ".financial-calendar-source").count(), 0);
    await type(page, field("start"), "1/31/2024");
    await open("start", "2024-01-31");
    await press("PageDown");
    await page.locator(day("2024-02-29") + ":focus").waitFor();
    await press("ArrowRight");
    await page.locator(day("2024-03-01") + ":focus").waitFor();
    assert.equal(await start.inputValue(), "1/31/2024");
    await press("Escape");
    await restored("start", "1/31/2024");
    await open("start", "2024-01-31");
    await press("Enter");
    await restored("start", "1/31/2024");
    await open("start", "2024-01-31");
    await press("ArrowRight");
    await page.locator(day("2024-02-01") + ":focus").waitFor();
    await press("Enter");
    await restored("start", "2024-02-01");
    await type(page, field("start"), "2024-2-");
    await open("start");
    assert.equal(await page.locator(picker + " [aria-pressed=true]").count(), 0);
    await page.locator(picker + " .financial-picker-actions button").last().click();
    await restored("start", "2024-2-");
    await open("start");
    for (let i = 0; i < 4; i++) await press("Tab");
    await page.locator(field("end") + ":focus").waitFor();
    assert.equal(await page.locator(picker).count(), 0);
    await open("end", "2028-12-15");
    const old = await page.locator(day("2028-12-16")).elementHandle();
    await page.locator(picker + " .financial-picker-actions button").first().click();
    await page.locator(picker + " [aria-current=date]:not(.out)").waitFor();
    assert.equal(await end.inputValue(), "2028-12-15");
    await page.locator(picker + " .financial-picker-actions button").nth(1).click();
    await restored("end", "");
    for (const id of ["2", "0", "3", "0", "minus", "1", "minus", "2"]) await page.locator(key(id)).click();
    assert.deepEqual([await start.inputValue(), await end.inputValue()], ["2024-2-", "2030-1-2"]);
    await open("end", "2030-01-02");
    await old.evaluate(node => node.click());
    assert.equal(await end.inputValue(), "2030-1-2");
    const stale = await page.locator(day("2030-01-01")).elementHandle();
    await end.fill("2031-02-03");
    await stale.evaluate(node => node.click());
    assert.equal(await end.inputValue(), "2031-02-03");
    const side = page.locator("#sciWbSolverPane");
    await side.locator("[data-finance-calendar=end]").click();
    await side.locator('.financial-picker [data-date="2031-02-04"]').click();
    assert.equal(await end.inputValue(), "2031-02-04");
    assert.equal(await side.locator("[data-finance-field=end]").inputValue(), "2031-02-04");
    const calls = await page.evaluate(() => window.dateCalls);
    assert.ok(calls.some(c => c.op === "date.month_grid" && c.request.month === 2));
    for (const { op, request } of calls) {
      assert.equal(op, "date.month_grid");
      assert.deepEqual([request.calendar.preset, request.calendar.customHolidays, request.calendar.hijriOverrides,
        request.rangeStart, request.rangeEnd], ["none", [], [], null, null]);
    }
  }, { fallback: true });
}

export async function verifyFinancialCalendarTouch(browser, server) {
  await withDates(browser, server, async page => {
    assert.equal(await page.locator(lcd + ".financial-calendar-source").count(), 0);
    const panel = page.locator(picker);
    for (const lang of languages) {
      await selectLanguage(page, lang);
      const t = labels(lang);
      for (const [name, label] of [["start", "d₁"], ["end", "d₂"]]) {
        const opener = page.locator(button(name));
        const title = t["finance.calendarOpen"].replace("{{field}}", label);
        assert.equal(await opener.getAttribute("aria-label"), title);
        assert.equal(await opener.getAttribute("title"), title);
      }
      await page.locator(button("start")).tap();
      await page.locator(day("2024-06-01") + "[aria-pressed=true]").waitFor();
      const layout = await panel.evaluate(async root => {
        await document.fonts.ready;
        const rect = root.getBoundingClientRect();
        const buttons = [...root.querySelectorAll("button")];
        const clipped = [root, ...buttons, ...root.querySelectorAll(".mini-cal-dow,.mini-cal-title")]
          .filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent);
        return {
          name: root.getAttribute("aria-label"),
          labels: [...root.querySelectorAll(".mini-cal-nav")].map(n => n.getAttribute("aria-label")),
          weekdays: [...root.querySelectorAll(".mini-cal-dow")].map(n => n.textContent),
          month: root.querySelector(".mini-cal-title [aria-live]").textContent,
          field: root.querySelector(".mini-cal-title bdi").textContent,
          dir: root.dir, cells: root.querySelectorAll("[data-date]").length,
          stops: root.querySelectorAll('[data-date][tabindex="0"]').length, clipped,
          tiny: buttons.some(n => n.offsetWidth < 24 || n.offsetHeight < 24),
          outside: rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight,
        };
      });
      assert.deepEqual(layout, {
        name: t["finance.calendarOpen"].replace("{{field}}", "d₁"),
        labels: ["access.prevMonth", "access.nextMonth", "cal.legendToday", "action.clear", "action.cancel"].map(k => t[k]),
        weekdays: t["cal.shortWeekdays"].split("|"),
        month: t["cal.monthYear"].replace("{{month}}", t["cal.months"].split("|")[5]).replace("{{year}}", "2024"),
        field: "d₁", dir: lang === "ar" ? "rtl" : "ltr", cells: 42, stops: 1, clipped: [], tiny: false, outside: false,
      }, lang);
      await page.locator(day("2024-06-01")).tap();
      await panel.waitFor({ state: "hidden" });
      assert.equal(await page.locator(field("start")).inputValue(), "2024-06-01");
    }
    await page.locator(button("end")).tap();
    await panel.locator(".mini-cal-head button").last().tap();
    await page.locator(day("2029-01-15")).tap();
    assert.equal(await page.locator(field("end")).inputValue(), "2029-01-15");
  }, { touch: true });
}

export async function verifyFinancialCalendarWithoutPopover(browser, server) {
  await withDates(browser, server, async page => {
    await page.locator(button("start")).tap();
    await page.locator(day("2024-06-02")).waitFor();
    assert.ok(await page.locator(picker).evaluate(root => {
      const r = root.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
        [...root.querySelectorAll("button")].every(b => {
          const a = b.getBoundingClientRect();
          return b.contains(document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2));
        });
    }));
    await page.locator(day("2024-06-02")).tap();
    assert.equal(await page.locator(field("start")).inputValue(), "2024-06-02");
    await page.locator(button("end")).press("Enter");
    await page.locator(day("2028-12-15") + ":focus").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(button("end") + '[aria-expanded=false]:focus').waitFor();
    assert.equal(await page.locator(field("end")).inputValue(), "2028-12-15");
  }, { touch: true, noPopover: true });
}

// Exercise the cash-flow form, the second display and the actual history buttons.
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

export async function verifyFinancialRoots(browser, server, locales = ["en", "ar", "ja"]) {
  for (const lang of locales) {
    const mobile = lang !== "en";
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      isMobile: mobile, hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const locale = I18N_CATALOGS[lang];
    const key = id => page.locator('[data-key-id="' + id + '"]').click();
    const lcd = page.locator("#sciLcdViewport");
    const result = lcd.locator('[data-finance-result="irr"]');
    const form = lcd.locator('[data-finance-surface="lcd"]');
    const field = id => form.locator('[data-finance-field="' + id + '"]');
    const alert = form.locator('[role="alert"]');
    const ascii = text => text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632));
    async function app(id) {
      await key("home");
      await page.locator('#sciHomeGrid [data-app="' + id + '"]').click();
    }
    async function enter(flows) {
      await field("flows").fill(flows);
      await form.locator('button[type="submit"]').click();
    }
    async function answer(status, expected, others = []) {
      const rates = lcd.locator('[data-irr-status="' + status + '"]');
      await rates.waitFor();
      assert.equal(ascii(await result.innerText()), expected);
      assert.deepEqual((await rates.locator('[data-irr-value="other"]').allInnerTexts()).map(ascii), others);
      if (!mobile)
        assert.equal(await page.locator('#sciWbSolverPane [data-irr-status="' + status + '"]').count(), 1);
      for (const region of [rates, lcd.locator(".financial-results")])
        assert(await region.evaluate(p => p.scrollWidth <= p.clientWidth + 1), lang + " " + status);
    }
    async function assign(source) {
      await app("calculate");
      await key("ac");
      await page.locator("#sciExprInput").fill(source + "→List 26");
      await key("exe");
      await page.waitForFunction(value =>
        document.querySelector("#sciDisplay")?.textContent.replace(/\s/g,"").replace(/[٠-٩]/g, d =>
          String(d.charCodeAt(0) - 1632)) === value, source);
    }
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&scale=" + (mobile ? 150 : 100));
      await page.waitForSelector("html[data-engine-ready=true]");
      await assign("{-100,230,-132}");
      await app("financial");
      await field("mode").selectOption("cash");
      await field("solve").selectOption("irr");
      await enter("List 26");
      await answer("multiple", "10", ["20%"]);
      assert.equal(await lcd.locator(".financial-rates").getAttribute("dir"), lang === "ar" ? "rtl" : "ltr");
      assert(ascii(await lcd.innerText()).includes(locale["finance.irrChoice"]));
      const card = page.locator("#historyList .history-item").filter({ hasText: "IRR" }).first();
      await card.waitFor({ state: "attached" });
      assert.match(ascii(await card.locator(".history-result").textContent()), /10%.*20%/);
      // Keep the test isolated from the system clipboard and Downloads folder.
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied = text; } } });
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = blob => {
          if (blob.type?.startsWith("text/csv")) blob.text().then(text => { window.csv = text; });
          return create(blob);
        };
        document.addEventListener("click", event => {
          if (event.target.matches("a[download]")) event.preventDefault();
        }, true);
      });
      await card.locator(".copy-btn").evaluate(b => b.click());
      assert.equal(await page.evaluate(() => window.copied), "IRR ≈ 10% · 20%\n" + locale["finance.irrChoice"]);
      await page.locator("#exportCsvBtn").evaluate(b => b.click());
      await page.waitForFunction(() => window.csv);
      const csv = (await page.evaluate(() => window.csv)).replaceAll('""', '"');
      for (const field of ["computationCapsule", '"flows":["-100","230","-132"]', '"roots":["10","20"]',
        '"method":"descartesSubdivision"', '"residual":"0"', '"status":"multiple"'])
        assert(csv.includes(field), field);
      await assign("{-100,125}");
      await card.locator(".hcard-replay-btn").first().evaluate(b => b.click());
      await lcd.locator("[data-irr-saved]").waitFor();
      await answer("multiple", "10", ["20%"]);
      await lcd.locator(".financial-rates summary").click();
      assert.deepEqual((await lcd.locator('[data-irr-value="flow"]').allInnerTexts()).map(ascii),
        ["CF0 = -100", "CF1 = 230", "CF2 = -132"]);
      await card.locator(".hcard-replay-btn").nth(1).evaluate(b => b.click());
      await answer("unique", "25");
      assert.equal(await lcd.locator("[data-irr-saved]").count(), 0);
      await key("prev");
      await enter("100; -120; -99; 121");
      await answer("tangent", "10");
      assert((await lcd.innerText()).includes(locale["finance.irrRepeat"]));
      await key("prev");
      await enter("-100; 200; -99");
      await answer("multiple", "-10", ["10%"]);
      await key("prev");
      for (const [flows, message] of [["-100;200;-101","irrNone"], ["0;0","irrSame"], ["1;-1e-75","irrLimit"]]) {
        await enter(flows);
        await alert.filter({ hasText: locale["finance." + message] }).waitFor();
        assert.equal(await page.locator("[data-irr-status]").count(), 0);
      }
      if (lang === "en") {
        await enter("100; -120; -99; 121.0000000000000000001");
        await alert.filter({ hasText: locale["finance.irrNone"] }).waitFor();
        await enter("100; -120; -99; 120.9999999999999999999");
        await result.waitFor();
        assert.match(await result.innerText(), /^9\.9999999978\d{21,}/);
        const second = lcd.locator('[data-irr-value="other"]');
        assert.equal(await second.count(), 1);
        assert.match(await second.innerText(), /^10\.0000000021\d{21,}%$/);
        await key("prev");
      }
      await enter("-100; 0; 200");
      await result.waitFor();
      assert.match(ascii(await result.innerText()), /^41\.4213562373095048801688724209698/);
      assert.equal(await result.isVisible(), true);
      await answer("unique", ascii(await result.innerText()));
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

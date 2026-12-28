import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

// The engine explains a rejected list in English. The calculator has to say it in the chosen language.
export async function verifyEngineMessages(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  try {
    for (const [lang, messages] of Object.entries(I18N_CATALOGS)) {
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.locator('html[data-engine-ready="true"]').waitFor({ state: "attached" });
      await page.evaluate(() => document.querySelector('[data-key-id="home"]').click());
      await page.evaluate(() => document.querySelector("#sciHomeGrid [data-app=stat]").click());
      // The same way as the Tools key: the last entry opens the parameters.
      await page.evaluate(() => document.querySelector('[data-key-id="tools"]').click());
      await page.locator("#sciLcdMenu button").nth(5).click();
      const action = page.locator("#sci-stat-action");
      await action.selectOption("summary");
      await page.locator("#sci-stat-values").fill(lang === "ar" ? "0 ؛ 1e-162" : "0 ; 1e-162");
      await page.evaluate(() => document.querySelector('[data-key-id="exe"]').click());
      await page.waitForFunction(() => document.querySelector(".lcd-content .field-error")?.textContent.trim());
      const text = await page.evaluate(() => document.querySelector(".lcd-content .field-error").textContent.trim());
      assert.equal(text, messages["sci.spreadLimit"], lang);
    }
  } finally { await page.close(); }
}

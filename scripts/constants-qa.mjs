import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

// Exercise both the stored precision and the ordinary search and editing path.
export async function verifyConstants(browser, server, languages = ["en", "ar", "ja"]) {
  for (const lang of languages) {
    const t = I18N_CATALOGS[lang], mobile = !["en", "de"].includes(lang);
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 820 },
      isMobile: mobile, hasTouch: mobile,
    });
    const failures = [];
    page.on("pageerror", error => failures.push(error.message));
    const lcd = page.locator("#sciLcdViewport");
    const key = id => page.locator('[data-key-id="' + id + '"]').click();
    const top = lcd.locator("[data-db-entry]").first();
    const search = value => lcd.getByRole("searchbox").fill(value);
    const back = () => lcd.getByRole("button", { name: t["db.back"], exact: true }).click();
    const status = lcd.locator("[data-db-precision]");
    const select = async (symbol, name, kind) => {
      await search(symbol);
      assert.equal(await top.getAttribute("data-db-entry"), name);
      await top.click();
      assert.equal(await status.getAttribute("data-db-precision"), kind);
      if (!mobile) {
        const copy = page.locator("#sciWbSolverPane [data-db-precision]");
        assert.equal(await copy.textContent(), await status.textContent());
      }
    };
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector('html[data-engine-ready="true"]');
      await key("home");
      await page.locator("#sciHomeGrid [data-app=database]").click();
      await lcd.locator("[data-element]").first().waitFor();
      await key("next");
      await select("G", "Newtonian constant of gravitation", "measured");
      assert.match(await status.textContent(), /^u = .*m\^3 kg\^-1 s\^-2$/);
      await back();
      await search("g");
      assert.notEqual(await top.getAttribute("data-db-entry"), "Newtonian constant of gravitation");
      await select("gₙ", "standard acceleration of gravity", "exact");
      await back();
      await select("R", "molar gas constant", "exact");
      assert.equal(await status.textContent(), t["db.exact"]);
      await back();
      await select("ℏ", "reduced Planck constant", "rounded");
      assert.equal(await status.textContent(), t["units.approxFactor"]);
      const original = await lcd.locator("[data-db-value]").textContent();
      const edit = lcd.locator("details");
      await edit.locator("summary").click();
      await edit.locator("input").fill("2.5");
      await edit.getByRole("button", { name: t["db.save"], exact: true }).click();
      assert.equal(await lcd.locator("[data-db-custom]").textContent(), t["db.custom"]);
      assert.equal(await status.count(), 0);
      assert(!(await lcd.innerText()).includes("NIST-CODATA"));
      await edit.locator("summary").click();
      await edit.getByRole("button", { name: t["db.reset"], exact: true }).click();
      assert.equal(await status.textContent(), t["units.approxFactor"]);
      assert.equal(await lcd.locator("[data-db-value]").textContent(), original);
      assert.deepEqual(failures, []);
    } finally {
      await page.close();
    }
  }
  console.log("Database OK. Exact, measured, rounded and personal values, symbols and reset in " + languages.join(", "));
}

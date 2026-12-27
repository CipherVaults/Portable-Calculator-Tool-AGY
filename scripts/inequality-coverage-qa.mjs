// Verify the result the user actually sees, including a result that fits
// the numerical window but is known to be incomplete or poorly resolved.
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

export async function verifyInequalityCoverage(browser, server) {
  for (const [lang, theme, phone] of [["en", "obsidian", false], ["ar", "retro", true], ["ja", "daylight", false]]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox",
    });
    page.setDefaultTimeout(8000);
    const lcd = page.locator("#sciLcdViewport");
    const pane = page.locator("#sciWbSolverPane");
    const output = lcd.locator(".lcd-output");
    const field = name => lcd.locator('[data-field="' + name + '"]');
    const press = async name => {
      const key = page.locator('[data-key-id="' + name + '"]');
      if (phone) await key.tap(); else await key.click();
    };
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const message = key => I18N_CATALOGS[lang][key];
    try {
      await page.goto(server.url + "/?view=scientific&digits=latin&lang=" + lang + "&theme=" + theme + "&scale=130");
      await page.locator('html[data-engine-ready=true]').waitFor({ state: "attached" });
      await press("home");
      await press("6");
      await field("model").selectOption("expression");
      await field("lo").fill("-2");
      const solve = async (expression, hi, key, first = false) => {
        if (!first) await press("prev");
        await field("hi").fill(hi);
        await field("expression").fill(expression);
        await press("exe");
        await output.waitFor({ state: "visible" });
        const screen = await output.innerText();
        assert(screen.includes(message(key)), key + " absent on " + lang + " LCD. " + screen.slice(0,130));
        const issue = output.locator("[data-i18n]").first();
        assert(await issue.isVisible());
        assert.equal(await issue.getAttribute("data-i18n"), key);
        assert(await output.evaluate(el => el.scrollWidth <= el.clientWidth + 2));
        if (!phone) {
          const text = await pane.innerText();
          assert(text.includes(message("lcd.inequality")) && text.includes(message(key)), text.slice(0, 140));
          assert(!text.includes(message("lcd.recursion")));
          assert(await pane.evaluate(el => el.scrollWidth <= el.clientWidth + 2));
        }
      };
      await solve("cos(1000000*x)", "1", "lcd.searchPartial", true);
      await solve("x^2-x+0.25", "2", "lcd.searchRounding");
      assert.match(await output.innerText(), /0\.49|0\.50/);
      await solve("x", "2", "lcd.searchWindow");
      assert.doesNotMatch(await output.innerText(), /undefined/);
      assert.equal(await output.locator('[data-i18n="lcd.searchPartial"],[data-i18n="lcd.searchRounding"]').count(),0);
      await press("prev");
      await field("expression").fill("x+");
      await press("exe");
      await lcd.locator(".lcd-error:not(:empty)").waitFor();
      if (!phone) assert(!(await pane.innerText()).includes(message("lcd.searchWindow")));
      await press("home");
      await lcd.getByRole("button",{name:message("lcd.baseN"),exact:true}).click();
      await field("a").fill("7+8");
      await press("exe");
      await output.waitFor({state:"visible"});
      assert.match(await output.innerText(),/15/);
      if (!phone) {
        const text=await pane.innerText();
        assert(text.includes(message("lcd.baseN")) && !text.includes(message("lcd.recursion")) && text.includes("15"),text);
      }
      assert.deepEqual(errors, []);
    } catch (error) {
      const text = await pane.textContent().catch(() => "");
      throw Error(lang + ": " + error.message + " | companion " + text.slice(0,130), {cause:error});
    } finally {await page.close();}
  }
}

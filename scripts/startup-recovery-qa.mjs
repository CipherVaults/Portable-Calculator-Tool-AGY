// Lose a real resource before any of the settings/engine code runs. Routing
// is confined to a fresh browser context so the installed app is untouched.
import assert from "node:assert/strict";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";

export async function verifyStartupRecovery(browser, server) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, serviceWorkers: "block",
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  const start = server.url + "/?view=scientific&scale=150&lang=";
  let lose = "none", scripts = [], styles = [], workers = 0;
  page.on("worker", () => workers++);
  await page.route("**/src/main.js*", route => {
    scripts.push(new URL(route.request().url()).search);
    if (lose === "always" || (lose === "once" && scripts.length === 1)) return route.abort("aborted");
    return route.continue();
  });
  await page.route("**/styles/app.css*", route => {
    styles.push(new URL(route.request().url()).search);
    if (lose === "once" && styles.length === 1) return route.abort("aborted");
    return route.continue();
  });
  const ready = page.locator('html[data-engine-ready="true"]');
  const draft = page.locator("#sciExprInput");
  const retry = page.locator(".startup-help button");
  try {
    await page.goto(start + "en");
    await ready.waitFor({ state: "attached" });
    assert.deepEqual(scripts, [""]);
    assert.deepEqual(styles, [""]);
    await draft.fill("123/7+");
    await page.reload();
    await ready.waitFor({ state: "attached" });
    assert.equal(await draft.inputValue(), "123/7+");

    lose = "once";
    scripts = []; styles = []; workers = 0;
    await page.reload();
    await ready.waitFor({ state: "attached" });
    assert.deepEqual(scripts, ["", "?retry=1"]);
    assert.deepEqual(styles, ["", "?retry=1"]);
    assert.equal(workers, 1);
    assert.equal(await draft.inputValue(), "123/7+");
    assert(await page.evaluate(() => [...document.styleSheets].some(s => s.href?.endsWith("app.css?retry=1") && s.cssRules.length)));
    // A real press after the repair must only be handled once.
    await draft.press("End");
    await draft.press("9");
    assert.equal(await draft.inputValue(), "123/7+9");
    await draft.fill("123/7+");

    lose = "always";
    workers = 0;
    const labels = new Set();
    for (const [lang] of languageMenu) {
      scripts = [];
      await page.goto(start + lang);
      await retry.waitFor();
      assert.deepEqual(scripts, ["", "?retry=1"]);
      assert.equal(workers, 0);
      const fallback = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        direction: document.documentElement.dir,
        button: document.activeElement?.textContent,
        message: document.getElementById("startupMessage").textContent,
        screen: document.documentElement.dataset.engineReady,
        fits: document.body.scrollWidth <= innerWidth + 1,
      }));
      assert.equal(fallback.lang, lang);
      assert.equal(fallback.direction, lang === "ar" ? "rtl" : "ltr");
      assert.equal(fallback.button, await retry.textContent());
      assert(fallback.fits && fallback.screen === "error" && fallback.message.includes("PCT"));
      labels.add(fallback.message);
    }
    assert.equal(labels.size, languageMenu.length);
    lose = "none";
    scripts = [];
    await retry.press("Enter");
    await ready.waitFor({ state: "attached" });
    assert.equal(await draft.inputValue(), "123/7+");
    assert.deepEqual(scripts, [""]);
    assert.equal(workers, 1);
    assert.deepEqual(errors, []);
    console.log("Startup recovery OK. Lost module and stylesheet, single retry, one Worker, " +
      labels.size + " recovery languages, keyboard restart and retained draft.");
  } finally {
    await ctx.close();
  }
}

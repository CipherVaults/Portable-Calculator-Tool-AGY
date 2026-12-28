#!/usr/bin/env node
// Rnd and RndFix in Calculate under FIX, SCI, NORM and ENG, with the calculator's own keys.
//   node scripts/display-rounding-qa.mjs [--engine chromium|firefox|webkit] [case ...]
// Chromium uses the locally installed Chrome or Edge. Firefox and WebKit use Playwright's own builds.
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { displayRoundingCases } from "./display-rounding-cases.mjs";
import { startStaticServer } from "./serve-web.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--engine");
const engine = at < 0 ? "chromium" : args.splice(at, 2)[1];
const browser = await { chromium, firefox, webkit }[engine]
  .launch(engine === "chromium" ? { executablePath: findLocalBrowser() } : {});
const server = await startStaticServer();
let failed = 0, ran = 0;
try {
  for (const { id, title, lang } of displayRoundingCases({}).filter(c => !args.length || args.includes(c.id))) {
    const context = await browser.newContext({ viewport: { width: 1500, height: 1150 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const actions = {
      click: selector => page.locator(selector).first().click(),
      evaluate: source => page.evaluate(source),
      async open(language, again = false) {
        if (again) await page.reload();
        else await page.goto(server.url + "/?view=scientific&lang=" + language);
        await page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
      },
    };
    let result;
    try {
      await actions.open(lang);
      result = await displayRoundingCases(actions).find(c => c.id === id).run();
      if (errors.length) result = { ok: false, saw: errors };
    } catch (error) {
      result = { ok: false, saw: error.message };
    }
    ran++;
    if (!result.ok) failed++;
    console.log((result.ok ? "PASS " : "FAIL ") + id + " · " + title +
      (result.ok ? "" : "\n     " + JSON.stringify({ saw: result.saw, expected: result.expected })));
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(engine + ": " + ran + " cases, " + failed + " failed");
process.exitCode = failed || !ran ? 1 : 0;

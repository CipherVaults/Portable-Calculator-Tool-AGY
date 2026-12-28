// Insert, store, edit and back on an element's page in Database, by key and by tap.
//   node scripts/database-keys-qa.mjs [--engine chromium|firefox|webkit] [case ...]
// Chromium uses the locally installed Chrome or Edge. Firefox and WebKit use Playwright's own builds.
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { databaseKeyCases } from "./database-keys-cases.mjs";
import { startStaticServer } from "./serve-web.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--engine");
const engine = at < 0 ? "chromium" : args.splice(at, 2)[1];
const browser = await { chromium, firefox, webkit }[engine]
  .launch(engine === "chromium" ? { executablePath: findLocalBrowser() } : {});
const server = await startStaticServer();
const name = key => ({ Return: "Enter", Down: "ArrowDown" })[key] ?? key;
let failed = 0, ran = 0;
try {
  for (const { id } of databaseKeyCases({}).filter(c => !args.length || args.includes(c.id))) {
    const context = await browser.newContext({ viewport: { width: 1500, height: 1150 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const actions = {
      click: selector => page.locator(selector).first().click(),
      double: selector => page.locator(selector).first().dblclick(),
      evaluate: source => page.evaluate(source),
      press: key => page.keyboard.press(name(key)),
      async hold(key, ms) {
        // Playwright marks every further down() as a repeat, like a keyboard does.
        for (let waited = 0; waited < ms; waited += 60) {
          await page.keyboard.down(name(key));
          await page.waitForTimeout(60);
        }
        await page.keyboard.up(name(key));
      },
      async open(lang, again = false) {
        if (again) await page.reload();
        else await page.goto(server.url + "/?view=scientific&lang=" + lang);
        await page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
      },
    };
    const test = databaseKeyCases(actions).find(c => c.id === id);
    let result;
    try {
      await actions.open(test.lang);
      result = await test.run();
      if (errors.length) result = { ok: false, saw: errors };
    } catch (error) {
      result = { ok: false, saw: error.message };
    }
    ran++;
    if (!result.ok) failed++;
    console.log((result.ok ? "PASS " : "FAIL ") + id + " · " + test.title +
      (result.ok ? "" : "\n     " + JSON.stringify({ saw: result.saw, expected: result.expected })));
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(engine + ": " + ran + " cases, " + failed + " failed");
process.exitCode = failed || !ran ? 1 : 0;

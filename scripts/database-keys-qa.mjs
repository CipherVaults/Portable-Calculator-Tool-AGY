// Insert, store, edit and back on an element's page in Database, by key and by tap.
//   node scripts/database-keys-qa.mjs [--engine chromium|firefox|webkit] [case ...]
// Chromium uses the locally installed Chrome or Edge. Firefox and WebKit use Playwright's own builds.
import { pathToFileURL } from "node:url";
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { databaseKeyCases } from "./database-keys-cases.mjs";
import { startStaticServer } from "./serve-web.mjs";

export async function verifyDatabaseKeys(browser, server, args = []) {
  const engine = browser.browserType().name();
  const cases = databaseKeyCases({});
  for (const id of args) if (!cases.some(c => c.id === id)) throw Error("Unknown case " + id);
  const name = key => ({ Return: "Enter", Down: "ArrowDown", BackSpace: "Backspace" })[key] ?? key;
  let failed = 0, ran = 0;
  for (const { id } of cases.filter(c => !args.length || args.includes(c.id))) {
    const context = await browser.newContext(id === "phone"
      ? { viewport: { width: 414, height: 896 }, hasTouch: true, isMobile: engine !== "firefox" }
      : { viewport: { width: 1500, height: 1150 } });
    // No calculator sounds from automated key sequences.
    await context.addInitScript(() => {
      for (const key of ["AudioContext", "webkitAudioContext"]) Object.defineProperty(window, key, { value: undefined });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const actions = {
      click: selector => page.locator(selector).first().click(),
      tap: selector => page.locator(selector).first().tap(),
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
        if (again) await page.reload({ timeout: 30000 });
        else await page.goto(server.url + "/?view=scientific&lang=" + lang, { timeout: 30000 });
        await page.waitForSelector("html[data-engine-ready=true]", { state: "attached", timeout: 30000 });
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
  console.log(engine + ": " + ran + " cases, " + failed + " failed");
  if (failed || !ran) throw Error("Database keys · " + (ran ? failed + " failed" : "no cases selected"));
  return { ran, failed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--engine");
  const engine = at < 0 ? "chromium" : args.splice(at, 2)[1];
  const engines = { chromium, firefox, webkit };
  if (!Object.hasOwn(engines, engine)) throw Error("Unknown browser " + engine);
  const browser = await engines[engine].launch(engine === "chromium"
    ? { executablePath: findLocalBrowser(), args: ["--mute-audio"] } : {});
  let server;
  try {
    server = await startStaticServer();
    await verifyDatabaseKeys(browser, server, args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
    await server?.close();
  }
}

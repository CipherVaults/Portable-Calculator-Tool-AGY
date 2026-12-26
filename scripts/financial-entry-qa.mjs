// Date entry and the reuse of a computed payment in Financial.
//   node scripts/financial-entry-qa.mjs [--engine chromium|firefox|webkit] [--group dates|loan|faults|draft|calendar] [case ...]
// Chromium uses the locally installed Chrome or Edge. Firefox and WebKit use Playwright's own builds.
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { financialEntryCases } from "./financial-entry-cases.mjs";
import { startStaticServer } from "./serve-web.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf("--" + name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const engine = option("engine", "chromium"), group = option("group", "");
const browser = await { chromium, firefox, webkit }[engine]
  .launch(engine === "chromium" ? { executablePath: findLocalBrowser() } : {});
const server = await startStaticServer();
let failed = 0, ran = 0;
try {
  for (const { id } of financialEntryCases({})
    .filter(c => (!group || c.group === group) && (!args.length || args.includes(c.id)))) {
    const context = await browser.newContext({ viewport: { width: 1500, height: 1150 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const ready = () => page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
    const actions = {
      click: selector => page.locator(selector).first().click(),
      evaluate: source => page.evaluate(source),
      press: key => page.keyboard.press({ minus: "-", Return: "Enter" }[key] ?? key),
      async open(lang, again = false, first = "") {
        if (first) await page.addInitScript(first);
        if (again) await page.reload();
        else await page.goto(server.url + "/?view=scientific&lang=" + lang);
        await ready();
      },
    };
    const test = financialEntryCases(actions).find(c => c.id === id);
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

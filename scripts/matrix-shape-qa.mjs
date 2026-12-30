// Rectangular matrices on the Matrix screen, in a real browser.
//   node scripts/matrix-shape-qa.mjs [--engine chromium|firefox|webkit] [case ...]
// Chromium uses the locally installed Chrome or Edge. Firefox and WebKit use Playwright's own builds.
import { pathToFileURL } from "node:url";
import { chromium, firefox, webkit } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { matrixShapeCases } from "./matrix-shape-cases.mjs";
import { startStaticServer } from "./serve-web.mjs";

export async function verifyMatrixShape(browser, server, args = []) {
  const engine = browser.browserType().name();
  const cases = matrixShapeCases({});
  for (const id of args) if (!cases.some(c => c.id === id)) throw Error("Unknown case " + id);
  let failed = 0, ran = 0;
  for (const { id } of cases.filter(c => !args.length || args.includes(c.id))) {
    const phone = id.startsWith("draft-phone-") || id === "deck-register-phone";
    const context = await browser.newContext(phone
      ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: engine !== "firefox" }
      : { viewport: { width: 1500, height: 1150 } });
    // No calculator sounds from automated key sequences.
    await context.addInitScript(() => {
      for (const key of ["AudioContext", "webkitAudioContext"]) Object.defineProperty(window, key, { value: undefined });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const actions = {
      click: selector => phone ? page.locator(selector).first().tap() : page.locator(selector).first().click(),
      evaluate: source => page.evaluate(source),
      async open(lang, again = false, first = "") {
        if (first) await page.addInitScript(first);
        if (again) await page.reload();
        else await page.goto(server.url + "/?view=scientific&lang=" + lang);
        await page.waitForSelector("html[data-engine-ready=true]", { state: "attached" });
      },
    };
    const test = matrixShapeCases(actions).find(c => c.id === id);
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
  if (failed || !ran) throw Error("Matrix dimensions · " + (ran ? failed + " failed" : "no cases selected"));
  return { ran, failed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--engine");
  const engine = at < 0 ? "chromium" : args.splice(at, 2)[1];
  const browser = await { chromium, firefox, webkit }[engine]
    .launch(engine === "chromium" ? { executablePath: findLocalBrowser(), args: ["--mute-audio"] } : {});
  let server;
  try {
    server = await startStaticServer();
    await verifyMatrixShape(browser, server, args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
    await server?.close();
  }
}

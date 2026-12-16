// Lose a real resource before any of the settings/engine code runs. Routing
// is confined to a fresh browser context so the installed app is untouched.
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";

// The full program and its styles do not exist yet. Verify the first
// progress mark independently of the later, localized progress element.
async function verifyFirstResources(tab, base) {
  for (const file of ["src/prepaint.js", "styles/launch.css"]) {
    const url = "**/" + file;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await tab.route(url, async route => { await held; await route.continue(); });
    try {
      await tab.goto(base + "/?view=standard&lang=ar&theme=daylight", { waitUntil: "commit" });
      const mark = tab.locator("#pctFirstWait [role=progressbar]");
      await mark.waitFor();
      const fit = await mark.evaluate(n => {
        const area = n.getBoundingClientRect();
        return n.getAttribute("href").startsWith("data:image/svg+xml;base64,") &&
          area.left >= 0 && area.top >= 0 && area.right <= innerWidth + 1 && area.bottom <= innerHeight + 1 &&
          !document.querySelector(".app") && !document.querySelector(".pct-opening");
      });
      assert.ok(fit, file);
    } finally {
      release();
    }
    await tab.waitForSelector('html[data-engine-ready="true"]', { state: "attached" });
    await tab.unroute(url);
    assert.equal(await tab.locator("#pctFirstWait").count(), 0);
    await tab.locator('[data-std-key="7"]').click();
    await tab.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "7");
  }
  // When prepaint is missing, there must be no unstyled interactive
  // calculator between the placeholder and the later startup recovery.
  let resume;
  const hold = new Promise(resolve => { resume = resolve; });
  await tab.route("**/src/prepaint.js", route => route.abort("aborted"));
  await tab.route("**/src/main.js", async route => { await hold; await route.continue(); });
  try {
    await tab.goto(base + "/?view=standard&lang=ja", { waitUntil: "commit" });
    const app = tab.locator(".app").first();
    await app.waitFor({ state: "attached" });
    assert.equal(await app.isVisible(), false);
    assert.equal(await tab.locator("#pctFirstWait").isVisible(), true);
  } finally {
    resume();
  }
  await tab.waitForSelector('html[data-engine-ready="true"]', { state: "attached" });
  await tab.unroute("**/src/main.js");
  await tab.unroute("**/src/prepaint.js");
  assert.equal(await tab.locator("#pctFirstWait").isVisible(), false);
  await tab.locator('[data-std-key="7"]').click();
  await tab.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "7");
}

// Hold a single local resource until a real progress frame has rendered.
// This exercises the screen without changing the product's clock or limits.
async function verifySlowStart(context, base) {
  const tab = await context.newPage();
  const failures = [];
  tab.on("pageerror", error => failures.push(error.name));
  const screen = tab.locator(".pct-opening");
  const ready = tab.locator('html[data-engine-ready="true"]');
  const stages = [
    ["src/main.js", "terminal", "en", 1],
    ["styles/app.css", "retro", "ar", 2],
    ["engine.wasm", "daylight", "ja", 3],
  ];
  try {
    await verifyFirstResources(tab, base);
    await verifyMissingPalette(tab, base);
    for (const [resource, theme, lang, phase] of stages) {
      const pattern = "**/" + resource;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await tab.route(pattern, async route => { await gate; await route.continue(); });
      try {
        await tab.goto(base + "/?view=standard&theme=" + theme + "&lang=" + lang + "&scale=150",
          { waitUntil: "commit" });
        const meter = screen.locator('progress[value="' + phase + '"]');
        await meter.waitFor();
        const info = await meter.evaluate(async bar => {
          const image = document.querySelector(".pct-opening img");
          await image.decode();
          const area = bar.getBoundingClientRect();
          const prompt = document.getElementById(bar.getAttribute("aria-labelledby"));
          const at = document.elementFromPoint(area.x + area.width / 2, area.y + area.height / 2);
          return {
            label: prompt.textContent, busy: document.documentElement.hasAttribute("data-settings-pending"),
            direction: getComputedStyle(bar).direction, value: bar.value, max: bar.max,
            theme: document.documentElement.dataset.theme, mark: image.naturalWidth,
            visible: at === bar && area.width > 50 && area.left >= 0 && area.right <= innerWidth + 1 &&
              area.top >= 0 && area.bottom <= innerHeight && document.body.scrollWidth <= innerWidth + 1,
          };
        });
        assert.equal(info.direction, lang === "ar" ? "rtl" : "ltr");
        assert.equal(info.theme, theme);
        assert.equal(info.value, phase);
        assert(info.max > info.value && info.busy && info.visible && info.mark >= 512, JSON.stringify(info));
        assert.match(info.label, lang === "ar" ? /\p{Script=Arabic}/u :
          lang === "ja" ? /\p{Script=Han}/u : /calculator/);
        if (phase === 1) {
          // Hold the script through the real slow-start timer. There must
          // still be a way back if the connection never finishes.
          const action = screen.getByRole("button");
          await action.waitFor({ timeout: 24000 });
          assert.ok(await action.evaluate(button => {
            const note = document.getElementById(button.getAttribute("aria-describedby"));
            const rect = button.getBoundingClientRect();
            return note?.textContent.trim() && rect.top >= 0 && rect.bottom <= innerHeight &&
              document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === button;
          }));
          assert.equal(await meter.count(), 1);
          // Check the state between the final meter change and mounting
          // the controls. Do not assume a frame rate on busy CI machines.
          await meter.evaluate(bar => {
            const root = document.documentElement;
            const watch = new MutationObserver(() => {
              if (bar.value !== 5) return;
              window.finalProgress = bar.isConnected && root.hasAttribute("data-boot-wait") &&
                root.hasAttribute("data-settings-pending");
              watch.disconnect();
            });
            watch.observe(bar, { attributes: true, attributeFilter: ["value"] });
          });
        }
      } finally {
        release();
      }
      await ready.waitFor({ state: "attached" });
      await screen.waitFor({ state: "detached" });
      await tab.unroute(pattern);
      if (phase === 1) assert.equal(await tab.evaluate(() => window.finalProgress), true);
      assert.equal(await tab.evaluate(() => performance.getEntriesByType("resource")
        .filter(r => r.name.includes("/materials/")).length), 0);
      await tab.locator('[data-std-key="7"]').click();
      await tab.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "7");
    }
    let requests = 0;
    await tab.route("**/styles/app.css*", route => { requests++; return route.abort("aborted"); });
    await tab.goto(base + "/?theme=retro&lang=ar&scale=150");
    const retry = tab.locator(".startup-help button");
    await retry.waitFor();
    assert.equal(requests, 2);
    assert(await retry.evaluate(b => b === document.activeElement && b.getBoundingClientRect().right <= innerWidth + 1));
    assert.equal(await screen.count(), 0);
    await tab.unroute("**/styles/app.css*");
    await retry.press("Enter");
    await ready.waitFor({ state: "attached" });
    assert.deepEqual(failures, []);
    console.log("Launch progress OK. First paint and recovery, delayed script, stylesheet and engine, RTL, three finishes, recovery and first key.");
  } finally {
    await tab.close();
  }
}

async function verifyMissingPalette(tab, base) {
  for (const file of ["styles/app.css", "styles/launch.css"]) {
    const css = "**/" + file;
    await tab.route("**/src/prepaint.js", route => route.abort("aborted"));
    await tab.route(css, route => route.abort("aborted"));
    await tab.goto(base + "/?view=standard&lang=ar&theme=retro");
    await tab.waitForSelector('html[data-engine-ready="error"]', { state: "attached" });
    assert.equal(tab.workers().length, 0);
    assert.equal(await tab.locator(".app").first().isVisible(), false);
    const reload = tab.getByRole("link", { name: "Reload Portable Calculator Tool" });
    assert.ok(await reload.evaluate(link => link === document.activeElement));
    await tab.unroute(css);
    await tab.unroute("**/src/prepaint.js");
    await reload.click();
    await tab.waitForSelector('html[data-engine-ready="true"]', { state: "attached" });
    assert.equal(await tab.locator("#pctPendingShell").count(), 0);
    assert.equal(await tab.locator("html").getAttribute("lang"), "ar");
    await tab.locator('[data-std-key="7"]').click();
    await tab.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "7");
  }
}

// When both scripts are missing there is no JavaScript to supply a button.
// The HTML alone must offer a keyboard route back to this same URL.
async function verifyNoScripts(browser, base) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  let lost = true;
  const route = request => lost ? request.abort("aborted") : request.continue();
  const start = base + "/?view=standard&lang=ja&theme=daylight";
  try {
    await page.route("**/src/prepaint.js", route);
    await page.route("**/src/main.js*", route);
    await page.goto(start);
    const reload = page.getByRole("link", { name: "Reload Portable Calculator Tool" });
    await reload.waitFor({ timeout: 24000 });
    assert.equal(page.workers().length, 0);
    assert.equal(await page.locator(".app").first().isVisible(), false);
    lost = false;
    await reload.press("Enter");
    await page.waitForSelector('html[data-engine-ready="true"]', { state: "attached" });
    assert.equal(page.url(), start);
    assert.equal(await page.locator("html").getAttribute("lang"), "ja");
    assert.equal(await page.locator("html").getAttribute("data-theme"), "daylight");
    assert.equal(page.workers().length, 1);
    await page.locator('[data-std-key="7"]').click();
    await page.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "7");
  } finally {
    await page.close();
  }
}

// A successful engine start used to be followed by a failed History render
// if even one saved warning was plain text. Seed from a genuine calculation
// and compare all stored records after rendering, copying and restoring.
export async function verifyWarningRecovery(browser, url, lang = "en") {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: "block" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const fallback = I18N_CATALOGS[lang]["history.warningUnreadable"];
  const warnings = ["Check the last digit", { old: true }, ["Check units", 7, null], ["A", "B"], null];
  const expected = [[warnings[0]], [fallback], ["Check units", fallback], warnings[3], []];
  async function records(values) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("portable-calculator-tool-v1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("history_entries", values ? "readwrite" : "readonly");
        const rows = tx.objectStore("history_entries");
        const all = rows.getAll();
        if (values) all.onsuccess = () => {
          const seed = all.result[0];
          if (!seed?.instrumentState?.inputs?.capsule) return tx.abort();
          values.forEach((warning, index) => {
            const entry = structuredClone(seed);
            entry.id = "sample-" + index;
            entry.timestampMs -= index + 1;
            entry.pinned = index === 1;
            if (warning === null) delete entry.instrumentState.inputs.capsule.warnings;
            else entry.instrumentState.inputs.capsule.warnings = warning;
            rows.put(entry);
          });
        };
        tx.onabort = () => reject(tx.error || new Error("Missing test calculation"));
        tx.oncomplete = () => resolve(all.result);
      });
    } finally { db.close(); }
  }
  try {
    await page.goto(url + "?view=scientific&lang=" + lang);
    await page.locator("#sciExprInput").fill("39+3");
    await page.locator('[data-key-id="exe"]').click();
    await page.locator("#historyList .history-result").first().waitFor({ state: "attached" });
    await page.evaluate(records, warnings);
    const before = await page.evaluate(records);
    assert.equal(before.length, warnings.length + 1);
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.engineReady);
    assert.deepEqual(errors, []);
    assert.equal(await page.locator("html").getAttribute("data-engine-ready"), "true");
    assert.equal(await page.locator(".pct-opening").count(), 0);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: async text => { window.copied = text; },
      } });
    });
    for (const [index, lines] of expected.entries()) {
      const card = page.locator('[data-entry-id="sample-' + index + '"]');
      const visible = await card.locator(".history-card-body > div").allTextContents();
      assert.deepEqual(visible.slice(2), lines);
      await page.evaluate(() => { window.copied = null; });
      await card.locator(".copy-btn").evaluate(button => button.click());
      assert.equal(await page.evaluate(() => window.copied), ["42", ...lines].join("\n"));
      await card.locator(".hcard-replay-btn").first().evaluate(button => button.click());
      assert.equal(await page.locator("#sciError").textContent(), lines.join(" · "));
      assert.equal(await page.locator("#sciExprInput").inputValue(), "39+3");
    }
    assert.deepEqual(await page.evaluate(records), before);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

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
    // An img request starts before the CSS paints the keys. The first
    // Scientific view should fetch just the selected shell and caps.
    await page.waitForFunction(() => performance.getEntriesByType("resource")
      .filter(r => r.name.includes("/materials/")).length >= 2);
    const maps = await page.evaluate(() => performance.getEntriesByType("resource")
      .filter(r => r.name.includes("/materials/"))
      .map(r => r.initiatorType + " " + r.name.split("/").pop()).sort());
    assert.deepEqual(maps, ["img agy-obsidian-caps.webp", "img agy-obsidian-shell.webp"]);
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
    await Promise.all([verifySlowStart(ctx, server.url), verifyNoScripts(browser, server.url)]);
    await verifyWarningRecovery(browser, server.url + "/index.html");
    console.log("Startup recovery OK. Lost module and stylesheet, single retry, one Worker, " +
      labels.size + " recovery languages, keyboard restart and retained draft.");
  } finally {
    await ctx.close();
  }
}

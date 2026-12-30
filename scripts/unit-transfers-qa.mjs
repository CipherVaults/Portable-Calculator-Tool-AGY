// NUM-26 and ROOT-01. Delay actual Worker requests so that Reset, a new
// selection and an explicit history save can all race an old response.
import assert from "node:assert/strict";
import { getLocaleMeta } from "../web/src/i18n.js";

export async function verifyUnitTransfers(browser, server, locales = ["fr", "ar", "ja"]) {
  for (const lang of locales) {
    const mobile = lang !== "fr" && lang !== "en";
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      isMobile: mobile, hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const id = name => page.locator("#" + name);
    const click = name => id(name).evaluate(b => b.click());
    const input = id("unitsValueInput");
    const display = id("unitsResult");
    const amount = value => page.locator('.units-result-num[title="' + value + ' m"]').waitFor();
    const freeze = () => page.evaluate(() => { window.pauseConversion = true; });
    const resume = () => page.evaluate(() => window.resumeConversion());
    const releaseReady = () => page.waitForFunction(() => !!window.resumeConversion);
    const controls = "#copyUnitsBtn,#unitsToStdBtn,#unitsToSciBtn,#unitsToPercentBtn";
    const inactive = () => page.locator(controls).evaluateAll(buttons =>
      buttons.length === 4 && buttons.every(b => b.disabled));
    async function cleared() {
      assert.equal(await input.inputValue(), "");
      assert.equal(await display.locator(".result-value").innerText(), "—");
      assert.equal(await display.getAttribute("aria-busy"), null);
      assert.equal(await page.locator("#unitsAllGrid [data-unit-id]").count(), 0);
      assert(await inactive());
    }
    try {
      await page.addInitScript(() => {
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...args) {
          if (message?.op === "units.convert") {
            window.conversion = JSON.parse(message.req);
            window.conversionCount = (window.conversionCount || 0) + 1;
            if (window.pauseConversion) {
              window.pauseConversion = false;
              window.resumeConversion = () => new Promise(resolve => {
                window.resumeConversion = undefined;
                const done = event => {
                  if (event.data?.id !== message.id) return;
                  this.removeEventListener("message", done);
                  requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
                };
                this.addEventListener("message", done);
                send.call(this, message, ...args);
              });
              return;
            }
          }
          return send.call(this, message, ...args);
        };
      });
      await page.goto(server.url + "/?view=units&lang=" + lang + "&scale=" + (mobile ? 150 : 100));
      await page.waitForSelector("html[data-engine-ready=true]");
      await page.waitForFunction(() => document.getElementById("unitsFromSelect").options.length > 0);
      await id("unitsFromSelect").selectOption("km");
      await id("unitsToSelect").selectOption("m");
      const local = { ar: "١٫٥", ja: "１．５", "zh-Hans": "１．５" }[lang] || "1" + getLocaleMeta(lang).decimal + "5";
      await input.fill(local);
      await amount("1500");
      assert.deepEqual(await page.evaluate(() => window.conversion),
        { category:"length", from:"km", to:"m", value:"1.5", includeAll:true });
      const preset = page.locator('[data-unit-quick="1000"]');
      assert.equal(await preset.textContent(), "1" + getLocaleMeta(lang).group + "000");
      await preset.evaluate(b => b.click());
      await amount("1000000");
      assert.equal(await preset.getAttribute("aria-pressed"), "true");
      await input.fill("+3");
      await click("unitsSignBtn");
      await amount("-3000");
      assert.equal(await input.inputValue(), "-3");
      assert.equal(await preset.getAttribute("aria-pressed"), "false");
      await input.fill("−5");
      await click("unitsSignBtn");
      await amount("5000");

      // Interim IME candidates must never trigger conversions or history writes.
      const before = await page.evaluate(() => window.conversionCount);
      await input.evaluate(node => {
        node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles:true }));
        node.value = "５４";
        node.dispatchEvent(new InputEvent("input", { bubbles:true, isComposing:true }));
        node.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", isComposing:true, bubbles:true }));
      });
      assert(await inactive());
      assert.equal(await page.evaluate(() => window.conversionCount), before);
      await input.evaluate(node => {
        node.dispatchEvent(new CompositionEvent("compositionend", { bubbles:true }));
        node.value = "２";
        node.dispatchEvent(new InputEvent("input", { bubbles:true }));
      });
      await amount("2000");
      assert.equal(await page.evaluate(() => window.conversionCount), before + 1);
      const foot = () => id("resetUnitsBtn").evaluate(node => node.getBoundingClientRect().top);
      const y = await foot();
      await freeze();
      await input.fill("9");
      await releaseReady();
      assert(await inactive());
      assert(await display.evaluate(node => node.inert && node.getAttribute("aria-busy") === "true"));
      assert.equal(await display.locator(".units-result-num").isVisible(), false);
      assert(Math.abs(await foot() - y) <= 1, "A pending conversion moved the Clear button");
      await click("resetUnitsBtn");
      await cleared();
      await resume();
      await cleared();

      // A slow explicit save keeps the submitted input. It must not change
      // the current result, and it must not convert a later draft by mistake.
      await input.fill("4");
      await amount("4000");
      await freeze();
      await click("calcUnitsBtn");
      await releaseReady();
      await input.fill("7");
      await amount("7000");
      await resume();
      await amount("7000");
      await page.locator("#historyList .history-item").filter({ hasText: "km" }).first().waitFor({ state:"attached" });
      const saved = await page.evaluate(async () => {
        const { loadHistoryEntries } = await import("./src/main.js");
        return (await loadHistoryEntries()).entries.filter(e => e.tool === "units" && e.savedBy === "manual");
      });
      assert.deepEqual(saved.map(e => e.inputs), [{ category:"length", from:"km", to:"m", value:"4" }]);

      // The footer clear action and inline Clear must invalidate the same snapshot.
      await freeze();
      await click("calcUnitsBtn");
      await releaseReady();
      await click("clearAllBtn");
      await resume();
      await cleared();
      await freeze();
      await input.fill("8");
      await releaseReady();
      await input.fill("1,2,3");
      assert.equal(await input.getAttribute("aria-invalid"), "true");
      await resume();
      assert.equal(await input.getAttribute("aria-invalid"), "true");
      assert(await inactive());
      await freeze();
      await input.fill("3");
      await releaseReady();
      await id("unitsToSelect").selectOption("cm");
      await page.locator('.units-result-num[title="300000 cm"]').waitFor();
      await resume();
      assert.equal(await display.locator(".units-result-num").getAttribute("title"), "300000 cm");
      await id("unitsToSelect").selectOption("m");
      await amount("3000");
      await freeze();
      await input.fill("11");
      await releaseReady();
      await page.locator('[data-unit-cat="mass"]').evaluate(b => b.click());
      await page.waitForFunction(() => window.conversion?.category === "mass" &&
        !document.getElementById("unitsResult").hasAttribute("aria-busy"));
      const mass = await display.innerText();
      await resume();
      assert.equal(await display.innerText(), mass);
      await page.locator('[data-unit-cat="length"]').evaluate(b => b.click());
      await id("unitsFromSelect").selectOption("km");
      await id("unitsToSelect").selectOption("m");
      await input.fill(local);
      await amount("1500");
      await click("unitsToSciBtn");
      await page.waitForFunction(() => document.getElementById("sciExprInput")?.value === "1500");
      const rows = await page.evaluate(async () => {
        const { loadHistoryEntries } = await import("./src/main.js");
        return (await loadHistoryEntries()).entries.filter(e => e.tool === "units");
      });
      assert.equal(rows.filter(e => e.savedBy === "manual").length, 1);
      assert(!rows.some(e => e.inputs.value === "9" || e.inputs.value === "8"));
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

// Pasting a copied engine value into a dot-grouping locale can multiply
// the next conversion by 1,000. Capture the browser's write without
// accessing the user's clipboard, then put that exact text back in Units.
export async function verifyUnitsClipboard(browser, server, locales = ["en", "de", "ar"]) {
  for (const lang of locales) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    try {
      await page.addInitScript(() => {
        window.unitCopies = [];
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async text => { window.unitCopies.push(text); } },
        });
      });
      await page.goto(server.url + "/?view=units&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      const input = page.locator("#unitsValueInput");
      await page.locator("#unitsFromSelect").selectOption("km");
      await page.locator("#unitsToSelect").selectOption("m");
      const amount = value => page.locator('.units-result-num[title="' + value + ' m"]').waitFor();
      await input.fill("0" + getLocaleMeta(lang).decimal + "001625");
      await amount("1.625");
      await page.locator("#copyUnitsBtn").click();
      const [copied] = await page.evaluate(() => window.unitCopies);
      assert.equal(typeof copied, "string", lang);
      await input.fill(copied);
      await page.waitForFunction(() => document.querySelector(".units-result-num")?.title?.endsWith(" m") &&
        document.querySelector(".units-result-num").title !== "1.625 m");
      const converted = await page.locator(".units-result-num").getAttribute("title");
      assert.equal(converted, "1625 m", lang + " pasted " + copied + " km as " + converted);
      assert.equal(copied, "1.6250");
      await page.locator("#copyUnitsBtn").click();
      assert.deepEqual(await page.evaluate(() => window.unitCopies), ["1.6250", "1625"]);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

// A Standard result can land in a different workspace and language. This
// captures the Standard button’s write without reading the OS clipboard.
export async function verifyStandardClipboard(browser, server) {
  const page = await browser.newPage({ viewport: { width: 414, height: 896 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.standardCopy = text; } },
    }));
    await page.goto(server.url + "/?view=standard&lang=en");
    await page.waitForSelector("html[data-engine-ready=true]");
    for (const key of ["1", "3", "/", "8", "Enter"]) await page.keyboard.press(key);
    await page.waitForFunction(() => document.getElementById("stdDisplay").textContent.trim() === "1.625");
    await page.locator("#stdCopyBtn").click();
    const copied = await page.evaluate(() => window.standardCopy);
    assert.equal(typeof copied, "string");
    await page.goto(server.url + "/?view=units&lang=de");
    await page.waitForSelector("html[data-engine-ready=true]");
    await page.locator("#unitsFromSelect").selectOption("km");
    await page.locator("#unitsToSelect").selectOption("m");
    await page.locator("#unitsValueInput").fill(copied);
    await page.waitForFunction(() => ["1625 m", "1625000 m"].includes(document.querySelector(".units-result-num")?.title));
    assert.equal(await page.locator(".units-result-num").getAttribute("title"), "1625 m");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

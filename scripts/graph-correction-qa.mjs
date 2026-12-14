import assert from "node:assert/strict";

// A grapher correction can start in the LCD or a phone sheet. Keep the
// submitted keyboard spelling and convert native UTF-8 byte ranges only once.
export async function verifyGraphCorrection(browser, server) {
  for (const [lang, width, height, theme] of [
    ["en", 1366, 768, "terminal"], ["ar", 1280, 720, "daylight"],
    ["ja", 375, 667, "retro"], ["zh-Hans", 360, 800, "daylight"], ["ko", 390, 844, "terminal"],
  ]) {
    const touch = width < 600;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: touch, hasTouch: touch });
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const field = key => page.locator("[data-graph-field=" + key + "]");
    const key = name => page.locator("[data-key-id=" + name + "]").evaluate(node => node.click());
    const press = selector => touch ? page.tap(selector) : page.click(selector);
    const draw = async () => {
      await key("exe");
      await page.waitForSelector(".ig-window[data-review]");
      await key("exe");
    };
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=150");
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home");
      await press("#sciHomeGrid [data-app=graph]");
      for (const [name, source, start, selected, replacement, via] of [
        ["y1", "π+１．２．３x", 5, "．", "/", "lcd"],
        ["y1", "x+😊", 2, "😊", "3", "exe"],
        ["y1", "2 1/3", 1, " ", "+", "companion"],
        ["x1", "π+３．．２", 4, "．", "2", "companion"],
      ]) {
        for (let i = 0; i < 5 && !await field("y1").count(); i++) await key("prev");
        const first = await field("y0").inputValue();
        if (name === "x1") {
          await field("type1").evaluate(node => { node.closest("details").open = true; });
          await field("type1").selectOption("parametric");
          await field("y1").fill("sin(t)");
        }
        await field(name).fill(source);
        await draw();
        const edit = ".lcd-content .ig-edit-error";
        await page.waitForSelector(edit);
        assert.ok((await page.locator(edit + " bdi").textContent()).endsWith(name === "x1" ? "x₂(t)" : "Y₂"));
        assert.equal(await page.locator(".lcd-content .ig-error").evaluate(node => getComputedStyle(node).direction),
          lang === "ar" ? "rtl" : "ltr");
        if (via === "companion") {
          if (!await page.locator("#sciRightWorkbench").isVisible()) await press("#phoneCompanionBtn");
          assert.equal(await page.locator(".ig-companion .ig-problem-formula mark").textContent(), selected);
          await press(".ig-companion .ig-edit-error");
          await page.waitForFunction(() => !history.state?.companion);
        } else if (via === "exe") await key("exe");
        else await press(edit);
        await field(name).waitFor({ state: "visible" });
        await page.waitForFunction(name => document.activeElement.dataset.graphField === name, name);
        const actual = await field(name).evaluate(node => {
          const rect = node.getBoundingClientRect();
          const screen = document.querySelector("#sciLcdViewport").getBoundingClientRect();
          return [node.value, node.selectionStart, node.selectionEnd, node.getAttribute("aria-invalid"),
            !!document.getElementById(node.getAttribute("aria-errormessage"))?.textContent,
            rect.top >= screen.top - 1 && rect.bottom <= screen.bottom + 1];
        });
        assert.deepEqual(actual, [source, start, start + selected.length, "true", true, true], lang);
        await page.keyboard.insertText(replacement);
        assert.equal(await field(name).inputValue(), source.slice(0, start) + replacement + source.slice(start + selected.length));
        assert.equal(await field("y0").inputValue(), first);
        assert.equal(await page.locator("#ig-field-error, [data-graph-field][aria-invalid]").count(), 0);
        await draw();
        await page.waitForSelector(".lcd-content .ig-canvas");
        await page.waitForSelector(".ig-companion tbody tr", { state: "attached" });
        assert.equal(await page.locator(".ig-edit-error").count(), 0);
      }
      assert.deepEqual(faults, []);
    } finally {
      await page.close();
    }
  }
  console.log("Graph correction OK. Five languages at 150%, LCD, EXE, companion return, full-width, UTF-8 and parametric x(t).");
}

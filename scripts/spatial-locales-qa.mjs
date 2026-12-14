import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const comma = new Set(["de", "es", "fr", "it", "pt-BR", "tr", "ru"]);
export async function verifySpatialNumbers(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1330, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const pane = page.locator("#sciWbSolverPane");
  const lcd = page.locator("#sciLcdViewport");
  const field = (key, scope = pane) => scope.locator('[data-g3-field="' + key + '"]');
  const change = async lang => {
    await page.evaluate(name => {
      const select = document.getElementById("settingsLangSelect");
      select.value = name;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }, lang);
    await page.waitForFunction(name => document.documentElement.lang === name, lang);
  };
  const tab = async name => {
    await pane.locator('[data-g3-tab="' + name + '"]').click();
    await pane.locator('[data-g3-mode="' + name + '"]').waitFor();
  };
  const draw = async () => {
    await pane.locator("[data-g3-action=draw]").click();
    await pane.locator('[data-g3-mode="graph"]').waitFor();
  };
  const section = (id, scope = pane) =>
    scope.locator('[data-g3-section="0"] [data-g3-result="' + id + '"]');
  const open = async lang => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  try {
    await open("de");
    await preferLastApp(page);
    await page.locator("[data-key-id=home]").click();
    await page.locator("#sciHomeGrid [data-app=graph3d]").click();
    await pane.locator(".g3-legend [data-g3-slot]").first().waitFor();
    await field("kind").selectOption("sphere");
    for (const lang of Object.keys(I18N_CATALOGS)) {
      const target = comma.has(lang) ? "ja" : "de";
      const decimal = raw => comma.has(lang) ? raw.replaceAll(".", ",") : raw;
      await change(lang);
      await field("center").fill(lang === "ja" ? "０．５、－０．２５、０" :
        lang === "ar" ? "٠٫٥، −٠٫٢٥، ٠" : decimal("0.5; -0.25; 0"));
      const value = field("radius");
      await value.fill(decimal("1.234"));
      await value.evaluate(input => input.setSelectionRange(1, 3, "backward"));
      await change(target);
      const radius = target === "de" ? "1,234" : "1.234";
      assert.deepEqual(await value.evaluate(input =>
        [input === document.activeElement, input.selectionStart, input.selectionEnd, input.selectionDirection]),
      [true, 1, 3, "backward"], lang + " focused radius");
      assert.equal(await value.inputValue(), radius, lang);
      assert.equal(await field("radius", lcd).inputValue(), radius, lang + " LCD");
      assert(await pane.locator(".g3-pending").isVisible());
      assert.equal(await pane.locator(".g3-pending").textContent(), I18N_CATALOGS[target]["g3.previousScene"]);
      await draw();
      assert(!(await pane.locator(".g3-pending").isVisible()));
      await tab("slice");
      for (const host of [pane, lcd]) {
        assert.equal(await section("kind", host).textContent(), I18N_CATALOGS[target]["g3.circle"]);
        assert.equal(await section("radius", host).textContent(), radius, lang + " computed radius");
        assert.equal(await host.locator('[data-g3-section="0"] small').textContent(),
          I18N_CATALOGS[target]["g3.analyticNote"]);
        const center = await section("center", host).textContent();
        assert(center.includes(target === "de" ? "0,5; -0,25" : "0.5, -0.25"), lang + " " + center);
      }
      await change(lang);
      assert.equal(await section("radius").textContent(), decimal("1.234"));
      await tab("objects");
    }
    await change("de");
    await field("center").fill("1,234; -0,5; ");
    await change("ja");
    assert.equal(await field("center").inputValue(), "1.234; -0.5; ");
    await field("center").press("End");
    await field("center").press("0");
    await draw();
    await tab("slice");
    assert.equal(await section("center").textContent(), "(1.234, -0.5)");
    await tab("objects");
    await change("en");
    const angle = async name => {
      await page.locator("[data-key-id=settings]").click();
      const menu = page.locator("#sciLcdMenu");
      await menu.getByRole("button", { name: /angle unit/i }).click();
      await menu.getByRole("button", { name, exact: true }).click();
    };
    await field("slot").selectOption("1");
    await field("kind").selectOption("none");
    await field("slot").selectOption("0");
    // The initial examples must cover a full torus and two helical turns.
    // An already edited domain belongs to the learner.
    for (const [name, turn] of [["DEG", 360], ["RAD", 2 * Math.PI], ["GRAD", 400]]) {
      if (name !== "DEG") await angle(name);
      await field("kind").selectOption("parametric");
      for (const key of ["sRange", "tRange"]) {
        assert.deepEqual((await field(key).inputValue()).split(/[,;]/).map(Number), [0, turn]);
      }
      await draw();
      await tab("objects");
      await field("kind").selectOption("curve");
      assert.deepEqual((await field("sRange").inputValue()).split(/[,;]/).map(Number), [0, turn * 2]);
      await draw();
      await tab("objects");
    }
    await field("sRange").fill("0; 5.75");
    await angle("DEG");
    assert.equal(await field("sRange").inputValue(), "0; 5.75");
    await field("kind").selectOption("explicit");
    await field("z").fill("sin(x)*cos(y)");
    await draw();
    await pane.locator("[data-g3-action=trace]").click();
    for (const [key, value] of [["s", "2"], ["t", "-1"]]) {
      await field(key).fill(value);
      await field(key).press("Tab");
    }
    // Changing the unit must recompute an open trace, without another Draw.
    for (const [name, scale] of [["DEG", Math.PI / 180], ["RAD", 1], ["GRAD", Math.PI / 200]]) {
      if (name !== "DEG") await angle(name);
      const z = Math.sin(2 * scale) * Math.cos(-scale);
      await page.waitForFunction(expected => {
        const output = document.querySelector("#sciWbSolverPane [data-g3-result=point]");
        return output && output.textContent === expected;
      }, "(2, -1, " + Number(z.toPrecision(9)) + ")");
    }
    await tab("objects");
    await field("z").fill("sin(");
    await angle("DEG");
    await pane.locator(".g3-pending").waitFor();
    assert.equal(await field("z").inputValue(), "sin(");
    await page.waitForFunction(() => {
      const fields = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.forms?.graph3d?.fields;
      return fields?.["o0-z"] === "sin(" && JSON.parse(fields.drawn0).z === "sin(x)*cos(y)";
    });
    await field("kind").selectOption("sphere");
    await change("de");
    await field("center").fill("0,0,0");
    await field("radius").fill("2,345");
    await draw();
    await tab("objects");
    await field("radius").fill("1,");
    await page.waitForFunction(() => {
      const fields = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.forms?.graph3d?.fields;
      return fields?.["o0-radius"] === "1," && JSON.parse(fields.drawn0).radius === "2.345";
    });
    await open("zh-Hans");
    await field("radius").waitFor();
    assert.equal(await field("radius").inputValue(), "1.");
    await field("radius").press("End");
    await field("radius").press("6");
    assert.equal(await field("radius").inputValue(), "1.6");
    await pane.locator(".g3-legend [data-g3-slot]").first().waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("3D Graph OK. Twelve languages, focus, decimal and full-width vectors, cross-sections, saved drafts, angular templates and live trace units.");
}

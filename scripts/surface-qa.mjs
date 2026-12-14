// Check the cascaded browser colors, including the old desktop skin. A
// valid palette alone cannot catch a text-field rule overriding a switch.
import assert from "node:assert/strict";

function measureSurfaces({ reader, rtl, high }) {
  const issues = [];
  const root = document.documentElement;
  const pick = s => document.querySelector(s);
  const css = n => getComputedStyle(n);
  const token = name => css(root).getPropertyValue("--" + name).trim();
  const numbers = text => text.startsWith("#")
    ? text.slice(1).match(/../g).map(n => parseInt(n, 16))
    : text.match(/\d+/g).slice(0, 3).map(Number);
  const luminance = color => numbers(color).map(v => v / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
  let textChecks = 0, controls = 0;
  const check = (name, ink, fill, min = high ? 7 : 4.5) => {
    const a = luminance(ink), b = luminance(fill);
    const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    if (!(ratio >= min)) issues.push([name, ink, fill, ratio.toFixed(2), min]);
    if (min === 3) controls++; else textChecks++;
  };
  const pair = (ink, paper = ink) => check(ink, css(pick(ink)).color, css(pick(paper)).backgroundColor);
  const boxes = selectors => {
    for (const el of document.querySelectorAll(selectors)) {
      const box = el.getBoundingClientRect();
      if (box.width && (box.height < 43.9 || box.width < 43.9 ||
        el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1))
        issues.push([el.id || el.textContent.trim().slice(0, 32), box.width, box.height, el.scrollWidth, el.scrollHeight]);
    }
  };
  if (reader) {
    pair(".reader-articles article");
    pair(".reader-articles article.reading h2", ".reader-articles article.reading");
    pair(".reader-articles h2 small", ".reader-articles article");
    pair(".reader-heading h1", ".reader-header");
    pair(".reader-heading .reader-product span", ".reader-header");
    pair(".pct-reader nav a.reading");
    pair(".pct-reader nav a.reading small", ".pct-reader nav a.reading");
    pair(".pct-reader nav a:not(.reading) small", ".reader-rail");
    pair(".reader-articles kbd");
    pair(".reader-actions button");
    check("reader pressed", token("reader-selected-ink"), token("reader-selection"));
    check("chapter edge", token("reader-rail-active"), token("reader-halo"), 3);
    if (root.dataset.theme === "terminal") {
      const chart = pick(".reader-graph svg");
      const plot = css(chart).backgroundColor;
      check("manual curve", css(chart.querySelector(".curve")).stroke, plot, 3);
      check("manual axes", css(chart.querySelector(".axes")).stroke, plot, 3);
      pair(".reader-articles article.reading h2 small", ".reader-articles article.reading");
      pair(".reader-articles article:not(.reading) h2 small", ".reader-articles article:not(.reading)");
      if (css(pick(".reader-articles article")).backgroundImage !== "none") issues.push("textured paper");
      if (matchMedia("(forced-colors: none) and (prefers-contrast: no-preference)").matches &&
          !css(pick(".reader-header")).backgroundImage.includes("data:image/png")) issues.push("missing shell");
    }
    if (root.scrollWidth > root.clientWidth + 1) issues.push("reader overflow");
  } else {
    pair(".settings-category h2", ".settings-shell");
    pair(".settings-rail button");
    pair(".focus-card-btn.active .focus-card-title", ".focus-card-btn.active");
    pair(".focus-card-btn.active .focus-card-desc", ".focus-card-btn.active");
    pair(".focus-card-btn:not(.active) .focus-card-desc", ".focus-card-btn:not(.active)");
    pair(".visible-tool-pill");
    pair("#settingsDockModeToggle .mode-btn.active");
    pair("#settingsThemeToggle .mode-btn.active");
    pair("#closeSettingsBtn");
    check("positive value", token("chip-pos-fg"), token("chip-pos-bg"));
    for (const role of ["key3d-num", "key3d-op", "key3d-eq", "key3d-alt", "bit-on", "bit-off"]) {
      const stops = token(role + "-grad").match(/#[\da-f]{6}\b/gi);
      for (const stop of stops) check(role, token(role + "-fg"), stop);
    }
    for (const [id, on] of [["#visToolProgrammer", false], ["#visToolStandard", true]]) {
      const el = pick(id), s = css(el), knob = getComputedStyle(el, "::after");
      const want = token(on ? "switch-track-on" : "switch-track-off");
      const mid = parseFloat(knob.left) + parseFloat(knob.width) / 2;
      if (el.checked !== on || (mid > el.clientWidth / 2) !== (on !== rtl) ||
          numbers(s.backgroundColor).join() !== numbers(want).join()) issues.push([id, s.backgroundColor, want, mid]);
      check(id, knob.backgroundColor, s.backgroundColor, 3);
      check(id + " edge", s.borderColor, css(el.parentElement).backgroundColor, 3);
    }
    boxes(".visible-tool-pill, .settings-category .mode-btn, .contrast-card, .settings-rail button");
    const pane = pick(".settings-shell");
    if (pane.scrollWidth > pane.clientWidth + 1) issues.push("dialog overflow");
    const opts = [...document.querySelectorAll("#settingsDockModeToggle button")].map(el => el.getBoundingClientRect());
    if (Math.max(...opts.map(el => el.width)) - Math.min(...opts.map(el => el.width)) > 1 ||
        new Set(opts.map(el => el.top)).size === 2) issues.push("uneven dock buttons");
  }
  return { issues, textChecks, controls };
}

export async function verifySurfaces(browser, url) {
  const page = await browser.newPage({ hasTouch: true, reducedMotion: "reduce" });
  let views = 0, text = 0, controls = 0;
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  const measure = async (reader, lang, theme, contrast, scale) => {
    const where = [reader ? "Manual" : "Settings", lang, theme, contrast, scale];
    await page.locator('html[lang="' + lang + '"][data-theme="' + theme + '"][data-contrast="' +
      contrast + '"][data-scale="' + scale + '"]').waitFor({ state: "attached" });
    // Let layout and any already-running, finite CSS transitions settle.
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished));
    });
    const sample = await page.evaluate(measureSurfaces, { reader, rtl: lang === "ar", high: contrast === "more" });
    assert.deepEqual(sample.issues, [], JSON.stringify([where, sample.issues]));
    text += sample.textChecks;
    controls += sample.controls;
    views++;
  };
  const click = selector => page.locator(selector).evaluate(n => n.click());
  try {
    await page.goto(url + "/?view=standard");
    await page.locator('html[data-engine-ready="true"]').waitFor();
    await page.locator("#settingsBtn").click();
    await page.locator("[data-focus-choice=casual]").click();
    const locales = ["de", "ja", "zh-Hans", "ko", "ar", "fr", "it", "es", "pt-BR", "ru", "tr", "en"];
    for (const lang of locales) {
      await page.locator("#settingsLangSelect").selectOption(lang);
      await page.locator('html[lang="' + lang + '"]').waitFor();
      for (const [width, height, scale] of [[390, 844, "100"], [390, 844, "150"], [1280, 800, "150"]]) {
        await page.setViewportSize({ width, height });
        await click('[data-scale-choice="' + scale + '"]');
        for (const theme of ["terminal", "daylight", "retro"]) {
          await click("[data-theme-choice=" + theme + "]");
          for (const contrast of ["normal", "more"]) {
            await click("[data-contrast-choice=" + (contrast === "more" ? "high" : contrast) + "]");
            await measure(false, lang, theme, contrast, scale);
          }
        }
      }
    }
    await page.emulateMedia({ forcedColors: "active" });
    for (const theme of ["terminal", "daylight", "retro"]) {
      await click("[data-theme-choice=" + theme + "]");
      await page.locator('html[data-theme="' + theme + '"]').waitFor();
      assert.deepEqual(await page.locator("#visToolProgrammer").evaluate(n => [
        getComputedStyle(n).appearance, getComputedStyle(n, "::after").content
      ]), ["auto", "none"]);
    }
    await page.emulateMedia({ forcedColors: "none" });
    for (const lang of locales) {
      const width = ["en", "de", "es", "fr"].includes(lang) ? 1440 : 390;
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ["terminal", "daylight", "retro"]) {
        for (const contrast of ["normal", "more"]) {
          const args = new URLSearchParams({ lang, theme, contrast, scale: "150" });
          await page.goto(url + "/manual/index.html?" + args);
          await page.locator(".reader-articles article.reading").waitFor();
          await measure(true, lang, theme, contrast, "150");
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log("Surface checks OK.", views, "views,", text, "text pairs,", controls, "control pairs and three forced color checks.");
  } finally {
    await page.close();
  }
}

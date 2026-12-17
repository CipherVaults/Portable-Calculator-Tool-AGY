// Exercise the packaged artwork and manifest the browser actually selected.
// An installed shortcut is owned by the platform and may require consent.
import assert from "node:assert/strict";

export async function verifyLauncherIcons(browser, server) {
  const standalone = new URL("../target/web-single/portable-calculator-tool.html", import.meta.url).href;
  for (const file of [false, true]) {
    const context = await browser.newContext({ colorScheme:"dark", offline:file });
    const page = await context.newPage();
    const errors = [];
    context.on("page", p => p.on("pageerror", error => errors.push(error.message)));
    page.on("pageerror", error => errors.push(error.message));
    const click = selector => page.locator(selector).click();
    const select = async (type, value) => {
      const selector = "[data-" + type + "-choice=" + value + "]";
      await click(selector);
      await page.waitForSelector(selector + "[aria-pressed=true]");
    };
    const ready = p => p.waitForSelector("html[data-engine-ready=true]");
    const check = async (p, theme, icon) => {
      await p.waitForSelector("html[data-theme=" + theme + "][data-launcher=" + icon + "]");
      const state = await p.evaluate(async ({theme, icon}) => {
        const links = [...document.querySelectorAll("link[data-launcher]")];
        const icons = links.filter(node => node.rel !== "manifest");
        const logo = document.getElementById("appThemeIcon");
        const matches = icons.every(node => node.getAttribute("href") === node.dataset[icon]);
        const source = icon === "obsidian" ? "terminal" : icon;
        if (location.protocol === "file:") {
          return matches && icons.length === 1 && links.length === 1 &&
            icons[0].href === logo.dataset[source] && icons[0].href.startsWith("data:image/svg+xml;");
        }
        const pages = links.filter(node => node.rel === "manifest");
        if (!matches || icons.length !== 3 || pages.length !== 1) return false;
        const manifest = await (await caches.match(pages[0].href)).json();
        const apple = icons.find(node => node.rel === "apple-touch-icon");
        const touch = new Image();
        touch.src = apple.href;
        await touch.decode();
        const color = document.querySelector('meta[name="theme-color"]').content;
        const sizes = await Promise.all(manifest.icons.map(async entry => {
          const img = new Image();
          img.src = entry.src;
          await img.decode();
          return entry.src.startsWith("./icons/" + icon + "/") &&
            entry.sizes === img.naturalWidth + "x" + img.naturalHeight ? entry.purpose + entry.sizes : "";
        }));
        return logo.getAttribute("src") === logo.dataset[theme] &&
          !("id" in manifest) && manifest.start_url === "./index.html" && manifest.scope === "./" &&
          new URL(manifest.start_url, pages[0].href).href === new URL("./index.html", location.href).href &&
          apple?.sizes.value === "180x180" && touch.naturalWidth === 180 && touch.naturalHeight === 180 &&
          manifest.theme_color === color && manifest.background_color === color &&
          sizes.join(" ") === "any192x192 any512x512 maskable192x192 maskable512x512";
      }, { theme, icon });
      assert.equal(state, true, [file ? "single" : "PWA", theme, icon].join(" "));
    };
    try {
      const address = file ? standalone : server.url + "/";
      await page.goto(address + "?view=standard");
      await ready(page);
      if (!file) {
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await context.setOffline(true);
      }
      const other = !file && await context.newPage();
      if (other) {
        await other.goto(address);
        await ready(other);
      }
      await click("#settingsBtn");
      assert.equal(await page.locator("[data-launcher-choice=auto]").getAttribute("aria-pressed"), "true");
      for (const theme of ["terminal", "daylight", "retro"]) {
        await select("theme", theme);
        await check(page, theme, theme === "terminal" ? "obsidian" : theme);
        for (const icon of ["retro", "daylight", "obsidian"]) {
          await select("launcher", icon);
          await check(page, theme, icon);
          if (other) await check(other, theme, icon);
        }
        await select("launcher", "auto");
      }
      await select("theme", "daylight");
      await select("launcher", "retro");
      await page.reload();
      await ready(page);
      await check(page, "daylight", "retro");
      const reader = other || page;
      if (other) await reader.goto(address + "manual/index.html");
      else await click("#manualTopBtn");
      await reader.locator(".reader-live [data-theme-select]").selectOption("terminal");
      const readerState = await reader.evaluate(async embedded => {
        const mark = document.querySelector(".reader-live .reader-mark");
        await mark.decode();
        const icons = document.querySelector(".pct-reader").dataset;
        const link = document.querySelector('link[rel="icon"]');
        return mark.getAttribute("src") === icons.terminal &&
          link.href === (embedded ? link.dataset.retro : icons.retro);
      }, file);
      assert.equal(readerState, true);
      if (file) {
        await click(".reader-live [data-return]");
        await check(page, "daylight", "retro");
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log("Launcher icons OK. Nine offline splash and mark combinations, other tabs, reload, manual and standalone.");
}

// Keep the shell and About on the resolved app theme, even if the
// Scientific enclosure follows a different finish. Exercise the built files.
import assert from "node:assert/strict";

export async function verifyThemeLogos(browser, url) {
  const standalone = new URL("../target/web-single/portable-calculator-tool.html", import.meta.url).href;
  for (const address of [url + "/", standalone]) {
    const page = await browser.newPage({ colorScheme: "dark", offline: address === standalone });
    const faults = [];
    page.on("pageerror", e => faults.push(e.message));
    try {
      await page.goto(address + "?view=standard");
      await page.waitForSelector("html[data-engine-ready=true]");
      const check = async theme => {
        await page.waitForFunction(name => document.documentElement.dataset.theme === name, theme);
        const report = await page.evaluate(async name => {
          const matches = [];
          for (const id of ["appThemeIcon", "aboutThemeIcon"]) {
            const icon = document.getElementById(id);
            await icon.decode();
            matches.push(icon.getAttribute("src") === icon.dataset[name] &&
              icon.naturalWidth === 1024 && icon.naturalHeight === 1024 && !icon.draggable && icon.alt === "");
          }
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 128;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(document.getElementById("appThemeIcon"), 0, 0, 128, 128);
          const sample = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
          const [r, g, b, a] = sample(36, 80);
          return { matches, solid: a === 255, transparent: sample(0, 0)[3] === 0,
            pigment: r > g && g > b ? "gold" : b > r && b > g ? "blue" : "other",
            corner: sample(9, 9)[3] === 255 };
        }, theme);
        assert.deepEqual(report, { matches:[true, true], solid:true, transparent:true,
          pigment:theme === "terminal" ? "gold" : "blue", corner:theme === "retro" }, theme);
      };
      await check("terminal");
      await page.locator("#settingsBtn").click();
      const select = value => page.locator("[data-theme-choice=" + value + "]").click();
      for (const theme of ["daylight", "retro", "terminal"]) {
        await select(theme);
        await check(theme);
      }
      await page.locator("[data-sci-finish-choice=retro]").click();
      await page.waitForSelector("html[data-sci-finish=retro]");
      await check("terminal");
      await select("system");
      await page.waitForSelector("html[data-theme-pref=system]");
      await page.emulateMedia({ colorScheme:"light" });
      await check("daylight");
      await page.emulateMedia({ colorScheme:"dark" });
      await check("terminal");
      await select("retro");
      await page.waitForSelector("html[data-theme=retro]");
      await page.reload();
      await page.waitForSelector("html[data-engine-ready=true]");
      await check("retro");
      assert.deepEqual(faults, []);
    } finally {
      await page.close();
    }
  }
  console.log("Theme marks OK. Main and About, web and standalone, independent finish, system changes and reload.");
}

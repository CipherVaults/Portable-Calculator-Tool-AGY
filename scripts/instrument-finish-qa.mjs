// These are design references, independent of the app theme. Do not
// regenerate expected values from CSS when changing the surrounding app.
import assert from "node:assert/strict";

const materials = {
  base: ["#292e31", "#e5dfd2", "#c6cdd1"],
  graphite: ["#363d40", "#363d40", "#243e62"],
  ok: ["#363d40", "#363d40", "#184888"],
  shift: ["#65d0b4", "#65d0b4", "#98cbf5"],
  alpha: ["#f0b271", "#f0b271", "#f0b271"],
  cap: ["#e9e6e0", "#efece3", "#e9ebee"],
  exe: ["#e9e6e0", "#efece3", "#98cbf5"],
  off: ["#65d0b4", "#65d0b4", "#65d0b4"],
  glass: ["#101619", "#101619", "#101619"],
};
const finishes = ["obsidian", "daylight", "retro"];

async function paintedInstrument() {
  const el = document.getElementById("card-scientific");
  const data = getComputedStyle(el);
  const entry = getComputedStyle(document.getElementById("sciExprInput"));
  const token = name => data.getPropertyValue("--face-" + name).trim();
  const sheet = getComputedStyle(el.querySelector('[data-key-id="7"] .instrument-cap')).backgroundImage;
  const plate = getComputedStyle(el, "::before").backgroundImage;
  const parts = await Promise.all([plate, sheet].map(async layer => {
    const im = new Image();
    im.src = layer.match(/url\("([^"]+)"\)/)?.[1] || "";
    await im.decode();
    return [im.naturalWidth, im.naturalHeight];
  }));
  const map = [...el.querySelectorAll(".instrument-key")].map(button => {
    const cap = button.querySelector(".instrument-cap");
    const style = getComputedStyle(cap);
    const id = button.dataset.keyId;
    const row = Number(button.dataset.row), col = Number(button.dataset.column);
    const point = style.backgroundPosition.split(" ").map(parseFloat);
    const ink = key => {
      const legend = button.querySelector(key);
      return legend ? getComputedStyle(legend).color : null;
    };
    return [id, style.color, style.backgroundColor, ink(".instrument-alpha"), ink(".instrument-secondary"),
      id.startsWith("page-") ? style.backgroundColor === "rgba(0, 0, 0, 0)"
        : style.backgroundImage === sheet && point[0] === col * 20 && point[1] === row * 12.5];
  });
  const rocker = getComputedStyle(el.querySelector(".instrument-rocker"), "::before");
  return {
    parts, map, field: [entry.boxShadow, entry.color, entry.backgroundColor],
    rocker: rocker.backgroundImage === sheet && rocker.backgroundSize === "600% 450%",
    colors: ["base","graphite","ok","shift","alpha","cap","exe","off","glass"].map(token), sheet: sheet.slice(-45), plate: plate.slice(-45) };
}

export async function verifyInstrumentFinish(browser, server, capture) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 890 } });
  try {
    const page = await context.newPage(), faults = [];
    page.on("pageerror", e => faults.push(e.message));
    await page.goto(server.url + "/?view=scientific");
    await page.locator('html[data-engine-ready="true"][data-sci-finish=obsidian]').waitFor();
    const open = async () => {
      await page.locator("#settingsBtn").click();
      await page.locator("[data-settings-target=scientific]").click();
    };
    const target = page.locator("#card-scientific");
    const launch = page.locator("#sciHomeGrid [data-app=calculate]");
    if (await launch.isVisible()) await launch.click();
    await page.locator("#sciExprInput").fill("6*7");
    await page.locator("[data-key-id=exe]").click();
    await page.waitForFunction(() => document.getElementById("sciDisplay").textContent === "42");
    for (const [i, finish] of finishes.entries()) {
      await open();
      await page.locator('[data-sci-finish-choice="' + finish + '"]').click();
      await page.waitForFunction(f => localStorage.getItem("pcalc:v1:sciFinish") === "pin-" + f, finish);
      await page.keyboard.press("Escape");
      let reference;
      for (const theme of ["terminal", "daylight", "retro"]) {
        await open();
        await page.locator("[data-settings-target=appearance]").click();
        await page.locator('[data-theme-choice="' + theme + '"]').click();
        await page.locator('html[data-theme="' + theme + '"][data-sci-finish="' + finish + '"]').waitFor();
        await page.keyboard.press("Escape");
        await page.locator("#settingsModal").waitFor({ state: "hidden" });
        const view = await page.evaluate(paintedInstrument);
        assert.deepEqual(view.colors, Object.values(materials).map(row => row[i]), finish);
        assert.equal(view.map.length, 50);
        assert(view.rocker, "One moving rocker must serve the two arrow keys");
        assert.deepEqual(view.map.filter(row => !row.at(-1)), [], finish + " wrong key positions");
        assert.deepEqual(view.parts, [[920, 1960], [864, 1296]]);
        assert(view.sheet.includes("agy-" + finish + "-caps.webp"));
        assert(view.plate.includes("agy-" + finish + "-shell.webp"));
        if (reference) assert.deepEqual(view, reference, theme + " changed " + finish);
        else reference = view;
        assert.equal(await page.locator("#sciDisplay").textContent(), "42");
        if (capture) await capture(page, target, theme, finish, view);
      }
    }
    await page.reload();
    await page.locator('html[data-engine-ready="true"][data-sci-finish=retro]').waitFor();
    assert.deepEqual(faults, []);
    console.log("Instrument finish OK. Three physical palettes, nine workspace pairings, 50 targets, six decoded maps and a retained answer.");
  } finally { await context.close(); }
}

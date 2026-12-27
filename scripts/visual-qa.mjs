#!/usr/bin/env node
// Captures visual QA screenshots into the optional output directory or target/visual-qa/ using local Chrome/Edge CDP
// against served target/web/, verifying zero console/page errors, zero horizontal overflow,
// Countdown mini calendar above the fold at 1280x800, Standard/Scientific views, browser Mini fallback,
// tool-scoped History + Notes, Shortcuts Modal, and phone responsive views.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "./serve-web.mjs";
import { launchCdpBrowser } from "./browser-boot.mjs";
import { verifyInstrumentGraph } from "./instrument-graph-qa.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_WEB = join(ROOT, "target", "web");
const OUT_QA = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, "target", "visual-qa");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function saveShot(page, name, verifyImage) {
  assert(!page.getErrors().length, `${name}: ${page.getErrors().join("\n")}`);
  const b64 = await page.screenshotBase64();
  if (verifyImage) await verifyImage(b64);
  const outPath = join(OUT_QA, name);
  writeFileSync(outPath, Buffer.from(b64, "base64"));
  console.log(`Captured ${name}`);
  return outPath;
}

async function captureBrowserMiniFallback(browser, url) {
  const page = await browser.newPage();
  const name = "phone-mini-redirect-scientific-de-390x600.png";
  const catalog = JSON.parse(readFileSync(join(ROOT, "web", "i18n", "de.json"), "utf8"));
  try {
    await page.setViewport({ width: 390, height: 600, mobile: true, deviceScaleFactor: 1 });
    await page.goto(`${url}/index.html?mini=1&slot=49&hist=1&view=standard&lang=de`);
    await page.waitFor('document.documentElement.dataset.engineReady === "true"');
    const state = await page.evaluate(`(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const root = document.documentElement;
      const { host, layout, surface, activeTool } = root.dataset;
      const notice = document.getElementById("miniLaunchStatus");
      const onScreen = el => {
        const r = el.getBoundingClientRect();
        return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
      };
      return {
        host, layout, surface, activeTool, lang: root.lang, params: Object.fromEntries(new URL(location.href).searchParams),
        viewport: [innerWidth, innerHeight], overflow: root.scrollWidth > innerWidth,
        lcd: onScreen(document.getElementById("sciLcd")),
        notice: onScreen(notice) && notice.dataset.i18n === "platform.miniRoute" && notice.innerText.trim(),
        native: document.body.classList.contains("is-mini-mode") ||
          !!document.querySelector("#miniPopoutBtn, #miniHeaderBar, #miniModePreference, #desktopAppKeyBox, #winCaptions"),
        slotStorage: Object.keys(localStorage).some(key => key.startsWith("pcalc:instrument:mini"))
      };
    })()`);
    assert(state.host === "browser_pwa" && state.layout === "phone" && state.surface === "main" &&
      state.activeTool === "scientific" && state.lcd && !state.native && !state.slotStorage &&
      state.lang === "de" && state.notice === catalog["platform.miniRoute"] &&
      state.params.view === "scientific" && state.params.lang === "de" &&
      ["mini", "slot", "hist"].every(key => !(key in state.params)) &&
      state.viewport[0] === 390 && state.viewport[1] === 600 && !state.overflow,
      `${name}: unexpected browser fallback ${JSON.stringify(state)}`);
    // Decode the actual capture locally so a blank compositor frame cannot pass the DOM checks.
    return await saveShot(page, name, async b64 => {
      const valid = await page.evaluate(`(async () => {
        const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        if (image.width !== 390 || image.height !== 600) return false;
        const ctx = new OffscreenCanvas(390, 600).getContext("2d");
        ctx.drawImage(image, 0, 0);
        const pixels = new Uint32Array(ctx.getImageData(0, 0, 390, 600).data.buffer);
        return new Set(pixels).size >= 8;
      })()`);
      assert(valid, `${name}: blank or incorrectly sized screenshot`);
    });
  } finally {
    await page.close();
  }
}

async function click(page, selector) {
  await page.evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    if (!button?.getClientRects().length || button.disabled) throw new Error("Unavailable " + ${JSON.stringify(selector)});
    button.click();
  })()`);
}

function key(page, id) {
  return click(page, `[data-key-id="${id}"]`);
}

async function openApp(page, id) {
  await key(page, "home");
  await click(page, `#sciHomeGrid [data-app="${id}"]`);
}

async function checkLocalizedViews(page, url) {
  const locales = ["en", "ar", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "tr", "zh-Hans"];
  for (const lang of locales) {
    const catalog = JSON.parse(readFileSync(join(ROOT, "web", "i18n", lang + ".json"), "utf8"));
    for (const theme of ["terminal", "daylight", "retro"]) {
      await page.goto(`${url}/index.html?theme=${theme}&lang=${lang}&digits=arabic-indic&view=date`);
      await page.waitFor('document.documentElement.dataset.engineReady === "true" && cdCalWeekdays.children.length === 7');
      const wrong = await page.evaluate(`(async () => {
        const root = document.documentElement;
        if (root.lang !== ${JSON.stringify(lang)} || root.dataset.theme !== ${JSON.stringify(theme)}) return "launch";
        if (![...cdCalWeekdays.children].every(el => ${JSON.stringify(catalog["cal.shortWeekdays"].split("|"))}.includes(el.textContent))) return "weekdays";
        const details = document.querySelector("#card-countdown details.date-working");
        details.querySelector("summary").click();
        if (!details.open || !cdTrace.checkVisibility()) return "show working";
        details.querySelector("summary").click();
        if (details.open || cdTrace.checkVisibility()) return "hide working";
        for (const id of ["Standard", "Scientific", "Programmer", "Units", "Date", "Percent"]) {
          const tab = document.getElementById("tab" + id + "Btn");
          if (!tab.getClientRects().length) sciPhoneWorkspaces.click();
          if (!tab.getClientRects().length) return "hidden tab " + id;
          tab.click();
          await new Promise(requestAnimationFrame);
          if (!document.getElementById("tool-" + id.toLowerCase()).getBoundingClientRect().height || root.scrollWidth > innerWidth) return id;
        }
        aboutBtn.click();
        if (aboutModal.classList.contains("hidden") || aboutEngines.children.length !== 6 ||
            !aboutVersionPill.textContent.includes("WASM") || aboutRepository.textContent !== ${JSON.stringify(catalog["modal.about.repository"])}) return "About";
        closeAboutBtn.click();
        return "";
      })()`);
      assert(!wrong, `${lang}/${theme}: ${wrong}`);
    }
  }
  console.log("visual-qa: 216 phone mode/locale/theme combinations, calendar headings, Countdown disclosure and localized About checked.");
}

async function main() {
  assert(existsSync(join(OUT_WEB, "index.html")), "Missing target/web/index.html — run build-web.mjs first");
  mkdirSync(OUT_QA, { recursive: true });

  const server = await startStaticServer({ dir: OUT_WEB, port: 0 });
  const browser = await launchCdpBrowser();
  const captured = [];

  try {
    const page = await browser.newPage();

    // 1. desktop-date-countdown-1280x800.png (notebook rail + From->Target + mini calendar above fold)
    await page.setViewport({ width: 1280, height: 800, mobile: false, deviceScaleFactor: 1 });
    await page.goto(`${server.url}/index.html`);
    await page.waitFor(`document.documentElement.dataset.engineReady === "true"`);
    await page.evaluate(`(() => {
      document.getElementById("tabDateBtn").click();
      const lbl = document.getElementById("cdLabel");
      const tgt = document.getElementById("cdTarget");
      const tm = document.getElementById("cdTime");
      const mk = document.getElementById("cdMarkSelect");
      lbl.value = "Year-end milestone";
      tgt.value = "2026-12-28";
      tm.value = "18:00";
      mk.value = "milestone";
      mk.dispatchEvent(new Event("change", { bubbles: true }));
      tgt.dispatchEvent(new Event("input", { bubbles: true }));
      tm.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcCdBtn").click();
      window.scrollTo(0, 0);
    })()`);
    await page.waitFor(
      `document.querySelectorAll("#cdCalGrid .mini-cal-cell").length === 42 && document.getElementById("cdResult").textContent.includes("2026-12-28")`
    );
    const cdLayout = await page.evaluate(`(() => {
      const cal = document.getElementById("cdCal").getBoundingClientRect();
      return {
        calTop: Math.round(cal.top),
        calBottom: Math.round(cal.bottom),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert(
      cdLayout.scrollWidth <= cdLayout.innerWidth,
      `Desktop Countdown horizontal overflow: ${cdLayout.scrollWidth} > ${cdLayout.innerWidth}`
    );
    assert(
      cdLayout.calTop < 800 && cdLayout.calBottom <= 800,
      `Countdown mini calendar must be visible above the fold at 1280x800 (top=${cdLayout.calTop}, bottom=${cdLayout.calBottom})`
    );
    assert(await page.evaluate(`(() => {
      const title = document.querySelector(".header-brand").getBoundingClientRect();
      const tabs = document.getElementById("mainToolTabs").getBoundingClientRect();
      const buttons = [...document.querySelectorAll("#mainToolTabs [role=tab]")];
      return tabs.top < title.bottom && tabs.bottom > title.top && buttons.length === 6 &&
        buttons.every(b => b.getBoundingClientRect().width > 0);
    })()`), "Six English tool tabs should share the brand row at 1280px");
    captured.push(await saveShot(page, "desktop-date-countdown-1280x800.png"));

    // 2. desktop-date-diff-1280x800.png
    await click(page, "[data-dct-mode=between]");
    await page.evaluate(`(() => {
      const s = document.getElementById("betweenStart");
      const e = document.getElementById("betweenEnd");
      s.value = "2024-01-01";
      e.value = "2026-11-29";
      s.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcBetweenBtn").click();
      document.getElementById("card-between").scrollIntoView({ block: "start" });
    })()`);
    await page.waitFor(`document.getElementById("betweenResult").textContent.includes("1,063 days")`);
    captured.push(await saveShot(page, "desktop-date-diff-1280x800.png"));

    // 3. desktop-standard-1280x800.png (34-digit Standard + Windows % + Memory slot + Live Formula)
    await page.evaluate(`(() => {
      document.getElementById("tabStandardBtn").click();
      for (const k of ["2", "0", "0", "add", "1", "0", "percent", "equals"]) {
        document.querySelector('#tool-standard [data-std-key="' + k + '"]').click();
      }
      window.scrollTo(0, 0);
    })()`);
    await page.waitFor(`document.getElementById("stdDisplay").textContent.trim() === "220"`);
    await page.evaluate(`document.getElementById("stdMemMs").click()`);
    await click(page, "#dockTabMemoryBtn");
    await page.waitFor(`dockMemoryCount.textContent.includes("1 / 20") && dockMemoryPane.querySelector(".mem-slot-val")?.textContent === "220"`);
    captured.push(await saveShot(page, "desktop-standard-1280x800.png"));

    // 4. desktop-scientific-1280x800.png (34-digit Scientific + DEG + trace steps)
    await click(page, "#tabScientificBtn");
    await openApp(page, "calculate");
    await page.evaluate(`(() => {
      const inp = document.getElementById("sciExprInput");
      inp.value = "sqrt(8)/3 + 2^3";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      window.scrollTo(0, 0);
    })()`);
    await key(page, "exe");
    await page.waitFor(`document.getElementById("sciDisplay").textContent.includes("8.942809")`);
    await page.waitFor(`(() => {
      const exact = document.getElementById("sciExactDisplay");
      const fraction = exact.querySelector(".book-fraction");
      return !exact.hidden && exact.textContent.startsWith("8 + ") &&
        fraction?.firstElementChild?.textContent === "2 × √2" && fraction?.lastElementChild?.textContent === "3";
    })()`);
    captured.push(await saveShot(page, "desktop-scientific-1280x800.png"));

    // 4b. desktop-programmer-1280x800.png (DWORD 0xDEAD BEEF + bit toggle + carry + Live Formula)
    await page.evaluate(`(() => {
      document.getElementById("tabProgrammerBtn").click();
      document.getElementById("progWidthDword").click();
      document.getElementById("progRowHex").click();
      window.scrollTo(0, 0);
    })()`);
    await page.waitFor(`document.getElementById("progRowHex").classList.contains("is-active") && !document.querySelector('#tool-programmer [data-prog-key="d"]').disabled`);
    await page.evaluate(`(() => {
      for (const k of ["d", "e", "a", "d", "b", "e", "e", "f"]) {
        document.querySelector('#tool-programmer [data-prog-key="' + k + '"]').click();
      }
    })()`);
    await page.waitFor(`document.getElementById("progValHex").textContent.trim() === "DEAD BEEF"`);
    await page.evaluate(`document.querySelector('#tool-programmer [data-prog-key="rol_c"]').click()`);
    await page.waitFor(`document.getElementById("progCarryBtn").textContent.includes("CF = 1")`);
    await new Promise((r) => setTimeout(r, 150));
    captured.push(await saveShot(page, "desktop-programmer-1280x800.png"));

    // 4c. desktop-units-1280x800.png (12-category NIST converter + Data Storage 16 GiB -> 17.179869184 GB + all-units strip)
    await page.evaluate(`(() => {
      document.getElementById("tabUnitsBtn").click();
      document.querySelector('#unitsCatPills [data-unit-cat="data"]').click();
      window.scrollTo(0, 0);
    })()`);
    await page.waitFor(`document.getElementById("unitsActiveCategoryBadge").textContent.includes("Data Storage")`);
    await page.evaluate(`(() => {
      const inp = document.getElementById("unitsValueInput");
      inp.value = "16";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcUnitsBtn").click();
    })()`);
    await page.waitFor(`document.getElementById("unitsResult").textContent.includes("17.179869184 GB")`);
    await new Promise((r) => setTimeout(r, 150));
    captured.push(await saveShot(page, "desktop-units-1280x800.png"));

    // Exercise multi-curve intersections, cursor navigation, integration and the shared table.
    // The graph journey leaves the illustrated cubic and its evaluated integral on the LCD.
    await verifyInstrumentGraph(page);
    await page.waitFor('document.querySelector(".lcd-content .ig-readout")?.textContent === "∫ = 0.25"');
    captured.push(await saveShot(page, "desktop-graphing-1280x800.png"));

    await key(page, "next");
    await page.waitFor(`(() => {
      const table = document.querySelector(".lcd-content .ig-table");
      return table?.tHead?.rows[0]?.cells.length === 3 && table.tBodies[0].rows.length === 5 &&
        table.tBodies[0].rows[1].cells[1].textContent === "0.375";
    })()`);
    captured.push(await saveShot(page, "desktop-scientific-table-1280x800.png"));
    for (const [panel, action, expected] of [
      ["equation", "quadratic", 'sciLcdViewport.innerText.includes("= 2")'],
      ["matrix", "inverse", 'sciLcdViewport.querySelectorAll(".book-matrix-row").length === 2'],
      ["stat", "summary", 'sciLcdViewport.innerText.includes("1.4142")'],
    ]) {
      await openApp(page, panel);
      if (panel === "stat") await click(page, '[data-stat-action="tab-parameters"]');
      await page.evaluate(`(() => {
        const selector = document.getElementById(${JSON.stringify("sci-" + panel + "-action")});
        selector.value = ${JSON.stringify(action)};
        selector.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      if (panel === "equation" || panel === "matrix") await click(page, "#sci-" + panel + "-example");
      if (panel === "stat") await page.evaluate(`(() => {
        const source = document.getElementById("sci-stat-source");
        source.value = "sample";
        source.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await key(page, panel === "stat" ? "exe" : "ok");
      await page.waitFor(expected);
      captured.push(await saveShot(page, `desktop-scientific-${panel}-1280x800.png`));
    }

    // 5. desktop-percent-change-1280x800.png
    await page.evaluate(`(() => {
      document.getElementById("tabPercentBtn").click();
      const a = document.getElementById("changeOrig");
      const b = document.getElementById("changeNew");
      a.value = "150";
      b.value = "180";
      a.dispatchEvent(new Event("input", { bubbles: true }));
      b.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcChangeBtn").click();
      window.scrollTo(0, 0);
    })()`);
    await page.waitFor(`document.getElementById("changeResult").textContent.includes("20.00% increase")`);
    captured.push(await saveShot(page, "desktop-percent-change-1280x800.png"));

    // 6. desktop-percent-tip-1280x800.png
    await click(page, "[data-pct-mode=tip]");
    await page.evaluate(`(() => {
      const bill = document.getElementById("tipBill");
      const tip = document.getElementById("tipPercent");
      const ppl = document.getElementById("tipPeople");
      bill.value = "120";
      tip.value = "20";
      ppl.value = "3";
      bill.dispatchEvent(new Event("input", { bubbles: true }));
      tip.dispatchEvent(new Event("input", { bubbles: true }));
      ppl.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcTipBtn").click();
      document.getElementById("card-tip").scrollIntoView({ block: "start" });
    })()`);
    await page.waitFor(`document.getElementById("tipResult").textContent.includes("Each: 48.00")`);
    captured.push(await saveShot(page, "desktop-percent-tip-1280x800.png"));

    // 7. desktop-history-notes-1280x800.png (Tool-scoped History + pin, note chip, Show Working + Footer)
    await click(page, "#dockTabHistoryBtn");
    const tipRow = '[...document.querySelectorAll("#historyList [data-entry-id]")].find(r => r.innerText.includes("48.00"))';
    await page.waitFor(tipRow);
    const id = await page.evaluate(tipRow + ".dataset.entryId");
    const row = `#historyList [data-entry-id="${id}"]`;
    await click(page, row + ' [aria-label="Pin / protect entry"]');
    await page.waitFor(`document.querySelector(${JSON.stringify(row + " .hcard-star-btn")})?.getAttribute("aria-pressed") === "true"`);
    await click(page, row + ' [aria-label="Toggle calculation working steps"]');
    await click(page, row + ' [aria-label="Attach note"]');
    await page.waitFor(`!document.getElementById("noteModal").classList.contains("hidden")`);
    await page.evaluate(`(() => {
      const h = document.getElementById("noteHeadlineInput");
      const b = document.getElementById("noteBodyInput");
      h.value = "Team dinner split after 20% tip";
      b.value = "Verified bill total 120 + 20% tip = 144 divided by 3 people = 48.00 each.";
      h.dispatchEvent(new Event("input", { bubbles: true }));
      b.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("saveNoteBtn").click();
    })()`);
    await page.waitFor(
      `document.getElementById("noteModal").classList.contains("hidden") && document.getElementById("historyList").textContent.includes("Team dinner split")`
    );
    await page.evaluate(`document.getElementById("historySection").scrollIntoView({ block: "start" })`);
    await new Promise((r) => setTimeout(r, 120));
    captured.push(await saveShot(page, "desktop-history-notes-1280x800.png"));

    // 8. desktop-shortcuts-modal-1280x800.png
    await page.evaluate(`(() => {
      window.scrollTo(0, 0);
      document.getElementById("shortcutsBtn").focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    })()`);
    await page.waitFor(`!document.getElementById("shortcutsModal").classList.contains("hidden")`);
    await new Promise((r) => setTimeout(r, 100));
    captured.push(await saveShot(page, "desktop-shortcuts-modal-1280x800.png"));
    await page.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await page.waitFor(`document.getElementById("shortcutsModal").classList.contains("hidden") && document.activeElement.id === "shortcutsBtn"`);

    // 9. phone-standard-390x844.png
    await page.setViewport({ width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
    await page.evaluate(`(() => {
      document.getElementById("tabStandardBtn").click();
      window.scrollTo(0, 0);
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    assert(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      "Horizontal overflow on phone-standard-390x844"
    );
    captured.push(await saveShot(page, "phone-standard-390x844.png"));

    // 9b. phone-programmer-390x844.png
    await page.evaluate(`(() => {
      document.getElementById("tabProgrammerBtn").click();
      window.scrollTo(0, 0);
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    assert(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      "Horizontal overflow on phone-programmer-390x844"
    );
    captured.push(await saveShot(page, "phone-programmer-390x844.png"));

    // 9c. phone-units-390x844.png
    await page.evaluate(`(() => {
      document.getElementById("tabUnitsBtn").click();
      window.scrollTo(0, 0);
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    assert(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      "Horizontal overflow on phone-units-390x844"
    );
    captured.push(await saveShot(page, "phone-units-390x844.png"));

    // 9d. phone-graphing-390x844.png
    await click(page, "#tabScientificBtn");
    await openApp(page, "graph");
    if (await page.evaluate('document.querySelector("#card-scientific").dataset.lcdTab === "table"')) {
      await key(page, "prev");
    }
    await page.waitFor('document.querySelector(".lcd-content canvas")?.getBoundingClientRect().width > 100');
    await page.evaluate("window.scrollTo(0, 0)");
    assert(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      "Horizontal overflow on phone-graphing-390x844"
    );
    captured.push(await saveShot(page, "phone-graphing-390x844.png"));

    // 10. phone-date-countdown-390x844.png
    await page.evaluate(`(() => {
      document.getElementById("tabDateBtn").click();
      document.querySelector("[data-dct-mode=countdown]").click();
      window.scrollTo(0, 0);
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    assert(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      "Horizontal overflow on phone-date-countdown-390x844"
    );
    captured.push(await saveShot(page, "phone-date-countdown-390x844.png"));

    // 11. phone-percent-change-390x844.png
    await page.evaluate(`(() => {
      document.getElementById("tabPercentBtn").click();
      document.querySelector("[data-pct-mode=change]").click();
      window.scrollTo(0, 0);
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    assert(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      "Horizontal overflow on phone-percent-change-390x844"
    );
    captured.push(await saveShot(page, "phone-percent-change-390x844.png"));

    // 12. phone-percent-change-360x780.png
    await page.setViewport({ width: 360, height: 780, mobile: true, deviceScaleFactor: 2 });
    await page.evaluate(`window.scrollTo(0, 0)`);
    await new Promise((r) => setTimeout(r, 120));
    assert(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      "Horizontal overflow on phone-percent-change-360x780"
    );
    captured.push(await saveShot(page, "phone-percent-change-360x780.png"));

    const errs = page.getErrors();
    assert(errs.length === 0, `Visual QA console/page errors:\n${errs.join("\n")}`);
    await page.close();

    // 13. A legacy Mini link opens the Scientific workspace in a browser.
    captured.push(await captureBrowserMiniFallback(browser, server.url));

    // M7 Theme, Specimen, RTL & Multilingual 390px Visual QA Captures
    // 14. desktop-specimen-terminal-1280x800.png
    const m7Page = await browser.newPage();
    await m7Page.setViewport({ width: 1280, height: 800, mobile: false, deviceScaleFactor: 1 });
    await m7Page.goto(`${server.url}/index.html?theme=terminal&specimen=1`);
    await m7Page.waitFor(`document.documentElement.dataset.engineReady === "true" && !document.getElementById("tool-specimen").classList.contains("hidden")`);
    await new Promise((r) => setTimeout(r, 150));
    assert(await m7Page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Overflow on desktop-specimen-terminal-1280x800");
    captured.push(await saveShot(m7Page, "desktop-specimen-terminal-1280x800.png"));

    // 15. desktop-daylight-1280x800.png (Daylight archival paper + Graphing canvas re-rendered in Daylight)
    await m7Page.goto(`${server.url}/index.html?theme=daylight&view=scientific`);
    await m7Page.waitFor(`document.documentElement.dataset.engineReady === "true" && document.documentElement.dataset.theme === "daylight"`);
    await openApp(m7Page, "graph");
    await click(m7Page, '[data-wb-choice="graph"]');
    await m7Page.waitFor('document.querySelector(".lcd-content canvas")?.width > 100 && document.querySelector(".ig-companion canvas")?.width > 100');
    await new Promise((r) => setTimeout(r, 200));
    assert(await m7Page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Overflow on desktop-daylight-1280x800");
    captured.push(await saveShot(m7Page, "desktop-daylight-1280x800.png"));

    // 16. desktop-retro-1280x800.png (Retro Win95/98 + XP-nod 3D bevels + Standard Calculator)
    await m7Page.goto(`${server.url}/index.html?theme=retro&view=standard`);
    await m7Page.waitFor(`document.documentElement.dataset.engineReady === "true" && document.documentElement.dataset.theme === "retro"`);
    await m7Page.evaluate(`(() => {
      for (const k of ["2", "0", "0", "add", "1", "0", "percent", "equals"]) {
        document.querySelector('#tool-standard [data-std-key="' + k + '"]').click();
      }
    })()`);
    await m7Page.waitFor(`document.getElementById("stdDisplay").textContent.trim() === "220"`);
    await new Promise((r) => setTimeout(r, 150));
    assert(await m7Page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Overflow on desktop-retro-1280x800");
    captured.push(await saveShot(m7Page, "desktop-retro-1280x800.png"));

    // 17. desktop-arabic-rtl-1280x800.png (Mirrored Arabic RTL + Arabic-Indic ٠-٩ numerals + LTR math isolation)
    await m7Page.goto(`${server.url}/index.html?theme=terminal&lang=ar&digits=arabic-indic&view=date`);
    await m7Page.waitFor(`document.documentElement.dataset.engineReady === "true" && document.documentElement.dir === "rtl" && document.documentElement.lang === "ar"`);
    await m7Page.evaluate(`(() => {
      const tgt = document.getElementById("cdTarget");
      tgt.value = "2026-12-28";
      tgt.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await m7Page.waitFor(`document.querySelectorAll("#cdCalGrid .mini-cal-cell").length === 42`);
    await new Promise((r) => setTimeout(r, 180));
    assert(await m7Page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Overflow on desktop-arabic-rtl-1280x800");
    captured.push(await saveShot(m7Page, "desktop-arabic-rtl-1280x800.png"));

    // 18. phone-arabic-rtl-390x844.png
    await m7Page.setViewport({ width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
    await m7Page.evaluate(`window.scrollTo(0, 0)`);
    await new Promise((r) => setTimeout(r, 150));
    assert(await m7Page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Overflow on phone-arabic-rtl-390x844");
    captured.push(await saveShot(m7Page, "phone-arabic-rtl-390x844.png"));

    // 19. phone-german-390x844.png (Long German compound strings stress test)
    await m7Page.goto(`${server.url}/index.html?theme=daylight&lang=de&view=standard`);
    await m7Page.waitFor(`document.documentElement.dataset.engineReady === "true" && document.documentElement.lang === "de"`);
    await new Promise((r) => setTimeout(r, 150));
    assert(await m7Page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Overflow on phone-german-390x844");
    captured.push(await saveShot(m7Page, "phone-german-390x844.png"));

    // 20. phone-japanese-390x844.png (Japanese CJK layout stress test)
    await m7Page.goto(`${server.url}/index.html?theme=retro&lang=ja&view=units`);
    await m7Page.waitFor(`document.documentElement.dataset.engineReady === "true" && document.documentElement.lang === "ja"`);
    await new Promise((r) => setTimeout(r, 150));
    assert(await m7Page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Overflow on phone-japanese-390x844");
    captured.push(await saveShot(m7Page, "phone-japanese-390x844.png"));

    await checkLocalizedViews(m7Page, server.url);
    assert(m7Page.getErrors().length === 0, `M7 Visual QA console/page errors:\n${m7Page.getErrors().join("\n")}`);
    await m7Page.close();

    assert(captured.length === 30 && new Set(captured).size === 30, "Expected 30 distinct visual QA screenshots");
    console.log(
      `visual-qa OK: captured ${captured.length} screenshots (Countdown calendar above fold: top=${cdLayout.calTop}px, bottom=${cdLayout.calBottom}px <= 800px; 0 console/page errors; 0 horizontal overflow):`
    );
    for (const p of captured) console.log(`  - ${p}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(`visual-qa FAIL: ${err.message}`);
  process.exit(1);
});

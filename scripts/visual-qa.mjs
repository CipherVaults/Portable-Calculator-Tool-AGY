#!/usr/bin/env node
// Captures all 9 visual QA screenshots into target/visual-qa/ using local Chrome/Edge CDP
// against served target/web/, verifying zero console/page errors, zero horizontal overflow,
// Countdown mini calendar above the fold at 1280x800, plus M3 History+Notes and Shortcuts Modal.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "./serve-web.mjs";
import { launchCdpBrowser } from "./browser-boot.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_WEB = join(ROOT, "target", "web");
const OUT_QA = join(ROOT, "target", "visual-qa");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function saveShot(page, name) {
  const b64 = await page.screenshotBase64();
  const outPath = join(OUT_QA, name);
  writeFileSync(outPath, Buffer.from(b64, "base64"));
  return outPath;
}

async function main() {
  assert(existsSync(join(OUT_WEB, "index.html")), "Missing target/web/index.html — run build-web.mjs first");
  mkdirSync(OUT_QA, { recursive: true });

  const server = await startStaticServer({ dir: OUT_WEB, port: 0 });
  const browser = await launchCdpBrowser();
  const captured = [];

  try {
    const page = await browser.newPage();

    // 1. desktop-date-countdown-1280x800.png (with named mark + mini calendar above fold)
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
    captured.push(await saveShot(page, "desktop-date-countdown-1280x800.png"));

    // 2. desktop-date-diff-1280x800.png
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

    // 3. desktop-percent-change-1280x800.png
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

    // 4. desktop-percent-tip-1280x800.png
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

    // 5. desktop-history-notes-1280x800.png (M3 History-First: pin, note chip, Show Working, lineage)
    await page.evaluate(`(() => {
      const rows = document.querySelectorAll("#historyList .history-item");
      if (rows.length > 0) {
        rows[0].querySelector('button[aria-label="Pin / protect entry"]')?.click();
        rows[0].querySelector('button[aria-label="Toggle calculation working steps"]')?.click();
        rows[0].querySelector('button[aria-label="Attach note"]')?.click();
      }
    })()`);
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
    await page.waitFor(`document.getElementById("noteModal").classList.contains("hidden") && document.getElementById("historyList").textContent.includes("Team dinner split")`);
    await page.evaluate(`document.getElementById("historySection").scrollIntoView({ block: "start" })`);
    await new Promise((r) => setTimeout(r, 120));
    captured.push(await saveShot(page, "desktop-history-notes-1280x800.png"));

    // 6. desktop-shortcuts-modal-1280x800.png (M3 Unified Shortcut Registry '? / F1' modal)
    await page.evaluate(`(() => {
      window.scrollTo(0, 0);
      document.activeElement?.blur?.();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    })()`);
    await page.waitFor(`!document.getElementById("shortcutsModal").classList.contains("hidden")`);
    await new Promise((r) => setTimeout(r, 100));
    captured.push(await saveShot(page, "desktop-shortcuts-modal-1280x800.png"));
    await page.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await page.waitFor(`document.getElementById("shortcutsModal").classList.contains("hidden")`);

    // 7. phone-date-countdown-390x844.png
    await page.setViewport({ width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
    await page.evaluate(`(() => {
      document.getElementById("tabDateBtn").click();
      window.scrollTo(0, 0);
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    const phoneDateOverflow = await page.evaluate(
      `document.documentElement.scrollWidth <= window.innerWidth`
    );
    assert(phoneDateOverflow, "Horizontal overflow on phone-date-countdown-390x844");
    captured.push(await saveShot(page, "phone-date-countdown-390x844.png"));

    // 8. phone-percent-change-390x844.png
    await page.evaluate(`(() => {
      document.getElementById("tabPercentBtn").click();
      window.scrollTo(0, 0);
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    const phonePct390Overflow = await page.evaluate(
      `document.documentElement.scrollWidth <= window.innerWidth`
    );
    assert(phonePct390Overflow, "Horizontal overflow on phone-percent-change-390x844");
    captured.push(await saveShot(page, "phone-percent-change-390x844.png"));

    // 9. phone-percent-change-360x780.png
    await page.setViewport({ width: 360, height: 780, mobile: true, deviceScaleFactor: 2 });
    await page.evaluate(`window.scrollTo(0, 0)`);
    await new Promise((r) => setTimeout(r, 120));
    const phonePct360Overflow = await page.evaluate(
      `document.documentElement.scrollWidth <= window.innerWidth`
    );
    assert(phonePct360Overflow, "Horizontal overflow on phone-percent-change-360x780");
    captured.push(await saveShot(page, "phone-percent-change-360x780.png"));

    const errs = page.getErrors();
    assert(errs.length === 0, `Visual QA console/page errors:\n${errs.join("\n")}`);
    await page.close();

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

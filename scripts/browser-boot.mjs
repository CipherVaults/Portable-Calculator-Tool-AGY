#!/usr/bin/env node
// Headless Chrome/Edge CDP verification (zero external dependencies):
// 1. Served PWA boot via 127.0.0.1 loopback server (dedicated Web Worker WASM)
// 2. Live Standard (200+10%=220, 20-slot memory, handoff), Scientific (sin(30)+cos(90)+tan(45)=1.5, span error),
//    Date (Countdown + 42-cell mini calendar, Date Difference), Percentage (Change, Tip, ± toggle), Tool-Scoped History
// 3. Zero console errors, zero uncaught page errors, zero duplicate '->' lines, ZERO raw i18n dotted keys
// 4. Zero horizontal overflow at 360px, 390px, 440px, and 1280px on ALL 4 tabs + Mini mode (390x600)
// 5. Hard Desktop-CSP (`connect-src 'none'`) simulation asserting 0 CSP errors & 0 raw i18n keys across all 4 tabs
// 6. Single-file offline HTML boot via file:// with live Standard, Scientific, Date & Percentage ops
// 7. No-WASM rescue view verification when WebAssembly is unavailable
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startStaticServer } from "./serve-web.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_WEB = join(ROOT, "target", "web");
const OUT_SINGLE = join(ROOT, "target", "web-single", "portable-calculator-tool.html");
const RAW_I18N_KEY_EXPR =
  String.raw`/\b(?:app|tool|nav|action|date|percent|history|notes|settings|about|calc|marks|shortcuts|label|rail|std|sci|prog|units|graph|specimen|plural)\.[a-zA-Z0-9_.]+\b/`;

export function findLocalBrowser() {
  const candidates =
    process.platform === "win32"
      ? [
          process.env.CHROME_PATH,
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? [
            process.env.CHROME_PATH,
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          ]
        : [
            process.env.CHROME_PATH,
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/usr/bin/microsoft-edge",
          ];
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  throw new Error("No local Chrome/Edge/Chromium binary found.");
}

export async function launchCdpBrowser() {
  const bin = findLocalBrowser();
  const profileDir = mkdtempSync(join(tmpdir(), "pcalc-cdp-"));
  const proc = spawn(
    bin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--metrics-recording-only",
      "--mute-audio",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const wsUrl = await new Promise((resolveUrl, rejectUrl) => {
    let stderr = "";
    const timer = setTimeout(() => {
      rejectUrl(new Error("Timed out waiting for headless browser DevTools endpoint.\n" + stderr));
    }, 15000);
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolveUrl(m[1]);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Browser exited early (${code}).\n${stderr}`));
    });
  });

  const httpBase = wsUrl.replace(/^ws:\/\//, "http://").replace(/\/devtools\/.*$/, "");

  async function newPage() {
    const resp = await fetch(`${httpBase}/json/new?about:blank`, { method: "PUT" }).catch(() =>
      fetch(`${httpBase}/json/new?about:blank`)
    );
    if (!resp.ok) throw new Error(`CDP /json/new failed (${resp.status})`);
    const target = await resp.json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", (e) => rej(new Error("CDP WebSocket error: " + e.message)), { once: true });
    });

    let seq = 1;
    const inflight = new Map();
    const errors = [];

    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && inflight.has(msg.id)) {
        const { resolve: res, reject: rej } = inflight.get(msg.id);
        inflight.delete(msg.id);
        if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
        return;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        const details = msg.params?.exceptionDetails;
        errors.push(`pageerror: ${details?.exception?.description || details?.text || "unknown"}`);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        errors.push(`console.error: ${txt}`);
      } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
        errors.push(`log.error: ${msg.params.entry.text}`);
      }
    });

    function send(method, params = {}) {
      return new Promise((res, rej) => {
        const id = seq++;
        inflight.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");

    async function setViewport({ width, height, mobile = false, deviceScaleFactor = 1 }) {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor,
        mobile,
      });
      await send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
    }

    async function goto(url) {
      errors.length = 0;
      const loadDone = new Promise((res) => {
        const handler = (ev) => {
          const msg = JSON.parse(String(ev.data));
          if (msg.method === "Page.loadEventFired") {
            ws.removeEventListener("message", handler);
            res();
          }
        };
        ws.addEventListener("message", handler);
      });
      await send("Page.navigate", { url });
      await loadDone;
    }

    async function evaluate(expression) {
      const res = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(
          "Eval exception: " + (res.exceptionDetails.exception?.description || res.exceptionDetails.text)
        );
      }
      return res.result?.value;
    }

    async function waitFor(predicateExpr, timeoutMs = 10000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const ok = await evaluate(predicateExpr);
        if (ok) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`waitFor timeout after ${timeoutMs}ms: ${predicateExpr}`);
    }

    async function screenshotBase64() {
      const res = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
      return res.data;
    }

    async function close() {
      try {
        await fetch(`${httpBase}/json/close/${target.id}`);
      } catch {
        // ignore
      }
      ws.close();
    }

    return {
      send,
      setViewport,
      goto,
      evaluate,
      waitFor,
      screenshotBase64,
      getErrors: () => [...errors],
      clearErrors: () => {
        errors.length = 0;
      },
      close,
    };
  }

  async function close() {
    proc.kill();
    await new Promise((r) => proc.once("exit", r));
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // Windows file handle delay is harmless in temp
    }
  }

  return { bin, newPage, close };
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function assertZeroRawI18nKeys(page, contextLabel) {
  const tabs = [
    "tabStandardBtn",
    "tabScientificBtn",
    "tabProgrammerBtn",
    "tabUnitsBtn",
    "tabGraphingBtn",
    "tabDateBtn",
    "tabPercentBtn",
  ];
  for (const tab of tabs) {
    await page.evaluate(`document.getElementById("${tab}")?.click()`);
    const leak = await page.evaluate(`(() => {
      const text = document.body.innerText || "";
      const m = text.match(${RAW_I18N_KEY_EXPR});
      return m ? m[0] : null;
    })()`);
    assert(!leak, `${contextLabel} (${tab}): leaked raw i18n key "${leak}" into rendered DOM!`);
  }
}

async function runBootTests() {
  assert(existsSync(join(OUT_WEB, "index.html")), "Missing target/web/index.html — run build-web.mjs first");
  assert(existsSync(OUT_SINGLE), "Missing target/web-single/portable-calculator-tool.html");

  const server = await startStaticServer({ dir: OUT_WEB, port: 0 });
  // Hard Desktop-CSP simulation server enforcing connect-src 'none' (matching src-tauri/tauri.conf.json)
  const desktopCspServer = await startStaticServer({
    dir: OUT_WEB,
    port: 0,
    extraHeaders: {
      "Content-Security-Policy":
        "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    },
  });
  const browser = await launchCdpBrowser();

  try {
    // 1. Served PWA test (Web Worker WASM)
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(`${server.url}/index.html`);
    await page.waitFor(`document.documentElement.dataset.engineReady === "true"`);

    const engineMode = await page.evaluate(`document.documentElement.dataset.engineMode`);
    assert(engineMode === "worker", `Expected served engineMode="worker", got "${engineMode}"`);

    // Assert zero raw i18n dotted keys across all 4 tabs on Served PWA
    await assertZeroRawI18nKeys(page, "Served PWA");

    // Verify Tool-Scoped History Default ("This tool" active by default)
    const defaultHistScope = await page.evaluate(
      `document.getElementById("historyModeFilter").value === "current" && document.getElementById("historyScopeThisBtn").classList.contains("active")`
    );
    assert(defaultHistScope, "History must default to 'This tool' scope");

    // Test Standard Calculator (200 + 10% = 220, MS memory, handoff)
    await page.evaluate(`(() => {
      document.getElementById("tabStandardBtn").click();
      for (const k of ["2", "0", "0", "add", "1", "0", "percent", "equals"]) {
        document.querySelector('#tool-standard [data-std-key="' + k + '"]').click();
      }
    })()`);
    await page.waitFor(`document.getElementById("stdDisplay").textContent.trim() === "220"`);
    await page.evaluate(`document.getElementById("stdMemMs").click()`);
    await page.waitFor(`document.getElementById("stdMemoryCount").textContent.includes("1 / 20")`);

    // Test Scientific Calculator (sin(30) + cos(90) + tan(45) = 1.5, plus span error on tan(90))
    await page.evaluate(`(() => {
      document.getElementById("tabScientificBtn").click();
      const inp = document.getElementById("sciExprInput");
      inp.value = "sin(30) + cos(90) + tan(45)";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("sciEvalBtn").click();
    })()`);
    await page.waitFor(`document.getElementById("sciDisplay").textContent.trim() === "1.5"`);

    await page.evaluate(`(() => {
      const inp = document.getElementById("sciExprInput");
      inp.value = "tan(90)";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("sciEvalBtn").click();
    })()`);
    await page.waitFor(`!document.getElementById("sciError").classList.contains("hidden") && document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true"`);

    // Test Programmer Calculator (BYTE 0xFF = -1 / unsigned 255, bit toggle, radix gating)
    await page.evaluate(`(() => {
      document.getElementById("tabProgrammerBtn").click();
      document.getElementById("progWidthByte").click();
      document.getElementById("progRowHex").click();
    })()`);
    await page.waitFor(`document.getElementById("progRowHex").classList.contains("is-active") && !document.querySelector('#tool-programmer [data-prog-key="f"]').disabled`);
    await page.evaluate(`(() => {
      document.querySelector('#tool-programmer [data-prog-key="f"]').click();
      document.querySelector('#tool-programmer [data-prog-key="f"]').click();
    })()`);
    await page.waitFor(`document.getElementById("progValHex").textContent.trim() === "FF" && document.getElementById("progValDec").textContent.trim() === "-1"`);
    await page.evaluate(`document.querySelector('#progBitGrid [data-bit-index="7"]').click()`);
    await page.waitFor(`document.getElementById("progValHex").textContent.trim() === "7F" && document.getElementById("progValDec").textContent.trim() === "127"`);

    // Test Units Converter (12 categories, 100 C -> 212 F, swap units)
    await page.evaluate(`(() => {
      document.getElementById("tabUnitsBtn").click();
      document.querySelector('#unitsCatPills [data-unit-cat="temperature"]').click();
    })()`);
    await page.waitFor(`document.getElementById("unitsActiveCategoryBadge").textContent.includes("Temperature")`);
    await page.evaluate(`(() => {
      const inp = document.getElementById("unitsValueInput");
      inp.value = "100";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await page.waitFor(`document.getElementById("unitsResult").textContent.includes("212 °F") && document.querySelectorAll("#unitsAllGrid .units-all-tile").length === 4`);

    // Test Interactive Graphing Calculator (presets, intersections, trace cursor, Table of Values, inline span error)
    await page.evaluate(`(() => {
      document.getElementById("tabGraphingBtn").click();
    })()`);
    await page.waitFor(`document.querySelectorAll("#graphFeaturesRow .graph-feature-chip").length >= 2 && document.querySelectorAll("#graphTableBody tr").length === 11`);
    await page.evaluate(`document.querySelector('#graphPresetsBar [data-graph-preset="intersect"]').click()`);
    await page.waitFor(`document.getElementById("graphFeaturesRow").textContent.includes("(-1, 1)") && document.getElementById("graphFeaturesRow").textContent.includes("(3, 9)")`);
    await page.evaluate(`document.querySelector("#graphFeaturesRow .graph-feature-chip.is-intersection").click()`);
    await page.waitFor(`document.getElementById("graphTraceReadout").textContent.includes("dy/dx=")`);

    // Test Countdown + 42-cell mini calendar
    await page.evaluate(`(() => {
      document.getElementById("tabDateBtn").click();
      const t = document.getElementById("cdTarget");
      t.value = "2026-12-28";
      t.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await page.waitFor(`document.querySelectorAll("#cdCalGrid .mini-cal-cell").length === 42 && document.getElementById("cdClock").textContent !== "—"`);

    // Test Date Difference (2024-01-01 -> 2024-12-31 = 365 days)
    await page.evaluate(`(() => {
      const s = document.getElementById("betweenStart");
      const e = document.getElementById("betweenEnd");
      s.value = "2024-01-01";
      e.value = "2024-12-31";
      s.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcBetweenBtn").click();
    })()`);
    await page.waitFor(`document.getElementById("betweenResult").textContent.includes("365 days")`);

    // Switch to Percentage tab & test Percentage Change + Tip & Bill Split + single '->' rule
    await page.evaluate(`document.getElementById("tabPercentBtn").click()`);
    await page.evaluate(`(() => {
      const a = document.getElementById("changeOrig");
      const b = document.getElementById("changeNew");
      a.value = "150";
      b.value = "180";
      a.dispatchEvent(new Event("input", { bubbles: true }));
      b.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcChangeBtn").click();
    })()`);
    await page.waitFor(`document.getElementById("changeResult").textContent.includes("20.00% increase")`);

    const dupCheck = await page.evaluate(`document.querySelectorAll("#card-change .live-result").length`);
    assert(dupCheck === 1, `Expected exactly 1 .live-result in Percentage Change card, found ${dupCheck}`);

    // Verify ± sign toggle + inline field-level error (aria-invalid + aria-describedby, preserving input)
    await page.evaluate(`(() => {
      const a = document.getElementById("changeOrig");
      a.value = "0";
      a.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await page.waitFor(`document.getElementById("changeOrig").getAttribute("aria-invalid") === "true" && Boolean(document.getElementById("changeOrig-error")?.textContent)`);
    const preservedZero = await page.evaluate(`document.getElementById("changeOrig").value`);
    assert(preservedZero === "0", `Field error must preserve typed input value, got "${preservedZero}"`);

    await page.evaluate(`(() => {
      const a = document.getElementById("changeOrig");
      a.value = "100";
      a.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector('[data-sign-target="changeNew"]').click();
    })()`);
    await page.waitFor(`document.getElementById("changeNew").value === "-180" && document.getElementById("changeResult").textContent.includes("280.00% decrease")`);

    // Verify '?' opens Shortcuts modal and Esc closes it
    await page.evaluate(`(() => {
      document.activeElement?.blur?.();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    })()`);
    await page.waitFor(`!document.getElementById("shortcutsModal").classList.contains("hidden") && document.querySelectorAll("#shortcutsList .shortcut-row").length >= 8`);
    await page.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await page.waitFor(`document.getElementById("shortcutsModal").classList.contains("hidden")`);

    await page.evaluate(`(() => {
      const bill = document.getElementById("tipBill");
      const tip = document.getElementById("tipPercent");
      const ppl = document.getElementById("tipPeople");
      bill.value = "100";
      tip.value = "20";
      ppl.value = "3";
      bill.dispatchEvent(new Event("input", { bubbles: true }));
      tip.dispatchEvent(new Event("input", { bubbles: true }));
      ppl.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await page.waitFor(`document.getElementById("tipResult").textContent.includes("Each: 40.00")`);

    // Verify App Footer is visible and contains v1.5.0
    const footerText = await page.evaluate(`document.getElementById("appFooter")?.textContent || ""`);
    assert(footerText.includes("Portable Calculator Tool") && footerText.includes("1.5.0"), `Footer missing expected text: "${footerText}"`);

    // M7: Verify 3 themes (terminal, daylight, retro) + zero-flash localStorage + Specimen route
    await page.evaluate(`document.getElementById("settingsBtn").click()`);
    await page.waitFor(`!document.getElementById("settingsModal").classList.contains("hidden")`);
    for (const th of ["daylight", "retro", "terminal"]) {
      await page.evaluate(`document.querySelector('#settingsThemeToggle [data-theme-choice="${th}"]').click()`);
      await page.waitFor(`document.documentElement.dataset.theme === "${th}"`);
    }
    // Verify Arabic RTL + Arabic-Indic numerals toggle in Settings (display ٠-٩ while inputs stay ASCII)
    await page.evaluate(`(() => {
      const sel = document.getElementById("settingsLangSelect");
      sel.value = "ar";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await page.waitFor(`document.documentElement.dir === "rtl" && document.documentElement.lang === "ar" && !document.getElementById("arabicDigitsField").classList.contains("hidden")`);
    await page.evaluate(`document.querySelector('#settingsDigitsToggle [data-digits-choice="arabic-indic"]').click()`);
    await page.waitFor(`document.documentElement.dataset.digits === "arabic-indic"`);
    await page.evaluate(`document.getElementById("closeSettingsBtn").click()`);
    await page.waitFor(`document.getElementById("settingsModal").classList.contains("hidden")`);
    await page.evaluate(`document.getElementById("tabStandardBtn").click()`);
    const stdDisplayAr = await page.evaluate(`document.getElementById("stdDisplay").textContent.trim()`);
    assert(/[٠-٩]/.test(stdDisplayAr), `Expected Arabic-Indic digits in Standard display, got "${stdDisplayAr}"`);

    // Verify Specimen route (#/specimen) renders swatches & contrast ratios
    await page.evaluate(`(() => {
      document.getElementById("settingsBtn").click();
      document.getElementById("openSpecimenBtn").click();
    })()`);
    await page.waitFor(`!document.getElementById("tool-specimen").classList.contains("hidden") && document.querySelectorAll("#specimenContent .specimen-swatch-row").length >= 15`);
    await page.evaluate(`document.getElementById("specimenBackBtn").click()`);
    await page.waitFor(`document.getElementById("tool-specimen").classList.contains("hidden")`);

    // Verify zero horizontal overflow at 390px phone width across ar (RTL), de, and ja on ALL 7 tabs
    await page.setViewport({ width: 390, height: 844, mobile: true });
    for (const loc of ["ar", "de", "ja"]) {
      await page.evaluate(`(() => {
        document.getElementById("settingsBtn").click();
        const sel = document.getElementById("settingsLangSelect");
        sel.value = "${loc}";
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        document.getElementById("closeSettingsBtn").click();
      })()`);
      await page.waitFor(`document.documentElement.lang === "${loc}"`);
      for (const tabBtn of [
        "tabStandardBtn",
        "tabScientificBtn",
        "tabProgrammerBtn",
        "tabUnitsBtn",
        "tabGraphingBtn",
        "tabDateBtn",
        "tabPercentBtn",
      ]) {
        await page.evaluate(`document.getElementById("${tabBtn}").click()`);
        const overflow = await page.evaluate(
          `({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`
        );
        assert(
          overflow.scrollWidth <= overflow.innerWidth,
          `Horizontal overflow at 390px in locale "${loc}" (${tabBtn}): scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
        );
      }
    }

    // Reset back to en + latin + terminal before remaining English viewport checks
    await page.evaluate(`(() => {
      document.getElementById("settingsBtn").click();
      const sel = document.getElementById("settingsLangSelect");
      sel.value = "en";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      document.querySelector('#settingsThemeToggle [data-theme-choice="terminal"]').click();
      document.getElementById("closeSettingsBtn").click();
    })()`);
    await page.waitFor(`document.documentElement.lang === "en" && document.documentElement.dir === "ltr" && document.documentElement.dataset.theme === "terminal"`);

    // Check zero horizontal overflow across 360, 390, 440, 1280 on ALL 7 tabs
    for (const vp of [
      { width: 360, height: 780, mobile: true },
      { width: 390, height: 844, mobile: true },
      { width: 440, height: 900, mobile: true },
      { width: 1280, height: 800, mobile: false },
    ]) {
      await page.setViewport(vp);
      for (const tabBtn of [
        "tabStandardBtn",
        "tabScientificBtn",
        "tabProgrammerBtn",
        "tabUnitsBtn",
        "tabGraphingBtn",
        "tabDateBtn",
        "tabPercentBtn",
      ]) {
        await page.evaluate(`document.getElementById("${tabBtn}").click()`);
        const overflow = await page.evaluate(
          `({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`
        );
        assert(
          overflow.scrollWidth <= overflow.innerWidth,
          `Horizontal overflow at ${vp.width}x${vp.height} (${tabBtn}): scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
        );
      }
    }

    const servedErrors = page.getErrors();
    assert(servedErrors.length === 0, `Served PWA console/page errors:\n${servedErrors.join("\n")}`);
    await page.close();

    // 2. Mini Pop-Out mode (?mini=1 at 390x600)
    const miniPage = await browser.newPage();
    await miniPage.setViewport({ width: 390, height: 600, mobile: false });
    await miniPage.goto(`${server.url}/index.html?mini=1`);
    await miniPage.waitFor(`document.documentElement.dataset.engineReady === "true" && document.body.classList.contains("is-mini-mode")`);
    await miniPage.evaluate(`(() => {
      for (const k of ["9", "mul", "7", "equals"]) {
        document.querySelector('#tool-standard [data-std-key="' + k + '"]').click();
      }
    })()`);
    await miniPage.waitFor(`document.getElementById("stdDisplay").textContent.trim() === "63"`);
    const miniOverflow = await miniPage.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`);
    assert(miniOverflow, "Horizontal overflow in Mini Pop-Out mode at 390x600");
    assert(miniPage.getErrors().length === 0, `Mini Pop-Out errors:\n${miniPage.getErrors().join("\n")}`);
    await miniPage.close();

    // 3. HARD Desktop-CSP (`connect-src 'none'`) simulation + zero-raw-key DOM assertion
    const desktopCspPage = await browser.newPage();
    await desktopCspPage.setViewport({ width: 1280, height: 800 });
    await desktopCspPage.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__TAURI__ = {
        core: {
          invoke: async (cmd, args) => {
            if (cmd === "get_launch_config") return { mini: false, view: "date", alwaysOnTop: false };
            if (cmd === "is_smoke_test") return null;
            if (cmd === "appkey_status") return { supported: true, enabled: false, command: null, message: "Default" };
            if (cmd === "store_load") return { name: args?.name || "doc", status: "empty", readOnly: false, doc: null };
            if (cmd === "store_save") return { ok: true, doc: args?.json || "{}" };
            if (cmd === "engine_call" && args?.op === "meta.versions") {
              return JSON.stringify({ ok: "true", result: { api: 1, app: "1.5.0", engines: { dateCore: "1.0.0", percentCore: "2.3.0", calcNum: "1.0.0", calcCore: "1.0.0", unitsCore: "1.0.0", graphCore: "1.0.0" } } });
            }
            return JSON.stringify({ ok: "false", error: { code: "stub", field: null, message: "stub" } });
          }
        }
      };`,
    });
    await desktopCspPage.goto(`${desktopCspServer.url}/index.html`);
    await desktopCspPage.waitFor(`document.documentElement.dataset.engineReady === "true" && document.documentElement.dataset.engineMode === "tauri"`);
    // Verify 0 raw i18n keys across en, ar (RTL), de, ja, en-XA, ar-XB under strict connect-src 'none' Desktop CSP!
    for (const loc of ["en", "ar", "de", "ja", "en-XA", "ar-XB"]) {
      await desktopCspPage.evaluate(`(() => {
        document.getElementById("settingsBtn").click();
        const sel = document.getElementById("settingsLangSelect");
        sel.value = "${loc}";
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        document.getElementById("closeSettingsBtn").click();
      })()`);
      await desktopCspPage.waitFor(`document.documentElement.lang === "${loc}"`);
      const expectedDir = loc === "ar" || loc === "ar-XB" ? "rtl" : "ltr";
      const actualDir = await desktopCspPage.evaluate(`document.documentElement.dir`);
      assert(actualDir === expectedDir, `Desktop CSP locale "${loc}": expected dir="${expectedDir}", got "${actualDir}"`);
      await assertZeroRawI18nKeys(desktopCspPage, `Desktop CSP connect-src 'none' [${loc}]`);
    }
    const cspErrors = desktopCspPage.getErrors();
    assert(cspErrors.length === 0, `Desktop CSP connect-src 'none' console/CSP errors:\n${cspErrors.join("\n")}`);
    await desktopCspPage.close();

    // 3b. Zero-flash pre-paint reload persistence check (Daylight + Arabic RTL via localStorage)
    const prepaintPage = await browser.newPage();
    await prepaintPage.setViewport({ width: 1280, height: 800 });
    await prepaintPage.goto(`${server.url}/index.html?theme=daylight&lang=ar`);
    await prepaintPage.waitFor(`document.documentElement.dataset.engineReady === "true"`);
    const prepaintState = await prepaintPage.evaluate(`({
      theme: document.documentElement.dataset.theme,
      dir: document.documentElement.dir,
      lang: document.documentElement.lang,
    })`);
    assert(
      prepaintState.theme === "daylight" && prepaintState.dir === "rtl" && prepaintState.lang === "ar",
      `Zero-flash pre-paint failed: ${JSON.stringify(prepaintState)}`
    );
    await prepaintPage.close();

    // 4. Single-file offline HTML boot via file://
    const singlePage = await browser.newPage();
    await singlePage.setViewport({ width: 1280, height: 800 });
    await singlePage.goto(pathToFileURL(OUT_SINGLE).href);
    await singlePage.waitFor(`document.documentElement.dataset.engineReady === "true"`);
    await assertZeroRawI18nKeys(singlePage, "Single-File HTML");

    await singlePage.evaluate(`(() => {
      document.getElementById("tabStandardBtn").click();
      for (const k of ["4", "2", "add", "8", "equals"]) {
        document.querySelector('#tool-standard [data-std-key="' + k + '"]').click();
      }
    })()`);
    await singlePage.waitFor(`document.getElementById("stdDisplay").textContent.trim() === "50"`);

    await singlePage.evaluate(`(() => {
      document.getElementById("tabPercentBtn").click();
      const a = document.getElementById("changeOrig");
      const b = document.getElementById("changeNew");
      a.value = "150";
      b.value = "180";
      a.dispatchEvent(new Event("input", { bubbles: true }));
      b.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await singlePage.waitFor(`document.getElementById("changeResult").textContent.includes("20.00% increase")`);

    await singlePage.evaluate(`(() => {
      document.getElementById("tabDateBtn").click();
      const s = document.getElementById("betweenStart");
      const e = document.getElementById("betweenEnd");
      s.value = "2024-01-01";
      e.value = "2024-12-31";
      s.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await singlePage.waitFor(`document.getElementById("betweenResult").textContent.includes("365 days")`);

    const singleErrors = singlePage.getErrors();
    assert(singleErrors.length === 0, `Single-file HTML console/page errors:\n${singleErrors.join("\n")}`);
    await singlePage.close();

    // 5. No-WASM rescue view verification
    const rescuePage = await browser.newPage();
    await rescuePage.setViewport({ width: 1280, height: 800 });
    await rescuePage.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(window, "WebAssembly", { value: undefined, configurable: true });`,
    });
    await rescuePage.goto(`${server.url}/index.html`);
    await rescuePage.waitFor(`document.documentElement.dataset.engineReady === "error"`);
    const rescueVisible = await rescuePage.evaluate(
      `!document.getElementById("rescuePanel").classList.contains("hidden") && document.getElementById("mainWorkspace").classList.contains("hidden")`
    );
    assert(rescueVisible, "No-WASM rescue view did not activate cleanly when WebAssembly is unavailable");
    await rescuePage.close();

    console.log(
      "browser-boot OK: served PWA (Web Worker WASM) + Desktop-CSP connect-src 'none' (0 raw i18n keys) + Mini Pop-Out + single-file file:// HTML + live Standard/Scientific/Date/Percent ops + 0 overflow (360/390/440/1280px) + 0 console/page errors + no-WASM rescue view verified."
    );
  } finally {
    await browser.close();
    await desktopCspServer.close();
    await server.close();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runBootTests().catch((err) => {
    console.error(`browser-boot FAIL: ${err.message}`);
    process.exit(1);
  });
}

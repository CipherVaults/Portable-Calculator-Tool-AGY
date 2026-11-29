#!/usr/bin/env node
// Headless Chrome/Edge CDP verification (zero external dependencies):
// 1. Served PWA boot via 127.0.0.1 loopback server (dedicated Web Worker WASM)
// 2. Live Date ops (Countdown + 42-cell mini calendar, Date Difference) & Percentage ops (Change, Tip)
// 3. Zero console errors, zero uncaught page errors, zero duplicate '->' lines
// 4. Zero horizontal overflow at 360px, 390px, 440px, and 1280px on BOTH Date & Percentage views
// 5. Single-file offline HTML boot via file:// with live Date & Percentage ops
// 6. No-WASM rescue view verification when WebAssembly is unavailable
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startStaticServer } from "./serve-web.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_WEB = join(ROOT, "target", "web");
const OUT_SINGLE = join(ROOT, "target", "web-single", "portable-calculator-tool.html");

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

async function runBootTests() {
  assert(existsSync(join(OUT_WEB, "index.html")), "Missing target/web/index.html — run build-web.mjs first");
  assert(existsSync(OUT_SINGLE), "Missing target/web-single/portable-calculator-tool.html");

  const server = await startStaticServer({ dir: OUT_WEB, port: 0 });
  const browser = await launchCdpBrowser();

  try {
    // 1. Served PWA test (Web Worker WASM)
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(`${server.url}/index.html`);
    await page.waitFor(`document.documentElement.dataset.engineReady === "true"`);

    const engineMode = await page.evaluate(`document.documentElement.dataset.engineMode`);
    assert(engineMode === "worker", `Expected served engineMode="worker", got "${engineMode}"`);

    // Test Countdown + 42-cell mini calendar
    await page.evaluate(`(() => {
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

    // M3: verify ± sign toggle + inline field-level error (aria-invalid + aria-describedby, preserving input)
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

    // M3: verify '?' opens Shortcuts modal and Esc closes it
    await page.evaluate(`(() => {
      document.activeElement?.blur?.();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    })()`);
    await page.waitFor(`!document.getElementById("shortcutsModal").classList.contains("hidden") && document.querySelectorAll("#shortcutsList .shortcut-row").length >= 6`);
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

    // Check zero horizontal overflow across 360, 390, 440, 1280 on BOTH tabs
    for (const vp of [
      { width: 360, height: 780, mobile: true },
      { width: 390, height: 844, mobile: true },
      { width: 440, height: 900, mobile: true },
      { width: 1280, height: 800, mobile: false },
    ]) {
      await page.setViewport(vp);
      for (const tabBtn of ["tabDateBtn", "tabPercentBtn"]) {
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

    // 2. Single-file offline HTML boot via file://
    const singlePage = await browser.newPage();
    await singlePage.setViewport({ width: 1280, height: 800 });
    await singlePage.goto(pathToFileURL(OUT_SINGLE).href);
    await singlePage.waitFor(`document.documentElement.dataset.engineReady === "true"`);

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

    // 3. No-WASM rescue view verification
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
      "browser-boot OK: served PWA (Web Worker WASM) + single-file file:// HTML + live Date/Percent ops + 0 overflow (360/390/440/1280px) + 0 console/page errors + no-WASM rescue view verified."
    );
  } finally {
    await browser.close();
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

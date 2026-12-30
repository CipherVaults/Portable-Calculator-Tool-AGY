#!/usr/bin/env node
// Headless Chrome/Edge CDP verification (zero external dependencies):
// 1. Served PWA boot via 127.0.0.1 loopback server (dedicated Web Worker WASM)
// 2. Live Standard (200+10%=220, 20-slot memory, handoff), Scientific (sin(30)+cos(90)+tan(45)=1.5, span error),
//    Date (Countdown + 42-cell mini calendar, Date Difference), Percentage (Change, Tip, ± toggle), Tool-Scoped History
// 3. Zero console errors, zero uncaught page errors, zero duplicate '->' lines, ZERO raw i18n dotted keys
// 4. Zero horizontal overflow at 360px, 390px, 440px, and 1280px on the full browser workspace and its Scientific modes
// 5. Hard Desktop-CSP (`connect-src 'none'`) simulation asserting 0 CSP errors & 0 raw i18n keys across all tools and Scientific modes
// 6. Single-file offline HTML boot via file:// with live Standard, Scientific, Date & Percentage ops
// 7. No-WASM rescue view verification when WebAssembly is unavailable
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyEnlargedInstrument } from "./instrument-geometry-qa.mjs";
import { verifyScientificUi } from "./scientific-ui-qa.mjs";
import { verifyArabicExpressions } from "./scientific-rtl-qa.mjs";
import { SHIPPING_LOCALES, verifyScientificStartup } from "./scientific-startup-qa.mjs";
import { verifyGraphVariables } from "./graph-variable-qa.mjs";
import { verifyGraphTrace } from "./graph-trace-qa.mjs";
import { verifyScientificAssignment } from "./scientific-assignment-qa.mjs";
import { verifyScientificContinuation } from "./scientific-continuation-qa.mjs";
import { verifyPhoneWorkspaces } from "./phone-workspaces-qa.mjs";
import { verifyOfflineUpdate } from "./offline-update-qa.mjs";
import { verifyInstrumentSession } from "./instrument-session-qa.mjs";
import { startStaticServer } from "./serve-web.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP_VERSION = JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8")).version;
const OUT_WEB = join(ROOT, "target", "web");
const OUT_SINGLE = join(ROOT, "target", "web-single", "portable-calculator-tool.html");
const RAW_I18N_KEY_EXPR =
  String.raw`/\b(?:app|tool|nav|action|date|percent|history|notes|settings|about|calc|marks|shortcuts|label|rail|std|sci|lcd|prog|units|graph|g3|specimen|plural|palette|a11y)\.[a-zA-Z0-9_.]+\b/`;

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

// The browser has to start before any calculator page is timed. A cold
// hosted runner can spend more than 15 seconds starting the browser alone.
export function waitForTestBrowser(proc, timeoutMs = 60_000) {
  return new Promise((resolveUrl, rejectUrl) => {
    let tail = "";
    const timer = setTimeout(() => {
      finish(new Error("Test browser did not announce DevTools within " + timeoutMs + " ms.\n" + tail));
    }, timeoutMs);

    function finish(error, url) {
      clearTimeout(timer);
      proc.removeListener("error", finish);
      proc.removeListener("exit", exited);
      proc.stderr.removeListener("data", read);
      proc.stderr.resume();
      if (error) rejectUrl(error);
      else resolveUrl(url);
    }
    function exited(code, signal) {
      finish(new Error("Test browser exited before startup (" + (signal || code) + ").\n" + tail));
    }
    function read(chunk) {
      const output = tail + chunk;
      // A pipe can split a URL in the middle of the port or path.
      const endpoint = output.match(/DevTools listening on (ws:\/\/[^\s]+)[\r\n]/);
      tail = output.slice(-8192);
      if (endpoint) finish(null, endpoint[1]);
    }
    proc.once("error", finish);
    proc.once("exit", exited);
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", read);
  });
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
    { stdio: ["ignore", "ignore", "pipe"] }
  );

  async function close() {
    if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise(resolve => proc.once("exit", resolve));
      proc.kill();
      await exited;
    }
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // Windows file handle delay is harmless in temp
    }
  }

  try {
    const wsUrl = await waitForTestBrowser(proc);
    const httpBase = wsUrl.replace(/^ws:\/\//, "http://").replace(/\/devtools\/.*$/, "");
    return { bin, ...cdpPages(httpBase), close };
  } catch (error) {
    await close();
    throw error;
  }
}

export function cdpPages(httpBase) {
  async function newPage() {
    const resp = await fetch(`${httpBase}/json/new?about:blank`, { method: "PUT" }).catch(() =>
      fetch(`${httpBase}/json/new?about:blank`)
    );
    if (!resp.ok) throw new Error(`CDP /json/new failed (${resp.status})`);
    return attach(await resp.json());
  }

  async function findPages(timeoutMs = 5000) {
    // A stalled WebView can keep the socket open for minutes. Bound the
    // request itself so the caller's window discovery deadline still applies.
    const response = await fetch(httpBase + "/json/list", { signal: AbortSignal.timeout(timeoutMs) });
    return (await response.json()).filter((t) => t.type === "page");
  }

  async function waitForPage(match, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    let lastError = "";
    while (Date.now() < deadline) {
      try {
        const pages = await findPages(Math.max(1, Math.min(5000, deadline - Date.now())));
        const target = pages.find(match);
        if (target) return await attach(target);
        lastError = pages.map((p) => p.url).join(", ");
      } catch (error) {
        lastError = error.message;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("No matching calculator window appeared: " + lastError);
  }

  async function attach(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", (e) => rej(new Error("CDP WebSocket error: " + e.message)), { once: true });
    });

    let seq = 1;
    const inflight = new Map();
    const errors = [];
    ws.addEventListener("close", () => {
      for (const request of inflight.values()) request.reject(new Error("CDP target disconnected"));
      inflight.clear();
    });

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
      if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error("CDP target disconnected"));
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

    // Subscribe before the action. Never evaluate a success predicate in
    // the departing document, even if it briefly reports the same status.
    async function loadDuring(action, timeoutMs = 60_000) {
      let committed = false;
      let timer, message, closed;
      const loaded = new Promise((resolveLoad, rejectLoad) => {
        closed = () => rejectLoad(new Error("CDP target closed during navigation"));
        message = (ev) => {
          const msg = JSON.parse(String(ev.data));
          if (msg.method === "Page.frameNavigated" && !msg.params.frame.parentId) committed = true;
          if (committed && msg.method === "Page.loadEventFired") resolveLoad();
        };
        ws.addEventListener("message", message);
        ws.addEventListener("close", closed);
        timer = setTimeout(() => rejectLoad(new Error("No new document loaded within " + timeoutMs + " ms")), timeoutMs);
      });
      try {
        await Promise.all([loaded, action()]);
      } finally {
        clearTimeout(timer);
        ws.removeEventListener("message", message);
        ws.removeEventListener("close", closed);
      }
    }

    async function goto(url) {
      errors.length = 0;
      await loadDuring(() => send("Page.navigate", { url }));
    }

    async function evaluate(expression, userGesture = false) {
      const res = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        userGesture,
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
      targetId: target.id,
      disconnect: () => ws.close(),
      send,
      setViewport,
      loadDuring,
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

  return { newPage, findPages, waitForPage };
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function hitMiniShortcut(main) {
  await main.send("Page.bringToFront");
  const key = { key: "M", code: "KeyM", windowsVirtualKeyCode: 77, modifiers: 10 };
  await main.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await main.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

async function verifyRejectedMiniRoute(page, browser, host, layout) {
  await page.waitFor('document.documentElement.dataset.engineReady === "true"');
  const state = await page.evaluate(`(() => {
    const { host, layout, surface } = document.documentElement.dataset;
    const params = new URL(location.href).searchParams;
    const notice = document.getElementById("miniLaunchStatus");
    return { host, layout, surface, params: Object.fromEntries(params),
      scientific: !document.getElementById("tool-scientific").classList.contains("hidden"),
      notice: notice.dataset.i18n === "platform.miniRoute" && notice.offsetWidth > 0,
      nativeControls: !!document.querySelector("#miniPopoutBtn, #miniHeaderBar, #miniModePreference, #desktopAppKeyBox, #winCaptions")
    };
  })()`);
  assert(state.host === host && state.layout === layout && state.surface === "main" && state.scientific &&
    state.notice && !state.nativeControls && state.params.view === "scientific" && state.params.lang === "de" &&
    ["mini", "slot", "hist"].every(key => !(key in state.params)), "Legacy Mini route: " + JSON.stringify(state));
  const pageIds = async () => (await browser.findPages()).map(target => target.id).sort().join(",");
  const before = await pageIds();
  await hitMiniShortcut(page);
  assert(await pageIds() === before, "Browser Mini shortcut opened another window");
  assert(!await page.evaluate('Object.keys(localStorage).some(key => key.startsWith("pcalc:instrument:mini"))'),
    "Rejected Mini route created slot storage");
  assert(!page.getErrors().length, "Rejected Mini route errors: " + page.getErrors().join("\n"));
}

// Follow the launch button and shortcut into a second, independently booted surface.
// This flow runs against the packaged Tauri/WebView2 application.
export async function verifyMiniWindow(main, browser) {
  await main.evaluate('document.getElementById("tabStandardBtn").click()');
  await main.evaluate('document.getElementById("miniPopoutBtn").click()', true);
  const isMini = (target) => new URL(target.url).searchParams.get("mini") === "1";
  const mini = await browser.waitForPage(isMini);
  await mini.waitFor('document.documentElement?.dataset.surface === "mini" && document.documentElement?.dataset.engineReady === "true"');
  for (const attr of ["lang", "dir", "data-theme-pref"]) {
    const read = 'document.documentElement.getAttribute(' + JSON.stringify(attr) + ')';
    assert(await main.evaluate(read) === await mini.evaluate(read), "Mini lost " + attr);
  }
  await mini.evaluate(`for (const k of ["9", "mul", "7", "equals"]) document.querySelector('[data-std-key="' + k + '"]').click()`);
  await mini.waitFor('document.getElementById("stdDisplay").textContent.trim() === "63"');
  await main.waitFor('[...document.querySelectorAll("#historyList .history-result")].some(row => row.textContent === "63")');
  await main.evaluate(`for (const k of ["clear", "7", "mul", "7", "equals"]) document.querySelector('[data-std-key="' + k + '"]').click()`);
  await mini.waitFor('[...document.querySelectorAll("#historyList .history-result")].some(row => row.textContent === "49")');
  await mini.evaluate('document.getElementById("miniTabScientificBtn").click()');
  await mini.waitFor('document.getElementById("miniTabScientificBtn").getAttribute("aria-selected") === "true"');
  await mini.evaluate(`(() => {
    document.getElementById("sciHomeBtn").click(); document.querySelector('[data-app="calculate"]').click();
    const input = document.getElementById("sciExprInput");
    input.value = "9^2+7";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("sciEvalBtn").click();
  })()`);
  await mini.waitFor('document.getElementById("sciDisplay").textContent.trim() === "88"');
  assert(await mini.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Scientific Mini overflow");
  await hitMiniShortcut(main);
  await mini.waitFor('document.getElementById("sciDisplay").textContent.trim() === "88"');
  const miniTargets = (await browser.findPages()).filter(isMini);
  assert(miniTargets.length === 1 && miniTargets[0].id === mini.targetId, "Shortcut duplicated the Mini window");
  async function setMiniDefault(value) {
    await main.evaluate(`(() => { document.getElementById("settingsBtn").click();
      const choice = document.getElementById("settingsMiniModeSelect");
      choice.value = ${JSON.stringify(value)};
      choice.dispatchEvent(new Event("change", {bubbles:true})); })()`);
    const saved = 'window.__TAURI__.core.invoke("store_load", {name:"settings"}).then(r => JSON.parse(r.doc || "{}").miniDefaultMode)';
    await main.waitFor('Promise.resolve(' + saved + ').then(value => value === ' + JSON.stringify(value) + ')');
    await main.evaluate('document.getElementById("closeSettingsBtn").click()');
  }
  await setMiniDefault("scientific");
  await mini.evaluate('document.getElementById("miniNewBtn").click()', true);
  const second = await browser.waitForPage(target => isMini(target) && target.id !== mini.targetId);
  await second.waitFor('document.documentElement?.dataset.engineReady === "true" && document.getElementById("miniTabScientificBtn").getAttribute("aria-selected") === "true"');
  assert(new URL((await browser.findPages()).find(p => p.id === second.targetId).url).searchParams.get("slot") === "2", "Second Mini did not receive its own slot");
  await second.waitFor('[...document.querySelectorAll("#historyList .history-result")].some(row => row.textContent === "88")');
  await second.evaluate(`(() => {
    const row = [...document.querySelectorAll("#historyList .history-result")]
      .find(result => result.textContent === "88").closest("[data-entry-id]");
    row.querySelector("button.hcard-replay-btn[aria-label]:enabled").click();
  })()`);
  await second.waitFor('document.getElementById("sciExprInput").value === "9^2+7" && document.getElementById("sciDisplay").textContent.trim() === "88"');
  await second.evaluate('document.getElementById("miniHistoryBtn").click()');
  await second.waitFor('document.getElementById("historySection").offsetWidth > 0');
  async function closeMini(page) {
    try {
      await page.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown",
        {key:"w", ctrlKey:true, bubbles:true, cancelable:true})); true`);
    } catch (error) {
      if (error.message !== "CDP target disconnected") throw error;
      // Closing the target can disconnect its debugger before the input reply.
    }
    const deadline = Date.now() + 8000;
    while ((await browser.findPages()).some(target => target.id === page.targetId)) {
      if (Date.now() >= deadline) throw new Error("Mini close shortcut left its window open");
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    page.disconnect();
  }
  await closeMini(second);
  await setMiniDefault("standard");
  await mini.evaluate('document.getElementById("miniNewBtn").click()', true);
  const reused = await browser.waitForPage(target => isMini(target) && target.id !== mini.targetId);
  assert(new URL((await browser.findPages()).find(p => p.id === reused.targetId).url).searchParams.get("slot") === "2", "Closed Mini slot was not reused");
  await reused.waitFor('document.documentElement?.dataset.engineReady === "true" && document.getElementById("miniTabStandardBtn").getAttribute("aria-selected") === "true"');
  await closeMini(reused);
  const initialNative = await mini.evaluate('window.__TAURI__.core.invoke("get_launch_config")');
  assert(initialNative.mini && initialNative.alwaysOnTop === false, "Mini window must open unpinned by default");
  for (const pinned of [true, false]) {
    await mini.evaluate('document.getElementById("miniPinBtn").click()');
    await mini.waitFor('document.getElementById("miniPinBtn").getAttribute("aria-pressed") === "' + pinned + '"');
    const native = await mini.evaluate('window.__TAURI__.core.invoke("get_launch_config")');
    assert(native.mini && native.alwaysOnTop === pinned, "Native pin state disagrees with Mini button");
    if (pinned) {
      const ratio = await mini.evaluate(`(() => {
        const style = getComputedStyle(document.getElementById("miniPinBtn"));
        const luminance = color => color.match(/[0-9.]+/g).slice(0,3).map(Number).map(v => {
          const s = v / 255;
          return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
        }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        if (style.backgroundColor === "rgba(0, 0, 0, 0)") return 0;
        const a = luminance(style.color), b = luminance(style.backgroundColor);
        return (Math.max(a,b) + .05) / (Math.min(a,b) + .05);
      })()`);
      assert(ratio >= 4.5, "Pinned Mini caption contrast: " + ratio);
    }
  }
  const invalidDoc = await mini.evaluate('window.__TAURI__.core.invoke("store_load", { name: "invalid" }).then(() => null, error => String(error))');
  assert(invalidDoc === "unknown_doc", "Invalid desktop read did not reach the framework error callback");
  await mini.evaluate('document.getElementById("miniFullAppBtn").click()', true);
  await main.waitFor("document.hasFocus()");
  await main.evaluate('document.getElementById("tabScientificBtn").click()');
  await main.waitFor('[...document.querySelectorAll("#historyList .history-result")].some(row => row.textContent === "88")');
  await mini.evaluate('document.getElementById("miniTabStandardBtn").click()');
  assert(await mini.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Standard Mini overflow");
  assert(!mini.getErrors().length, "Mini errors: " + mini.getErrors().join("\n"));
  return mini;
}

const instrumentViews=["calculate","graph","sheet","conic","dynamic","projected","recursion","inequality","stat","distribution","matrix","equation"];
async function visitView(page,id) {
  if(instrumentViews.includes(id)) {
    await page.evaluate('document.getElementById("sciHomeBtn").click();document.querySelector(' + JSON.stringify('[data-app="'+id+'"]')+').click()');
  } else await page.evaluate('document.getElementById('+JSON.stringify(id)+').click()');
}

async function assertZeroRawI18nKeys(page, contextLabel) {
  const tabs = [
    "tabStandardBtn",
    "tabScientificBtn",
    ...instrumentViews,
    "tabProgrammerBtn",
    "tabUnitsBtn",
    "tabDateBtn",
    "tabPercentBtn",
  ];
  for (const tab of tabs) {
    await visitView(page,tab);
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
    await page.waitFor(`document.documentElement?.dataset.engineReady === "true"`);

    const engineMode = await page.evaluate(`document.documentElement.dataset.engineMode`);
    assert(engineMode === "worker", `Expected served engineMode="worker", got "${engineMode}"`);

    // Assert zero raw i18n dotted keys across all tools and Scientific modes on Served PWA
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
    await page.waitFor(`document.getElementById("dockMemoryCount").textContent.includes("1 / 20")`);

    // Test Scientific Calculator (sin(30) + cos(90) + tan(45) = 1.5, plus bare-digit typing stays in Scientific, plus span error on tan(90))
    await page.evaluate(`(() => {
      document.getElementById("tabScientificBtn").click();
      document.getElementById("sciHomeBtn").click(); document.querySelector('[data-app="calculate"]').click();
      document.activeElement?.blur?.();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }));
    })()`);
    await page.waitFor(`!document.getElementById("tool-scientific").classList.contains("hidden") && document.getElementById("sciExprInput").value === "1"`);
    await page.evaluate(`(() => {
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

    // Exercise the twelve-app instrument through its physical controls and live Rust engine.
    await verifyScientificUi(page);
    await verifyScientificContinuation(browser);
    await verifyScientificAssignment(browser);
    await verifyGraphTrace(browser);
    await verifyGraphVariables(browser);
    await verifyScientificStartup(browser);
    await verifyArabicExpressions(browser);
    await verifyInstrumentSession(browser);
    await verifyOfflineUpdate(launchCdpBrowser);
    await verifyPhoneWorkspaces(browser);

    // Test Countdown + 42-cell mini calendar
    await page.evaluate(`(() => {
      document.getElementById("tabDateBtn").click();
      document.getElementById("cdLabel").value = "Review";
      const t = document.getElementById("cdTarget");
      t.value = "2026-12-28";
      t.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await page.waitFor(`document.querySelectorAll("#cdCalGrid .mini-cal-cell").length === 42 && document.getElementById("cdClock").textContent !== "—"`);
    await page.waitFor('document.getElementById("cdStatus").textContent === "Review · until 2026-12-28 00:00:00 (Monday)"');
    assert(await page.evaluate(`(() => {
      const cal = document.getElementById("cdCal").getBoundingClientRect();
      const well = document.querySelector("#card-countdown .right-panel").innerText;
      const liveFormulas = document.querySelectorAll(".live-formula, .live-result").length;
      return liveFormulas === 0 && !well.includes("Unix time") && !well.includes("minutes") && cal.top >= 0 && cal.bottom <= innerHeight;
    })()`), "Countdown must have ZERO LIVE FORMULA panels with the entire calendar above the fold");

    // Test Date Difference (2024-01-01 -> 2024-12-31 = 365 days) via DCT mode pill strip
    await page.evaluate(`(() => {
      document.querySelector('#dctModeStrip [data-dct-mode="between"]').click();
      const s = document.getElementById("betweenStart");
      const e = document.getElementById("betweenEnd");
      s.value = "2024-01-01";
      e.value = "2024-12-31";
      s.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcBetweenBtn").click();
    })()`);
    await page.waitFor(`document.getElementById("betweenResult").textContent.includes("365 days")`);

    // Switch to Percentage tab & test Percentage Change + Visual Ratio Bar + Tip & Bill Split
    await page.evaluate(`document.getElementById("tabPercentBtn").click()`);
    await page.evaluate(`(() => {
      document.querySelector('#pctModeStrip [data-pct-mode="change"]').click();
      const a = document.getElementById("changeOrig");
      const b = document.getElementById("changeNew");
      a.value = "150";
      b.value = "180";
      a.dispatchEvent(new Event("input", { bubbles: true }));
      b.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("calcChangeBtn").click();
    })()`);
    await page.waitFor(`document.getElementById("changeResult").textContent.includes("20.00% increase")`);

    const liveFormulaCount = await page.evaluate(`document.querySelectorAll(".live-formula, .live-result").length`);
    assert(liveFormulaCount === 0, `Expected 0 LIVE FORMULA panels app-wide, found ${liveFormulaCount}`);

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

    // Verify the visible app identity matches the version of this build.
    const footerText = await page.evaluate(`document.getElementById("appFooter")?.textContent || ""`);
    assert(
      footerText.includes("Portable Calculator Tool") &&
        footerText.includes(APP_VERSION) &&
        footerText.includes("CipherVaults") &&
        !footerText.includes("Mohamed Sayed"),
      `Footer missing expected text: "${footerText}"`
    );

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

    // Verify zero horizontal overflow at 390px phone width across ar (RTL), de, and ja on all 6 tools and 6 scientific modes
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
        ...instrumentViews,
        "tabProgrammerBtn",
        "tabUnitsBtn",
        "tabDateBtn",
        "tabPercentBtn",
      ]) {
        await visitView(page,tabBtn);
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

    // Check zero horizontal overflow across 360, 390, 440, 1280 on all 6 tools and 6 scientific modes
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
        ...instrumentViews,
        "tabProgrammerBtn",
        "tabUnitsBtn",
        "tabDateBtn",
        "tabPercentBtn",
      ]) {
        await visitView(page,tabBtn);
        if (vp.width === 390 && tabBtn === "tabScientificBtn") await verifyEnlargedInstrument(page);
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

    for (const [layout, viewport, mini] of [
      ["desktop", { width: 1280, height: 800 }, "1&slot=49"],
      ["phone", { width: 390, height: 844, mobile: true }, "49"],
    ]) {
      const route = await browser.newPage();
      try {
        await route.setViewport(viewport);
        await route.goto(server.url + "/index.html?mini=" + mini + "&hist=1&view=standard&lang=de");
        await verifyRejectedMiniRoute(route, browser, "browser_pwa", layout);
      } finally {
        await route.close();
      }
    }

    // 3. HARD Desktop-CSP (`connect-src 'none'`) simulation + zero-raw-key DOM assertion
    const desktopCspPage = await browser.newPage();
    await desktopCspPage.setViewport({ width: 1280, height: 800 });
    await desktopCspPage.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `const documents = new Map();
      window.__TAURI__ = {
        core: {
          invoke: async (cmd, args) => {
            if (cmd === "get_launch_config") return { mini: false, view: "date", alwaysOnTop: false };
            if (cmd === "is_smoke_test") return null;
            if (cmd === "appkey_status") return { supported: true, enabled: false, command: null, message: "Default" };
            if (cmd === "store_load") {
              const doc = documents.get(args.name) ?? null;
              return { name: args.name, status: doc === null ? "empty" : "ok", readOnly: false, doc };
            }
            if (cmd === "store_save" || cmd === "store_save_if") {
              if (cmd === "store_save_if" && (documents.get(args.name) ?? null) !== args.expected) {
                return { ok: false, error: "conflict" };
              }
              documents.set(args.name, args.json);
              return { ok: true, doc: args.json };
            }
            if (cmd === "engine_call" && args?.op === "settings.validate") {
              const doc = JSON.parse(args.req);
              const valid = doc.schemaVersion === 2 && ["high", "normal", "system"].includes(doc.contrast);
              return JSON.stringify(valid ? { ok: "true", result: { doc, schemaVersion: 2 } }
                : { ok: "false", error: { code: "invalid_document" } });
            }
            if (cmd === "engine_call" && args?.op === "meta.versions") {
              return JSON.stringify({ ok: "true", result: { api: 1, app: ${JSON.stringify(APP_VERSION)}, historySnapshotField: "instrumentState", engines: { dateCore: "1.0.0", percentCore: "2.3.0", calcNum: "1.0.0", calcCore: "1.0.0", unitsCore: "1.0.0", graphCore: "1.0.0" } } });
            }
            return JSON.stringify({ ok: "false", error: { code: "stub", field: null, message: "stub" } });
          }
        }
      };
      window.__TAURI_INTERNALS__ = { invoke: window.__TAURI__.core.invoke };`,
    });
    await desktopCspPage.goto(`${desktopCspServer.url}/index.html`);
    await desktopCspPage.waitFor(`document.documentElement?.dataset.engineReady === "true" &&
      document.documentElement.dataset.engineMode === "tauri" && document.documentElement.dataset.host === "native_desktop"`);
    // Change languages in place under the strict desktop CSP, including RTL.
    for (const loc of [...SHIPPING_LOCALES, "en-XA", "ar-XB"]) {
      if (loc === "en-XA" || loc === "ar-XB") {
        // The preference picker lists the twelve shipping translations. Exercise QA
        // pseudo-locales through their supported launch parameter under the same CSP.
        await desktopCspPage.goto(desktopCspServer.url + "/index.html?lang=" + loc);
        await desktopCspPage.waitFor('document.documentElement?.dataset.engineReady === "true"');
      } else {
        await desktopCspPage.evaluate(`(() => {
          document.getElementById("settingsBtn").click();
          const sel = document.getElementById("settingsLangSelect");
          sel.value = "${loc}";
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          document.getElementById("closeSettingsBtn").click();
        })()`);
      }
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
    await prepaintPage.waitFor(`document.documentElement?.dataset.engineReady === "true"`);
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
    await singlePage.goto(pathToFileURL(OUT_SINGLE).href + "?mini=1&slot=49&hist=1&view=standard&lang=de");
    await verifyRejectedMiniRoute(singlePage, browser, "single_file", "desktop");
    await singlePage.goto(pathToFileURL(OUT_SINGLE).href + "?lang=en");
    await singlePage.waitFor(`document.documentElement?.dataset.engineReady === "true"`);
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

    await singlePage.evaluate('tabScientificBtn.click(); sciHomeBtn.click()');
    await singlePage.waitFor('sciHomeGrid.querySelector("[data-app=graph3d]")?.dataset.option === "9"');
    for (const type of ["keyDown","keyUp"]) await singlePage.send("Input.dispatchKeyEvent",
      {type, key:"9", code:"Digit9", windowsVirtualKeyCode:57});
    const scope = "#sciWbSolverPane ";
    await singlePage.waitFor('document.querySelector("#card-scientific").dataset.lcdApp === "graph3d"');
    await singlePage.evaluate(`(() => {
      const kind = document.querySelector("${scope}[data-g3-field=kind]");
      kind.value = "sphere"; kind.dispatchEvent(new Event("change",{bubbles:true}));
      document.querySelector("${scope}[data-g3-action=draw]").click();
    })()`);
    await singlePage.waitFor('document.querySelector("#card-scientific").dataset.lcdTab === "graph"');
    await singlePage.evaluate('document.querySelector("#sciWbSolverPane [data-g3-tab=slice]").click()');
    await singlePage.waitFor('[sciLcdViewport,sciWbSolverPane].every(el => el.querySelector("[data-g3-section=\\\"0\\\"] [data-g3-result=radius]")?.textContent === "3")');
    await assertZeroRawI18nKeys(singlePage, "Single-file 3D Graph");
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
    await rescuePage.waitFor(`document.documentElement?.dataset.engineReady === "error"`);
    const rescueVisible = await rescuePage.evaluate(
      `!document.getElementById("rescuePanel").classList.contains("hidden") && document.getElementById("mainWorkspace").classList.contains("hidden")`
    );
    assert(rescueVisible, "No-WASM rescue view did not activate cleanly when WebAssembly is unavailable");
    await rescuePage.close();

    console.log(
      "browser-boot OK: served PWA (Web Worker WASM) + Desktop-CSP connect-src 'none' (0 raw i18n keys) + rejected browser Mini routes and confirmed migration + single-file file:// HTML + live Standard/Scientific/Date/Percent ops + 0 overflow (360/390/440/1280px) + 0 console/page errors + no-WASM rescue view verified."
    );
  } finally {
    await browser.close();
    await desktopCspServer.close();
    await server.close();
  }
}

const isMain = process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runBootTests().catch((err) => {
    console.error(`browser-boot FAIL: ${err.stack || err.message}`);
    process.exit(1);
  });
}

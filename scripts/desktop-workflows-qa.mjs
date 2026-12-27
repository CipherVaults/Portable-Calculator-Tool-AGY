// Run after the release build. The QA identifier and store isolate single-instance
// forwarding from the owner's calculator and Windows Calculator-key registration.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { observeSound } from "./key-sound-qa.mjs";
import { cdpPages } from "./browser-boot.mjs";
import { HOME_TILE_OVERFLOW } from "./scientific-ui-qa.mjs";
import { chapterOrder, languageMenu } from "../Documentation/manual-source/examples.mjs";

const exe = fileURLToPath(new URL("../target/release/portable-calculator-tool.exe", import.meta.url));
const proof = resolve(process.argv[2] || "target/visual-qa/desktop-workflows");
mkdirSync(proof, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "pcalc-workflows-"));
const socket = createServer();
socket.listen(0, "127.0.0.1");
await once(socket, "listening");
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--mute-audio --remote-debugging-port=" + port + " --remote-debugging-address=127.0.0.1" };
const start = performance.now();
const app = spawn(exe, ["--visual-qa", "--view=standard"], { env, windowsHide: true, stdio: "ignore" });
const exit = once(app, "exit");
const browser = cdpPages("http://127.0.0.1:" + port);
const pages = [];
const ready = 'document.documentElement?.dataset?.engineReady === "true" && document.documentElement?.dataset?.engineMode === "tauri"';
const saved = 'window.__TAURI__.core.invoke("store_load",{name:"settings"}).then(r=>JSON.parse(r.doc))';
const receipt = { exeSha256: createHash("sha256").update(readFileSync(exe)).digest("hex"), scenes: [] };

async function attach(match, calculator = true) {
  const page = await browser.waitForPage(match, 30000);
  pages.push(page);
  if (calculator) await page.waitFor(ready);
  return page;
}

async function click(page, selector) {
  const node = "document.querySelector(" + JSON.stringify(selector) + ")";
  await page.waitFor(node + "?.getClientRects().length > 0");
  await page.evaluate(node + ".click()", true);
}

async function capture(page, name) {
  await page.send("Page.bringToFront");
  await page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
  const data = await page.screenshotBase64();
  assert(data.length > 4000, "Missing painted content for " + name);
  writeFileSync(join(proof, name + ".png"), Buffer.from(data, "base64"));
  assert.deepEqual(page.getErrors(), [], name);
  const info = await page.evaluate("({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,lang:document.documentElement.lang,theme:document.documentElement.dataset.theme,contrast:document.documentElement.dataset.contrast})");
  receipt.scenes.push({ name, ...info });
  console.log(name, JSON.stringify(info));
}

async function closeWindow(page) {
  await page.evaluate('setTimeout(()=>window.__TAURI__.core.invoke("window_close"),40)');
  for (let i = 0; i < 100; i++) {
    if (!(await browser.findPages()).some(p => p.id === page.targetId)) return;
    await delay(50);
  }
  throw Error("Native window did not close");
}

// A fast series of Calculator-key commands may arrive while WebView2
// is creating the next standby. Every request must finish, even the ones
// that arrive during another build. Use the same isolated QA namespace.
async function checkLaunchBurst(main) {
  const modes = ["standard", "scientific", "standard", "scientific"];
  const commands = modes.map(mode => spawn(exe, ["--visual-qa", "--mini", "--view=" + mode],
    { env, windowsHide: true, stdio: "ignore" }));
  try {
    const exits = Promise.all(commands.map(proc => once(proc, "exit").then(([code]) => code)));
    const requests = [main.evaluate('window.__TAURI__.core.invoke("open_new_mini_window",{view:"standard"})')];
    const spawned = [...modes, "standard"];
    const slots = spawned.map((_, index) =>
      attach(t => new URL(t.url).searchParams.get("slot") === String(index + 1)));
    assert.deepEqual(await Promise.race([exits, delay(10000, [])]), modes.map(() => 0));
    await Promise.all(requests);
    const opened = await Promise.all(slots);
    const actual = await Promise.all(opened.map(async page => {
      await page.waitFor("document.documentElement.dataset.activeTool === new URL(location.href).searchParams.get('view')");
      assert.deepEqual(page.getErrors(), []);
      return page.evaluate("document.documentElement.dataset.activeTool");
    }));
    assert.deepEqual(actual.slice().sort(), spawned.sort());
    assert.equal(new Set(opened.map(p => p.targetId)).size, spawned.length);
    await Promise.all(opened.map(closeWindow));
    return actual;
  } finally {
    for (const proc of commands) if (proc.exitCode === null) proc.kill();
  }
}

async function verifyLaunch(page, name) {
  await page.waitFor('performance.getEntriesByType("mark").some(m=>m.name.startsWith("pcalc:reveal-"))');
  const bounds = 'screenX>=screen.availLeft-1 && screenY>=screen.availTop-1 && ' +
    'screenX+outerWidth<=screen.availLeft+screen.availWidth+1 && screenY+outerHeight<=screen.availTop+screen.availHeight+1';
  await page.waitFor(bounds);
  const geometry = await page.evaluate('[screenX,screenY,outerWidth,outerHeight,screen.availLeft,screen.availTop,screen.availWidth,screen.availHeight]');
  receipt.launchBounds ??= {};
  receipt.launchBounds[name] = geometry;
}

async function verifyDesktopReport(main, mini) {
  await click(main, "[data-settings-target=diagnostics]");
  const inspect = 'window.__TAURI__.core.invoke("desktop_diagnostics",{action:"inspect"})';
  assert.deepEqual(await main.evaluate(inspect), { enabled: true, previous: null });
  await click(main, "#diagnosticReview");
  await main.waitFor("document.activeElement?.id==='diagnosticReport' && diagnosticReport.value.length>0");
  const data = await main.evaluate("JSON.parse(diagnosticReport.value)");
  assert.equal(data.engine, "tauri");
  assert.equal(data.host, "native_desktop");
  assert.equal(data.nativeStatus, "on");
  assert.equal(data.window, "main");
  assert.equal(data.phase, "ready");
  assert(data.engineRoundTrip.samples > 0);
  assert.match(data.build, /^[0-9a-f]{16}$/);
  assert.deepEqual(data.incidents, []);
  receipt.reportBuild = data.build;
  await capture(main, "diagnostics-native");
  // Intercept the download before the OS file picker. Chromium checks the
  // actual downloaded bytes in diagnostics-qa. This profile has no user data.
  await main.evaluate(`window.savedPreview = new Promise(resolve => {
    let blob;
    const original = URL.createObjectURL;
    URL.createObjectURL = value => {
      if (value.type.startsWith("application/json")) {
        blob = value;
        URL.createObjectURL = original;
      }
      return original.call(URL, value);
    };
    document.addEventListener("click", function intercept(event) {
      const link = event.target.closest("a[download]");
      if (!link) return;
      event.preventDefault();
      document.removeEventListener("click", intercept, true);
      blob.text().then(text => resolve([link.download, text === diagnosticReport.value]));
    }, true);
  }); true`);
  await click(main, "#diagnosticSave");
  assert.deepEqual(await main.evaluate("window.savedPreview"), ["PCT-diagnostics.json", true]);
  await click(main, "#recordDiagnostics");
  await main.waitFor("!recordDiagnostics.disabled && !recordDiagnostics.checked && diagnosticReport.value === ''");
  assert.equal((await mini.evaluate(inspect)).enabled, false);
  await click(main, "#diagnosticClear");
  await main.waitFor("!diagnosticClear.disabled && diagnosticStatus.textContent.length>0");
  assert.equal((await mini.evaluate(inspect)).enabled, false);
  await click(main, "#recordDiagnostics");
  await main.waitFor("!recordDiagnostics.disabled && recordDiagnostics.checked");
  assert.equal((await mini.evaluate(inspect)).enabled, true);
}

// A Mini has no companion legend. Confirm that the formula painted
// on the instrument and the answer in its table agree after editing.
async function verifyMiniPowers(page) {
  await click(page, '#sciHomeGrid [data-app="graph"]');
  await click(page, '[data-key-id="prev"]');
  await page.waitFor('document.querySelector(".lcd-content [data-graph-field=y2]")');
  await page.evaluate(`["x^2^3", "(x^2)^3", "1e−3*x"].forEach((formula, i) => {
    const field = document.querySelector(".lcd-content [data-graph-field=y" + i + "]");
    field.value = formula;
    field.dispatchEvent(new Event("input", {bubbles:true}));
  })`);
  await click(page, '[data-key-id="exe"]');
  await page.waitFor('document.querySelector(".lcd-content .ig-window[data-review]") !== null');
  await click(page, '[data-key-id="exe"]');
  const chart = 'document.querySelector(".lcd-content .ig-canvas:not([aria-busy=true])")';
  await page.waitFor(chart + " !== null");
  const label = await page.evaluate(chart + '.getAttribute("aria-description")');
  assert.equal(label, "y₁  x^(2³) · y₂  (x²)³ · y₃  1e−3×x");
  await capture(page, "scientific-mini-powers");
  await click(page, '[data-key-id="next"]');
  const row = 'document.querySelector(".lcd-content tr[data-row=\'3\']")';
  await page.waitFor(row + "?.cells.length === 4");
  const numbers = await page.evaluate("Array.from(" + row + ".cells, c => Number(c.textContent))");
  assert.deepEqual(numbers, [.5, .00390625, .015625, .0005]);
  receipt.miniPowers = { label, numbers };
  await capture(page, "scientific-mini-power-table");
  await click(page, '[data-key-id="home"]');
}

async function verifyMiniEndpoint(page) {
  const key = id => click(page, '[data-key-id="' + id + '"]');
  await click(page, '#sciHomeGrid [data-app="calculate"]');
  await key("tools");
  await click(page, '#sciLcdMenu [aria-label="Calculus"]');
  await page.waitFor('document.querySelector("#sci-calculus-action")');
  await page.evaluate(`(() => {
    for (const [name, value] of Object.entries({ action:"integral", expression:"1/sqrt(x)", a:"0", b:"1" })) {
      const node = document.getElementById("sci-calculus-" + name);
      node.value = value;
      node.dispatchEvent(new Event(name === "action" ? "change" : "input", { bubbles:true }));
    }
  })()`);
  await key("exe");
  await page.waitFor('document.querySelector("[data-area-open]")');
  await capture(page, "scientific-mini-endpoint");
  await click(page, "[data-area-open]");
  assert.equal(await page.evaluate('document.querySelector("#sci-calculus-action").value'), "improperIntegral");
  assert.equal(await page.evaluate('document.querySelector("#sci-calculus-expression").value'), "1/sqrt(x)");
  assert.equal(await page.evaluate('document.querySelector(".lcd-content .area-result") === null'), true);
  await key("exe");
  const result = 'document.querySelector(".lcd-content [data-area-status=converged] bdi")';
  await page.waitFor(result + " !== null");
  receipt.miniEndpoint = await page.evaluate(result + ".textContent");
  assert(Math.abs(Number(receipt.miniEndpoint) - 2) < 1e-10, receipt.miniEndpoint);
  await capture(page, "scientific-mini-improper");
  await key("home");
}

async function verifyPercentageChange(page) {
  await click(page, "#tabPercentBtn");
  await page.waitFor('document.getElementById("changeOrig").getClientRects().length > 0');
  await page.evaluate(`(() => {
    for (const [id, value] of [["changeOrig", "9007199254740992"], ["changeNew", "9007199254740993"]]) {
      const field = document.getElementById(id);
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  })()`);
  const up = "+1.11022302462515654042363166809082e-14%";
  await page.waitFor('changePreciseValue.textContent === ' + JSON.stringify(up));
  assert.ok(await page.evaluate("changePrecision.open && changeDeltaChip.textContent === '▲ +1'"));
  await capture(page, "percentage-change");
  await click(page, "#calcChangeBtn");
  await page.waitFor('Array.from(document.querySelectorAll("#historyList .history-result")).some(n => n.textContent === ' +
    JSON.stringify(up) + ')');
  await click(page, "#swapChangeBtn");
  await page.waitFor('changePreciseValue.textContent === "-1.110223024625156417164115227307739e-14%"');
  assert.equal(await page.evaluate("changeDeltaChip.textContent"), "▼ −1");
  await click(page, "#resetChangeBtn");
  await page.waitFor('changePrecision.hidden && changePreciseValue.textContent === ""');
}

async function verifyMiniLists(page) {
  const key = id => click(page, '[data-key-id="' + id + '"]');
  const run = async (source, expected) => {
    await key("ac");
    await page.evaluate(`(() => {
      sciExprInput.value = ${JSON.stringify(source)};
      sciExprInput.dispatchEvent(new Event("input", { bubbles:true }));
    })()`);
    await key("exe");
    if (expected) {
      await page.waitFor("!sciDisplay.hidden && sciDisplay.textContent === " + JSON.stringify(expected));
      assert.equal(await page.evaluate("sciError.classList.contains('hidden')"), true);
    } else {
      await page.waitFor('sciExprInput.getAttribute("aria-invalid") === "true"');
    }
  };
  await run("{30,45,60}→List 1", "{30, 45, 60}");
  await run("sin(List 1)", "{0.5, 0.707106781186547524400844362104849, 0.8660254037844386467637231707529362}");
  await capture(page, "scientific-mini-sine");
  await run("tan({0,90})→List 1");
  assert.match(await page.evaluate("sciError.textContent"), /Item 2\b/);
  await capture(page, "scientific-mini-list-error");
  await run("List 1", "{30, 45, 60}");
  await run("sin({-1e-50,0,30})", "{-1.745329251994329576923690768488613e-52, 0, 0.5}");
  await run("Seq(X,X,1,31)^2", "{" + Array.from({ length: 31 }, (_, i) => (i + 1) ** 2).join(", ") + "}");
  assert(await page.evaluate("sciDisplay.scrollWidth <= sciDisplay.clientWidth + 1"));
  await capture(page, "scientific-mini-squares");
  await run("List Ans[31]", "961");
  receipt.miniListLast = await page.evaluate("sciDisplay.textContent");
  await key("ac");
}

async function verifyPower(page, name) {
  await page.send("Page.bringToFront");
  if (name === "main") await page.evaluate("(" + observeSound.toString() + ")()");
  else {
    // First-use bank decoding can complete after the digit reaches the
    // worksheet. Observe from the start and account for that pair first.
    await page.waitFor("window.keyProbe.starts.length === 2");
    receipt.firstStroke = await page.evaluate("window.keyProbe.starts.splice(0)");
    assert.equal(receipt.firstStroke.length, 2);
    assert.notEqual(receipt.firstStroke[0].id, receipt.firstStroke[1].id);
    assert(receipt.firstStroke[0].level > receipt.firstStroke[1].level);
  }
  const sheet = 'document.getElementById("sciExprInput").value';
  const draft = await page.evaluate(sheet);
  const power = 'document.getElementById("sciLcd").dataset.power';
  const visible = '!!document.querySelector("#sciLcd[data-signature]")';
  const cap = id => '[data-key-id="' + id + '"]';
  await click(page, cap("shift"));
  await click(page, cap("ac"));
  assert.equal(await page.evaluate(power), "off");
  assert.equal(await page.evaluate(visible), true);
  await capture(page, name + "-signature");
  await pressDigit(page, "2");
  await page.waitFor("window.keyProbe.starts.length === 2");
  assert.equal(await page.evaluate(sheet), draft);
  await page.waitFor("!" + visible);
  await page.waitFor('getComputedStyle(document.querySelector(".lcd-signature")).visibility === "hidden"');
  const point = await page.evaluate('(() => { const b = document.querySelector("[data-key-id=ac]").getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()');
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1, buttons: 1 });
  await page.waitFor('!!document.querySelector("[data-key-id=ac].is-key-held")');
  assert.equal(await page.evaluate("window.keyProbe.starts.length"), 3);
  await capture(page, name + "-held-off");
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1, buttons: 0 });
  assert.equal(await page.evaluate(power), "off");
  const results = await page.evaluate("window.keyProbe.starts");
  assert.equal(results.length, 4);
  assert.notEqual(results[2].id, results[3].id);
  assert(results[3].level > 0 && results[3].level <= results[2].level * .51);
  assert.deepEqual(await page.evaluate("window.keyProbe.failures"), []);
  await click(page, cap("on"));
  assert.equal(await page.evaluate(power), "on");
  assert.equal(await page.evaluate(sheet), draft);
  await click(page, cap("shift"));
  await click(page, cap("ac"));
  await click(page, cap("on"));
  assert.equal(await page.evaluate(visible), false);
  assert.equal(await page.evaluate(sheet), draft);
  receipt[name + "Sounds"] = results;
  console.log(name, "power OK. Separate keydown and release signals with LCD off, immediate wake and draft retained.");
}

async function pressDigit(page, key) {
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", {type, key, code:"Digit" + key, windowsVirtualKeyCode:key.charCodeAt(0)});
  }
}

async function calculatorKey(slot, view) {
  // The registered AppKey command line is "<exe> --mini". --visual-qa
  // selects the isolated instance's namespace on both sides of this launch.
  const secondary = spawn(exe, ["--visual-qa", "--mini"], { env, windowsHide: true, stdio: "ignore" });
  const exited = once(secondary, "exit");
  try {
    const mini = await attach(t => new URL(t.url).searchParams.get("slot") === String(slot));
    await mini.waitFor("document.documentElement.dataset.activeTool === " + JSON.stringify(view));
    assert.equal((await Promise.race([exited, delay(3000, [-1])]))[0], 0);
    return mini;
  } finally {
    if (secondary.exitCode === null) secondary.kill();
  }
}

try {
  const main = await attach(t => new URL(t.url).hostname === "tauri.localhost"
    && !new URL(t.url).searchParams.has("mini") && !new URL(t.url).searchParams.has("standby"));
  receipt.launchToObservedReadyMs = Math.round(performance.now() - start);
  await verifyLaunch(main, "main");
  const basic = await calculatorKey(1, "standard");
  await verifyLaunch(basic, "basic");
  await pressDigit(basic, "7");
  await basic.waitFor('stdDisplay.textContent.trim() === "7"');
  await click(basic, '[data-std-key="clear"]');
  await click(basic, "#miniHistoryBtn");
  await basic.waitFor(saved + ".then(s=>s.miniBasicHistoryOpen===true)");
  await capture(basic, "basic-mini-history");
  await click(main, "#settingsBtn");
  await verifyDesktopReport(main, basic);
  await click(main, '[data-settings-target="appearance"]');
  await capture(main, "settings-terminal");
  for (const theme of ["daylight", "retro"]) {
    await click(main, '[data-theme-choice="' + theme + '"]');
    await main.waitFor("document.documentElement.dataset.theme === " + JSON.stringify(theme));
    await capture(main, "settings-" + theme);
  }
  await click(main, '[data-theme-choice="terminal"]');
  await click(main, '[data-settings-target="workspace"]');
  await click(main, '[data-mini-mode-choice="scientific"]');
  await main.waitFor(saved + '.then(s=>s.miniDefaultMode==="scientific")');
  await click(main, "#closeSettingsBtn");
  const sci = await calculatorKey(2, "scientific");
  await verifyLaunch(sci, "scientific");
  assert.equal(await sci.evaluate('document.querySelector("#card-scientific").dataset.lcdApp'), "calculate");
  assert.equal(await sci.evaluate('!!document.getElementById("sciHomeGrid")'), false);
  await sci.evaluate("(" + observeSound.toString() + ")()");
  await pressDigit(sci, "1");
  await sci.waitFor('sciExprInput.value === "1"');
  await verifyPower(sci, "mini");
  await click(main, "#tabScientificBtn");
  await main.waitFor('document.documentElement.dataset.activeTool === "scientific"');
  await verifyPower(main, "main");
  await click(main, "#tabStandardBtn");
  await click(sci, '[data-key-id="home"]');
  await sci.waitFor('document.querySelectorAll("#sciHomeGrid [data-app]").length === 19 && sciHomeGrid.querySelector("[data-app=base]") && sciHomeGrid.querySelector("[data-app=settings]") && sciHomeGrid.querySelector("[data-app=graph3d]") && sciHomeGrid.querySelector("[data-app=geometry]")');
  assert.deepEqual(await sci.evaluate(HOME_TILE_OVERFLOW), [], "Scientific Mini HOME icons and labels must stay inside their tiles");
  await capture(sci, "scientific-mini-home");
  receipt.dualSlots = (await browser.findPages()).map(t => new URL(t.url).searchParams.get("slot")).filter(Boolean).sort();
  assert.deepEqual(receipt.dualSlots, ["1", "2"]);
  await capture(basic, "dual-basic");
  await capture(sci, "dual-scientific");
  await verifyMiniPowers(sci);
  await verifyMiniEndpoint(sci);
  await click(sci, '[data-app="calculate"]');
  await verifyMiniLists(sci);
  await click(sci, '[data-key-id="format"]');
  await capture(sci, "scientific-mini-format");
  await delay(500);
  await sci.evaluate('window.__TAURI__.core.invoke("window_resize_mini",{mode:"scientific-drag",width:292,height:655})');
  try {
    await sci.waitFor(saved + ".then(s=>s.miniSciWidth===innerWidth && s.miniSciHeight===innerHeight)");
  } catch (error) {
    console.error("Settled native geometry", await sci.evaluate(saved + ".then(s=>({client:[innerWidth,innerHeight],saved:[s.miniSciWidth,s.miniSciHeight],dpi:devicePixelRatio}))"));
    throw error;
  }
  const size = await sci.evaluate("[innerWidth,innerHeight]");
  await closeWindow(sci);
  const reopened = await calculatorKey(2, "scientific");
  await verifyLaunch(reopened, "restored");
  assert.deepEqual(await reopened.evaluate("[innerWidth,innerHeight]"), size);
  receipt.restoredScientificSize = size;
  await closeWindow(reopened);
  await closeWindow(basic);
  await click(main, "#settingsBtn");
  await click(main, '[data-settings-target="workspace"]');
  await click(main, '[data-mini-mode-choice="standard"]');
  await main.waitFor(saved + '.then(s=>s.miniDefaultMode==="standard")');
  await click(main, "#closeSettingsBtn");
  const resumed = await calculatorKey(1, "standard");
  await resumed.waitFor('document.getElementById("miniHistoryBtn").getAttribute("aria-pressed")==="true"');
  receipt.restoredBasic = await resumed.evaluate('({width:innerWidth,height:innerHeight,history:new URL(location.href).searchParams.get("hist")})');
  assert.equal(receipt.restoredBasic.history, "1");
  await closeWindow(resumed);
  if (process.argv.includes("--stress")) {
    receipt.bursts = [];
    for (let i = 0; i < 3; i++) {
      if (i === 1) await delay(1200);
      receipt.bursts.push(await checkLaunchBurst(main));
    }
    console.log("Repeated Mini launch bursts", receipt.bursts);
  }
  await verifyPercentageChange(main);
  await click(main, "#manualTopBtn");
  const manual = await attach(t => new URL(t.url).pathname === "/manual/index.html", false);
  await verifyLaunch(manual, "manual");
  await manual.waitFor('document.querySelector(".reader-live .reader-lang-select")?.getClientRects().length > 0');
  for (const [lang] of languageMenu) {
    await manual.evaluate(`(() => {
      const select = document.querySelector(".reader-live .reader-lang-select");
      select.value = ${JSON.stringify(lang)};
      select.dispatchEvent(new Event("change", {bubbles:true}));
    })()`);
    await manual.waitFor("document.documentElement.lang === " + JSON.stringify(lang));
    assert.equal(await manual.evaluate('document.querySelectorAll(".reader-live article").length'), chapterOrder.length);
    // Narrow displays use the temporary contents panel. Large windows
    // should open with a section outline and a separate contents column.
    const chapter = async id => {
      if (await manual.evaluate('document.querySelector(".reader-live .reader-rail").hidden')) {
        await click(manual, ".reader-live [data-find]");
      }
      await click(manual, '.reader-live nav a[data-id="' + id + '"]');
      await manual.waitFor('location.hash === "#' + id + '"');
      await manual.waitFor('document.querySelector(\'.reader-live nav a[data-id="' + id + '"]\').hasAttribute("aria-current")');
    };
    if (lang === "en") {
      await chapter("scientific");
      await manual.waitFor('document.querySelector(\'.reader-live article[data-id="scientific"] img\')?.naturalWidth > 0');
      const pane = await manual.evaluate(`({
        fits: document.documentElement.scrollWidth <= innerWidth + 1,
        wide: matchMedia("(min-width: 76rem) and (min-height: 30.01rem)").matches,
        outline: document.querySelector(".reader-live .reader-outline").offsetWidth > 0
      })`);
      assert(pane.fits);
      assert.equal(pane.wide, pane.outline);
      await capture(manual, "guide-scientific");
    }
    await chapter("statistics-lab");
    assert((await manual.evaluate('document.querySelector(\'.reader-live article[data-id="statistics-lab"]\').innerText')).includes("107.9199"));
    assert.equal(await manual.evaluate("document.documentElement.dir"), lang === "ar" ? "rtl" : "ltr");
    await chapter("geometry");
    assert((await manual.evaluate(`document.querySelector('.reader-live article[data-id="geometry"]').innerText`)).includes("3x + 4y = 25"));
    await capture(manual, "manual-" + lang);
  }
  await closeWindow(manual);
  // Closing the last window ends the CDP endpoint.
  await main.evaluate('setTimeout(()=>window.__TAURI__.core.invoke("window_close"),40)');
  assert.equal((await Promise.race([exit, delay(10000, [-1])]))[0], 0);
  const query = "$p=$env:WEBVIEW2_USER_DATA_FOLDER; @(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object {$_.CommandLine -and $_.CommandLine.Contains($p)}).Count";
  for (let i = 0; i < 8; i++) {
    const probe = spawnSync("powershell", ["-NoProfile", "-Command", query], { env, windowsHide:true, encoding:"utf8" });
    assert.equal(probe.status, 0, probe.stderr);
    assert.match(probe.stdout.trim(), /^\d+$/);
    receipt.orphanProcesses = Number(probe.stdout.trim());
    if (!receipt.orphanProcesses) break;
    await delay(300);
  }
  assert.equal(receipt.orphanProcesses, 0);
  writeFileSync(join(proof, "native-workflows.json"), JSON.stringify(receipt, null, 2));
  if (dirname(realpathSync(profile)) === realpathSync(tmpdir()) && basename(profile).startsWith("pcalc-workflows-")) {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log("Native workflows passed. Calculator-key command forwarded, both Minis restored, twelve native Manual locales. ORPHAN_PROCESS_COUNT=0");
} finally {
  for (const p of pages) p.disconnect();
  if (app.exitCode === null) app.kill();
}

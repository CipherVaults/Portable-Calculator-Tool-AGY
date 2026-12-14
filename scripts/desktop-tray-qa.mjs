// Run against a release build in Windows. The store, IPC namespace and
// WebView2 profile are isolated. Never register or simulate global hotkeys.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { cdpPages } from "./browser-boot.mjs";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

assert.equal(process.platform, "win32");
const exe = fileURLToPath(new URL("../target/release/portable-calculator-tool.exe", import.meta.url));
const proof = resolve(process.argv[2] || "target/visual-qa/desktop-tray");
mkdirSync(proof, { recursive: true });
const receipt = { sha256: createHash("sha256").update(readFileSync(exe)).digest("hex"), layouts: [], headers: [], exits: [] };
const log = () => writeFileSync(join(proof, "tray.json"), JSON.stringify(receipt, null, 2) + "\n");
const isCalc = p => new URL(p.url).hostname === "tauri.localhost" && ["/", "/index.html"].includes(new URL(p.url).pathname);
const standby = p => isCalc(p) && new URL(p.url).searchParams.has("standby");
const main = p => isCalc(p) && !standby(p) && !new URL(p.url).searchParams.has("slot");
const slot = n => p => isCalc(p) && new URL(p.url).searchParams.get("slot") === String(n);
const settings = 'settingsBtn.click(); desktopSettingsNav.click()';
const request = 'window.__TAURI__.core.invoke("window_close")';
const pressed = (p, id) => p.evaluate("setTimeout(()=>document.getElementById(" + JSON.stringify(id) + ").click(),40)");
const choice = 'window.localStorage.getItem("pcalc:v1:windows:keep-ready")';

async function verify(profile, args, run) {
  const sock = createServer();
  sock.listen(0, "127.0.0.1");
  await once(sock, "listening");
  const port = sock.address().port;
  await new Promise(r => sock.close(r));
  const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port + " --remote-debugging-address=127.0.0.1" };
  const browser = cdpPages("http://127.0.0.1:" + port);
  const child = options => spawn(exe, ["--visual-qa", "--tray-qa", ...options], { env, windowsHide: true, stdio: "ignore" });
  const app = child(args);
  const exit = once(app, "exit");
  const pages = [];
  async function attach(match) {
    const page = await browser.waitForPage(match, 20000);
    pages.push(page);
    await page.waitFor('document.documentElement?.dataset.engineReady === "true" && document.getElementById("desktopSettings")?.hidden === false');
    return page;
  }
  async function launch(match, ...options) {
    const other = child(options);
    try {
      const done = once(other, "exit");
      const page = await attach(match);
      assert.equal((await Promise.race([done, delay(8000, [-1])]))[0], 0);
      return page;
    } finally {
      if (other.exitCode === null) other.kill();
    }
  }
  async function waitForTargets(test, reason) {
    // On a very early close there may be no WebView during the interval
    // before standby preparation. Its CDP socket returns with the new page.
    const deadline = Date.now() + 13000;
    let last = "no targets";
    while (Date.now() < deadline && app.exitCode === null) {
      try {
        const found = (await browser.findPages(1200)).filter(isCalc);
        if (test(found)) return;
        last = found.map(p => p.url).join(", ");
      } catch (error) {
        last = error.message;
      }
      await delay(75);
    }
    throw new Error(reason + ", exit=" + app.exitCode + ", " + last);
  }
  const parked = () => waitForTargets(pages => pages.length === 1 && standby(pages[0]), "Expected one parked Mini");
  const gone = page => waitForTargets(pages => !pages.some(p => p.id === page.targetId), "A calculator stayed open");
  try {
    await run({ attach, launch, parked, gone, app });
    const [code] = await Promise.race([exit, delay(10000, [-1])]);
    assert.equal(code, 0, "Quit must release the application");
    for (const p of pages) assert.deepEqual(p.getErrors(), []);
    const query = "$p=$env:WEBVIEW2_USER_DATA_FOLDER; @(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object {$_.CommandLine -and $_.CommandLine.Contains($p)}).Count";
    let orphans;
    for (let i = 0; i < 8; i++) {
      const probe = spawnSync("powershell", ["-NoProfile", "-Command", query], { env, windowsHide:true, encoding:"utf8" });
      assert.equal(probe.status, 0, probe.stderr);
      assert.match(probe.stdout.trim(), /^\d+$/);
      orphans = Number(probe.stdout.trim());
      if (!orphans) break;
      await delay(300);
    }
    receipt.exits.push({args,code,orphans});
    log();
    assert.equal(orphans, 0);
    console.log("Exited with no WebView2 children", args);
  } finally {
    for (const p of pages) p.disconnect();
    if (app.exitCode === null) app.kill();
  }
}

// Use rendered bounds. An intact string can still be covered by another
// control at 150% text size or after the direction changes.
function inspectMiniHeader() {
  const bar = document.getElementById("miniHeaderBar");
  const frame = bar.getBoundingClientRect();
  const buttons = [...bar.querySelectorAll("button")].filter(b => b.getClientRects().length > 0);
  const rects = buttons.map(button => button.getBoundingClientRect());
  const tabs = buttons.filter(b => b.getAttribute("role") === "tab");
  const inside = (r, box) => r.left >= box.left - 1 && r.right <= box.right + 1 &&
    r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  const overlap = rects.some((r,i) => rects.slice(i + 1).some(s => r.right > s.left + .5 && r.left < s.right - .5));
  const visible = rects.every((r,i) => inside(r,frame) && r.width >= 23 && r.height >= 23 &&
    document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("button") === buttons[i]);
  const symbols = bar.dataset.tabs === "symbols";
  const readable = tabs.length === 2 && tabs.every(b => {
    const labels = [...b.querySelectorAll("svg, span")].filter(x => x.getClientRects().length);
    if (labels.length !== 1) return false;
    const label = labels[0].getBoundingClientRect();
    return label.width > 0 && inside(label, b.getBoundingClientRect()) && b.title &&
      (symbols ? b.getAttribute("aria-label") === b.title : labels[0].textContent.trim().length > 0);
  });
  const selected = tabs.filter(b => b.tabIndex === 0 && b.getAttribute("aria-selected") === "true").length === 1;
  const free = bar.querySelector(".mini-header-start").getBoundingClientRect().width -
    bar.querySelector(".mini-mode-tabs").getBoundingClientRect().width;
  const mark = bar.querySelector("#miniThemeIcon");
  const image = mark.getBoundingClientRect();
  const branded = mark.getAttribute("src") === mark.dataset[document.documentElement.dataset.theme] &&
    mark.naturalWidth === 1024 && mark.naturalHeight === 1024 && !mark.draggable &&
    (bar.dataset.tabs ? image.width === 0 :
      image.width === 18 && image.height === 18 && inside(image, frame) &&
      document.elementFromPoint(image.x + 9, image.y + 9)?.id === "miniDragRegion");
  return {fit:bar.dataset.tabs || "full",symbols,visible,readable,overlap,selected,free,branded,lang:document.documentElement.lang,width:innerWidth};
}

// WebView2 may deliver a native resize after the selected tab has changed.
async function settledHeader() {
  await document.fonts.ready;
  let last;
  let stable = 0;
  const limit = performance.now() + 3000;
  while (stable < 4 && performance.now() < limit) {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const current = [innerWidth,innerHeight,document.getElementById("miniHeaderBar").dataset.tabs].join("/");
    stable = current === last ? stable + 1 : 0;
    last = current;
  }
  return stable >= 4;
}

async function checkTabs(page, key) {
  await page.evaluate('document.getElementById("miniThemeIcon").decode()');
  assert(await page.evaluate("(" + settledHeader.toString() + ")()"), "Mini did not settle");
  const bar = await page.evaluate("(" + inspectMiniHeader.toString() + ")()");
  receipt.headers.push({key,...bar});
  log();
  if (["ja","zh-Hans","ko","ar","de","ru","en"].includes(bar.lang)) {
    writeFileSync(join(proof, key + "-bar.png"),Buffer.from(await page.screenshotBase64(),"base64"));
  }
  assert(bar.branded && bar.visible && bar.readable && !bar.overlap && bar.selected && bar.free >= 12, key + " " + JSON.stringify(bar));
}
async function checkTabKeys(page, mode) {
  const scientific = mode === "scientific";
  const before = scientific ? "miniTabScientificBtn" : "miniTabStandardBtn";
  const after = scientific ? "miniTabStandardBtn" : "miniTabScientificBtn";
  await page.evaluate(before + ".focus()");
  for (const [key, target] of [["ArrowRight",after],["ArrowLeft",before]]) {
    for (const type of ["keyDown","keyUp"]) await page.send("Input.dispatchKeyEvent", {type,key,code:key,windowsVirtualKeyCode:key==="ArrowRight"?39:37});
    await page.waitFor(target + '.tabIndex === 0 && document.activeElement.id === "' + target + '"');
    await page.waitFor(target + '.getAttribute("aria-selected") === "true"');
    assert(await page.evaluate("(" + settledHeader.toString() + ")()"));
  }
}

async function ask(page, key) {
  if (key.startsWith("mini-")) await checkTabs(page, key);
  await page.evaluate(request);
  await page.waitFor('desktopClose.open && document.activeElement.id === "desktopKeep"');
  const state = await page.evaluate('(() => {' +
    'const e=desktopClose, b=e.getBoundingClientRect();' +
    'const items=[...e.querySelectorAll("button")].filter(x=>!x.hidden);' +
    'return {lang:document.documentElement.lang, dir:document.documentElement.dir, width:innerWidth, height:innerHeight,' +
    'visible:b.left>=0 && b.top>=0 && b.right<=innerWidth+1 && b.bottom<=innerHeight+1,' +
    'fits:e.scrollWidth<=e.clientWidth+1 && items.every(x=>x.scrollWidth<=x.clientWidth+1 && x.clientHeight>=40),' +
    'scroll:e.scrollHeight-e.clientHeight, complete:items.length===3 && [desktopTitle,desktopInfo,desktopRemember,...items].every(x=>x.textContent.trim() && !x.textContent.includes("desktop."))};})()');
  receipt.layouts.push({key,...state});
  log();
  if (key.startsWith("mini-") || ["ar", "ja", "ko", "zh-Hans", "de"].includes(state.lang)) {
    const data = await page.screenshotBase64();
    writeFileSync(join(proof,key + ".png"), Buffer.from(data,"base64"));
  }
  console.log(key, JSON.stringify(state));
  assert(state.visible && state.fits && state.complete, key);
  return state;
}

async function escape(page) {
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", {type, key:"Escape", code:"Escape", windowsVirtualKeyCode:27});
  }
}
async function cancel(page, keyboard = false) {
  if (keyboard) await escape(page);
  else await page.evaluate("desktopCancel.click()");
  await page.waitFor("!desktopClose.open");
  assert.equal(await page.evaluate(choice), null);
}

const temporary = () => mkdtempSync(join(tmpdir(), "pcalc-tray-"));
const profile = temporary();
await verify(profile, ["--view=scientific"], async ({attach, launch, parked, gone, app}) => {
  const first = await attach(main);
  assert.equal(await first.evaluate(choice), null);
  assert.equal(await first.evaluate("desktopResident.checked"), true);
  for (const lang of SHIPPING_LOCALES) {
    await first.evaluate("settingsBtn.click(); settingsLangSelect.value=" + JSON.stringify(lang) +
      '; settingsLangSelect.dispatchEvent(new Event("change",{bubbles:true}))');
    await first.waitFor("document.documentElement.lang===" + JSON.stringify(lang));
    await first.evaluate("closeSettingsBtn.click()");
    const measured = await ask(first, "main-" + lang);
    assert.equal(measured.lang, lang);
    assert.equal(measured.dir, lang === "ar" ? "rtl" : "ltr");
    await cancel(first, lang === "ja" || lang === "ar");
  }
  await first.evaluate('sciHomeGrid.querySelector("[data-app=calculate]").click();sciExprInput.focus()');
  await first.send("Input.insertText", {text:"18+6"});
  // Close before the normal save delay. The next main window must restore this draft.
  await first.evaluate(request);
  await first.waitFor("desktopClose.open");
  // Open a Mini while the user considers the first-close choice. It must
  // follow shared settings, preserve the main draft and close without asking.
  const prompt = "[desktopTitle.textContent, desktopInfo.textContent, desktopQuit.textContent, document.activeElement.id]";
  const before = await first.evaluate(prompt);
  const during = await launch(slot(1), "--mini", "--view=standard");
  assert.equal(await during.evaluate("document.documentElement.lang"), SHIPPING_LOCALES.at(-1));
  for (const lang of ["zh-Hans", "ar", "ja"]) {
    await during.evaluate("settingsLangSelect.value=" + JSON.stringify(lang) +
      '; settingsLangSelect.dispatchEvent(new Event("change",{bubbles:true}))');
    await first.waitFor("document.documentElement.lang===" + JSON.stringify(lang));
    assert.equal(await first.evaluate("desktopClose.open"), true);
    assert.equal(await first.evaluate("sciExprInput.value"), "18+6");
  }
  const after = await first.evaluate(prompt);
  assert.equal(after[3], before[3], "A live translation must not move focus");
  for (let i = 0; i < 3; i++) assert.notEqual(after[i], before[i]);
  await during.evaluate("setTimeout(()=>" + request + ",40)");
  await gone(during);
  assert.equal(await first.evaluate("desktopClose.open"), true);
  assert.equal(await first.evaluate(choice), null);
  await pressed(first, "desktopKeep");
  console.log("Checking tray after first close");
  await gone(first);
  await parked();
  assert.equal(app.exitCode, null);
  console.log("Checking forwarded Basic");
  const basic = await launch(slot(1), "--mini", "--view=standard");
  assert.equal(await basic.evaluate(choice), "yes");
  await basic.evaluate('setTimeout(()=>window.__TAURI__.core.invoke("close_mini_window"),40)');
  await gone(basic);
  await parked();
  console.log("Checking draft after reopening");
  const restored = await launch(main);
  await restored.waitFor('document.getElementById("sciExprInput")?.value === "18+6"');
  const sci = await launch(slot(1), "--mini", "--view=scientific");
  await restored.evaluate(settings);
  await restored.evaluate("desktopResident.click()");
  await sci.waitFor("!desktopResident.checked");
  assert.equal(await restored.evaluate(choice), "no");
  await sci.evaluate("setTimeout(()=>" + request + ",40)");
  await gone(sci);
  await restored.evaluate("setTimeout(()=>" + request + ",40)");
});
await verify(profile, ["--view=standard"], async ({attach, launch}) => {
  const current = await attach(main);
  assert.equal(await current.evaluate("desktopResident.checked"), false);
  await current.evaluate(settings);
  await current.evaluate("desktopResident.click()");
  await current.waitFor(choice + '==="yes"');
  const basic = await launch(slot(1), "--mini", "--view=standard");
  const scientific = await launch(slot(2), "--mini", "--view=scientific");
  // A pending note can cancel a quit across all three windows. The other
  // calculators must not take further input while marked saved.
  await current.evaluate('closeSettingsBtn.click(); for (const k of ["1","add","2","equals"]) document.querySelector("[data-std-key="+CSS.escape(k)+"]").click()');
  await current.waitFor('Array.from(historyList.querySelectorAll("button")).some(b => b.textContent === "✎")');
  await current.evaluate('Array.from(historyList.querySelectorAll("button")).find(b => b.textContent === "✎").click()');
  await current.waitFor('!noteModal.classList.contains("hidden")');
  await current.evaluate('noteBodyInput.focus()');
  await current.send("Input.insertText", {text:"途中のメモ － 计算草稿"});
  await basic.evaluate('window.__TAURI__.core.invoke("desktop_reply",{reply:"quit"})');
  await current.waitFor('desktopClose.open && desktopKeep.hidden && !desktopQuit.hidden && document.activeElement === desktopCancel');
  for (const peer of [basic, scientific]) {
    await peer.waitFor('desktopClose.open && desktopQuit.hidden && desktopKeep.hidden && !desktopClose.hasAttribute("data-quiet")');
  }
  await escape(current);
  for (const peer of [current, basic, scientific]) await peer.waitFor("!desktopClose.open");
  assert.equal(await current.evaluate("noteBodyInput.value"), "途中のメモ － 计算草稿");
  await basic.evaluate("document.querySelector('[data-std-key=\"7\"]').click()");
  await basic.waitFor('stdDisplay.textContent.trim()==="7"');
  await current.evaluate("noteHeadlineInput.value='Résumé';noteHeadlineInput.dispatchEvent(new Event('input',{bubbles:true}));saveNoteBtn.click()");
  await current.waitFor('noteModal.classList.contains("hidden") && historyList.textContent.includes("Résumé")');
  console.log("Review and cancel kept the note, resumed all peers and allowed a save");
  await current.evaluate(settings);
  await pressed(current, "desktopQuitNow");
});
await verify(profile, ["--view=standard"], async ({attach, launch, parked}) => {
  const current = await attach(main);
  assert.equal(await current.evaluate("desktopResident.checked"), true, "Quit now should preserve the background preference");
  await current.evaluate("setTimeout(()=>" + request + ",40)");
  await parked();
  const warm = await launch(main);
  await warm.evaluate(settings);
  await pressed(warm, "desktopQuitNow");
});

const conflict = temporary();
await verify(conflict, ["--view=scientific", "--lang=zh-Hans"], async ({attach}) => {
  const page = await attach(main);
  await page.evaluate('sciHomeGrid.querySelector("[data-app=calculate]").click();sciExprInput.focus()');
  // Simulate another revision arriving before this draft can be stored.
  await page.evaluate('localStorage.setItem("pcalc:instrument:main",JSON.stringify({version:99}))');
  await page.send("Input.insertText", {text:"11+15"});
  await page.evaluate(request);
  await page.waitFor("desktopClose.open");
  await page.evaluate("desktopQuit.click()");
  await page.waitFor("desktopClose.open && desktopKeep.hidden && !desktopQuit.hidden && document.activeElement === desktopCancel");
  await page.evaluate("desktopCancel.click()");
  await page.waitFor("!desktopClose.open");
  assert.equal(await page.evaluate("sciExprInput.value"), "11+15");
  assert.equal(await page.evaluate('localStorage.getItem("pcalc:instrument:main")'), JSON.stringify({version:99}));
  await page.evaluate(request);
  await page.waitFor("desktopClose.open && desktopKeep.hidden && !desktopQuit.hidden");
  console.log("A newer document survived review and cancel, and closing again still offered review");
  await pressed(page, "desktopQuit");
});

const profiles = [profile,conflict];
for (const [lang, view, theme] of [["ja","scientific","daylight"],["ar","standard","terminal"],["zh-Hans","scientific","retro"],["de","scientific","retro"]]) {
  const fresh = temporary();
  profiles.push(fresh);
  await verify(fresh, ["--mini", "--lang=" + lang,"--theme=" + theme,"--scale=150","--view=" + view], async ({attach}) => {
    const mini = await attach(slot(1));
    if (["ja","ar"].includes(lang)) {
      for (const other of SHIPPING_LOCALES.filter(l => l !== lang)) {
        await mini.evaluate("settingsLangSelect.value=" + JSON.stringify(other) +
          '; settingsLangSelect.dispatchEvent(new Event("change",{bubbles:true}))');
        await mini.waitFor("document.documentElement.lang===" + JSON.stringify(other));
        assert.equal((await ask(mini,"mini-"+view+"-"+other)).lang,other);
        await cancel(mini);
      }
      await mini.evaluate("settingsLangSelect.value=" + JSON.stringify(lang) +
        '; settingsLangSelect.dispatchEvent(new Event("change",{bubbles:true}))');
      await mini.waitFor("document.documentElement.lang===" + JSON.stringify(lang));
    }
    await checkTabKeys(mini, view);
    assert.equal((await ask(mini,"mini-"+lang)).lang,lang);
    await pressed(mini, "desktopQuit");
  });
}
for (const dir of profiles) {
  if (dirname(realpathSync(dir)) === realpathSync(tmpdir()) && basename(dir).startsWith("pcalc-tray-")) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
assert.deepEqual(receipt.layouts.filter(l => l.scroll > 1), [], "The complete set of choices must fit");
console.log("Desktop tray OK. Twelve locales, both large-text Minis, restore, review, cancellation, preference, explicit quit and no orphan WebViews.");

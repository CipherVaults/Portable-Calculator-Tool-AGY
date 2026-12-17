// Exercise the installed binary and its on-disk history on a fresh hosted
// Windows runner. Never open a developer's own profile or calculator.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { cdpPages } from "./browser-boot.mjs";

assert(process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted" && process.env.RUNNER_TEMP);
const [source, phase, version] = process.argv.slice(2);
assert(["nsis", "msi", "portable"].includes(source));
assert(["save", "read"].includes(phase));
assert(/^\d+\.\d+\.\d+(-beta\.\d+)?$/.test(version));
const dir = join(process.env.RUNNER_TEMP, "pct-" + source);
const exe = join(dir, "portable-calculator-tool.exe");
const socket = createServer();
socket.listen(0, "127.0.0.1");
await once(socket, "listening");
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const mode = process.argv[5] || "fixed";
const autoPort = mode === "auto";
const data = dir + "-web-" + mode;
console.log(source, phase, mode, "profile before launch", existsSync(data));
// Use the regular native store. Each format gets a fresh WebView profile,
// shared by both installations. No effect on the user's running instance.
const app = spawn(exe, ["--no-single-instance", "--view=standard"], {
  env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: data,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--mute-audio --remote-debugging-port=" + (autoPort ? 0 : port) + " --remote-debugging-address=127.0.0.1" },
  windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
});
let stderrBytes = 0;
app.stderr.on("data", chunk => { stderrBytes += chunk.length; });
const exit = once(app, "exit");
const timer = new AbortController();
let page;
try {
  let endpoint = port;
  if (autoPort) {
    const until = Date.now() + 25000;
    const paths = [join(data, "EBWebView", "DevToolsActivePort"), join(data, "DevToolsActivePort")];
    while (app.exitCode === null && Date.now() < until) {
      const path = paths.find(p => existsSync(p));
      if (path) {
        const assigned = Number(readFileSync(path, "utf8").split(/\r?\n/)[0]);
        if (Number.isInteger(assigned) && assigned > 0 && assigned < 65536) { endpoint = assigned; break; }
      }
      await delay(200);
    }
    assert.notEqual(endpoint, port, "No assigned debugging port");
  }
  const browser = cdpPages("http://127.0.0.1:" + endpoint);
  page = await browser.waitForPage(t => {
    const url = new URL(t.url);
    return url.hostname === "tauri.localhost" && !url.searchParams.has("mini") && !url.searchParams.has("standby");
  }, 30000);
  console.log(source, phase, mode, 'connected');
  await page.waitFor('document.documentElement?.dataset?.engineReady === "true" && document.documentElement.dataset.engineMode === "tauri"');
  assert((await page.evaluate('document.getElementById("appFooter").textContent')).includes("v" + version + " ·"));
  const click = async selector => {
    const node = "document.querySelector(" + JSON.stringify(selector) + ")";
    await page.waitFor(node + "?.getClientRects().length > 0");
    await page.evaluate(node + ".click()", true);
  };
  const id = ["portable", "msi", "nsis"].indexOf(source);
  const left = String(7 + id);
  const answer = String(Number(left) * 6);
  const expression = "normalCdf(-" + (40 + id) + ",0,1)";
  const worksheet = 'JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.worksheet?.at(-1)';
  const history = 'window.__TAURI__.core.invoke("store_load",{name:"history"}).then(r=>JSON.parse(r.doc)?.entries??[])';
  if (phase === "save") {
    for (const k of ["clear", left, "mul", "6", "equals"]) await click('[data-std-key="' + k + '"]');
    await page.waitFor('document.getElementById("stdDisplay").textContent.trim() === ' + JSON.stringify(answer));
  }
  await click("#tabScientificBtn");
  if (phase === "save") {
    await click('[data-key-id="home"]');
    await click('#sciHomeGrid [data-app="calculate"]');
    await click('[data-key-id="ac"]');
    await page.evaluate('(()=>{const el=document.getElementById("sciExprInput");el.value=' + JSON.stringify(expression) +
      ';el.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
    await click('[data-key-id="exe"]');
  }
  await page.waitFor(worksheet + "?.source === " + JSON.stringify(expression));
  const row = await page.evaluate(worksheet);
  assert.match(row.value, /^\d\.\d+[Ee]-3\d\d$/);
  assert.equal(row.capsule.exactness, "approximate");
  const confirmed = rows => rows.some(r => r.result === answer && r.tool === "standard") &&
    rows.some(r => r.expression === expression && r.result === row.value);
  let rows;
  for (let i = 0; i < 60; i++) {
    rows = await page.evaluate(history);
    if (confirmed(rows)) break;
    await delay(200);
  }
  assert(confirmed(rows), "Standard and Scientific must both survive in native History");
  await page.evaluate('setTimeout(()=>window.__TAURI__.core.invoke("window_close"),40)');
  const [code] = await Promise.race([exit, delay(15000, [-1], { signal: timer.signal })]);
  assert.equal(code, 0);
  console.log(source, phase, version, "native History and Scientific worksheet OK");
} catch (error) {
  console.log({ mode, exit: app.exitCode, stderrBytes, connected: Boolean(page),
    profileCreated: existsSync(data), browserProfile: existsSync(join(data, "EBWebView")) });
  if (!page && app.exitCode === null && Number.isSafeInteger(app.pid)) {
    const command = [
      "$p=Get-Process -Id " + app.pid,
      "$p | Select-Object ProcessName,Responding,@{n='HasTitle';e={[bool]$_.MainWindowTitle}}",
      "$w=Get-CimInstance Win32_Process -Filter 'ParentProcessId = " + app.pid + "' | Where-Object Name -eq 'msedgewebview2.exe'",
      "Write-Output ('Runtime count ' + @($w).Count)",
      "foreach ($child in $w) { Write-Output ('Launch flags ' + ($child.CommandLine -match 'remote-debugging-port') + ' runtime ' + (Get-Item -LiteralPath $child.ExecutablePath).VersionInfo.FileVersion) }"
    ].join("; ");
    console.log(execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", command],
      { windowsHide: true, timeout: 12000, encoding: "utf8" }));
  }
  throw error;
} finally {
  timer.abort();
  page?.disconnect();
  if (app.exitCode === null) { app.kill(); await exit; }
}

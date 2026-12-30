import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startStaticServer } from "./serve-web.mjs";

// A different build can still expose a compatible ABI. Add an empty custom
// section to a copy, so accepting the wrong engine would otherwise succeed.
async function verifyOfflineEngine(page) {
  const result = await page.evaluate(`(async () => {
    const url = new URL("engine.wasm", location.href).href;
    const cache = await caches.open((await caches.keys()).find(k => k.startsWith("pcalc:")));
    const original = await cache.match(url);
    const source = new Uint8Array(await original.clone().arrayBuffer());
    const altered = new Uint8Array(source.length + 3);
    altered.set(source);
    altered.set([0, 1, 0], source.length);
    const integrity = document.querySelector('meta[name="pct-engine"]').content;
    async function initialize() {
      const worker = new Worker("src/worker/engine-worker.js");
      let timer;
      try {
        return await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(Error("Worker did not respond")), 20000);
          worker.onmessage = e => resolve(e.data.ok);
          worker.onerror = () => reject(Error("Worker startup failed"));
          worker.postMessage({id: 1, type: "init", wasmUrl: url, integrity});
        });
      } finally {
        clearTimeout(timer);
        worker.terminate();
      }
    }
    const valid = WebAssembly.validate(altered);
    let accepted;
    try {
      await cache.put(url, new Response(altered, {headers: {"Content-Type": "application/wasm"}}));
      accepted = await initialize();
    } finally {
      await cache.put(url, original);
    }
    return {valid, accepted, restored: await initialize()};
  })()`);
  assert.deepEqual(result, {valid: true, accepted: false, restored: true});
}

// A new loopback server can reuse a port from a previous check. Its service
// worker survives the closed tab and could serve today's build before we even
// install the previous one. Give both tabs a single, fresh browser profile.
export async function verifyOfflineUpdate(launchBrowser) {
  const browser = await launchBrowser();
  try {
    await checkUpdate(browser);
  } finally {
    await browser.close();
  }
}

// A different cache name stands in for an installed version of this app.
async function checkUpdate(browser) {
  const web = new URL("../target/web/", import.meta.url);
  const read = name => readFileSync(new URL(name, web));
  const {cacheName, assets} = JSON.parse(read("build-manifest.json"));
  const oldName = cacheName + "-previous";
  const oldWorker = Buffer.from(read("sw.js").toString().replace(cacheName, oldName));
  // A separately imported bank tests repair without evaluating the entire
  // calculator a second time under a different URL.
  const module = "src/key-samples.js";
  const different = read(module);
  // Change whitespace without changing the module size or validity.
  const newline = different.indexOf("\n");
  assert(newline >= 0);
  different[newline] = 32;
  let phase = "previous", intercepted = 0;
  const server = await startStaticServer({
    fixture(path) {
      if (phase === "previous" && path === "sw.js") return {body:oldWorker};
      if (path !== module) return;
      if (phase === "missing" || phase === "stale") {
        intercepted++;
        return phase === "missing" ? {status:503, body:Buffer.alloc(0)} : {body:different};
      }
    },
  });
  const page = await browser.newPage();
  let other;
  const start = server.url + "/?view=scientific&lang=en";
  const ready = 'document.documentElement.dataset.engineReady === "true" && !!navigator.serviceWorker.controller';
  const save = 'document.querySelector(\'[data-i18n="platform.saveReload"]\')';
  const versions = () => page.evaluate(`caches.keys().then(keys =>
    keys.filter(k => k.startsWith("pcalc:")).map(k => k.split(":").pop()).sort())`);
  const waiting = () => page.evaluate("navigator.serviceWorker.getRegistration().then(r => !!r.waiting)");
  const update = () => page.evaluate(`(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
    const worker = registration.installing || registration.waiting;
    if (worker && worker.state === "installing") await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Update did not settle")), 30000);
      worker.addEventListener("statechange", () => {
        if (worker.state === "installing") return;
        clearTimeout(timer);
        resolve();
      });
    });
  })()`);
  try {
    await page.goto(start);
    await page.waitFor(ready, 30000);
    assert.deepEqual(await versions(), [oldName]);
    assert.equal(await page.evaluate("!!" + save), false, "Fresh installation offered an update");
    await page.evaluate("sciHomeBtn.click()");
    await page.evaluate(`document.querySelector('#sciHomeGrid [data-app="calculate"]').click()`);
    await page.waitFor('document.getElementById("sciExprInput").offsetWidth > 0');
    await page.evaluate(`{
      const input = document.getElementById("sciExprInput");
      input.value = "99/7+";
      input.dispatchEvent(new Event("input", { bubbles:true }));
    }`);
    for (phase of ["missing","stale"]) {
      intercepted = 0;
      await update();
      assert(intercepted > 0, phase);
      assert.equal(await waiting(), false, phase);
      assert.deepEqual(await versions(), [oldName], phase);
      assert.equal(await page.evaluate("!!" + save), false);
    }
    phase = "complete";
    await update();
    await page.waitFor(save);
    assert.equal(await waiting(), true);
    assert.deepEqual(await versions(), [cacheName,oldName]);
    other = await browser.newPage();
    await other.goto(server.url + "/index.html?view=standard");
    await other.waitFor(ready);
    await page.evaluate(save + ".click()");
    await page.waitFor(`document.querySelector('[data-i18n="platform.otherTabs"]')`);
    assert.equal(await waiting(), true);
    await other.goto("about:blank");
    await other.close();
    other = null;
    await page.waitFor("!" + save + ".disabled");
    await page.loadDuring(() => page.evaluate("setTimeout(() => " + save + ".click(), 0)"));
    await page.waitFor(ready, 30000);
    assert.equal(await page.evaluate("!!" + save), false, "Installed update still offered");
    assert.deepEqual(await versions(), [cacheName]);
    const cached = await page.evaluate(`(async () => {
      const cache = await caches.open((await caches.keys()).find(k => k.startsWith("pcalc:")));
      return (await cache.keys()).map(r => new URL(r.url).pathname.slice(1)).sort();
    })()`);
    assert.deepEqual(cached, Object.keys(assets).filter(name => name !== "sw.js").sort());
    // Refill one evicted module only when the server has matching bytes.
    const restore = async () => page.evaluate(`(async () => {
      const cache = await caches.open((await caches.keys()).find(k => k.startsWith("pcalc:")));
      let fetched = false;
      try {
        const loaded = await import("/${module}?repair=${phase}");
        fetched = !!loaded.PCT_KEY_BANKS;
      } catch { /* stale response */ }
      return [fetched, !!await cache.match("${module}")];
    })()`);
    const removed = await page.evaluate(`caches.keys().then(keys =>
      caches.open(keys.find(k => k.startsWith("pcalc:")))).then(c => c.delete("${module}"))`);
    assert(removed);
    phase = "stale";
    intercepted = 0;
    assert.deepEqual(await restore(), [false,false]);
    assert(intercepted > 0);
    phase = "complete";
    assert.deepEqual(await restore(), [true,true]);
    await page.send("Network.enable");
    await page.send("Network.emulateNetworkConditions", {
      offline:true, latency:0, downloadThroughput:0, uploadThroughput:0,
    });
    await verifyOfflineEngine(page);
    for (const path of ["/","/index.html"]) {
      await page.goto(server.url + path + "?view=scientific&lang=ja");
      await page.waitFor(ready, 20000);
      assert.equal(await page.evaluate("document.documentElement.lang"), "ja");
      assert.equal(await page.evaluate('document.getElementById("sciExprInput").value'), "99/7+");
    }
    await page.goto(server.url + "/manual/index.html?lang=ar&theme=retro#units");
    await page.waitFor('document.querySelector(".reader-live article")', 20000);
    assert.deepEqual(await page.evaluate("[document.documentElement.lang,location.hash]"), ["ar","#units"]);
    console.log("Offline update OK. Rejected missing files, stale code and mismatched WASM, verified cache repair, held for a second tab," +
      " preserved the draft and reopened both entry points offline with " + cached.length + " assets.");
  } finally {
    if (other) await other.close();
    await page.close();
    await server.close();
  }
}

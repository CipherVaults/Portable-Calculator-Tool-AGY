import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

export async function verifyProbabilityResults(browser, server, lang = "en") {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    window.samples = [];
    Worker.prototype.postMessage = function (msg, ...args) {
      if (msg?.op === "calc.probSim") window.samples.push(JSON.parse(msg.req));
      return post.call(this, msg, ...args);
    };
    const write = Storage.prototype.setItem;
    window.listWrites = 0;
    Storage.prototype.setItem = function (key, ...args) {
      const result = write.call(this, key, ...args);
      if (key === "pcalc:instrument:main:lists:1") window.listWrites++;
      return result;
    };
  });
  const lcd = page.locator("#sciLcdViewport");
  const field = key => lcd.locator('[data-prob-field="' + key + '"]');
  const button = action => lcd.locator('[data-prob-action="' + action + '"]');
  const destination = key => lcd.locator('[data-prob-destination="' + key + '"]');
  const keys = (...seq) => page.evaluate(ids => {
    for (const id of ids) document.querySelector('[data-key-id="' + id + '"]').click();
  }, seq);
  const request = () => page.evaluate(() => window.samples.at(-1));
  const progress = async count => {
    await lcd.locator('[data-prob-progress="' + count + '"]').waitFor();
    await page.waitForFunction(n => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return doc?.tab === "result" && JSON.parse(doc.forms.probsim.fields.run || "null")?.count === n;
    }, count);
    return page.evaluate(() => JSON.parse(JSON.parse(
      localStorage.getItem("pcalc:instrument:main")).document.forms.probsim.fields.run));
  };
  const rows = () => lcd.locator(".prob-frequencies tbody td").allTextContents();
  const stored = () => page.evaluate(() => ({
    data: localStorage.getItem("pcalc:instrument:main:lists:1"), writes: window.listWrites,
  }));
  const history = () => page.locator("#historyList .history-item").count();
  const choose = async ids => {
    for (const key of await lcd.locator("[data-prob-destination]").evaluateAll(
      fields => fields.map(el => el.dataset.probDestination))) {
      await destination(key).selectOption(String(ids[key] ?? 0));
    }
  };
  const preview = async () => {
    await button("store").tap();
    await choose({ outcome: 1, cumulativeHeads: 13 });
    await button("save").tap();
    await button("replace").waitFor();
  };
  try {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
    await page.locator("#sciExprInput").fill("{111,222,333}→List 1");
    await keys("exe");
    await page.waitForFunction(() => window.listWrites > 0 && document.querySelector("#historyList .history-item"));
    const before = await stored();
    const initial = JSON.parse(before.data).lists;
    assert.deepEqual(initial[0].values, ["111", "222", "333"]);
    const entries = await history();
    await keys("home", "square");
    assert.match(await field("seed").inputValue(), /^\d{1,10}$/);
    await field("seed").fill("0");
    await field("trials").fill("5");
    await keys("exe");
    const first = await progress(5);
    const original = await rows();
    assert.equal((await request()).seed, 0);
    await keys("ok");
    const second = await progress(10);
    assert.equal((await request()).seed, first.nextSeed);
    await keys("exe");
    await progress(15);
    assert.equal((await request()).seed, second.nextSeed);
    await keys("prev");
    await button("restart").tap();
    assert.deepEqual(await progress(5), first);
    assert.deepEqual(await rows(), original);
    await button("continue").tap();
    assert.deepEqual(await progress(10), second);

    await button("store").tap();
    await keys("exe");
    assert.deepEqual(await stored(), before);
    assert.equal(await lcd.locator("[data-prob-destination]").count(), 4);
    await choose({});
    assert(await button("save").isDisabled());
    await choose({ outcome: 1, cumulativeHeads: 1 });
    assert(await button("save").isDisabled());
    assert.equal(await lcd.locator(".prob-list-review output").textContent(), I18N_CATALOGS[lang]["prob.duplicateLists"]);
    await destination("cumulativeHeads").selectOption("13");
    await button("save").tap();
    assert(await button("cancel").evaluate(el => el === document.activeElement));
    assert.deepEqual(await stored(), before);
    await button("replace").evaluate(el => { window.oldSave = el; });
    await keys("back");
    await page.evaluate(() => window.oldSave.click());
    assert.deepEqual(await stored(), before);
    await preview();
    await button("cancel").tap();
    assert.deepEqual(await stored(), before);

    await preview();
    await button("replace").focus();
    await keys("exe");
    const after = await stored();
    assert.equal(after.writes, before.writes + 1);
    const lists = JSON.parse(after.data).lists;
    assert.equal(lists[0].values.length, 10);
    let total = 0;
    assert.deepEqual(lists[12].values, lists[0].values.map(n => String(total += Number(n))));
    for (let i = 1; i < 26; i++) if (i !== 12) assert.deepEqual(lists[i], initial[i]);
    await button("store").tap();
    await choose({ outcome: 25 });
    await button("save").tap();
    const free = await stored();
    assert.equal(free.writes, after.writes + 1);
    assert.deepEqual(JSON.parse(free.data).lists[24].values, lists[0].values);

    // An edit after preview invalidates the whole list transfer.
    await preview();
    await page.evaluate(() => {
      const key = "pcalc:instrument:main:lists:1";
      const file = JSON.parse(localStorage.getItem(key));
      file.lists[0].values[0] = "456";
      localStorage.setItem(key, JSON.stringify(file));
    });
    const edited = await stored();
    await button("replace").tap();
    assert.deepEqual(await stored(), edited);
    assert((await lcd.innerText()).includes(I18N_CATALOGS[lang]["lab.storage"]));

    await keys("prev");
    await field("kind").selectOption("card");
    await field("sides").fill("32");
    await field("trials").fill("16");
    await field("replacement").selectOption("no");
    await keys("exe");
    await progress(16);
    await keys("exe");
    await progress(32);
    const cards = await rows();
    assert.equal(cards.length, 32);
    assert.equal(new Set(cards).size, 1);
    assert.equal((await request()).pool.reduce((sum, n) => sum + n, 0), 16);
    await keys("exe");
    await page.waitForFunction(message =>
      document.querySelector("#sciLcdViewport").innerText.includes(message), I18N_CATALOGS[lang]["prob.inventory"]);
    assert.deepEqual(await rows(), cards);
    assert.equal(await history(), entries);
    assert.deepEqual(await stored(), edited);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("Probability Result OK. Seed replay, more trials, finite inventory, list review, conflicts and History.");
}

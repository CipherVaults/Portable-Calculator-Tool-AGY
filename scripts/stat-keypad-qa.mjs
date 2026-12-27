import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const plain = text => text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632))
  .replaceAll("٫", ".").replaceAll("−", "-");
const profiles = [["en",false],["ar",false],["en",true],["ar",true]];
async function exercise(browser, server, run, cases) {
  for (const [lang, phone] of cases) {
    const page = await browser.newPage({
      viewport:phone ? { width:414, height:896 } : { width:1550, height:1100 },
      hasTouch:phone, isMobile:phone && browser.browserType().name() !== "firefox",
    });
    const errors = [];
    page.setDefaultTimeout(12000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      const send = Worker.prototype.postMessage;
      window.statKeyRequests = [];
      Worker.prototype.postMessage = function (message, ...args) {
        if (["calc.probSim","calc.equation","stats.inference","stats.chart"].includes(message?.op))
          window.statKeyRequests.push({ op:message.op, data:JSON.parse(message.req) });
        return send.call(this, message, ...args);
      };
    });
    const lcd = page.locator("#sciLcdViewport");
    const hit = node => phone ? node.tap() : node.click();
    const key = async sequence => {
      for (const name of sequence.split(" ")) await hit(page.locator('[data-key-id="' + name + '"]'));
    };
    const write = async (list, numbers) => {
      const entries = numbers.map(n => String(n).split("").join(" ")).join(" comma ");
      await key("catalog fraction 1 " + entries + " catalog fraction 2 shift var-x variable close var-x " + list + " exe");
      await page.waitForFunction(([list, values]) => {
        const book = JSON.parse(localStorage.getItem("pcalc:instrument:main:lists:1"));
        return JSON.stringify(book?.lists[list - 1].values) === JSON.stringify(values);
      }, [list,numbers.map(String)]);
    };
    const requested = op => page.evaluate(name => window.statKeyRequests.filter(r => r.op === name).at(-1)?.data, op);
    const focused = async node => assert(await node.evaluate(el => document.activeElement === el),
      "missing focus on " + await node.getAttribute("aria-label"));
    const selected = async node => {
      await focused(node);
      assert(await node.evaluate(el => {
        const inner = el.getBoundingClientRect(), outer = el.closest(".lcd-content").getBoundingClientRect();
        return el.selectionStart === 0 && el.selectionEnd === el.value.length &&
          inner.top >= outer.top - 2 && inner.bottom <= outer.bottom + 2;
      }), "selected field must be visible and selected in full");
      if (phone) assert.equal(await node.getAttribute("inputmode"), "none");
    };
    try {
      const query = new URLSearchParams({ view:"scientific",lang,digits:lang === "ar" ? "arabic-indic" : "latin" });
      await page.goto(server.url + "/?" + query);
      await page.waitForSelector("html[data-engine-ready=true]");
      await run({ page, lcd, key, hit, write, requested, selected, focused, t:I18N_CATALOGS[lang], phone });
      assert.deepEqual(errors, []);
      console.log(run.name, lang, phone ? "414 touch" : "desktop", "passed");
    } catch (cause) {
      throw Error(run.name + " " + lang + " " + phone + " " + (await lcd.innerText()).slice(-220), { cause });
    } finally {
      await page.close();
    }
  }
}

async function forms({ page, lcd, key, hit, requested, selected, focused }) {
  await key("home 2");
  const coeff = name => lcd.locator("#sci-equation-" + name);
  const b = coeff("b"), c = coeff("c");
  const native = await b.getAttribute("inputmode");
  await key("1 exe 2 exe 3 up");
  await selected(b);
  await hit(b);
  await focused(b);
  assert.equal(await b.getAttribute("inputmode"),native);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("4");
  await key("down");
  await selected(c);
  await page.keyboard.press("3");
  assert.equal(await c.getAttribute("inputmode"),native);
  await key("ok");
  await page.waitForFunction(() => window.statKeyRequests.some(r => r.op === "calc.equation"));
  assert.deepEqual((await requested("calc.equation")).coefficients, ["1","4","3"]);

  await key("home square down down");
  const prob = name => lcd.locator('[data-prob-field="' + name + '"]');
  const trials = prob("trials"), seed = prob("seed");
  await selected(trials);
  await key("2 0 down");
  await selected(seed);
  assert.equal(await trials.getAttribute("inputmode"),"numeric");
  assert.equal(plain(await trials.inputValue()),"20");
  await key("up");
  await selected(trials);
  await hit(trials);
  assert.equal(await trials.getAttribute("inputmode"),"numeric");
  await page.keyboard.press("Control+a");
  await page.keyboard.type("30");
  await key("down");
  await selected(seed);
  await page.keyboard.press("7");
  assert.equal(await seed.getAttribute("inputmode"),"numeric");
  await key("exe");
  await lcd.locator('[data-prob-progress="30"]').waitFor();
  const req = await requested("calc.probSim");
  assert.equal(req.seed,7);
  assert.equal(req.trials,30);
}

async function confidence({ page, lcd, key, write, selected }) {
  await write(1,[1,2,3,4,5]);
  await key("home 4 tools 6 down down down down down down");
  const field = name => lcd.locator('[data-stat-field="' + name + '"]');
  const level = field("level"), sigma = field("sigma");
  await selected(level);
  const error = lcd.locator(".stat-error[role=status]");
  for (const bad of ["9 5", "0", "1"]) {
    await key("ac " + bad + " exe");
    await error.waitFor();
    await selected(level);
    assert.equal(plain(await level.inputValue()), bad.replaceAll(" ",""));
    assert.equal(plain(await sigma.inputValue()),"1");
    assert.equal(await level.getAttribute("aria-invalid"),"true");
    // Text content alone cannot detect reversed Arabic-Indic operands.
    const statements = await error.locator("bdi").evaluateAll(elements => elements.map(el => {
      const parts = [], walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        for (let i = 0; i < text.length; i++) {
          const span = new Range();
          span.setStart(text, i);
          span.setEnd(text, i + 1);
          const { left, top } = span.getBoundingClientRect();
          parts.push({ left, top, value:text.data[i] });
        }
      }
      return parts.sort((a,b) => a.top-b.top || a.left-b.left).map(p => p.value).join("");
    }));
    assert.deepEqual(statements.map(plain),["0 < C < 1","0.95 = 95%"]);
    assert.equal(await level.getAttribute("aria-describedby"), await error.getAttribute("id"));
    assert((await error.innerText()).includes(await level.getAttribute("aria-label")));
    assert.match(plain(await error.innerText()), /0 < C < 1.+0\.95 = 95%/);
    assert.equal(await lcd.locator(".stat-result").count(),0);
    assert.equal(await page.evaluate(() => window.statKeyRequests.filter(r => r.op === "stats.inference").length),0);
  }
  // A correction must replace the rejected level, even though σ comes first.
  await key("ac decimal 9 5");
  assert.equal(await level.getAttribute("aria-invalid"),null);
  assert.equal(await error.count(),0);
  assert.equal(plain(await sigma.inputValue()),"1");
  assert.equal(Number(plain(await level.inputValue())), .95);
  await key("exe");
  await lcd.locator(".stat-result").waitFor();
  assert.equal(plain(await lcd.locator('[data-stat-result="estimate"]').textContent()),"3");
}

export async function verifyStatDeckFields(browser, server, cases = profiles) {
  await exercise(browser, server, confidence, cases);
  await exercise(browser, server, forms, cases);
}

async function changedLists({ page, lcd, key, write, t }) {
  const value = async name => Number(plain(await lcd.locator('[data-stat-result="' + name + '"]').textContent()));
  const interval = async factor => {
    await lcd.locator(".stat-result").waitFor();
    for (const [label, n] of [["estimate",3],["lower",1.0367568385224426],["upper",4.9632431614775574]])
      assert.ok(Math.abs(await value(label) - factor*n) < 1e-7,label);
  };
  const stale = async () => {
    await lcd.locator(".stat-feedback").waitFor();
    assert((await lcd.innerText()).includes(t["sci.stale"]));
    assert.equal(await lcd.locator(".stat-result, [data-stat-plot]").count(),0);
    assert.equal(await page.locator("#sciWbSolverPane .stat-companion .stat-result").count(),0);
  };
  const plot = async data => {
    await lcd.locator('svg[data-stat-plot="box"]').waitFor();
    const values = (await lcd.locator('[data-stat-table="boxPlot"] tbody td').allTextContents())
      .map(x => Number(plain(x)));
    // Only the source-list change matters here. Either quartile convention
    // must still give the same minimum, median and maximum for these data.
    assert.deepEqual([values[0], values[2], values[4]], data);
  };
  const edit = async (list, data) => {
    await key("home 1 ac");
    await write(list,data);
    await key("home 4");
  };
  await write(1,[1,2,3,4,5]);
  await key("home 4 tools 6 down ok 5 exe");
  await interval(1);
  await edit(2,[8,9]);
  await interval(1);
  await edit(1,[10,20,30,40,50]);
  await stale();
  await key("exe");
  await interval(10);
  await key("tools 4 down down ok 3 exe");
  await plot([10,30,50]);
  await edit(2,[11,33]);
  await plot([10,30,50]);
  await edit(1,[11,22,33,44,55]);
  await stale();
  await key("exe");
  await plot([11,33,55]);
  assert.deepEqual(await page.evaluate(() => JSON.parse(
    localStorage.getItem("pcalc:instrument:main:lists:1")).lists[0].values),["11","22","33","44","55"]);
}

export async function verifyStatListKeys(browser, server, cases = profiles) {
  await exercise(browser, server, changedLists, cases);
}

async function probability({ page, lcd, key, write, requested, focused, t }) {
  const action = name => lcd.locator('[data-prob-action="' + name + '"]');
  const destination = name => lcd.locator('[data-prob-destination="' + name + '"]');
  const raw = () => page.evaluate(() => localStorage.getItem("pcalc:instrument:main:lists:1"));
  const complete = async n => {
    await lcd.locator('[data-prob-progress="' + n + '"]').waitFor();
    await page.waitForFunction(n => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return doc?.tab === "result" && JSON.parse(doc.forms.probsim.fields.run || "null")?.count === n;
    },n);
    const run = await page.evaluate(() => JSON.parse(JSON.parse(
      localStorage.getItem("pcalc:instrument:main")).document.forms.probsim.fields.run));
    const counts = (await lcd.locator(".prob-frequencies tbody td").allTextContents())
      .map(x => Number(plain(x)));
    assert.equal(counts.length,2);
    assert.equal(counts[0] + counts[1],n);
    const request = await requested("calc.probSim");
    assert.equal(request.trials,100);
    return { run, counts, seed:request.seed };
  };
  const occupied = async () => {
    await key("ok");
    await focused(destination("cumulativeHeads"));
    await key("ok 1 down ok 1 down ok 2 down ok 1 down down ok");
    await focused(action("cancel"));
    assert.equal(await action("replace").count(),1);
  };
  await write(1,[111,222,333]);
  const original = await raw();
  await key("home square exe");
  const first = await complete(100);
  // The seed on a new form is intentionally variable. The sum and continuity
  // of the counts are invariant across devices, regardless of the split.
  await key("exe");
  const second = await complete(200);
  assert.equal(second.seed, first.run.nextSeed);
  assert.ok(second.counts.every((n,i) => n >= first.counts[i]));
  await key("ok");
  const third = await complete(300);
  assert.equal(third.seed, second.run.nextSeed);
  assert.ok(third.counts.every((n,i) => n >= second.counts[i]));
  await key("prev exe");
  assert.deepEqual(await complete(100), first, "Setup restarts the same seed");

  await key("down down ok");
  await focused(destination("cumulativeHeads"));
  assert.equal(await lcd.locator("[data-prob-destination]").count(),4);
  assert.match(plain(await destination("cumulativeHeads").locator("option:checked").textContent()),/1 \(3\)/);
  await key("exe");
  assert.equal(await raw(),original);
  await key("down down down down down ok");
  await focused(action("cancel"));
  assert.equal(await action("replace").count(),1);
  await key("ok");
  await focused(action("store"));
  assert.equal(await raw(),original);
  await key("ok back");
  await focused(action("store"));
  assert.equal(await raw(),original);
  await key("ok ok 1 down ok 1 down ok 1 down ok 1");
  assert(await action("save").isDisabled(),"all columns skipped");
  await key("up ok 2 up up ok 2");
  assert(await action("save").isDisabled(),"duplicate lists");
  assert.equal(await lcd.locator(".prob-list-review output").textContent(), t["prob.duplicateLists"]);
  assert.equal(await raw(),original);

  // Save only the outcome and running total into free lists 2 and 3.
  await key("ok 4 down down ok 3 down down down ok");
  await focused(action("store"));
  const after = await raw();
  const book = JSON.parse(after).lists;
  assert.deepEqual(book[0].values,["111","222","333"]);
  assert.equal(book[1].values.length,100);
  let total = 0;
  assert.deepEqual(book[2].values,book[1].values.map(x => String(total += Number(x))));
  assert.equal(total,first.counts[1]);
  for (const entry of book.slice(3)) assert.equal(entry.values.length,0);
  await occupied();
  await key("back");
  await focused(action("store"));
  assert.equal(await raw(),after);
  await key("home 1 ac variable close var-x 1 exe");
  await page.waitForFunction(() => document.querySelector("#sciDisplay").textContent
    .replace(/[٠-٩]/g,d => String(d.charCodeAt(0)-1632)) === "{111, 222, 333}");
  assert.equal(await raw(),after);

  // Only a separate, explicit Replace may change the occupied destination.
  await key("home square");
  await complete(100);
  await key("down down");
  await focused(action("store"));
  await occupied();
  await key("down");
  await focused(action("replace"));
  await key("ok");
  const replaced = JSON.parse(await raw()).lists;
  assert.deepEqual(replaced[0].values,book[1].values);
  assert.deepEqual(replaced.slice(1),book.slice(1));
}

export async function verifyProbabilityKeys(browser, server, cases = profiles) {
  await exercise(browser, server, probability, cases);
}

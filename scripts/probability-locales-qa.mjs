import { preferLastApp } from "./instrument-start-qa.mjs";
import assert from "node:assert/strict";
import { verifyProbabilityResults } from "./probability-results-qa.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { formatLocaleScalarInput } from "../web/src/locale-number.js";
import { trialInteger, trialSeries, trialDraft, reopenTrials, trialRecord } from "../web/src/tools/prob-data.js";

const trialLanguages = Object.keys(I18N_CATALOGS);
const samples = {
  ja: "０．２５、０．７５", "zh-Hans": "０．２５，０．７５", ko: "０．２５；０．７５", ar: "٠٫٢٥؛ ٠٫٧٥",
};
const localized = lang => ["0.25", "0.75"].map(n => formatLocaleScalarInput(n, lang)).join("; ");
const binary = (value, lang) => trialSeries(value, lang, 2, true);
function verifyInputs() {
  for (let n = 0; n <= 10000; n++) {
    const a = n / 10000, b = (10000 - n) / 10000;
    assert.deepEqual(binary(a + "; " + b, "en").values, [a, b]);
  }
  for (const from of trialLanguages) {
    const value = samples[from] || localized(from);
    assert.deepEqual(binary(value, from).values, [0.25, 0.75], from);
    for (const to of trialLanguages) {
      if (from === to) continue;
      const next = trialDraft(value, 2, from, to);
      assert.equal(next.locale, to, from + " → " + to);
      assert.deepEqual(binary(next.raw, to).values, [0.25, 0.75], from + " → " + to);
      assert.deepEqual(binary(trialDraft("0,1", 2, from, to).raw, to).values, [0, 1]);
    }
  }
  assert.deepEqual(binary("25e-2; .75000", "en").values, [0.25, 0.75]);
  assert.deepEqual(trialSeries("１，２、３；４", "ja", 4, false).values, [1, 2, 3, 4]);
  assert.deepEqual(trialSeries("1,3", "de", 2, false).values, [1, 3]);
  assert.equal(trialInteger("−２１４７４８３６４８"), -2147483648);
  assert.equal(trialInteger("٠١٢"), 12);
  for (const raw of ["3.1", "0x14", "", "2i", "1e20"]) assert.equal(trialInteger(raw), null);
  for (const raw of ["1.1; 2", "1; -5", "0; 0", "999; 1000", "0x1; 1"])
    assert.equal(trialSeries(raw, "en", 2, false).error, "invalidWeights", raw);
  for (const raw of ["0.25", "-0.5; 1.5", "0.33333; 0.66667", "0.99999999999999999; 0",
    "0.25000000000000001; 0.75", "1e-900; 1", "1.0001; 0", "2i; 1"]) {
    assert.equal(binary(raw, "en").error, "invalidSeries", raw);
  }
  assert.equal(binary("0.25; 0.7", "en").error, "sum");
  assert.deepEqual(binary("", "de"), {});
}

export async function verifyProbabilityLocales(browser, server) {
  verifyInputs();
  await verifyProbabilityResults(browser, server);
  // Missing or inconsistent data must never trigger an unbounded replay.
  const sign = JSON.stringify({ kind: "coin", draws: 1, replacement: true, seed: 5 });
  const saved = trialRecord(sign, {
    count: 1002, nextSeed: 11, rngAlgorithm: "example", frequencies: { 0: 503, 1: 499 },
  }, [0, 1]);
  let requests = 0;
  const validate = async (op, request) => {
    requests++;
    assert.equal(op, "calc.probSim");
    assert.equal(request.trials, 1);
    return { ok: "true", result: { rngAlgorithm: "example", frequencies: { 1: 1 }, remainingPool: [] } };
  };
  for (const count of [-1, 0, 0.25, Number.MAX_SAFE_INTEGER + 1]) {
    const run = JSON.stringify({ ...JSON.parse(saved.run), count });
    assert.equal(await reopenTrials({ ...saved, run }, validate), null);
  }
  assert.equal(requests, 0);
  for (const runs0 of ["[503,498]", "[1,1002]", "[1002,-1]", "[0.5,1001.5]", "[1002]", "[1002,0]", null])
    assert.equal(await reopenTrials({ ...saved, runs0 }, validate), null);
  assert.equal((await reopenTrials(saved, validate)).data.count, 1002);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    window.experiments = [];
    Worker.prototype.postMessage = function (msg, ...args) {
      if (msg?.op === "calc.probSim") window.experiments.push(JSON.parse(msg.req));
      return send.call(this, msg, ...args);
    };
  });
  const lcd = page.locator("#sciLcdViewport");
  const field = key => lcd.locator('[data-prob-field="' + key + '"]');
  const action = key => lcd.locator('[data-prob-action="' + key + '"]').tap();
  const progress = n => lcd.locator('[data-prob-progress="' + n + '"]').waitFor();
  const back = () => page.evaluate(() => document.querySelector("[data-key-id=prev]").click());
  const change = async lang => {
    await page.evaluate(code => {
      const select = document.getElementById("settingsLangSelect");
      select.value = code;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }, lang);
    await page.waitForFunction(code => document.documentElement.lang === code, lang);
  };
  const rows = () => lcd.locator(".prob-frequencies tbody td").allTextContents();
  const savedRun = async count => {
    await page.waitForFunction(n => {
      const doc = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      const run = doc?.forms.probsim?.fields.run;
      return doc?.tab === "result" && run && JSON.parse(run).count === n;
    }, count);
    return page.evaluate(() => JSON.parse(JSON.parse(
      localStorage.getItem("pcalc:instrument:main")).document.forms.probsim.fields.run));
  };
  const open = async lang => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  try {
    await open("en");
    await preferLastApp(page);
    await page.locator("[data-key-id=home]").tap();
    await page.locator("#sciHomeGrid [data-app=probsim]").tap();
    await field("bias").selectOption("probabilities");
    for (const from of trialLanguages) {
      const to = localized(from).includes(",") ? "ja" : "de";
      await change(from);
      await field("trials").fill(from === "ar" ? "١٢" : samples[from] ? "１２" : "12");
      await field("weights").fill(samples[from] || localized(from));
      await field("weights").evaluate(f => f.setSelectionRange(1, 3, "backward"));
      await change(to);
      assert.deepEqual(await field("weights").evaluate(el => [
        el === document.activeElement, el.selectionStart, el.selectionEnd, el.selectionDirection,
      ]), [true, 1, 3, "backward"], from);
      await action("restart");
      await progress(12);
      const request = await page.evaluate(() => window.experiments.at(-1));
      assert.equal(request.trials, 12);
      assert.deepEqual(request.probabilities, [0.25, 0.75], from);
      await back();
      await change(from);
      await action("continue");
      await progress(24);
      assert.deepEqual(await page.evaluate(() => window.experiments.at(-1).probabilities), [0.25, 0.75]);
      await back();
    }
    // An incomplete Chinese draft retains its original punctuation. A
    // valid correction begun in German must still use decimal commas,
    // even if the display language changes before composition ends.
    await change("zh-Hans");
    await field("weights").fill("0,25; 0,");
    await change("de");
    await field("weights").evaluate(node => {
      node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      node.value = "0,25; 0,75";
      node.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: node.value }));
    });
    await change("ja");
    await field("weights").evaluate(node => {
      node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: node.value }));
      document.querySelector('[data-key-id="exe"]').click();
    });
    await progress(12);
    assert.deepEqual(await page.evaluate(() => window.experiments.at(-1).probabilities), [0.25, 0.75]);
    await back();
    await change("de");
    await field("weights").fill("0,25; 0,70");
    await action("restart");
    assert.equal(await lcd.locator(".prob-note").textContent(), I18N_CATALOGS.de["prob.sum"]);
    assert.equal(await field("weights").getAttribute("aria-invalid"), "true");
    await change("ja");
    assert.equal(await lcd.locator(".prob-note").textContent(), I18N_CATALOGS.ja["prob.sum"]);
    assert(await field("weights").evaluate(el => {
      const note = document.getElementById(el.getAttribute("aria-describedby"));
      const frame = el.closest(".lcd-content").getBoundingClientRect();
      return el === document.activeElement && el.getBoundingClientRect().top >= frame.top - 1 &&
        note.getBoundingClientRect().bottom <= frame.bottom + 1;
    }));
    await field("weights").fill("０．２５、０．７５");
    await page.waitForFunction(() => {
      const form = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.forms.probsim;
      return form?.fields.weights === "０．２５、０．７５" && form.numberLocales?.weights === "ja";
    });
    await open("fr");
    await field("weights").waitFor();
    assert.deepEqual(await page.evaluate(() => window.experiments), []);
    await action("restart");
    await progress(12);
    await page.waitForFunction(() =>
      JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.tab === "result");
    await open("zh-Hans");
    await progress(12);
    assert.deepEqual(await page.evaluate(() => window.experiments.at(-1).probabilities), [0.25, 0.75]);
    await back();
    await field("trials").fill("4");
    await action("continue");
    await progress(16);
    const checkpoint = await savedRun(16);
    const firstRows = await rows();
    assert.equal(firstRows.reduce((total, n) => total + Number(n), 0), 16);
    await open("ja");
    await progress(16);
    assert.deepEqual(await rows(), firstRows);
    assert.deepEqual(await page.evaluate(() => window.experiments.map(x => x.trials)), [16]);
    await back();
    await field("trials").fill("4");
    await action("continue");
    await progress(20);
    assert.equal(await page.evaluate(() => window.experiments.at(-1).seed), checkpoint.nextSeed);
    // A progress frame cannot replace an editor after Previous. Record
    // the first visible count, including when motion is disabled.
    await back();
    await field("interval").selectOption("1");
    await field("trials").fill("999");
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      await lcd.evaluate(root => {
        window.firstTrialCount = 0;
        const watch = new MutationObserver(() => {
          const progress = root.querySelector("[data-prob-progress]");
          if (progress) {
            window.firstTrialCount = Number(progress.dataset.probProgress);
            watch.disconnect();
          }
        });
        watch.observe(root, { childList: true, subtree: true });
      });
      await action("restart");
      await page.waitForFunction(() => window.firstTrialCount > 0);
      assert.equal(await page.evaluate(() => window.firstTrialCount), reducedMotion === "reduce" ? 999 : 1);
      assert.equal(await lcd.locator(".lcd-content").evaluate(el => el.scrollTop), 0);
      await back();
      assert(await field("trials").evaluate(async input => {
        input.focus();
        input.setSelectionRange(1, 2);
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return input === document.activeElement && input.isConnected && input.selectionStart === 1;
      }));
      await page.evaluate(() => document.querySelector("[data-key-id=next]").click());
      await progress(999);
      await back();
    }
    await field("trials").fill("3");
    await action("continue");
    await progress(1002);
    const longRun = await savedRun(1002);
    const longRows = await rows();
    assert.equal(longRows.reduce((total, n) => total + Number(n), 0), 1002);
    await open("ko");
    await progress(1002);
    assert.deepEqual(await rows(), longRows);
    assert.deepEqual(await page.evaluate(() => window.experiments.map(x => x.trials)), [1]);
    assert.equal(await lcd.locator(".prob-export").count(), 0);
    await lcd.locator(".prob-limit").waitFor();
    await back();
    await field("trials").fill("1");
    await action("continue");
    await progress(1003);
    assert.equal(await page.evaluate(() => window.experiments.at(-1).seed), longRun.nextSeed);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("Probability OK. All 10001 binary splits, 132 language changes, twelve touch views, short and long continuation, malformed totals, reload, progress and reduced motion.");
}

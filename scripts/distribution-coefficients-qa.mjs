import assert from "node:assert/strict";

// Exercise real instrument keys. Observe the submitted family separately
// from the standard normal samples used only to draw the curve.
export async function verifyDistributionCoefficients(browser, server) {
  for (const [lang, phone] of [["en", false], ["de", true], ["ar", true]]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 414, height: 896 } : { width: 1366, height: 860 },
      hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox",
    });
    page.setDefaultTimeout(12000);
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const hit = node => phone ? node.tap() : node.click();
    const key = async sequence => {
      for (const name of sequence.split(" ")) await hit(page.locator('[data-key-id="' + name + '"]'));
    };
    const field = name => page.locator("#sci-distribution-" + name);
    const enter = async (name, keys) => {
      await hit(field(name));
      await key("ac " + keys);
    };
    const calls = () => page.evaluate(() => window.distributionInputs);
    const submit = async () => {
      const n = (await calls()).length;
      await key("exe");
      await page.locator("#sciLcdViewport .distribution-answer").waitFor();
      const submitted = await calls();
      assert.equal(submitted.length, n + 1);
      await key("prev");
      return submitted.at(-1);
    };
    const reject = async () => {
      const n = (await calls()).length;
      await key("exe");
      await page.locator("#sciLcdViewport .field-error:not(:empty)").waitFor();
      assert.equal((await calls()).length, n);
    };
    try {
      await page.addInitScript(() => {
        window.distributionInputs = [];
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...rest) {
          if (message?.op === "calc.stats") {
            const request = JSON.parse(message.req);
            if (request.action === "distribution" || request.queries?.length === 2)
              window.distributionInputs.push(request);
          }
          return send.call(this, message, ...rest);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home 3");
      const twoThirds = "0." + "6".repeat(33) + "7";
      const root = "1.414213562373095048801688724209698";
      const tau = "6.283185307179586476925286766559006";
      for (const [keys, raw, expected] of [
        ["2 divide 3", "2/3", twoThirds], ["fraction 2 down 3", "((2)/(3))", twoThirds],
        ["radical 2", "sqrt(2)", root], ["2 shift 7", "2π", tau], ["2 exp10 3", "2ᴇ(3)", "2e3"],
      ]) {
        await enter("sigma", keys);
        assert.equal(await field("sigma").inputValue(), raw);
        const answer = await submit();
        assert.deepEqual(answer.family, { kind: "normal", mean: "0", sigma: expected });
        assert.equal(await field("sigma").inputValue(), raw);
      }
      await enter("sigma", "1 divide 0");
      await reject();
      await enter("sigma", "shift minus radical 2");
      await reject();
      await enter("sigma", "1");
      await field("query").selectOption("inverse");
      await enter("sigma", "radical 2");
      await enter("x", "1 divide 2");
      const inverse = await submit();
      assert.equal(inverse.family.sigma, Math.SQRT2);
      assert.deepEqual(inverse.query, { kind: "inverse", p: 0.5 });
      await enter("sigma", "1");
      await field("query").selectOption("interval");
      await enter("lo", "shift minus radical 2");
      await enter("x", "2 shift 7");
      assert.deepEqual((await submit()).query, { kind: "interval", lo: "-" + root, hi: tau });
      await enter("lo", "1 divide 0");
      await field("query").selectOption("cdf");
      await field("x").fill("0; 1");
      assert.equal((await submit()).queries.length, 2, "The hidden lower endpoint should have no effect");
      await field("action").selectOption("binomial");
      await enter("n", "2 divide 3");
      await reject();
      await enter("n", "1 0");
      await enter("p", "1 divide 2");
      const binomial = await submit();
      assert.deepEqual(binomial.family, { kind: "binomial", n: 10, p: 0.5 });
      await enter("p", "2 shift 7");
      await reject();
      assert.deepEqual(faults, []);
    } catch (cause) {
      throw Error(lang + " " + cause.message + " " + (await page.locator("#sciLcdViewport").innerText()).slice(0, 220), { cause });
    } finally {
      await page.close();
    }
  }
}

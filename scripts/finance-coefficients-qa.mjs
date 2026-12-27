import assert from "node:assert/strict";

// Watch real worker calls. Only the cancellation check defers one outgoing
// document, then releases that same request to the original worker.
export async function verifyFinanceCoefficients(browser, server) {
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
    const lcd = page.locator("#sciLcdViewport");
    const field = name => lcd.locator('[data-finance-field="' + name + '"]');
    const enter = async (name, keys) => {
      await hit(field(name));
      await key("ac " + keys);
    };
    const calls = () => page.evaluate(() => window.financeInputs);
    const submit = async mode => {
      const n = (await calls()).length;
      await key("exe");
      await page.waitForSelector('[data-lcd-app="financial"][data-lcd-tab="result"]');
      const submitted = await calls();
      assert.equal(submitted.length, n + 1);
      assert.equal(submitted.at(-1).mode, mode);
      await key("prev");
      return submitted.at(-1);
    };
    const reject = async () => {
      const n = (await calls()).length;
      await key("exe");
      await lcd.locator('[role="alert"]:not(:empty)').first().waitFor();
      assert.equal((await calls()).length, n);
    };
    try {
      await page.addInitScript(() => {
        window.financeInputs = [];
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...rest) {
          if (message?.op === "financial.calculate") window.financeInputs.push(JSON.parse(message.req));
          if (message?.op === "calc.scientific.document" && window.deferCoefficient) {
            window.deferCoefficient = false;
            window.releaseCoefficient = () => send.call(this, message, ...rest);
            return;
          }
          return send.call(this, message, ...rest);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home power");
      const twoThirds = "0." + "6".repeat(33) + "7";
      for (const [keys, raw, expected] of [
        ["2 divide 3", "2/3", twoThirds], ["fraction 2 down 3", "((2)/(3))", twoThirds],
        ["radical 2", "sqrt(2)", "1.414213562373095048801688724209698"],
        ["2 shift 7", "2π", "6.283185307179586476925286766559006"], ["2 exp10 3", "2ᴇ(3)", "2e3"],
      ]) {
        await enter("rate", keys);
        assert.equal(await field("rate").inputValue(), raw);
        assert.equal((await submit("simple")).rate, expected);
        assert.equal(await field("rate").inputValue(), raw);
      }
      await enter("rate", "1 divide 0");
      await reject();
      await enter("rate", "radical 2");
      await page.evaluate(() => { window.deferCoefficient = true; });
      await key("exe");
      await page.waitForFunction(() => typeof window.releaseCoefficient === "function");
      await enter("rate", "9");
      await page.evaluate(() => window.releaseCoefficient());
      assert.equal((await submit("simple")).rate, "9");
      assert.equal((await calls()).length, 6, "A late coefficient must not submit an older loan");
      await enter("days", "1 divide 2");
      await reject();
      await field("mode").selectOption("tvm");
      await field("solve").selectOption("pmt");
      await enter("rate", "2 decimal 5 divide 0 decimal 5");
      const source = await field("rate").inputValue();
      assert.equal((await submit("tvm")).rate, "5");
      assert.equal(await field("rate").inputValue(), source);
      await field("mode").selectOption("amortization");
      assert.equal((await submit("amortization")).rate, "5");
      await enter("rate", "9");
      const offer = lcd.locator(".financial-offer button");
      await offer.waitFor();
      await hit(offer);
      assert.doesNotMatch(await field("rate").inputValue(), /\?/);
      assert.equal((await submit("amortization")).rate, "5");
      assert.deepEqual(faults, []);
    } catch (cause) {
      throw Error(lang + " " + cause.message + " " + (await lcd.innerText()).slice(0, 230), { cause });
    } finally {
      await page.close();
    }
  }
}

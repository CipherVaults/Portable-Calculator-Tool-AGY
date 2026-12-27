import assert from "node:assert/strict";

export async function verifyRecursionCoefficients(browser, server) {
  for (const [lang, phone] of [["en", false], ["de", true], ["ar", true]]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 414, height: 896 } : { width: 1366, height: 860 },
      hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox",
    });
    page.setDefaultTimeout(11000);
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const hit = node => phone ? node.tap() : node.click();
    const key = async sequence => {
      for (const name of sequence.split(" ")) await hit(page.locator('[data-key-id="' + name + '"]'));
    };
    const lcd = page.locator("#sciLcdViewport");
    const field = name => lcd.locator('[data-field="' + name + '"]');
    const enter = async (name, keys) => {
      await hit(field(name));
      await key("ac" + (keys ? " " + keys : ""));
    };
    const calls = () => page.evaluate(() => window.sequenceInputs);
    const submit = async () => {
      const n = (await calls()).length;
      await key("exe");
      await page.waitForSelector('[data-lcd-app="recursion"][data-lcd-tab="table"]');
      const submitted = await calls();
      assert.equal(submitted.length, n + 1);
      await key("prev");
      return submitted.at(-1).rules;
    };
    try {
      await page.addInitScript(() => {
        window.sequenceInputs = [];
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function(message, ...rest) {
          if (message?.op === "calc.recurrence.table") window.sequenceInputs.push(JSON.parse(message.req));
          if (message?.op === "calc.scientific.document" && window.deferSeed) {
            window.deferSeed = false;
            window.releaseSeed = () => send.call(this, message, ...rest);
            return;
          }
          return send.call(this, message, ...rest);
        };
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("home 7");
      const third = "0." + "3".repeat(34);
      const twoPi = "6.283185307179586476925286766559006";
      const sqrt2 = "1.414213562373095048801688724209698";
      await enter("seeds", "1 divide 3 comma 2 shift 7");
      const raw = await field("seeds").inputValue();
      assert.match(raw, /^1\/3[,،;؛] *2π$/);
      assert.deepEqual((await submit())[0].seeds, [third, twoPi]);
      assert.equal(await field("seeds").inputValue(), raw);

      await field("rhs").fill("a(n)+1");
      await field("rhsB").fill("b(n)+2");
      await field("rhsC").fill("c(n)+3");
      await enter("seeds", "radical 2");
      await enter("seedsB", "2 exp10 3");
      await enter("seedsC", "fraction 1 down 3");
      const parallel = await submit();
      assert.deepEqual(parallel.map(rule => [rule.id, rule.order, ...rule.seeds]),
        [["a", 1, sqrt2], ["b", 1, "2e3"], ["c", 1, third]]);
      await field("rhsB").fill("");
      await field("rhsC").fill("");
      for (const text of ["1/0", "2πxyz", "1/3;;2π", "1;2;3"]) {
        const n = (await calls()).length;
        await field("seeds").fill(text);
        await key("exe");
        await lcd.locator('[role="alert"]:not(:empty)').first().waitFor();
        assert.equal((await calls()).length, n);
        assert.equal(await field("seeds").inputValue(), text);
      }
      await enter("seeds", "radical 2");
      await page.evaluate(() => { window.deferSeed = true; });
      await key("exe");
      await page.waitForFunction(() => typeof window.releaseSeed === "function");
      await enter("seeds", "2 decimal 5 divide 0 decimal 5");
      await page.evaluate(() => window.releaseSeed());
      assert.deepEqual((await submit())[0].seeds, ["5"]);
      assert.equal((await calls()).length, 3);
      await field("rhs").fill("n");
      await enter("seeds", "");
      assert.deepEqual((await submit())[0], { id: "a", rhs: "n", order: 0, seeds: [] });
      assert.deepEqual(faults, []);
    } catch (cause) {
      throw Error(lang + " " + cause.message + " " + (await lcd.innerText()).slice(0, 220), { cause });
    } finally {
      await page.close();
    }
  }
}

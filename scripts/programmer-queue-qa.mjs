import assert from "node:assert/strict";

// Stop the real Worker just before it receives a chosen request. No fake
// arithmetic, OS clipboard, sleep or assumptions about the speed of the host.
export async function verifyProgrammerQueue(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.addInitScript(() => {
      window.copies = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (value) => window.copies.push(value) },
      });
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...args) {
        if (window.holdOp && message?.op === window.holdOp) {
          window.holdOp = null;
          window.releaseKey = () => {
            window.releaseKey = null;
            post.call(this, message, ...args);
          };
          return;
        }
        post.call(this, message, ...args);
      };
    });
    const wait = async () => page.locator('#card-programmer:not([aria-busy="true"])').waitFor();
    const clip = () => page.evaluate(() => window.copies);
    const key = (name) => page.locator('[data-prog-key="' + name + '"]:visible').first().click();
    const start = async () => {
      await page.goto(server.url + "/?view=programmer&lang=en");
      await page.waitForSelector('html[data-engine-ready="true"]');
      await page.locator("#tabProgrammerBtn").click();
      await wait();
    };
    const hold = (op = "prog.press") => page.evaluate((name) => { window.holdOp = name; }, op);
    const blocked = async () => {
      await page.waitForFunction(() => !!window.releaseKey);
      assert.equal(await page.getAttribute("#card-programmer", "aria-busy"), "true");
    };
    const release = async () => {
      await page.evaluate(() => window.releaseKey());
      await page.locator('#card-programmer:not([aria-busy="true"])').waitFor({ state: "attached" });
    };
    await start();
    await hold();
    await page.locator("#progRowHex").click();
    await blocked();
    await page.keyboard.press("f");
    await key("a");
    await release();
    assert.equal(await page.textContent("#progValHex"), "FA");

    // Queue a bit change and a later digit around Copy. Only the bit change
    // belongs to the value being copied.
    await hold("prog.toggle_bit");
    await page.locator('#progBitGrid [data-bit-index="0"]').click();
    await blocked();
    await page.locator("#progCopyBtn").click();
    await key("2");
    assert.deepEqual(await clip(), []);
    await release();
    assert.deepEqual(await clip(), ["0xFB"]);
    assert.notEqual(await page.textContent("#progValHex"), "FB");

    for (const [button, destination] of [
      ["progCopyBtn", null],
      ["progToStdBtn", "#stdDisplay"],
      ["progToSciBtn", "#sciExprInput"],
      ["progToSciBtn", "cancelled"],
    ]) {
      await start();
      await page.locator("#progRowHex").click();
      await key("7");
      await wait();
      await hold();
      await key("f");
      await blocked();
      await page.locator("#" + button).click();
      if (destination === "cancelled") await page.locator("#tabUnitsBtn").click();
      else assert.equal(await page.isVisible("#tool-programmer"), true);
      assert.deepEqual(await clip(), []);
      await release();
      assert.equal(await page.textContent("#progValDec"), "127");
      if (destination === "cancelled") {
        assert.equal(await page.isVisible("#tool-units"), true);
      } else if (destination) {
        await page.waitForFunction((selector) => {
          const node = document.querySelector(selector);
          return (node?.value ?? node?.textContent) === "127";
        }, destination);
      } else {
        assert.deepEqual(await clip(), ["0x7F"]);
      }
    }
    await start();
    await key("7");
    await key("div");
    await key("0");
    await wait();
    await hold();
    await key("equals");
    await blocked();
    await page.locator("#progCopyBtn").click();
    await release();
    assert.equal(await page.isVisible("#progError"), true);
    assert.deepEqual(await clip(), []);
    await key("clear");
    await key("3");
    await wait();
    await page.locator("#progCopyBtn").click();
    assert.deepEqual(await clip(), ["3"]);
    assert.deepEqual(errors, []);
    console.log("Programmer input OK. Delayed base, bit, copy, both handoffs, cancellation and recovery.");
  } finally {
    await page.close();
  }
}

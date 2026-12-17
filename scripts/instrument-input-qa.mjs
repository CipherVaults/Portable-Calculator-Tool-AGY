import assert from "node:assert/strict";

// A plain click() cannot reproduce browser Back on a sideways swipe or
// Chromium's missing click on the first tap after a drag. Use touch events.
export async function verifyInstrumentInput(browser, server) {
  for (const [lang, width, height, theme] of [
    ["ja", 390, 844, "terminal"], ["zh-Hans", 360, 800, "daylight"], ["ar", 1280, 720, "retro"],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: width < 800 });
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=150");
      await page.waitForSelector("html[data-engine-ready=true]");
      await page.locator("[data-key-id=home]").tap();
      await page.locator("#sciHomeGrid [data-app=calculate]").tap();
      const expression = page.locator("#sciExprInput");
      await expression.waitFor({ state: "visible" });
      const key = id => page.locator('[data-key-id="' + id + '"]');
      const centre = id => key(id).evaluate(n => {
        const box = n.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      });
      const [seven, eight, nine, left] = await Promise.all(["7", "8", "9", "left"].map(centre));
      const client = await page.context().newCDPSession(page);
      const finger = (type, point) => client.send("Input.dispatchTouchEvent", {
        type, touchPoints: point ? [point] : [],
      });
      const now = Date.now();
      await page.clock.install({ time: new Date(now) });
      await page.clock.pauseAt(new Date(now + 10000));
      const tick = ms => page.clock.runFor(ms);
      const cursor = () => expression.evaluate(n => n.selectionStart);
      const held = name => page.locator(".instrument-key." + name).evaluateAll(nodes => nodes.map(n => n.dataset.keyId));

      await finger("touchStart", seven);
      await finger("touchCancel");
      await finger("touchStart", seven);
      await finger("touchMove", eight);
      await finger("touchMove", nine);
      await finger("touchEnd");
      assert.equal(await expression.inputValue(), "");
      assert.deepEqual(await held("is-pointer-down"), []);
      for (const point of [seven, eight, nine]) {
        await finger("touchStart", point);
        await finger("touchEnd");
      }
      assert.equal(await expression.inputValue(), "789", lang);
      await finger("touchStart", seven);
      await tick(550);
      assert.deepEqual(await held("is-key-held"), ["7"]);
      assert.equal(await expression.inputValue(), "789");
      await finger("touchEnd");
      assert.equal(await expression.inputValue(), "7897");

      await page.mouse.move(seven.x, seven.y);
      await page.mouse.down();
      await page.mouse.move(nine.x, nine.y);
      await page.mouse.move(seven.x, seven.y);
      await page.mouse.up();
      assert.equal(await expression.inputValue(), "7897");
      await expression.fill("123456789");
      await expression.evaluate(n => n.setSelectionRange(8, 8));
      await page.mouse.move(left.x, left.y);
      await page.mouse.down();
      await tick(435);
      assert.equal(await cursor(), 8);
      await tick(25);
      assert.equal(await cursor(), 7);
      await tick(400);
      assert.equal(await cursor(), 4);
      await page.mouse.up();
      await tick(500);
      assert.equal(await cursor(), 4);
      assert.deepEqual(await held("is-key-held"), []);

      await key("7").focus();
      await page.keyboard.down("Space");
      await tick(520);
      assert.deepEqual(await held("is-key-pressed"), ["7"]);
      assert.equal(await expression.inputValue(), "123456789");
      await page.keyboard.up("Space");
      assert.equal(await expression.inputValue(), "1234756789");
      assert.deepEqual(await held("is-key-pressed"), []);
      await key("7").focus();
      await page.keyboard.press("Enter");
      assert.equal(await expression.inputValue(), "12347756789");
      await tick(200);
      await expression.fill("");
      await page.keyboard.press("7");
      await tick(75);
      await page.keyboard.press("7");
      await tick(65);
      assert.deepEqual(await held("is-key-pressed"), ["7"]);
      await tick(80);
      assert.deepEqual(await held("is-key-pressed"), []);
      await page.keyboard.press("+");
      assert.deepEqual(await held("is-key-pressed"), ["plus"]);
      assert.equal(await expression.inputValue(), "77+");
      // Both ends belong to one cap. Reverse it before the first 110 ms
      // keyboard cue fades, then hand it directly to the pointer.
      await tick(150);
      const pageUp = await centre("page-up");
      const pageDown = await centre("page-down");
      const turn = async (keyName, direction) => {
        await key("page-up").focus();
        await page.keyboard.press(keyName);
        assert.deepEqual(await held("is-key-pressed"), [direction]);
        await tick(45);
      };
      await turn("PageDown", "page-down");
      await turn("PageUp", "page-up");
      await turn("PageDown", "page-down");
      await tick(70);
      assert.deepEqual(await held("is-key-pressed"), []);
      for (const [half, opposite, point] of [
        ["page-up", "PageDown", pageUp], ["page-down", "PageUp", pageDown],
      ]) {
        await key(half).focus();
        await page.keyboard.press(opposite);
        await finger("touchStart", point);
        assert.deepEqual(await held("is-pointer-down"), [half]);
        assert.deepEqual(await held("is-key-pressed"), []);
        await page.keyboard.press(opposite);
        assert.deepEqual(await held("is-key-pressed"), []);
        assert.deepEqual(await held("is-pointer-down"), [half]);
        await finger("touchCancel");
        await tick(135);
        assert.deepEqual(await held("is-pointer-down"), []);
        assert.deepEqual(await held("is-key-pressed"), []);
        await key(half).focus();
        await page.keyboard.down("Space");
        await tick(530);
        assert.deepEqual(await held("is-key-pressed"), [half]);
        await page.keyboard.up("Space");
        assert.deepEqual(await held("is-key-pressed"), []);
      }
      assert.deepEqual(errors, []);
      await page.clock.resume();
    } finally {
      await page.close();
    }
  }
  console.log("Keypad OK. Cancel, swipe, immediate touch, mouse re-entry, arrow repeat, Space, Enter, rapid typing and Page reversals.");
}

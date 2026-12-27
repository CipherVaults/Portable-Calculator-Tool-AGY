// Exercise the actual instrument keys and observe (never replace) the engine
// requests. Screen text alone cannot identify an unseen default operand.
import assert from "node:assert/strict";

async function checkPanel(browser, server, { phone, lang, theme, scale }) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 860 },
    isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  const lcd = page.locator("#sciLcdViewport");
  const key = async (...names) => {
    for (const name of names) {
      const button = page.locator('[data-key-id="' + name + '"]');
      if (phone) await button.tap();
      else await button.click();
    }
  };
  const control = name => lcd.locator("#sci-" + name);
  const eq = name => control("equation-" + name);
  const fields = async () => lcd.locator(".sci-fields input").evaluateAll(nodes => nodes.map(node => node.value));
  const onScreen = async field => {
    const visible = await field.evaluate(node => {
      const box = node.getBoundingClientRect();
      const area = node.closest(".lcd-content").getBoundingClientRect();
      const grid = node.closest(".sci-matrix-input")?.getBoundingClientRect() || area;
      return node.hasAttribute("data-coefficient-active") && box.width > 0 && box.height > 0 &&
        box.top >= area.top - 2 && box.bottom <= area.bottom + 2 &&
        box.left >= Math.max(grid.left, area.left) - 2 && box.right <= Math.min(grid.right, area.right) + 2;
    });
    assert(visible, "Active input must fit within the LCD and any scrolling grid");
  };
  const result = async op => {
    await page.waitForFunction(() => document.getElementById("card-scientific").dataset.lcdTab === "result" ||
      document.querySelector("#sciLcdViewport .field-error:not(:empty)"));
    assert.equal(await lcd.locator(".field-error:not(:empty)").count(), 0, await lcd.innerText());
    const args = await page.evaluate(op => window.gridSubmits.filter(c => c.op === op).at(-1)?.args, op);
    assert(args, op + " was not submitted");
    return args;
  };
  const count = () => page.evaluate(() => window.gridSubmits.length);
  try {
    await page.addInitScript(() => {
      window.gridSubmits = [];
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(message, ...rest) {
        if (["calc.equation", "calc.matrix", "calc.vector"].includes(message?.op))
          window.gridSubmits.push({ op: message.op, args: JSON.parse(message.req) });
        return send.call(this, message, ...rest);
      };
    });
    const query = new URLSearchParams({ view: "scientific", lang, theme, scale, digits: "latin" });
    await page.goto(server.url + "/?" + query);
    await page.waitForSelector("html[data-engine-ready=true]");
    await key("home", "2");
    assert.deepEqual(await fields(), ["", "", ""]);
    assert.equal(await eq("action").evaluate(node => getComputedStyle(node).colorScheme), "light");
    await key("1", "exe");
    await onScreen(eq("b"));
    await key("exe");
    assert.equal(await eq("b").getAttribute("aria-invalid"), "true");
    assert.equal(await count(), 0, "Do not solve a partially entered equation");
    await key("2", "exe");
    await onScreen(eq("c"));
    await key("shift", "minus", "2", "exe");
    assert.deepEqual((await result("calc.equation")).coefficients, ["1", "2", "-2"]);
    assert.equal(await count(), 1);
    await key("prev");
    assert.deepEqual(await fields(), ["1", "2", "-2"]);
    await eq("a").click();
    await key("ac", "fraction", "1", "down", "3");
    assert.deepEqual(await fields(), ["((1)/(3))", "2", "-2"]);
    await key("ok");
    assert.deepEqual((await result("calc.equation")).coefficients, ["0." + "3".repeat(34), "2", "-2"]);
    await key("prev");
    await eq("b").fill("1/0");
    await key("ok");
    assert.equal(await count(), 2);
    assert.equal(await eq("b").getAttribute("aria-invalid"), "true");
    await onScreen(eq("b"));
    await key("2", "decimal", "5", "divide", "5", "ok");
    assert.deepEqual((await result("calc.equation")).coefficients, ["0." + "3".repeat(34), "0.5", "-2"]);
    await key("prev");
    await eq("action").selectOption("linear");
    assert.deepEqual(await fields(), Array(6).fill(""));
    const row = [["3"], ["shift", "minus", "2"], ["4"], ["2"], ["1"], ["1", "1"]];
    for (const entry of row) await key(...entry, "exe");
    const solved = await result("calc.equation");
    assert.deepEqual(solved.matrix, [["3", "-2"], ["2", "1"]]);
    assert.deepEqual(solved.rhs, ["4", "11"]);
    await key("prev");
    await eq("size").selectOption("6");
    assert.deepEqual(await fields(), Array(42).fill(""));
    await eq("A05").fill("3");
    await key("exe");
    await onScreen(eq("b00"));
    await key("4", "exe");
    await onScreen(eq("A10"));
    assert.equal(await count(), 4);
    await eq("action").selectOption("root");
    assert.equal(await eq("expression").inputValue(), "x^2-2");
    await key("exe");
    assert.equal((await result("calc.equation")).action, "root");
    await key("home", "comma");
    assert.deepEqual((await fields()).slice(0, 8), Array(8).fill(""));
    for (const digit of ["1", "2", "3", "4"]) await key(digit, "exe");
    await onScreen(control("matrix-B00"));
    assert.deepEqual((await fields()).slice(0, 8), ["1", "2", "3", "4", "", "", "", ""]);
    await key("ok");
    assert.equal(await count(), 5);
    for (const digit of ["5", "6", "7", "8"]) await key(digit, "exe");
    const added = await result("calc.matrix");
    assert.deepEqual(added.a, [["1", "2"], ["3", "4"]]);
    assert.deepEqual(added.b, [["5", "6"], ["7", "8"]]);
    await key("prev");
    await control("matrix-action").selectOption("inverse");
    assert.equal(await control("matrix-example").isDisabled(), true, "An example cannot replace A");
    await key("exe");
    assert.deepEqual((await result("calc.matrix")).a, added.a);
    await key("prev");
    const action = control("matrix-action");
    await action.selectOption("det");
    await control("matrix-A01").fill("3");
    await control("matrix-A10").fill("2");
    await action.selectOption("sub");
    await key("exe");
    const subtracted = await result("calc.matrix");
    assert.deepEqual(subtracted.a, [["1", "3"], ["2", "4"]]);
    assert.deepEqual(subtracted.b, added.b, "B survives an intervening unary operation");
    await key("prev");
    await action.selectOption("det");
    await key("exe");
    const determinant = await result("calc.matrix");
    assert.equal(determinant.action, "det");
    assert.deepEqual(determinant.a, subtracted.a);
    await key("prev");
    await action.selectOption("inverse");
    await control("matrix-size").selectOption("3");
    assert.deepEqual((await fields()).slice(0, 9), Array(9).fill(""));
    await control("matrix-example").click();
    await key("ok");
    assert.deepEqual((await result("calc.matrix")).a, [["1", "0", "0"], ["0", "1", "0"], ["0", "0", "1"]]);
    await key("prev");
    await control("matrix-size").selectOption("2");
    assert.deepEqual((await fields()).slice(0, 4), ["1", "3", "2", "4"]);
    await action.selectOption("angle");
    for (const [name, value] of Object.entries({ u00: "1", u01: "1", v00: "-1", v01: "1" }))
      await control("matrix-" + name).fill(value);
    await key("ok");
    assert.equal((await result("calc.vector")).angleUnit, "deg");
    const calls = await count();
    await key("settings", "2", "2");
    if (await page.locator("#sciLcdMenu").isVisible()) await key("back");
    await page.waitForFunction(() => window.gridSubmits.at(-1)?.args?.angleUnit === "rad" &&
      /1[.,٫]57079/.test(document.getElementById("sciLcdViewport").textContent));
    assert.equal(await count(), calls + 1);
    assert.equal((await result("calc.vector")).angleUnit, "rad");
    const root = "1.414213562373095048801688724209698";
    const tau = "6.283185307179586476925286766559006";
    await key("prev");
    await action.selectOption("det");
    await control("matrix-size").selectOption("2");
    await control("matrix-A00").click();
    await key("ac", "radical", "2", "exe");
    await onScreen(control("matrix-A01"));
    await key("ac", "2", "shift", "7", "exe");
    await key("ac", "2", "exp10", "3", "exe");
    await onScreen(control("matrix-A11"));
    assert.equal(await count(), calls + 1);
    await key("ac", "fraction", "2", "down", "3", "exe");
    assert.deepEqual((await result("calc.matrix")).a, [[root, tau], ["2e3", "0." + "6".repeat(33) + "7"]]);
    await key("prev");
    assert.deepEqual((await fields()).slice(0, 4), ["sqrt(2)", "2π", "2ᴇ(3)", "((2)/(3))"]);
    await key("home", "2");
    if (!await eq("action").isVisible()) await key("prev");
    await eq("action").selectOption("quadratic");
    await eq("a").click();
    await key("ac", "radical", "shift", "minus", "2", "exe");
    await onScreen(eq("a"));
    assert.equal(await eq("a").getAttribute("aria-invalid"), "true");
    await key("ac", "shift", "minus", "radical", "2", "exe");
    await onScreen(eq("b"));
    await key("ac", "2", "decimal", "0", "shift", "7", "exe");
    await onScreen(eq("c"));
    await key("ac", "2", "exp10", "exe");
    assert.equal(await eq("c").getAttribute("aria-invalid"), "true");
    assert.equal(await count(), calls + 2);
    await key("ac", "2", "exp10", "shift", "minus", "3", "exe");
    assert.deepEqual((await result("calc.equation")).coefficients, ["-" + root, tau, "2e-3"]);
    assert.equal(await count(), calls + 3);
    assert.deepEqual(failures, []);
  } catch (e) {
    throw Error([lang, theme, phone ? "phone" : "desktop", e.message, (await lcd.innerText()).slice(0, 300)].join(" "), { cause: e });
  } finally {
    await page.close();
  }
}

export async function verifyEquationEntry(browser, server) {
  for (const options of [
    { phone: false, lang: "en", theme: "terminal", scale: 100 },
    { phone: true, lang: "de", theme: "daylight", scale: 100 },
    { phone: true, lang: "ar", theme: "retro", scale: 150 },
    { phone: true, lang: "ja", theme: "terminal", scale: 115 },
  ]) await checkPanel(browser, server, options);
}

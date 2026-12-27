// Exercise the numeric inequality editor through the instrument, including
// the worked guide example. Inspect what the real worker received.
import assert from "node:assert/strict";

async function exercise(browser, server, phone, lang, theme, scale) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 860 },
    isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const lcd = page.locator("#sciLcdViewport");
  const field = name => lcd.locator('[data-field="' + name + '"]');
  const press = async sequence => {
    for (const name of sequence.split(" ")) {
      const button = page.locator('[data-key-id="' + name + '"]');
      if (phone) await button.tap(); else await button.click();
    }
  };
  const calls = () => page.evaluate(() => window.inequalities);
  const check = async (coefficients, relation, total) => {
    await page.waitForSelector('[data-lcd-app="inequality"][data-lcd-tab="result"]', { timeout: 8000 });
    const data = await calls();
    assert.equal(data.length, total);
    assert.deepEqual(data.at(-1), { coefficients, relation });
    return lcd.locator(".lcd-output").innerText();
  };
  const current = async name => {
    assert(await field(name).evaluate(node => {
      const box = node.getBoundingClientRect(), area = node.closest(".lcd-content").getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.top >= area.top - 2 && box.bottom <= area.bottom + 2 &&
        box.left >= area.left - 2 && box.right <= area.right + 2;
    }), name + " did not fit on screen");
  };
  try {
    await page.addInitScript(() => {
      window.inequalities = [];
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(message, ...rest) {
        if (message?.op === "calc.inequality.solve") window.inequalities.push(JSON.parse(message.req));
        return send.call(this, message, ...rest);
      };
    });
    const query = new URLSearchParams({ view: "scientific", lang, theme, scale, digits: "latin" });
    await page.goto(server.url + "/?" + query);
    await page.waitForSelector("html[data-engine-ready=true]");
    await press("home 6");
    assert.deepEqual(await lcd.locator("input:visible").evaluateAll(nodes => nodes.map(n => n.value)), ["", "", ""]);
    await field("relation").selectOption("ge");
    await press("1 exe");
    await current("a1");
    await press("exe");
    assert.equal((await calls()).length, 0);
    await press("2 exe");
    await current("a0");
    await press("shift minus 3 divide 4 exe");
    const intervals = await check(["1", "2", "-0.75"], "ge", 1);
    assert.match(intervals, /3228/);
    assert.match(intervals, /∞.*\].*∪.*\[.*∞/);
    await press("prev");
    await field("a0").click();
    await press("ac 3 divide 0 exe");
    await lcd.locator(".lcd-error:not(:empty)").waitFor();
    assert.equal((await calls()).length, 1);
    assert.equal(await field("a0").inputValue(), "3/0");
    await press("ac shift minus 3 divide 4");
    await field("model").selectOption("grid3");
    assert.equal(await field("a3").inputValue(), "");
    await field("a3").fill("1");
    await field("a2").fill("0");
    await field("a1").fill("-1");
    await field("a0").fill("0");
    await press("exe");
    await check(["1", "0", "-1", "0"], "ge", 2);
    await press("prev");
    await field("model").selectOption("grid4");
    await field("a4").fill("1");
    await field("a3").fill("0");
    await field("a1").fill("0");
    await field("a0").fill("-1");
    await press("exe");
    await check(["1", "0", "0", "0", "-1"], "ge", 3);
    await press("prev");
    await field("model").selectOption("polynomial");
    await field("relation").selectOption("lt");
    await field("coefficients").fill("1; -5; 6");
    await press("exe");
    assert.match(await check(["1", "-5", "6"], "lt", 4), /2.*3/);
    await press("prev");
    await field("coefficients").fill("1; ; -2");
    await press("exe");
    await lcd.locator(".lcd-error:not(:empty)").waitFor();
    assert.equal((await calls()).length, 4);
    await field("model").selectOption("expression");
    await field("expression").fill("x");
    await press("ac 2");
    assert.equal(await field("expression").inputValue(), "2");
    assert.equal(await field("coefficients").inputValue(), "1; ; -2");
    const root = "1.414213562373095048801688724209698";
    const tau = "6.283185307179586476925286766559006";
    await field("model").selectOption("grid2");
    await field("relation").selectOption("ge");
    await field("a2").click();
    await press("ac radical 2 exe");
    await current("a1");
    await press("ac 0 exe");
    await current("a0");
    await press("ac shift minus 1 exe");
    await check([root, "0", "-1"], "ge", 5);
    await press("prev");
    assert.equal(await field("a2").inputValue(), "sqrt(2)");
    await field("a2").click();
    await press("ac 2 shift 7 exe exe exe");
    await check([tau, "0", "-1"], "ge", 6);
    await press("prev");
    assert.equal(await field("a2").inputValue(), "2π");
    await field("a2").click();
    await press("ac 2 exp10 3 exe exe exe");
    await check(["2e3", "0", "-1"], "ge", 7);
    await press("prev");
    assert.equal(await field("a2").inputValue(), "2ᴇ(3)");
    await field("model").selectOption("polynomial");
    // Preserve the engine's certification limit. Never round two long
    // coefficient values to make this difficult case look solvable.
    await field("coefficients").fill("√2; 2π; -2×10^3");
    await press("exe");
    await lcd.locator(".lcd-error:not(:empty)").waitFor();
    assert.deepEqual((await calls()).at(-1), { coefficients: [root, tau, "-2e3"], relation: "ge" });
    if (lang === "en") assert.match(await lcd.innerText(), /exact rational certification budget/i);
    await field("coefficients").fill("√2; 0; -1");
    await press("exe");
    await check([root, "0", "-1"], "ge", 9);
    assert.deepEqual(errors, []);
  } catch (e) {
    throw Error([lang, theme, phone ? "phone" : "desktop", e.message, (await lcd.innerText()).slice(0,300),
      JSON.stringify((await calls())?.at(-1))].join(" "), { cause: e });
  } finally { await page.close(); }
}

export async function verifyInequalityEntry(browser, server) {
  for (const args of [[false,"en","obsidian",100], [true,"ar","retro",150], [true,"de","daylight",115]])
    await exercise(browser, server, ...args);
}

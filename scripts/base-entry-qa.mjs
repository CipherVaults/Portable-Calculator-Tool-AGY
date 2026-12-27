// The Base-N screen has its own Ans, radix, letter keys and catalog.
// Verify through real input events so a working evaluator cannot mask a broken deck.
import assert from "node:assert/strict";

async function checkBase(browser, server, { lang, theme, phone, scale }) {
  const page = await browser.newPage({
    viewport: phone ? { width: 414, height: 896 } : { width: 1440, height: 900 },
    isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  const lcd = page.locator("#sciLcdViewport");
  const field = name => lcd.locator('[data-field="' + name + '"]');
  const a = field("a");
  async function key(sequence) {
    for (const name of sequence.split(" ")) {
      const button = page.locator('[data-key-id="' + name + '"]');
      if (phone) await button.tap(); else await button.click();
    }
  }
  async function answer(decimal, other = {}) {
    await key("exe");
    await page.waitForFunction(() =>
      document.querySelector("#sciLcdViewport .lcd-output tbody tr") ||
      document.querySelector("#sciLcdViewport .lcd-error:not(:empty)"));
    const table = Object.fromEntries(await lcd.locator(".lcd-output tbody tr").evaluateAll(rows =>
      rows.map(row => [...row.cells].map(cell => cell.textContent.replace(/\s+/g, "")))));
    for (const [radix, expected] of Object.entries({ DEC: String(decimal), ...other }))
      assert.equal(table[radix], expected, radix + " expected " + expected + " in " + await lcd.innerText());
  }
  async function refused(value) {
    await a.fill(value);
    await key("exe");
    await lcd.locator(".lcd-error:not(:empty)").waitFor();
    assert.equal(await lcd.locator(".lcd-output tbody").count(), 0);
    assert.equal(await a.inputValue(), value);
  }
  try {
    const query = new URLSearchParams({ view: "scientific", lang, theme, scale, digits: "latin" });
    await page.goto(server.url + "/?" + query);
    await page.waitForSelector("html[data-engine-ready=true]");
    await key("home");
    assert.equal(await page.locator("#sciHomeGrid [data-app=base]").getAttribute("data-option"), "J");
    await key("tan");
    assert.equal(await field("width").inputValue(), "dword");
    assert.equal(await a.inputValue(), "");
    await key("1 0 plus catalog 2 2 1 0 plus catalog 2 3 1 0");
    assert.equal(await a.inputValue(), "10+h10+b10");
    await answer(28, { HEX: "1C", BIN: "00011100", OCT: "34" });
    await key("format");
    assert.equal(await a.inputValue(), "");
    assert.equal(await field("radix").inputValue(), "hex");
    await key("shift format");
    assert.equal(await a.inputValue(), "1C");
    await key("ac 1 exp plus 1");
    await answer(32, { HEX: "20" });
    await key("1 2 0 catalog 3 3 var-x power");
    await answer(32, { HEX: "20" });
    await key("catalog 1 2 square square exp");
    await answer(48879, { HEX: "BEEF" });
    await key("catalog 2 3 1 1 plus catalog 2 1 1 0");
    await answer(13, { HEX: "D" });
    await key("format catalog 3 1 1 1 0 0 1 0");
    await answer(-50, { HEX: "FFFFFFCE" });
    await key("format format shift format");
    assert.equal(await a.inputValue(), "-50");
    await key("ac");
    await refused("2147483647+1-1");
    await refused("-2147483648/-1");
    await refused("1/0");
    await refused("h100000000");
    await key("ac shift format");
    assert.equal(await a.inputValue(), "-50", "An error must not replace the last valid Ans");
    await a.fill("-2147483648");
    await answer(-2147483648, { HEX: "80000000" });
    await key("ac");
    await field("width").selectOption("qword");
    await a.fill("9223372036854775807");
    await answer("9223372036854775807", { HEX: "7FFFFFFFFFFFFFFF" });
    await key("plus 1 exe");
    await lcd.locator(".lcd-error:not(:empty)").waitFor();
    await key("home 1 tools 3 ac shift format");
    assert.equal(await a.inputValue(), "0", "Leaving Base-N resets only its local answer");
    assert.deepEqual(errors, []);
  } catch (error) {
    throw new Error([lang, theme, error.message, (await lcd.innerText().catch(() => "")).slice(0,240)].join(" "), { cause: error });
  } finally {
    await page.close();
  }
}

export async function verifyBaseEntry(browser, server) {
  for (const options of [
    { lang: "en", theme: "terminal", phone: false, scale: 100 },
    { lang: "ar", theme: "retro", phone: true, scale: 150 },
    { lang: "ja", theme: "daylight", phone: true, scale: 115 },
  ]) await checkBase(browser, server, options);
}

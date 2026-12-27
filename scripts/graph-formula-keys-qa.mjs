import assert from "node:assert/strict";

// On the function list EXE advances to another row. NEXT opens the graph.
// UP from the initial implicit selection explicitly highlights the first row.
export async function verifyGraphFormulaKeys(browser, server) {
  for (const [lang, phone] of [["en", false], ["de", true], ["ar", true]]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 414, height: 896 } : { width: 1550, height: 1100 },
      hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox",
    });
    page.setDefaultTimeout(11000);
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const lcd = page.locator("#sciLcdViewport");
    const key = async sequence => {
      for (const id of sequence.split(" ")) {
        const node = page.locator('[data-key-id="' + id + '"]');
        if (phone) await node.tap(); else await node.click();
      }
    };
    const formula = i => lcd.locator('[data-graph-field="y' + i + '"]');
    const highlighted = async i => assert.equal(await formula(i).evaluate(node =>
      node === document.activeElement && node.selectionStart === 0 && node.selectionEnd === node.value.length), true);
    const table = async () => {
      await key("next");
      await lcd.locator(".ig-window[data-review]").waitFor();
      await key("exe");
      await lcd.locator(".ig-canvas:not([aria-busy])").waitFor();
      await key("next");
      await lcd.locator("tr[data-row='4']").waitFor();
      return lcd.locator("tbody tr").evaluateAll(rows => rows.map(row => [...row.cells].map(td =>
        td.textContent.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632)).replace(/[٫,]/g, ".").replaceAll("−", "-"))));
    };
    const first = async () => {
      await key("prev prev up");
      await highlighted(0);
    };
    try {
      await page.goto(server.url + "/?view=scientific&lang=" + lang + "&digits=latin");
      await page.waitForSelector("html[data-engine-ready=true]");
      await key("5 shift var-x alpha var-x exe");
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
        ?.document.symbols.A === "5");
      await key("home 5 prev up");
      await highlighted(0);
      await key("down");
      await highlighted(1);
      await key("up");
      await highlighted(0);
      await key("ac var-x square minus 1 exe");
      await highlighted(1);
      await key("ac var-x exe");
      await highlighted(2);
      assert.equal(await formula(0).inputValue(), "x^2-1");
      assert.equal(await formula(1).inputValue(), "x");
      const two = await table();
      assert.deepEqual(two[2], ["0", "-1", "0"]);
      assert.deepEqual(two[4], ["1", "0", "1"]);

      await first();
      await key("ac fraction 1 down var-x");
      assert.equal(await formula(0).inputValue(), "((1)/(x))");
      const reciprocal = await table();
      assert.deepEqual(reciprocal.map(row => row[1]), ["-1", "-2", "—", "2", "1"]);

      await first();
      await key("ac 2 cos var-x close plus 1");
      assert.equal(await formula(0).inputValue(), "2cos(x)+1");
      const cosine = await table();
      assert.equal(cosine[2][1], "3");
      assert.ok(Math.abs(Number(cosine[4][1]) - (2 * Math.cos(1) + 1)) < 1e-6);

      await first();
      await key("ac var-x plus times 2 next exe");
      await lcd.getByRole("button").filter({ hasText: /Y₁/ }).waitFor();
      await key("back");
      assert.deepEqual(await formula(0).evaluate(node =>
        [node.value, node === document.activeElement, node.selectionStart, node.selectionEnd]), ["x+*2", true, 2, 3]);
      await key("ac alpha var-x var-x");
      assert.equal(await formula(0).inputValue(), "Ax");
      const timesFive = await table();
      assert.deepEqual(timesFive[4], ["1", "5", "1"]);

      await key("home 1 ac variable 0 1");
      assert.equal(await page.locator("#sciExprInput").inputValue(), "Y1(□)");
      await key("2 exe");
      await page.waitForFunction(() => {
        const c = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.calculator;
        return c?.evaluated && c.ans === "10";
      });
      assert.deepEqual(faults, []);
    } catch (cause) {
      throw Error(lang + " " + cause.message + " " + (await lcd.innerText()).slice(-180), { cause });
    } finally {
      await page.close();
    }
  }
}

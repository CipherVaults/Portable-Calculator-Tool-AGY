import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

// A nonzero residual can accompany the solver's best sample. Check the actual
// LCD, the linked pane and saved text, including the copy and recall paths.
export async function verifySolverOutcomes(browser, server, locales = ["en", "ar", "ja"]) {
  for (const lang of locales) {
    const mobile = lang !== "en";
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      isMobile: mobile, hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    const key = id => page.locator('[data-key-id="' + id + '"]').click();
    const field = id => page.locator("#sci-equation-" + id);
    const message = id => I18N_CATALOGS[lang]["sci." + id];
    const lcd = page.locator("#sciLcdViewport");
    const edit = lcd.locator("[data-solver-edit]");
    const head = message("solveUnconfirmed");
    const history = page.locator("#historyList .history-item").first();
    const toggle = page.locator(mobile ? "#phoneHistoryBtn" : "#historyDockToggleBtn");
    const openHistory = async () => {
      if (!await history.isVisible()) await toggle.click();
      await history.waitFor();
      // Firefox may expose the reserved card box before laying out its contents.
      await history.scrollIntoViewIfNeeded();
      await history.locator(".history-result").waitFor();
    };
    async function fill(equation, lower, upper, guess) {
      for (const [id, value] of Object.entries({ equation, target: "X", bindings: "", lower, upper, x0: guess }))
        await field(id).fill(value);
    }
    async function failure(status, reason, advice, trial) {
      await key("exe");
      const panel = lcd.locator("[data-solver-status]");
      await panel.waitFor();
      assert.equal(await panel.getAttribute("data-solver-status"), status);
      const text = await panel.innerText();
      assert(text.startsWith(head), lang + " " + text);
      for (const id of [reason, advice]) assert(text.includes(message(id)), lang + " " + id);
      if (!mobile) {
        const mirror = page.locator("#sciWbSolverPane [data-solver-status]");
        await mirror.waitFor();
        assert.equal(await mirror.textContent(), await panel.textContent());
      }
      const details = lcd.locator("details");
      await details.locator("summary").click();
      const rows = await details.innerText();
      assert(rows.includes(message("solveRange")));
      assert.equal(rows.includes(message("solveTest")), trial !== null);
      if (trial !== null) assert.equal(await details.locator("dd").first().innerText(), trial);
      assert(!/X\s*=|[εκ]\s*=\s*—|secant_brent_dec34/.test(rows));
      await details.locator("summary").click();
    }
    try {
      // Exercise the real Copy control without touching the system clipboard.
      await page.addInitScript(() => {
        // Hold one validation until History is visible. A successful solve
        // renders on the LCD before its storage transaction can finish.
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (message, ...args) {
          if (window.deferSolverSave && message?.op === "history.validate_entry") {
            window.deferSolverSave = false;
            window.finishSolverSave = () => {
              window.finishSolverSave = null;
              send.call(this, message, ...args);
            };
            return;
          }
          return send.call(this, message, ...args);
        };
        Object.defineProperty(navigator, "clipboard", { value: {
          writeText: async value => { window.copiedSolverText = value; },
        } });
      });
      await page.goto(server.url + "/?view=scientific&lang=" + lang);
      await page.locator('html[data-engine-ready="true"]').waitFor();
      await key("home");
      await page.locator('#sciHomeGrid [data-app="equation"]').click();
      await field("action").selectOption("solver");
      await fill("X^2=1", "-2", "2", "");
      await failure("no_sign_change", "goalNoSign", "solveBounds", "2");
      await openHistory();
      const saved = await history.locator(".history-result").innerText();
      assert(saved.startsWith(head) && saved.includes(message("solveTest")), lang + " " + saved);
      assert(!/X\s*=|≈/.test(saved));
      assert.equal((await history.innerText()).split(message("solveRange")).length, 2);
      await history.locator(".copy-btn").click();
      await page.waitForFunction(() => window.copiedSolverText);
      assert.equal(await page.evaluate(() => window.copiedSolverText), saved);
      await page.reload();
      await page.locator('html[data-engine-ready="true"]').waitFor();
      await openHistory();
      assert.equal(await history.locator(".history-result").innerText(), saved);
      await history.locator(".hcard-replay-btn").first().click();
      const frozen = lcd.locator(".sci-saved-answer");
      await frozen.waitFor();
      assert.equal(await frozen.innerText(), saved);
      await openHistory();
      let previous;
      await history.locator(".hcard-replay-btn").last().click();
      await edit.waitFor();
      // Scientific opens a drawer at both widths. Recalculate writes a
      // child row before returning control to the solver.
      await page.locator("#dockDrawerBackdrop").waitFor({ state: "hidden" });
      assert.equal(await page.locator("#rightHistoryDock").getAttribute("data-dock-open"), "false");
      assert.equal(await history.locator(".history-lineage-badge").count(), 1);
      await edit.click();
      assert.equal(await field("equation").inputValue(), "X^2=1");
      assert.equal(await field("lower").evaluate(node => node === document.activeElement), true);
      // Follow the two intervals in the manual, then check a root at an endpoint.
      for (const [lower, upper, root] of [["-2", "0", "-1"], ["0", "2", "1"], ["1", "2", "1"]]) {
        await field("lower").fill(lower);
        await field("upper").fill(upper);
        if (lower === "-2") await page.evaluate(() => { window.deferSolverSave = true; });
        await key("exe");
        await lcd.locator(".book-results").first().waitFor();
        const lines = (await lcd.innerText()).split("\n");
        assert(lines.some(line => line.includes(message("goalMet"))));
        if (lower === "1") {
          assert.equal(lines[0], "X = 1");
          assert(lines.includes("Lft − Rgt = 0"));
        } else {
          // A Number conversion would silently round the Decimal34 result to ±1.
          const sample = /^X ≈ (-?)0\.(\d+)$/.exec(lines[0]);
          assert(sample, lang + " " + lines[0]);
          assert.equal(sample[1] + "1", root);
          const scale = 10n ** BigInt(sample[2].length);
          const value = BigInt(sample[2]);
          assert((scale - value) * 10n ** 28n <= scale);
          assert((scale * scale - value * value) * 10n ** 28n <= scale * scale);
          assert(lines.some(line => line.startsWith("Lft − Rgt = -")));
          await openHistory();
          if (lower === "-2") {
            await page.waitForFunction(() => !!window.finishSolverSave);
            previous = await history.getAttribute("data-entry-id");
            assert(previous);
            assert((await history.locator(".history-result").innerText()).startsWith(head));
            await page.evaluate(() => window.finishSolverSave());
          }
          await page.waitForFunction(old => {
            const id = document.querySelector("#historyList .history-item")?.dataset.entryId;
            return id && id !== old;
          }, previous);
          previous = await history.getAttribute("data-entry-id");
          await history.scrollIntoViewIfNeeded();
          await history.locator(".history-result").waitFor();
          const result = await history.locator(".history-result").innerText();
          assert(result.startsWith(lines[0]), lang + " " + lines[0] + " vs " + result);
          await page.locator("#dockCloseBtn").click();
        }
        assert.equal(await edit.count(), 0);
        await key("prev");
      }
      await fill("1/X=0", "-1", "1", "");
      await failure("domain_error", "goalDomain", "solveDomain", null);
      await edit.click();
      await fill("X^2+1=0", "", "", "2");
      await failure("stalled", "goalStalled", "solveRetry", "0");
      await edit.click();
      assert.equal(await field("x0").evaluate(node => node === document.activeElement), true);
      assert.equal(await field("x0").inputValue(), "2");
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Equation solver OK. Search failures, History, copy, reload, replay and correction in " + locales.join(", "));
}

// Use a disposable browser context. Observe the real matrix worker and the
// user's visible fields. A blank or unfinished operand is not a register.
import assert from "node:assert/strict";

export async function verifyMatrixDrafts(browser, endpoint, { observe = false, lang = "en", phone = false } = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 860 },
    hasTouch: phone, isMobile: phone && browser.browserType().name() !== "firefox", acceptDownloads: false,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const log = (check, data) => console.log(JSON.stringify({ check, ...data }));
  const key = async (...keys) => {
    for (const name of keys) {
      const item = page.locator('[data-key-id="' + name + '"]');
      if (phone) await item.tap();
      else await item.click();
    }
  };
  const field = name => page.locator("#sciLcdViewport #sci-matrix-" + name);
  const op = id => field("action").selectOption(id);
  const size = n => field("size").selectOption(String(n));
  const cells = async names => Promise.all(names.map(id => field(id).inputValue()));
  const fill = async data => {
    for (const [name, value] of Object.entries(data)) await field(name).fill(value);
  };
  const click = id => page.evaluate(id => document.getElementById(id).click(), id);
  const save = async () => {
    await page.evaluate(() => {
      window.matrixQa.download = null;
      document.getElementById("exportJsonBtn").click();
    });
    await page.waitForFunction(() => window.matrixQa.download);
    return page.evaluate(async () => JSON.parse(await window.matrixQa.blob.text()));
  };
  const documentOf = bundle => bundle.parts.project.scientificSession;
  const projectOf = bundle => documentOf(bundle).forms.matrix;
  const load = async bundle => {
    await page.evaluate(text => {
      const status = document.getElementById("historyImportStatus");
      status.textContent = "";
      status.classList.add("hidden");
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], "matrices.json", { type: "application/json" }));
      const input = document.getElementById("importFileInput");
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, JSON.stringify(bundle));
    await page.waitForFunction(() => {
      const s = document.getElementById("historyImportStatus");
      return s.textContent && !s.classList.contains("hidden");
    });
    const status = page.locator("#historyImportStatus");
    assert.equal(await status.evaluate(s => s.classList.contains("is-error")), false, await status.innerText());
  };
  const ready = async () => page.waitForSelector("html[data-engine-ready=true]");
  const matrixPanel = async () => {
    if (!await field("action").isVisible()) await key("home", "comma");
    if (await page.locator("#card-scientific").getAttribute("data-lcd-tab") === "result") await key("prev");
    await field("action").waitFor();
  };
  const A = ["A00", "A01", "A10", "A11"], B = ["B00", "B01", "B10", "B11"];
  const original = ["1", "3", "2", "4"], bankA = [["1", "3"], ["2", "4"]];
  const typed = ["-", "sqrt(2)", "2π", "2ᴇ(3)"];
  const result = async () => {
    await key("exe");
    await page.waitForFunction(() => document.getElementById("card-scientific").dataset.lcdTab === "result");
    const last = await page.evaluate(() => window.matrixQa.requests.at(-1));
    log("determinant", last);
    assert.equal(last.args.action, "det");
    assert.deepEqual(last.args.a, bankA);
    assert.equal(String(last.value), "-2");
    await key("prev");
  };
  const same = (name, actual, expected) => {
    log(name, { actual, expected });
    if (!observe) assert.deepEqual(actual, expected, name);
  };
  try {
    await page.addInitScript(() => {
      const qa = window.matrixQa = { requests: [] };
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message?.op === "calc.matrix") {
          const row = { args: JSON.parse(message.req) };
          qa.requests.push(row);
          const received = event => {
            if (event.data.id !== message.id) return;
            this.removeEventListener("message", received);
            row.value = JSON.parse(event.data.raw).result?.value;
          };
          this.addEventListener("message", received);
        }
        return send.call(this, message, ...rest);
      };
      const create = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        if (blob.type?.startsWith("application/json")) qa.blob = blob;
        return create.call(this, blob);
      };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.hasAttribute("download")) { qa.download = this.download; return; }
        return click.call(this);
      };
    });
    await page.goto(endpoint + "?view=scientific&digits=latin&lang=" + lang, { waitUntil: "domcontentloaded" });
    await ready();
    await key("home", "comma");
    for (const digit of original) await key(digit, "exe");
    assert.deepEqual(await cells(A), original);
    await fill({ B00: "5", B01: "6", B10: "7", B11: "8" });
    await page.locator(".matrix-register summary").click();
    await field("register").selectOption("A");
    await field("operand").selectOption("A");
    await page.locator('[data-matrix-bank="store"]').click();
    await page.waitForFunction(() => document.querySelector(".matrix-status")?.textContent.includes("→"));
    await op("det");
    await result();
    await key("home", "2", "home", "comma");
    assert.deepEqual(await cells(A), original);
    await click("tabStandardBtn");
    await page.waitForSelector("#tool-standard:not(.hidden)");
    await click("tabScientificBtn");
    await page.waitForSelector("#tool-scientific:not(.hidden)");
    await op("add");
    same("application switches", await cells(B), ["5", "6", "7", "8"]);
    if (!phone) {
      await field("A11").focus();
      await page.keyboard.press("End");
      await page.keyboard.press("9");
      assert.equal(await field("A11").inputValue(), "49");
      await page.keyboard.press("Control+z");
      same("native cell undo", await cells(A), original);
    }
    await fill(Object.fromEntries(B.map((name, i) => [name, typed[i]])));
    await op("det");
    await size(3);
    await fill({ A00: "3/7", A01: "-5e" });
    await size(2);
    await op("vAdd");
    await fill({ u00: "8", u01: "9", v00: "10", v01: "11" });
    await op("norm");
    await size(3);
    await op("vAdd");
    await field("matrixMode").selectOption("complex");
    await fill({ u00: "1+2i", u01: "3", v00: "4i", v01: "-i" });
    await op("norm");
    await fill({ u00: "17", u01: "18" });
    await size(2);
    await op("det");
    await result();
    await page.waitForFunction(() => document.querySelectorAll("#historyList .history-item").length);
    const previous = await page.locator("#historyList .history-item").count();
    await click("clearHistoryBtn");
    await click("confirmClearHistoryBtn");
    await page.waitForFunction(() => document.querySelector("#undoToast:not(.hidden)") &&
      !document.querySelector("#historyList .history-item"));
    await click("undoToastBtn");
    await page.waitForFunction(n => document.querySelectorAll("#historyList .history-item").length === n, previous);
    await op("add");
    same("History clear and Undo", await cells(B), typed);
    await op("det");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.forms?.matrix?.op === "det");
    const originalBundle = await save();
    const form = projectOf(originalBundle);
    log("export", { hidden: Object.keys(form.operandDrafts ?? {}), bank: form.bank?.mat?.A, rows: originalBundle.parts.history.entries.length });
    assert.deepEqual(form.bank.mat.A, bankA);
    if (!observe) {
      assert.deepEqual(Object.keys(form.operandDrafts["square:2"].fields).sort(), B);
      assert.equal(form.operandDrafts["square:2"].numberLocales.B01, lang);
    }
    assert.equal(originalBundle.parts.history.entries.some(row => row.inputs?.operandDrafts), false);
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready();
    await matrixPanel();
    same("reload active A", await cells(A), original);
    await op("add");
    same("reload hidden B", await cells(B), typed);
    await op("det");
    await size(3);
    same("reload another size", await cells(["A00", "A01", "A02"]), ["3/7", "-5e", ""]);
    await size(2);
    await op("vAdd");
    same("reload vector", await cells(["u00", "u01", "v00", "v01"]), ["8", "9", "10", "11"]);
    await size(3);
    same("complex mode", await field("matrixMode").inputValue(), "complex");
    same("complex vector", await cells(["u00", "u01", "v00", "v01"]), ["1+2i", "3", "4i", "-i"]);
    await op("norm");
    same("real-only vector", await cells(["u00", "u01"]), ["17", "18"]);
    await size(2);
    await op("add");
    await fill({ A00: "19", B00: "99", B01: "45" });
    await op("det");
    await load(originalBundle); await matrixPanel();
    await op("add");
    same("import replaces old hidden cells", await cells(B), typed);
    same("import restores A", await cells(A), original);
    await fill({ A00: "-" });
    const draft = projectOf(await save());
    assert.deepEqual(draft.bank.mat.A, bankA, "An unfinished draft must not change Mat A");
    same("unfinished draft separate from committed Mat A", draft.fields.A00, "-");
    const legacy = structuredClone(originalBundle);
    delete projectOf(legacy).operandDrafts;
    delete projectOf(legacy).bank;
    await load(legacy); await matrixPanel();
    await op("add");
    same("legacy import has no hidden B", await cells(B), ["", "", "", ""]);
    same("legacy import has no previous bank", projectOf(await save()).bank, {});
    const fieldsOnly = structuredClone(legacy);
    documentOf(fieldsOnly).forms.matrix = { fields: { A00: "23" } };
    await load(fieldsOnly); await matrixPanel();
    same("partial legacy form", await cells(A), ["23", "", "", ""]);
    const noMatrix = structuredClone(originalBundle);
    delete documentOf(noMatrix).forms.matrix;
    await load(noMatrix); await matrixPanel();
    await op("add");
    same("project without Matrix has no stale cells", await cells([...A, ...B]), Array(8).fill(""));
    assert.deepEqual(errors, []);
    log("finished", { errors: errors.length, observe, lang, phone });
  } catch (err) {
    log("failed", { message: err.message.slice(0, 300), lcd: (await page.locator("#sciLcdViewport").innerText({ timeout: 800 }).catch(() => "")).slice(0, 190) });
    throw err;
  } finally {
    await context.close();
  }
}

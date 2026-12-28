// Exact vector answers on the calculator's own screen: √10, √2/2 and π/2, as
// in the calculator guide v2.20, page 279. Expected forms are worked out by hand.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

async function openVectors(browser, server, { lang = "en", phone = false, unit = "" } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 860 }, isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const lcd = page.locator("#sciLcdViewport"), id = name => lcd.locator("#sci-matrix-" + name);
  const press = async keys => {
    for (const key of keys.split(" ")) {
      const node = page.locator('[data-key-id="' + key + '"]');
      await (phone ? node.tap() : node.click());
    }
  };
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const app = async name => {
    await press("home");
    const node = page.locator("#sciHomeGrid [data-app=" + name + "]");
    await (phone ? node.tap() : node.click());
  };
  const s = {
    page, lcd, id, press, app, load, text: I18N_CATALOGS[lang],
    // Type a problem with real field input, then EXE. Returns the shown lines.
    async solve(op, u, v, scalar) {
      if (await page.locator("#card-scientific").getAttribute("data-lcd-tab") === "result") await press("prev");
      await id("action").selectOption(op);
      if (await id("size").isVisible()) await id("size").selectOption(String(u.length));
      for (const [name, cells] of Object.entries({ u, v: v ?? [] }))
        for (const [i, cell] of cells.entries()) await id(name + "0" + (i >= 10 ? "_" : "") + i).fill(cell);
      if (scalar !== undefined) await id("scalar").fill(scalar);
      await press("exe");
      return s.answer();
    },
    async answer() {
      await lcd.locator(".matrix-answer").waitFor();
      const shown = await page.evaluate(() => {
        const box = document.querySelector("#sciLcdViewport .matrix-answer"), scroll = box.querySelector(".matrix-scroll");
        const exact = box.querySelector(".vector-exact");
        // Read what is drawn, and not only the label for screen readers.
        const read = node => {
          if (node.nodeType === 3) return node.data;
          const parts = [...node.childNodes].map(read);
          return parts.join(node.classList.contains("book-fraction") ? "/" : "");
        };
        const cells = exact ? [...exact.querySelectorAll(".book-matrix-row > span")] : [];
        const left = cells.map(cell => cell.getBoundingClientRect().left);
        const drawn = exact && (cells.length ? "[" + cells.map(read).join(", ") + "]" : read(exact));
        return {
          exact: exact?.getAttribute("aria-label") ?? null,
          drawn: drawn && drawn.replaceAll(" × ", "").replaceAll("−", "-"),
          ordered: left.every((x, i) => !i || x > left[i - 1]),
          above: !exact || exact.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().top + 1,
          approx: scroll.classList.contains("vector-decimal"),
          roots: exact?.querySelectorAll(".book-radicand").length ?? 0,
          decimal: [...scroll.querySelectorAll(".book-matrix-row > span")].map(n => n.textContent).join(" ") || scroll.textContent,
        };
      });
      assert.equal(shown.drawn, shown.exact, "the drawing says the same as its label");
      assert(shown.ordered && shown.above, "the exact form is in order and above the decimal");
      return shown;
    },
    async angle(name) {
      await press("settings");
      // RAD is the second choice of the angle row, GRAD the third.
      const menu = page.locator("#sciLcdMenu"), choice = menu.getByRole("button", { name, exact: true });
      if (!await choice.count()) await menu.locator("[data-setting=angle]").first().click();
      await choice.click();
      if (await menu.count()) await press("back");
      const short = { DEG: "Deg", RAD: "Rad", GRAD: "Grad" }[name];
      await page.waitForFunction(unit => document.querySelector("#sciLcdStatus").textContent.includes(unit), short);
    },
    async format(name, digits) {
      await press("settings");
      const menu = page.locator("#sciLcdMenu");
      await menu.locator("[data-setting=number]").first().click();
      await menu.getByRole("button", { name }).first().click();
      if (digits) await menu.getByRole("button", { name: digits, exact: true }).first().click();
      if (await menu.count()) await press("back");
    },
    history: () => page.evaluate(() => document.querySelector("#historyList .history-result")?.textContent ?? ""),
    saved: () => page.evaluate(() => {
      window.dispatchEvent(new Event("pagehide"));
      return JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.forms.matrix;
    }),
    async close() {
      assert.deepEqual(errors, []);
      await page.close();
    },
  };
  await load();
  if (unit) await s.angle(unit);
  await app("matrix");
  return s;
}
const root2 = "0.7071067811865475244008443621048491";

export const vectorExactCases = {
  // The three examples of the guide, page 279.
  async guide(open) {
    const s = await open({ unit: "RAD" });
    const norm = await s.solve("norm", ["1", "3"]);
    assert.deepEqual([norm.exact, norm.roots], ["√10", 1]);
    assert.match(norm.decimal, /^3\.16227766016837933199889354443271\d$/);
    const unit = await s.solve("unit", ["5", "5"]);
    assert.deepEqual([unit.exact, unit.roots, unit.decimal], ["[√2/2, √2/2]", 2, root2 + " " + root2]);
    const turn = await s.solve("angle", ["1", "1"], ["-1", "1"]);
    assert.equal(turn.exact, "π/2");
    assert.match(turn.decimal, /^1\.570796326794896619231321691639751/);
  },
  async degrees(open) {
    const s = await open({ unit: "DEG" });
    // 90 is already exact. The engine's own 45 and 60 can end in 9s or a 4.
    assert.equal((await s.solve("angle", ["1", "1"], ["-1", "1"])).exact, null);
    for (const [u, v, exact, near] of [[["3", "9"], ["4", "2"], "45", 45], [["7", "14", "-7"], ["-1", "1", "-2"], "60", 60]]) {
      const shown = await s.solve("angle", u, v);
      assert(Math.abs(Number(shown.decimal) - near) < 1e-12, shown.decimal);
      assert.equal(shown.exact ?? shown.decimal, exact);
    }
    assert.equal((await s.solve("angle", ["1", "2"], ["2", "1"])).exact, null);
  },
  async gradians(open) {
    const s = await open({ unit: "GRAD" });
    assert.equal((await s.solve("angle", ["1", "1", "0"], ["1", "0", "1"])).exact, "200/3");
  },
  async unitChange(open) {
    // The form belongs to the unit in which EXE was pressed.
    const s = await open({ unit: "DEG" });
    assert.equal((await s.solve("angle", ["1", "0"], ["-1", "0"])).exact, null);
    await s.press("prev");
    await s.angle("RAD");
    await s.press("exe");
    await s.page.waitForFunction(() => document.querySelector("#sciLcdViewport .vector-exact"));
    assert.equal((await s.answer()).exact, "π");
  },
  async space(open) {
    const s = await open();
    assert.equal((await s.solve("unit", ["1", "2", "3"])).exact, "[√14/14, √14/7, 3√14/14]");
    assert.equal((await s.solve("unit", ["1", "-2", "2"])).exact, "[1/3, -2/3, 2/3]");
    assert.equal((await s.solve("norm", ["2", "4", "4"])).exact, null);
  },
  async decimals(open) {
    const s = await open();
    const half = await s.solve("norm", ["0.5", "0.5"]), dot = await s.solve("dot", ["0.5", "0.25"], ["0.5", "1"]);
    assert.deepEqual([half.exact, half.approx], ["√2/2", true]);
    // 0.5 is 1/2 and not a rounded value, so it has no ≈.
    assert.deepEqual([dot.exact, dot.decimal, dot.approx], ["1/2", "0.5", false]);
    assert.equal((await s.solve("vAdd", ["1", "2"], ["3", "4"])).exact, null);
    assert.equal((await s.solve("cross", ["1", "2"], ["3", "4"])).decimal, "0 0 -2");
    assert.equal((await s.solve("vScale", ["1", "2"], undefined, "0.75")).exact, "[3/4, 3/2]");
  },
  // One step beside an exact case stays a decimal.
  async nearMiss(open) {
    const s = await open({ unit: "RAD" });
    assert.equal((await s.solve("angle", ["1", "1"], ["-1", "1.00000000000001"])).exact, null);
    assert.equal((await s.solve("angle", ["1", "0"], ["1", "1e-14"])).exact, null);
    assert.equal((await s.solve("norm", ["3", "4.00000000000001"])).exact, null);
    assert.equal((await s.solve("norm", ["0.7071067811865476", "0.7071067811865476"])).exact, null);
  },
  // FIX and SCI round the shown decimal, and the exact form says what it was.
  // The power is a raised digit, so 1.4 × 10² reads as "1.4 × 102" here.
  async rounding(open) {
    const s = await open();
    const show = async (...problem) => {
      const { exact, decimal, approx } = await s.solve(...problem);
      return [exact, decimal, approx];
    };
    await s.format("FIX", "FIX 2");
    assert.deepEqual(await show("vScale", ["1", "2"], undefined, "0.125"), ["[1/8, 1/4]", "0.12 0.25", true]);
    assert.deepEqual(await show("dot", ["0.005", "0"], ["1", "0"]), ["1/200", "0.00", true]);
    assert.deepEqual(await show("dot", ["0.5", "0"], ["0.5", "0"]), ["1/4", "0.25", false]);
    assert.deepEqual(await show("norm", ["3", "4"]), [null, "5.00", false]);
    await s.press("prev");
    await s.format("SCI", "SCI 2");
    assert.deepEqual(await show("angle", ["1", "0"], ["-1", "1"]), ["135", "1.4 × 102", true]);
    assert.deepEqual(await show("angle", ["1", "0"], ["-1", "0"]), [null, "1.8 × 102", false]);
  },
  // One part is still a vector and keeps its brackets.
  async single(open) {
    const s = await open();
    assert.equal((await s.solve("vScale", ["1"], undefined, "0.75")).exact, "[3/4]");
  },
  // An earlier rounded answer is not a typed number.
  async recalled(open) {
    const s = await open({ unit: "RAD" });
    await s.solve("unit", ["1", "1"]);
    await s.press("prev");
    await s.lcd.locator(".matrix-register summary").first().click();
    await s.id("register").selectOption("Ans");
    await s.lcd.locator(".register-actions button").nth(1).click();
    await s.page.waitForFunction(() => document.querySelector("#sci-matrix-u00").value.startsWith("0.707"));
    await s.press("exe");
    assert.equal((await s.answer()).exact, null);
    const bank = (await s.saved()).bank;
    assert.deepEqual(bank.vct.Ans.map(cell => cell.length > 30), [true, true]);
  },
  async history(open) {
    const s = await open();
    await s.solve("norm", ["1", "3"]);
    await s.page.waitForFunction(() => document.querySelector("#historyList .history-result")?.textContent.includes("√10"));
    const line = s.text["sci.exactValues"] + " · √10";
    assert((await s.history()).includes(line), await s.history());
    assert.match(await s.history(), /^≈? ?3\.1622/);
    await s.press("prev");
    await s.id("u00").fill("7");
    await s.page.locator("#historyList .hcard-replay-btn").first().evaluate(b => b.click());
    await s.lcd.locator(".sci-saved-answer").waitFor();
    assert((await s.lcd.innerText()).includes(line));
    await s.press("prev");
    await s.press("exe");
    assert.equal((await s.answer()).exact, "√10");
  },
  // The screen copy, SHIFT and ×10ˣ, keeps a fraction on one line.
  async copied(open) {
    const s = await open({ unit: "RAD" });
    await s.page.evaluate(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => window.copied.push(text) } });
    });
    const copy = async (...problem) => {
      await s.solve(...problem);
      const drawn = await s.lcd.innerHTML();
      await s.press("shift exp10");
      await s.page.waitForFunction(() => window.copied.length);
      assert.equal(await s.lcd.innerHTML(), drawn);
      return (await s.page.evaluate(() => window.copied.splice(0))).join("").split("\n").filter(Boolean);
    };
    const angle = await copy("angle", ["1", "0"], ["-1", "1"]);
    assert.equal(angle[0], "3π/4");
    assert.match(angle[1], /^2\.35619/);
    assert.equal((await copy("unit", ["5", "5"]))[0], "[√2/2, √2/2]");
  },
  async reload(open) {
    const s = await open();
    await s.solve("unit", ["5", "5"]);
    await s.saved();
    await s.load();
    if (await s.page.locator("#card-scientific").getAttribute("data-lcd-app") !== "matrix") await s.app("matrix");
    if (await s.page.locator("#card-scientific").getAttribute("data-lcd-tab") !== "result") await s.press("exe");
    assert.equal((await s.answer()).exact, "[√2/2, √2/2]");
  },
  async edited(open) {
    const s = await open();
    await s.solve("norm", ["1", "3"]);
    await s.press("prev");
    await s.id("u01").fill("1");
    await s.press("next");
    await s.page.waitForFunction(() => document.querySelector("#sciLcdViewport .vector-exact")?.getAttribute("aria-label") !== "√10");
    assert.equal((await s.answer()).exact, "√2");
  },
  // Complex entries and matrices go another way and are left alone.
  async others(open) {
    const s = await open();
    await s.id("action").selectOption("det");
    // New blank grids carry no sample values. Enter a complete 2 × 2 determinant.
    for (const [cell, text] of Object.entries({ A00: "1", A01: "2", A10: "3", A11: "4" }))
      await s.id(cell).fill(text);
    await s.press("exe");
    const determinant = await s.answer();
    assert.equal(determinant.exact, null);
    assert.match(determinant.decimal, /[−-]2\b/);
    await s.press("prev");
    await s.id("action").selectOption("vAdd");
    await s.id("size").selectOption("2");
    await s.id("matrixMode").selectOption("complex");
    for (const [name, value] of Object.entries({ u00: "1+i", u01: "0.5", v00: "0.5", v01: "i" })) await s.id(name).fill(value);
    await s.press("exe");
    assert.equal((await s.answer()).exact, null);
  },
  async panel(open) {
    const s = await open();
    await s.solve("norm", ["1", "3"]);
    const panel = s.page.locator("#sciWbSolverPane .vector-companion");
    await panel.waitFor();
    assert.equal(await panel.locator(".vector-exact").getAttribute("aria-label"), "√10");
    assert.match(await panel.locator(".vector-decimal").innerText(), /3\.1622/);
  },
  async languages(open) {
    for (const lang of ["de", "ar", "ja"]) {
      const s = await open({ lang });
      const shown = await s.solve("norm", lang === "de" ? ["0,5", "0,5"] : ["0.5", "0.5"]);
      assert.equal(shown.exact, "√2/2", lang);
      await s.page.waitForFunction(() => document.querySelector("#historyList .history-result")?.textContent.includes("√2/2"));
      assert((await s.history()).includes(s.text["sci.exactValues"]), lang);
      // The fraction keeps its order among Arabic words.
      if (lang === "ar") assert((await s.history()).includes("\u2066√2/2\u2069"));
      assert(await s.lcd.evaluate(n => n.scrollWidth <= n.clientWidth), lang);
    }
  },
  async phone(open) {
    const s = await open({ phone: true });
    assert.equal((await s.solve("unit", ["1", "2", "3"])).exact, "[√14/14, √14/7, 3√14/14]");
    assert(await s.lcd.evaluate(n => n.scrollWidth <= n.clientWidth));
    assert(await s.lcd.locator(".vector-exact").evaluate(n => {
      const screen = document.querySelector("#sciLcdViewport").getBoundingClientRect(), box = n.getBoundingClientRect();
      return box.top >= screen.top - 1 && box.bottom <= screen.bottom + 1;
    }));
  },
  // Sixteen parts scroll inside their own line, not the whole screen.
  async wide(open) {
    const s = await open();
    const shown = await s.solve("unit", ["2", ...Array(15).fill("1")]);
    assert.equal(shown.exact, "[2√19/19" + ", √19/19".repeat(15) + "]");
    assert(await s.lcd.evaluate(n => n.scrollWidth <= n.clientWidth));
    assert(await s.lcd.locator(".vector-exact").evaluate(n => n.scrollWidth > n.clientWidth));
  },
};

export async function verifyVectorExact(browser, server, names = Object.keys(vectorExactCases)) {
  const results = [];
  for (const name of names) {
    const opened = [];
    try {
      await vectorExactCases[name](async options => {
        const next = await openVectors(browser, server, options);
        opened.push(next);
        return next;
      });
      for (const s of opened) await s.close();
      results.push({ name, ok: true });
    } catch (error) {
      results.push({ name, ok: false, why: String(error.message).split("\n").slice(0, 14).join("\n") });
      for (const s of opened) await s.page.close().catch(() => {});
    }
  }
  for (const { name, ok, why } of results) console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  " + why));
  const failed = results.filter(r => !r.ok);
  assert.equal(failed.length, 0, "Exact vectors failed: " + failed.map(r => r.name).join(", "));
  console.log("Exact vectors OK. " + results.length + " cases.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() } : {});
  try {
    await verifyVectorExact(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}

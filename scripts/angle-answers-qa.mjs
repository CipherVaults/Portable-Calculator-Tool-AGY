// An answer that depends on the angle unit follows the unit on the status line.
// Worksheet and History rows keep the unit they were worked out in. The cases
// use keys, menus, shown text and the saved session, not how it is done inside.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

const UNITS = ["DEG", "RAD", "GRAD"];
const SHORT = { DEG: "Deg", RAD: "Rad", GRAD: "Grad" };
// Every change from one unit to another, in one round trip.
const ROUND = ["RAD", "DEG", "GRAD", "RAD", "GRAD", "DEG"];

async function openAngles(browser, server, { lang = "en", phone = false } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 860 }, isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const lcd = page.locator("#sciLcdViewport"), card = page.locator("#card-scientific");
  const tap = node => phone ? node.tap() : node.click();
  const press = async keys => {
    for (const key of keys.split(" ")) await tap(page.locator('[data-key-id="' + key + '"]'));
  };
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const s = {
    page, lcd, press, load,
    tab: () => card.getAttribute("data-lcd-tab"),
    async app(name) {
      await press("home");
      await tap(page.locator("#sciHomeGrid [data-app=" + name + "]"));
    },
    // Complex numbers and Calculus open from the tools key in Calculate.
    async tool(name) {
      await s.app("calculate");
      await press("tools");
      await tap(page.locator("#sciLcdMenu button").nth(["calculus", "complex"].indexOf(name)));
    },
    async unit(name) {
      await press("settings");
      await tap(page.locator("#sciLcdMenu [data-setting=angle]").first());
      await tap(page.locator("#sciLcdMenu button").nth(UNITS.indexOf(name)));
      await s.status(name);
    },
    status: name => page.waitForFunction(unit =>
      document.querySelector("#sciLcdStatus").textContent.startsWith(unit), SHORT[name]),
    async solve(form, op, fields) {
      if (await s.tab() === "result") await press("back");
      const id = name => lcd.locator("#sci-" + form + "-" + name);
      await id("action").selectOption(op);
      for (const [name, value] of Object.entries(fields)) await id(name).fill(value);
      await press("exe");
      await page.waitForFunction(() => document.querySelector("#card-scientific").dataset.lcdTab === "result");
    },
    // Wait until the shown answer holds this number, then read the screen.
    async shows(number, where = "#sciLcdViewport") {
      await page.waitForFunction(([want, at]) => {
        const text = document.querySelector(at)?.innerText ?? "";
        return (text.match(/-?\d+\.?\d*(?:e-?\d+)?/g) ?? []).some(n => Math.abs(Number(n) - want) <= 1e-9 * Math.abs(want));
      }, [number, where], { timeout: 6000 }).catch(async () => {
        assert.fail("expected " + number + " and saw " + (await page.locator(where).textContent()).slice(0, 90));
      });
    },
    // The old answer must be gone, whatever is shown in its place.
    async hides(number, where = "#sciLcdViewport") {
      await page.waitForFunction(([old, at]) =>
        !(document.querySelector(at)?.innerText.match(/-?\d+\.?\d*(?:e-?\d+)?/g) ?? []).some(n => Number(n) === old),
      [number, where], { timeout: 6000 }).catch(() => assert.fail("the old answer " + number + " is still shown"));
    },
    // The result page with a finished answer, not the inputs and not "…".
    async answered(number) {
      await s.shows(number);
      assert.equal(await s.tab(), "result");
    },
    async alert() {
      const texts = await lcd.locator("[role=alert]").evaluateAll(all => all.map(node => node.innerText.trim()));
      return texts.filter(Boolean).join(" ");
    },
    // Several changes in one task, so the first are still being worked out.
    quick: names => page.evaluate(steps => {
      for (const step of steps) {
        document.querySelector('[data-key-id="settings"]').click();
        document.querySelector("#sciLcdMenu [data-setting=angle]").click();
        document.querySelectorAll("#sciLcdMenu button")[step].click();
      }
    }, names.map(name => UNITS.indexOf(name))).then(() => s.status(names.at(-1))),
    history: () => page.evaluate(() => [...document.querySelectorAll("#historyList .history-result")].map(n => n.textContent)),
    saved: () => page.evaluate(() => {
      window.dispatchEvent(new Event("pagehide"));
      return JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
    }),
    async close() {
      assert.deepEqual(errors, []);
      await page.close();
    },
  };
  await load();
  return s;
}
// The angle between (1, 0) and (-1, 1) is three eighths of a turn.
const TURN = { DEG: 135, RAD: 3 * Math.PI / 4, GRAD: 150 };
const VECTOR = { u00: "1", u01: "0", v00: "-1", v01: "1" };
async function vectorAngle(s) {
  await s.app("matrix");
  await s.solve("matrix", "angle", VECTOR);
  await s.shows(TURN.DEG);
}
// Each step changes the unit, checks the answer, presses EXE and checks again.
async function round(s, answers) {
  for (const unit of ROUND) {
    await s.unit(unit);
    await s.shows(answers[unit]);
    await s.press("exe");
    assert.equal(await s.tab(), "result");
    await s.shows(answers[unit]);
  }
}

export const angleAnswerCases = {
  async vector(open) {
    const s = await open();
    await vectorAngle(s);
    await round(s, TURN);
  },
  async complex(open) {
    const s = await open();
    await s.tool("complex");
    await s.solve("complex", "arg", { ar: "1", ai: "1" });
    await round(s, { DEG: 45, RAD: Math.PI / 4, GRAD: 50 });
  },
  // 1 + i as r∠θ has the angle in it, though nothing asks for an angle.
  async polar(open) {
    const s = await open();
    await s.press("settings");
    await s.page.locator("#sciLcdMenu [data-setting=complex]").first().click();
    await s.page.locator("#sciLcdMenu button").nth(2).click();
    if (await s.page.locator("#sciLcdMenu").count()) await s.press("back");
    await s.tool("complex");
    await s.solve("complex", "add", { ar: "1", ai: "0", br: "0", bi: "1" });
    await s.answered(Math.SQRT2);
    await round(s, { DEG: 45, RAD: Math.PI / 4, GRAD: 50 });
  },
  async integral(open) {
    const s = await open();
    await s.tool("calculus");
    await s.solve("calculus", "integral", { expression: "sin(x)", a: "0", b: "10" });
    const area = turn => turn * (1 - Math.cos(10 / turn));
    await round(s, { DEG: area(180 / Math.PI), RAD: area(1), GRAD: area(200 / Math.PI) });
  },
  async sum(open) {
    const s = await open();
    await s.tool("calculus");
    await s.solve("calculus", "sum", { expression: "sin(x)", a: "1", b: "3" });
    const total = turn => [1, 2, 3].reduce((sum, x) => sum + Math.sin(x / turn), 0);
    await round(s, { DEG: total(180 / Math.PI), RAD: total(1), GRAD: total(200 / Math.PI) });
  },
  async derivative(open) {
    const s = await open();
    await s.tool("calculus");
    await s.solve("calculus", "derivative", { expression: "sin(x)", x0: "0" });
    await round(s, { DEG: Math.PI / 180, RAD: 1, GRAD: Math.PI / 200 });
  },
  async root(open) {
    const s = await open();
    await s.app("equation");
    await s.solve("equation", "root", { expression: "sin(x)-0.5", x0: "0.1" });
    await round(s, { DEG: 30, RAD: Math.PI / 6, GRAD: 100 / 3 });
  },
  async solver(open) {
    const s = await open();
    await s.app("equation");
    await s.solve("equation", "solver", { equation: "sin(X)=0.5", target: "X", bindings: "", x0: "0.1" });
    await round(s, { DEG: 30, RAD: Math.PI / 6, GRAD: 100 / 3 });
  },
  // A change of unit is not a calculation. Only EXE on the inputs saves a row.
  async rows(open) {
    const s = await open();
    await vectorAngle(s);
    await s.page.waitForFunction(() => document.querySelectorAll("#historyList .history-result").length > 0);
    const first = await s.history();
    await round(s, TURN);
    assert.deepEqual(await s.history(), first);
    await s.unit("RAD");
    await s.press("back");
    await s.press("exe");
    await s.page.waitForFunction(n => document.querySelectorAll("#historyList .history-result").length > n, first.length);
    const rows = await s.history();
    assert.equal(rows.length, first.length + 1);
    assert.match(rows[0], /2\.35619/);
    assert.deepEqual(rows.slice(1), first);
  },
  // A reopened row brings its unit back. After that it follows the status line.
  async reopened(open) {
    const s = await open();
    await vectorAngle(s);
    await s.page.waitForFunction(() => document.querySelectorAll("#historyList .history-result").length > 0);
    const rows = await s.history();
    await s.press("back");
    await s.unit("RAD");
    await s.page.locator("#historyList .hcard-replay-btn").first().evaluate(b => b.click());
    await s.lcd.locator(".sci-saved-answer").waitFor();
    await s.status("DEG");
    await s.shows(TURN.DEG);
    await round(s, TURN);
    assert.deepEqual(await s.history(), rows);
  },
  async worksheet(open) {
    const s = await open();
    const enter = async source => {
      await s.page.locator("#sciExprInput").fill(source);
      await s.press("exe");
      await s.page.waitForFunction(want => {
        window.dispatchEvent(new Event("pagehide"));
        return JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.worksheet.at(-1)?.source === want;
      }, source);
    };
    const rows = async () => (await s.saved()).worksheet.map(row => [row.source, row.unit, Number(row.value)]);
    await s.app("calculate");
    await enter("sin(30)");
    await s.unit("RAD");
    assert.deepEqual(await rows(), [["sin(30)", "deg", 0.5]]);
    await enter("cos(0)+1");
    await s.unit("GRAD");
    assert.deepEqual(await rows(), [["sin(30)", "deg", 0.5], ["cos(0)+1", "rad", 2]]);
    assert.equal(await s.page.locator("#sciExprInput").inputValue(), "cos(0)+1");
  },
  // The unit can also change while another app is open.
  async away(open) {
    const s = await open();
    await vectorAngle(s);
    await s.app("calculate");
    await s.unit("GRAD");
    await s.app("matrix");
    assert.equal(await s.tab(), "result");
    await s.shows(TURN.GRAD);
  },
  // An answer that needs no angle unit reads the same, and saves no new row.
  async others(open) {
    const s = await open();
    await s.app("matrix");
    await s.solve("matrix", "norm", { u00: "1", u01: "3" });
    await s.shows(Math.sqrt(10));
    await s.page.waitForFunction(() => document.querySelectorAll("#historyList .history-result").length > 0);
    const text = await s.lcd.innerText(), rows = await s.history();
    for (const unit of ["RAD", "GRAD", "DEG"]) {
      await s.unit(unit);
      await s.page.waitForTimeout(300);
      assert.equal(await s.lcd.innerText(), text);
    }
    assert.deepEqual(await s.history(), rows);
  },
  async quick(open) {
    const s = await open();
    await vectorAngle(s);
    await s.quick(["RAD", "GRAD", "DEG"]);
    await s.page.waitForTimeout(400);
    await s.answered(TURN.DEG);
    await s.quick(["GRAD", "DEG", "RAD"]);
    await s.answered(TURN.RAD);
  },
  // On the inputs, a change of unit stays there and loses nothing.
  async inputs(open) {
    const s = await open();
    await vectorAngle(s);
    await s.press("back");
    await s.lcd.locator("#sci-matrix-v01").fill("0");
    await s.unit("RAD");
    await s.page.waitForTimeout(400);
    assert.equal(await s.tab(), "parameters");
    assert.equal(await s.lcd.locator("#sci-matrix-v01").inputValue(), "0");
    await s.press("exe");
    await s.answered(Math.PI);
    await s.press("back");
    await s.unit("DEG");
    await s.page.waitForTimeout(400);
    assert.equal(await s.tab(), "parameters");
    await s.press("next");
    await s.answered(180);
  },
  // ln(sin 4) exists in degrees and gradians but not in radians. Under Rad the
  // old answer must go and a reason must show, also after quick changes. Back
  // in degrees the reason must not stay as if it were true there.
  async noAnswer(open) {
    const s = await open();
    const slope = Math.PI / 180 / Math.tan(4 * Math.PI / 180);
    await s.tool("calculus");
    await s.solve("calculus", "derivative", { expression: "ln(sin(x))", x0: "4" });
    await s.answered(slope);
    const old = Number((await s.lcd.innerText()).match(/-?\d+\.\d+/)[0]);
    for (const change of [() => s.unit("RAD"), () => s.quick(["GRAD", "RAD"])]) {
      await change();
      await s.hides(old);
      await s.page.waitForFunction(() => [...document.querySelectorAll("#sciLcdViewport [role=alert]")]
        .some(node => node.innerText.trim()), null, { timeout: 6000 }).catch(() => assert.fail("no reason is shown"));
      await s.unit("DEG");
      await s.page.waitForTimeout(500);
      assert.equal(await s.alert(), "", "the reason of radians stays under Deg");
      if (await s.tab() !== "result") await s.press("exe");
      await s.answered(slope);
    }
  },
  // The settings beside the calculator and its large copy of the answer.
  async panel(open) {
    const s = await open();
    await vectorAngle(s);
    const pane = "#sciWbSolverPane";
    await s.shows(TURN.DEG, pane);
    await s.unit("RAD");
    await s.shows(TURN.RAD, pane);
    await s.page.locator("#companionSettingsBtn").click();
    await s.page.locator("#sciWbSettings [data-setting=angle]").first().click();
    await s.page.locator("#sciWbSettings [data-setting=angle]").nth(2).click();
    await s.status("GRAD");
    await s.shows(TURN.GRAD);
  },
  // The unit changes while EXE is still working in the old one.
  async running(open) {
    const s = await open();
    await s.app("matrix");
    await s.lcd.locator("#sci-matrix-action").selectOption("angle");
    for (const [name, value] of Object.entries(VECTOR)) await s.lcd.locator("#sci-matrix-" + name).fill(value);
    await s.page.evaluate(() => {
      document.querySelector('[data-key-id="exe"]').click();
      document.querySelector('[data-key-id="settings"]').click();
      document.querySelector("#sciLcdMenu [data-setting=angle]").click();
      document.querySelectorAll("#sciLcdMenu button")[1].click();
    });
    await s.status("RAD");
    await s.answered(TURN.RAD);
  },
  // A recalled worksheet row brings its own unit back, without the settings.
  async recalled(open) {
    const s = await open();
    await s.app("calculate");
    await s.unit("RAD");
    await s.page.locator("#sciExprInput").fill("cos(0)+1");
    await s.press("exe");
    await s.page.waitForFunction(() => {
      window.dispatchEvent(new Event("pagehide"));
      return JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.worksheet.length === 1;
    });
    await s.unit("DEG");
    await vectorAngle(s);
    await s.app("calculate");
    await s.press("next");
    await s.lcd.locator('[data-history-index="0"]').click();
    await s.status("RAD");
    await s.app("matrix");
    await s.answered(TURN.RAD);
  },
  // FIX and the exact form, where the tree has one, belong to the new answer.
  async format(open) {
    const s = await open();
    await s.press("settings");
    await s.page.locator("#sciLcdMenu [data-setting=number]").first().click();
    await s.page.locator("#sciLcdMenu button").nth(1).click();
    await s.page.locator("#sciLcdMenu button").nth(2).click();
    await vectorAngle(s);
    const exact = () => s.page.evaluate(() =>
      document.querySelector("#sciLcdViewport .vector-exact")?.getAttribute("aria-label") ?? null);
    assert.match(await s.lcd.innerText(), /135\.00/);
    await s.unit("RAD");
    await s.shows(2.36);
    assert([null, "3π/4"].includes(await exact()), await exact());
    await s.unit("GRAD");
    await s.shows(150);
    assert.match(await s.lcd.innerText(), /150\.00/);
    assert.equal(await exact(), null);
  },
  // The screen copy holds the answer of the new unit.
  async copied(open) {
    const s = await open();
    await s.page.evaluate(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => window.copied.push(text) } });
    });
    await vectorAngle(s);
    await s.unit("RAD");
    await s.page.waitForTimeout(400);
    await s.press("shift exp10");
    await s.page.waitForFunction(() => window.copied.length);
    assert.match(await s.page.evaluate(() => window.copied.join("")), /2\.35619/);
  },
  // The panel can stay on the vector answer while the calculator shows
  // something else.
  async pinned(open) {
    const s = await open();
    await vectorAngle(s);
    const pane = "#sciWbSolverPane";
    await s.shows(TURN.DEG, pane);
    await s.page.locator("#companionPinBtn").click();
    await s.app("calculate");
    await s.shows(TURN.DEG, pane);
    await s.unit("RAD");
    await s.shows(TURN.RAD, pane);
    // The calculator itself was not disturbed.
    assert.equal(await s.page.locator("#card-scientific").getAttribute("data-lcd-app"), "calculate");
  },
  async reload(open) {
    const s = await open();
    await vectorAngle(s);
    await s.unit("RAD");
    await s.shows(TURN.RAD);
    await s.saved();
    await s.load();
    if (await s.page.locator("#card-scientific").getAttribute("data-lcd-app") !== "matrix") await s.app("matrix");
    if (await s.tab() !== "result") await s.press("exe");
    await s.status("RAD");
    await s.shows(TURN.RAD);
  },
  async phone(open) {
    const s = await open({ phone: true, lang: "ar" });
    await vectorAngle(s);
    await round(s, TURN);
  },
};

export async function verifyAngleAnswers(browser, server, names = Object.keys(angleAnswerCases)) {
  const results = [];
  for (const name of names) {
    const opened = [];
    try {
      await angleAnswerCases[name](async options => {
        const next = await openAngles(browser, server, options);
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
  assert.equal(failed.length, 0, "Angle answers failed: " + failed.map(r => r.name).join(", "));
  console.log("Angle answers OK. " + results.length + " cases.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() } : {});
  try {
    await verifyAngleAnswers(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}

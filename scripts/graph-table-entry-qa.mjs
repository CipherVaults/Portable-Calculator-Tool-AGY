// Type x-values straight into the graph's table. Guide v2.20 p. 90: move to
// the line in the x column, then input the new value, or choose TOOLS > Edit.
// Expected numbers are worked out by hand, never read back from the app.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const saveKey = "pcalc:instrument:main";
const text = I18N_CATALOGS.en;

// Test only. Hold real engine answers for tableDelay.ms, in order.
function delayTableAnswers() {
  const post = Worker.prototype.postMessage;
  const listen = Worker.prototype.addEventListener;
  const ids = new Set();
  const state = { ms: 0, asked: 0, answered: 0 };
  window.tableDelay = state;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.type === "call" && /^(?:graph\.|calc\.scientific\.document)/.test(message.op)) {
      ids.add(message.id);
      state.asked++;
    }
    return post.call(this, message, ...rest);
  };
  Worker.prototype.addEventListener = function (type, listener, ...rest) {
    if (type !== "message" || typeof listener !== "function") return listen.call(this, type, listener, ...rest);
    return listen.call(this, type, function (event) {
      if (!ids.has(event.data?.id)) return listener.call(this, event);
      setTimeout(() => {
        state.answered++;
        listener.call(this, event);
      }, state.ms);
    }, ...rest);
  };
}

async function openTable(browser, server, { phone = false, lang = "en", tab = "table" } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: phone, hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(delayTableAnswers);
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const lcd = page.locator("#sciLcdViewport"), menu = page.locator("#sciLcdMenu");
  const tapOn = node => phone ? node.tap() : node.click();
  const press = async keys => {
    for (const id of keys.trim().split(/\s+/)) await tapOn(page.locator('[data-key-id="' + id + '"]'));
  };
  const goTo = async name => {
    for (let i = 0; i < 6; i++) {
      const now = await page.locator("#card-scientific").getAttribute("data-lcd-tab");
      if (now === name) return;
      const order = ["functions", "graph", "table", "link"];
      await press(order.indexOf(now) > order.indexOf(name) ? "prev" : "next");
    }
    throw Error("No tab " + name);
  };
  const app = async (name = tab) => {
    await press("home");
    await tapOn(page.locator("#sciHomeGrid [data-app=graph]"));
    await goTo(name);
  };
  const settle = () => page.waitForFunction(() => {
    const seen = window.tableDelay.asked;
    return window.tableDelay.answered === seen && new Promise(done => setTimeout(() =>
      done(window.tableDelay.asked === seen && window.tableDelay.answered === seen), 30));
  });
  // The table on the calculator's own screen, as a person reads it.
  const rows = async () => {
    await settle();
    return page.evaluate(() => [...document.querySelectorAll("#sciLcdViewport .ig-table tbody tr")]
      .map(row => [...row.cells].map(cell => cell.textContent).join(" ")));
  };
  const saved = () => page.evaluate(key => {
    window.dispatchEvent(new Event("pagehide"));
    return JSON.parse(localStorage.getItem(key)).document.graph;
  }, saveKey);
  const document = async () => (await saved()).documents.graph;
  const s = {
    page, lcd, menu, press, tapOn, app, goTo, load, settle, rows, saved, document, text: I18N_CATALOGS[lang],
    entry: lcd.locator("form.ig-trace-entry input"),
    alert: lcd.locator("form.ig-trace-entry [role=alert]"),
    field: name => lcd.locator('[data-graph-field="' + name + '"]'),
    row: i => lcd.locator('.ig-table tr[data-row="' + i + '"]'),
    // The highlighted line, by its number in the whole table.
    cursor: () => page.evaluate(() => Number(document.querySelector("#sciLcdViewport .ig-picked")?.dataset.row)),
    where: () => page.evaluate(() => {
      const card = document.getElementById("card-scientific").dataset;
      return card.lcdApp + ":" + card.lcdTab + (document.querySelector("#sciHomeGrid") ? ":home" : "");
    }),
    tool: async label => {
      await press("tools");
      await tapOn(menu.getByRole("button", { name: label, exact: true }));
    },
    functions: async changes => {
      await goTo("functions");
      for (const [name, value] of Object.entries(changes)) {
        const field = lcd.locator('[data-graph-field="' + name + '"]');
        const select = await field.evaluate(n => {
          const panel = n.closest("details");
          if (panel) panel.open = true;
          return n.tagName === "SELECT";
        });
        if (select) await field.selectOption({ value });
        else await field.fill(value);
      }
      await press("exe");
      await lcd.locator(".ig-window[data-review]").waitFor();
      await press("exe");
      await goTo(tab);
      await settle();
    },
    angle: async unit => {
      await press("settings");
      await tapOn(menu.locator("[data-setting=angle]").first());
      await tapOn(menu.getByRole("button", { name: unit, exact: true }));
      await page.evaluate(() => document.querySelector("#sciLcdSoftbar button:nth-child(3)")?.click());
      if (await menu.count()) await press("back");
      await settle();
    },
    delay: ms => page.evaluate(ms => { window.tableDelay.ms = ms; }, ms),
    // Press the keys in one go, with no pause for the page or the engine.
    burst: keys => page.evaluate(ids => {
      for (const id of ids) document.querySelector('[data-key-id="' + id + '"]').click();
    }, keys.trim().split(/\s+/)),
    async close() {
      assert.deepEqual(errors, []);
      await page.close();
    },
  };
  await load();
  await app();
  await lcd.locator(".ig-table").waitFor();
  await settle();
  return s;
}

// x³−x and x/5−0.5 from −1 in steps of 0.5, with the cursor on the second line.
const start = ["-1 0 -0.7", "-0.5 0.375 -0.6", "0 0 -0.5", "0.5 -0.375 -0.4", "1 0 -0.3"];
const withRow = (i, row, rows = start) => rows.map((old, k) => k === i ? row : old);
// What a person set and must find unchanged: range, view, equations and angle.
const setup = d => ({
  start: d.tableStart, step: d.tableStep, count: d.count, window: d.window, scales: d.scales,
  functions: d.functions, angle: d.angleUnit, derivatives: d.derivatives,
});

export const tableEntryCases = {
  async overwrite(open) {
    const s = await open();
    assert.deepEqual(await s.rows(), start);
    const before = await s.document();
    await s.press("2");
    assert.equal(await s.entry.inputValue(), "2");
    await s.press("exe");
    // 2³−2 = 6 and 2/5−0.5 = −0.1. The other lines stay.
    assert.deepEqual(await s.rows(), withRow(1, "2 6 -0.1"));
    assert.equal(await s.entry.count(), 0);
    assert.equal(await s.where(), "graph:table");
    assert.equal(await s.cursor(), 2);
    const after = await s.document();
    assert.deepEqual(setup(after), setup(before));
    assert.deepEqual(after.xs, [-1, 2, 0, 0.5, 1]);
    // An edited value needs no new kind of saved field.
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
    // The companion shows the same table.
    const wide = await s.page.evaluate(() => document.querySelector("#sciWbGraphPane .ig-table tr[data-row='1']")?.textContent);
    assert.equal(wide, "26-0.1");
    return s;
  },
  async column(open) {
    const s = await open();
    // EXE stores and goes down, so a column of numbers can be typed.
    await s.press("up 3 exe shift minus 2 exe decimal 1 exe 4 exe 1 0 exe");
    assert.deepEqual(await s.rows(), ["3 24 0.1", "-2 -6 -0.9", "0.1 -0.099 -0.48", "4 60 0.3", "10 990 1.5"]);
    // On the last line the cursor stays.
    assert.equal(await s.cursor(), 4);
    await s.press("5 exe");
    assert.equal((await s.rows())[4], "5 120 0.5");
    return s;
  },
  async edit(open) {
    const s = await open();
    await s.press("down down");
    await s.tool(s.text["db.edit"]);
    assert.equal(await s.entry.inputValue(), "0.5");
    await s.press("2 exe");
    // 0.52³−0.52 = −0.379392
    assert.deepEqual(await s.rows(), withRow(3, "0.52 -0.379392 -0.396"));
    return s;
  },
  async repair(open) {
    const s = await open();
    await s.press("1 5 left delete 2 right decimal 5");
    assert.equal(await s.entry.inputValue(), "25.5");
    await s.press("delete delete delete exe");
    assert.equal((await s.rows())[1], "2 6 -0.1");
    return s;
  },
  async cancel(open) {
    const s = await open();
    const before = await s.document();
    for (const key of ["back", "ac"]) {
      await s.press("7 7 " + key);
      assert.equal(await s.entry.count(), 0, key);
      assert.equal(await s.where(), "graph:table", key);
      assert.equal(await s.cursor(), 1, key);
      assert.deepEqual(await s.rows(), start, key);
    }
    // An emptied box and the same number again change nothing either.
    await s.press("7 delete exe");
    assert.equal(await s.entry.count(), 0);
    assert.equal(await s.cursor(), 1);
    await s.press("shift minus decimal 5 exe");
    assert.equal(await s.cursor(), 2);
    assert.deepEqual(await s.rows(), start);
    assert.deepEqual((await s.document()).xs, before.xs);
    await s.press("7");
    await s.tapOn(s.lcd.getByRole("button", { name: s.text["action.cancel"], exact: true }));
    assert.equal(await s.entry.count(), 0);
    assert.deepEqual(await s.rows(), start);
    // With nothing being typed, BACK leaves as before.
    await s.press("back");
    assert.equal(await s.where(), "graph:table:home");
    return s;
  },
  async move(open) {
    const s = await open();
    // Moving on stores the number first.
    await s.press("2 down");
    assert.equal(await s.cursor(), 2);
    await s.press("3 up");
    assert.equal(await s.cursor(), 1);
    assert.deepEqual(await s.rows(), withRow(1, "2 6 -0.1", withRow(2, "3 24 0.1")));
    await s.press("4");
    await s.tapOn(s.row(4));
    assert.equal(await s.cursor(), 4);
    assert.equal((await s.rows())[1], "4 60 0.3");
    // A bad number holds the cursor where it is.
    await s.press("5 plus up");
    await s.settle();
    assert.equal(await s.cursor(), 4);
    assert.equal(await s.entry.inputValue(), "5+");
    assert.equal(await s.alert.innerText(), s.text["error.invalidNumber"]);
    return s;
  },
  async refused(open) {
    const s = await open();
    for (const keys of ["5 plus", "1 exp10 9 9 9", "radical minus 1", "1 divide 0"]) {
      await s.press(keys + " exe");
      await s.settle();
      assert.ok((await s.alert.innerText()).trim(), keys);
      assert.equal(await s.cursor(), 1, keys);
      assert.equal(await s.entry.getAttribute("aria-invalid"), "true", keys);
      assert.deepEqual((await s.document()).xs, [], keys);
      await s.press("back");
      assert.deepEqual(await s.rows(), start, keys);
    }
    // Mend the same entry in place.
    await s.press("5 plus exe");
    await s.settle();
    await s.press("1");
    assert.equal(await s.alert.innerText(), "");
    await s.press("exe");
    // 6³−6 = 210 and 6/5−0.5 = 0.7
    assert.equal((await s.rows())[1], "6 210 0.7");
    return s;
  },
  async expressions(open) {
    const s = await open();
    await s.functions({ y0: "x", y1: "" });
    await s.press("up 1 divide 4 exe");
    await s.press("radical 9 exe");
    await s.press("2 shift 7 exe");
    assert.deepEqual((await s.rows()).slice(0, 3), ["0.25 0.25", "3 3", "6.283185 6.283185"]);
    assert.deepEqual((await s.document()).xs.slice(0, 3), [0.25, 3, 2 * Math.PI]);
    // Move out of a template with the cursor keys, as in Trace.
    await s.press("fraction 3 right right right 8 exe");
    assert.equal((await s.rows())[3], "0.375 0.375");
    return s;
  },
  async angle(open) {
    const s = await open();
    await s.functions({ y0: "sin(x)", y1: "" });
    await s.press("up");
    // Radians: sin(π/2) = 1 and sin 30 = −0.9880316.
    await s.press("shift 7 divide 2 exe 3 0 exe");
    assert.deepEqual((await s.rows()).slice(0, 2), ["1.570796 1", "30 -0.9880316"]);
    await s.angle("DEG");
    assert.match(await s.page.locator("#sciLcdStatus").innerText(), /Deg/);
    // Degrees: the typed x-values stay and every line is worked out again.
    assert.deepEqual((await s.rows()).slice(0, 2), ["1.570796 0.02741213", "30 0.5"]);
    await s.press("9 0 exe sin 9 0 right exe");
    assert.deepEqual((await s.rows()).slice(1, 4), ["30 0.5", "90 1", "1 0.01745241"]);
    // Changing the unit half way through a number keeps the number.
    await s.press("4 5");
    await s.angle("GRAD");
    assert.equal(await s.entry.inputValue(), "45");
    await s.press("exe");
    // sin(45 grad) = sin(40.5°) = 0.6494480
    assert.equal((await s.rows())[4], "45 0.649448");
    return s;
  },
  async undefined(open) {
    const s = await open();
    await s.functions({ y0: "1/x", y1: "sqrt(x)", y2: "x^2", xMin2: "0", xMax2: "3" });
    await s.press("up 0 exe 4 exe 9 exe shift minus 1 exe 2 exe");
    // Each cell stands on its own: 1/0, √−1 and x² outside 0 to 3 are blank.
    assert.deepEqual(await s.rows(), [
      "0 — 0 0", "4 0.25 2 —", "9 0.1111111 3 —", "-1 -1 — —", "2 0.5 1.414214 4",
    ]);
    // Far outside the graph's window, and too large for x² to stay finite.
    await s.functions({ xMax2: "" });
    await s.press("up up up up 1 exp10 2 0 0 exe");
    assert.equal((await s.rows())[0], "1e+200 1e-200 1e+100 —");
    return s;
  },
  async derivatives(open) {
    const s = await open();
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("derivatives").selectOption("yes");
    await s.press("exe");
    await s.lcd.locator(".ig-table").waitFor();
    await s.press("2 exe");
    // dy/dx = 3x²−1 = 11 and 1/5.
    assert.equal((await s.rows())[0], "2 6 -0.1 11 0.2");
    assert.equal((await s.document()).derivatives, true);
    return s;
  },
  async relations(open) {
    // A shaded relation, a coefficient and a call to another row take the
    // engine's other table. Typing has to reach that one as well.
    const s = await open();
    await s.functions({ y0: "A*x^2", y1: "y1(x)+1", relation2: "y>", y2: "x" });
    await s.press("up 3 exe");
    assert.equal((await s.rows())[0], "3 9 10 3");
    assert.equal((await s.document()).functions[2].expression, "y>x");
    return s;
  },
  async curves(open) {
    const s = await open();
    await s.functions({ y0: "2*t", type0: "parametric", x0: "t^2", y1: "" });
    await s.press("up 3 exe");
    assert.equal((await s.rows())[0], "3 9 6");
    return s;
  },
  async reload(open) {
    const s = await open();
    await s.press("2 exe 7");
    // An unfinished number waits on its line. Only EXE stores it.
    await s.app();
    assert.equal(await s.entry.inputValue(), "7");
    await s.press("prev next");
    assert.equal(await s.entry.inputValue(), "7");
    await s.press("home");
    await s.tapOn(s.page.locator("#sciHomeGrid [data-app=calculate]"));
    await s.press("4 plus 5 exe");
    await s.app();
    assert.equal(await s.entry.inputValue(), "7");
    assert.equal(await s.cursor(), 2);
    assert.deepEqual(await s.rows(), withRow(1, "2 6 -0.1"));
    await s.press("back");
    assert.equal(await s.where(), "graph:table");
    await s.press("up up up 9 exe 8 8");
    await s.settle();
    await s.saved();
    await s.load();
    await s.app();
    await s.lcd.locator(".ig-table").waitFor();
    assert.deepEqual(await s.rows(), withRow(0, "9 720 1.3", withRow(1, "2 6 -0.1")));
    assert.equal(await s.entry.count(), 0);
    assert.deepEqual((await s.document()).xs, [9, 2, 0, 0.5, 1]);
    return s;
  },
  async range(open) {
    const s = await open();
    await s.press("2 exe");
    await s.settle();
    const box = () => s.field("xs").inputValue();
    // The typed values are listed under TOOLS, and nothing hides them.
    await s.tool(s.text["graph.tableTitle"]);
    assert.equal(await box(), "-1; 2; 0; 0.5; 1");
    assert.deepEqual([await s.field("start").inputValue(), await s.field("step").inputValue()], ["-1", "0.5"]);
    await s.press("exe");
    assert.deepEqual(await s.rows(), withRow(1, "2 6 -0.1"));
    // A new step can't take effect while they are in use. Say so first.
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("step").fill("2");
    await s.press("exe");
    const notice = s.lcd.locator(".ig-xs-review");
    assert.equal(await notice.innerText(), s.text["graph.xListInUse"]);
    assert.equal(await s.where(), "graph:parameters");
    assert.equal(await box(), "-1; 2; 0; 0.5; 1");
    // EXE again keeps them and remembers the step for later.
    await s.press("exe");
    assert.deepEqual(await s.rows(), withRow(1, "2 6 -0.1"));
    let d = await s.document();
    assert.deepEqual([d.xs, d.tableStep], [[-1, 2, 0, 0.5, 1], 2]);
    // AC empties the list, and the range fills the table again.
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("start").fill("3");
    await s.press("exe");
    await notice.waitFor();
    await s.press("ac exe");
    assert.deepEqual(await s.rows(), ["3 24 0.1", "5 120 0.5", "7 336 0.9", "9 720 1.3", "11 1320 1.7"]);
    d = await s.document();
    assert.deepEqual([d.xs, d.tableStart, d.tableStep, d.count], [[], 3, 2, 5]);
    // With no list in use the range works at once, as before.
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("count").fill("2");
    await s.press("exe");
    assert.deepEqual(await s.rows(), ["3 24 0.1", "5 120 0.5"]);
    return s;
  },
  async list(open) {
    const s = await open();
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("xs").fill("4; 5; 7");
    await s.press("exe");
    assert.deepEqual(await s.rows(), ["4 60 0.3", "5 120 0.5", "7 336 0.9"]);
    await s.press("down 6 exe");
    assert.deepEqual(await s.rows(), ["4 60 0.3", "6 210 0.7", "7 336 0.9"]);
    assert.deepEqual((await s.document()).xs, [4, 6, 7]);
    return s;
  },
  async long(open) {
    const s = await open();
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("start").fill("0");
    await s.field("step").fill("0.1");
    await s.field("count").fill("200");
    await s.press("exe");
    await s.rows();
    await s.press("page-down page-down page-down");
    assert.equal(await s.cursor(), 15);
    await s.press("2 exe");
    const expected = Array.from({ length: 200 }, (_, i) => i === 15 ? 2 : i * 0.1);
    await s.settle();
    assert.deepEqual((await s.document()).xs, expected);
    // The list survives TOOLS in full, although typing there stops at 512.
    await s.tool(s.text["graph.tableTitle"]);
    await s.press("exe");
    await s.settle();
    assert.deepEqual((await s.document()).xs, expected);
    return s;
  },
  async fast(open) {
    const s = await open();
    await s.delay(250);
    await s.burst("up 3 exe 2 divide 4 exe 5 exe 6 exe 7 exe");
    assert.deepEqual(await s.rows(), ["3 24 0.1", "0.5 -0.375 -0.4", "5 120 0.5", "6 210 0.7", "7 336 0.9"]);
    await s.press("up up up up");
    await s.burst("8 exe");
    // Part way, the other lines stay and the new x has no y beside it yet.
    const interim = await s.page.evaluate(() => [...document.querySelectorAll("#sciLcdViewport .ig-table tbody tr")]
      .map(row => [...row.cells].map(cell => cell.textContent).join(" ")));
    assert.deepEqual(interim, ["8  ", "0.5 -0.375 -0.4", "5 120 0.5", "6 210 0.7", "7 336 0.9"]);
    await s.delay(0);
    assert.equal((await s.rows())[0], "8 504 1.1");
    // The newest entry for a line wins over a slower, older one.
    await s.press("up");
    await s.delay(250);
    await s.burst("1 divide 4 exe up 9 exe");
    await s.settle();
    await s.delay(0);
    assert.equal((await s.rows())[0], "9 720 1.3");
    return s;
  },
  async later(open) {
    // Refused while the next number is being typed. Neither text is lost.
    const s = await open();
    await s.delay(300);
    await s.burst("5 plus exe 4 4");
    await s.settle();
    await s.press("5");
    assert.equal(await s.entry.inputValue(), "445");
    await s.delay(0);
    await s.press("exe");
    await s.settle();
    assert.equal((await s.document()).xs[2], 445);
    assert.equal(await s.entry.inputValue(), "5+");
    assert.equal(await s.cursor(), 1);
    assert.equal(await s.alert.innerText(), s.text["error.invalidNumber"]);
    await s.press("1 exe");
    assert.equal((await s.rows())[1], "6 210 0.7");
    // A newer number for the same line replaces the refused one.
    await s.press("up");
    await s.delay(300);
    await s.burst("5 plus exe up 9");
    await s.settle();
    await s.delay(0);
    await s.press("exe");
    await s.settle();
    assert.equal(await s.entry.count(), 0);
    assert.equal((await s.rows())[1], "9 720 1.3");
    return s;
  },
  async leaving(open) {
    // Go to another app before the engine has answered.
    const s = await open();
    await s.delay(400);
    await s.burst("up 1 divide 4 exe 5 exe home");
    await s.tapOn(s.page.locator("#sciHomeGrid [data-app=calculate]"));
    await s.settle();
    await s.delay(0);
    await s.app();
    assert.deepEqual(await s.rows(), withRow(0, "0.25 -0.234375 -0.45", withRow(1, "5 120 0.5")));
    // Open the form before the answer. It lists the answer too.
    await s.delay(300);
    await s.press("up up up up 1 divide 8 exe");
    await s.tool(s.text["graph.tableTitle"]);
    await s.settle();
    await s.delay(0);
    assert.equal(await s.field("xs").inputValue(), "0.125; 5; 0; 0.5; 1");
    await s.press("exe");
    assert.deepEqual((await s.document()).xs, [0.125, 5, 0, 0.5, 1]);
    return s;
  },
  async drafts(open) {
    // Text left behind under TOOLS must not replace newer table values unseen.
    const s = await open();
    const form = () => s.tool(s.text["graph.tableTitle"]);
    const notice = s.lcd.locator(".ig-xs-review");
    const leave = async () => { await s.press("back back"); await s.app(); };
    await s.press("2 exe");
    await form();
    await s.field("step").fill("2");
    await s.press("exe ac");
    await leave();
    await s.press("up 9 exe");
    await form();
    assert.equal(await s.field("xs").inputValue(), "-1; 9; 0; 0.5; 1");
    await s.press("exe");
    assert.equal(await notice.innerText(), s.text["graph.xListInUse"]);
    await s.press("exe");
    assert.deepEqual((await s.document()).xs, [-1, 9, 0, 0.5, 1]);
    // An older list says so. Back keeps the table and shows its values next.
    await form();
    await s.field("xs").fill("4; 5; 7");
    await leave();
    await s.press("8 exe");
    await form();
    assert.equal(await s.field("xs").inputValue(), "4; 5; 7");
    await s.press("exe");
    assert.equal(await notice.innerText(), s.text["graph.xListOlder"]);
    await leave();
    assert.deepEqual((await s.document()).xs, [8, 9, 0, 0.5, 1]);
    await form();
    assert.equal(await s.field("xs").inputValue(), "8; 9; 0; 0.5; 1");
    // EXE a second time does use the older list.
    await s.field("xs").fill("4; 5; 7");
    await leave();
    await s.press("6 exe");
    await form();
    await s.press("exe exe");
    assert.deepEqual(await s.rows(), ["4 60 0.3", "5 120 0.5", "7 336 0.9"]);
    return s;
  },
  async replaced(open) {
    const s = await open();
    const form = async fields => {
      await s.tool(s.text["graph.tableTitle"]);
      for (const [name, value] of Object.entries(fields)) await s.field(name).fill(value);
      await s.press("exe");
    };
    // Nothing changed: the unfinished number waits on its line.
    await s.press("down down 7");
    await form({});
    assert.equal(await s.entry.inputValue(), "7");
    assert.equal(await s.cursor(), 3);
    // A new range is a new table, so it starts without the old number.
    await form({ start: "2", step: "1", count: "3" });
    assert.deepEqual(await s.rows(), ["2 6 -0.1", "3 24 0.1", "4 60 0.3"]);
    assert.equal(await s.entry.count(), 0);
    assert.equal(await s.cursor(), 0);
    // A table of one line, with derivatives, also back from History.
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("derivatives").selectOption("yes");
    await s.field("count").fill("1");
    await s.press("exe");
    assert.deepEqual(await s.rows(), ["2 6 -0.1 11 0.2"]);
    await s.delay(250);
    await s.burst("3 exe");
    assert.equal(await s.lcd.locator(".ig-table th").count(), 5);
    await s.delay(0);
    assert.deepEqual(await s.rows(), ["3 24 0.1 26 0.2"]);
    await s.tool(s.text["graph.saveHistory"]);
    const restore = s.page.getByRole("button", { name: s.text["math.restore"], exact: true }).first();
    if (!await restore.isVisible()) await s.page.locator("#historyDockToggleBtn").click();
    await restore.click();
    await s.settle();
    assert.equal(await s.cursor(), 0);
    // History may first offer the saved integral's answers.
    if (await s.menu.count()) await s.press("back");
    await s.press("5 exe");
    assert.deepEqual(await s.rows(), ["5 120 0.5 74 0.2"]);
    return s;
  },
  async badrange(open) {
    // No table, so nothing to type on. A good range brings it straight back.
    const s = await open();
    const count = async value => {
      await s.tool(s.text["graph.tableTitle"]);
      await s.field("count").fill(value);
      await s.press("exe");
      await s.settle();
    };
    for (const value of ["0", "10000000000"]) {
      await count(value);
      assert.equal(await s.lcd.locator(".ig-table").count(), 0, value);
      await s.press("7");
      assert.equal(await s.entry.count(), 0, value);
      await s.press("down exe up");
      await count("5");
      assert.deepEqual(await s.rows(), start, value);
    }
    return s;
  },
  async link(open) {
    const s = await open({ tab: "link" });
    await s.press("2 exe");
    assert.equal((await s.rows())[1], "2 6 -0.1");
    assert.equal(await s.where(), "graph:link");
    await s.press("up 8 back");
    assert.equal(await s.where(), "graph:link");
    assert.equal(await s.lcd.locator(".ig-readout").first().innerText(), "(2, 6)");
    // The line being edited is in view, the last one too.
    await s.press("down down down 3");
    assert.equal(await s.cursor(), 4);
    const clear = () => s.page.evaluate(() => {
      const row = document.querySelector("#sciLcdViewport .ig-picked").getBoundingClientRect();
      const host = document.querySelector("#sciLcdViewport .ig-link-table").getBoundingClientRect();
      return row.top >= host.top - 1 && row.bottom <= host.bottom + 1;
    });
    assert.equal(await clear(), true);
    await s.press("exe");
    assert.equal((await s.rows())[4], "3 24 0.1");
    assert.equal(await clear(), true);
    return s;
  },
  async phone(open) {
    const s = await open({ phone: true });
    await s.tapOn(s.row(3));
    await s.press("2");
    const seen = await s.page.evaluate(() => {
      const form = document.querySelector("#sciLcdViewport .ig-trace-entry");
      const box = form.getBoundingClientRect(), view = document.getElementById("sciLcdViewport").getBoundingClientRect();
      const row = document.querySelector("#sciLcdViewport .ig-picked").getBoundingClientRect();
      return { inside: box.bottom <= view.bottom + 1 && box.top >= view.top - 1 && box.right <= view.right + 1,
        // No on-screen keyboard over the calculator's own keys.
        keyboard: document.activeElement?.tagName === "INPUT", clear: row.bottom <= box.top + 1 && row.top >= view.top - 1 };
    });
    assert.deepEqual(seen, { inside: true, keyboard: false, clear: true });
    await s.press("decimal 5 exe");
    // 2.5³−2.5 = 13.125
    assert.deepEqual(await s.rows(), withRow(3, "2.5 13.125 0"));
    // Neither Edit value nor a returned entry brings up a second keyboard.
    await s.page.evaluate(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = query => query === "(pointer: coarse)" ? { matches: true, addEventListener() {}, removeEventListener() {} } : real(query);
    });
    const typing = () => s.page.evaluate(() => document.activeElement?.tagName === "INPUT");
    await s.tool(s.text["db.edit"]);
    assert.equal(await s.entry.inputValue(), "1");
    assert.equal(await typing(), false);
    await s.press("plus exe");
    await s.settle();
    assert.equal(await s.alert.innerText(), s.text["error.invalidNumber"]);
    assert.equal(await typing(), false);
    await s.press("1 exe");
    assert.equal((await s.rows())[4], "2 6 -0.1");
    // The notice about a new range works from the calculator's keys as well.
    await s.tool(s.text["graph.tableTitle"]);
    await s.field("step").fill("1");
    await s.press("exe");
    await s.lcd.locator(".ig-xs-review").waitFor();
    assert.equal(await typing(), false);
    await s.press("ac exe");
    assert.deepEqual((await s.rows()).slice(0, 2), ["-1 0 -0.7", "0 0 -0.5"]);
    return s;
  },
  async keyboard(open) {
    const s = await open();
    const type = async (...keys) => { for (const key of keys) await s.page.keyboard.press(key); };
    await type("2", "5", "Backspace", "Enter");
    assert.deepEqual(await s.rows(), withRow(1, "2 6 -0.1"));
    await type("9", "Escape");
    assert.equal(await s.entry.count(), 0);
    await type("3", "ArrowDown", "4", "Enter");
    assert.deepEqual(await s.rows(), ["-1 0 -0.7", "2 6 -0.1", "3 24 0.1", "4 60 0.3", "1 0 -0.3"]);
    assert.equal(await s.where(), "graph:table");
    // Shortcuts that hold another key down are no arrow keys.
    await type("7");
    await s.entry.dispatchEvent("keydown", { key: "ArrowUp", ctrlKey: true });
    assert.equal(await s.entry.inputValue(), "7");
    assert.equal(await s.cursor(), 4);
    return s;
  },
  async locales(open) {
    const de = await open({ lang: "de" });
    await de.press("2 decimal 5 exe");
    assert.deepEqual((await de.document()).xs, [-1, 2.5, 0, 0.5, 1]);
    for (const key of ["1", ",", "5", "Enter"]) await de.page.keyboard.press(key);
    await de.settle();
    assert.deepEqual((await de.document()).xs, [-1, 2.5, 1.5, 0.5, 1]);
    const ar = await open({ lang: "ar" });
    await ar.press("3 exe");
    await ar.settle();
    assert.deepEqual((await ar.document()).xs, [-1, 3, 0, 0.5, 1]);
    await ar.tool(ar.text["db.edit"]);
    await ar.press("ac 4 exe");
    await ar.settle();
    assert.deepEqual((await ar.document()).xs, [-1, 3, 4, 0.5, 1]);
    // An Arabic keyboard starts and ends an entry with its own digits.
    await ar.page.evaluate(() => {
      document.activeElement?.blur?.();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "٦", bubbles: true, cancelable: true }));
    });
    await ar.press("exe");
    await ar.settle();
    assert.deepEqual((await ar.document()).xs, [-1, 3, 4, 6, 1]);
    return ar;
  },
  async elsewhere(open) {
    // Digits still go where they went before on the neighbouring tabs.
    const s = await open();
    await s.goTo("graph");
    await s.press("2");
    assert.equal(await s.entry.count(), 0, "The plain graph takes no number");
    await s.goTo("functions");
    await s.press("ac x 2".replace("x", "var-x"));
    assert.equal(await s.field("y0").inputValue(), "x2");
    await s.field("y0").fill("x^3-x");
    await s.press("exe exe");
    await s.goTo("table");
    assert.deepEqual(await s.rows(), start);
    // An error message is no table. Nothing opens over it.
    await s.goTo("functions");
    await s.field("y0").fill("x^^");
    await s.press("exe exe");
    await s.settle();
    await s.goTo("table");
    await s.press("7");
    assert.equal(await s.lcd.locator(".ig-table").count(), 0);
    assert.equal(await s.entry.count(), 0);
    return s;
  },
  async output(open) {
    const s = await open();
    await s.page.evaluate(() => {
      const copy = navigator.clipboard;
      window.csv = "";
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { ...copy, writeText: async v => { window.csv = v; } } });
    });
    await s.press("2 exe");
    await s.settle();
    await s.tool(s.text["graph.tableCopyCsv"]);
    await s.page.waitForFunction(() => window.csv.length > 0);
    assert.deepEqual((await s.page.evaluate(() => window.csv)).split("\r\n").slice(0, 4),
      ["x,y₁,y₂", "-1,0,-0.7", "2,6,-0.09999999999999998", "0,0,-0.5"]);
    // A saved History entry brings the typed values back.
    await s.tool(s.text["graph.saveHistory"]);
    await s.press("5 exe");
    assert.equal((await s.rows())[2], "5 120 0.5");
    const restore = s.page.getByRole("button", { name: s.text["math.restore"], exact: true }).first();
    if (!await restore.isVisible()) await s.page.locator("#historyDockToggleBtn").click();
    await restore.click();
    await s.lcd.locator(".ig-table").waitFor();
    assert.deepEqual(await s.rows(), withRow(1, "2 6 -0.1"));
    assert.deepEqual((await s.document()).xs, [-1, 2, 0, 0.5, 1]);
    return s;
  },
};

export async function verifyGraphTableEntry(browser, server, names = Object.keys(tableEntryCases)) {
  const results = [];
  for (const name of names) {
    const opened = [];
    try {
      await tableEntryCases[name](async options => {
        const next = await openTable(browser, server, options);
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
  assert.equal(failed.length, 0, "Graph table entry failed: " + failed.map(r => r.name).join(", "));
  console.log("Graph table entry OK. " + results.length + " cases.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const server = await startStaticServer();
  const name = process.env.PCT_BROWSER || "chromium";
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === "chromium" ? { executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() } : {});
  try {
    await verifyGraphTableEntry(browser, server, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  } finally {
    await browser.close();
    server.close();
  }
}

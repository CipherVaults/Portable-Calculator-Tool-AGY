// Rectangular matrices on the Matrix screen, entered with the calculator's own keys.
// One list serves every browser: it needs only a page to click, evaluate and reload.
// Expected answers were worked out by hand and again with Python fractions.
import { readFileSync } from "node:fs";

const LCD = "#sciLcdViewport ";
const id = key => "#sci-matrix-" + key;
const KEY = { "-": "minus", ".": "decimal", ",": "decimal" };
const cell = (name, r, c) => name + r + (r >= 10 || c >= 10 ? "_" : "") + c;
const count = (from, rows, cols) => Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => String(from + r * cols + c)));
// The words the app must show, with names and sizes kept left to right in Arabic.
const words = (lang, key, values) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll("{{" + name + "}}", "\u2066" + value + "\u2069"),
  JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"))[key]);
export const SQUARE_ONLY = ["det", "inverse", "pow", "identity", "eigen"];

export function matrixShapeCases(page) {
  const { click, evaluate, open } = page;
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const js = JSON.stringify;
  const settle = async (test, limit = 4000) => {
    for (let waited = 0; waited < limit; waited += 40) {
      if (await evaluate(test)) return true;
      await pause(40);
    }
    return false;
  };
  const keys = async text => { for (const key of text.trim().split(/\s+/)) await click('[data-key-id="' + key + '"]'); };
  const onResult = () => evaluate('document.querySelector("#card-scientific").dataset.lcdTab === "result"');
  const back = async () => { if (await onResult()) await keys("prev"); };
  const app = async () => { await keys("home"); await click('#sciHomeGrid [data-app="matrix"]'); };
  const choose = async (key, value) => evaluate(`(() => {
    const select = document.querySelector(${js(id(key))});
    if (!select || ![...select.options].some(o => o.value === ${js(String(value))} && !o.disabled)) return false;
    select.value = ${js(String(value))};
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  const start = async op => { await app(); await back(); await choose("action", op); };
  const type = async (key, text) => {
    await click(id(key));
    await keys("ac " + [...String(text)].map(c => KEY[c] ?? c).join(" "));
  };
  // Paste-free bulk entry for the larger grids. The keypad is covered above it.
  const put = values => evaluate(`Object.entries(${js(values)}).every(([key, value], index, all) => {
    const input = document.querySelector("#sci-matrix-" + key);
    if (!input) return false;
    // A real edit moves the caret as well as changing the text. EXE
    // advances the active coefficient, so bulk entry must move focus too.
    if (index === all.length - 1) input.focus({ preventScroll: true });
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })`);
  const fill = async (name, rows) => put(Object.fromEntries(rows.flatMap((row, r) => row.map((v, c) => [cell(name, r, c), v]))));
  const sized = async (op, rows, cols, colsB) => {
    await start(op);
    await choose("rows", rows);
    await choose("cols", cols);
    if (colsB) await choose("colsB", colsB);
  };
  const boxes = name => evaluate(`(() => {
    const rows = [];
    for (const input of document.querySelectorAll('${LCD}[id^="sci-matrix-${name}"]')) {
      const at = /^sci-matrix-${name}(?:(\\d)(\\d)|(\\d+)_(\\d+))$/.exec(input.id);
      if (at) (rows[Number(at[1] ?? at[3])] ??= [])[Number(at[2] ?? at[4])] = input.value;
    }
    return rows;
  })()`);
  const answer = () => evaluate(`[...document.querySelectorAll("${LCD}.matrix-answer > .matrix-scroll:first-child .book-matrix-row")]
    .map(row => [...row.children].map(cell => cell.textContent.replaceAll("−", "-").replace(/\\s/g, "")))`);
  const exe = async (key = "exe") => {
    await keys(key);
    await settle(`document.querySelector("#card-scientific").dataset.lcdTab === "result" || !!document.querySelector("${LCD}.field-error:not(:empty)")`, 2500);
    return answer();
  };
  const alert = () => evaluate(`document.querySelector("${LCD}.field-error")?.textContent ?? ""`);
  const register = async (mode, name, operand = "A") => {
    await back();
    await evaluate(`(document.querySelector("${LCD}.matrix-register").open = true, 1)`);
    await choose("register", name);
    await choose("operand", operand);
    await evaluate(`(document.querySelector('${LCD}[data-matrix-bank="${mode}"]').click(), 1)`);
    await settle(`!!document.querySelector("${LCD}.matrix-status:not(:empty)") || !!document.querySelector("${LCD}.field-error:not(:empty)")`);
  };
  // Build a register with RREF's own editor, which takes rectangles in every version.
  const store = async (name, rows) => {
    await start("rref");
    await choose("rows", rows.length);
    await choose("cols", rows[0].length);
    await fill("A", rows);
    await register("store", name);
  };
  const saved = async () => {
    await settle('document.querySelector("#sessionPersistBanner")?.dataset.state === "saved"');
    return evaluate('JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.forms.matrix');
  };
  // Open the page again on a saved Matrix form that this version did not write.
  const plant = async form => {
    await saved();
    await open("en", true, `(() => { const k = "pcalc:instrument:main", s = JSON.parse(localStorage.getItem(k)); s.document.forms.matrix = ${js(form)}; s.document.app = "calculate"; s.document.tab = "worksheet"; s.document.lastTabs = {}; localStorage.setItem(k, JSON.stringify(s)); })()`);
    await app();
    await back();
  };
  const legend = () => evaluate(`[...document.querySelectorAll("${LCD}.sci-grid-field legend")].map(e => e.textContent)`);
  const has = key => evaluate(`!!document.querySelector(${js(LCD + id(key))})`);
  const equal = (saw, expected) => ({ ok: js(saw) === js(expected), saw, expected });

  const observeRequests = () => evaluate(`(() => {
    const post = Worker.prototype.postMessage;
    window.matrixShapeSent = [];
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.op === "calc.matrix") window.matrixShapeSent.push(JSON.parse(message.req));
      return post.call(this, message, ...rest);
    };
  })()`);
  const requests = () => evaluate("window.matrixShapeSent");

  const cases = {
    "live-cell-templates": ["The real keypad edits the new cells, one per EXE, with localized decimal, fraction and root", "de", async () => {
      await sized("transpose", 1, 3);
      await observeRequests();
      await keys("4 decimal 1 2 5 exe fraction 1 down 2 exe radical 9");
      const before = [await boxes("A"), await requests(), await evaluate("document.activeElement.id")];
      const result = await exe();
      const sent = await requests();
      return equal([before, result.map(row => row[0].replace(",", ".")), sent],
        [[[["4,125", "((1)/(2))", "sqrt(9)"]], [], "sci-matrix-A02"], ["4.125", "0.5", "3"],
          [{ action: "transpose", a: [["4.125", "0.5", "3"]] }]]);
    }],
    "live-incomplete": ["An empty denominator stays editable and keeps the example and result unavailable", "en", async () => {
      await sized("transpose", 1, 2);
      await observeRequests();
      await keys("2 exe fraction 1 down 0 exe");
      const held = await evaluate('[document.activeElement.id, document.activeElement.getAttribute("aria-invalid"), document.querySelector("#sci-matrix-example").disabled]');
      const sent = await requests();
      await keys("ac 4");
      return equal([held, sent, await exe()], [["sci-matrix-A01", "true", true], [], [["2"], ["4"]]]);
    }],
    "live-scalar": ["Fractions and roots in a scale factor use the real coefficient resolver", "en", async () => {
      await sized("scale", 1, 3);
      await observeRequests();
      await fill("A", [["2", "4", "6"]]);
      await click(id("scalar"));
      await keys("ac fraction 1 down 2");
      const half = await exe();
      await back();
      await choose("action", "rowScale");
      await click(id("scalar"));
      await keys("ac radical 9");
      const times = await exe();
      return equal([half, times, (await requests()).map(req => [req.action, req.scalar, req.a])],
        [[["1", "2", "3"]], [["6", "12", "18"]], [
          ["scale", "0.5", [["2", "4", "6"]]], ["rowScale", "3", [["2", "4", "6"]]],
        ]]);
    }],
    "scalar-independent": ["A bad scale factor blocks a solve but cannot block storing a complete grid", "en", async () => {
      await sized("scale", 1, 2);
      await observeRequests();
      await fill("A", [["2", "3"]]);
      await put({ scalar: "1/0" });
      await exe();
      const blocked = [await requests(), (await alert()) !== "", await evaluate("document.activeElement.id")];
      await register("store", "J");
      const state = await saved();
      return equal([blocked, state.bank?.mat?.J, state.fields.scalar], [[[], true, "sci-matrix-scalar"], [["2", "3"]], "1/0"]);
    }],
    "hidden-reload": ["Only visible cells go to the engine. Hidden text keeps its locale across a reload", "en", async () => {
      await sized("transpose", 2, 3);
      await fill("A", [["1", "2", "3.125"], ["4", "5", "-"]]);
      await choose("cols", 2);
      await observeRequests();
      const answer = await exe();
      const sent = await requests();
      const state = await saved();
      await open("en", true);
      await app();
      await back();
      await evaluate('(() => { const s = document.getElementById("settingsLangSelect"); s.value = "de"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()');
      await settle('document.documentElement.lang === "de"');
      await choose("cols", 3);
      return equal([answer, sent, state.fields.A02, state.matrixShapes?.views?.transpose?.numberLocales?.A02, await boxes("A")],
        [[["1", "4"], ["2", "5"]], [{ action: "transpose", a: [["1", "2"], ["4", "5"]] }],
          undefined, "en", [["1", "2", "3,125"], ["4", "5", "-"]]]);
    }],
    "shape-drafts": ["A product and its second unfinished operand survive other sizes, operations and reload", "en", async () => {
      await sized("mul", 2, 3, 4);
      const a = count(1, 2, 3), b = count(11, 3, 4);
      b[0][3] = "-";
      b[2][2] = "sqrt(3)";
      await fill("A", a);
      await fill("B", b);
      await choose("action", "transpose");
      const carried = await boxes("A");
      await put({ A01: "91" });
      await choose("action", "det");
      await put({ A00: "19" });
      const state = await saved();
      await open("en", true);
      await app();
      await back();
      const square = await boxes("A");
      await choose("action", "mul");
      return equal([carried, state.operandDrafts?.["rectangle:3x4"]?.fields?.B03, square, await boxes("A"), await boxes("B")],
        [a, "-", [["19", ""], ["", ""]], [["1", "91", "3"], ["4", "5", "6"]], b]);
    }],
    "square-from-sides": ["A square chosen by rows and columns remains the same operand for det and inverse", "en", async () => {
      await sized("transpose", 3, 3);
      const cells = [["1", "0", "0"], ["0", "2", "0"], ["0", "0", "3"]];
      await fill("A", cells);
      await choose("action", "det");
      const det = await boxes("A");
      await choose("action", "inverse");
      return equal([det, await boxes("A")], [cells, cells]);
    }],
    "reload-square-choice": ["A 4 × 4 square choice survives a rectangular project reload", "en", async () => {
      await start("det");
      await choose("size", 4);
      await put({ A33: "73" });
      await choose("action", "transpose");
      await choose("rows", 3);
      await choose("cols", 2);
      await fill("A", count(1, 3, 2));
      const state = await saved();
      await open("en", true);
      await app();
      await back();
      const rect = await boxes("A");
      await choose("action", "det");
      const square = await boxes("A");
      return equal([state.matrixShapes?.square, rect, square.length, square[3]?.[3]], ["4", count(1, 3, 2), 4, "73"]);
    }],
    "hidden-square-switch": ["A smaller square with hidden cells keeps its own size when another operation changes size", "en", async () => {
      await sized("transpose", 3, 3);
      const a = count(1, 3, 3);
      await fill("A", a);
      await choose("size", 2);
      await choose("action", "det");
      await choose("size", 4);
      await put({ A33: "19" });
      await choose("action", "transpose");
      const small = await boxes("A");
      await choose("size", 3);
      return equal([small, await boxes("A")], [[["1", "2"], ["4", "5"]], a]);
    }],
    "hidden-limit": ["Both 16 × 16 operands can shrink to one cell and return after reload", "en", async () => {
      await start("mul");
      await choose("size", 16);
      const a = count(1, 16, 16), b = count(257, 16, 16);
      await fill("A", a);
      await fill("B", b);
      await choose("size", 1);
      const state = await saved();
      const hidden = state.matrixShapes?.views?.mul?.fields ?? {};
      await open("en", true);
      await app();
      await back();
      await choose("size", 16);
      const first = await boxes("A"), second = await boxes("B");
      return equal([state.fields.A00, state.fields.B00, Object.keys(hidden).filter(k => /^[AB]\d/.test(k)).length,
        hidden.A15_15, hidden.B15_15, js(first) === js(a), js(second) === js(b)],
        ["1", "257", 510, "256", "512", true, true]);
    }],
    "hidden-example-guard": ["A hidden partial entry prevents an example from being mixed into the draft", "en", async () => {
      await start("transpose");
      await put({ A11: "-" });
      await choose("size", 1);
      const locked = await evaluate('document.querySelector("#sci-matrix-example").disabled');
      await choose("size", 2);
      return equal([locked, await boxes("A")], [true, [["", ""], ["", "-"]]]);
    }],
    "register-then-expression": ["A recalled rectangle accepts a new keypad fraction without changing its register", "en", async () => {
      await store("J", [["3", "4", "5"]]);
      await choose("action", "transpose");
      await register("recall", "J");
      await observeRequests();
      await click(id("A01"));
      await keys("ac fraction 1 down 2 exe");
      const active = await evaluate("document.activeElement.id");
      const result = await exe();
      const state = await saved();
      return equal([active, result, await requests(), state.bank?.mat?.J],
        ["sci-matrix-A02", [["3"], ["0.5"], ["5"]], [{ action: "transpose", a: [["3", "0.5", "5"]] }], [["3", "4", "5"]]]);
    }],
    "deck-first-grid": ["Four EXE presses fill A from HOME and select the start of B", "en", async () => {
      await keys("home comma 1 exe");
      const selected = () => evaluate('document.querySelector("[data-coefficient-active]")?.id');
      const first = await selected();
      await keys("2 exe 3 exe 4 exe");
      return equal([await legend(), first, await boxes("A"), await boxes("B"), await selected()],
        [["A · 2 × 2", "B · 2 × 2"], "sci-matrix-A01", [["1", "2"], ["3", "4"]], [["", ""], ["", ""]], "sci-matrix-B00"]);
    }],
    "deck-product": ["From HOME, DOWN and OK select multiplication before any numbers are entered", "en", async () => {
      await keys("home comma down ok 3");
      const op = await evaluate('document.querySelector("#sci-matrix-action")?.value');
      if (op !== "mul") return equal(op, "mul");
      await keys("1 exe 3 exe 2 exe 4 exe 2 exe 6 exe 4 exe 8");
      const entered = [await legend(), await boxes("A"), await boxes("B")];
      return equal([...entered, await exe()], [["A · 2 × 2", "B · 2 × 2"],
        [["1", "3"], ["2", "4"]], [["2", "6"], ["4", "8"]], [["14", "30"], ["20", "44"]]]);
    }],
    ...Object.fromEntries(["deck-register", "deck-register-phone"].map(name => [name, [
      "Store and recall Mat A from the keypad across a reload", "en", async () => {
        const reach = async selector => {
          for (let step = 0; step < 16; step++) {
            if (await evaluate("document.activeElement.matches(" + js(selector) + ")")) return true;
            await keys("down");
          }
          return false;
        };
        const summary = ".matrix-register summary";
        await keys("home comma 1 exe 3 exe 2 exe 4 exe");
        if (!await reach(summary)) return equal(await evaluate("document.activeElement.id"), summary);
        await keys("ok");
        if (!await reach('[data-matrix-bank="store"]')) return equal(await evaluate("document.activeElement.id"), "Save");
        // Digit, AC and DEL over Save must not edit a hidden or unselected coefficient.
        await keys("9 delete ac ok");
        await settle('document.querySelector(".matrix-status")?.textContent.includes("Mat A")');
        const stored = await saved();
        await keys("back");
        const closed = await evaluate('!document.querySelector(".matrix-register")?.open && document.activeElement.matches(".matrix-register summary")');
        await open("en", true);
        await keys("home comma down ok 5 ac 9");
        if ((await boxes("A"))[0]?.[0] !== "9") return equal(await boxes("A"), "edited first cell");
        if (!await reach(summary)) return equal(await evaluate("document.activeElement.id"), summary);
        await keys("ok");
        if (!await reach('[data-matrix-bank="recall"]')) return equal(await evaluate("document.activeElement.id"), "Recall");
        await keys("ok");
        await settle('document.querySelector(".matrix-status")?.textContent.includes("Mat A")');
        const restored = await boxes("A");
        await keys("back exe");
        await settle('document.querySelector("#card-scientific").dataset.lcdTab === "result"');
        const grid = [["1", "3"], ["2", "4"]];
        return equal([stored.bank?.mat?.A, stored.fields.B00, closed, restored, await onResult(),
          await evaluate('document.querySelector("#sciLcdViewport .matrix-answer")?.textContent.trim().slice(0,2).replace("−","-")')],
          [grid, "", true, grid, true, "-2"]);
      },
    ]])),
    "transpose-3x2": ["The guide's 3 × 2 matrix is transposed", "en", async () => {
      await sized("transpose", 3, 2);
      for (const [key, value] of Object.entries({ A00: 1, A01: 2, A10: 3, A11: 4, A20: 5, A21: 6 })) await type(key, value);
      return equal(await exe(), [["1", "3", "5"], ["2", "4", "6"]]);
    }],
    "transpose-keypad": ["Rows and columns can be chosen with the arrow keys and OK alone", "en", async () => {
      await start("transpose");
      await evaluate(`(document.querySelector("${id("size")}").focus(), 1)`);
      await keys("down ok down down exe down ok down down down exe");
      return equal(await legend(), ["A · 3 × 4"]);
    }],
    "transpose-thin": ["A row becomes a column, and Vct Ans keeps it", "en", async () => {
      await sized("transpose", 1, 4);
      await fill("A", [["2", "-3", "0.5", "7"]]);
      const saw = await exe();
      const { bank } = await saved();
      return equal([saw, bank?.mat?.Ans, bank?.vct?.Ans],
        [[["2"], ["-3"], ["0.5"], ["7"]], [["2"], ["-3"], ["0.5"], ["7"]], ["2", "-3", "0.5", "7"]]);
    }],
    "transpose-16x1": ["The limit of 16 rows works in both directions", "en", async () => {
      await sized("transpose", 16, 1);
      await fill("A", count(1, 16, 1));
      const wide = await exe();
      await back();
      await choose("cols", 16);
      await choose("rows", 1);
      await fill("A", count(1, 1, 16));
      return equal([wide, await exe()], [count(1, 1, 16), count(1, 16, 1)]);
    }],
    "transpose-complex": ["Transpose swaps complex cells and does not conjugate them", "en", async () => {
      await sized("transpose", 2, 1);
      await choose("matrixMode", "complex");
      await fill("A", [["1+2i"], ["-i"]]);
      return equal(await exe(), [["1+2i", "-i"]]);
    }],
    "multiply-2x3-3x2": ["2 × 3 times 3 × 2, both typed with the keys", "en", async () => {
      await sized("mul", 2, 3, 2);
      let n = 1;
      for (const name of ["A", "B"]) for (let r = 0; r < (name === "A" ? 2 : 3); r++)
        for (let c = 0; c < (name === "A" ? 3 : 2); c++) await type(name + r + c, n++);
      return equal([await legend(), await exe()], [["A · 2 × 3", "B · 3 × 2"], [["58", "64"], ["139", "154"]]]);
    }],
    "multiply-thin": ["1 × 3 times 3 × 1 is one number, and the other way round 3 × 3", "en", async () => {
      await sized("mul", 1, 3, 1);
      await fill("A", [["1", "2", "3"]]);
      await fill("B", [["4"], ["5"], ["6"]]);
      const inner = await exe();
      await sized("mul", 3, 1, 3);
      await fill("A", [["1"], ["2"], ["3"]]);
      await fill("B", [["4", "5", "6"]]);
      return equal([inner, await exe()], [[["32"]], [["4", "5", "6"], ["8", "10", "12"], ["12", "15", "18"]]]);
    }],
    "multiply-rows-linked": ["The rows of B always equal the columns of A", "en", async () => {
      await sized("mul", 2, 5, 3);
      const wide = await legend();
      await choose("cols", 1);
      return equal([wide, await legend(), (await boxes("B")).length], [["A · 2 × 5", "B · 5 × 3"], ["A · 2 × 1", "B · 1 × 3"], 1]);
    }],
    "add-subtract-2x3": ["A + B and A − B of 2 × 3 matrices", "en", async () => {
      const out = [];
      for (const op of ["add", "sub"]) {
        await sized(op, 2, 3);
        await fill("A", count(1, 2, 3));
        await fill("B", [["10", "20", "30"], ["-1", "-2", "-3"]]);
        out.push(await exe());
      }
      return equal(out, [[["11", "22", "33"], ["3", "3", "3"]], [["-9", "-18", "-27"], ["5", "7", "9"]]]);
    }],
    "scale-abs": ["sA and |Aᵢⱼ| keep a 2 × 1 and a 1 × 3 shape", "en", async () => {
      await sized("scale", 2, 1);
      await fill("A", [["1.5"], ["-4"]]);
      await put({ scalar: "-2" });
      const scaled = await exe();
      await sized("abs", 1, 3);
      await choose("matrixMode", "complex");
      await fill("A", [["3+4i", "-7", "5-12i"]]);
      return equal([scaled, await exe()], [[["-3"], ["8"]], [["5", "7", "13"]]]);
    }],
    "row-operations": ["Row operations reach the third row of a 3 × 2 matrix, and refuse a fourth", "en", async () => {
      const out = [];
      for (const [op, values] of [["rowSwap", { rowA: "1", rowB: "3" }], ["rowScale", { rowA: "3", scalar: "2" }], ["rowAdd", { rowA: "3", rowB: "1", scalar: "-5" }]]) {
        await sized(op, 3, 2);
        await fill("A", count(1, 3, 2));
        await put(values);
        out.push(await exe());
      }
      await back();
      await put({ rowA: "4" });
      const none = await exe();
      return equal([out, none, (await alert()) !== ""], [[[["5", "6"], ["3", "4"], ["1", "2"]], [["1", "2"], ["3", "4"], ["10", "12"]], [["1", "2"], ["3", "4"], ["0", "-4"]]], [], true]);
    }],
    "augment-2x1-2x3": ["[A | B] joins 2 × 1 and 2 × 3", "en", async () => {
      await sized("augment", 2, 1, 3);
      await fill("A", [["9"], ["8"]]);
      await fill("B", count(1, 2, 3));
      return equal(await exe(), [["9", "1", "2", "3"], ["8", "4", "5", "6"]]);
    }],
    "augment-limit": ["[A | B] offers no size beyond 16 columns in total", "en", async () => {
      await sized("augment", 1, 6, 10);
      const offered = key => evaluate(`[...document.querySelectorAll("${id(key)} option")].filter(o => !o.disabled && o.value).length`);
      return equal([await legend(), await offered("cols"), await offered("colsB")], [["A · 1 × 6", "B · 1 × 10"], 6, 10]);
    }],
    "largest-size": ["No menu offers more than 16, and nothing larger is accepted", "en", async () => {
      await start("transpose");
      const top = await evaluate(`["rows", "cols", "size"].map(k => Math.max(...[...(document.querySelector("#sci-matrix-" + k)?.options ?? [])].map(o => Number(o.value))))`);
      return equal([top, await choose("rows", 17), await choose("cols", 999)], [[16, 16, 16], false, false]);
    }],
    "grow-keeps-numbers": ["Adding a column keeps typed numbers and waits for the new cells", "en", async () => {
      await start("transpose");
      await fill("A", [["1", "2"], ["3", "4"]]);
      await choose("cols", 3);
      const grown = await boxes("A");
      const early = await exe();
      await fill("A", [["1", "2", "5"], ["3", "4", "6"]]);
      return equal([grown, early, await exe()], [[["1", "2", ""], ["3", "4", ""]], [], [["1", "3"], ["2", "4"], ["5", "6"]]]);
    }],
    "shrink-and-grow": ["Numbers hidden by a smaller size return with the larger one, also after another operation", "en", async () => {
      const full = count(1, 3, 3), out = [];
      await sized("transpose", 3, 3);
      await fill("A", full);
      await choose("cols", 2);
      out.push(await boxes("A"));
      await choose("size", 1);
      await choose("action", "scale");
      await choose("action", "transpose");
      await choose("size", 3);
      return equal([out, await boxes("A"), await exe()], [[full.map(row => row.slice(0, 2))], full, [["1", "4", "7"], ["2", "5", "8"], ["3", "6", "9"]]]);
    }],
    "hidden-numbers-end": ["Numbers hidden before a recall never appear beside the recalled ones", "en", async () => {
      await store("P", [["7", "8"]]);
      await sized("transpose", 2, 3);
      await fill("A", count(1, 2, 3));
      await choose("cols", 2);
      await register("recall", "P");
      await choose("rows", 2);
      await choose("cols", 3);
      return equal(await boxes("A"), [["7", "8", ""], ["", "", ""]]);
    }],
    "hidden-other-grid": ["A recall never brings hidden numbers of the other grid into the answer", "en", async () => {
      await store("P", count(1, 3, 3));
      await choose("action", "add");
      await choose("size", 3);
      await fill("A", count(11, 3, 3));
      await fill("B", count(21, 3, 3));
      await choose("size", 2);
      await register("recall", "P", "A");
      const seen = await boxes("B");
      return equal([seen, await exe()], [[["21", "22", ""], ["24", "25", ""], ["", "", ""]], []]);
    }],
    "hidden-comma": ["A number hidden before a language change comes back in the new language", "en", async () => {
      await sized("transpose", 1, 2);
      await fill("A", [["1.5", "2.5"]]);
      await choose("cols", 1);
      await evaluate(`(() => { const s = document.getElementById("settingsLangSelect"); s.value = "de"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()`);
      await settle('document.documentElement.lang === "de"');
      await settle(`document.querySelector("${id("A00")}")?.value === "1,5"`, 1500);
      await choose("cols", 2);
      return equal([await boxes("A"), (await exe()).map(row => row.map(v => v.replace(",", ".")))], [[["1,5", "2,5"]], [["1.5"], ["2.5"]]]);
    }],
    "operand-arrows": ["Up and Down cross unequal grids by one row, keeping the nearest column", "en", async () => {
      const saw = [], expected = [];
      const walk = async (from, direction, to) => {
        await click(id(from));
        await keys(direction);
        saw.push(await evaluate("document.activeElement.id"));
        expected.push("sci-matrix-" + to);
      };
      for (const op of ["mul", "augment"]) {
        await sized(op, 2, 2, 3);
        await walk("B00", "up", "A10");
        await walk("B01", "up", "A11");
        await walk("B02", "up", "A11");
        await walk("A11", "down", "B01");
        await choose("cols", 3);
        await choose("colsB", 1);
        await walk("A10", "down", "B00");
        await walk("A12", "down", "B00");
        await walk("B00", "up", "A10");
        await walk("B10", "up", "B00");
      }
      return equal(saw, expected);
    }],
    "key-is-visible": ["The cell that takes the next key is scrolled into view", "en", async () => {
      await sized("mul", 2, 3, 2);
      await fill("A", count(1, 2, 3));
      await fill("B", count(1, 3, 2));
      await choose("colsB", 3);
      await keys("5");
      return equal(await evaluate(`(() => {
        const cell = document.querySelector("${id("B02")}"), at = cell.getBoundingClientRect(), frame = cell.closest(".lcd-content").getBoundingClientRect();
        return [cell.value, at.top >= frame.top - 1 && at.bottom <= frame.bottom + 1 && at.left >= frame.left - 1 && at.right <= frame.right + 1];
      })()`), ["5", true]);
    }],
    "key-after-size": ["After a size is chosen, the next key goes to the first empty cell", "en", async () => {
      await start("transpose");
      for (const [key, value] of Object.entries({ A00: 1, A01: 2, A10: 3, A11: 4 })) await type(key, value);
      await choose("cols", 3);
      await keys("5");
      return equal(await boxes("A"), [["1", "2", "5"], ["3", "4", ""]]);
    }],
    "typed-identity": ["A typed identity is kept like any other numbers, also after reopening", "en", async () => {
      await start("transpose");
      await fill("A", [["1", "0"], ["0", "1"]]);
      await saved();
      await open("en", true);
      await app();
      await back();
      await choose("cols", 3);
      return equal(await boxes("A"), [["1", "0", ""], ["0", "1", ""]]);
    }],
    "example-reopened": ["A loaded example persists but cannot silently fill new cells", "en", async () => {
      await start("transpose");
      await choose("cols", 3);
      await click(id("example"));
      await saved();
      await open("en", true);
      await app();
      await back();
      await choose("rows", 3);
      return equal(await boxes("A"), [["1", "0", "0"], ["0", "1", "0"], ["", "", ""]]);
    }],
    "empty-cell": ["EXE goes to an empty cell, and saving a grid with one says why it can't", "en", async () => {
      await sized("transpose", 1, 2);
      await fill("A", [["1", ""]]);
      const none = await exe();
      const at = await evaluate("document.activeElement.id");
      await register("store", "P");
      return equal([none, at, await alert()], [[], "sci-matrix-A01", "A[1,2] · " + words("en", "sci.rowError", {})]);
    }],
    "square-shortcut": ["The square menu leaves both grids blank until Load example is chosen", "en", async () => {
      await start("add");
      await choose("size", 3);
      const blanks = [await boxes("A"), await boxes("B")].flat(2);
      if (blanks.length !== 18 || blanks.some(Boolean)) return equal(blanks, Array(18).fill(""));
      await click(id("example"));
      const eye = [["1", "0", "0"], ["0", "1", "0"], ["0", "0", "1"]];
      return equal([await boxes("A"), await boxes("B"), await exe()], [eye, eye, [["2", "0", "0"], ["0", "2", "0"], ["0", "0", "2"]]]);
    }],
    "square-only": ["det, inverse, powers, identity and eigenvalues still take squares only", "en", async () => {
      const menus = [];
      for (const op of SQUARE_ONLY) {
        await start(op);
        menus.push([await has("rows"), await has("cols"), (await boxes("A")).map(row => row.length)]);
      }
      await start("det");
      await fill("A", [["1", "2"], ["3", "4"]]);
      await exe();
      const text = await evaluate(`document.querySelector("${LCD}.matrix-answer").textContent.replace("−", "-").trim().slice(0, 2)`);
      return equal([menus, text], [SQUARE_ONLY.map(() => [false, false, [2, 2]]), "-2"]);
    }],
    "square-after-rectangle": ["A square-only operation opened after a 3 × 2 one is square, and coming back finds the 3 × 2 numbers", "en", async () => {
      await sized("transpose", 3, 2);
      await fill("A", count(1, 3, 2));
      await choose("action", "det");
      const square = (await boxes("A")).map(row => row.length);
      const size = await evaluate(`document.querySelector("${id("size")}").value`);
      await choose("action", "transpose");
      return equal([square, size, await boxes("A")], [[2, 2], "2", count(1, 3, 2)]);
    }],
    "example-follows-size": ["An untouched operation opens at the square chosen elsewhere, as before", "en", async () => {
      await start("add");
      await choose("action", "det");
      await choose("size", 3);
      await choose("action", "add");
      return equal([await legend(), (await boxes("B")).length], [["A · 3 × 3", "B · 3 × 3"], 3]);
    }],
    "square-after-reopen": ["Opening a rectangular answer leaves det at the size chosen for it", "en", async () => {
      await sized("transpose", 3, 2);
      await fill("A", count(1, 3, 2));
      await exe();
      await back();
      await choose("action", "det");
      await choose("size", 4);
      await settle('document.querySelector("#historyList .history-item")?.textContent.includes("3 × 2")');
      await evaluate('(document.querySelector("#historyList .hcard-replay-btn").click(), 1)');
      await settle(`!!document.querySelector("${LCD}.sci-saved-answer")`);
      await back();
      await choose("action", "det");
      return equal((await boxes("A")).length, 4);
    }],
    "square-size-kept": ["det and vectors keep their size and numbers after a visit to A + B and Aᵀ", "en", async () => {
      await start("det");
      await choose("size", 3);
      await fill("A", [["2", "0", "0"], ["0", "3", "0"], ["1", "1", "4"]]);
      for (const op of ["add", "transpose", "det"]) await choose("action", op);
      const kept = await boxes("A");
      await exe();
      const text = await evaluate(`document.querySelector("${LCD}.matrix-answer").textContent.trim().slice(0, 2)`);
      return equal([kept, text], [[["2", "0", "0"], ["0", "3", "0"], ["1", "1", "4"]], "24"]);
    }],
    "recall-stays": ["Recalling a 3 × 2 register keeps the chosen operation", "en", async () => {
      await store("P", count(1, 3, 2));
      await choose("action", "transpose");
      await register("recall", "P");
      const op = await evaluate(`document.querySelector("${id("action")}").value`);
      return equal([op, await boxes("A"), await exe()], ["transpose", count(1, 3, 2), [["1", "3", "5"], ["2", "4", "6"]]]);
    }],
    "recall-det-rref": ["In a square-only operation a 3 × 2 register still opens RREF", "en", async () => {
      await store("P", count(1, 3, 2));
      await choose("action", "det");
      await register("recall", "P");
      return equal([await evaluate(`document.querySelector("${id("action")}").value`), await boxes("A")], ["rref", count(1, 3, 2)]);
    }],
    "recall-product": ["Two registers, 2 × 3 and 3 × 4, are recalled in either order and multiplied", "en", async () => {
      await store("P", count(1, 2, 3));
      await store("Q", count(1, 3, 4));
      const out = [];
      for (const order of [["P", "Q"], ["Q", "P"]]) {
        await choose("action", "mul");
        for (const name of order) await register("recall", name, name === "P" ? "A" : "B");
        out.push(await exe());
        await open("en", true);
        await app();
        await back();
        await choose("action", "scale");
      }
      const product = [["38", "44", "50", "56"], ["83", "98", "113", "128"]];
      return equal(out, [product, product]);
    }],
    "recall-refused": ["A register that would drop typed numbers is refused, and nothing changes", "en", async () => {
      await store("P", [["7", "8", "9"]]);
      await choose("action", "add");
      await choose("rows", 2);
      await choose("cols", 3);
      await fill("A", count(1, 2, 3));
      await fill("B", count(11, 2, 3));
      await register("recall", "P", "B");
      const message = await alert();
      const same = [await boxes("A"), await boxes("B"), await legend()];
      const ok = message.includes("Mat P") && message.includes("1 × 3") && message.includes("2 × 3") && !message.includes("{{");
      return { ...equal([ok, same], [true, [count(1, 2, 3), count(11, 2, 3), ["A · 2 × 3", "B · 2 × 3"]]]), message };
    }],
    "recall-too-wide": ["[A | B] refuses a register that would pass 16 columns", "en", async () => {
      await store("P", count(1, 2, 12));
      await choose("action", "augment");
      await choose("rows", 2);
      await choose("cols", 5);
      await fill("A", count(1, 2, 5));
      await register("recall", "P", "B");
      const message = await alert();
      return { ...equal([message.includes("Mat P") && message.includes("16"), await boxes("A")], [true, count(1, 2, 5)]), message };
    }],
    "recall-square": ["Square registers work as before in A + B, whichever grid comes first", "en", async () => {
      await store("P", [["17", "0", "0"], ["0", "17", "0"], ["1", "2", "3"]]);
      await choose("action", "add");
      await register("recall", "P", "B");
      const blank = Array.from({ length: 3 }, () => ["", "", ""]);
      const P = [["17", "0", "0"], ["0", "17", "0"], ["1", "2", "3"]], eye = [["1", "0", "0"], ["0", "1", "0"], ["0", "0", "1"]];
      const first = [await boxes("B"), await boxes("A")];
      await fill("A", eye);
      const sum = await exe("ok");
      await back();
      await choose("action", "sub");
      await register("recall", "P", "A");
      await fill("B", eye);
      return equal([first, sum, await boxes("A"), await boxes("B"), await exe()],
        [[P, blank], [["18", "0", "0"], ["0", "18", "0"], ["1", "2", "4"]], P, eye, [["16", "0", "0"], ["0", "16", "0"], ["1", "2", "2"]]]);
    }],
    "store-rectangle": ["B of a 3 × 1 shape is saved and comes back", "en", async () => {
      await sized("mul", 2, 3, 1);
      await fill("B", [["4"], ["5"], ["6"]]);
      await register("store", "R", "B");
      const { bank } = await saved();
      return equal(bank?.mat?.R, [["4"], ["5"], ["6"]]);
    }],
    "reload": ["Sizes, numbers and the answer survive reopening the page", "en", async () => {
      await sized("mul", 1, 3, 2);
      await fill("A", [["1", "2", "3"]]);
      await fill("B", count(1, 3, 2));
      const first = await exe();
      await saved();
      await open("en", true);
      await app();
      await settle(`!!document.querySelector("${LCD}.matrix-answer")`);
      const again = await answer();
      await back();
      return equal([first, again, await boxes("A"), await boxes("B")], [[["22", "28"]], [["22", "28"]], [["1", "2", "3"]], count(1, 3, 2)]);
    }],
    "old-session": ["A session saved by an earlier version opens with its square matrices and registers", "en", async () => {
      await start("add");
      const fields = Object.fromEntries(["A", "B"].flatMap((name, i) => count(1 + 10 * i, 3, 3).flatMap((row, r) => row.map((v, c) => [name + r + c, v]))));
      const form = { op: "add", size: "3", fields: { ...fields, matrixMode: "real" }, bank: { mat: { P: [["5", "6"], ["7", "8"]] } } };
      await plant(form);
      const before = [await boxes("A"), await boxes("B")];
      const sum = await exe();
      await back();
      await choose("action", "transpose");
      await register("recall", "P");
      return equal([before, sum, await exe()], [[count(1, 3, 3), count(11, 3, 3)],
        [["12", "14", "16"], ["18", "20", "22"], ["24", "26", "28"]], [["5", "7"], ["6", "8"]]]);
    }],
    "old-example": ["An earlier unmarked identity may be typed and must survive a conflicting recall", "en", async () => {
      await store("P", [["7", "8", "9"]]);
      const { bank } = await saved();
      await plant({ op: "add", size: "2", fields: { A00: "1", A01: "0", A10: "0", A11: "1", B00: "1", B01: "0", B10: "0", B11: "1", matrixMode: "real" }, bank });
      await register("recall", "P");
      const eye = [["1", "0"], ["0", "1"]];
      return equal([await boxes("A"), await boxes("B"), (await alert()).includes("Mat P")], [eye, eye, true]);
    }],
    "old-widest-augment": ["A 16 × 16 [A | B] of an earlier version can be made smaller in its own menus", "en", async () => {
      await start("augment");
      const fields = Object.fromEntries(["A", "B"].flatMap(name => count(1, 16, 16).flatMap((row, r) => row.map((v, c) => [cell(name, r, c), v]))));
      await plant({ op: "augment", size: "16", fields: { ...fields, matrixMode: "real" } });
      const first = await choose("cols", 1);
      // One column plus 16 is still too wide to calculate. The draft
      // must save the first edit, including every cell that it hides.
      const halfway = await saved();
      const next = [await choose("colsB", 15), await choose("rows", 1)];
      return equal([first, halfway.fields.cols, halfway.fields.colsB, halfway.matrixShapes?.views?.augment?.fields.A15_15, next, await exe()],
        [true, "1", "16", "256", [true, true], [["1", ...count(1, 1, 15)[0]]]]);
    }],
    "old-wide-augment": ["A 9 × 9 [A | B] saved by an earlier version shows every number and is refused until it fits", "en", async () => {
      await start("augment");
      const [left, right] = [count(1, 9, 9), count(101, 9, 9)];
      const fields = Object.fromEntries([["A", left], ["B", right]].flatMap(([name, rows]) => rows.flatMap((row, r) => row.map((v, c) => [cell(name, r, c), v]))));
      await plant({ op: "augment", size: "9", fields: { ...fields, matrixMode: "real" } });
      const before = [await boxes("A"), await boxes("B")];
      const none = await exe();
      const refused = (await alert()) !== "";
      await choose("colsB", 7);
      return equal([before, none, refused, await exe()], [[left, right], [], true, left.map((row, r) => [...row, ...right[r].slice(0, 7)])]);
    }],
    "damaged-session": ["Impossible saved sizes follow the saved numbers, and a missing number stays empty", "en", async () => {
      await start("transpose");
      await plant({ op: "transpose", size: "2", fields: { A00: "1", A01: "2", A10: "3", A11: "4", rows: "99", cols: "0", matrixMode: "real" } });
      const square = [await boxes("A"), await exe()];
      await back();
      await plant({ op: "mul", size: "", fields: { A00: "1", A01: "2", A02: "3", B00: "4", B01: "5", B10: "6", B20: "8", B21: "9", rows: "1", cols: "3", matrixMode: "real" } });
      return equal([square, await boxes("A"), await boxes("B"), await exe()],
        [[[["1", "2"], ["3", "4"]], [["1", "3"], ["2", "4"]]], [["1", "2", "3"]], [["4", "5"], ["6", ""], ["8", "9"]], []]);
    }],
    "history": ["History names the size, brings back the answer and the numbers", "en", async () => {
      await sized("transpose", 3, 2);
      await fill("A", count(1, 3, 2));
      await exe();
      await back();
      await sized("transpose", 1, 1);
      await fill("A", [["99"]]);
      await settle('document.querySelector("#historyList .history-item")?.textContent.includes("3 × 2")');
      const title = await evaluate('document.querySelector("#historyList .history-item")?.textContent.includes("Aᵀ · A 3 × 2") ?? false');
      await evaluate('(document.querySelector("#historyList .hcard-replay-btn").click(), 1)');
      await settle(`!!document.querySelector("${LCD}.sci-saved-answer")`);
      const text = await evaluate(`document.querySelector("${LCD}.sci-saved-answer")?.textContent ?? ""`);
      await back();
      const numbers = await boxes("A");
      // Numbers hidden before this answer was opened don't belong to it.
      await sized("transpose", 3, 3);
      await fill("A", count(11, 3, 3));
      await choose("cols", 2);
      await evaluate('(document.querySelector("#historyList .hcard-replay-btn").click(), 1)');
      await settle(`!!document.querySelector("${LCD}.sci-saved-answer")`);
      await back();
      await choose("cols", 3);
      return equal([title, text.includes("[1, 3, 5] [2, 4, 6]"), numbers, await boxes("A")],
        [true, true, count(1, 3, 2), [["1", "2", ""], ["3", "4", ""], ["5", "6", ""]]]);
    }],
    "comma-decimals": ["Decimal commas work in every cell of a 1 × 3 matrix in German", "de", async () => {
      await sized("transpose", 1, 3);
      await fill("A", [["1,5", "-2,25", "3"]]);
      return equal((await exe()).map(row => row.map(v => v.replace(",", "."))), [["1.5"], ["-2.25"], ["3"]]);
    }],
    "language-change": ["A language change keeps the shape and translates the menus", "en", async () => {
      await sized("mul", 2, 3, 1);
      await fill("A", [["1.5", "2", "3"], ["4", "5", "6"]]);
      const names = () => evaluate(`[...document.querySelectorAll("${LCD}.matrix-shape label")].map(l => l.querySelector("span").textContent)`);
      const first = await names();
      await evaluate(`(() => { const s = document.getElementById("settingsLangSelect"); s.value = "fr"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()`);
      await settle('document.documentElement.lang === "fr"');
      await settle(`document.querySelector("${id("A00")}")?.value === "1,5"`, 1500);
      return equal([first, await names(), await legend(), (await boxes("A"))[0]],
        [["A · Rows", "A · Columns", "B · Columns"], ["A · Lignes", "A · Colonnes", "B · Colonnes"], ["A · 2 × 3", "B · 3 × 1"], ["1,5", "2", "3"]]);
    }],
  };
  // Typed numbers without an answer, and an older answer opened over them.
  const rows = 'document.querySelectorAll("#historyList .history-item").length';
  const solve = async (op, A) => {
    const before = await evaluate(rows);
    await sized(op, A.length, A[0].length);
    await fill("A", A);
    await exe();
    await settle(rows + " > " + before);
    await back();
  };
  // Select a particular answer by its displayed values, independent of row order.
  const history = async text => {
    const row = `[...document.querySelectorAll("#historyList .history-item")].find(e => e.textContent.includes(${js(text)}))`;
    await settle("!!" + row);
    await evaluate(`(document.querySelectorAll(".sci-saved-answer").forEach(e => { e.dataset.seen = "1"; }), ${row}.querySelector(".hcard-replay-btn").click(), 1)`);
    await settle(`!!document.querySelector("${LCD}.sci-saved-answer:not([data-seen])")`);
    await back();
  };
  const waiting = () => evaluate(`(b => b && !b.hidden ? b.textContent : "")(document.querySelector("#sci-matrix-kept"))`);
  const resume = async () => { if (await waiting()) await click("#sci-matrix-kept"); };
  const old = count(1, 3, 2), typed = count(11, 3, 2);
  Object.assign(cases, {
    "draft-same-size": ["Opening an answer of the same size keeps the numbers typed over it, and nothing is asked", "en", async () => {
      await solve("transpose", old);
      await fill("A", typed);
      await history("3 × 2");
      const opened = [await boxes("A"), await waiting()];
      await resume();
      const again = [await boxes("A"), await waiting()];
      const answer = await exe();
      return equal([opened, again, answer], [[old, "Keep editing · Aᵀ 3 × 2"], [typed, ""], [["11", "13", "15"], ["12", "14", "16"]]]);
    }],
    "draft-other-size": ["Numbers typed at another size come back at that size", "en", async () => {
      await solve("transpose", old);
      await sized("transpose", 2, 4);
      await fill("A", count(21, 2, 4));
      await history("3 × 2");
      const opened = await boxes("A");
      await resume();
      return equal([opened, await boxes("A"), await legend()], [old, count(21, 2, 4), ["A · 2 × 4"]]);
    }],
    "draft-half-filled": ["A half-filled grid comes back with its gaps", "en", async () => {
      await solve("transpose", old);
      const half = [["9", ""], ["", "8"], ["", ""]];
      await fill("A", half);
      await history("3 × 2");
      await resume();
      return equal(await boxes("A"), half);
    }],
    "draft-two-answers": ["Two answers opened in turn keep the same draft, and a changed answer waits behind it", "en", async () => {
      await solve("transpose", count(31, 3, 2));
      await solve("transpose", old);
      await fill("A", typed);
      await history("[1, 3, 5]");
      await history("[31, 33, 35]");
      const second = await boxes("A");
      await resume();
      const first = await boxes("A");
      await history("[1, 3, 5]");
      await type("A00", 77);
      await history("[31, 33, 35]");
      const seen = [];
      for (let i = 0; i < 3; i++) { await resume(); seen.push((await boxes("A"))[0][0]); }
      return equal([second, first, seen], [count(31, 3, 2), typed, ["77", "11", "77"]]);
    }],
    "draft-reload": ["The draft still waits after the page is opened again, also when History comes first", "en", async () => {
      await solve("transpose", old);
      await fill("A", typed);
      await saved();
      await open("en", true);
      await history("3 × 2");
      const opened = await boxes("A");
      await saved();
      await open("en", true);
      await app();
      await back();
      await resume();
      return equal([opened, await boxes("A")], [old, typed]);
    }],
    "draft-operation": ["A draft of another operation is offered too, and choosing that operation takes it back", "en", async () => {
      await solve("transpose", old);
      await sized("mul", 1, 2, 1);
      await fill("A", [["3", "4"]]);
      await fill("B", [["5"], ["6"]]);
      await history("3 × 2");
      const offer = await waiting();
      await choose("action", "mul");
      const back1 = [await boxes("A"), await boxes("B"), await waiting()];
      await history("3 × 2");
      await resume();
      return equal([offer, back1, await boxes("B"), await waiting(), await exe()],
        ["Keep editing · A × B 1 × 2, 2 × 1", [[["3", "4"]], [["5"], ["6"]], ""], [["5"], ["6"]], "", [["39"]]]);
    }],
    "draft-hidden-operation": ["A draft left in the operation that the answer opens is kept as well", "en", async () => {
      await solve("transpose", old);
      await fill("A", typed);
      await choose("action", "det");
      await history("3 × 2");
      const opened = await boxes("A");
      await resume();
      return equal([opened, await boxes("A")], [old, typed]);
    }],
    ...Object.fromEntries([["det", "A00"], ["norm", "u00"], ["rref", "A00"]].map(([op, first]) =>
      ["draft-" + op, [op + " keeps its draft too", "en", async () => {
        const value = () => evaluate(`document.querySelector("${id(first)}").value`);
        await start(op);
        if (op !== "rref") await click(id("example"));
        await put({ [first]: "3" });
        await exe("ok");
        await back();
        await put({ [first]: "7" });
        await history("");
        const opened = await value();
        await resume();
        return equal([opened, await value()], ["3", "7"]);
      }]])),
    "draft-none": ["Nothing waits when the numbers have their answer or were never typed", "en", async () => {
      await solve("transpose", old);
      await history("3 × 2");
      const solved = await waiting();
      await choose("action", "scale");
      await choose("cols", 4);
      await history("3 × 2");
      return equal([await boxes("A"), solved, await waiting()], [old, "", ""]);
    }],
    "draft-language": ["The button changes its language with the app", "en", async () => {
      await solve("transpose", old);
      await start("eigen");
      await put({ A00: "7" });
      await history("3 × 2");
      const text = lang => words(lang, "note.keepEditing", {}) + " · " + words(lang, "sci.eigen", {}) + " 2 × 2";
      const first = await waiting();
      await evaluate(`(() => { const s = document.getElementById("settingsLangSelect"); s.value = "fr"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()`);
      await settle('document.documentElement.lang === "fr"');
      await settle(`document.querySelector("#sci-matrix-kept")?.textContent === ${js(text("fr"))}`, 1500);
      return equal([first, await waiting()], [text("en"), text("fr")]);
    }],
    "draft-german": ["Decimal commas and the button text follow the language", "de", async () => {
      await solve("transpose", [["1", "2"]]);
      await fill("A", [["1,5", "2,5"]]);
      await history("1 × 2");
      const offer = await waiting();
      await resume();
      return equal([offer, await boxes("A"), (await exe()).map(row => row.map(v => v.replace(",", ".")))],
        ["Weiter bearbeiten · Aᵀ 1 × 2", [["1,5", "2,5"]], [["1.5"], ["2.5"]]]);
    }],
  });
  const storedEdits = async () => {
    const state = await saved();
    return [state.fields.A00, ...(state.kept ?? []).map(p => p.fields.A00)];
  };
  const retryFull = async (recalculate = false) => {
    await evaluate('(document.querySelector("#historyList .history-item").querySelectorAll(".hcard-replay-btn")[' + Number(recalculate) + '].click(), 1)');
    await settle('!!document.querySelector("#sci-matrix-full:not(:empty)")');
  };
  Object.assign(cases, {
    "draft-deck": ["Keypad entry, History, BACK, confirming discard and Keep editing all stay on the Matrix screen", "en", async () => {
      await keys("home comma");
      await click(id("action"));
      await keys("7");
      await click(id("A00"));
      await keys("1 exe 2 exe 3 exe 4 exe");
      if (!await settle(rows + " === 1")) return equal([await boxes("A"), await alert()], "one answer");
      await back();
      await type("A00", "9");
      if (!await evaluate('!!document.querySelector("#historyList .hcard-replay-btn")?.getClientRects().length'))
        await click("#historyDockToggleBtn");
      await click("#historyList .hcard-replay-btn");
      await settle('!!document.querySelector("#sciLcdViewport .sci-saved-answer")');
      await back();
      const opened = await boxes("A");
      await type("A00", "8");
      const focused = () => evaluate('document.activeElement.id');
      await click(id("drop"));
      const confirm = await focused();
      await keys("back");
      const afterCancel = [await focused(), await boxes("A")];
      await keys("ok right exe");
      const afterDrop = await boxes("A");
      await keys("up exe");
      return equal([opened, confirm, afterCancel, afterDrop, await boxes("A"), await waiting(), await evaluate(rows)],
        [[["1", "2"], ["3", "4"]], "sci-matrix-drop-no", ["sci-matrix-drop", [["8", "2"], ["3", "4"]]],
          [["", ""], ["", ""]], [["9", "2"], ["3", "4"]], "", 1]);
    }],
    ...Object.fromEntries(["de", "ar"].map(lang => ["draft-phone-" + lang, [
      "Touch controls fit on the calculator while editing and confirming discard", lang, async () => {
        await solve("transpose", old);
        await fill("A", typed);
        const before = await boxes("A");
        await history("");
        await type("A00", 9);
        const fits = () => evaluate('(() => { const group = document.querySelector(".matrix-waiting"); ' +
          'const screen = document.getElementById("sciLcdViewport").getBoundingClientRect(); ' +
          'return group.scrollWidth <= group.clientWidth + 1 && [...group.querySelectorAll("button:not([hidden])")].every(button => {' +
          'const b = button.getBoundingClientRect(); return b.height > 0 && b.left >= screen.left && b.right <= screen.right; }); })()');
        const offer = await fits();
        await click(id("drop"));
        const confirmation = await fits();
        await click(id("drop-no"));
        await resume();
        return equal([offer, confirmation, await boxes("A")], [true, true, before]);
      },
    ]])),
    "draft-hidden-reload": ["A draft left in another operation survives a reload before History opens that operation", "en", async () => {
      await solve("transpose", old);
      await fill("A", typed);
      await choose("action", "det");
      await saved();
      await open("en", true);
      await app();
      await back();
      await history("3 × 2");
      const opened = await boxes("A");
      await resume();
      return equal([opened, await boxes("A")], [old, typed]);
    }],
    "draft-power-reload": ["A saved square answer cannot overwrite an unfinished exponent left behind another operation", "en", async () => {
      await start("pow");
      await click(id("example"));
      await put({ A00: "3" });
      await exe("ok");
      await back();
      await put({ A00: "7", exponent: "-" });
      await choose("action", "norm");
      await saved();
      await open("en", true);
      await app();
      await back();
      await history("");
      await resume();
      return equal(await evaluate('["A00","exponent"].map(k=>document.querySelector("#sci-matrix-"+k)?.value)'), ["7", "-"]);
    }],
    "draft-rref-switch": ["Switching operations and reloading keeps the unfinished RREF paste and chosen syntax", "en", async () => {
      await start("rref");
      await click(id("paste"));
      await choose("rowSyntax", "comma");
      await put({ rowText: "1,5 2;3 -" });
      await choose("action", "det");
      await saved();
      await open("en", true);
      await app();
      await back();
      await choose("action", "rref");
      return equal(await evaluate('["rowText","rowSyntax"].map(k=>document.querySelector("#sci-matrix-"+k)?.value)'),
        ["1,5 2;3 -", "comma"]);
    }],
    "draft-sixth": ["Five waiting drafts cannot displace a sixth from another app. Switching and confirmed discard free a place", "en", async () => {
      await solve("transpose", [["1", "2"]]);
      for (let n = 11; n <= 15; n++) {
        await put({ A00: String(n) });
        await history("1 × 2");
      }
      await put({ A00: "16" });
      await keys("home 2");
      await retryFull();
      const held = await storedEdits();
      const warning = await evaluate('document.querySelector("#sci-matrix-full")?.textContent');
      await choose("action", "inverse");
      const refusedFresh = await evaluate('document.querySelector("#sci-matrix-action")?.value');
      await keys("home 2");
      await retryFull(true);
      await saved();
      await open("en", true);
      await app();
      await back();
      const stillHere = await storedEdits();
      await resume();
      const rotated = await storedEdits();
      await choose("action", "det");
      const refused = await evaluate('[document.querySelector("#sci-matrix-action")?.value, !!document.querySelector("#sci-matrix-full:not(:empty)")]');
      await click(id("drop"));
      await click(id("drop-no"));
      const cancel = await storedEdits();
      await click(id("drop"));
      await click(id("drop-yes"));
      await resume();
      return equal([held, warning, refusedFresh, stillHere, rotated, refused, cancel, await storedEdits()], [
        ["16", "15", "14", "13", "12", "11"], words("en", "sci.draftsFull", {}),
        "transpose", ["16", "15", "14", "13", "12", "11"],
        ["15", "14", "13", "12", "11", "16"], ["transpose", true],
        ["15", "14", "13", "12", "11", "16"], ["14", "13", "12", "11", "16"],
      ]);
    }],
    "draft-cropped": ["A valid visible result cannot erase its unfinished third column on replay, reload or language change", "en", async () => {
      await solve("transpose", [["1", "2"]]);
      await choose("cols", 3);
      await put({ A02: "sqrt(", A00: "4.125" });
      await choose("cols", 2);
      await exe("ok");
      await back();
      await history("1 × 2");
      const state = await saved(), pending = state.kept?.[0];
      await open("en", true);
      await app();
      await back();
      await evaluate('(() => { const s = document.getElementById("settingsLangSelect"); s.value = "de"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()');
      await settle('document.documentElement.lang === "de"');
      await resume();
      await choose("cols", 3);
      return equal([pending?.matrixShapes?.views?.transpose?.fields?.A02, pending?.bank, await boxes("A")],
        ["sqrt(", undefined, [["4,125", "2", "sqrt("]]]);
    }],
    "draft-return-navigation": ["A resumed problem survives leaving its operation and reopening the calculator", "en", async () => {
      await solve("transpose", old);
      await put({ A00: "-", A01: "1/" });
      await history("3 × 2");
      await resume();
      await choose("action", "det");
      const savedBefore = await saved();
      await open("en", true);
      await app();
      await back();
      await choose("action", "transpose");
      return equal([savedBefore.kept?.[0].fields.A00, (await boxes("A"))[0], await waiting()], ["-", ["-", "1/"], ""]);
    }],
    "draft-rref-paste": ["An unfinished RREF paste stays editable, including its row syntax", "en", async () => {
      await solve("transpose", old);
      await start("rref");
      await click(id("paste"));
      await choose("rowSyntax", "comma");
      await put({ rowText: "1,5 2;3 -" });
      await history("3 × 2");
      await resume();
      return equal(await evaluate('["rowText","rowSyntax"].map(k=>document.querySelector("#sci-matrix-"+k)?.value)'),
        ["1,5 2;3 -", "comma"]);
    }],
    "draft-bank": ["Going back to a draft does not roll back a register saved after opening History", "en", async () => {
      await solve("transpose", old);
      await fill("A", typed);
      await history("3 × 2");
      await register("store", "J");
      await resume();
      const state = await saved();
      return equal([await boxes("A"), state.bank?.mat?.J, state.kept], [typed, old, undefined]);
    }],
  });
  for (const lang of ["ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"])
    cases["refusals-" + lang] = ["Both refusals are complete sentences in " + lang, lang, async () => {
      await store("P", count(1, 2, 12));
      await choose("action", "augment");
      await choose("cols", 5);
      await fill("A", count(1, 2, 5));
      await register("recall", "P", "B");
      const wide = await alert();
      await choose("action", "add");
      await choose("rows", 3);
      await choose("cols", 2);
      await fill("A", count(1, 3, 2));
      await register("recall", "P", "B");
      const shape = await alert();
      const fits = await evaluate(`(n => n.scrollWidth <= n.clientWidth + 1)(document.querySelector("${LCD}.lcd-content") ?? document.querySelector("${LCD}"))`);
      return equal([wide, shape, fits], [words(lang, "sci.registerWide", { register: "Mat P" }),
        words(lang, "sci.registerShape", { register: "Mat P", size: "2 × 12", grid: "B", needed: "3 × 2" }), true]);
    }];
  return Object.entries(cases).map(([key, [title, lang, run]]) => ({ id: key, title, lang, run }));
}

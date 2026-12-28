// SolveN in Calculate, typed on the calculator's own keys. Guide v2.20 p. 275:
// SolveN(f(x) [= right side] [, x] [, lower limit, upper limit]) gives a list,
// "No Solution" if there is none, and says when more solutions may exist.
// Expected answers are worked out by hand, never read back from the app.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

// The texts of the tree under test, not the generated catalog, which can be older.
const textsOf = lang => JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));

// One key for each sign. "sin(" is the sin key, "x" the variable key, "a" is Ans.
const signs = {
  "+": "plus", "-": "minus", "*": "times", "/": "divide", "(": "open", ")": "close", ".": "decimal", "²": "square",
  "=": "shift open", "π": "shift 7", x: "var-x", ᴇ: "exp10", A: "alpha var-x", B: "alpha fraction", E: "alpha square",
  T: "alpha divide", X: "alpha plus", a: "alpha format", ",": "comma",
};
const words = { "sin(": "sin", "cos(": "cos", "√(": "radical", "e^(": "exp", "log(": "shift square" };
export function keysFor(text) {
  const keys = [];
  for (let i = 0; i < text.length;) {
    const word = Object.keys(words).find(w => text.startsWith(w, i));
    const one = word ? words[word] : /\d/.test(text[i]) ? text[i] : signs[text[i]];
    assert.ok(one, "No key for " + text[i]);
    keys.push(one);
    i += word?.length ?? 1;
  }
  return keys.join(" ");
}
// CATALOG > Variable data inserts SolveN(x^2-1,-2,2). LEFT four times selects
// its first box, RIGHT the next one, and DEL empties a box.
const insert = "ac catalog 9 " + "down ".repeat(11) + "ok ";
export function solveKeys(formula, lower, upper) {
  return insert + (lower === undefined
    ? "left left " + "delete ".repeat(4) + "right " + "delete ".repeat(6) + keysFor(formula)
    : "left left left left delete " + keysFor(formula) + " right delete " + keysFor(lower) + " right delete " + keysFor(upper)) + " exe";
}

async function openCalculate(browser, server, { phone = false, lang = "en" } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    isMobile: phone, hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const press = async keys => {
    for (const id of keys.trim().split(/\s+/)) {
      const key = page.locator('[data-key-id="' + id + '"]');
      await (phone ? key.tap() : key.click());
    }
  };
  // What the calculator's own screen shows once an answer or a message is there.
  const seen = () => page.waitForFunction(() => {
    const visible = id => {
      const node = document.getElementById(id);
      return node && !node.hidden && !node.classList.contains("hidden") && node.getClientRects().length ? node.textContent : "";
    };
    return visible("sciDisplay") || visible("sciExactDisplay") || visible("sciError");
  }).then(() => page.evaluate(() => {
    const visible = id => {
      const node = document.getElementById(id);
      return node && !node.hidden && !node.classList.contains("hidden") && node.getClientRects().length ? node.textContent : "";
    };
    return { input: document.getElementById("sciExprInput").value,
      answer: visible("sciExactDisplay") || visible("sciDisplay"), note: visible("sciError") };
  }));
  await load();
  return {
    page, press, load, seen, text: textsOf(lang),
    solve: async (...args) => { await press(solveKeys(...args)); return seen(); },
    async close() { assert.deepEqual(errors, []); await page.close(); },
  };
}

// answer(...) of a proved list, and of a list from the numerical search.
const proved = (s, got, answer) => assert.deepEqual([got.answer, got.note], [answer, ""], got.input);
const searched = (s, got, answer) => assert.deepEqual([got.answer, got.note], [answer, s.text["lcd.sampledRoots"]], got.input);
const refused = (s, got, key, vars = {}) => assert.deepEqual([got.answer, got.note],
  ["", s.text[key].replace("{{name}}", vars.name)], got.input);

export const solveNCases = {
  async guide(open) {
    const s = await open();
    proved(s, await s.solve("x²-5x-6"), "{-1, 6}");
    proved(s, await s.solve("x²=5x+6"), "{-1, 6}");
    return s;
  },
  async one(open) {
    const s = await open();
    proved(s, await s.solve("x/2-3"), "{6}");
    proved(s, await s.solve("(x-1)²"), "{1}");
    proved(s, await s.solve("x²+1=1"), "{0}");
    // e^x = 3 at ln 3 = 1.0986122886681096914 (mpmath).
    const got = await s.solve("-3+e^(x", "0", "3");
    assert.match(got.answer, /^\{1\.0986122886681\d*\}$/);
    assert.equal(got.note, s.text["lcd.sampledRoots"]);
    return s;
  },
  async several(open) {
    const s = await open();
    proved(s, await s.solve("x(x-1)"), "{0, 1}");
    proved(s, await s.solve("(x-1)(x-2)(x-3)"), "{1, 2, 3}");
    searched(s, await s.solve("sin(x)", "0", "360"), "{0, 180, 360}");
    return s;
  },
  async none(open) {
    const s = await open();
    proved(s, await s.solve("x²+1"), s.text["sci.solveNone"]);
    // 1/x is never 0. The jump at 0 is no root, but a search proves nothing.
    searched(s, await s.solve("1/x", "-1", "1"), s.text["graph.noSolution"]);
    return s;
  },
  // A root exactly at a limit belongs to the range.
  async atLimit(open) {
    const s = await open();
    proved(s, await s.solve("x²-5x-6", "6", "10"), "{6}");
    proved(s, await s.solve("x²-5x-6", "-3", "-1"), "{-1}");
    proved(s, await s.solve("x²-5x-6", "7", "10"), s.text["sci.solveNone"]);
    proved(s, await s.solve("(x-5.7)(x-5.9)(x-6)", "5.7", "5.9"), "{5.7, 5.9}");
    return s;
  },
  // A limit is a calculation like any other. It is never dropped.
  async limits(open) {
    const s = await open();
    proved(s, await s.solve("x²-16", "-π", "π"), s.text["sci.solveNone"]);
    proved(s, await s.solve("x²-16", "0", "2π"), "{4}");
    proved(s, await s.solve("x²-1", "1/2", "3/2"), "{1}");
    proved(s, await s.solve("x²-9", "0", "√(16"), "{3}");
    return s;
  },
  async refusals(open) {
    const s = await open();
    refused(s, await s.solve("sin(x)"), "sci.solveLimits");
    refused(s, await s.solve("x²-1", "2", "-2"), "sci.solveOrder");
    refused(s, await s.solve("0"), "sci.solveEvery");
    refused(s, await s.solve("x²-B"), "sci.nameFirst", { name: "B" });
    refused(s, await s.solve("X(x-1)-6", "0", "5"), "sci.nameFirst", { name: "X" });
    return s;
  },
  async letters(open) {
    const s = await open();
    await s.press("ac 9 shift var-x alpha var-x exe");
    await s.seen();
    proved(s, await s.solve("x²-A"), "{-3, 3}");
    // A row keeps the value that A had when it was calculated.
    await s.press("ac 4 shift var-x alpha var-x exe");
    await s.seen();
    proved(s, await s.solve("x²-A"), "{-2, 2}");
    return s;
  },
  // The letter E is the unknown here, not a power of ten.
  async variableE(open) {
    const s = await open();
    proved(s, await s.solve("E²-3E+2,E"), "{1, 2}");
    proved(s, await s.solve("2E-6,E"), "{3}");
    return s;
  },
  // (x − 1)^5 written out touches the axis so flatly that rounding shows many roots.
  async flat(open) {
    const s = await open();
    searched(s, await s.solve("x²x²x-5x²x²+10x²x-10x²+5x-1", "-9", "9"), "{1}");
    return s;
  },
  // At x = 1 the fraction is 0/0, so 1 is no solution.
  async gap(open) {
    const s = await open();
    searched(s, await s.solve("(x²-x)/(x-1)-1", "0", "3"), s.text["graph.noSolution"]);
    return s;
  },
  // "No solution" is an answer: the next number starts a new line.
  async afterNone(open) {
    const s = await open();
    for (const args of [["x²+1"], ["1/x", "-1", "1"]]) {
      await s.solve(...args);
      await s.press("5");
      assert.equal(await s.page.evaluate(() => document.getElementById("sciExprInput").value), "5");
      await s.press("exe");
      proved(s, await s.seen(), "5");
    }
    return s;
  },
  // SolveN works with real numbers. 3 + 2i must not count as 0.
  async complexAns(open) {
    const s = await open();
    await s.press("ac 3 plus 2 shift 9 exe");
    assert.equal((await s.seen()).answer.replace(/\s/g, ""), "3+2i");
    refused(s, await s.solve("x²-a"), "sci.solveReal");
    return s;
  },
  async powerOfTen(open) {
    const s = await open();
    proved(s, await s.solve("x²-4ᴇ2"), "{-20, 20}");
    return s;
  },
  // 10² is 100, not 100.00000000000003.
  async wholeAnswers(open) {
    const s = await open();
    searched(s, await s.solve("-2+log(x", "1", "1000"), "{100}");
    searched(s, await s.solve("-2+√(x", "0", "10"), "{4}");
    return s;
  },
  // sin(x)² only touches 0, and √(x) has no value on the other side of 0.
  async touching(open) {
    const s = await open();
    searched(s, await s.solve("sin(x)²", "0", "200"), "{0, 180}");
    searched(s, await s.solve("√(x", "-1", "5"), "{0}");
    searched(s, await s.solve("sin(x)=1", "0", "200"), "{90}");
    return s;
  },
  async radians(open) {
    const s = await open();
    await s.press("settings 2 2");
    await s.press("back");
    // 0, π and 2π, both limits included. π was missing before.
    const got = await s.solve("sin(x)", "0", "2π");
    assert.match(got.answer, /^\{0, 3\.14159265358979\d*, 6\.28318530717958\d*\}$/, got.answer);
    return s;
  },
  async history(open) {
    const s = await open();
    await s.solve("x²-5x-6");
    await s.solve("x²+1");
    await s.solve("x²-2");
    await s.press("ac 1 exe");
    await s.seen();
    // √2 is rounded, so its row doesn't claim to be equal.
    const rows = await s.page.evaluate(() => [...document.querySelectorAll(".sheet-equation")].map(e => e.textContent.replace(/\s+/g, "")));
    const want = ["SolveN(x^2-5x-6)={-1,6}", "SolveN(x^2+1)=" + s.text["sci.solveNone"].replace(/\s+/g, ""), "SolveN(x^2-2)≈{-1.41421356237309504"];
    for (const text of want) assert.ok(rows.some(row => row.startsWith(text)), text + " in " + rows.join(" "));
    return s;
  },
  // Ans stays the last number. The list is List Ans.
  async answerAfterwards(open) {
    const s = await open();
    await s.press("ac 5 exe");
    await s.seen();
    await s.solve("x²-5x-6");
    await s.press("ac alpha format exe");
    assert.equal((await s.seen()).answer, "5");
    return s;
  },
  async phone(open) {
    const s = await open({ phone: true });
    proved(s, await s.solve("x²-5x-6", "6", "10"), "{6}");
    return s;
  },
  async languages(open) {
    let s;
    for (const lang of ["ar", "de", "ja"]) {
      if (s) await s.close();
      s = await open({ lang });
      proved(s, await s.solve("x²+1"), s.text["sci.solveNone"]);
      refused(s, await s.solve("sin(x)"), "sci.solveLimits");
    }
    return s;
  },
};

export async function verifySolveN(browser, server, names = Object.keys(solveNCases)) {
  const failures = [];
  for (const name of names) {
    let s;
    try {
      s = await solveNCases[name](options => openCalculate(browser, server, options));
      await s.close();
      console.log("ok " + name);
    } catch (error) {
      failures.push(name);
      console.log("FAIL " + name + "\n  " + String(error?.message ?? error).split("\n").slice(0, 14).join("\n  "));
    }
  }
  assert.deepEqual(failures, []);
  return names.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium } = await import("playwright-core");
  const server = await startStaticServer();
  const browser = await chromium.launch({ executablePath: findLocalBrowser() });
  try {
    console.log(await verifySolveN(browser, server) + " SolveN cases pass");
  } finally {
    await browser.close();
    server.close();
  }
}

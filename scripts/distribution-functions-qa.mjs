// node scripts/distribution-functions-qa.mjs [--engine chromium|firefox|webkit] [case ...]
// The guide's distribution functions in Calculate (printed guide v2.20,
// pages 285 to 288), typed on the calculator's own keys. Expected answers are
// the values the guide prints, or mpmath, never read back from the app.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";

// The texts of the tree under test, not the generated catalog, which can be older.
const textsOf = lang => JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));

// CATALOG, A (Distribution), then the group and the entry. The four older
// entries keep their numbers 1 to 4.
const groups = { Norm: "5", t: "6", Chi: "7", F: "8", Binomial: "9", Poisson: "var-x", Geo: "fraction", Hypergeo: "radical" };
const places = {};
for (const [stem, key] of Object.entries(groups)) {
  places[stem + "PD"] = key + " 1";
  places[stem + "CD"] = key + " 2";
  places["Inv" + (stem === "t" ? "T" : stem) + "CD"] = key + " 3";
}
const signs = {
  "+": "plus", "-": "minus", "*": "times", "/": "divide", "(": "open", ")": "close", ".": "decimal", ",": "comma",
  "{": "catalog fraction 1", "}": "catalog fraction 2", '"': "alpha exp10", A: "alpha var-x", C: "alpha radical", L: "alpha close",
  R: "alpha 6", "→": "shift var-x", a: "alpha format", E: "exp10", "=": "exe", p: "catalog 9 0 1",
};
// "NormCD[-1|1]" opens NormCD from CATALOG and fills its boxes in order.
// RIGHT goes to the next box, and out of the brackets after the last one.
export function keysFor(text) {
  const keys = [];
  for (let i = 0; i < text.length;) {
    const call = /^([A-Za-z]+)\[/.exec(text.slice(i));
    if (call) { keys.push("catalog var-x " + places[call[1]]); i += call[0].length; continue; }
    const sign = text[i++];
    const key = sign === "|" ? "right" : sign === "]" ? (i < text.length && !"]|".includes(text[i]) ? "right" : null) : /\d/.test(sign) ? sign : signs[sign];
    assert.notEqual(key, undefined, "No key for " + sign);
    if (key) keys.push(key);
  }
  return keys.join(" ");
}

async function openCalculate(browser, server, { phone = false, lang = "en" } = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    isMobile: phone && browser.browserType().name() !== "firefox", hasTouch: phone,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const load = async () => {
    await page.goto(server.url + "/?view=scientific&lang=" + lang);
    await page.waitForSelector("html[data-engine-ready=true]");
  };
  const press = async keys => {
    // AC twice on an empty line deliberately clears the whole worksheet.
    // Don't clear it by accident after looking at all the previous lines.
    if (keys.startsWith("ac ") && await page.locator("#sciExprInput").inputValue() === "") keys = keys.slice(3);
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
  // The sheet beside the calculator, oldest line first.
  // It leaves out the answer on the screen, so AC comes first.
  const rows = async count => {
    await press("ac");
    await page.waitForFunction(n => document.querySelectorAll(".sheet-equation").length === n, count);
    return (await page.evaluate(() => [...document.querySelectorAll(".sheet-equation")]
      .map(node => node.textContent.replace(/\s+/g, "")))).reverse();
  };
  await load();
  const run = async line => { await press("ac " + keysFor(line) + " exe"); return seen(); };
  return {
    // SHIFT and EXE give the answer as a decimal and not as a fraction.
    decimal: async line => { await press("ac " + keysFor(line) + " shift exe"); return seen(); },
    page, press, load, seen, rows, run, text: textsOf(lang),
    // Each line has a source and an answer. LEFT edits the selected source
    // at its right edge. EXE then displays the final replayed answer.
    async correct(fromNewest, line) {
      await press("up ".repeat(2 * fromNewest) + "left ac");
      await press(keysFor(line) + " exe");
      return seen();
    },
    async close() { await context.close(); assert.deepEqual(errors, []); },
  };
}

// The first ten digits, as the guide prints them.
const ten = text => {
  const [over, under = "1"] = text.replaceAll("−", "-").split("/");
  return Number((over / under).toPrecision(10));
};
const numbers = answer => answer.startsWith("{") ? answer.slice(1, -1).split(", ").map(ten) : [ten(answer)];
const close = (got, want) => Math.abs(got - want) <= 1e-9 * Math.max(Math.abs(want), 1e-300);
function shows(got, ...want) {
  assert.equal(got.note, "", got.input);
  const found = numbers(got.answer);
  assert.ok(found.length === want.length && found.every((value, i) => close(value, want[i])), got.input + " " + got.answer + " instead of " + want);
}
const fill = (text, values) => Object.entries(values).reduce((s, [key, value]) => s.replaceAll("{{" + key + "}}", value), text);
const refused = (s, got, key, values = {}) => assert.deepEqual([got.answer, got.note], ["", fill(s.text[key], values)], got.input);

// Every function once, with the example that the guide prints for it.
const printed = [
  ["NormPD[1]", 0.2419707245], ["NormCD[-1|1]", 0.6826894921], ["InvNormCD[-1,0.7,35,2]", 36.04880103],
  ["tPD[1|1]", 0.1591549431], ["tCD[0|1|1]", 0.25], ["InvTCD[0.25|1]", 1],
  ["ChiPD[1|1]", 0.2419707245], ["ChiCD[0|1|1]", 0.6826894921], ["InvChiCD[0.319|1]", 0.9930420738],
  ["FPD[1|1|2]", 0.1924500897], ["FCD[0|1|1|2]", 0.5773502692], ["InvFCD[0.43|1|2]", 0.9625240705],
  ["BinomialPD[3|5|0.5]", 0.3125], ["BinomialCD[5|10|0.5]", 0.623046875], ["InvBinomialCD[0.6|10|0.5]", 5],
  ["PoissonPD[1|1.2]", 0.3614330543], ["PoissonCD[1,2|1.2]", 0.5782928869], ["InvPoissonCD[0.58|1.2]", 1],
  ["GeoPD[2|0.8]", 0.16], ["GeoCD[1,2|0.8]", 0.96], ["InvGeoCD[0.96|0.8]", 2],
  ["HypergeoPD[1|5|10|20]", 0.1354489164], ["HypergeoCD[1,2|5|10|20]", 0.48374613], ["InvHypergeoCD[0.48|5|10|20]", 2],
];
const allOf = list => async open => {
  const s = await open();
  for (const [line, ...want] of list) shows(await s.run(line), ...want);
  return s;
};

export const distributionCases = {
  continuous: allOf(printed.slice(0, 12)),
  discrete: allOf(printed.slice(12)),
  // The guide's own lists, with { and } from CATALOG > Symbols.
  lists: allOf([
    ["NormPD[{0.5,1}]", 0.3520653268, 0.2419707245], ["NormCD[{-1,-2}|{1,2}]", 0.6826894921, 0.9544997361],
    ["InvFCD[{0.86,0.43}|1|2]", 0.03998368013, 0.9625240705], ["BinomialCD[{0,5},{5,8}|10|0.5]", 0.623046875, 0.6123046875],
    ["InvGeoCD[{0.96,0.992}|0.8]", 2, 3],
  ]),
  // −1.959963985 and 1.959963985 bound the middle 95 % (mpmath).
  async tails(open) {
    const s = await open();
    for (const letter of ["0", '"C"']) shows(await s.run("InvNormCD[" + letter + ",0.95]"), -1.959963985);
    shows(await s.run("InvNormCD[1,0.025]"), 1.959963985);
    shows(await s.run('InvNormCD["R",0.025]'), 1.959963985);
    shows(await s.run("InvNormCD[0.025]"), -1.959963985);
    // t, χ² and F measure p from the other end.
    shows(await s.run("InvTCD[0.025|10]"), 2.228138852);
    refused(s, await s.run("InvNormCD[2,0.5]"), "sci.callTail");
    return s;
  },
  async studentMedian(open) {
    const s = await open();
    // With df=1, InvTCD(p,1) = tan(pi * (1/2 - p)). Magnify the
    // two adjacent binary64 displacements so the screen can show them.
    shows(await s.decimal("InvTCD[0.49999999999999994|1]*1E16"), 1.743934249);
    await s.press("ac catalog 9 0 2 times 1 exp10 1 6 shift exe");
    shows(await s.seen(), 1.743934249);
    shows(await s.decimal("InvTCD[0.5000000000000001|1]*1E16"), -3.487868498);
    shows(await s.run("InvTCD[0.5|1]"), 0);
    return s;
  },
  async normalCancellation(open) {
    const s = await open();
    const line = "InvNormCD[0.75,-0.6744897501960817,1]";
    shows(await s.decimal(line + "*1E17"), 3.775551136);
    refused(s, await s.run("InvNormCD[0.75,-5700961239283008,8452257780975433]"), "sci.spreadLimit");
    // The unresolved sign must leave the last reliable x1InvN available.
    await s.press("ac catalog 9 0 3 times 1 exp10 1 7 shift exe");
    shows(await s.seen(), 3.775551136);
    return s;
  },
  async wrongArguments(open) {
    const s = await open();
    refused(s, await s.run("NormCD[1|1,0]"), "sci.callUse", { syntax: "NormCD(Lower,Upper[,μ,σ])" });
    refused(s, await s.run("tPD[1|1,1]"), "sci.callUse", { syntax: "tPD(x,df)" });
    refused(s, await s.run("NormCD[1|-1]"), "sci.callOrder");
    refused(s, await s.run("BinomialCD[5,4|10|0.5]"), "sci.callOrder");
    refused(s, await s.run("NormCD[{1,2}|{3,4,5}]"), "sci.callLists", { names: "Lower, Upper" });
    refused(s, await s.run("NormCD[{1,2}|3]"), "sci.callLists", { names: "Lower, Upper" });
    refused(s, await s.run("NormPD[1,0,0]"), "sci.positiveSigma");
    refused(s, await s.run("InvNormCD[1.5]"), "sci.probabilityRange");
    refused(s, await s.run("PoissonPD[1|0]"), "sci.callPositive", { name: "λ", max: "100000" });
    refused(s, await s.run("InvNormCD[0]"), "sci.callInfinite");
    return s;
  },
  // A refusal leaves Ans, the sheet and the stored results as they were.
  async refusalChangesNothing(open) {
    const s = await open();
    await s.run("NormCD[-1|1]");
    const before = await s.rows(1);
    await s.run("NormCD[2|1]");
    assert.deepEqual(await s.rows(1), before);
    await s.press("ac " + keysFor("p") + " shift exe");
    shows(await s.seen(), 0.6826894921);
    await s.run("NormCD[2|1]");
    await s.press("ac " + keysFor("a") + " shift exe");
    shows(await s.seen(), 0.6826894921);
    return s;
  },
  async insideALine(open) {
    const s = await open();
    shows(await s.run("1-NormCD[-1|1]"), 0.3173105079);
    await s.press("times 2 shift exe");
    shows(await s.seen(), 0.6346210157);
    shows(await s.run("2*InvNormCD[0,0.95]"), -3.919927969);
    shows(await s.run("100*NormPD[{0,1}]"), 39.89422804, 24.19707245);
    // χ² with one degree of freedom is the square of a standard normal value.
    shows(await s.run("ChiCD[0|1|1]-NormCD[-1|1]+1"), 1);
    shows(await s.run("NormPD[NormCD[0|0]]"), 0.3989422804);
    return s;
  },
  async lastAnswers(open) {
    const s = await open();
    await s.run("1");
    shows(await s.run("NormPD[a]"), 0.2419707245);
    // List Ans feeds the next function. ANS after a list starts with it.
    await s.run("{-1,0}");
    await s.press("plus 1 exe");
    shows(await s.seen(), 0, 1);
    shows(await s.run("BinomialPD[{0,1}|1|0.25]"), 0.75, 0.25);
    return s;
  },
  async letters(open) {
    const s = await open();
    await s.run("NormCD[-1|1]→A");
    await s.press("ac " + keysFor("1-A") + " shift exe");
    shows(await s.seen(), 0.3173105079);
    await s.run("2→A");
    shows(await s.run("NormCD[0-A|A]"), 0.9544997361);
    return s;
  },
  async storedResults(open) {
    const s = await open();
    await s.run("NormCD[33|39,35,2]");
    await s.press("ac " + keysFor("1-p") + " shift exe");
    shows(await s.seen(), 0.1814053859);
    // zLow = −1 and zUp = 2 are entries 5 and 6, x1InvN and x2InvN 3 and 4.
    await s.press("ac catalog 9 0 5 plus catalog 9 0 6 exe");
    shows(await s.seen(), 1);
    shows(await s.run("InvNormCD[0,0.95,35,2]"), 31.08007203);
    await s.press("ac catalog 9 0 4 minus catalog 9 0 3 shift exe");
    shows(await s.seen(), 7.839855938);
    await s.run("NormPD[{0,1}]");
    await s.press("ac catalog 9 0 1 2 1 right minus catalog 9 0 1 2 2 shift exe");
    shows(await s.seen(), 0.1569715559);
    return s;
  },
  async correction(open) {
    const s = await open();
    await s.run("NormCD[-1|1]");
    await s.run("1-p");
    await s.press("times 2 shift exe");
    await s.seen();
    // The first line is the oldest of three. Both later lines follow it.
    shows(await s.correct(3, "NormCD[-2|2]"), 0.09100052779);
    const rows = (await s.rows(3)).map(row => row.split(/[=≈]/));
    assert.deepEqual(rows.map(row => row[0]), ["NormCD(-2,2)", "1-p", "Ans×2"]);
    for (const [i, want] of [0.9544997361, 0.0455002639, 0.0910005278].entries()) assert.ok(close(ten(rows[i][1]), want), rows[i].join(" "));
    await s.press("ac " + keysFor("p") + " shift exe");
    shows(await s.seen(), 0.9544997361);
    return s;
  },
  // Line 2 needs a p. A first line that gives none is refused as a whole.
  async correctionRefused(open) {
    const s = await open();
    await s.run("NormCD[-1|1]");
    await s.run("1-p");
    const before = await s.rows(2);
    refused(s, await s.correct(2, "5+5"), "sci.replayConflict");
    await s.press("back back"); // dismiss the message, then leave the rejected inline edit
    assert.deepEqual(await s.rows(2), before);
    return s;
  },
  async givesWay(open) {
    const s = await open();
    await s.run("NormCD[-1|1]");
    await s.run("NormCD[-2|2]");
    await s.run("1-p");
    // The second line stops giving p, so the first one counts again.
    shows(await s.correct(2, "5+5"), 0.3173105079);
    shows(await s.decimal("p"), 0.6826894921);
    const rows = await s.rows(4);
    assert.match(rows[1], /^5\+5=10$/);
    assert.ok(close(ten(rows[2].split(/[=≈]/)[1]), 0.3173105079), rows[2]);
    return s;
  },
  async distributionScreen(open) {
    const s = await open();
    await s.run("2+3");
    // The Distribution app starts with P(X ≤ 1) of the standard normal one.
    await s.press("home 3 exe");
    await s.page.waitForSelector(".distribution-answer");
    await s.press("home 1");
    await s.run("2+4");
    shows(await s.decimal("1-p"), 0.1586552539);
    // A line before the screen's answer changes nothing after it.
    shows(await s.correct(3, "NormCD[-2|2]"), 0.1586552539);
    const before = await s.rows(3);
    assert.ok(close(ten(before[0].split(/[=≈]/)[1]), 0.9544997361), before[0]);
    assert.ok(close(ten(before[2].split(/[=≈]/)[1]), 0.1586552539), before[2]);
    // A line after it does.
    shows(await s.correct(2, "NormCD[-1|1]"), 0.3173105079);
    const after = await s.rows(3);
    assert.ok(close(ten(after[1].split(/[=≈]/)[1]), 0.6826894921), after[1]);
    assert.ok(close(ten(after[2].split(/[=≈]/)[1]), 0.3173105079), after[2]);
    shows(await s.decimal("p"), 0.6826894921);
    return s;
  },
  async historyValue(open) {
    const s = await open();
    await s.run("NormCD[-1|1]");
    await s.run("1-p");
    await s.run("NormCD[-2|2]");
    // Opening the entry 1-p brings its p back, after the third line.
    await s.page.locator("#sciWbTab-history").click();
    await s.page.locator(".companion-history").nth(1).click();
    await s.page.waitForFunction(() => document.getElementById("sciExprInput").value === "1-p");
    shows(await s.correct(1, "NormCD[-3|3]"), 0.9973002039);
    shows(await s.decimal("p"), 0.6826894921);
    return s;
  },
  async roundedDistribution(open) {
    const s = await open();
    await s.press("settings 3 2 4 back ac catalog 3 4 " + keysFor("NormCD[-1|1]") + " right close times 3 exe");
    const answer = await s.seen();
    assert.equal(answer.input, "Rnd(NormCD(-1,1))*3");
    shows(answer, 2.049);
    await s.press("ac catalog var-x 5 2 catalog 3 4 0 decimal 0 0 0 4 close right 1 exe");
    // Rnd(0.0004) in Fix 3 is 0. The unrounded half-area is 0.341344746...
    const nested = await s.seen();
    assert.equal(nested.input, "NormCD(Rnd(0.0004),1)");
    assert.equal(nested.answer, "0.341");
    await s.press("ac catalog 9 0 1 times 1 0 0 0 0 0 0 exe");
    shows(await s.seen(), 341344.746);
    return s;
  },
  async inverseResolution(open) {
    const s = await open();
    shows(await s.run("InvNormCD[0,0.95,35,2]"), 31.08007203);
    refused(s, await s.run("InvNormCD[0,0.95,100000000000000000000,1]"), "sci.spreadLimit");
    // Neither the two limits nor Ans can change when an interval collapses.
    await s.press("ac catalog 9 0 4 minus alpha format shift exe");
    shows(await s.seen(), 7.839855938);
    await s.press("ac catalog 9 0 3 plus catalog 9 0 4 shift exe");
    shows(await s.seen(), 70);
    shows(await s.run("InvNormCD[0,0,8,2]"), 8);
    await s.press("ac catalog 9 0 4 minus catalog 9 0 3 exe");
    shows(await s.seen(), 0);
    shows(await s.run("InvNormCD[0.5,8,2]"), 8);
    await s.page.waitForFunction(() => {
      const data = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document.variableData;
      return data?.x1InvN === "8" && !Object.hasOwn(data, "x2InvN");
    });
    // The same invalid coordinates on the dedicated Distribution screen
    // must report the localized limit and must never publish a result.
    await s.press("home 3");
    const field = name => s.page.locator("#sci-distribution-" + name);
    await field("query").selectOption("invNormCenter");
    await field("mean").fill("100000000000000000000");
    await field("x").fill("0.95");
    await s.press("exe");
    const error = s.page.locator(".sci-workform .field-error:not(:empty)");
    await error.waitFor();
    assert.equal(await error.textContent(), s.text["sci.spreadLimit"]);
    assert.equal(await s.page.locator(".distribution-answer").count(), 0);
    return s;
  },
  async inverseHistory(open) {
    const s = await open();
    shows(await s.run("InvNormCD[0,0.95,35,2]"), 31.08007203);
    shows(await s.run("InvNormCD[0.5]"), 0);
    // A one-sided inverse clears the second limit. Restoring the earlier
    // line through History must bring back both limits and the original Ans.
    await s.page.locator("#sciWbTab-history").click();
    await s.page.locator(".companion-history").nth(1).click();
    await s.page.waitForFunction(() => document.getElementById("sciExprInput").value === "InvNormCD(0,0.95,35,2)");
    shows(await s.seen(), 31.08007203);
    await s.press("ac catalog 9 0 4 minus alpha format shift exe");
    shows(await s.seen(), 7.839855938);
    await s.press("ac catalog 9 0 3 plus catalog 9 0 4 shift exe");
    shows(await s.seen(), 70);
    return s;
  },
  async wholeArgument(open) {
    const s = await open();
    // Seq(x^2,x,1,5,1) from CATALOG, with its 5 worked out.
    await s.press("ac catalog 9 4 left left left delete " + keysFor("InvBinomialCD[0.6|10|0.5]") + " exe");
    const got = await s.seen();
    assert.equal(got.input, "Seq(x^2,x,1,InvBinomialCD(0.6,10,0.5),1)");
    shows(got, 1, 4, 9, 16, 25);
    await s.press("ac catalog 9 8 " + keysFor("InvBinomialCD[0.6|10|0.5]") + " exe");
    refused(s, await s.seen(), "sci.invalid");
    return s;
  },
  async reload(open) {
    const s = await open();
    await s.run("BinomialPD[{0,1}|1|0.25]");
    await s.press("ac catalog 9 0 1 2 1 right times 4 exe");
    shows(await s.seen(), 3);
    const before = await s.rows(2);
    await s.page.waitForFunction(() => {
      const session = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return session?.worksheet.length === 2 && session.calculator.expression === "" &&
        session.variableData?.p?.join() === "0.75,0.25";
    });
    await s.load();
    assert.deepEqual(await s.rows(2), before);
    shows(await s.correct(2, "BinomialPD[{0,1}|1|0.5]"), 2);
    const rows = await s.rows(2);
    assert.match(rows[0], /[=≈]\{0\.5,0\.5\}$/);
    assert.ok(rows[1].endsWith("=2") || rows[1].endsWith("≈2"), rows[1]);
    return s;
  },
  async history(open) {
    const s = await open();
    await s.run("NormCD[-1|1]");
    await s.run("InvPoissonCD[{0.58,0.75}|1.2]");
    await s.run("7");
    const rows = await s.rows(3);
    assert.match(rows[0], /^NormCD\(-1,1\)≈0\.682689492137/);
    assert.match(rows[1], /^InvPoissonCD\(\{\.?0?\.?58,\.?0?\.?75\},1\.2\)[=≈]\{1,2\}$/);
    await s.page.locator("#sciWbTab-history").click();
    await s.page.locator(".companion-history").nth(1).click();
    await s.page.waitForFunction(() => document.getElementById("sciExprInput").value.startsWith("InvPoissonCD"));
    shows(await s.seen(), 1, 2);
    await s.press("exe");
    shows(await s.seen(), 1, 2);
    return s;
  },
  // Guide page 287: also solve with p one lower in its last digit.
  async secondSolution(open) {
    const s = await open();
    const got = await s.run("InvBinomialCD[0.54|100|0.5]");
    assert.deepEqual([got.answer, got.note], ["51", fill(s.text["sci.callNear"], { p: "0.53", x: "50" })]);
    await s.press("plus 1 exe");
    shows(await s.seen(), 52);
    await s.press("ac catalog 9 0 2 times 2 exe");
    shows(await s.seen(), 102);
    shows(await s.run("InvBinomialCD[0.541|100|0.5]"), 51);
    return s;
  },
  async insideIntegral(open) {
    const s = await open();
    await s.press("ac catalog 1 3 " + keysFor("NormPD[1]") + " right right 0 right 1 exe");
    refused(s, await s.seen(), "sci.callInside", { name: "NormPD", outer: "integral" });
    return s;
  },
  async complexAnswer(open) {
    const s = await open();
    await s.press("ac 3 plus 2 shift 9 exe");
    assert.equal((await s.seen()).answer.replace(/\s/g, ""), "3+2i");
    refused(s, await s.run("NormPD[a]"), "sci.callReal", { name: "NormPD" });
    return s;
  },
  async olderEntries(open) {
    const s = await open();
    for (const [key, want] of [["1", 0.3989422804], ["2", 0.5], ["3", 0.24609375], ["4", 0.623046875]]) {
      await s.press("ac catalog var-x " + key + " exe");
      shows(await s.seen(), want);
    }
    return s;
  },
  async phone(open) {
    const s = await open({ phone: true });
    shows(await s.run("NormCD[-1|1]"), 0.6826894921);
    shows(await s.run("InvGeoCD[{0.96,0.992}|0.8]"), 2, 3);
    refused(s, await s.run("NormCD[1|0]"), "sci.callOrder");
    return s;
  },
  async languages(open) {
    let s;
    for (const lang of ["ar", "de", "ja"]) {
      if (s) await s.close();
      s = await open({ lang });
      shows(await s.run("NormCD[-1|1]"), 0.6826894921);
      refused(s, await s.run("NormCD[1|0]"), "sci.callOrder");
      refused(s, await s.run("tPD[1|1,1]"), "sci.callUse", { syntax: "tPD(x,df)" });
    }
    return s;
  },
};

export async function verifyDistributionFunctions(browser, server, names = Object.keys(distributionCases)) {
  const failures = [];
  for (const name of names) {
    const before = new Set(browser.contexts());
    let s;
    try {
      s = await distributionCases[name](options => openCalculate(browser, server, options));
      await s.close();
      console.log("ok " + name);
    } catch (error) {
      failures.push(name);
      console.log("FAIL " + name + "\n  " + String(error?.message ?? error).split("\n").slice(0, 14).join("\n  "));
    } finally {
      for (const context of browser.contexts()) if (!before.has(context)) await context.close();
    }
  }
  assert.deepEqual(failures, []);
  return names.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const names = process.argv.slice(2);
  const at = names.indexOf("--engine");
  const engine = at < 0 ? "chromium" : names.splice(at, 2)[1];
  assert(["chromium", "firefox", "webkit"].includes(engine), "Choose chromium, firefox or webkit");
  const server = await startStaticServer();
  let browser;
  try {
    browser = await { chromium, firefox, webkit }[engine].launch(
      engine === "chromium" ? { executablePath: findLocalBrowser() } : {});
    const count = await verifyDistributionFunctions(browser, server, names.length ? names : undefined);
    console.log(engine + ": " + count + " distribution cases pass");
  } finally {
    await browser?.close();
    server.close();
  }
}

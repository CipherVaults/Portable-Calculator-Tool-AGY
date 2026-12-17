// Exercise published wording through the real LCD and Calculate companion.
// No call is mocked, including the errors returned by the WASM worker.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const tall = value => "1/(".repeat(9) + value + ")".repeat(9);
const errors = [
  ["1/0", "calc.divide"],
  ["１．２．３", "sci.extraPoint"],
  ["٠٫٣٫٤", "sci.extraPoint"],
  ["1e2.5", "sci.extraPoint"],
  ["2 1/3", "sci.numberGap", { example: "2+1/3" }],
  ["1\u202f000", "sci.numberGap", { example: "2+1/3" }],
  ["sqrt(-9)", "calc.sqrt"],
  ["1+", "sci.needNumber"],
  ["2+3)", "sci.checkEnd"],
  ["(2+3", "sci.closeGroup"],
  ["1+*2", "sci.checkOrder"],
  ["3@5", "sci.unsupportedChar", { symbol: "@" }],
  ["sin()", "sci.emptyFunction", { fn: "sin" }],
  ["cos(2,3)", "sci.checkCall", { fn: "cos", n: 2 }],
  ["x+1", "sci.nameFirst", { name: "x" }],
  ["1+".repeat(64) + "2", "sci.shortSteps"],
  ["(".repeat(68) + "5" + ")".repeat(68), "sci.lessNesting", { n: 64 }],
  ["ln(0)", "sci.positiveLog", { fn: "ln" }],
  ["log(4,1)", "sci.logBase"],
  ["(-2)^0.5", "sci.realPower"],
  ["tan(90)", "sci.tanOdd", { angle: "90°" }],
  ["asin(2)", "sci.inUnit", { fn: "asin" }],
  ["atanh(1)", "sci.insideUnit", { fn: "atanh" }],
  ["acosh(0)", "sci.atLeastOne", { fn: "acosh" }],
  ["(-3)!", "sci.negativeFact"],
  ["nPr(-3,2)", "sci.wholeArgs", { fn: "nPr" }],
  ["nCr(1,2)", "sci.rLimit", { fn: "nCr" }],
  ["m".repeat(44) + "(3)", "sci.checkExpression"],
  ["DeltaList({42})", "sci.deltaPair"],
  ["{1,2}+{3,4,5}", "sci.listMatch"],
  ["List 25", "sci.listEmpty"],
  ["RanSamp#({1,2},1,3)", "sci.sampleMode"],
  ["RanInt#(3,3)", "sci.randomInterval"],
  ["RanList#(1.00000000000000001)", "sci.integerRange", { min: 1, max: 999 }],
  ["RanBin#(5.00000000000000001,0.5)", "sci.integerRange", { min: 1, max: 100000 }],
  ["RanSamp#({3,4},3,1)", "sci.integerRange", { min: 1, max: 2 }],
  ["RanInt#(1.00000000000000001,2)", "sci.integerRange", { min: -9999999999, max: 9999999999 }],
  ["Ran#(8.00000000000000001)", "sci.integerRange", { min: 0, max: 4294967295 }],
  ["Factor(2.00000000000000001)", "sci.integerRange", { min: 2, max: 999999999999 }],
  [tall("0"), "calc.divide"],
];

export async function verifyScientificErrors(page, lang, digits) {
  const messages = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
  const number = s => digits === "arabic-indic" ? s.replace(/\d/g, k => "٠١٢٣٤٥٦٧٨٩"[k]) : s;
  const expr = page.locator("#sciExprInput");
  const submit = async formula => {
    await expr.fill(formula);
    await expr.press("Enter");
  };
  const value = page.locator(".sheet-value");
  await submit("6*7");
  await page.waitForFunction(() => document.querySelector(".sheet-value"));
  const previous = await value.getAttribute("aria-label");
  // A previous test can leave the live calculator in DMS format.
  assert.ok(previous.startsWith(number("42")));
  let count = 0;
  for (const [formula, key, args = {}] of errors) {
    const note = lang + " " + formula;
    const expected = messages[key].replace(/\{\{(\w+)\}\}/g, (_, k) => number(String(args[k])));
    await submit(formula);
    await page.waitForSelector("#sciExprInput[aria-invalid=true]");
    const result = await page.evaluate(() => {
      const field = document.getElementById("sciExprInput");
      const lcd = document.getElementById("sciLcdViewport").getBoundingClientRect();
      const alert = document.getElementById(field.getAttribute("aria-errormessage"));
      const box = alert.getBoundingClientRect();
      return {
        message: alert.textContent,
        companion: document.querySelector(".sheet-formula .sheet-note")?.textContent,
        result: Boolean(document.querySelector(".sheet-value, [data-sheet-action=copy]")),
        old: ["sciDisplay", "sciExactDisplay", "sciLatestAns"].some(id => document.getElementById(id).getClientRects().length),
        full: box.height > 0 && box.top >= lcd.top - 1 && box.bottom <= lcd.bottom + 1 &&
          box.left >= lcd.left - 1 && box.right <= lcd.right + 1 && alert.scrollWidth <= alert.clientWidth + 1,
        direction: getComputedStyle(alert).direction,
      };
    });
    assert.equal(result.message, expected, note);
    if (key === "sci.numberGap") {
      for (const output of ["#sciError", ".sheet-formula .sheet-note"]) {
        assert.equal(await page.locator(output + " bdi[dir=ltr]").textContent(), number("2+1/3"), note);
      }
    }
    assert.equal(result.companion, expected, note);
    assert.equal(result.result || result.old, false, note + " displayed a stale result");
    assert.ok(result.full, note + " lost part of the correction");
    if (lang === "ar" && key === "calc.divide") assert.equal(result.direction, "rtl");
    count++;
  }
  await submit("Ans+1");
  await page.waitForFunction(() => document.querySelector(".sheet-value"));
  assert.ok((await value.getAttribute("aria-label")).startsWith(number("43")), lang + " changed Ans after an error");
  assert.equal(await expr.getAttribute("aria-invalid"), null);
  await submit(tall("1"));
  await page.waitForFunction(() => document.querySelector(".sheet-value"));
  assert.equal(await page.evaluate(() => {
    const lcd = document.getElementById("sciLcdViewport").getBoundingClientRect();
    const out = document.querySelector("#sciExactDisplay:not([hidden]), #sciDisplay:not([hidden])").getBoundingClientRect();
    return out.height > 0 && out.top >= lcd.top - 1 && out.bottom <= lcd.bottom + 1;
  }), true, lang + " lost the answer below a tall fraction");
  return count;
}

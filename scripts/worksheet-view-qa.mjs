// Exercise the built companion. Desktop, phone and the LCD all use the
// ordinary worksheet and its calculation history. The clipboard stays local.
import { verifyScientificErrors } from "./scientific-errors-qa.mjs";
import assert from "node:assert/strict";
import { SHIPPING_LOCALES } from "./scientific-startup-qa.mjs";

const examples = [
  ["1/3+1/6", "0.5", "1/2"], ["sqrt(81)", "9", "9"], ["2^10", "1024", "1024"],
];

async function exercise(page, lang, base, theme, scale, phone, digits) {
  const issues = [];
  page.on("pageerror", e => issues.push(e.message));
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(value) { window.worksheetCopy = value; } },
    });
  });
  const sel = k => page.locator("[data-sheet-action=" + k + "]");
  const expr = page.locator("#sciExprInput");
  const press = async k => page.locator("[data-key-id='" + k + "']").click();
  const companion = async () => {
    if (!await page.locator("#sciRightWorkbench").isVisible()) await page.locator("#phoneCompanionBtn").click();
    await page.locator(".sheet-review").waitFor();
  };
  const device = async () => {
    if (await page.locator("#sciRightWorkbench[aria-modal=true]").count()) await page.locator("#phoneInstrumentBtn").click();
    await page.waitForFunction(() => !history.state?.companion);
    await expr.waitFor();
  };
  const visible = s => digits !== "arabic-indic" ? s : s.replace(/\d/g, n => "٠١٢٣٤٥٦٧٨٩"[n]);
  const answer = s => page.waitForFunction(value => document.getElementById("sciDisplay").textContent === value, visible(s));
  const check = async () => {
    const clipping = await page.locator("#sciRightWorkbench").evaluate(panel => {
      const nodes = [panel, ...panel.querySelectorAll("#sciWbSolverPane, .sheet-review, .sheet-review button, " +
        ".sheet-review .sheet-math, .sheet-current, .sheet-formula, .sheet-answer, .sheet-pair, .sheet-equation")];
      return nodes.filter(n => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().width < 1)
        .map(n => [n.id || n.className, n.clientWidth, n.scrollWidth]);
    });
    assert.deepEqual(clipping, [], lang + " " + theme + " " + scale + " clipped " + JSON.stringify(clipping));
    assert.doesNotMatch(await page.locator(".sheet-review").innerText(), /\{\{|\bsci\.|undefined|\[object Object\]/);
  };
  const copy = async result => {
    await page.evaluate(() => { window.worksheetCopy = null; });
    await sel("copy").click();
    await page.waitForFunction(() => window.worksheetCopy !== null);
    assert.equal(await page.evaluate(() => window.worksheetCopy), result);
  };
  const query = "?view=scientific&lang=" + lang + "&theme=" + theme + "&scale=" + scale + "&digits=" + digits;
  await page.goto(base + query);
  await page.waitForSelector("html[data-engine-ready=true]");
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator("html").getAttribute("lang"), lang);
  await page.locator("[data-key-id=home]").click();
  await page.locator("#sciHomeGrid [data-app=calculate]").click();
  await companion();
  if (phone) assert.equal(await page.locator("#sciRightWorkbench").getAttribute("aria-modal"), "true");
  assert.equal(await sel("try").count(), 3);
  await check();
  for (let i = 0; i < examples.length; i++) {
    const [formula, value, expected] = examples[i];
    await sel("try").nth(i).click();
    await device();
    assert.equal(await expr.inputValue(), formula);
    assert.equal(await sel("copy").count(), 0, "Choosing an example must not submit it");
    await press("exe");
    await answer(value);
    await companion();
    assert.equal(await page.locator(".sheet-review .example-context").count(), 2);
    assert.equal(await page.locator(".sheet-source").getAttribute("aria-label"), visible(formula));
    const label = await page.locator(".sheet-value").getAttribute("aria-label");
    assert.equal(label, visible(expected));
    if (i === 0) {
      assert.equal(await page.locator(".sheet-source .book-fraction").count(), 2);
      assert.equal(await page.locator(".sheet-value .book-fraction").count(), 1);
      assert.equal(await page.locator(".sheet-other").getAttribute("aria-label"), visible(value));
    }
    if (i > 0) assert.ok((await page.locator(".sheet-answer .example-context").innerText()).includes(visible(value)));
    await check();
    await copy(expected);
    if (i === 0) {
      await device();
      await press("format");
      await companion();
      assert.equal(await page.locator(".sheet-value").getAttribute("aria-label"), visible("0.5"));
      assert.equal(await page.locator(".sheet-other").getAttribute("aria-label"), visible("1/2"));
      await copy("0.5");
      await device();
      await press("format");
      await companion();
    }
    if (i < 2) {
      await device();
      await press("ac");
      await companion();
      await sel("try").first().waitFor();
    }
  }
  const sequence = await page.locator(".sheet-equation").evaluateAll(groups => groups.map(group => {
    const [source, result] = group.children;
    const a = source.getBoundingClientRect(), b = result.getBoundingClientRect();
    return { order: b.top >= a.bottom - 1 || a.right <= b.left + 1, dir: getComputedStyle(group).direction };
  }));
  assert.equal(sequence.length, 2);
  assert.ok(sequence.every(row => row.order && row.dir === "ltr"), lang + " reversed history");
  if (phone) {
    const moved = await page.locator("#sciRightWorkbench").evaluate(panel => {
      panel.scrollTop = 0;
      const before = panel.querySelector(".companion-header").getBoundingClientRect().top;
      panel.scrollTop = panel.scrollHeight;
      return Math.abs(panel.querySelector(".companion-header").getBoundingClientRect().top + panel.scrollTop - before);
    });
    assert.ok(moved < 2, "Header remained over worksheet");
  }
  await page.locator('[data-sheet-action=recall][data-row="0"]').click();
  await device();
  assert.equal(await expr.inputValue(), "1/3+1/6");
  assert.equal(await page.locator(".sheet-review .example-context").count(), 0);
  await expr.fill("6*7");
  await press("exe");
  await answer("42");
  await companion();
  await check();
  assert.equal(await page.locator(".sheet-other").getAttribute("aria-label"), visible("1024"));
  await copy("42");
  if (!phone || ["ar", "ja", "zh-Hans", "ko"].includes(lang)) {
    const enter = async formula => {
      await device();
      await expr.fill(formula);
      await expr.press("Enter");
    };
    const format = async index => {
      await device();
      await press("shift");
      await press("format");
      await page.locator("#sciLcdMenu button").nth(index).click();
      await companion();
    };
    await enter("-17/3");
    await page.waitForFunction(() => document.querySelector(".sheet-value .book-fraction"));
    await format(3);
    const mixed = page.locator(".sheet-value");
    assert.equal(await mixed.getAttribute("aria-label"), visible("-5 2/3"));
    assert.equal(await mixed.locator(".book-fraction").textContent(), visible("23"));
    assert.equal(await mixed.locator(".book-row").first().evaluate(row => row.firstChild.textContent), visible("−5"));
    assert.equal(await page.locator("#sciExactDisplay .book-fraction").textContent(), visible("23"));
    await check();
    await copy("-17/3");
    await enter("1/7");
    await page.waitForFunction(() => document.querySelector(".sheet-other"));
    await format(0);
    const seventh = "0.1428571428571428571428571428571429";
    assert.equal(await page.locator(".sheet-other").textContent(), visible(seventh));
    await check();
    await enter("2^1000");
    await page.waitForFunction(() => document.querySelector(".sheet-value sup"));
    await companion();
    assert.equal(await page.locator(".sheet-value sup").textContent(), visible("301"));
    await check();
    await enter("1/0");
    await page.waitForFunction(() => document.querySelector(".sheet-formula .sheet-note"));
    await companion();
    assert.equal(await sel("copy").count(), 0);
    assert.equal(await sel("submit").count(), 0);
    assert.equal(await expr.getAttribute("aria-invalid"), "true");
    await check();
    await sel("edit").click();
    await device();
    assert.equal(await expr.inputValue(), "1/0");
    await enter("12.5");
    await answer("12.5");
    await format(5);
    await page.waitForFunction(() => document.querySelector(".sheet-value")?.textContent.includes("°"));
    assert.equal(await mixed.textContent(), visible("12° 30′ 0″"));
    await copy("12° 30′ 0″");
    await check();
    await sel("copy").focus();
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw Error("denied"); };
      document.execCommand = () => false;
      document.querySelector(".sheet-status").textContent = "";
    });
    await sel("copy").click();
    await page.waitForFunction(() => Boolean(document.querySelector(".sheet-status").textContent));
    assert.equal(await sel("copy").evaluate(button => button === document.activeElement), true);
    await check();
  }
  await device();
  const checks = await verifyScientificErrors(page, lang, digits);
  assert.equal(checks, 29);
  assert.deepEqual(issues, []);
}

export async function verifyWorksheetView(browser, server) {
  for (const [i, lang] of SHIPPING_LOCALES.entries()) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await exercise(page, lang, server.url + "/", ["daylight", "retro", "terminal"][i % 3], 150, true,
        lang === "ar" ? "arabic-indic" : "latin");
    } finally { await page.close(); }
  }
  const desktop = await browser.newPage({ viewport: { width: 1366, height: 812 } });
  try {
    await exercise(desktop, "en", server.url + "/", "terminal", 100, false, "latin");
  } finally { await desktop.close(); }
  console.log("Worksheet OK. Twelve phone locales at 150%, desktop, 39 examples, 377 invalid expressions, format changes, errors, copying and row corrections.");
}

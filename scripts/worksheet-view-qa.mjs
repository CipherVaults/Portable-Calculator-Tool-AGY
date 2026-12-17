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
        ".sheet-review .sheet-math, .sheet-current, .sheet-formula, .sheet-answer, .sheet-pair, .sheet-equation, " +
        ".sheet-list, .sheet-list td, .sheet-pages, .sheet-pages select")];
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
  // The companion must read the confirmed result. Copy includes every
  // entry even on the last page. A bad entry never commits a partial list.
  const calculate = async (source, expected) => {
    await device();
    await press("ac");
    await expr.fill(source);
    await press("exe");
    if (expected !== undefined) await answer(expected);
    else await page.waitForFunction(() =>
      document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true");
  };
  const list = "{0.5, 0.707106781186547524400844362104849, 0.8660254037844386467637231707529362}";
  await calculate("{-8,-27,0,125}^(1/3)", "{-2, -3, 0, 5}");
  await calculate("{-8,-27}^(2/6)", "{-2, -3}");
  await calculate("{-8,-27}^(-2/3)", "{0.25, 0.1111111111111111111111111111111111}");
  await calculate("{4,-8}^(1/2)");
  assert((await page.locator("#sciError").textContent()).includes(visible("2")));
  await calculate("{-8}^0.3333333333333333333333333333333333");
  await calculate("DeltaList({42})");
  await calculate("List Ans", "{0.25, 0.1111111111111111111111111111111111}");
  await calculate("{30,45,60}→List 1", "{30, 45, 60}");
  await calculate("List 1[1.00000000000000001]");
  await calculate("9→List 1[2.000000000000000001]");
  await calculate("List 1[20e-1]", "45");
  await calculate("23+3", "26");
  await calculate("List 1", "{30, 45, 60}");
  await calculate("sin(List 1)", list);
  await companion();
  const rows = page.locator(".sheet-list tbody tr");
  assert.equal(await rows.count(), 3);
  assert.equal(await rows.first().locator("td").textContent(), visible("0.5"));
  await copy(list);
  await check();
  await device();
  await press("format");
  const listOptions = page.locator("#sciLcdMenu button");
  assert.equal(await listOptions.count(), 4);
  for (const [i, value] of [[1, "0.5"], [0, list]]) {
    await page.evaluate(() => { window.worksheetCopy = null; });
    await listOptions.nth(i).click();
    await page.waitForFunction(() => window.worksheetCopy !== null);
    assert.equal(await page.evaluate(() => window.worksheetCopy), value);
  }
  await press("back");
  await answer(list);
  await calculate("Ans", "26");
  await calculate("tan({0,90})→List 1");
  assert((await page.locator("#sciError").textContent()).includes(visible("2")));
  assert.equal(await page.locator(".sheet-answer").count(), 0);
  await calculate("List Ans", list);
  await calculate("sin(List 1[1])", "0.5");
  await calculate("ｓｉｎ（｛３０，４５，６０｝）", list);
  await calculate("sqrt({١،٤،٩})", "{1, 2, 3}");
  await calculate("sin({-1e-50,0,30})", "{-1.745329251994329576923690768488613e-52, 0, 0.5}");
  await calculate("log2({1,2,4})", "{0, 1, 2}");
  await calculate("asin(Seq(X,X,1,999)/500)→List 1");
  assert((await page.locator("#sciError").textContent()).includes(visible("501")));
  await calculate("List Ans", "{0, 1, 2}");
  await calculate("List 1", "{30, 45, 60}");
  const squares = n => "{" + Array.from({ length: n }, (_, i) => String((i + 1) ** 2)).join(", ") + "}";
  await calculate("Seq(X,X,1,31)^2", squares(31));
  const split = await page.locator("#sciDisplay").evaluate(display => {
    const node = display.firstChild;
    const range = document.createRange();
    return [...node.nodeValue.matchAll(/[0-9٠-٩]+/g)].filter(m => {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      return new Set([...range.getClientRects()].map(r => r.top)).size > 1;
    }).map(m => m[0]);
  });
  assert.deepEqual(split, [], "List item split across LCD lines");
  await calculate("Seq(X,X,1,999)^2", squares(999));
  await companion();
  assert.equal(await rows.count(), 8);
  assert.equal(await sel("previous").getAttribute("aria-disabled"), "true");
  await sel("next").press("Enter");
  assert.equal(await rows.first().locator("td").textContent(), visible("81"));
  await page.locator(".sheet-pages select").selectOption("124");
  assert.equal(await rows.count(), 7);
  assert.equal(await rows.last().locator("th").textContent(), visible("999"));
  assert.equal(await rows.last().locator("td").textContent(), visible("998001"));
  assert.equal(await sel("next").getAttribute("aria-disabled"), "true");
  await copy(squares(999));
  await check();
  await calculate("List Ans[999]", "998001");
  await companion();
  const lastList = sel("recall").first();
  assert((await lastList.innerText()).length < 175);
  await lastList.click();
  await device();
  await answer(squares(999));
  await press("ac");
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
  assert.equal(checks, 40);
  assert.deepEqual(issues, []);
}

// The session, cross-tool History and LCD have independent size limits.
// Reopen the saved values instead of recomputing them against live lists.
async function verifyListRecall(page, base) {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { async writeText(value) { window.copiedList = value; } },
  }));
  page.setDefaultTimeout(15000);
  await page.goto(base + "?view=scientific&lang=en");
  const press = key => page.locator('[data-key-id="' + key + '"]').click();
  const input = page.locator("#sciExprInput");
  const result = page.locator("#sciDisplay");
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main")).document);
  const submit = async (source, count, correction = false) => {
    if (!correction) await press("ac");
    await input.fill(source);
    await press("exe");
    await page.waitForFunction(([source, count]) => {
      const saved = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return saved?.calculator.evaluated && saved.calculator.expression === source && saved.worksheet.length === count;
    }, [source, count]);
  };
  await page.waitForSelector("html[data-engine-ready=true]");
  await press("home");
  await page.locator("#sciHomeGrid [data-app=calculate]").click();
  await submit("2+4", 1);
  await submit("{1,2,3}", 2);
  const card = source => page.locator("#historySection .history-item").filter({ hasText: source }).first();
  const work = async source => {
    const entry = card(source);
    await entry.locator("button[aria-expanded]").evaluate(b => b.click());
    return entry.locator(".history-working-panel li").first().textContent();
  };
  assert.equal(await work("{1,2,3}"), "{1,2,3} = {1, 2, 3}");
  assert.equal(await card("{1,2,3}").locator(".history-result").textContent(), "{1, 2, 3}");
  const wave = n => "sin(Seq(X,X,1,999)+" + n + ")";
  for (let i = 1; i <= 7; i++) await submit(wave(i), i + 2);
  const answer = await result.textContent();
  assert.equal(answer.split(", ").length, 999);
  assert.ok(answer.length > 30000);
  const line = await work(wave(7));
  assert.equal((await state()).worksheet.at(-1).capsule.exactness, "approximate");
  assert.match(await card(wave(7)).locator(".history-result").textContent(), /^≈ \{/);
  assert.ok(line.startsWith(wave(7) + " ≈ {") && line.endsWith("} · 999") && line.length < 200);
  await card(wave(7)).locator(".copy-btn").evaluate(b => b.click());
  await page.waitForFunction(() => !!window.copiedList);
  assert.equal(await page.evaluate(() => window.copiedList), answer);
  await submit("{12,13}", 10);
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  assert.equal((await state()).worksheet[8].special, answer);
  await card(wave(7)).locator(".hcard-replay-btn").first().evaluate(b => b.click());
  await page.waitForFunction(expected => document.getElementById("sciDisplay").textContent === expected, answer);
  assert.deepEqual((await state()).lists.Ans, ["12", "13"]);
  await press("next");
  const previous = page.locator('#sciLcdViewport [data-history-index="1"]');
  assert.equal(await previous.textContent(), line);
  await previous.click();
  assert.equal(await result.textContent(), answer);
  await submit("cos(Seq(X,X,1,999))", 10, true);
  const edited = await state();
  assert.notEqual(edited.worksheet[8].special, answer);
  assert.deepEqual(edited.lists.Ans, ["12", "13"]);
  await submit("{2,3,4}→List 1", 11);
  await submit("List 1^2", 12);
  await submit("List Ans+5", 13);
  await submit("9→List 1[2]", 14);
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  await press("next");
  await page.locator('#sciLcdViewport [data-history-index="3"]').click();
  await submit("{1,5,7}→List 1", 14, true);
  const corrected = await state();
  assert.equal(corrected.worksheet[11].special, "{1, 25, 49}");
  assert.equal(corrected.worksheet[12].special, "{6, 30, 54}");
  await submit("List 1", 15);
  assert.equal(await result.textContent(), "{1, 9, 7}");

  // In this isolated browser profile, fill the worksheet with copies of a
  // real confirmed row. A further long display crosses the 1 MiB boundary.
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  const lastSaved = await page.evaluate(() => {
    const key = "pcalc:instrument:main";
    const saved = JSON.parse(localStorage.getItem(key));
    const doc = saved.document;
    const row = doc.worksheet[2];
    doc.worksheet = Array(25).fill(row);
    doc.worksheetWrites = Array(25).fill("");
    const fixture = JSON.stringify(saved);
    localStorage.setItem(key, fixture);
    return fixture.length;
  });
  assert.ok(lastSaved < 1024 * 1024);
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  await press("ac");
  await input.fill(wave(8));
  await press("exe");
  const banner = page.locator('#sessionPersistBanner[data-state="quota-error"]');
  await banner.waitFor({ state: "visible" });
  assert.equal((await state()).worksheet.length, 25);
  assert.equal(await input.evaluate(e => e === document.activeElement), true);
  // A real click blurs the editor. The change event used to hide the
  // recovery action before pointerup and send the click to the workspace.
  const download = page.waitForEvent("download");
  await banner.locator("#sessionPersistExportBtn").click();
  const stream = await (await download).createReadStream();
  const bytes = [];
  for await (const chunk of stream) bytes.push(chunk);
  const exported = JSON.parse(Buffer.concat(bytes).toString("utf8")).parts.project.scientificSession;
  assert.equal(exported.worksheet.length, 26);
  assert.equal(exported.worksheet.at(-1).source, wave(8));
  assert.equal(exported.calculator.special, await result.textContent());
  await press("ac");
  await page.waitForFunction(() => document.documentElement.dataset.sessionState === "saved");
  assert.equal(await banner.isVisible(), false);
  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  assert.deepEqual((await state()).worksheet.at(-1), exported.worksheet.at(-1));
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
  const recall = await browser.newPage({ viewport: { width: 1366, height: 812 } });
  try {
    await verifyListRecall(recall, server.url + "/");
  } finally { await recall.close(); }
  console.log("Worksheet OK. Twelve phone locales at 150%, desktop, 39 examples, 520 invalid expressions, 999-entry lists, format changes, copying, History and corrections after reload.");
}

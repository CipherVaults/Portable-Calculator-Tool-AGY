import assert from "node:assert/strict";

// Change the actual Settings controls with all eight Percentage forms populated.
// An editor and its history must keep the amount even across decimal conventions.
const cards = [
  ["change", "changeOrig", "changeNew", "62.07"],
  ["percent", "isWhatX", "isWhatY", "61.70"],
  ["what", "whatX", "whatY", "0.02"],
  ["discount", "discountPrice", "discountPercent", "1.21"],
  ["base", "baseX", "baseY", "61.70"],
  ["markup", "markupCost", "markupPrice", "0.77"],
  ["tax", "taxAmount", "taxRate", "1.26"],
  ["tip", "tipBill", "tipPercent", "0.42"],
];
const locales = ["de", "es", "fr", "it", "pt-BR", "ru", "tr", "ar", "ja", "zh-Hans", "ko", "en"];
const format = (number, locale, eastern = false) => {
  const decimal = eastern ? "٫" : ["en", "ar", "ja", "zh-Hans", "ko"].includes(locale) ? "." : ",";
  const value = number.replace(".", decimal);
  return eastern ? value.replace(/[0-9]/g, n => "٠١٢٣٤٥٦٧٨٩"[n]) : value;
};

async function historyRows(legacy) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("portable-calculator-tool-v1");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("history_entries", legacy ? "readwrite" : "readonly");
      const store = tx.objectStore("history_entries");
      const req = store.getAll();
      if (legacy) req.onsuccess = () => {
        for (const row of req.result) {
          delete row.inputs.numberFormat;
          if (row.calculator === "what") row.inputs.percent = "1,234";
          if (row.calculator === "discount") row.expression = "1234 − 2%";
          if (row.calculator === "tax") row.expression = "…";
          store.put(row);
        }
      };
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

// Text order alone cannot detect a detached percent mark in a mixed RTL
// sentence. Check the actual glyphs at both digit settings.
async function checkArabicSign(page) {
  await page.locator('[data-pct-mode="change"]').click();
  const location = await page.locator("#changeResult .pct-number").first().evaluate(number => {
    const t = number.firstChild;
    const end = t.data.indexOf("٪");
    if (end < 1) return null;
    const bounds = index => {
      const range = document.createRange();
      range.setStart(t, index);
      range.setEnd(t, index + 1);
      return range.getBoundingClientRect();
    };
    const digit = bounds(end - 1);
    const mark = bounds(end);
    return { gap: mark.left - digit.right, line: Math.abs(digit.top - mark.top), width: mark.width };
  });
  assert.ok(location && location.width > 0 && Math.abs(location.gap) < 3 && location.line < 4,
    "Arabic percent belongs immediately after its digits " + JSON.stringify(location));
}

// Runs in the page. Returns null when everything on the card fits.
// An inline element has no box of its own: clientWidth is 0 while Firefox still
// reports a scrollWidth. Compare its lines of text with the block that holds them.
function findFormIssue(card, field) {
  const bounds = card.getBoundingClientRect();
  if (document.documentElement.scrollWidth > innerWidth + 1) return "page overflow";
  const input = document.getElementById(field);
  if (input.clientWidth < input.scrollWidth - 2 || !input.clientHeight) return field;
  const buttons = card.querySelectorAll(".pct-handoff-btn");
  if (buttons.length !== 2) return "missing handoff";
  const textOverflows = item => {
    let block = item.parentElement;
    while (getComputedStyle(block).display === "inline") block = block.parentElement;
    const css = getComputedStyle(block);
    const left = block.getBoundingClientRect().left + block.clientLeft;
    const from = left + parseFloat(css.paddingLeft) - 2;
    const to = left + block.clientWidth - parseFloat(css.paddingRight) + 2;
    const range = document.createRange();
    range.selectNodeContents(item);
    const lines = [...range.getClientRects()].filter(line => line.width > 0);
    return !lines.length || lines.some(line => line.left < from || line.right > to);
  };
  for (const item of [...buttons, ...card.querySelectorAll(".result-value,.result-sub")]) {
    const r = item.getBoundingClientRect();
    const inline = item.clientWidth === 0 && getComputedStyle(item).display === "inline";
    if (r.left < bounds.left - 1 || r.right > bounds.right + 1 || r.width < 1 ||
        (inline ? textOverflows(item) : item.scrollWidth > item.clientWidth + 2) ||
        (item.matches("button") && r.height < 44)) {
      return "overflow: " + item.textContent;
    }
  }
  return null;
}

async function checkPhoneForms(page, lang) {
  for (const [mode, left] of cards) {
    await page.locator('[data-pct-mode="' + mode + '"]').click();
    const issue = await page.locator("#card-" + mode).evaluate(findFormIssue, left);
    assert.equal(issue, null, lang + " " + mode + " at 150% " + issue);
  }
}

// Prove that the check still sees a real overflow. Each case puts one line of
// text in a box 12 px too narrow. The text stays inside the card, so the
// card's edge alone would not reveal it.
async function checkOverflowIsFound(page) {
  await page.locator('[data-pct-mode="change"]').click();
  const card = page.locator("#card-change");
  const squeeze = kind => card.evaluate((node, which) => {
    const item = node.querySelector(which === "inline" ? ".result-value" : ".pct-handoff-btn");
    const inline = item.clientWidth === 0 && getComputedStyle(item).display === "inline";
    let box = item;
    while (getComputedStyle(box).display === "inline") box = box.parentElement;
    const range = document.createRange();
    window.qaKept = [item, box, [...item.childNodes]];
    item.textContent = "88888";
    range.selectNodeContents(item);
    item.style.whiteSpace = "nowrap";
    box.style.boxSizing = "content-box";
    box.style.minInlineSize = "0";
    box.style.paddingInline = "0";
    box.style.flex = "none";
    box.style.inlineSize = range.getBoundingClientRect().width - 12 + "px";
    const text = range.getBoundingClientRect(), edge = node.getBoundingClientRect();
    return {
      inline, inside: text.left >= edge.left && text.right <= edge.right,
      tooWide: Math.round(text.width - box.clientWidth),
      tall: which === "inline" || item.getBoundingClientRect().height >= 44,
    };
  }, kind);
  const release = () => page.evaluate(() => {
    const [item, box, content] = window.qaKept;
    item.replaceChildren(...content);
    for (const node of [item, box]) node.removeAttribute("style");
  });
  for (const kind of ["inline", "button"]) {
    assert.equal(await card.evaluate(findFormIssue, "changeOrig"), null, "fits before the " + kind + " case");
    assert.deepEqual(await squeeze(kind), { inline: kind === "inline", inside: true, tooWide: 12, tall: true });
    assert.match(String(await card.evaluate(findFormIssue, "changeOrig")), /^overflow: /, kind + " overflow must be found");
    await release();
  }
  assert.equal(await card.evaluate(findFormIssue, "changeOrig"), null, "fits again");
}

export async function verifyPercentageLocales(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const ready = () => page.locator('html[data-engine-ready="true"]').waitFor();
  const choose = async lang => {
    await page.evaluate(code => {
      const select = document.getElementById("settingsLangSelect");
      select.value = code;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }, lang);
    await page.waitForFunction(code => document.documentElement.lang === code, lang);
  };
  const digits = async mode => {
    await page.locator('[data-digits-choice="' + mode + '"]').evaluate(button => button.click());
    await page.waitForFunction(code => document.documentElement.dataset.digits === code, mode);
  };
  const verify = async (lang, eastern = false) => {
    const f = n => format(n, lang, eastern);
    const checks = cards.map(([mode, left, right, result]) => [mode, left, right, f(result)]);
    await page.waitForFunction(items => items.every(([mode,,, expected]) =>
      document.getElementById(mode + "Result").textContent.includes(expected)), checks, { timeout: 5000 });
    const values = await page.evaluate(items => items.map(([, left, right]) =>
      [left, right].map(name => document.getElementById(name).value)), checks);
    assert.deepEqual(values, cards.map(() => [f("1.234"), f("2")]), lang);
    assert.equal(await page.inputValue("#tipPeople"), f("3"));
    assert.equal(await page.textContent("#changeDeltaChip"), "▲ +" + f("0.766"));
  };
  try {
    await page.goto(server.url + "/?view=percent");
    await ready();
    await page.evaluate(() => document.getElementById("historyModeManualBtn").click());
    await page.locator('#historyModeManualBtn[aria-pressed=true]').waitFor({ state: "attached" });
    await page.evaluate(items => {
      const byId = id => document.getElementById(id);
      for (const [mode, left, right] of items) {
        byId(left).value = "1.234";
        byId(right).value = "2";
        if (mode === "tip") byId("tipPeople").value = "3";
        byId("calc" + mode[0].toUpperCase() + mode.slice(1) + "Btn").click();
      }
    }, cards);
    await verify("en");
    await page.waitForFunction(() => document.querySelectorAll("#historyList [data-entry-id]").length === 8);
    const saved = await page.evaluate(historyRows);
    assert.equal(saved.length, 8);
    for (const row of saved) assert.equal(row.inputs.numberFormat, "canonical");
    const scale = async size => {
      await page.locator('[data-scale-choice="' + size + '"]').evaluate(button => button.click());
      await page.waitForFunction(value => document.documentElement.dataset.scale === value, String(size));
    };
    await page.setViewportSize({ width: 360, height: 800 });
    await scale(150);
    for (const lang of locales) {
      await choose(lang);
      await verify(lang);
      await checkPhoneForms(page, lang);
      if (lang === "de") await checkOverflowIsFound(page);
      if (lang === "ar") {
        await checkArabicSign(page);
        await digits("arabic-indic");
        await verify(lang, true);
        await checkArabicSign(page);
        assert.equal(await page.getAttribute("#changeOrig", "placeholder"), "١٥٠");
        assert.equal(await page.textContent('[data-pct-delta="10"]'), "+١٠٪");
        await digits("latin");
        await verify(lang);
      }
    }
    await page.locator('[data-pct-mode="tax"]').click();
    await page.focus("#taxAmount");
    await page.locator("#taxAmount").evaluate(input => input.setSelectionRange(1, 4));
    await page.setViewportSize({ width: 1366, height: 860 });
    await page.locator("#card-tax .pct-hero-badges .mode-toggle").waitFor();
    assert.deepEqual(await page.evaluate(() => {
      const input = document.activeElement;
      return [input.id, input.selectionStart, input.selectionEnd];
    }), ["taxAmount", 1, 4]);
    await scale(100);
    await page.locator('[data-pct-mode="change"]').evaluate(button => button.click());
    assert.deepEqual(await page.evaluate(historyRows), saved, "No records changed or added on language change");
    await choose("de");
    const replay = async ([mode, left, right], expected = "1,234") => {
      const id = saved.find(row => row.calculator === mode).id;
      await page.evaluate(([a,b]) => {
        document.getElementById(a).value = "";
        document.getElementById(b).value = "";
      }, [left, right]);
      await page.locator('[data-entry-id="' + id + '"] .hcard-replay-btn').first().evaluate(button => button.click());
      await page.waitForFunction(([a,b]) => document.getElementById(a).value && document.getElementById(b).value, [left, right]);
      assert.equal(await page.inputValue("#" + left), expected, mode);
      assert.equal(await page.inputValue("#" + right), "2");
    };
    for (const card of cards) await replay(card);
    await verify("de");
    await page.evaluate(historyRows, true);
    await page.reload();
    await ready();
    for (const card of cards) {
      const expected = { discount: "1234", tax: "1.234" }[card[0]];
      await replay(card, expected);
    }
    assert.equal(await page.getAttribute("#taxAmount", "aria-invalid"), "true");
    // A latent invalid number stays invalid after moving to a locale that
    // accepts it. The other operand may still be mid-edit.
    await choose("en");
    await page.evaluate(() => {
      const set = (id, value) => {
        const node = document.getElementById(id);
        node.value = value;
        node.dispatchEvent(new Event("input", { bubbles: true }));
      };
      set("changeOrig", "1,2");
      set("changeNew", "+2.");
    });
    await choose("de");
    assert.equal(await page.inputValue("#changeOrig"), "1,2");
    assert.equal(await page.inputValue("#changeNew"), "+2,");
    assert.equal(await page.getAttribute("#changeOrig", "aria-invalid"), "true");
    await page.evaluate(() => document.getElementById("swapChangeBtn").click());
    assert.equal(await page.getAttribute("#changeNew", "aria-invalid"), "true");
    await page.evaluate(() => {
      const field = document.getElementById("changeNew");
      field.value = "1,25";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(() => document.getElementById("changeDeltaChip").textContent.includes("0,75"));

    // The price on a two-decimal readout is not the exact value to transfer.
    await replay(cards[2]);
    await page.waitForFunction(() => document.getElementById("whatResult").textContent.includes("0,02"));
    await page.locator('[data-pct-handoff=standard][data-pct-source=what]').evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById("stdDisplay").textContent === "0.02468");
    await page.locator("#stdToPercentBtn").click();
    await page.waitForFunction(() => document.getElementById("changeOrig").value === "0,02468");
    await checkBillPayments(page, choose, digits);
    await checkChangePrecision(browser, server);
    await verifyTotalPrecision(browser, server);
    await verifySmallAmounts(browser, server);
    assert.deepEqual(errors, []);
    console.log("Percentage OK. Eight populated tools in twelve languages, both Arabic digit sets, history replays, invalid drafts, swap, uneven bills and exact handoff.");
  } finally { await page.close(); }
}

// Keep the 34-digit decimal result through the clipboard and the saved
// record. A short headline like "<0.01%" cannot be used as the answer.
async function checkChangePrecision(browser, server) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const x = "9007199254740992", y = "9007199254740993";
  const up = "+1.11022302462515654042363166809082e-14%";
  const down = "-1.110223024625156417164115227307739e-14%";
  const copy = async selector => {
    await page.evaluate(() => { window.qaCopy = null; });
    await page.locator(selector).click();
    await page.waitForFunction(() => window.qaCopy !== null);
    return page.evaluate(() => window.qaCopy);
  };
  const submit = async (a, b) => {
    await page.fill("#changeOrig", a);
    await page.fill("#changeNew", b);
    await page.waitForFunction(([from, to]) =>
      document.getElementById("changeRatioOrigLabel").textContent === from &&
      document.getElementById("changeRatioLabel").textContent === to, [a, b]);
  };
  const segments = () => page.locator("#changeRatioBar progress").evaluateAll(nodes => nodes.map(n => n.value));
  const detail = page.locator("#changePrecision"), rate = page.locator("#changePreciseValue");
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.qaCopy = text; } },
    }));
    await page.goto(server.url + "/?view=percent&lang=en");
    await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
    await submit(x, y);
    assert.equal(await detail.evaluate(d => d.open), true);
    assert.equal(await rate.textContent(), up);
    assert.equal(await page.textContent("#changeDeltaChip"), "▲ +1");
    const gauge = await segments();
    assert.ok(gauge[0] > 0 && gauge[0] < 1e-13 && gauge.slice(1).every(v => v === 0));
    await detail.locator("summary").press("Enter");
    assert.equal(await copy("#copyChangeBtn"), up);
    await page.locator("#historyList [data-entry-id]").first().waitFor({ state: "attached" });
    assert.equal(await detail.evaluate(d => d.open), false, "Copy keeps a closed disclosure closed");
    const saved = (await page.evaluate(historyRows)).find(e => e.result === up && e.savedBy === "manual");
    assert.ok(saved);
    assert.equal(saved.inputs.originalValue, x);
    assert.equal(saved.inputs.newValue, y);
    await page.click("#swapChangeBtn");
    await page.waitForFunction(v => document.getElementById("changePreciseValue").textContent === v, down);
    assert.equal(await detail.evaluate(d => d.open), true);
    assert.equal(await page.textContent("#changeDeltaChip"), "▼ −1");
    await submit("80", "100");
    assert.deepEqual(await segments(), [10, 10, 5, 0, 0, 0, 0, 0, 0, 0]);
    assert.ok(await detail.isHidden());
    assert.equal(await rate.textContent(), "");
    await submit("-100", "-80");
    assert.equal(await page.textContent("#changeResult .result-value"), "-20.00%");
    assert.equal(await page.textContent("#changeDeltaChip"), "▲ +20");
    assert.match(await page.textContent("#changeResult .result-sub"), /negative/);
    await submit("-1000000", "-999999");
    assert.equal(await page.textContent("#changeResult .result-value"), "-0.0001%");
    await page.fill("#changeOrig", "0");
    await page.locator('#changeOrig[aria-invalid="true"]').waitFor();
    assert.equal(await rate.textContent(), "");
    assert.ok((await segments()).every(v => v === 0));
    await page.click("#resetChangeBtn");
    await page.click('[data-pct-delta="10"]');
    await page.waitForFunction(() => document.getElementById("changeNew").value === "110");
    assert.equal(await page.inputValue("#changeOrig"), "100");
    await page.reload();
    const row = '[data-entry-id="' + saved.id + '"]';
    await page.locator(row).first().waitFor({ state: "attached" });
    if (!await page.locator(row).first().isVisible()) await page.keyboard.press("Alt+h");
    await page.locator(row + " button[aria-expanded]").first().click();
    const steps = await copy(row + " .working-copy button");
    assert.equal(steps, saved.ref.traceLines.join("\n"));
    assert.ok(steps.includes(x) && steps.includes(y) && steps.endsWith(up));
    await page.locator(row + " .hcard-replay-btn").first().click();
    await page.waitForFunction(v => document.getElementById("changePreciseValue").textContent === v, up);
    assert.equal(await page.inputValue("#changeOrig"), x);
    assert.equal(await page.inputValue("#changeNew"), y);
    assert.deepEqual(errors, []);
    console.log("Percentage change OK. Decimal recall, signed results, partial segments, presets and working steps.");
  } finally { await page.close(); }
}

// The short headline of "% of total" and its full value. Expected digits come
// from long division by hand: 500/7000 = 1/14 = 0.0714285 714285...
export async function verifyTotalPrecision(browser, server) {
  const page = await browser.newPage({ viewport: { width: 414, height: 896 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const full = "7.142857142857142857142857142857143%";
  const head = () => page.textContent("#percentResult");
  const box = page.locator("#percentPrecision"), value = page.locator("#percentPreciseValue");
  const shows = text => page.waitForFunction(expected =>
    document.querySelector("#percentResult .result-value")?.textContent.replace(/\u00a0/g, " ") === expected, text);
  const enter = async (part, total) => {
    await page.fill("#isWhatX", part);
    await page.fill("#isWhatY", total);
  };
  const open = async query => {
    await page.goto(server.url + "/?view=percent&" + query);
    await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
    await page.click('[data-pct-mode="percent"]');
  };
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.qaCopy = text; } },
    }));
    await open("lang=en");
    for (const [part, total, short, digits] of [
      ["500", "7000", "≈ 7.14%", full],
      ["1", "3", "≈ 33.33%", "33.33333333333333333333333333333333%"],
      ["1", "4", "25.00%", ""],
      ["0", "3", "0.00%", ""],
      ["-1", "3", "≈ -33.33%", "-33.33333333333333333333333333333333%"],
      ["1", "-3", "≈ -33.33%", "-33.33333333333333333333333333333333%"],
      ["1", "100000", "0.001%", ""],
      ["-1", "100000", "-0.001%", ""],
      ["99999", "100000", "99.999%", ""],
      ["1", "3000000", "≈ 0.000033%", "0.00003333333333333333333333333333333333%"],
      ["-1", "30000000000000", "≈ -3.33e-12%", "-3.333333333333333333333333333333333e-12%"],
    ]) {
      await enter(part, total);
      await shows(short);
      assert.equal(await value.textContent(), digits, part + " of " + total);
      assert.equal(await box.isHidden(), !digits);
      if (digits) assert.equal(await box.evaluate(d => d.open), false);
    }
    // The full value stays out of the announced result.
    assert.equal(await page.locator("#percentResult #percentPrecision").count(), 0);

    // The reader's choice outlives Copy and Save. A new value starts closed.
    await enter("500", "7000");
    await shows("≈ 7.14%");
    await box.locator("summary").press("Enter");
    assert.equal(await box.evaluate(d => d.open), true);
    await page.click("#copyPercentBtn");
    await page.waitForFunction(() => window.qaCopy);
    assert.equal(await page.evaluate(() => window.qaCopy), full);
    await page.click("#calcPercentBtn");
    const row = page.locator("#historyList [data-entry-id]").first();
    await row.waitFor({ state: "attached" });
    assert.ok((await row.textContent()).includes(full), "History keeps every digit");
    assert.equal(await box.evaluate(d => d.open), true);
    await page.click("#swapPercentBtn");
    await shows("1400.00%");
    assert.ok(await box.isHidden());
    await page.click("#swapPercentBtn");
    await shows("≈ 7.14%");
    assert.equal(await box.evaluate(d => d.open), false);

    // Reopening the app and restoring the entry shows the same reading.
    await open("lang=en");
    const saved = page.locator("#historyList [data-entry-id]").filter({ hasText: full }).first();
    await saved.waitFor({ state: "attached" });
    await saved.locator(".hcard-replay-btn").evaluate(button => button.click());
    await shows("≈ 7.14%");
    assert.equal(await value.textContent(), full);
    assert.deepEqual([await page.inputValue("#isWhatX"), await page.inputValue("#isWhatY")], ["500", "7000"]);

    // Nothing stale stays after an error, an unfinished entry or Clear.
    for (const [part, total] of [["500", "0"], ["500", ""], ["abc", "7000"]]) {
      await enter("500", "7000");
      await shows("≈ 7.14%");
      await enter(part, total);
      await page.waitForFunction(() => percentPrecision.hidden && percentPreciseValue.textContent === "");
      assert.ok(!(await head()).includes("≈"));
    }
    await enter("500", "7000");
    await shows("≈ 7.14%");
    await page.click("#resetPercentBtn");
    await page.waitForFunction(() => percentPrecision.hidden);

    // A handoff carries the engine's digits, not the headline.
    await enter("500", "7000");
    await shows("≈ 7.14%");
    await page.click('[data-pct-handoff="standard"][data-pct-source="percent"]');
    await page.waitForFunction(() => stdDisplay.textContent.includes("7.142857142857142857142857142857143"));

    for (const [query, short, more] of [
      ["lang=de&theme=daylight", "≈ 7,14%", "7,142857142857142857142857142857143%"],
      ["lang=ar&theme=retro", "≈ 7.14٪", "7.142857142857142857142857142857143٪"],
      ["lang=ru&theme=terminal", "≈ 7,14%", "7,142857142857142857142857142857143%"],
    ]) for (const [width, height, scale] of [[414, 896, 100], [414, 896, 150], [360, 640, 150], [1280, 800, 100]]) {
      await page.setViewportSize({ width, height });
      await open(query + "&scale=" + scale);
      await enter("500", "7000");
      await shows(short);
      await box.locator("summary").click();
      assert.equal(await value.textContent(), more);
      assert.ok(await page.evaluate(() => {
        const well = document.querySelector("#card-percent .pct-hero-well").getBoundingClientRect();
        const inside = node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const box = range.getBoundingClientRect();
          return box.left >= well.left && box.right <= well.right && box.bottom <= well.bottom;
        };
        return inside(percentPreciseValue) && inside(document.querySelector("#percentResult .result-value")) &&
          document.documentElement.scrollWidth <= innerWidth;
      }), [query, width, scale].join(" "));
    }
    // Long whole, signed, tiny and rounded readings: one line on every phone width at the
    // largest text, with sign and exponent in sight, and an easy target for More digits.
    const long = [
      ["100000000000000000000", "1", "1e+22%", "10000000000000000000000%"],
      ["-125000000000", "1", "-1.25e+13%", "-12500000000000.00%"],
      ["12345678901234", "300", "≈ 4.12e+12%", "4115226300411.333333333333333333333%"],
      ["-12345678901234", "300", "≈ -4.12e+12%", "-4115226300411.333333333333333333333%"],
      ["123456789.015", "1", "≈ 1.23e+10%", "12345678901.50%"],
      ["123456789", "1", "12345678900%", ""],
      ["-12345.67891234", "1", "≈ -1.23e+6%", "-1234567.891234%"],
      ["1234.567891234", "1", "≈ 123456.79%", "123456.7891234%"],
      ["1", "3000000", "≈ 0.000033%", "0.00003333333333333333333333333333333333%"],
      ["-1", "30000000000000", "≈ -3.33e-12%", "-3.333333333333333333333333333333333e-12%"],
    ];
    for (const lang of ["en", "ar", "de"]) for (const [width, height] of [[360, 640], [390, 844], [414, 896], [768, 1024], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await open("lang=" + lang + "&scale=150");
      for (const [part, total, short, more] of long) {
        const local = text => (lang === "ar" ? text.replace("%", "٪") : lang === "de" ? text.replace(".", ",") : text);
        await enter(...[part, total].map(text => lang === "de" ? text.replace(".", ",") : text));
        await shows(local(short));
        const seen = await page.evaluate(() => {
          const range = document.createRange();
          const node = document.querySelector("#percentResult .result-value");
          range.selectNodeContents(node);
          const box = range.getBoundingClientRect(), well = document.querySelector("#card-percent .pct-hero-well").getBoundingClientRect();
          return { line: box.height / parseFloat(getComputedStyle(node).fontSize), inside: box.left >= well.left && box.right <= well.right,
            page: document.documentElement.scrollWidth <= innerWidth, size: parseFloat(getComputedStyle(node).fontSize),
            target: document.querySelector("#percentPrecision summary").getBoundingClientRect().height };
        });
        const at = [lang, width, short, JSON.stringify(seen)].join(" ");
        assert.ok(seen.line < 1.9 && seen.inside && seen.page && seen.size >= 24, at);
        assert.equal(await value.textContent(), more && local(more), at);
        if (more && width <= 640) assert.ok(seen.target >= 44, at);
      }
    }
    // Copy, History and the handoff keep the whole number behind a power of ten.
    await page.setViewportSize({ width: 414, height: 896 });
    await open("lang=en");
    await enter("12345678901234", "300");
    await shows("≈ 4.12e+12%");
    await page.evaluate(() => { window.qaCopy = null; });
    await page.click("#copyPercentBtn");
    await page.waitForFunction(() => window.qaCopy);
    assert.equal(await page.evaluate(() => window.qaCopy), "4115226300411.333333333333333333333%");
    await page.locator("#historyList [data-entry-id]").filter({ hasText: "4115226300411.333333333333333333333%" }).first().waitFor({ state: "attached" });
    await page.click('[data-pct-handoff="standard"][data-pct-source="percent"]');
    await page.waitForFunction(() => stdDisplay.textContent.replace(/[,\s]/g, "").includes("4115226300411.333333333333333333333"));

    await open("lang=ru");
    await enter("500", "7000");
    await box.locator("summary").click();
    // The value follows a change of language while it is on screen.
    await page.evaluate(() => settingsBtn.click());
    await page.locator("[data-settings-target=appearance]").evaluate(node => node.click());
    await page.locator("#settingsLangSelect").selectOption("en");
    await shows("≈ 7.14%");
    assert.equal(await value.textContent(), full);
    assert.equal(await box.evaluate(d => d.open), true);
    assert.deepEqual(errors, []);
    console.log("Percentage of total OK. Short headline, full digits, copy, history, handoff, errors, 3 locales at 4 sizes, 10 long values in 3 locales at 5 sizes.");
  } finally { await page.close(); }
}

async function checkBillPayments(page, choose, digits) {
  await choose("en");
  await page.locator('[data-pct-mode="tip"]').click();
  await page.fill("#tipPeople", "3");
  await page.fill("#tipBill", "10");
  await page.fill("#tipPercent", "0");
  const split = page.locator("#tipResult .pct-payments");
  await split.waitFor();
  assert.equal(await split.textContent(), "1 × 3.34 + 2 × 3.33");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async text => { window.qaPayment = text; } },
  }));
  // Copy commits a manual entry. Wait for it before checking storage or replay.
  const oldIds = (await page.evaluate(historyRows)).map(row => String(row.id));
  await page.click("#copyTipBtn");
  await page.waitForFunction(() => window.qaPayment);
  const summary = await page.evaluate(() => window.qaPayment);
  assert.ok(summary.includes("1 × 3.34 + 2 × 3.33") && summary.includes("10.00"), summary);
  await page.waitForFunction(ids => [...document.querySelectorAll("#historyList [data-entry-id]")]
    .some(item => !ids.includes(item.dataset.entryId)), oldIds);
  const saved = await page.evaluate(historyRows);
  const row = saved.find(r => r.calculator === "tip" && r.result === summary);
  assert.ok(row, "Save the displayed payments with the calculation");
  assert.equal(row.inputs.people, "3");
  assert.equal(row.savedBy, "manual");
  assert.ok(!oldIds.includes(String(row.id)));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-pct-mode="tip"]').click();
  const check = async (lang, eastern = false) => {
    const show = n => format(n, lang, eastern);
    const expected = show("1") + " × " + show("3.34") + " + " + show("2") + " × " + show("3.33");
    await page.waitForFunction(text => document.querySelector("#tipResult .pct-payments")?.textContent === text, expected);
    assert.equal(await split.getAttribute("dir"), "ltr");
    assert.deepEqual(await split.locator(".pct-group .pct-number").allTextContents(), [show("3.34"), show("3.33")]);
    assert.deepEqual(await split.evaluate(elem => {
      const box = elem.closest("#tipResult").getBoundingClientRect();
      return [...elem.querySelectorAll(".pct-number")].filter(n => {
        const r = n.getBoundingClientRect();
        return r.left < box.left - 1 || r.right > box.right + 1 || !r.width;
      }).map(n => n.textContent);
    }), [], lang);
  };
  for (const lang of locales) {
    await choose(lang);
    await check(lang);
    if (lang === "ar") {
      await digits("arabic-indic");
      await check(lang, true);
      await digits("latin");
    }
  }
  await page.fill("#tipPeople", "4");
  await page.waitForFunction(() => document.getElementById("tipResult").textContent.includes("2.50"));
  assert.equal(await split.count(), 0);
  await page.click("#resetTipBtn");
  await page.locator('[data-entry-id="' + row.id + '"] .hcard-replay-btn').first().evaluate(b => b.click());
  await check("en");
  await page.locator('[data-pct-handoff=standard][data-pct-source=tip]').click();
  await page.waitForFunction(() => document.getElementById("stdDisplay").textContent.startsWith("3.333333333333"));
}

// An amount below half a cent used to read 0.00. Expected values are worked
// out by hand. Each case: form, inputs, what the card shows, what Copy keeps.
const smallAmounts = [
  ["what", ["0.1", "1"], ["<0.01"], ["0.001"], "0.001"],
  ["what", ["0.1", "-1"], [">-0.01"], ["-0.001"], "-0.001"],
  ["what", ["0.4999999999999999999999999999", "1"], ["<0.01"], ["0.004999999999999999999999999999"], "0.004999999999999999999999999999"],
  ["what", ["0.5", "1"], ["0.01"], ["0.01"], "0.005"],
  ["what", ["0.7", "1"], ["0.01"], ["0.01"], "0.007"],
  ["what", ["0.7", "-1"], ["-0.01"], ["-0.01"], "-0.007"],
  ["what", ["0", "5"], ["0.00"], ["0.00"], "0"],
  ["what", ["5", "-0"], ["0.00"], ["0.00"], "0"],
  ["base", ["0.001", "50"], ["<0.01"], ["0.002"], "0.002"],
  ["base", ["-0.001", "50"], [">-0.01"], ["-0.002"], "-0.002"],
  ["discount", ["0.008", "50"], ["<0.01", "<0.01"], ["0.004", "0.004"], "0.004"],
  ["discount", ["1", "100"], ["0.00", "1.00"], ["0.00", "1.00"], "0"],
  ["markup", ["1", "1.00001"], ["<0.01", "<0.01%", "<0.01%"],
    ["0.00001", "0.001%", "0.000999990000099999000009999900001%"], "0.00001"],
  ["markup", ["1", "0.99999"], [">-0.01", ">-0.01%", ">-0.01%"],
    ["-0.00001", "-0.001%", "-0.001000010000100001000010000100001%"], "-0.00001"],
  ["tax", ["0.1", "1"], ["0.10", "<0.01", "0.10"], ["0.10", "0.001", "0.10"], "0.101"],
  ["tip", ["0.1", "1", "1"], ["0.10", "0.10", "<0.01"], ["0.10", "0.10", "0.001"], "0.101"],
];

export async function verifySmallAmounts(browser, server) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const fields = { what: ["whatX", "whatY"], base: ["baseX", "baseY"], discount: ["discountPrice", "discountPercent"],
    markup: ["markupCost", "markupPrice"], tax: ["taxAmount", "taxRate"], tip: ["tipBill", "tipPercent", "tipPeople"] };
  const cap = mode => mode[0].toUpperCase() + mode.slice(1);
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.qaCopy = text; } },
    }));
    for (const [lang, scale] of [["en", 100], ["de", 150], ["ar", 150]]) {
      await page.goto(server.url + "/?view=percent&lang=" + lang + "&scale=" + scale);
      await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
      const local = text => lang === "de" ? text.replace(".", ",") : lang === "ar" ? text.replace("%", "٪") : text;
      for (const [mode, inputs, shown, kept, exact] of smallAmounts) {
        const tag = [lang, mode, ...inputs].join(" ");
        await page.click('[data-pct-mode="' + mode + '"]');
        await page.click("#reset" + cap(mode) + "Btn");
        for (const [i, id] of fields[mode].entries()) await page.fill("#" + id, local(inputs[i] ?? "1"));
        const figures = () => page.locator("#" + mode + "Result").evaluate(node => {
          const amounts = [...node.querySelectorAll("bdi.pct-number")];
          return (amounts.length ? amounts : [node.querySelector(".result-value")]).map(item => item.textContent);
        });
        await page.waitForFunction(([id, first, count]) => {
          const node = document.getElementById(id);
          const amounts = [...node.querySelectorAll("bdi.pct-number")];
          const items = amounts.length ? amounts : [node.querySelector(".result-value")];
          return items.length === count && items[0].textContent === first;
        }, [mode + "Result", local(shown[0]), shown.length]);
        assert.deepEqual(await figures(), shown.map(local), tag);
        // The sign and the bound stay in front of the digits, in Arabic too.
        assert.equal(await page.locator("#" + mode + "Result").evaluate(node => {
          const amounts = [...node.querySelectorAll("bdi.pct-number")];
          return (amounts.length ? amounts : [node.querySelector(".result-value")]).every(item => {
            const range = document.createRange(), text = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
            let last = -Infinity;
            for (let n; (n = text.nextNode());) for (let i = 0; i < n.length; i++) {
              range.setStart(n, i); range.setEnd(n, i + 1);
              const { left } = range.getBoundingClientRect();
              if (left <= last) return false;
              last = left;
            }
            return true;
          });
        }), true, tag + " glyph order");
        await page.evaluate(() => { window.qaCopy = null; });
        await page.click("#copy" + cap(mode) + "Btn");
        await page.waitForFunction(() => window.qaCopy !== null);
        const lines = (await page.evaluate(() => window.qaCopy)).split("\n").map(line => line.split(": ").at(-1));
        assert.deepEqual(lines, kept.map(local), tag + " copy");
        if (lang === "en") {
          await page.click("#calc" + cap(mode) + "Btn");
          await page.locator("#historyList [data-entry-id]").filter({ hasText: kept[0] }).first().waitFor({ state: "attached" });
          await page.click('[data-pct-handoff="standard"][data-pct-source="' + mode + '"]');
          await page.waitForFunction(value => Number(stdDisplay.textContent) === Number(value) &&
            stdDisplay.textContent.replace(/^-?0\./, "").length >= value.replace(/^-?0\./, "").length, exact);
          await page.goto(server.url + "/?view=percent&lang=en&scale=100");
          await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log("Small amounts OK. " + smallAmounts.length + " cases in English, German and Arabic, with copy, History and handoff.");
  } finally { await page.close(); }
}

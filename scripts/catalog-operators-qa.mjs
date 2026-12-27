import assert from "node:assert/strict";

async function profile(browser, server, lang, touch, check) {
  const context = await browser.newContext({
    viewport: touch ? { width: 414, height: 896 } : { width: 1430, height: 1000 },
    hasTouch: touch, reducedMotion: "reduce",
  });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(error.message));
  const input = page.locator("#sciExprInput"), view = page.locator("#sciNatural > span").first();
  const keys = async sequence => {
    for (const id of sequence.split(" ")) {
      const button = page.locator('[data-key-id="' + id + '"]');
      if (touch) await button.tap();
      else await button.click();
    }
  };
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document);
  const settled = async (count, source, value) => {
    await page.waitForFunction(n => {
      const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true" ||
        (document.documentElement.dataset.sessionState === "saved" && d?.calculator.evaluated &&
          d.worksheet.length === n);
    }, count);
    assert.notEqual(await input.getAttribute("aria-invalid"), "true", source + " " + await page.locator("#sciError").innerText());
    const doc = await state(), row = doc.worksheet.at(-1);
    assert.deepEqual([row.source, row.value, doc.calculator.ans], [source, value, value]);
    return row;
  };
  const submit = async (sequence, source, value) => {
    const count = (await state())?.worksheet.length || 0;
    if (sequence) await keys(sequence);
    assert.equal(await input.inputValue(), source);
    await keys("exe");
    return settled(count + 1, source, value);
  };
  const reject = async sequence => {
    const before = await state();
    await keys(sequence + " exe");
    await page.waitForSelector('#sciExprInput[aria-invalid="true"]');
    assert((await page.locator("#sciError").innerText()).trim());
    const after = await state();
    assert.deepEqual(after.worksheet, before.worksheet);
    assert.equal(after.calculator.ans, before.calculator.ans);
    await keys("back");
  };
  try {
    const digits = lang === "ar" ? "arabic-indic" : "latin";
    await page.goto(server.url + "/?view=scientific&lang=" + lang + "&digits=" + digits);
    await page.waitForSelector("html[data-engine-ready=true]");
    assert.deepEqual(await page.locator("html").evaluate(el => [el.lang, el.dir, el.dataset.digits]),
      [lang, lang === "ar" ? "rtl" : "ltr", digits]);
    await check({ page, input, view, keys, state, settled, submit, reject, lang });
    assert.deepEqual(errors, []);
    console.log(check.name, lang, touch ? "414 touch" : "desktop", (await state()).worksheet.length, "rows");
  } finally {
    await context.close();
  }
}

async function catalogKeys({ page, input, view, keys, state, submit, reject, lang }) {
  const options = () => page.locator("#sciLcdMenu button[aria-keyshortcuts]").evaluateAll(buttons => buttons.map(b =>
    [b.getAttribute("aria-keyshortcuts"), b.innerText.trim()]));
  const literalChoices = () => page.locator("#sciLcdMenu button[aria-keyshortcuts]").evaluateAll(buttons =>
    buttons.every(button => {
      const label = button.querySelector("bdi[dir=ltr]");
      return label && label.textContent === button.getAttribute("aria-label");
    }));
  const digits = text => lang === "ar" ? text.replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[d]) : text;
  await keys("1 0 catalog 6");
  assert.deepEqual((await options()).slice(0, 2), [["1", "nPr"], ["2", "nCr"]]);
  assert(await literalChoices());
  // A mirrored opening parenthesis can appear on the left of gcd in RTL.
  assert(await page.locator('#sciLcdMenu button[aria-label="gcd("] bdi').evaluate(label => {
    const r = document.createRange(), t = label.firstChild;
    const x = i => { r.setStart(t, i); r.setEnd(t, i + 1); return r.getBoundingClientRect().left; };
    return x(0) < x(3);
  }));
  assert.equal((await submit("2 3", "10 nCr 3", "120")).exact, "120");
  await keys("catalog 0");
  const pin = page.locator("#sciLcdMenu .catalog-pin").first();
  assert.deepEqual((await options())[0], ["1", "nCr"]);
  assert.match(await pin.getAttribute("aria-label"), /nCr/);
  await keys("tools");
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  assert.match(await pin.getAttribute("title"), /nCr/);
  await keys("back back");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("pcalc:instrument:main"))
    ?.document.catalogHistory?.some(item => item.token === "ncr(" && item.pinned));
  await submit("ac 1 0", "10", "10");
  await submit("catalog 6 1 3", "Ans nPr 3", "720");
  await submit("ac 5", "5", "5");
  await submit("exp10 3", "Ansᴇ(3)", "5000");
  await submit("ac 5", "5", "5");
  await submit("ac exp10 3", "Ansᴇ(3)", "5000");

  await keys("ac 1 7 catalog 3");
  assert(await literalChoices());
  assert.deepEqual((await options()).slice(7, 9), [["8", "Int÷"], ["9", "Rmdr"]]);
  assert.equal((await submit("8 7", "17 IntDiv 7", "2")).exact, "2");
  await submit("ac 1 7 catalog 3 9 7", "17 Rmdr 7", "3");
  await keys("ac 3 catalog fraction");
  assert(await literalChoices());
  assert.deepEqual((await options()).slice(7), [
    ["8", "≤"], ["9", "≥"], ["A", "<"], ["B", ">"], ["C", "≠"], ["D", "="],
  ]);
  const labels = page.locator("#sciLcdMenu button bdi[dir=ltr]");
  assert.deepEqual((await labels.allTextContents()).slice(-6), ["≤", "≥", "<", ">", "≠", "="]);
  await keys("8 5");
  assert.equal(await view.textContent(), digits("3 ≤ 5"));
  // A correct DOM string alone does not guarantee physical operand order.
  assert(await view.evaluate(el => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const x = [];
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      x.push(r.getBoundingClientRect().left);
    }
    return x.length === 3 && x[0] < x[1] && x[1] < x[2];
  }));
  await submit("", "3≤5", "1");
  for (const [key, sign, value] of [
    ["9", "≥", "0"], ["var-x", "<", "1"], ["fraction", ">", "0"],
    ["radical", "≠", "1"], ["power", "=", "0"],
  ]) await submit("ac 3 catalog fraction " + key + " 5", "3" + sign + "5", value);

  await submit("ac 2 times 5 catalog 6 2 3", "2*5 nCr 3", "20");
  await submit("ac 3 times 1 7 catalog 3 8 7", "3*17 IntDiv 7", "7");
  await submit("ac 1 7 catalog 3 9 7 times 3", "17 Rmdr 7*3", "9");
  for (const [key, sign, value] of [["8", "≤", "1"], ["9", "≥", "0"]]) {
    await keys("ac 1 7 catalog 3 8 7 times 2 catalog fraction " + key + " 1 7 catalog 3 9 7 times 2");
    assert.equal(await view.textContent(), digits("17 Int÷ 7 × 2 " + sign + " 17 Rmdr 7 × 2"));
    await submit("", "17 IntDiv 7*2" + sign + "17 Rmdr 7*2", value);
  }
  await submit("ac shift minus 1 7 catalog 3 9 7", "-17 Rmdr 7", "-3");
  await reject("ac 1 7 catalog 3 9 0");
  await reject("ac 1 7 catalog 3 8 0");
  await reject("ac 1 0 catalog 6 2 1 1");

  await page.reload();
  await page.waitForSelector("html[data-engine-ready=true]");
  await keys("ac catalog 0");
  assert.deepEqual((await options())[0], ["1", "ncr("]);
  assert.match(await pin.getAttribute("aria-label"), /ncr\(/);
  await submit("1 1 0 comma 3 close", "ncr(10,3)", "120");
  await submit("ac 1 0 catalog 0 1 3", "10 nCr 3", "120");
  assert((await state()).catalogHistory.some(r => r.pinned && r.token === "ncr("));
  assert.equal(await input.inputValue(), "10 nCr 3");
}

async function catalogEdges({ page, input, keys, state, submit, settled }) {
  for (const [choice, formula] of [["1", "Ans*10^(3)"], ["2", "Ansᴇ3"], ["3", "Ansᴇ(3)"]]) {
    await submit("ac settings 6 " + choice + " back 5", "5", "5");
    await submit("exp10 3", formula, "5000");
  }
  await submit("ac catalog 6 1 1 0 comma 3 close", "npr(10,3)", "720");
  await submit("ac 1 plus catalog 6 2 5 comma 2 close", "1+ncr(5,2)", "11");
  await submit("ac 1 7", "17", "17");
  await submit("ac catalog 3 8 7", "Ans IntDiv 7", "2");
  await submit("catalog fraction 8 3", "Ans≤3", "1");
  await submit("ac 5", "5", "5");
  await submit("ac catalog 6 5", "Ans!", "120");
  await keys("ac 1 plus 9");
  await input.evaluate(f => f.select());
  await keys("catalog 6 2");
  assert.equal(await input.inputValue(), "(1+9) nCr ");
  await input.press("Control+z");
  assert.deepEqual(await input.evaluate(f => [f.value, f.selectionStart, f.selectionEnd]), ["1+9", 0, 3]);
  await input.press("Control+y");
  await submit("3", "(1+9) nCr 3", "120");
  // A same-turn submission forces the dependent operator to wait for EXE.
  const immediate = sequence => page.evaluate(ids => {
    for (const id of ids) document.querySelector('[data-key-id="' + id + '"]').click();
  }, sequence.split(" "));
  for (const [sequence, source, answer] of [
    ["ac 1 0 exe catalog 6 1 3 exe", "Ans nPr 3", "720"],
    ["ac 5 exe exp10 3 exe", "Ansᴇ(3)", "5000"],
    ["ac 1 7 exe catalog 3 9 7 exe", "Ans Rmdr 7", "3"],
  ]) {
    const count = (await state()).worksheet.length;
    await immediate(sequence);
    await settled(count + 2, source, answer);
  }
  const before = await state();
  await immediate("ac 1 divide 0 exe catalog 6 1 2 exe");
  await page.waitForSelector('#sciExprInput[aria-invalid="true"]');
  assert.deepEqual((await state()).worksheet, before.worksheet);
  assert.equal(await input.inputValue(), "1/0");
}

export async function verifyCatalogOperators(browser, server) {
  for (const lang of ["en", "ar"])
    for (const touch of [false, true]) await profile(browser, server, lang, touch, catalogKeys);
  await profile(browser, server, "en", false, catalogEdges);
}

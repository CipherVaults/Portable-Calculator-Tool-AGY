import assert from "node:assert/strict";

// Exercise the actual calculator keys. Check both the visible selection
// and the submitted expression because a valid number can hide a wrong edit.
async function cursorProfile(browser, server, lang, touch) {
  const context = await browser.newContext({
    viewport: touch ? { width: 414, height: 896 } : { width: 1410, height: 1000 },
    hasTouch: touch, reducedMotion: "reduce",
  });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  const input = page.locator("#sciExprInput");
  const keys = async sequence => {
    for (const id of sequence.split(" ")) {
      const key = page.locator('[data-key-id="' + id + '"]');
      if (touch) await key.tap();
      else await key.click();
    }
  };
  const caret = async (value, from, to = from, slot) => {
    const data = await input.evaluate(f => {
      const view = document.getElementById("sciNatural");
      return [f.value, f.selectionStart, f.selectionEnd, view.getAttribute("aria-label"),
        view.querySelector(".is-current")?.dataset.mathSlot, f.getAttribute("aria-description")];
    });
    assert.deepEqual(data.slice(0, 4), [value, from, to, value]);
    if (slot !== undefined) {
      assert.equal(data[4], slot);
      assert(data[5]?.length > 0);
    }
  };
  let count = 0;
  async function submit(source, expected) {
    assert.equal(await input.inputValue(), source);
    await keys("exe");
    await page.waitForFunction(n => {
      const d = JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document;
      return document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true" ||
        (document.documentElement.dataset.sessionState === "saved" && d?.calculator.evaluated &&
         d.worksheet.length === n);
    }, ++count);
    assert.notEqual(await input.getAttribute("aria-invalid"), "true", source + " " + await page.locator("#sciError").innerText());
    const row = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.worksheet.at(-1));
    assert.equal(row.source, source);
    assert(Math.abs(Number(row.value) - expected) <= 1e-10, source + " = " + row.value);
    if (expected === 12.5) assert.equal(row.exact, "25/2");
  }
  try {
    const digits = lang === "ar" ? "arabic-indic" : "latin";
    await page.goto(server.url + "/?view=scientific&lang=" + lang + "&digits=" + digits);
    await page.waitForSelector("html[data-engine-ready=true]");
    assert.deepEqual(await page.locator("html").evaluate(el => [el.lang, el.dir, el.dataset.digits]),
      [lang, lang === "ar" ? "rtl" : "ltr", digits]);
    await keys("radical 3 power 2 right");
    await caret("sqrt(3^(2))", 10, 10, "radicand");
    await keys("plus 1 6");
    await submit("sqrt(3^(2)+16)", 5);
    await keys("ac fraction 2 power 3 right");
    await caret("((2^(3))/(□))", 7, 7, "numerator");
    await keys("plus 1 down 3");
    await submit("((2^(3)+1)/(3))", 3);
    await keys("ac catalog 1 1 var-x power 3 right");
    await caret("derivative(x^(3),□)", 16, 16, "argument");
    await keys("plus 4 var-x square plus var-x minus 6 right 3");
    await submit("derivative(x^(3)+4x^2+x-6,3)", 52);
    await keys("ac fraction 7 down 6 left left");
    await caret("((7)/(6))", 3, 3, "numerator");
    await keys("5");
    await submit("((75)/(6))", 12.5);

    // Deleting an empty limit must leave both the formula and the
    // other limit intact. The caret retreats without adding an edit.
    await keys("ac catalog 1 3 2 var-x square right 1 right delete");
    await caret("integral(2x^2,1,□)", 15, 15, "lower");
    await input.press("Control+z");
    assert.equal(await input.inputValue(), "integral(2x^2,□,□)");
    await input.press("Control+y");
    await caret("integral(2x^2,1,□)", 15, 15, "lower");
    await keys("right 2");
    await submit("integral(2x^2,1,2)", 14 / 3);

    // Basic App Operations, guide v2.20. Move across the slots of 1 + 7/6.
    const fraction = "1+((7)/(6))";
    await keys("ac 1 plus fraction 7 down 6");
    for (const at of [8, 5, 4, 2]) {
      await keys("left");
      await caret(fraction, at);
    }
    await keys("shift delete radical");
    const wrapped = "1+sqrt(((7)/(6)))";
    await caret(wrapped, wrapped.length);
    await input.press("Control+z");
    await caret(fraction, 2);
    await input.press("Control+y");
    await submit(wrapped, 1 + Math.sqrt(7 / 6));

    // A focused keyboard should retrace the same path in both directions.
    const nested = "sqrt(3^(2))";
    await keys("ac radical 3 power 2 right right");
    await caret(nested, 11);
    for (const [direction, stops] of [
      ["ArrowLeft", [10, 9, 8, 6, 5, 0]], ["ArrowRight", [5, 6, 8, 9, 10, 11]],
    ]) for (const at of stops) {
      await input.press(direction);
      await caret(nested, at);
    }
    await keys("ac 1 plus fraction 7 down 6 right plus 4");
    await input.evaluate(f => f.setSelectionRange(2, 11, "backward"));
    await keys("shift delete radical");
    assert.equal(await input.inputValue(), wrapped + "+4");
    await input.press("Control+z");
    await caret(fraction + "+4", 2, 11);
    assert.equal(await input.evaluate(f => f.selectionDirection), "backward");

    // INS applies to the next template. A plain digit or operator has
    // no argument and must not overwrite the operand to the right.
    await keys("ac 1 plus fraction 7 down 6 left left left left shift delete 9");
    await caret("1+9((7)/(6))", 3);
    await input.press("Control+z");
    await caret(fraction, 2);
    await keys("shift delete plus");
    await caret("1++((7)/(6))", 3);
    await input.press("Control+z");
    await keys("shift delete square");
    assert.equal(await input.inputValue(), fraction + "^2");
    await input.press("Control+z");
    await caret(fraction, 2);
    await keys("shift delete catalog 9 1");
    assert.equal(await input.inputValue(), "1+(((7)/(6)))[cm]→[in]");
    await input.press("Control+z");
    await caret(fraction, 2);

    // The final plus keeps the parser in text mode. Wrapping must
    // still include the entire exponential literal.
    await input.fill("1+2e-3+");
    await input.evaluate(f => f.setSelectionRange(2, 2));
    await keys("shift delete radical");
    assert.equal(await input.inputValue(), "1+sqrt(2e-3)+");
    await input.press("Control+z");
    await caret("1+2e-3+", 2);
    const capacity = await input.evaluate(f => f.maxLength);
    const full = "1+7".padEnd(capacity, " ");
    await input.fill(full);
    await input.evaluate(f => f.setSelectionRange(2, 2));
    await keys("shift delete radical");
    await caret(full, 2);

    // A shared boundary must not expose the hidden '(' of a radical
    // or put the caret between the two opening parentheses of a fraction.
    await keys("ac radical 3 power 2 left left left delete");
    await caret(nested, 0);
    await keys("ac fraction 7 down 6 right square");
    const squared = "((7)/(6))^2";
    for (const [direction, stops] of [
      ["left", [10, 9, 7, 6, 3, 2, 0]], ["right", [2, 3, 6, 7, 9, 10, 11]],
    ]) for (const at of stops) {
      await keys(direction);
      await caret(squared, at);
    }

    // Return from the exponent to a still-empty grouped base.
    await keys("ac power right 3 left left");
    await caret("(□)^(3)", 1, 2, "base");
    await keys("delete");
    await caret("(□)^(3)", 5, 5, "exponent");
    await keys("left 2");
    await submit("(2)^(3)", 8);
    await keys("ac power delete");
    assert.equal(await input.inputValue(), "");

    // A leading empty slot and a filled trailing one must not lose data.
    await keys("ac fraction down 6 up delete");
    assert.equal(await input.inputValue(), "((□)/(6))");
    await keys("ac shift radical 3 right delete");
    assert.equal(await input.inputValue(), "root(□,3)");
    await keys("ac fraction 7 down 6 left delete");
    await caret("((7)/(6))", 3, 3, "numerator");
    await keys("ac fraction 7 down 6 right delete");
    await caret("((7)/(6))", 7, 7, "denominator");
    await keys("delete delete");
    assert.equal(await input.inputValue(), "7");
    // Keep the whole-to-numerator replacement shortcut in a mixed number.
    await keys("ac shift fraction 2 right 1 down 4");
    const whole = page.locator('#sciNatural [data-math-slot="whole"]');
    if (touch) await whole.tap();
    else await whole.click();
    await keys("8 right 3 down 5");
    assert.equal(await input.inputValue(), "((8)+(3)/(5))");
    assert.deepEqual(errors, []);
    console.log("Natural cursor OK", lang, touch ? "414 touch" : "desktop", count, "saved calculations");
  } finally {
    await context.close();
  }
}

export async function verifyNaturalCursor(browser, server) {
  for (const lang of ["en", "ar"])
    for (const touch of [false, true]) await cursorProfile(browser, server, lang, touch);
}

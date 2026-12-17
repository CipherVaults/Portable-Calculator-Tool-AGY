/** Check both representations of a real worksheet through its physical keys and clickable slots. */
export async function verifyNaturalEditor(page) {
  const click = (selector) =>
    page.evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const key = (id) => click('[data-key-id="' + id + '"]');
  const expr = "document.getElementById('sciExprInput')";
  const set = async (value, start = value.length, end = start) =>
    page.evaluate(`(()=>{
    const f=${expr};f.value=${JSON.stringify(value)};f.dispatchEvent(new Event('input',{bubbles:true}));
    f.focus();f.setSelectionRange(${start},${end});})()`);
  const source = (v) => page.waitFor(expr + ".value===" + JSON.stringify(v));
  const selection = (v) =>
    page.waitFor(
      `(()=>{const f=${expr};return f.value.slice(f.selectionStart,f.selectionEnd)===${JSON.stringify(v)};})()`,
    );
  const slot = (name) => click('#sciNatural [data-math-slot="' + name + '"]');
  const keyboard = (key, modifiers = 0) =>
    page.send("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers });
  await click("#tabScientificBtn");
  await key("home");
  await click('#sciHomeGrid [data-app="calculate"]');
  if (await page.evaluate("document.querySelector('#card-scientific').dataset.lcdTab!=='worksheet'"))
    await key("prev");
  // The fraction key groups both boxes as a single operand. The
  // additional parentheses must survive Undo, Redo and History.
  await set("1+23");
  await key("fraction");
  await source("1+((23)/(□))");
  await selection("□");
  await key("radical");
  await source("1+((23)/(sqrt(□)))");
  await key("9");
  await source("1+((23)/(sqrt(9)))");
  await key("up");
  await selection("23");
  await key("6");
  await source("1+((6)/(sqrt(9)))");
  await key("exe");
  await page.waitFor("document.getElementById('sciDisplay').textContent==='3'");
  await slot("radicand");
  await selection("9");
  await set("1+2", 0, 3);
  await key("power");
  await source("(1+2)^(□)");
  await key("2");
  await key("exe");
  await page.waitFor("document.getElementById('sciDisplay').textContent==='9'");
  await set("");
  await key("fraction");
  await key("1");
  await key("down");
  await selection("□");
  await key("3");
  await source("((1)/(3))");
  await keyboard("z", 2);
  await source("((1)/(□))");
  await selection("□");
  await keyboard("y", 2);
  await source("((1)/(3))");
  await slot("denominator");
  await key("delete");
  await source("((1)/(□))");
  await key("delete");
  await source("1");
  await set("");
  await key("catalog");
  await page.evaluate(
    'Array.from(document.querySelectorAll("#sciLcdMenu button")).find(b=>b.textContent.includes("Calculus")).click()',
  );
  await page.evaluate(
    'Array.from(document.querySelectorAll("#sciLcdMenu button")).find(b=>b.textContent.startsWith("integral(")).click()',
  );
  await selection("□");
  await key("var-x");
  await key("square");
  await key("down");
  await selection("x");
  await key("down");
  await selection("□");
  await key("0");
  await slot("upper");
  await key("3");
  await source("integral(x^2,0,3)");
  await key("exe");
  await page.waitFor("document.getElementById('sciDisplay').textContent==='9'");
  for (const [value, first, dir, expected] of [
    ["integral(x^2,0,1)", "integrand", "up", "1"],
    ["derivative(x^2,2)", "argument", "down", "2"],
    ["sum(k^2,1,4)", "lower", "up", "k^2"],
    ["log(8,2)", "argument", "down", "2"],
    ["exp(2)", "exponent", null, "2"],
  ]) {
    await set(value);
    await slot(first);
    if (dir) await key(dir);
    await selection(expected);
    await page.waitFor(
      "document.getElementById('sciNatural').getAttribute('aria-label')===" + JSON.stringify(value),
    );
  }
  const choose = (label) => page.evaluate(
    'Array.from(document.querySelectorAll("#sciLcdMenu button")).find(b=>b.textContent.includes(' +
    JSON.stringify(label) + ')).click()');
  const decimal = (expected) => page.waitFor(
    "document.getElementById('sciDisplay').textContent.replaceAll(',','')===" + JSON.stringify(expected));
  for (const [choice, entry, value] of [
    ["×10^(□)", "100/2*10^(2)", "5000"],
    ["a ᴇ n", "100/2ᴇ2", "0.5"],
    ["(a × 10ⁿ)", "100/2ᴇ(2)", "0.5"],
  ]) {
    await key("settings");
    await choose("×10ˣ");
    await choose(choice);
    await set("100/2");
    await key("exp10");
    await key("2");
    await source(entry);
    if (choice === "(a × 10ⁿ)") {
      await page.waitFor("document.querySelector('#sciNatural [data-math-slot=exponent]')?.textContent==='2'");
      await key("right");
      await selection("");
    }
    await key("exe");
    await decimal(value);
  }
  // SHIFT + ends one component at a time (guide pp. 21, 289 and 300).
  const dms = async () => { await key("shift"); await key("plus"); };
  const posted = (input, expected) => page.waitFor(
    '((c)=>c?.evaluated && c.expression===' + JSON.stringify(input) +
    ' && c.canonical===' + JSON.stringify(expected) +
    ')(JSON.parse(localStorage.getItem("pcalc:instrument:main"))?.document?.calculator)',
  );
  await set("1");
  await dms();
  await source("1°");
  await key("1");
  await key("5");
  await dms();
  await source("1°15°");
  await key("exe");
  await posted("1°15°", "1.25");
  await set("1°30°");
  await key("square");
  await source("(1°30°)^2");
  await key("exe");
  await posted("(1°30°)^2", "2.25");
  await set("1°30°");
  await key("fraction");
  await key("3");
  await source("((1°30°)/(3))");
  await key("exe");
  await posted("((1°30°)/(3))", "0.5");
  await set("2^1°30°");
  await slot("exponent");
  await selection("1°30°");
  await set("");
  for (const digit of ["1", "2", "3"]) {
    await key(digit);
    await key("exp10");
    await key("2");
    await key("right");
    await dms();
  }
  const sexagesimal = "1ᴇ(2)°2ᴇ(2)°3ᴇ(2)°";
  await source(sexagesimal);
  await key("exe");
  await posted(sexagesimal, "103.4166666666666666666666666666667");
  // The approximate key applies only to this submission.
  await set("1/3");
  await key("exe");
  await page.waitFor("document.getElementById('sciExactDisplay').getAttribute('aria-label')==='1/3'");
  await key("shift");
  await key("exe");
  await page.waitFor("!document.getElementById('sciDisplay').hidden && document.getElementById('sciExactDisplay').hidden");
  await key("exe");
  await page.waitFor("!document.getElementById('sciExactDisplay').hidden && document.getElementById('sciExactDisplay').getAttribute('aria-label')==='1/3'");
}

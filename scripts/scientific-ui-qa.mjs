/* Drive the same localized controls that a user submits through the WASM bridge. */
export async function verifyScientificUi(page) {
  const click = async (id) => page.evaluate("document.getElementById(" + JSON.stringify(id) + ").click()");
  const set = async (id, value, event = "input") =>
    page.evaluate(`(() => {
    const field = document.getElementById(${JSON.stringify(id)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles:true }));
  })()`);
  const result = 'document.getElementById("sciWorkResult")';
  const submit = async (panel, expectation) => {
    await click("sci-" + panel + "-submit");
    await page.waitFor(expectation);
  };
  await click("tabScientificBtn");
  await click("sciSoft1");
  await page.evaluate('document.querySelector("[data-run-kind=real]").click()');
  await set("sciExprInput", "sqrt(8)/3 + 2^3");
  await page.waitFor(
    '[".book-fraction",".book-radicand","sup"].every(s => document.querySelector("#sciNatural " + s))',
  );
  await set("sciExprInput", "1/3");
  await click("sciEvalBtn");
  await page.waitFor(
    '!document.getElementById("sciExactToggle").disabled && document.getElementById("sciDisplay").textContent === "0." + "3".repeat(34)',
  );
  await click("sciExactToggle");
  await page.waitFor(
    'document.querySelector("#sciExactDisplay:not([hidden]) .book-fraction")?.textContent === "13"',
  );
  await set("sciExprInput", "sqrt(8)");
  await page.waitFor('document.getElementById("sciExactToggle").disabled');
  await click("sciEvalBtn");
  await page.waitFor(
    'document.querySelector("#sciExactDisplay:not([hidden]) .book-radicand")?.textContent === "2"',
  );
  await click("sciExactToggle");

  await page.evaluate('document.querySelector("[data-run-kind=calculus]").click()');
  await set("sci-calculus-action", "integral", "change");
  await submit("calculus", "Math.abs(Number(" + result + ".textContent)-1/3)<1e-10");
  await set("sci-calculus-action", "sum", "change");
  await submit("calculus", result + '.textContent === "385"');
  await page.evaluate('document.querySelector("[data-run-kind=complex]").click()');
  await submit("complex", result + '.textContent === "3 + i"');

  await page.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "F3",
    code: "F3",
    windowsVirtualKeyCode: 114,
    modifiers: 1,
  });
  await page.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "F3",
    code: "F3",
    windowsVirtualKeyCode: 114,
    modifiers: 1,
  });
  await page.waitFor('document.getElementById("sciSoft3").getAttribute("aria-selected") === "true"');
  await set("graphTableStart", "1");
  await set("graphTableEnd", "-1");
  await set("graphTableStep", "-1");
  await click("graphTableUpdateBtn");
  await page.waitFor(
    'document.querySelectorAll("#graphTableBody tr").length === 3 && document.getElementById("graphTableHead").textContent.includes("dY1/dx")',
  );
  await set("graphTableStep", "0");
  await click("graphTableUpdateBtn");
  await page.waitFor(
    '!document.getElementById("graphTableError").classList.contains("hidden") && document.getElementById("graphTableCopyCsvBtn").disabled',
  );
  await set("graphTableStart", "-5");
  await set("graphTableEnd", "5");
  await set("graphTableStep", "1");
  await click("graphTableUpdateBtn");

  await click("sciSoft4");
  await submit(
    "equation",
    result +
      '.querySelectorAll(".book-results > span").length === 2 && ' +
      result +
      '.textContent.includes("i")',
  );
  await set("sci-equation-action", "linear", "change");
  await set("sci-equation-size", "3", "change");
  await submit("equation", result + '.querySelector(".book-matrix")?.textContent === "123"');
  await click("sciSoft5");
  await set("sci-matrix-action", "det", "change");
  await set("sci-matrix-A00", "3");
  await submit("matrix", result + '.textContent === "3"');
  await set("sci-matrix-action", "cross", "change");
  await submit("matrix", result + '.querySelector(".book-matrix")?.textContent === "001"');

  await click("sciSoft6");
  await submit(
    "stat",
    result +
      '.querySelectorAll(".book-stats dt").length === 11 && ' +
      result +
      '.querySelector(".book-stats dd")?.textContent === "5"',
  );
  await set("sci-stat-action", "normalCdf", "change");
  await submit("stat", result + '.textContent === "0.5"');
  await set("sci-stat-action", "binomialPmf", "change");
  await submit("stat", "Math.abs(Number(" + result + ".textContent)-0.24609375)<1e-12");

  const original = await page.evaluate("({width:window.innerWidth,height:window.innerHeight})");
  await page.setViewport({ width: 390, height: 844, mobile: true });
  for (let f = 1; f <= 6; f++) {
    await click("sciSoft" + f);
    if (!(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))) {
      throw new Error("390px horizontal overflow on Scientific F" + f);
    }
  }
  await page.setViewport(original);
  await click("sciSoft1");
  await page.evaluate('document.querySelector("[data-run-kind=real]").click()');
}

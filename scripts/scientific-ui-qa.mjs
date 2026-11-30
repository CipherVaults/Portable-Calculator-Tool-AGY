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

  // Drive the visible History buttons, including restored Ans, edited cells,
  // plot bounds and F3's descending signed step. No test-only restore path.
  const historyRow = async (value, expression = "") => {
    const lookup = '[...document.querySelectorAll("#historyList .history-item")].find(r => r.querySelector(".history-result").textContent === '
      + JSON.stringify(value) + ' && r.querySelector(".history-inputs").textContent.includes(' + JSON.stringify(expression) + '))';
    await page.waitFor(lookup + " !== undefined");
    return await page.evaluate(lookup + ".dataset.entryId");
  };
  const restore = id => page.evaluate('document.querySelector(' + JSON.stringify('[data-entry-id="' + id + '"] [title="Edit & re-run"]') + ').click()');
  const selected = f => 'document.getElementById("sciSoft' + f + '").getAttribute("aria-selected") === "true"';
  await set("sciExprInput","17/3");
  await click("sciEvalBtn");
  await page.waitFor('document.getElementById("sciDisplay").textContent.startsWith("5.666")');
  await click("sciToolsKey");
  await set("sciToolsFormat","NORM","change");
  await click("sciToolsKey");
  for (const [index, value] of ["17/3","5 2/3","5."+"6".repeat(32)+"7","5."+"6".repeat(32)+"7 × 10^0","5."+"6".repeat(32)+"7 × 10^0"].entries()) {
    await click("sciFormatKey");
    await page.waitFor(index < 2 ? 'document.getElementById("sciExactDisplay").getAttribute("aria-label") === ' + JSON.stringify(value)
      : 'document.getElementById("sciDisplay").textContent === ' + JSON.stringify(value));
  }
  await click("sciToolsKey");
  await set("sciToolsFormat","NORM","change");
  await click("sciToolsKey");
  await set("sciExprInput","2+4");
  await page.evaluate('document.getElementById("sciExprInput").focus(); document.getElementById("sciExprInput").setSelectionRange(3,3)');
  await click("sciCursorLeft");
  await page.evaluate('document.querySelector("[data-sci-value=\'3\']").click()');
  await page.waitFor('document.getElementById("sciExprInput").value === "2+34"');
  await set("sciExprInput","2+");
  await click("sciCatalogKey");
  await page.evaluate('const token = [...document.querySelectorAll("#sciDrawer button")].find(b=>b.textContent.startsWith("det(")); token.closest("details").open=true; token.click()');
  await click("sciEvalBtn");
  await page.waitFor('document.getElementById("sciDisplay").textContent === "3"');
  await set("sciExprInput","10+Ans");
  await click("sciEvalBtn");
  const runId = await historyRow("13","10+Ans");
  await set("sciExprInput","90");
  await click("sciEvalBtn");
  await page.waitFor('document.getElementById("sciDisplay").textContent === "90"');
  await restore(runId);
  await page.waitFor(selected(1) + ' && document.getElementById("sciDisplay").textContent === "13"');

  await click("sciSoft2");
  await set("graphXMin","-23");
  await click("graphApplyBoundsBtn");
  await click("graphSaveHistoryBtn");
  const latestGraph = '[...document.querySelectorAll(".history-item")].find(r=>r.querySelector(".history-result").textContent.includes("curve") && !r.querySelector(".history-tag"))';
  await page.waitFor(latestGraph + " !== undefined");
  const graphId = await page.evaluate(latestGraph + ".dataset.entryId");
  await set("graphXMin","-9");
  await click("graphApplyBoundsBtn");
  await click("sciSoft1");
  await restore(graphId);
  await page.waitFor(selected(2) + ' && document.getElementById("graphXMin").value === "-23"');
  // Save immediately, before the debounce can refresh the minimum of the previous curve.
  await page.evaluate('document.querySelector("#graphPresetsBar [data-graph-preset=parabola]").click()');
  await page.evaluate('const min = document.querySelector("#graphSolveBar [data-solve=min]"); if(min.getAttribute("aria-pressed") !== "true") min.click()');
  await page.waitFor('graphSolveResult.textContent.includes(", -4)")');
  await page.evaluate('const field = document.querySelector("#graphFnList .graph-fn-input"); field.value="x^2+17"; field.dispatchEvent(new Event("input",{bubbles:true})); graphSaveHistoryBtn.click()');
  await page.waitFor('[...document.querySelectorAll(".history-item")].some(r=>r.querySelector(".history-inputs").textContent.includes("x^2+17") && r.querySelector(".history-result").textContent.includes(", 17)"))');
  await click("sciSoft3");
  await set("graphTableStart","4");
  await set("graphTableEnd","-2");
  await set("graphTableStep","-2");
  await click("graphTableUpdateBtn");
  const tableId = await historyRow("Table · 4");
  await set("graphTableStep","1");
  await click("sciSoft1");
  await restore(tableId);
  await page.waitFor(selected(3) + ' && document.getElementById("graphTableStep").value === "-2" && document.querySelectorAll("#graphTableBody tr").length === 4');

  for (const [f, kind, op, field, value, expected] of [
    [4,"equation","linear","b00","41","[41, 2, 3]"],
    [5,"matrix","det","A00","27","27"],
    [5,"matrix","dot","u01","9","9"],
    [6,"stat","summary","values","2, 8, 12",null],
  ]) {
    await click("sciSoft" + f);
    await set("sci-"+kind+"-action",op,"change");
    const input = "sci-"+kind+"-"+field;
    await set(input,value);
    await click("sci-"+kind+"-submit");
    const expr = expected === null ? 'document.querySelector(".history-item .history-inputs")?.textContent.includes("2, 8, 12")'
      : 'document.querySelector(".history-item .history-result")?.textContent === ' + JSON.stringify(expected);
    await page.waitFor(expr);
    const id = await page.evaluate('document.querySelector(".history-item").dataset.entryId');
    await set(input,"0");
    await click("sciSoft1");
    await restore(id);
    await page.waitFor(selected(f) + ' && document.getElementById(' + JSON.stringify(input) + ').value === ' + JSON.stringify(value) + ' && ' + result + '.textContent.length > 0');
  }
  await click("sciSoft1");
  await click("sciToolsKey");
  await set("sciToolsComplex","polar","change");
  await click("sci-complex-submit");
  await page.waitFor(result + '.textContent.includes("∠")');
  await click("sciToolsKey");
  await set("sciToolsComplex","real","change");
}

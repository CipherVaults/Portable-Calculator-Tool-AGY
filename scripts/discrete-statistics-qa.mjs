import assert from "node:assert/strict";

// Enter decimal text through the same lists and localized fields a user sees.
// Check both renderings. Merely testing the post-conversion request would
// miss a dropped digit and could give the wrong group count a passing grade.
export async function checkDiscrete({ g, list, local, lang, numericText, asNumber, messages }) {
  const label = d => "1000000000000000" + d;
  const issue = "1.00000000000000001";
  const tableSeparator = lang === "ar" ? "؛" : ["ja", "zh-Hans"].includes(lang) ? "；" : ";";
  const both = [g.pane, g.lcd];
  const checks = { rejected: [], valid: [] };
  const fields = async entries => {
    for (const [key, value] of Object.entries(entries)) await g.edit(key, value);
  };
  const reject = async (name, item = true) => {
    await g.action("run").click();
    for (const scope of both) {
      const warning = scope.locator(".stat-error");
      await warning.waitFor({ state: "attached" });
      const text = await warning.textContent();
      if (name === "table-count") assert(text.includes(messages["sci.column"]) && text.includes(messages["lab.wholeCount"]), text);
      if (item) assert(text.includes(messages["bundle.list"]) || text.includes(messages["lab.row"]), text);
      assert(!text.includes("{{") && !text.includes("domain_error"), text);
      assert.equal(await scope.locator(".stat-result").count(), 0, name);
    }
    checks.rejected.push(name);
  };
  const run = async name => {
    await g.run();
    checks.valid.push(name);
  };

  await g.tab("lists");
  await list(1, [label(0), "1e16", label(1), label(1) + ".0", label(2), label(2)]);
  await list(2, [0, 2, 10, 12, 20, 22]);
  await list(3, ["-0", "1", "0.0", "1.0", "0", "10e-1"]);
  await list(4, [0, 2, 10, 13, 20, 22]);
  await list(5, [0, 1, 0, issue]);
  await list(6, ["-0", "1.0", "0", "10e-1"]);
  await list(7, ["0.5", "0.5", "0.5", "0.5"]);
  await list(8, [1, 2, 3, 4]);
  await list(9, [1, 2, 2, 5]);
  // Reject a fractional row without committing it as an editor selection.
  await g.edit("row", local("2.00000000000000001"));
  await g.field("row").blur();
  await g.pane.locator(".stat-error").waitFor();
  assert.equal(asNumber(await g.field("row").inputValue()), 1);
  await g.edit("row", local("20e-1"));
  await g.field("row").blur();
  assert.equal(asNumber(await g.field("value").inputValue()), 2);

  await g.tab("tests");
  await fields({ test: "anova1", sample: 1, sample2: 2, welch: 0 });
  await run("anova1");
  for (const scope of both) {
    const f = asNumber(await scope.locator('[data-stat-result="statistic"]').textContent());
    assert.equal(f, 100);
  }
  await fields({ test: "anova2", sample: 1, sample2: 3, values: 4 });
  await run("anova2");
  for (const scope of both) {
    const table = scope.locator('[data-stat-table="interaction"]');
    const keys = await table.locator("thead bdi").allTextContents();
    assert.deepEqual(keys.slice(1).map(numericText), [label(0), label(1), label(2)]);
    const positions = await table.locator("thead bdi").evaluateAll(nodes =>
      nodes.map(n => n.getBoundingClientRect().left));
    assert(positions.every((x, i) => !i || x > positions[i-1]), "The table must follow the graph from left to right");
    const names = await table.locator('tbody th bdi').allTextContents();
    assert.deepEqual(names.map(numericText), ["0", "1"]);
    assert.deepEqual((await table.locator("tbody td").allTextContents()).map(asNumber), [0, 10, 20, 2, 13, 22]);
    const labels = await table.locator("thead small").allTextContents();
    const ticks = await scope.locator('svg[data-stat-plot^="interaction"] text').evaluateAll(nodes =>
      nodes.filter(n => n.textContent.startsWith("A[")).map(n => {
        const { x, width } = n.getBBox();
        return [n.textContent, x, x + width];
      }));
    assert.equal(labels.length, 3);
    assert.deepEqual(ticks.map(t => t[0]), labels);
    assert(ticks.every(([, x, right], i) => x >= 0 && right <= 440 && (!i || ticks[i-1][2] < x)), JSON.stringify(ticks));
    const f = asNumber(await scope.locator('[data-stat-table="anova"] tbody tr').first().locator("td").nth(3).textContent());
    assert(Math.abs(f - 1201) < 1e-8, String(f));
  }
  const chooseLine = g.pane.locator('[data-stat-series="1"]');
  const checkedFields = async scope => {
    const table = scope.locator('[data-stat-table="interaction"]');
    return [await table.textContent(), await scope.locator('[data-stat-result="statistic"]').textContent()];
  };
  const before = await Promise.all(both.map(checkedFields));
  for (const active of [true, false]) {
    if (active) await chooseLine.click();
    else await chooseLine.press("Space");
    for (const [j, scope] of both.entries()) {
      const buttons = scope.locator("[data-stat-series]");
      assert.equal(await buttons.nth(1).getAttribute("aria-pressed"), String(active));
      assert.equal(await buttons.nth(1).getAttribute("aria-description"), messages["lab.isolate"]);
      const marks = scope.locator('[data-stat-layer="interaction"]');
      assert.equal(await scope.locator('[data-stat-layer="interaction"]:visible').count(), active ? 1 : 2);
      const legendShapes = await buttons.locator(".stat-group-point").evaluateAll(
        nodes => nodes.map(n => n.getAttribute("d")));
      assert.equal(new Set(legendShapes).size, 2);
      for (let i = 0; i < 2; i++)
        assert.equal(await marks.nth(i).locator(".stat-group-point").first().getAttribute("d"), legendShapes[i]);
      assert.equal(await scope.locator('[data-stat-table="interaction"] tr[aria-current]').count(), +active);
      assert.deepEqual(await checkedFields(scope), before[j]);
    }
  }
  // The second factor can also carry long identifiers. Its row headings
  // and legend must match the exact second column and preserve their order.
  await fields({ sample: 3, sample2: 1 });
  await run("anova2-reversed");
  for (const scope of both) {
    const names = await scope.locator('[data-stat-table="interaction"] tbody th bdi').allTextContents();
    assert.deepEqual(names.map(numericText), [label(0), label(1), label(2)]);
    const legend = (await scope.locator(".stat-legend [data-stat-series] bdi").allTextContents()).map(numericText);
    assert.deepEqual(legend, names.map(v => "B = " + numericText(v)));
  }

  await fields({ test: "propZ1", source: "list", sample: 5, freq1: 0, nullProp: local("0.5") });
  await reject("non-binary");
  await fields({ sample: 6 });
  await run("binary");
  await fields({ test: "regT", sample: 8, sample2: 9, freq1: 5 });
  await reject("regression-weight");
  await fields({ freq1: 0 });
  await run("regression");
  await fields({ test: "chiGof", sample: 5, sample2: 7, df: "" });
  await reject("observed");
  await fields({ sample: 6, df: local(issue) });
  await reject("df", false);
  await fields({ df: local("20e-1") });
  await run("fractional-expectations");
  const table = v => ["1", "2"].map(local).join(" ") + tableSeparator + [v, "2"].map(local).join(" ");
  await fields({ test: "chiInd", table: table(issue) });
  await reject("table-count");
  await fields({ table: table("3.0") });
  for (const scope of both) {
    assert.equal(await scope.locator(".stat-error").count(), 0, "Stale error after correction");
    assert.equal(await scope.locator('[data-stat-field="table"]').inputValue(), table("3.0"));
  }
  assert(await g.field("table").evaluate(n => n === document.activeElement));
  await run("table");
  assert(Math.abs(asNumber(await g.pane.locator('[data-stat-result="statistic"]').textContent()) - 8 / 15) < 1e-12);
  await g.tab("models");
  await fields({ model: "linearAxB", x: 8, y: 9, freq: 5 });
  await reject("model-weight");
  await fields({ freq: 0 });
  await run("model");
  await g.tab("chart");
  await fields({ slot: 1, "graph-kind": "histogram", "graph-x": 8, "graph-freq": 5 });
  await reject("chart-weight");
  await fields({ "graph-freq": 0 });
  await run("chart");
  return checks;
}

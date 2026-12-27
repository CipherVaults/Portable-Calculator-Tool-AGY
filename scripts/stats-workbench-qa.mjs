import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";

// Drive the shipped form and read the tables, labels and plot marks rendered for a user.
// No API responses, session internals or calculator controller objects are used.
export function statsDriver(page, mini = false) {
  const lcd = page.locator("#sciLcdViewport .stat-lcd");
  const pane = mini ? lcd : page.locator("#sciWbSolverPane .stat-companion");
  const action = (k) => pane.locator(`[data-stat-action="${k}"]`);
  const field = (k) => pane.locator(`[data-stat-field="${k}"]`);
  const tab = async (k) => {
    if (mini) {
      if ((await lcd.getAttribute("data-stat-tab")) === k) return;
      const index = ["lists", "setup", "models", "chart", "tests", "intervals", "parameters"].indexOf(k);
      assert(index >= 0, "Unknown Statistics tab");
      await page.locator('[data-key-id="tools"]').click();
      await page.locator("#sciLcdMenu button").nth(index).click();
    } else await action("tab-" + k).click();
  };
  async function reveal(node) {
    const parent = node.locator("xpath=ancestor::details[1]");
    if ((await parent.count()) && !(await parent.evaluate((n) => n.open)))
      await parent.locator("summary").first().click();
  }
  async function edit(k, v) {
    const control = field(k);
    await reveal(control);
    if ((await control.inputValue()) === String(v)) return;
    if (await control.evaluate((n) => n.tagName === "SELECT"))
      await control.selectOption({ value: String(v) });
    else await control.fill(String(v));
  }
  async function list(i, v) {
    await edit("list", i);
    await reveal(field("batch"));
    const raw = v.join(", ");
    if ((await field("batch").inputValue()) === raw) return;
    await field("batch").fill(raw);
    await action("saveList").click();
    await pane.locator(".stat-feedback").waitFor();
  }
  async function run() {
    await action("run").click();
    await pane.locator(".stat-result, .stat-error").first().waitFor();
    if (await pane.locator(".stat-error").count()) throw Error(await pane.locator(".stat-error").innerText());
    assert.equal(await lcd.locator(".stat-result").count(), 1);
    const surfaces = [pane, lcd];
    const signatures = await Promise.all(
      surfaces.map((scope) =>
        scope
          .locator(".stat-result svg.stat-plot")
          .evaluateAll((svgs) =>
            svgs.map((svg) => [
              svg.getAttribute("data-stat-plot"),
              svg.querySelectorAll(".stat-mark,.stat-line,.stat-area,.stat-bar,.stat-box,.stat-slice").length,
            ]),
          ),
      ),
    );
    assert.deepEqual(signatures[0], signatures[1], "LCD and companion plot marks differ");
    assert(
      signatures[0].every(([, count]) => count > 0),
      "Plot has no marks",
    );
  }
  return { pane, lcd, tab, action, field, edit, list, run, reveal };
}

async function prepare(g, c) {
  const r = c.req;
  const lists = {},
    fields = {};
  let tab;
  if (c.op === "stats.regression") {
    tab = "models";
    Object.assign(lists, { 1: r.x, 2: r.y, 4: r.frequency });
    Object.assign(fields, {
      model: r.model,
      x: 1,
      y: 2,
      freq: r.frequency ? 4 : 0,
      forecast: r.forecastAt ?? "",
    });
  } else if (c.op === "stats.chart") {
    tab = "chart";
    lists[1] = r.values;
    Object.assign(fields, { slot: 1, "graph-kind": r.kind, "graph-x": 1 });
    if (r.kind === "box") fields.outliers = Number(r.outliers ?? false);
    if (["histogram", "brokenLine"].includes(r.kind))
      Object.assign(fields, {
        start: r.start ?? "",
        width: r.width ?? "",
        overlay: Number(r.overlay ?? false),
      });
    if (r.kind === "bar") {
      lists[2] = r.series?.[0];
      lists[3] = r.series?.[1];
      fields.extraBar = lists[2] ? 2 : 0;
      fields.extraBar2 = lists[3] ? 3 : 0;
    }
    if (!["bar", "pie", "qq"].includes(r.kind)) {
      lists[4] = r.frequency;
      fields["graph-freq"] = r.frequency ? 4 : 0;
    }
  } else {
    tab = r.interval ? "intervals" : "tests";
    fields[r.interval ? "interval" : "test"] = r.kind;
    if (r.interval) fields.level = r.level ?? 0.95;
    else if (!/^(chi|anova)/.test(r.kind)) fields.alternative = r.alternative ?? "twoSided";
    if (r.kind === "chiInd") fields.table = r.table.map((row) => row.join(", ")).join("; ");
    if (r.kind === "chiGof") {
      Object.assign(lists, { 1: r.observed, 2: r.expected });
      Object.assign(fields, { sample: 1, sample2: 2, df: r.df ?? "" });
    }
    if (r.kind === "regT") {
      Object.assign(lists, { 1: r.x, 2: r.y, 4: r.freq });
      Object.assign(fields, { sample: 1, sample2: 2, freq1: r.freq ? 4 : 0 });
    }
    if (r.kind.startsWith("anova")) {
      Object.assign(lists, { 1: r.factorA, 2: r.factorB ?? r.values });
      Object.assign(fields, { sample: 1, sample2: 2 });
      if (r.factorB) {
        lists[3] = r.values;
        fields.values = 3;
      }
    }
    if (r.sample) {
      fields.source = r.sample.values ? "list" : "summary";
      for (const [suffix, index] of [
        ["", 1],
        ["2", 2],
      ]) {
        const sample = r["sample" + suffix];
        if (!sample) continue;
        if (sample.values) {
          lists[index] = sample.values;
          lists[index + 3] = sample.freq;
          fields["sample" + suffix] = index;
          fields["freq" + index] = sample.freq ? index + 3 : 0;
        } else {
          for (const k of ["n", "mean", "sd", "successes"])
            if (k in sample && !(k === "sd" && r.kind.startsWith("z"))) fields[k + suffix] = sample[k];
        }
        if (r.kind.startsWith("z")) fields["sigma" + suffix] = r["sigma" + suffix];
      }
      if (r.kind === "t2") fields.pooled = Number(r.pooled ?? false);
      if (!r.interval && ["z1", "t1", "t2", "z2", "propZ1"].includes(r.kind))
        fields[r.kind === "propZ1" ? "nullProp" : "nullMean"] = r.null ?? (r.kind === "propZ1" ? 0.5 : 0);
    }
  }
  await g.tab("lists");
  for (const [id, values] of Object.entries(lists)) if (values) await g.list(id, values);
  await g.tab(tab);
  for (const [k, v] of Object.entries(fields)) await g.edit(k, v);
  await g.run();
}

async function readOutputs(scope, checks) {
  // Open disclosure tables through their visible controls, then read cell text.
  const details = scope.locator(".stat-result details:not([open]) > summary");
  while (await details.count()) await details.first().click();
  const actual = await scope.locator(".stat-result").evaluate((root) => {
    const parse = (s) => {
      const value = s.trim().replaceAll("−", "-");
      return value === "—" ? null : value !== "" && Number.isFinite(Number(value)) ? Number(value) : value;
    };
    const fields = Object.fromEntries(
      [...root.querySelectorAll("[data-stat-result]")].map((n) => [
        n.dataset.statResult,
        parse(n.textContent),
      ]),
    );
    const tables = Object.fromEntries(
      [...root.querySelectorAll("[data-stat-table]")].map((n) => [
        n.dataset.statTable,
        [...n.tBodies[0].rows].map((row) => [...row.cells].map((c) => parse(c.textContent))),
      ]),
    );
    const coeffs = Object.entries(fields)
      .filter(([k]) => k.startsWith("coefficient"))
      .map(([, v]) => v);
    if (coeffs.length) fields.coefficients = coeffs;
    if (tables.fit) {
      fields.predictions = tables.fit.map((v) => v[1]);
      fields.residuals = tables.fit.map((v) => v[2]);
    }
    if (tables.anova) {
      const names = { A: "factorA", B: "factorB", "A × B": "interaction", Error: "error", Total: "total" };
      fields.rows = tables.anova.map(([name, ss, df, ms, f, p]) => ({
        source: names[name] ?? name,
        ss,
        df,
        ms,
        f,
        p,
      }));
    }
    if (tables.interaction) {
      const h = root.querySelector('[data-stat-table="interaction"]').tHead.rows[0];
      fields.interaction = {
        levelsA: [...h.cells].slice(1).map((n) => parse(n.textContent)),
        levelsB: tables.interaction.map((row) => row[0]),
        means: tables.interaction.map((row) => row.slice(1)),
      };
    }
    if ("regression.a" in fields)
      fields.regression = Object.fromEntries(
        Object.entries(fields)
          .filter(([k]) => k.startsWith("regression."))
          .map(([k, v]) => [k.slice(11), v]),
      );
    for (const [k, v] of Object.entries(tables)) {
      if (k === "outliers") fields[k] = v.flat();
      else if (k === "contributions") fields[k] = v.map((row) => row[1]);
      else if (k === "boxPlot") fields[k] = v[0];
      else if (k.startsWith("series")) (fields.series ??= [])[Number(k.slice(6))] = v;
      else if (!["fit", "anova", "interaction"].includes(k)) fields[k] = v;
    }
    for (const k of ["points", "overlay"])
      if (fields[k])
        fields[k].forEach((v, i) => {
          fields[k + "." + i] = v;
        });
    return fields;
  });
  return Object.fromEntries(Object.keys(checks).map((k) => [k, actual[k]]));
}

export async function runStatsUi(ui, cases) {
  const selected = cases.filter((c) => ["stats.chart", "stats.regression", "stats.inference"].includes(c.op));
  if (!selected.length) return;
  await ui.workspace("scientific");
  await ui.open("stat");
  const g = statsDriver(ui.page);
  await g.tab("lists");
  await g.edit("file", 6);
  for (const c of selected) {
    await ui.observe(
      c.id,
      c.equation,
      c.checks,
      async () => {
        await prepare(g, c);
        const desktop = await readOutputs(g.pane, c.checks),
          lcd = await readOutputs(g.lcd, c.checks);
        assert.deepEqual(desktop, lcd, "LCD and companion results differ");
        return desktop;
      },
      { absolute: c.atol, relative: c.rtol },
    );
  }
  const fit = selected.find((c) => c.op === "stats.regression");
  if (fit) {
    await ui.observe(
      "stats-save-regression",
      "Save residuals to List 26 and the fitted equation to graph y₆",
      [true, true],
      async () => {
        await prepare(g, fit);
        const residuals = (await readOutputs(g.pane, { residuals: [] })).residuals;
        const formula = await g.pane.locator(".stat-stored-expression").innerText();
        await g.edit("functionSlot", 6);
        await g.action("saveFunction").click();
        await g.edit("residualList", 26);
        await g.action("saveResiduals").click();
        await g.tab("lists");
        await g.edit("list", 26);
        await g.reveal(g.field("batch"));
        const saved = (await g.field("batch").inputValue()).split(",").map(Number);
        await ui.open("graph");
        await ui.tab("functions");
        const fn = await ui.page.locator('.lcd-content [data-graph-field="y5"]').inputValue();
        return [
          fn === formula,
          saved.length === residuals.length && saved.every((v, i) => Math.abs(v - residuals[i]) <= 1e-11),
        ];
      },
    );
  }
  await verifyStatsControls(ui, g);
  await ui.observe(
    "stats-fill-and-keypad",
    "Fill a list with a sequence, transform it into another list and edit its second cell with hardware keys",
    ["1, 4, 9, 16", "3, 6, 11, 18", "37"],
    async () => {
      await g.tab("lists");
      async function fill(list, formula, expectedLast) {
        await g.edit("list", list);
        await g.edit("formula", formula);
        await g.action("fill").click();
        await g.lcd.locator(`[data-stat-cell="${list},4"]`).filter({ hasText: expectedLast }).waitFor();
        await g.reveal(g.field("batch"));
        return g.field("batch").inputValue();
      }
      const first = await fill(20, "Seq(x²,x,1,4,1)", "16");
      const second = await fill(21, "List 20+2", "18");
      await g.lcd.locator('[data-stat-cell="21,1"]').click();
      await ui.key("down");
      await ui.key("3");
      await ui.key("7");
      await ui.key("exe");
      const chosen = g.lcd.locator('[data-stat-cell="21,2"]');
      await chosen.filter({ hasText: "37" }).waitFor();
      return [first, second, await chosen.innerText()];
    },
  );
  await verifyCsvDialects(ui, g);
  await verifyStatsLocales(ui);
}

async function verifyCsvDialects(ui, g) {
  await ui.observe(
    "stats-selected-csv",
    "Import a decimal-comma table at List 4 and export in both semicolon formats",
    ["1.25", "2.75", "85", "1.25;2.75;85", "1,25;2,75;85"],
    async () => {
      await g.tab("lists");
      await g.edit("file", 5);
      await g.list(6, [85]);
      await g.edit("list", 4);
      await g.edit("csvTarget", "list");
      await g
        .field("csv")
        .setInputFiles({
          name: "sample.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("A;B\r\n1,25;2,75\r\n3,5;4,5\r\n"),
        });
      await g.pane.locator('[data-stat-cell="4,1"]').filter({ hasText: "1.25" }).waitFor();
      const values = [];
      for (const id of [4, 5, 6]) {
        await g.edit("list", id);
        values.push(await g.field("value").inputValue());
      }
      for (const format of ["semicolon", "decimalComma"]) {
        await g.edit("csvFormat", format);
        const download = ui.page.waitForEvent("download");
        await g.action("export").click();
        const file = await download;
        const data = readFileSync(await file.path(), "utf8").split("\r\n")[1];
        values.push(data.split(";").slice(3, 6).join(";"));
      }
      await g.edit("csvTarget", "file");
      await g.edit("csvFormat", "comma");
      await g.edit("file", 6);
      return values;
    },
  );
}

async function verifyStatsControls(ui, g) {
  await ui.open("stat");
  await ui.observe(
    "stats-three-graphs",
    "Plot three fitted graphs and move the trace on the second graph",
    [3, 3, true, "2, 7", "2, 7"],
    async () => {
      await g.tab("lists");
      await g.list(1, [1, 2, 3, 4, 5]);
      await g.list(2, [2, 4, 6, 9, 12]);
      await g.list(3, [8, 7, 6, 4, 2]);
      await g.tab("chart");
      for (const [slot, kind, y] of [
        [1, "linearAxB", 2],
        [2, "quadratic", 3],
        [3, "linearABx", 3],
      ]) {
        await g.edit("slot", slot);
        await g.edit("graph-kind", kind);
        await g.edit("graph-x", 1);
        await g.edit("graph-y", y);
        await g.edit("graph-freq", 0);
      }
      await g.run();
      const counts = await Promise.all(
        [g.lcd, g.pane].map((scope) => scope.locator("[data-stat-layer=regression]").count()),
      );
      const sig = (scope) => scope.locator("[data-stat-layer=regression] path").first().getAttribute("d");
      const before = await Promise.all([g.lcd, g.pane].map(sig));
      await g.action("zoomIn").click();
      const after = await Promise.all([g.lcd, g.pane].map(sig));
      await g.edit("traceLayer", "1");
      await g.action("trace").click();
      await ui.key("right");
      const trace = await Promise.all(
        [g.lcd, g.pane].map((scope) => scope.locator("[data-stat-result=trace]").innerText()),
      );
      return [...counts, before.every((s, i) => s !== after[i]), ...trace];
    },
  );
  await ui.observe(
    "stats-cell-precision",
    "Preserve a 34-digit cell while changing its color and evaluate an entered expression",
    ["1234567890123456789012345678901234", "2", "4"],
    async () => {
      await g.tab("lists");
      await g.edit("list", 25);
      await g.edit("value", "1234567890123456789012345678901234");
      await g.action("saveCell").click();
      await g.edit("color", "2");
      await g.action("saveCell").click();
      const cell = g.pane.locator('[data-stat-cell="25,1"]'),
        result = [await cell.innerText(), await cell.getAttribute("data-stat-color")];
      await g.edit("row", 2);
      await g.field("row").press("Tab");
      await g.edit("value", "2+2");
      await g.action("saveCell").click();
      await g.pane.locator('[data-stat-cell="25,2"]').filter({ hasText: "4" }).waitFor();
      return [...result, await g.pane.locator('[data-stat-cell="25,2"]').innerText()];
    },
  );
}

async function verifyStatsLocales(ui) {
  const browser = ui.page.context().browser(),
    base = new URL(ui.page.url()).origin;
  for (const [i, [lang]] of languageMenu.entries()) {
    const cat = JSON.parse(readFileSync(new URL("../web/i18n/" + lang + ".json", import.meta.url), "utf8"));
    const theme = ["terminal", "daylight", "retro"][i % 3],
      mini = i % 2 === 1;
    await ui.observe(
      "stats-locale-" + lang,
      lang + " Statistics navigation and inference in " + (mini ? "Mini" : "desktop"),
      [cat["lab.file"], cat["lab.tests"], ["de","es","fr","it","pt-BR","ru","tr"].includes(lang) ? "0,5" : "0.5",
        theme, lang === "ar" ? "rtl" : "ltr", true],
      async () => {
        const page = await browser.newPage({
          viewport: mini ? { width: 380, height: 820 } : { width: 1280, height: 800 },
        });
        try {
          page.setDefaultTimeout(5000);
          await page.goto(
            base + "/?view=scientific&lang=" + lang + "&theme=" + theme + (mini ? "&mini=1&slot=35" : ""),
          );
          await page.waitForSelector('html[data-engine-ready="true"]');
          const key = (id) => page.locator('[data-key-id="' + id + '"]').click();
          await key("home");
          await page.locator('[data-app="stat"]').click();
          const scope = page.locator(".stat-lcd"),
            field = (k) => scope.locator('[data-stat-field="' + k + '"]');
          const file = await field("file").getAttribute("aria-label");
          await key("tools");
          await page.locator("#sciLcdMenu button").filter({ hasText: cat["lab.tests"] }).click();
          const name = await field("test").getAttribute("aria-label");
          await field("source").selectOption("summary");
          await field("alternative").selectOption("greater");
          await key("exe");
          const p = scope.locator('[data-stat-result="p"]');
          await p.waitFor();
          const value = (await p.textContent())
            .replace(/[٠-٩۰-۹]/g, (c) =>
              String("٠١٢٣٤٥٦٧٨٩".includes(c) ? "٠١٢٣٤٥٦٧٨٩".indexOf(c) : "۰۱۲۳۴۵۶۷۸۹".indexOf(c)),
            )
            .replace("٫", ".");
          assert((await scope.locator("svg .stat-area").count()) > 0, "Missing probability region");
          const layout = await page.evaluate(() => [
            document.documentElement.dataset.theme,
            document.documentElement.dir,
            document.documentElement.scrollWidth <= innerWidth + 1 &&
              document.documentElement.dataset.contrast === "more",
          ]);
          return [file, name, value, ...layout];
        } finally {
          await page.close();
        }
      },
    );
  }
}

// Exercises the same LCD controls used on desktop, including their drawing
// routines, row selection and the browser CSV file and download controls.
import { readFile } from "node:fs/promises";
export async function bundleUiCases({ page, loc, key, menu, field, open, tab, observe, read }, cases) {
  const rows = cases.filter((c) => c.id.startsWith("bundle-"));
  const soft = async (id) => {
    await key("tools");
    await menu(id);
  };
  for (const c of rows.filter((c) => c.req.action === "distributionBatch")) {
    await observe(
      c.id,
      c.equation,
      c.checks.probabilities.map((p) => p.value),
      async () => {
        await open("distribution");
        await tab("parameters");
        await field("#sci-distribution-action", c.req.family.kind);
        for (const [k, v] of Object.entries(c.req.family))
          if (k !== "kind") await field("#sci-distribution-" + k, v);
        await field("#sci-distribution-query", "density");
        await field("#sci-distribution-x", "0,1,2");
        await key("exe");
        await loc('#card-scientific[data-lcd-tab="result"]').waitFor();
        const target = ".lcd-content .distribution-answer > strong";
        await loc(target).waitFor({ state: "visible" });
        const text = (await read(target)).trim();
        const list = /^\[([^\]]+)\]$/.exec(text);
        if (!list) throw Error("Missing displayed probability list: " + text);
        return list[1].split(";").map(s => {
          const number = s.trim().replaceAll("−", "-").replace(/\s*×\s*10\^([+-]?\d+)$/, "e$1");
          if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(number))
            throw Error("Invalid displayed probability: " + s);
          return Number(number);
        });
      },
      1e-12,
    );
  }
  for (const c of rows.filter((c) => c.op === "calc.probSim")) {
    await observe(c.id, c.equation, c.checks.frequencies, async () => {
      await open("probsim");
      await tab("parameters");
      const pick = (k) => '.lcd-content [data-prob-field="' + k + '"]';
      await field(pick("kind"), c.req.kind);
      for (const [k, v] of Object.entries(c.req)) {
        if (k === "kind") continue;
        await field(pick(k), k === "replacement" ? (v ? "yes" : "no") : Array.isArray(v) ? v.join(",") : v);
      }
      await loc(".lcd-content button[type=submit]").click();
      await loc(".lcd-content canvas").waitFor();
      return loc(".lcd-content .prob-frequencies tbody tr").evaluateAll(
        (trs, { kind, sides }) =>
          Object.fromEntries(
            trs.map((tr) => {
              let face = tr.cells[0].textContent;
              if (kind === "marble") face = String(face.charCodeAt(0) - 64);
              if (kind === "card") {
                const ranks =
                  sides === 32
                    ? ["7", "8", "9", "10", "J", "Q", "K", "A"]
                    : ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
                face = String(
                  1 + ranks.indexOf(face.slice(0, -1)) + ranks.length * "♣♦♥♠".indexOf(face.slice(-1)),
                );
              }
              return [face, Number(tr.cells[1].textContent)];
            }),
          ),
        c.req,
      );
    });
  }
  const graphFields = async (c) => {
    await open("graph");
    await tab("functions");
    const fields = loc(".lcd-content [data-graph-field^=y]");
    const count = await fields.count();
    for (let i = 0; i < count; i++) {
      await field("[data-graph-field=relation" + i + "]", "y=");
      await field("[data-graph-field=y" + i + "]", c.req.functions[i]?.expression || "");
    }
    await field("[data-graph-field=region]", c.req.region || "union");
    await key("exe");
    await loc(".ig-window[data-review]").waitFor();
    if (c.req.functions.length > count) {
      await key("exe");
      await tab("functions");
      await field("[data-graph-field=y" + count + "]", c.req.functions[count].expression);
      await key("exe");
      await loc(".ig-window[data-review]").waitFor();
    }
    for (const [k, v] of Object.entries(c.req.window)) await field("[data-graph-field=" + k + "]", v);
    await key("exe");
    await loc(".lcd-content canvas").waitFor();
  };
  for (const c of rows.filter((c) => c.op === "graph.explore")) {
    if (c.req.region) {
      const samples = c.req.region === "union" ? [true, true, true, false] : [true, false, false, false];
      await observe(c.id, c.equation, samples, async () => {
        await graphFields(c);
        await page.waitForFunction(() => document.querySelector(".lcd-content canvas")?.width > 40);
        return loc(".lcd-content canvas").evaluate(async (canvas) => {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const ctx = canvas.getContext("2d");
          const at = (x, y) =>
            Array.from(
              ctx.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data,
            )
              .slice(0, 3)
              .join(",");
          const blank = at(0.19, 0.81);
          return [
            [0.69, 0.19],
            [0.19, 0.19],
            [0.69, 0.81],
            [0.19, 0.81],
          ].map((p) => at(...p) !== blank);
        });
      });
    } else {
      const expected = [0, 1, 2].map((i) => c.checks["table.rows." + i + ".values"]);
      await observe(c.id, c.equation, expected, async () => {
        await graphFields(c);
        await soft("Table of Values");
        for (const [k, v] of Object.entries({ start: -1, step: 1, count: 3 }))
          await field("[data-graph-field=" + k + "]", v);
        await key("exe");
        await loc(".lcd-content tbody tr:nth-child(3)").waitFor();
        return loc(".lcd-content tbody tr").evaluateAll((rows) =>
          rows.map((tr) =>
            Array.from(tr.cells)
              .slice(1)
              .map((td) => (td.textContent === "—" ? null : Number(td.textContent))),
          ),
        );
      });
    }
  }
  await observe(
    "bundle-curved-intersection-ui",
    "y ≥ Ax² − 1 and y < 2 − x, A = 1",
    [
      [true, true],
      [true, true],
    ],
    async () => {
      const fixture = {
        req: {
          functions: [{ expression: "y>=Ax^2-1" }, { expression: "y<2-x" }],
          region: "intersection",
          window: { xMin: -3, xMax: 3, yMin: -2, yMax: 3 },
        },
      };
      await graphFields(fixture);
      await loc(".ig-companion tbody tr").first().waitFor();
      return loc("canvas[data-instrument-graph]").evaluateAll((canvases) =>
        canvases
          .filter((c) => c.offsetWidth > 0)
          .map((canvas) => {
            const { data, width, height } = canvas
              .getContext("2d")
              .getImageData(0, 0, canvas.width, canvas.height);
            function color(x, y) {
              const pixel =
                (Math.floor(((3 - y) * height) / 5) * width + Math.floor(((x + 3) * width) / 6)) * 4;
              return Array.from(data.slice(pixel, pixel + 3));
            }
            const clear = color(-2.38, 0.47),
              filled = color(-0.37, 0.47),
              separate = color(2.38, 0.47);
            return [
              filled.every((n, i) => Math.abs(n - clear[i]) > 20),
              separate.every((n, i) => n === clear[i]),
            ];
          }),
      );
    },
  );
  await observe(
    "bundle-modify-link-ui",
    "Ax² + Bx + C with A=2, B=1 at t=1; trace row 3.",
    [3, true],
    async () => {
      const c = {
        req: { functions: [{ expression: "Ax^2+Bx+C" }], window: { xMin: -2, xMax: 2, yMin: -5, yMax: 5 } },
      };
      await graphFields(c);
      await soft("Modify coefficient");
      await key("right");
      await key("down");
      await key("right");
      await loc(".lcd-content .ig-readout", { hasText: "B = 1" }).first().waitFor();
      await soft("Table of Values");
      for (const [k, v] of Object.entries({ start: -1, step: 1, count: 3 }))
        await field("[data-graph-field=" + k + "]", v);
      await key("exe");
      await tab("link");
      const row = loc(".lcd-content tr[data-row='2']");
      await row.click();
      const v = Number(await row.locator("td").nth(1).innerText());
      await page.waitForFunction(() =>
        document.querySelector(".lcd-content tr[data-row='2']")?.classList.contains("ig-picked"),
      );
      return [v, await loc(".lcd-content canvas").isVisible()];
    },
  );
  await observe(
    "bundle-sketch-ui",
    "Ten sketch modes on the same graph, placed through the LCD controls.",
    10,
    async () => {
      const modes = [
        "Tangent",
        "Normal line",
        "Inverse curve",
        "Plot point",
        "Line segment",
        "Circle",
        "Vertical line",
        "Horizontal line",
        "Freehand pen",
        "Text label",
      ];
      let count = 0;
      for (const name of modes) {
        await soft("Sketch");
        await menu(name);
        if (name === "Text label") {
          await field("[data-graph-field=text]", "P");
          await key("exe");
        }
        const cvs = loc(".lcd-content canvas");
        await cvs.waitFor();
        const before = await cvs.evaluate((c) => c.toDataURL());
        const box = await cvs.boundingBox();
        const x = box.x + box.width * (0.2 + 0.055 * count),
          y = box.y + box.height * (0.32 + 0.032 * count);
        if (name === "Freehand pen") {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 12, y + 9, { steps: 5 });
          await page.mouse.up();
        } else {
          await page.mouse.click(x, y);
          if (name === "Line segment" || name === "Circle") await page.mouse.click(x + 16, y + 12);
        }
        await page.waitForFunction(
          (before) => document.querySelector(".lcd-content canvas")?.toDataURL() !== before,
          before,
          { timeout: 2500 },
        );
        count++;
      }
      return count;
    },
  );
  const rec = rows.find((c) => c.id === "bundle-recursion");
  if (rec)
    await observe(rec.id, rec.equation, [8, 4, 2, 1, 0.5, true, true], async () => {
      await open("recursion");
      await tab("rule");
      for (const [k, v] of Object.entries({
        rhs: "a(n)/2",
        rhsB: "b(n)+1",
        seeds: "8",
        seedsB: "0",
        initial: 0,
        start: 0,
        count: 5,
        step: 1,
      }))
        await field("[data-field=" + k + "]", v);
      await key("exe");
      await loc(".lcd-content tbody tr:nth-child(5)").waitFor();
      const vals = (await loc(".lcd-content tbody tr td:nth-child(2)").allTextContents()).map(Number);
      for (const mode of ["web", "phase"]) {
        await tab(mode);
        await loc(".lcd-content canvas").waitFor();
        vals.push(true);
      }
      return vals;
    });
  await observe(
    "bundle-csv-ui",
    "Import quoted CSV, recalculate, chart the selected range and export its value.",
    ["12", true, true],
    async () => {
      await open("sheet");
      await key("settings");
      await menu(/angle unit/i);
      await menu("RAD");
      await tab("formula");
      await loc(".lcd-content input[type=file]").setInputFiles({
        name: "curve.csv",
        mimeType: "text/csv",
        buffer: Buffer.from('3,4,"=CellIf(A1<B1,CellProd(A1:B1),0)"\r\n4,5,0'),
      });
      // Earlier cases leave cells that no workbook holds, so the import asks first.
      await loc("[data-address=C1]").waitFor();
      if (await loc(".sheet-aim").count()) await key("exe");
      const result = await read("[data-address=C1]");
      await tab("formula");
      await field("[data-field=chartRange]", "A1:B2");
      const download = page.waitForEvent("download");
      await loc(".lcd-content")
        .getByRole("button", { name: /export csv/i })
        .click();
      const csv = await readFile(await (await download).path(), "utf8");
      await tab("chart");
      await loc(".lcd-content canvas").waitFor();
      return [result, true, csv === "\uFEFFPCT-Worksheet,1,rad,value\r\n3,4,12\r\n4,5,0"];
    },
  );
  await observe(
    "bundle-list-elements-ui",
    "List 26 element 2, List Ans, fractional powers, invalid writes",
    [
      "{1, 4, 9}",
      "4",
      "16",
      "16",
      "{1, 16, 9}",
      "{1, 4, 3}",
      "{1, 16, 9}",
      "{1, 256, 81}",
      true,
      "16",
      true,
      "{1, 256, 81}",
    ],
    async () => {
      await open("calculate");
      await tab("worksheet");
      async function enter(source) {
        await field("#sciExprInput", source);
        await page.evaluate(() => {
          const display = document.querySelector("#sciDisplay"),
            error = document.querySelector("#sciError");
          window.qaListResult = new Promise((resolve) => {
            const observer = new MutationObserver(() => {
              observer.disconnect();
              resolve();
            });
            observer.observe(display, { childList: true });
            observer.observe(error, { childList: true });
          });
        });
        await key("exe");
        await page.waitForFunction(() => window.qaListResult.then(() => true));
        if ((await loc("#sciExprInput").getAttribute("aria-invalid")) === "true") return true;
        return (await read("#sciDisplay")).trim();
      }
      const results = [];
      for (const source of [
        "{1,4,9}->List 26",
        "List 26[1+1]",
        "16->List 26[2]",
        "List 26[2]",
        "List 26",
        "sqrt(List Ans)",
        "List Ans^2",
        "List 26²",
        "100->List 26[4]",
        "List 26[2]",
        "sqrt({-1,4})->List 26",
        "List Ans",
      ])
        results.push(await enter(source));
      return results;
    },
  );
}

// Read an equation from the actual LCD. Signs are printed with a math minus,
// coefficients of 1 can be implicit, and a missing variable contributes zero.
export function readConicLine(text) {
  const input = text.replaceAll("−", "-").replace(/\s+/g, "");
  if (!input.endsWith("=0")) throw Error("Expected a line with a zero right-hand side: " + text);
  const lhs = input.slice(0, -2);
  const term = /([+-]?)(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?)([xy]?)|([xy]))/iy;
  const seen = new Set(), values = { x: 0, y: 0, "": 0 };
  while (term.lastIndex < lhs.length) {
    const match = term.exec(lhs);
    if (!match || (match.index && !match[1])) throw Error("Invalid conic term: " + text);
    const name = match[3] ?? match[4];
    const value = (match[1] === "-" ? -1 : 1) * Number(match[2] ?? 1);
    if (seen.has(name) || !Number.isFinite(value)) throw Error("Unexpected conic coefficient: " + text);
    seen.add(name);
    values[name] = value;
  }
  if (!values.x && !values.y) throw Error("Degenerate displayed line: " + text);
  return [values.x, values.y, values[""]];
}

// The LCD formats coordinates to seven significant digits. Check the displayed
// coordinates and the actual polylines sent to its 2D canvas.
export async function graphCases({ page, loc, key, menu, field, open, tab, read, observe }, cases, angle) {
  await open("graph");
  await angle("rad");
  await loc('[data-wb-choice="graph"]').click();
  const set = async (fields) => {
    for (const [name, value] of Object.entries(fields))
      await field('[data-graph-field="' + name + '"]', value);
    await key("exe");
  };
  const tool = async (label) => {
    await key("tools");
    await menu(label);
  };
  // Keep the latest painted frame of each canvas. Grid/axis strokes have only
  // two vertices; curve strokes contain an entire sampled branch.
  await page.evaluate(() => {
    const ctx = CanvasRenderingContext2D.prototype;
    const frames = new WeakMap();
    window.qaGraphFrames = frames;
    for (const op of ["beginPath", "moveTo", "lineTo", "stroke", "fillRect"]) {
      const original = ctx[op];
      ctx[op] = function (...args) {
        if (this.canvas.matches(".ig-canvas")) {
          let frame = frames.get(this.canvas);
          if (!frame || op === "fillRect") {
            frame = { strokes: [], path: [] };
            frames.set(this.canvas, frame);
          }
          if (op === "beginPath") {
            frame.path = [];
            frame.moves = 0;
          }
          if (op === "moveTo") frame.moves++;
          if (op === "moveTo" || op === "lineTo") frame.path.push(args);
          if (op === "stroke" && frame.moves === 1 && frame.path.length > 2) frame.strokes.push(frame.path);
        }
        return original.apply(this, args);
      };
    }
  });
  const paths = async (w) => {
    await page.waitForFunction(
      () => window.qaGraphFrames.get(document.querySelector(".lcd-content canvas"))?.strokes.length,
    );
    return loc(".lcd-content canvas").evaluate((canvas, view) => {
      const { width, height } = canvas.getBoundingClientRect();
      return window.qaGraphFrames
        .get(canvas)
        .strokes.map((path) =>
          path.map(([px, py]) => [
            view.xMin + ((view.xMax - view.xMin) * px) / width,
            view.yMax - ((view.yMax - view.yMin) * py) / height,
          ]),
        );
    }, w);
  };
  function projectedFields(r) {
    const fn = r.functions[0];
    // A polar curve has one editable radius. The x(t) field only belongs
    // to a parametric pair, even if it was visible in the previous plot.
    if (r.plotType === "polar") return { plotType: "polar", y0: fn.expression };
    return { plotType: r.plotType, x0: fn.xExpression, y0: fn.expression };
  }
  const functions = async (type, args) => {
    await open(type);
    await tab("functions");
    await set(args);
    if (type === "graph") {
      await loc(".ig-window[data-review]").waitFor();
      await key("exe");
    }
    await loc(".lcd-content canvas").waitFor();
  };
  const windowRange = async (window) => {
    await tool("View window");
    await set(window);
  };
  const labels = {
    root: "Root",
    maximum: "Maximum",
    minimum: "Minimum",
    yIntercept: "Y-Icpt",
    intersection: "Intersect",
    areaBetween: "Area between curves",
    integral: "Integral",
    xCal: "X-Cal",
    yCal: "Y-Cal",
  };
  const tol = { absolute: 6e-7, relative: 6e-7 };
  for (const c of cases.filter((c) => c.op.startsWith("graph."))) {
    const { req: r, checks: k } = c;
    if (c.op === "graph.solve") {
      await observe(
        c.id,
        c.equation,
        k.points ?? k.integral,
        async () => {
          await functions("graph", { y0: r.functions[0].expression, y1: r.functions[1]?.expression || "" });
          await windowRange(r.window);
          await tool(/^G-Solv/);
          await menu(labels[r.action]);
          await set(
            r.bounds ? { a: r.bounds[0], b: r.bounds[1] } : r.input !== undefined ? { input: r.input } : {},
          );
          await page.waitForFunction(() => document.querySelector(".lcd-content .ig-readout")?.textContent);
          if (!k.points) return (await read(".lcd-content .ig-readout")).split("=").at(-1).trim();
          const result = [];
          for (let i = 0; i < k.points.length; i++) {
            if (i) await key("right");
            const str = await read(".lcd-content .ig-readout");
            const m = str.match(/\(([^)]+)\)/);
            if (!m) throw Error("Expected a coordinate in " + str);
            result.push(m[1].split(",").map((x) => x.trim()));
          }
          return result;
        },
        tol,
      );
    } else if (["graph.table", "graph.projectedTable"].includes(c.op)) {
      const projected = c.op === "graph.projectedTable";
      const rows = Array.from({ length: r.count }, (_, i) =>
        projected
          ? [k["rows." + i + ".values.0.xCoordinate"], k["rows." + i + ".values.0.y"]]
          : [k["rows." + i + ".values.0"]],
      );
      await observe(
        c.id,
        c.equation,
        rows,
        async () => {
          const fn = r.functions[0];
          await functions(
            projected ? "projected" : "graph",
            projected ? projectedFields(r) : { y0: fn.expression, y1: "" },
          );
          await tool("Table of Values");
          await set({
            start: r.parameterStart ?? r.xStart,
            step: r.parameterStep ?? r.xStep,
            count: r.count,
          });
          await page.waitForFunction(
            (n) => document.querySelectorAll(".ig-companion tbody tr").length === n,
            r.count,
          );
          return loc(".ig-companion tbody tr").evaluateAll((trs) =>
            trs.map((tr) => [...tr.cells].slice(1).map((td) => td.textContent)),
          );
        },
        tol,
      );
    } else if (c.op === "graph.conic.analyze") {
      const expected = { ...k };
      delete expected.kind;
      await observe(
        c.id,
        c.equation,
        expected,
        async () => {
          await open("conic");
          await tab("parameters");
          await set(Object.fromEntries(r.coefficients.map((v, i) => ["ABCDEF"[i], v])));
          await tab("features");
          await loc(".lcd-content .ig-features").waitFor();
          const lines = await loc(".lcd-content .ig-features > div").allTextContents();
          const groups = {};
          for (const line of lines) {
            const [label, ...rest] = line.trim().split(/\s+/);
            const value = rest.join(" ").replaceAll("−", "-");
            groups[label] = /^(?:d|s|Axis)\d+$/.test(label)
              ? readConicLine(value)
              : value.match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?/gi)
                ?.map(Number) ?? [];
          }
          const result = {};
          if (k.$foci)
            result.$foci = Object.keys(groups)
              .filter((id) => /^F\d/.test(id))
              .map((id) => groups[id])
              .sort((a, b) => a[0] - b[0]);
          if (k.$vertices) {
            const vertices = Object.keys(groups)
              .filter((id) => /^V\d/.test(id))
              .map((id) => groups[id]);
            // Orientation may flip a principal axis. Consume each displayed vertex once.
            result.$vertices = k.$vertices.map(([x, y]) => {
              if (!vertices.length) throw Error("Missing conic vertex");
              const closest = vertices.reduce(
                (best, p, i) =>
                  Math.hypot(p[0] - x, p[1] - y) < Math.hypot(vertices[best][0] - x, vertices[best][1] - y)
                    ? i
                    : best,
                0,
              );
              return vertices.splice(closest, 1)[0];
            });
            if (vertices.length) throw Error("Unexpected additional conic vertex");
          }
          if (k["features.eccentricity"] !== undefined) result["features.eccentricity"] = groups.e?.[0];
          if (k["features.center"]) result["features.center"] = groups.C;
          if (k.$asymptoteSlopes)
            result.$asymptoteSlopes = [groups.s1, groups.s2].map(([a, b]) => -a / b).sort((a, b) => a - b);
          if (k.$directrixX !== undefined) {
            const [a, b, c] = groups.d1;
            if (!a || b !== 0) throw Error("Expected a vertical directrix");
            result.$directrixX = -c / a;
          }
          if (k.$vertexRadius) result.$vertexRadius = Math.hypot(...groups.V1.map((v, i) => v - groups.C[i]));
          return result;
        },
        tol,
      );
    } else if (c.op === "graph.sample" && k.$curveSamples) {
      await observe(
        c.id,
        c.equation,
        k.$curveSamples,
        async () => {
          await functions("projected", projectedFields(r));
          const view = { xMin: r.xMin, xMax: r.xMax, yMin: r.yMin, yMax: r.yMax };
          await windowRange(view);
          const curves = await paths(view);
          if (curves.length !== 1 || curves[0].length !== r.pixelWidth + 1) {
            throw Error(
              "Expected one complete 641-vertex curve, saw " + curves.map((v) => v.length).join(", "),
            );
          }
          return curves[0].filter((_, i) => i % 10 === 0);
        },
        { absolute: 1e-11 },
      );
    } else if (c.op === "graph.sample" && c.poles) {
      await observe(c.id, c.equation, { branches: k.$branches, crossings: k.$segmentCrossings }, async () => {
        await functions("graph", { y0: r.functions[0].expression, y1: "" });
        const view = { xMin: r.xMin, xMax: r.xMax, yMin: r.yMin, yMax: r.yMax };
        await windowRange(view);
        const strokes = await paths(view);
        return {
          branches: strokes.length,
          crossings: c.poles.map(
            (p) => strokes.filter((s) => s[0][0] < p - 1e-8 && s.at(-1)[0] > p + 1e-8).length,
          ),
        };
      });
    } else if (c.op === "graph.dynamic.frame") {
      await observe(
        c.id,
        c.equation,
        [k.parameterValue, k.$dynaPeak],
        async () => {
          await functions("dynamic", { y0: r.functions[0].expression });
          await windowRange(r.window);
          await tab("parameters");
          await set({ start: r.parameter.start, end: r.parameter.end, step: r.parameter.step });
          const label = () => read(".lcd-content .ig-readout");
          await page.waitForFunction(
            () => document.querySelector(".lcd-content .ig-readout")?.textContent === "A = -2",
          );
          for (let j = 0; j < r.frameIndex; j++) {
            await key("right");
            await page.waitForFunction(
              (a) => document.querySelector(".lcd-content .ig-readout")?.textContent === "A = " + a,
              r.parameter.start + r.parameter.step * (j + 1),
            );
          }
          const samples = (await paths(r.window)).flat();
          const nearest = samples.reduce((a, b) =>
            Math.abs(a[0] - Math.PI / 2) < Math.abs(b[0] - Math.PI / 2) ? a : b,
          );
          return [Number((await label()).split("=").at(-1)), nearest[1]];
        },
        { absolute: 0.001 },
      );
    }
  }
}

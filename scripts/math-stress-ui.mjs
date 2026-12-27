// Install the pinned browser driver with npm ci --prefix scripts. Use the installed
// Chromium browser, or set PCT_CHROMIUM to a specific local executable.
import { preferLastApp } from "./instrument-start-qa.mjs";
import { chromium } from "playwright-core";
import { findLocalBrowser } from "./browser-boot.mjs";
import { startStaticServer } from "./serve-web.mjs";
import { crossWorkspaceCases } from "./math-stress-workspaces.mjs";
import { databaseCases } from "./math-stress-database.mjs";
import { bundleUiCases } from "./math-stress-bundle.mjs";
import { financialCases } from "./math-stress-financial.mjs";
import { graphCases } from "./math-stress-graphs.mjs";
import { graph3dCases } from "./math-stress-3d.mjs";
import { geometryCases } from "./math-stress-geometry.mjs";
import { runStatsUi } from "./stats-workbench-qa.mjs";
import { runListUi } from "./stats-lists-qa.mjs";

const numeric = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const normalize = (v) => String(v).trim().replaceAll("−", "-").replaceAll(" ", "");
const decimalNotation = (s) => s.replace(/\s*×\s*10\^([+-]?\d+)/g, "e$1");

function differences(actual, expected, tolerance, errors) {
  if (Array.isArray(expected))
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, i) => differences(actual[i], item, tolerance, errors))
    );
  if (expected !== null && typeof expected === "object")
    return (
      actual !== null &&
      typeof actual === "object" &&
      Object.entries(expected).every(([key, val]) => differences(actual[key], val, tolerance, errors))
    );
  const b = normalize(expected);
  const a = numeric.test(b) ? decimalNotation(normalize(actual)) : normalize(actual);
  if (!numeric.test(a) || !numeric.test(b)) return a === b;
  // Match decimal coefficients at a common scale before subtraction. Binary64
  // subtraction here would silently pass adjacent 34-digit mantissas.
  function parts(str) {
    const [mantissa, exp = "0"] = str.toLowerCase().split("e");
    return [BigInt(mantissa.replace(".", "")), Number(exp) - (mantissa.split(".")[1]?.length || 0)];
  }
  const [ai, ae] = parts(a),
    [bi, be] = parts(b);
  const scale = Math.min(ae, be);
  const difference = ai * 10n ** BigInt(ae - scale) - bi * 10n ** BigInt(be - scale);
  const magnitude = difference < 0n ? -difference : difference;
  const delta = Number(String(magnitude) + "e" + scale);
  const relative = bi === 0n ? null : delta / Math.abs(Number(b));
  errors.push([delta, relative]);
  const [abs, absExp] = parts(String(tolerance?.absolute ?? 0));
  const [rel, relExp] = parts(String(typeof tolerance === "object" ? (tolerance.relative ?? 0) : tolerance));
  const common = Math.min(scale, absExp, be + relExp);
  const atScale = (coefficient, exponent) => coefficient * 10n ** BigInt(exponent - common);
  const bound = atScale(abs, absExp) + atScale((bi < 0n ? -bi : bi) * rel, be + relExp);
  return atScale(magnitude, scale) <= bound;
}

export async function runMathUi(cases = [], serverOptions = {}) {
  const server = await startStaticServer(serverOptions);
  let browser;
  const rows = [];
  try {
    browser = await chromium.launch({ executablePath: process.env.PCT_CHROMIUM || findLocalBrowser() });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    page.setDefaultTimeout(3500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(server.url + "/?view=scientific&lang=en");
    await page.waitForSelector('html[data-engine-ready="true"]');
    // Saved-form exercises explicitly ask for their previous tab on restart.
    await preferLastApp(page);
    const loc = (s) => page.locator(s);
    const key = (id) => loc('[data-key-id="' + id + '"]').click();
    const menu = (v) =>
      loc("#sciLcdMenu")
        .getByRole("button", { name: v, exact: typeof v === "string" })
        .click();
    let screenText = [];
    const read = async (selector) => {
      const value = await loc(selector).innerText();
      screenText.push(value);
      return value;
    };
    const workspace = (id) => loc('[data-tool-tab="' + id + '"]').click();
    const field = async (s, value) => {
      const f = loc(s);
      if (await f.evaluate((n) => n.tagName === "SELECT")) await f.selectOption(String(value));
      else await f.fill(String(value));
    };
    const open = async (id) => {
      await key("home");
      const nested = { calculus: /calculus/i, complex: /complex/i, base: "Base-N" };
      await loc('[data-app="' + (nested[id] ? "calculate" : id) + '"]').click();
      if (nested[id]) {
        await key("tools");
        await menu(nested[id]);
      }
    };
    const tab = async (name) => {
      let direction = "next";
      for (let i = 0; i < 9; i++) {
        if ((await loc("#card-scientific").getAttribute("data-lcd-tab")) === name) return;
        if (await loc("#sciLcdSoftbar button:last-child").isDisabled()) direction = "prev";
        await key(direction);
      }
      throw Error("Could not reach LCD tab " + name);
    };
    const observe = async (id, equation, expected, perform, tolerance = 0) => {
      screenText = [];
      let actual,
        pass = false;
      const errors = [];
      try {
        actual = await perform();
        pass = differences(actual, expected, tolerance, errors);
      } catch (e) {
        actual = e.message.split("\n").slice(0, 3).join(" ");
      }
      const row = { id, equation, expected, actual, tolerance, pass };
      if (screenText.length) row.screenText = [...screenText];
      if (errors.length) {
        row.absoluteError = Math.max(...errors.map((pair) => pair[0]));
        const relativeErrors = errors.map((pair) => pair[1]).filter((value) => value !== null);
        row.relativeError = relativeErrors.length ? Math.max(...relativeErrors) : null;
      }
      rows.push(row);
      if (!pass) console.error("UI FAIL", id, JSON.stringify(actual));
    };
    const ui = { page, loc, key, menu, field, open, tab, read, workspace, observe };
    if (cases.length && cases.every(c => c.op.startsWith("geometry."))) {
      await geometryCases(ui, cases);
      if (errors.length) throw Error("Geometry browser errors: " + errors.join(", "));
      return rows;
    }
    if (cases.length && cases.every(c => c.op.startsWith("stats."))) {
      await runStatsUi(ui, cases);
      await runListUi(ui, cases);
      if (errors.length) throw Error("Statistics browser errors: " + errors.join(", "));
      return rows;
    }
    if (cases.length && cases.every(c => c.op.startsWith("graph3d."))) {
      await graph3dCases(ui, cases);
      if (errors.length) throw Error("3D browser errors: " + errors.join(", "));
      return rows;
    }
    let currentAngle = "";
    const angle = async (unit) => {
      if (!unit || unit === currentAngle) return;
      await key("settings");
      await menu(/angle unit/i);
      await menu(unit.toUpperCase());
      currentAngle = unit;
    };
    let currentComplex = "Real";
    const setComplex = async (mode) => {
      if (!mode || mode === currentComplex) return;
      await key("settings");
      await menu(/complex mode/i);
      await menu(mode);
      currentComplex = mode;
    };
    const format = async (name) => {
      await key("shift");
      await key("format");
      await menu(name);
    };
    const expr = async (source, useKeyboard = false) => {
      const input = loc("#sciExprInput");
      if (useKeyboard) {
        await input.fill("");
        await input.pressSequentially(source);
      } else await input.fill(source);
      // EXE submits asynchronously. A previous answer is still visible while
      // Rust evaluates; wait for the instrument to publish this submission.
      await page.evaluate(() => {
        const display = document.querySelector("#sciDisplay"),
          error = document.querySelector("#sciError");
        window.qaMathSubmission = new Promise((resolve) => {
          const observer = new MutationObserver(() => {
            observer.disconnect();
            resolve();
          });
          observer.observe(display, { childList: true });
          observer.observe(error, { childList: true });
        });
      });
      if (useKeyboard) await input.press("Enter");
      else await key("exe");
      await page.waitForFunction(() => window.qaMathSubmission.then(() => true), null, { timeout: 3500 });
    };
    const answer = async (selector) => {
      await loc(selector).waitFor({ state: "visible" });
      return read(selector);
    };
    await open("calculate");
    for (const c of cases.filter((c) => c.op === "calc.scientific.format")) {
      await observe(c.id, c.equation, c.checks.linearText, async () => {
        await expr(c.req.value.expression);
        const representation = c.req.representation;
        const names = {
          exact: /^exact$/i,
          decimal: /^decimal$/i,
          improper: /improper/i,
          mixed: /mixed/i,
          engineering: /engineering/i,
          sexagesimal: /degrees, minutes/i,
        };
        if (representation === "scientific") {
          await format(/decimal/i);
          await key("settings");
          await menu(/number format|decimal mode|display format/i);
          await menu("SCI");
          await menu("SCI 5");
        } else await format(names[representation]);
        if (["exact", "improper", "mixed"].includes(representation))
          return loc("#sciExactDisplay:visible").getAttribute("aria-label");
        if (representation === "sexagesimal")
          await page.waitForFunction(() => document.querySelector("#sciDisplay").textContent.includes("°"));
        const actual = await answer("#sciDisplay");
        if (representation === "scientific") {
          await key("settings");
          await menu(/number format|decimal mode|display format/i);
          await menu("NORM");
          await menu("NORM 1");
        }
        return actual.replace(" × 10^", "e");
      });
    }
    await format(/decimal/i);
    for (const c of cases.filter(
      (c) => ["calc.scientific.eval", "calc.complex.eval"].includes(c.op) && !c.req.variables && !c.req.ans,
    )) {
      const error = c.checks.$error,
        checkExact = c.checks.exact != null && c.checks.value == null;
      if (!error && !checkExact && c.checks.value === undefined) continue;
      await observe(
        c.id,
        c.equation,
        error ? "domain error" : checkExact ? c.checks.exact : c.checks.value,
        async () => {
          await setComplex(c.op === "calc.complex.eval" ? "a+bi" : "Real");
          await angle(c.req.angleUnit || "deg");
          await key("ac");
          await expr(c.req.expression, c.id === "calc-cancel");
          if (error) {
            const message = await answer("#sciError");
            if (c.req.expression === "asin(2)" && error === "domain_error") {
              const invalid = await loc("#sciExprInput").getAttribute("aria-invalid");
              return invalid === "true" && normalize(message) ===
                "asin accepts values from -1 to 1, including both endpoints." ? "domain error" : message;
            }
            return /domain|zero|positive|range|undefined|negative|between|must be/i.test(message)
              ? "domain error"
              : message;
          }
          await loc("#sciExprInput[aria-invalid=true], #sciDisplay:not([hidden])")
            .first()
            .waitFor({ state: "attached" });
          if (await loc("#sciError").isVisible()) return read("#sciError");
          if (c.checks.exact && !checkExact) {
            await format(/exact/i);
            const exact = await loc("#sciExactDisplay:visible").getAttribute("aria-label");
            await format(/decimal/i);
            if (exact !== c.checks.exact) throw Error("Exact display: " + exact);
          }
          if (checkExact) {
            await format(/exact/i);
            const result = await loc("#sciExactDisplay:visible").getAttribute("aria-label");
            await format(/decimal/i);
            return result;
          }
          return answer("#sciDisplay");
        },
        { relative: c.rtol, absolute: c.atol },
      );
    }
    await setComplex("Real");
    await observe(
      "ux01-real-vs-complex-mode",
      "Real mode rejects sqrt(-1) and (-1)^(1/2) while accepting 1+i; Complex a+bi evaluates both to i",
      ["domain error", "domain error", "1+i", "i", "i"],
      async () => {
        await setComplex("Real");
        await key("ac");
        await expr("sqrt(-1)");
        const r1 = /domain|undefined|negative|complex/i.test(await answer("#sciError")) ? "domain error" : await read("#sciError");
        await key("ac");
        await expr("(-1)^(1/2)");
        const r2 = /domain|undefined|negative|complex|real/i.test(await answer("#sciError")) ? "domain error" : await read("#sciError");
        await key("ac");
        await expr("1+i");
        const r3 = (await answer("#sciDisplay")).replace(/\s+/g, "");
        await setComplex("a+bi");
        await key("ac");
        await expr("sqrt(-1)");
        const r4 = (await answer("#sciDisplay")).replace(/\s+/g, "");
        await key("ac");
        await expr("(-1)^(1/2)");
        const r5 = (await answer("#sciDisplay")).replace(/\s+/g, "");
        await setComplex("Real");
        return [r1, r2, r3, r4, r5];
      },
    );
    await open("calculate");
    for (const [name, source, label, expected] of [
      ["exact", "17/3", /exact/i, "17/3"],
      ["mixed", "17/3", /mixed/i, "5 2/3"],
      ["improper", "17/3", /improper/i, "17/3"],
      ["decimal", "1/8", /decimal/i, "0.125"],
      ["engineering", "12345", /eng/i, "12.345 × 10^3"],
      ["dms", "12.5", /degrees, minutes/i, "12°30′0″"],
    ]) {
      await observe("format-ui-" + name, source + " · FORMAT " + name, expected, async () => {
        await expr(source);
        await format(label);
        if (["exact", "improper", "mixed"].includes(name))
          return loc("#sciExactDisplay:visible").getAttribute("aria-label");
        if (name === "dms")
          await page.waitForFunction(() => document.querySelector("#sciDisplay").textContent.includes("°"));
        return (await answer("#sciDisplay")).replace(/\s+(?=[\d].*[′″])/g, "");
      });
    }
    await format(/decimal/i);
    await observe(
      "variables-ui-chain",
      "Store Ans into A…Z, each next value = previous + 1, then A+Z+Ans",
      53,
      async () => {
        for (const [index, id] of Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ").entries()) {
          await expr(index ? "Ans+1" : "1");
          await key("variable");
          if (index >= 20) await page.keyboard.press("l");
          await menu(new RegExp("^" + id + "\\s"));
          await menu(id + " ← Ans");
        }
        await expr("A+Z+Ans");
        return answer("#sciDisplay");
      },
    );
    for (const c of cases.filter((c) => c.id.startsWith("variable-"))) {
      await observe(c.id, c.equation, c.checks.value, async () => {
        await expr("100");
        await expr(c.id.slice("variable-".length) + "+Ans");
        return answer("#sciDisplay");
      });
    }
    await sciencePanels(ui, cases, angle);
    await auxiliaryCases(ui, cases);
    await open("calculate");
    await angle("deg");
    for (const c of cases.filter((c) => c.worksheetDisplay !== undefined)) {
      await observe(
        c.id,
        c.equation,
        c.worksheetDisplay,
        async () => {
          for (const setup of c.worksheetSetup ?? []) await expr(setup);
          await expr(c.equation);
          const text = normalize(await read("#sciDisplay"));
          if (Array.isArray(c.worksheetDisplay)) {
            if (!/^\{.*\}$/.test(text)) throw Error(text);
            const values = text.slice(1, -1).trim();
            return values ? values.split(",").map((v) => v.trim()) : [];
          }
          return text;
        },
        { absolute: c.atol, relative: c.rtol },
      );
    }
    await observe("worksheet-cascade", "Edit 2 → 5, then replay Ans×3 and Ans+1", "16", async () => {
      await expr("2");
      await expr("Ans*3");
      await expr("Ans+1");
      await tab("history");
      await loc(".lcd-content [data-history-index='2']").click();
      await expr("5");
      await tab("history");
      const row = await read(".lcd-content [data-history-index='0']");
      await tab("worksheet");
      return row.split(" = ").at(-1);
    });
    await observe(
      "worksheet-list26",
      "Store {2,5,9} in List 26 and calculate successive differences",
      "{3, 4}",
      async () => {
        await expr("{2,5,9}→List 26");
        await expr("ΔList(List 26)");
        return read("#sciDisplay");
      },
    );
    await observe("worksheet-list-domain", "Reject zero divisors and mismatched dimensions, retaining the stored list", [true, true, "{2, 4}"], async () => {
      await expr("{2,4}→List1");
      await expr("3/{0,4}→List1");
      const zero = await loc("#sciError").isVisible();
      await expr("{1,2}+{3}");
      const dimension = await loc("#sciError").isVisible();
      await expr("List1");
      return [zero, dimension, await read("#sciDisplay")];
    });
    await observe("worksheet-list-capacity", "Add 999 pairs of 34-digit list entries", [999, true], async () => {
      const value = "1234567890123456789012345678901234";
      await expr("Seq(" + value + ",x,1,999)→List1");
      await expr("List1+List1");
      const entries = (await loc("#sciDisplay").textContent()).slice(1, -1).split(", ");
      return [entries.length, entries.every(n => n === String(BigInt(value) * 2n))];
    });
    await observe("worksheet-wrap", "Wrap the second term in 1+25 with a square root", "6", async () => {
      await field("#sciExprInput", "1+25");
      await loc("#sciExprInput").evaluate((f) => {
        f.focus();
        f.setSelectionRange(2, 2);
      });
      await key("shift");
      await key("delete");
      await key("radical");
      await expr(await loc("#sciExprInput").inputValue());
      return read("#sciDisplay");
    });
    await observe("worksheet-factor-dialog", "Factor 360 from the Tools menu", "2^3 × 3^2 × 5", async () => {
      await expr("360");
      await key("tools");
      await menu(/prime factor/i);
      const result = await read("#sciLcdMenu button");
      await key("back");
      return result;
    });
    await observe(
      "worksheet-fullscreen",
      "Hide and show graph tabs with the page rocker",
      [true, true],
      async () => {
        await open("graph");
        await tab("graph");
        await key("page-down");
        const hidden = await loc("#sciLcdSoftbar").isHidden();
        await key("page-up");
        return [hidden, await loc("#sciLcdSoftbar").isVisible()];
      },
    );
    await financialCases(cases, ui);
    await graphCases(ui, cases, angle);
    await crossWorkspaceCases(ui, cases);
    await workspace("scientific");
    await bundleUiCases(ui, cases);
    await databaseCases(ui, cases);
    await graph3dCases(ui, cases);
    await runStatsUi(ui, cases);
    await runListUi(ui, cases);
    await geometryCases(ui, cases);
    if (errors.length)
      rows.push({
        id: "browser-errors",
        equation: "Browser exception log",
        expected: [],
        actual: errors,
        pass: false,
      });
    return rows;
  } finally {
    await browser?.close();
    await server.close();
  }
}

function gridFields(prefix, matrix) {
  return Object.fromEntries(matrix.flatMap((row, i) => row.map((v, j) => [prefix + i + (i >= 10 || j >= 10 ? "_" : "") + j, v])));
}

async function sciencePanels(ui, cases, angle) {
  const { loc, open, tab, field, key, read, observe, page } = ui;
  const kinds = {
    "calc.equation": "equation",
    "calc.complex": "complex",
    "calc.matrix": "matrix",
    "calc.calculus": "calculus",
    "calc.vector": "matrix",
    "calc.stats": "stat",
  };
  for (const c of cases.filter((c) => kinds[c.op] && c.worksheetDisplay === undefined)) {
    const { req: r, checks } = c;
    let kind = kinds[c.op],
      action = r.action,
      size,
      values = {},
      expected,
      view = "scalar";
    if (kind === "calculus" || action === "root") {
      values = { expression: r.expression, x0: r.x0, a: r.a ?? r.start, b: r.b ?? r.end };
    } else if (kind === "equation" && ["linear", "classifiedLinear"].includes(action)) {
      action = "linear";
      size = r.matrix.length;
      values = {
        ...gridFields("A", r.matrix),
        ...gridFields(
          "b",
          r.rhs.map((v) => [v]),
        ),
      };
      view = "matrix";
    } else if (kind === "equation" && action === "polynomial") {
      action = ["quadratic", "cubic", "quartic"][r.coefficients.length - 3];
      values = Object.fromEntries(r.coefficients.map((v, i) => ["abcde"[i], v]));
      view = "roots";
    } else if (kind === "complex") {
      values = { ar: r.a[0], ai: r.a[1], br: r.b?.[0], bi: r.b?.[1] };
      view = action === "toPolar" ? "polar" : "complex";
    } else if (kind === "matrix") {
      if (!r.a) continue;
      const vector = c.op === "calc.vector";
      size = r.a.length;
      values =
        action === "rref"
          ? { rows: r.a.length, cols: r.a[0].length, ...gridFields("A", r.a) }
          : {
              ...gridFields(vector ? "u" : "A", vector ? [r.a] : r.a),
              ...(r.b ? gridFields(vector ? "v" : "B", vector ? [r.b] : r.b) : {}),
            };
      if (action === "rref") size = undefined;
      if (Array.isArray(checks.value)) view = "matrix";
    } else if (kind === "stat" && action === "distribution") {
      kind = "distribution";
      action = r.family.kind;
      const { kind: family, ...params } = r.family;
      values = { ...params, query: r.query.kind, x: r.query.x ?? r.query.p ?? r.query.hi, lo: r.query.lo };
    } else if (kind === "stat") {
      if (action === "summary") values = { values: r.values.join(",") };
      else if (["regression", "paired"].includes(action)) {
        values = { xs: r.x.join(","), ys: r.y.join(",") };
        if (action === "regression") {
          action = r.model + "Reg";
          values.forecast = r.forecastAt;
        }
      } else continue;
      view = "statistics";
    }
    const error = checks.$error || checks.classification;
    if (error) expected = checks.classification ?? "rejected";
    else if (view === "roots") expected = checks.$rootSet;
    else if (view === "polar") expected = [checks.r, checks.theta];
    else if (view === "complex") expected = [checks.re, checks.im];
    else if (view === "statistics") expected = checks;
    else expected = checks.value ?? checks.values;
    if (
      expected == null ||
      (view === "statistics" && !Object.keys(expected).length) ||
      (view === "complex" && expected.includes(undefined))
    )
      continue;
    await observe(
      c.id,
      c.equation,
      expected,
      async () => {
        await open(kind);
        await angle(r.angleUnit || "rad");
        await tab(kind === "equation" ? "coefficients" : "parameters");
        const prefix = "#sci-" + kind + "-";
        await field(prefix + "action", action);
        if (size) await field(prefix + "size", size);
        for (const [id, v] of Object.entries(values)) if (v !== undefined) await field(prefix + id, v);
        await key("exe");
        if (error) {
          await page.waitForFunction(() =>
            document.querySelector(".lcd-content .field-error")?.textContent.trim(),
          );
          const msg = await read(".lcd-content .field-error");
          if (checks.classification === "inconsistent")
            return msg.includes("∅") && /no solution/i.test(msg) ? "inconsistent" : msg;
          return /singular|unique|inconsistent|invertible|domain|zero|range|dependent|solution/i.test(msg)
            ? "rejected"
            : msg;
        }
        await page.waitForSelector('#card-scientific[data-lcd-tab="result"]');
        const host = loc(".lcd-content");
        if (kind === "distribution") {
          // Read the rendered number independently of the event caption,
          // reusable variables and expandable precision notes below it.
          const value = ".lcd-content .distribution-answer > strong";
          await loc(value).waitFor({ state: "visible" });
          return decimalNotation(normalize(await read(value)));
        }
        if (view === "matrix") {
          const matrix = await host
            .locator(".book-matrix-row")
            .evaluateAll((rows) => rows.map((row) => Array.from(row.children, (x) => x.textContent)));
          return Array.isArray(expected[0]) ? matrix : matrix.flat();
        }
        const parseComplex = (s) => {
          s = decimalNotation(normalize(s)).replaceAll(" ", "");
          if (!s.endsWith("i")) return [s, "0"];
          const body = s.slice(0, -1);
          const j = Array.from(body).findIndex(
            (v, i) => i > 0 && (v === "+" || v === "-") && !/[eE]/.test(body[i - 1]),
          );
          const imaginary = j < 0 ? body : body.slice(j);
          return [
            j < 0 ? "0" : body.slice(0, j),
            imaginary === "" || imaginary === "+" ? "1" : imaginary === "-" ? "-1" : imaginary,
          ];
        };
        const readQuantity = () => host.evaluate(el => {
          // The result precedes its diagnostic rows. Preserve the exponent in
          // textbook superscripts when converting the displayed number to text.
          const group = el.querySelector(".book-results:has(> small)");
          const primary = el.querySelector(".matrix-answer > .matrix-scroll");
          if (primary && !primary.getClientRects().length) throw Error("Hidden matrix answer");
          const value = (primary ?? group?.firstChild ?? el).cloneNode(true);
          for (const sup of value.querySelectorAll?.("sup") ?? []) sup.prepend("^");
          return value.textContent;
        });
        if (view === "complex") return parseComplex(await readQuantity());
        if (view === "polar") return (await readQuantity()).split("∠").map((s) => s.trim());
        if (view === "roots") {
          const arr = (await host.locator(".book-results span").allTextContents()).map((s) =>
            parseComplex(s.split("=")[1]),
          );
          const roots = arr.map(([re, im]) => ({ re, im }));
          if (roots.length !== expected.length) throw Error("Unexpected root count: " + JSON.stringify(arr));
          return expected.map((point) => {
            const i = roots.findIndex(
              (z) =>
                Math.abs(z.re - (point.re ?? point[0])) < 1e-7 &&
                Math.abs(z.im - (point.im ?? point[1])) < 1e-7,
            );
            if (i < 0) throw Error("Missing " + JSON.stringify(point) + " in " + JSON.stringify(arr));
            const z = roots.splice(i, 1)[0];
            return Array.isArray(point) ? [z.re, z.im] : z;
          });
        }
        if (view === "statistics") {
          const names = {
            x̄: "mean",
            Σx: "sum",
            "Σx²": "sumSquares",
            σx: "populationStd",
            sx: "sampleStd",
            "Q₁": "q1",
            Med: "median",
            "Q₃": "q3",
            "Cov(X,Y)": "covariance",
            r: "correlation",
            "R²": "rSquared",
            ŷ: "forecast",
          };
          const result = {};
          const entries = await host.evaluate((h) =>
            h.querySelector("dl")
              ? [...h.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])
              : [...h.querySelectorAll(".book-results span")].map((s) => s.textContent.split(" = ")),
          );
          for (const [label, v] of entries) {
            if (/^[abc]$/.test(label)) (result.coefficients ??= []).push(v);
            else if (/^[xy] · /.test(label)) {
              const [axis, stat] = label.split(" · ");
              (result[axis] ??= {})[names[stat] ?? stat] = v;
            } else result[names[label] ?? label] = v;
          }
          if (checks.predictions)
            result.predictions = await host.locator("tbody td:nth-child(2)").allTextContents();
          return result;
        }
        return normalize(await readQuantity()).replace(/\s/g, "");
      },
      { relative: c.rtol, absolute: c.atol },
    );
  }
}

async function auxiliaryCases({ observe, open, tab, field, key, loc, read, page }, cases) {
  await observe(
    "sheet-calculation-chain",
    "A1=2, B1=6; C1=A1+B1; SUM, AVG, MIN, MAX; change A1 to 10",
    ["8", "16", "32", "10.666666666666666", "6", "16"],
    async () => {
      await open("sheet");
      await tab("cells");
      const write = async (address, source) => {
        await loc('[data-address="' + address + '"]').click();
        await field("[data-field=source]", source);
        await key("exe");
        await loc('[data-address="' + address + '"]').waitFor();
      };
      await write("C1", "=A1+B1");
      const first = await read("[data-address=C1]");
      for (const [address, fn] of [
        ["A2", "SUM"],
        ["B2", "AVG"],
        ["C2", "MIN"],
        ["D2", "MAX"],
      ])
        await write(address, "=" + fn + "(A1:C1)");
      await write("A1", "10");
      return [
        first,
        ...(await Promise.all(["C1", "A2", "B2", "C2", "D2"].map((a) => read('[data-address="' + a + '"]')))),
      ];
    },
    1e-14,
  );
  await observe("sheet-circular-ui", "A1=C1 and C1=A1+B1", "cycle", async () => {
    await loc("[data-address=A1]").click();
    await field("[data-field=source]", "=C1");
    await key("exe");
    const str = await read("[data-address=A1]");
    return /cycle|circular/i.test(str) ? "cycle" : str;
  });
  for (const c of cases.filter((c) => c.op === "calc.sheet.recalculate")) {
    const cyclic = c.id === "sheet-cycle";
    const expected = cyclic
      ? [["circular_reference", "! Cycle", true], ["circular_reference", "! Cycle", true]]
      : c.req.cells.map((_, i) => c.checks["cells." + i + ".value"]);
    await observe(
      c.id,
      c.equation,
      expected,
      async () => {
        await open("sheet");
        async function write(address, source) {
          await tab("formula");
          await field("[data-field=address]", address);
          await loc("[data-field=address]").press("Tab");
          await field("[data-field=source]", source);
          await key("exe");
          await loc(".lcd-content table").waitFor();
        }
        if (c.id !== "sheet-edited")
          for (const { address, source } of c.req.cells) await write(address, source);
        for (const { address, sourceOrNull } of c.req.edits || []) await write(address, sourceOrNull);
        return Promise.all(c.req.cells.map((x) => {
          const selector = '[data-address="' + x.address + '"]';
          // Check both the stable error code and the plain-language English display.
          if (cyclic) return loc(selector).evaluate(cell => [
            cell.dataset.sheetError, cell.innerText.trim(),
            cell.title.includes("refers back") && cell.getAttribute("aria-label") === cell.title,
          ]);
          return read(selector);
        }));
      },
      { relative: c.rtol, absolute: c.atol },
    );
  }
  await observe(
    "sheet-product-ui",
    "Divide by an implied product or an explicit product. Read a negative cube root from another cell.",
    ["1", "9", "-8", "-2", "-800"],
    async () => {
      await open("sheet");
      await tab("cells");
      const seen = [];
      for (const [address, source] of [
        ["A6", "=6/2(1+2)"],
        ["B6", "=6/2*(1+2)"],
        ["C6", "-8"],
        ["D6", "=C6^(1/3)"],
        ["A7", "=1e2C6"],
      ]) {
        const cell = '[data-address="' + address + '"]';
        await loc(cell).click();
        await field("[data-field=source]", source);
        await key("exe");
        await loc(cell).filter({ hasText: /\S/ }).waitFor();
        seen.push(await read(cell));
      }
      return seen;
    },
  );
  await observe(
    "sheet-repair-ui",
    "Follow a failed formula to the cell it reads, fix the divisor, then return to the result.",
    ["formula_error", "divide_by_zero", "dependency_error", "D7", "=1/0", true, "true", "4", "9", false],
    async () => {
      await open("sheet");
      await tab("cells");
      const cell = address => loc('[data-address="' + address + '"]');
      const source = "[data-field=source]";
      for (const [address, formula] of [["D7", "=1/0"], ["A8", "=D7+5"]]) {
        await cell(address).click();
        await field(source, formula);
        await key("exe");
        await cell(address).waitFor();
      }
      const found = [
        await cell("D7").getAttribute("data-sheet-error"),
        await cell("D7").getAttribute("data-sheet-cause"),
        await cell("A8").getAttribute("data-sheet-error"),
      ];
      await cell("A8").click();
      await loc('[data-sheet-jump="D7"]').click();
      found.push(await loc("[data-field=address]").inputValue(), await loc(source).inputValue());
      await field(source, "4");
      found.push((await loc(source).getAttribute("aria-invalid")) === null);
      await key("exe");
      await loc('[data-sheet-jump="A8"]').click();
      found.push(await cell("A8").getAttribute("aria-selected"),
        await read("[data-address=D7]"), await read("[data-address=A8]"),
        await cell("A8").evaluate(item => item.hasAttribute("data-sheet-error")));
      return found;
    },
  );
  const fib = cases.find((c) => c.id === "fibonacci");
  if (fib)
    await observe(
      fib.id,
      fib.equation,
      Array.from({ length: fib.req.count }, (_, i) => [
        i,
        fib.checks["rows." + i + ".values.a"],
        fib.checks["rows." + i + ".sums.a"],
      ]),
      async () => {
        await open("recursion");
        await tab("rule");
        await field("[data-field=count]", fib.req.count);
        await key("exe");
        await loc(".lcd-content tbody tr").first().waitFor();
        return loc(".lcd-content tbody tr").evaluateAll((rows) =>
          rows.map((tr) => [...tr.cells].map((td) => td.textContent)),
        );
      },
    );
  await observe("recursion-fibonacci-ui", "F(10), sum(F(0)…F(10))", [55, 143], async () => {
    await open("recursion");
    await tab("rule");
    await field("[data-field=count]", 11);
    await key("exe");
    await loc(".lcd-content tbody tr:nth-child(11)").waitFor();
    return (await loc(".lcd-content tbody tr:last-child td").allTextContents()).slice(1);
  });
  await observe(
    "recursion-product-ui",
    "n(n+1)+(-8)^(n/3) for n from 0 through 3, including running totals",
    [[0, 1, 1], [1, 0, 1], [2, 10, 11], [3, 4, 15]],
    async () => {
      await open("recursion");
      await tab("rule");
      await field("[data-field=seeds]", "");
      await field("[data-field=rhs]", "n(n+1)+(-8)^(n/3)");
      await field("[data-field=count]", 4);
      await key("exe");
      await loc('[data-lcd-tab="table"] .lcd-content tbody tr:nth-child(4)').waitFor();
      return loc(".lcd-content tbody tr").evaluateAll((rows) =>
        rows.map((tr) => [...tr.cells].map((td) => td.textContent)),
      );
    },
  );
  for (const [values, rel, expected] of [
    ["1,-5,6", "lt", "(2, 3)"],
    ["1,0,-1,0", "ge", "[-1, 0] ∪ [1, +∞)"],
  ]) {
    await observe(
      "ineq-" + rel,
      "p(x) with coefficients " + values + " " + rel + " 0",
      expected,
      async () => {
        await open("inequality");
        await tab("coefficients");
        await field("[data-field=model]", "polynomial");
        await field("[data-field=coefficients]", values);
        await field("[data-field=relation]", rel);
        await key("exe");
        return normalize(await read(".lcd-content .lcd-output"));
      },
    );
  }
  await observe("base-xor-ui", "0xAA XOR 0x0F", [165, "A5", "0000000010100101", "245"], async () => {
    await open("base");
    await tab("parameters");
    await field("[data-field=radix]", "hex");
    await field("[data-field=width]", "word");
    await field("[data-field=a]", "AA");
    await field("[data-field=b]", "F");
    await field("[data-field=op]", "xor");
    await key("exe");
    await page.waitForSelector(".lcd-content tbody tr");
    return (await loc(".lcd-content tbody td:nth-child(2)").allTextContents()).map((v) =>
      v.replaceAll(" ", ""),
    );
  });
}

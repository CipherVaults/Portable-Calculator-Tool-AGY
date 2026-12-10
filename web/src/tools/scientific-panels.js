/* Data entry for the Scientific workbench. Each form submits a closed Rust op.
 * Decimal inputs stay strings. Floating graph and distribution inputs are parsed
 * explicitly, so a blank field can never be silently submitted as zero. */
import { engineCall } from "../engine.js";
import { el } from "../dom.js";
import { getCurrentLocale, localizeDigits, normalizeAsciiDigits, t } from "../i18n.js";
import { parseLocalizedFiniteNumber, parseLocalizedNumber, splitLocalizedList } from "../locale-number.js";
import { textbookExpression, textbookMatrix } from "./textbook.js";

const SCI_OPERATIONS = {
  calculus: [
    ["derivative", "d/dx"],
    ["secondDerivative", "d²/dx²"],
    ["integral", "∫ dx"],
    ["sum", "Σ"],
    ["product", "Π"],
  ],
  complex: [
    ["add", "A + B"],
    ["sub", "A − B"],
    ["mul", "A × B"],
    ["div", "A ÷ B"],
    ["abs", "|A|"],
    ["arg", "arg(A)"],
    ["conj", "conj(A)"],
    ["pow", "Aᴮ"],
    ["polar", "r ∠ θ → a + bi"],
    ["toPolar", "a + bi → r ∠ θ"],
  ],
  equation: [
    ["quadratic", "sci.quadratic"],
    ["cubic", "sci.cubic"],
    ["quartic", "lcd.quartic"],
    ["quintic", "lcd.quintic"],
    ["sextic", "lcd.sextic"],
    ["linear", "sci.linear"],
    ["root", "sci.root"],
    ["solveN", "SolveN"],
  ],
  matrix: [
    ["add", "A + B"],
    ["sub", "A − B"],
    ["mul", "A × B"],
    ["rref", "RREF(A)"],
    ["det", "det(A)"],
    ["inverse", "A⁻¹"],
    ["transpose", "Aᵀ"],
    ["dot", "u · v"],
    ["cross", "u × v"],
    ["norm", "|u|"],
    ["unit", "u / |u|"],
    ["angle", "∠(u,v)"],
  ],
  stat: [
    ["summary", "sci.summary"],
    ["paired", "lcd.paired"],
    ["linearReg", "y = a + bx"],
    ["quadraticReg", "y = a + bx + cx²"],
    ["exponentialReg", "y = a·exp(bx)"],
    ["logarithmicReg", "y = a + b·ln(x)"],
    ["powerReg", "y = a·xᵇ"],
  ],
  distribution: [
    ["normal", "N(μ, σ²)"],
    ["binomial", "Bin(n, p)"],
    ["poisson", "Pois(λ)"],
    ["geometric", "Geo(p)"],
    ["hypergeometric", "Hypergeo(N,M,n)"],
    ["studentT", "t(ν)"],
    ["chiSquare", "χ²(ν)"],
    ["f", "F(d₁,d₂)"],
  ],
};
const SCI_STATS = [
  ["n", "n"],
  ["mean", "x̄"],
  ["sum", "Σx"],
  ["sumSquares", "Σx²"],
  ["populationStd", "σx"],
  ["sampleStd", "sx"],
  ["min", "min"],
  ["q1", "Q₁"],
  ["median", "Med"],
  ["q3", "Q₃"],
  ["max", "max"],
];
const SCI_VECTOR_OPS = ["dot", "cross", "norm", "unit", "angle"];

function scienceLabel(text) {
  return /^(sci|lcd)\./.test(text)
    ? el("span", { text: t(text), dataset: { i18n: text } })
    : el("span", { text });
}

function scienceComplex(z, decimal = String) {
  const re = String(z.re),
    im = String(z.im);
  if (im === "0") return decimal(re);
  const abs = im.replace(/^-/, "");
  const unit = abs === "1" ? "" : decimal(abs);
  if (re === "0") return (im.startsWith("-") ? "−" : "") + unit + "i";
  return decimal(re) + (im.startsWith("-") ? " − " : " + ") + unit + "i";
}

function scienceAnswer(res, decimal, polar) {
  if (res.probabilities) {
    const items = res.probabilities.map((p) => p.endpoint || decimal(String(p.value)));
    const text = "[" + items.join(", ") + "]";
    return { text, node: el("span", { text: localizeDigits(text) }) };
  }
  if (Object.hasOwn(res, "phaseDefined")) {
    const text = decimal(res.r) + " ∠ " + (res.phaseDefined ? decimal(res.theta) : "—");
    return { text, node: el("span", { text: localizeDigits(text) }) };
  }
  if (res.endpoint) return { text: res.endpoint, node: el("span", { text: res.endpoint }) };
  if (Array.isArray(res.roots)) {
    const roots = res.roots.map((z, i) => "x" + ("₁₂₃₄₅₆"[i] || String(i + 1)) + " = " + scienceComplex(z, decimal));
    return {
      text: roots.join("  ·  "),
      node: el(
        "div",
        { className: "book-results" },
        roots.map((r) => el("span", { text: localizeDigits(r) })),
      ),
    };
  }
  if (res.coefficients || res.correlation !== undefined) {
    const rows = [];
    if (res.coefficients) {
      res.coefficients.forEach((v, i) => rows.push([String.fromCharCode(97 + i), v]));
      rows.push(["r", res.correlation], ["R²", res.rSquared]);
      if (res.forecast !== undefined) rows.push(["ŷ", res.forecast]);
    } else {
      rows.push(["Cov(X,Y)", res.covariance], ["r", res.correlation]);
    }
    if (res.x && res.y) {
      for (const [key, label] of SCI_STATS) {
        rows.push(["x · " + label, res.x[key]], ["y · " + label, res.y[key]]);
      }
    }
    const text = rows.map(([label, v]) => label + " = " + (v ?? "—")).join("  ·  ");
    return {
      text,
      node: el(
        "div",
        { className: "book-results" },
        rows.map(([label, v]) => el("span", { text: localizeDigits(label + " = " + (v ?? "—")) })),
      ),
    };
  }
  if (Array.isArray(res.values) && res.coverage) {
    const text = "{" + res.values.map((v) => decimal(String(v))).join(", ") + "}";
    return {
      text,
      node: el("div", {}, [
        el("strong", { text }),
        el("small", { text: res.coverage === "sampledWindow" ? t("lcd.sampledRoots") : "" }),
      ]),
    };
  }
  if (res.values) return scienceAnswer({ value: res.values }, decimal);
  if (Object.hasOwn(res, "re")) {
    const text = polar ? decimal(polar[0]) + " ∠ " + decimal(polar[1]) : scienceComplex(res, decimal);
    return { text, node: el("span", { text: localizeDigits(text) }) };
  }
  if (Object.hasOwn(res, "sumSquares")) {
    const items = SCI_STATS.map(([key, label]) => [
      label,
      res[key] == null ? "—" : decimal(String(res[key])),
    ]);
    const node = el("dl", { className: "book-stats" });
    for (const [label, val] of items)
      node.append(el("dt", { text: label }), el("dd", { text: localizeDigits(String(val)) }));
    return { text: items.map(([k, v]) => k + "=" + v).join(" · "), node };
  }
  if (Array.isArray(res.value)) {
    const matrix = (Array.isArray(res.value[0]) ? res.value : [res.value]).map((row) => row.map(decimal));
    return { text: matrix.map((row) => "[" + row.join(", ") + "]").join(" "), node: textbookMatrix(matrix) };
  }
  const text = decimal(String(res.value));
  return { text, node: textbookExpression(text) };
}

function sciencePlot(points, observations, shadeTo = null) {
  const canvas = el("canvas", {
    className: "lcd-stat-plot",
    attrs: { role: "img", "aria-label": t("sci.graph") },
  });
  canvas.width = 608;
  canvas.height = 142;
  const ctx = canvas.getContext("2d");
  const samples = [...points, ...observations].filter((p) => p.every(Number.isFinite));
  if (!samples.length || !ctx) return canvas;
  const xs = samples.map((p) => p[0]),
    ys = samples.map((p) => p[1]);
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(0, ...ys),
    y1 = Math.max(...ys);
  const project = ([x, y]) => [
    6 + ((x - x0) / (x1 - x0 || 1)) * 596,
    136 - ((y - y0) / (y1 - y0 || 1)) * 130,
  ];
  const colors = getComputedStyle(byLcdFace());
  ctx.strokeStyle = colors.getPropertyValue("--hw-lcd-accent");
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = 2.5;
  if (shadeTo !== null) {
    const shade = samples.filter((p) => p[0] <= shadeTo);
    if (shade.length) {
      ctx.beginPath();
      ctx.moveTo(...project([shade[0][0], 0]));
      for (const p of shade) ctx.lineTo(...project(p));
      ctx.lineTo(...project([shade.at(-1)[0], 0]));
      ctx.closePath();
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  ctx.beginPath();
  points.forEach((p, i) => {
    if (p.every(Number.isFinite)) ctx[i ? "lineTo" : "moveTo"](...project(p));
  });
  ctx.stroke();
  for (const p of observations) {
    ctx.beginPath();
    ctx.arc(...project(p), 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  return canvas;
}
function byLcdFace() {
  return document.getElementById("card-scientific");
}

export function mountScienceForm(
  kind,
  host,
  { angleUnit, complexMode, decimal, preview, publish, recordHistory, surface },
) {
  const actions = SCI_OPERATIONS[kind];
  const action = el("select", { id: "sci-" + kind + "-action" });
  for (const [value, label] of actions) {
    const opt = el("option", { value, text: /^(sci|lcd)\./.test(label) ? t(label) : label });
    if (/^(sci|lcd)\./.test(label)) opt.dataset.i18n = label;
    action.append(opt);
  }
  const size = el("select", { id: "sci-" + kind + "-size" }, [
    el("option", { value: "1", text: "1 × 1" }),
    el("option", { value: "2", text: "2 × 2" }),
    el("option", { value: "3", text: "3 × 3" }),
    el("option", { value: "4", text: "4 × 4" }),
    el("option", { value: "5", text: "5 × 5" }),
    el("option", { value: "6", text: "6 × 6" }),
  ]);
  size.value = "2";
  const sizeWrap = el("label", { className: "sci-field" }, [scienceLabel("sci.dimensions"), size]);
  const fields = el("div", { className: "sci-fields" });
  const error = el("div", { className: "field-error", attrs: { role: "alert" } });
  const go = el("button", {
    type: "submit",
    className: "calc-btn",
    id: "sci-" + kind + "-submit",
    text: t("action.calculate"),
    dataset: { i18n: "action.calculate" },
  });
  const form = el("form", { className: "sci-workform", attrs: { autocomplete: "off" } }, [
    el("div", { className: "sci-form-controls" }, [
      el("label", { className: "sci-field" }, [
        scienceLabel(kind === "distribution" ? "sci.distribution" : "sci.operation"),
        action,
      ]),
      sizeWrap,
    ]),
    fields,
    go,
    error,
  ]);
  host.append(form);
  let inputs = new Map();
  const drafts = new Map();
  let currentKey = "";
  let revision = 0;
  let result = null;
  let polarResult = null;
  let curve = null;

  function readField(name) {
    return (inputs.get(name)?.value || "").trim();
  }
  function numeric(name) {
    const parsed = parseLocalizedFiniteNumber(readField(name), getCurrentLocale());
    if (!parsed.ok || parsed.empty) throw new Error(t(parsed.messageKey || "error.invalidNumber"));
    return parsed.number;
  }
  function decimalText(name) {
    const raw = readField(name);
    const parsed = parseLocalizedNumber(raw, getCurrentLocale());
    if (parsed.ok && !parsed.empty) return parsed.canonical;
    if (parsed.code === "malformed_grouping") throw new Error(t(parsed.messageKey));
    return normalizeAsciiDigits(raw);
  }
  function field(parent, key, label, value, numericOnly = true) {
    const control = el("input", {
      type: "text",
      id: "sci-" + kind + "-" + key,
      value,
      className: "num-ltr",
      attrs: { dir: "ltr", required: "", spellcheck: "false", maxlength: numericOnly ? 256 : 4096 },
    });
    inputs.set(key, control);
    parent.append(el("label", { className: "sci-field" }, [scienceLabel(label), control]));
  }
  function grid(name, rows, cols, defaults) {
    const matrix = el("div", { className: "sci-matrix-input", attrs: { dir: "ltr" } });
    for (let r = 0; r < rows; r++) {
      const row = el("div", { className: "sci-matrix-input-row" });
      for (let c = 0; c < cols; c++) {
        const id = name + r + c;
        const value = Array.isArray(defaults) ? defaults[r][c] : r === c ? "1" : "0";
        const input = el("input", {
          type: "text",
          id: "sci-" + kind + "-" + id,
          value,
          className: "num-ltr",
          attrs: {
            dir: "ltr",
            required: "",
            maxlength: 256,
            "aria-label": name + "[" + (r + 1) + "," + (c + 1) + "]",
          },
        });
        inputs.set(id, input);
        row.append(input);
      }
      matrix.append(row);
    }
    fields.append(el("fieldset", { className: "sci-grid-field" }, [el("legend", { text: name }), matrix]));
  }
  function valuesGrid(name, rows, cols) {
    return Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => decimalText(name + r + c)),
    );
  }
  function snapshot() {
    return Object.fromEntries(Array.from(inputs, ([k, v]) => [k, v.value]));
  }
  function setValues(saved) {
    for (const [k, input] of inputs) if (typeof saved?.[k] === "string") input.value = saved[k];
  }
  function rebuild() {
    drafts.set(currentKey, snapshot());
    const op = action.value;
    const vector = kind === "matrix" && SCI_VECTOR_OPS.includes(op);
    const allowSize1 = kind === "matrix" && !vector;
    const allowLarge = (kind === "equation" && op === "linear") || (kind === "matrix" && !vector);
    for (const option of size.options) {
      const v = Number(option.value);
      option.disabled = (vector && (v < 2 || v > 3)) || (!allowSize1 && v === 1) || (!allowLarge && v > 4);
      option.textContent = vector ? option.value + "D" : option.value + " × " + option.value;
    }
    if (size.selectedOptions[0]?.disabled) size.value = vector ? "3" : "2";
    const n = Number(size.value);
    currentKey = op + ":" + n;
    inputs = new Map();
    fields.replaceChildren();
    sizeWrap.hidden = !((kind === "matrix" && op !== "rref") || (kind === "equation" && op === "linear"));
    error.textContent = "";
    if (kind === "calculus" || op === "root" || op === "solveN") {
      const series = op === "sum" || op === "product";
      field(
        fields,
        "expression",
        series ? "f(k)" : "f(x)",
        series ? (op === "sum" ? "k^2" : "k") : op === "root" ? "x^2-2" : "x^2",
        false,
      );
      if (["root", "derivative", "secondDerivative"].includes(op))
        field(fields, "x0", "x₀", op === "root" ? "1" : "2");
      else {
        field(fields, "a", series ? "k₀" : "a", series ? "1" : "0");
        field(fields, "b", series ? "k₁" : "b", series ? "10" : "1");
      }
    } else if (kind === "complex") {
      const polar = op === "polar";
      field(fields, "ar", polar ? "r" : "Re(A)", polar ? "2" : "1");
      field(fields, "ai", polar ? "θ" : "Im(A)", polar ? "0" : "1");
      if (["add", "sub", "mul", "div", "pow"].includes(op)) {
        field(fields, "br", "Re(B)", "2");
        field(fields, "bi", "Im(B)", "0");
      }
    } else if (kind === "equation") {
      if (op === "linear") {
        grid("A", n, n);
        grid("b", n, 1, [["1"], ["2"], ["3"], ["4"], ["5"], ["6"]]);
      } else {
        const defaults =
          op === "sextic"
            ? ["1", "0", "0", "0", "0", "0", "-1"]
            : op === "quintic"
              ? ["1", "0", "0", "0", "0", "-1"]
              : op === "quartic"
                ? ["1", "0", "0", "0", "-1"]
                : op === "cubic"
                  ? ["1", "-6", "11", "-6"]
                  : ["1", "-3", "2"];
        defaults.forEach((v, i) =>
          field(fields, "abcdefg"[i], "abcdefg"[i] + " · x" + "⁰¹²³⁴⁵⁶"[defaults.length - 1 - i], v),
        );
      }
    } else if (kind === "matrix") {
      if (SCI_VECTOR_OPS.includes(op)) {
        grid("u", 1, Math.min(n, 3), [["1", "0", "0"]]);
        if (!["norm", "unit"].includes(op)) grid("v", 1, Math.min(n, 3), [["0", "1", "0"]]);
      } else if (op === "rref") {
        field(fields, "matrix", "A", "1,2,5;2,5,12", false);
      } else {
        grid("A", n, n);
        if (["add", "sub", "mul"].includes(op)) grid("B", n, n);
      }
    } else if (kind === "distribution") {
      const query = el("select", { id: "sci-distribution-query" });
      for (const [v, label] of [
        ["cdf", "P(X ≤ x)"],
        ["survival", "P(X > x)"],
        ["interval", "P(a ≤ X ≤ b)"],
        ["inverse", "Q(p)"],
        ["density", "f(x)"],
      ])
        query.append(el("option", { value: v, text: label }));
      fields.append(query);
      inputs.set("query", query);
      for (const [id, label, v] of {
        normal: [
          ["mean", "μ", "0"],
          ["sigma", "σ", "1"],
        ],
        binomial: [
          ["n", "n", "10"],
          ["p", "p", "0.5"],
        ],
        poisson: [["lambda", "λ", "2"]],
        geometric: [["p", "p", "0.5"]],
        hypergeometric: [
          ["population", "N", "52"],
          ["successes", "M", "4"],
          ["draws", "n", "5"],
        ],
        studentT: [["df", "ν", "5"]],
        chiSquare: [["df", "ν", "5"]],
        f: [
          ["df1", "d₁", "5"],
          ["df2", "d₂", "10"],
        ],
      }[op])
        field(fields, id, label, v);
      field(fields, "x", "x / p / b", "1");
      field(fields, "lo", "a", "0");
    } else if (op === "summary") {
      field(fields, "values", "sci.sample", "2, 4, 4, 6", false);
    } else if (kind === "stat") {
      field(fields, "xs", "x", "1,2,3,4", false);
      field(fields, "ys", "y", "2,4,6,8", false);
      if (op !== "paired") {
        field(fields, "forecast", "ŷ(x) · x", "");
        inputs.get("forecast").required = false;
      }
    }
    setValues(drafts.get(currentKey));
    changed();
  }
  function expression() {
    const op = action.value;
    const f = readField("expression");
    if (op === "root") return f + " = 0";
    if (kind === "calculus") {
      return (
        op +
        "(" +
        f +
        "," +
        (["derivative", "secondDerivative"].includes(op)
          ? readField("x0")
          : readField("a") + "," + readField("b")) +
        ")"
      );
    }
    if (kind === "complex" && op === "polar") return readField("ar") + " ∠ " + readField("ai");
    if (kind === "complex") {
      const a = scienceComplex({ re: readField("ar"), im: readField("ai") });
      const b = scienceComplex({ re: readField("br"), im: readField("bi") });
      const symbol = { add: "+", sub: "−", mul: "×", div: "÷", pow: "^" }[op];
      return symbol
        ? "(" + a + ") " + symbol + " (" + b + ")"
        : op === "abs"
          ? "|" + a + "|"
          : op + "(" + a + ")";
    }
    if (op === "linear") return "A x = b";
    if (["sextic", "quintic", "quartic", "cubic", "quadratic"].includes(op)) {
      const vars =
        op === "sextic"
          ? ["x^6", "x^5", "x^4", "x^3", "x^2", "x", ""]
          : op === "quintic"
            ? ["x^5", "x^4", "x^3", "x^2", "x", ""]
            : op === "quartic"
              ? ["x^4", "x^3", "x^2", "x", ""]
              : op === "cubic"
                ? ["x^3", "x^2", "x", ""]
                : ["x^2", "x", ""];
      return (
        vars
          .map((v, i) => (readField("abcdefg"[i]) || "0") + v)
          .join(" + ")
          .replace(/\+ -/g, "− ") + " = 0"
      );
    }
    if (op === "summary") return "x = [" + readField("values") + "]";
    const label = actions.find(([id]) => op === id)?.[1] || "";
    return /^(sci|lcd)\./.test(label) ? t(label) : label;
  }
  function request() {
    const op = action.value,
      n = Number(size.value),
      angle = angleUnit();
    const f = normalizeAsciiDigits(readField("expression"));
    if (kind === "calculus") {
      const bounds = ["derivative", "secondDerivative"].includes(op)
        ? { x0: numeric("x0") }
        : op === "sum" || op === "product"
          ? { start: numeric("a"), end: numeric("b") }
          : { a: numeric("a"), b: numeric("b") };
      return ["calc.calculus", { action: op, expression: f, angleUnit: angle, ...bounds }];
    }
    if (kind === "complex") {
      const pair = (k) => [k + "r", k + "i"].map((key) => decimalText(key));
      return [
        "calc.complex",
        { action: op, a: pair("a"), angleUnit: angle, ...(inputs.has("br") ? { b: pair("b") } : {}) },
      ];
    }
    if (kind === "equation") {
      if (op === "solveN")
        return [
          "calc.equation",
          { action: op, expression: f, a: numeric("a"), b: numeric("b"), angleUnit: angle },
        ];
      if (op === "root")
        return ["calc.equation", { action: op, expression: f, x0: numeric("x0"), angleUnit: angle }];
      if (op === "linear")
        return [
          "calc.equation",
          { action: op, matrix: valuesGrid("A", n, n), rhs: valuesGrid("b", n, 1).flat() },
        ];
      return [
        "calc.equation",
        {
          action: "polynomial",
          coefficients: Array.from(inputs.keys(), (k) => decimalText(k)),
        },
      ];
    }
    if (kind === "matrix") {
      if (SCI_VECTOR_OPS.includes(op)) {
        return [
          "calc.vector",
          {
            action: op,
            angleUnit: angle,
            a: valuesGrid("u", 1, Math.min(n, 3))[0],
            ...(inputs.has("v00") ? { b: valuesGrid("v", 1, Math.min(n, 3))[0] } : {}),
          },
        ];
      }
      if (op === "rref")
        return [
          "calc.matrix",
          {
            action: op,
            a: readField("matrix")
              .split(";")
              .map((row) =>
                normalizeAsciiDigits(row)
                  .trim()
                  .split(/[\s,،]+/),
              ),
          },
        ];
      return [
        "calc.matrix",
        { action: op, a: valuesGrid("A", n, n), ...(inputs.has("B00") ? { b: valuesGrid("B", n, n) } : {}) },
      ];
    }
    if (kind === "distribution") {
      const q = readField("query");
      const family = { kind: op };
      for (const k of inputs.keys()) if (!["query", "x", "lo"].includes(k)) family[k] = numeric(k);
      const split = splitLocalizedList(readField("x"), getCurrentLocale());
      if (!split.ok || !split.values.length || split.values.length > 999 || split.values.some((v) => !Number.isFinite(Number(v))))
        throw Error(t(split.messageKey || "error.invalidNumber"));
      const terms = split.values;
      const makeQuery = (x) =>
        q === "interval"
          ? { kind: q, lo: numeric("lo"), hi: x }
          : q === "inverse"
            ? { kind: q, p: x }
            : { kind: q, x };
      const queries = terms.map((v) => makeQuery(Number(v)));
      return [
        "calc.stats",
        queries.length === 1
          ? { action: "distribution", family, query: queries[0] }
          : { action: "distributionBatch", family, queries },
      ];
    }
    if (kind === "stat" && op !== "summary") {
      const list = (k) => {
        const split = splitLocalizedList(readField(k), getCurrentLocale());
        if (!split.ok) throw new Error(t(split.messageKey || "error.invalidNumber"));
        return split.values.map(Number);
      };
      const xy = { x: list("xs"), y: list("ys") };
      return [
        "calc.stats",
        op === "paired"
          ? { action: "paired", ...xy }
          : {
              action: "regression",
              model: op.slice(0, -3),
              ...xy,
              ...(readField("forecast") ? { forecastAt: numeric("forecast") } : {}),
            },
      ];
    }
    if (op === "summary") {
      const split = splitLocalizedList(readField("values"), getCurrentLocale());
      if (!split.ok || !split.values.length) throw new Error(t(split.messageKey || "error.invalidNumber"));
      const values = split.values.map(Number);
      if (values.some((x) => !Number.isFinite(x)))
        throw new Error(t("error.invalidNumber"));
      return ["calc.stats", { action: op, values }];
    }
    return [
      "calc.stats",
      { action: op, ...Object.fromEntries(Array.from(inputs.keys(), (k) => [k, numeric(k)])) },
    ];
  }
  function changed() {
    revision++;
    error.textContent = "";
    result = null;
    polarResult = null;
    curve = null;
    preview(kind, expression());
  }
  function show() {
    preview(kind, expression());
    if (result) publish(kind, scienceAnswer(result, decimal, complexMode() === "polar" && polarResult));
  }
  async function calculate(save = true) {
    const ticket = ++revision;
    const expr = expression(),
      values = snapshot(),
      opKey = action.value,
      sizeKey = size.value,
      submittedAngle = angleUnit();
    error.textContent = "";
    try {
      const [name, args] = request();
      const response = await engineCall(name, args);
      if (ticket !== revision) return;
      if (response.ok !== "true" && kind === "equation" && args.action === "linear") {
        const family = await engineCall(name, { ...args, action: "classifiedLinear" });
        if (ticket !== revision) return;
        if (family.result?.classification === "inconsistent") {
          error.textContent = "∅ · " + t("graph.noSolution");
          preview(kind, expr);
          return;
        }
      }
      if (response.ok !== "true") throw new Error(t("sci.invalid") + " " + (response.error?.message || ""));
      result = response.result;
      if (Object.hasOwn(result, "re")) {
        const a = [result.re, result.im];
        if (a.every((value) => value === "0")) polarResult = ["0", "0"];
        else {
          const polar = await Promise.all(
            ["abs", "arg"].map((action) =>
              engineCall("calc.complex", { action, a, angleUnit: submittedAngle }),
            ),
          );
          if (ticket !== revision) return;
          polarResult = polar.every((r) => r.ok === "true") ? polar.map((r) => r.result.re) : null;
        }
      }
      const answer = scienceAnswer(result, decimal, complexMode() === "polar" && polarResult);
      if (kind === "stat" && result.predictions) {
        const xs = args.x,
          ys = args.y;
        curve = sciencePlot(
          xs.map((x, i) => [x, result.predictions[i]]).sort((a, b) => a[0] - b[0]),
          xs.map((x, i) => [x, ys[i]]),
        );
        const predictions = el("table", { className: "lcd-data", attrs: { dir: "ltr" } });
        const dataRow = (tag, values) =>
          el(
            "tr",
            {},
            values.map((value) => el(tag, { text: localizeDigits(String(value)) })),
          );
        predictions.append(
          el("thead", {}, [dataRow("th", ["x", "ŷ"])]),
          el(
            "tbody",
            {},
            xs.map((x, i) => dataRow("td", [x, result.predictions[i]])),
          ),
        );
        answer.node = el("div", {}, [answer.node, predictions]);
      }
      if (kind === "distribution" && args.query && args.family.kind === "normal") {
        const { mean, sigma } = args.family;
        const xs = Array.from({ length: 65 }, (_, i) => mean + (i / 8 - 4) * sigma);
        const points = await Promise.all(
          xs.map(async (x) => {
            const r = await engineCall("calc.stats", { action: "normalPdf", x, mean, sigma });
            return [x, r.result?.value];
          }),
        );
        if (ticket !== revision) return;
        curve = sciencePlot(points, [], args.query.kind === "cdf" ? args.query.x : null);
      }
      if (curve) answer.node = el("div", { className: "lcd-stat-result" }, [answer.node, curve]);
      publish(kind, { ...answer, data: result });
      if (save) {
        await recordHistory({
          tool: "scientific",
          calculator: "scientific",
          expression: expr,
          result: answer.text,
          inputs: { workbench: kind, op: opKey, size: sizeKey, fields: values, angleUnit: submittedAngle },
          ref: { traceLines: [expr, answer.text] },
          savedBy: "manual",
          surface,
        });
      }
    } catch (err) {
      if (ticket !== revision) return;
      result = null;
      error.textContent = err.message || t("sci.invalid");
      preview(kind, expr);
    }
  }
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    calculate();
  });
  fields.addEventListener("input", changed);
  action.addEventListener("change", rebuild);
  size.addEventListener("change", rebuild);
  rebuild();
  return {
    capture: () => ({ op: action.value, size: size.value, fields: snapshot() }),
    hasResult: () => Boolean(result),
    recalculate: () => calculate(false),
    show,
    clear: () => {
      drafts.clear();
      for (const field of inputs.values()) field.value = "";
      changed();
    },
    restore: async (data, commit = true) => {
      if (!actions.some(([id]) => id === data.op)) return;
      action.value = data.op;
      size.value = ["1", "2", "3", "4", "5", "6"].includes(data.size) ? data.size : "2";
      rebuild();
      setValues(data.fields);
      changed();
      if (commit) await calculate(false);
    },
  };
}

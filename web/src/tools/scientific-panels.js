/* Data entry for the Scientific workbench. Each form submits a closed Rust op.
 * Decimal inputs stay strings. Floating graph and distribution inputs are parsed
 * explicitly, so a blank field can never be silently submitted as zero. */
import { engineCall } from "../engine.js";
import { el } from "../dom.js";
import { localizeDigits, normalizeAsciiDigits, t } from "../i18n.js";
import { textbookExpression, textbookMatrix } from "./textbook.js";

const SCI_OPERATIONS = {
  calculus: [
    ["derivative", "d/dx"],
    ["integral", "∫ dx"],
    ["sum", "Σ"],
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
  ],
  equation: [
    ["quadratic", "sci.quadratic"],
    ["cubic", "sci.cubic"],
    ["linear", "sci.linear"],
    ["root", "sci.root"],
  ],
  matrix: [
    ["add", "A + B"],
    ["sub", "A − B"],
    ["mul", "A × B"],
    ["det", "det(A)"],
    ["inverse", "A⁻¹"],
    ["transpose", "Aᵀ"],
    ["dot", "u · v"],
    ["cross", "u × v"],
    ["norm", "|u|"],
    ["angle", "∠(u,v)"],
  ],
  stat: [
    ["summary", "sci.summary"],
    ["normalPdf", "sci.normalPdf"],
    ["normalCdf", "sci.normalCdf"],
    ["binomialPmf", "sci.binomialPmf"],
    ["binomialCdf", "sci.binomialCdf"],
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
const SCI_VECTOR_OPS = ["dot", "cross", "norm", "angle"];

function scienceLabel(text) {
  return text.startsWith("sci.")
    ? el("span", { text: t(text), dataset: { i18n: text } })
    : el("span", { text });
}

function scienceComplex(z, decimal = String) {
  const re = String(z.re), im = String(z.im);
  if (im === "0") return decimal(re);
  const abs = im.replace(/^-/, "");
  const unit = abs === "1" ? "" : decimal(abs);
  if (re === "0") return (im.startsWith("-") ? "−" : "") + unit + "i";
  return decimal(re) + (im.startsWith("-") ? " − " : " + ") + unit + "i";
}

function scienceAnswer(res, decimal, polar) {
  if (Array.isArray(res.roots)) {
    const roots = res.roots.map((z, i) => "x" + "₁₂₃"[i] + " = " + scienceComplex(z, decimal));
    return {
      text: roots.join("  ·  "),
      node: el(
        "div",
        { className: "book-results" },
        roots.map((r) => el("span", { text: localizeDigits(r) })),
      ),
    };
  }
  if (res.values) return scienceAnswer({ value: res.values }, decimal);
  if (Object.hasOwn(res, "re")) {
    const text = polar ? decimal(polar[0]) + " ∠ " + decimal(polar[1]) : scienceComplex(res, decimal);
    return { text, node: el("span", { text: localizeDigits(text) }) };
  }
  if (Object.hasOwn(res, "sumSquares")) {
    const items = SCI_STATS.map(([key, label]) => [label, res[key] == null ? "—" : decimal(String(res[key]))]);
    const node = el("dl", { className: "book-stats" });
    for (const [label, val] of items)
      node.append(el("dt", { text: label }), el("dd", { text: localizeDigits(String(val)) }));
    return { text: items.map(([k, v]) => k + "=" + v).join(" · "), node };
  }
  if (Array.isArray(res.value)) {
    const matrix = (Array.isArray(res.value[0]) ? res.value : [res.value]).map(row => row.map(decimal));
    return { text: matrix.map((row) => "[" + row.join(", ") + "]").join(" "), node: textbookMatrix(matrix) };
  }
  const text = decimal(String(res.value));
  return { text, node: textbookExpression(text) };
}

export function mountScienceForm(kind, host, { angleUnit, complexMode, decimal, preview, publish, recordHistory, surface }) {
  const actions = SCI_OPERATIONS[kind];
  const action = el("select", { id: "sci-" + kind + "-action" });
  for (const [value, label] of actions) {
    const opt = el("option", { value, text: label.startsWith("sci.") ? t(label) : label });
    if (label.startsWith("sci.")) opt.dataset.i18n = label;
    action.append(opt);
  }
  const size = el("select", { id: "sci-" + kind + "-size" }, [
    el("option", { value: "2", text: "2 × 2" }),
    el("option", { value: "3", text: "3 × 3" }),
  ]);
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
        scienceLabel(kind === "stat" ? "sci.distribution" : "sci.operation"),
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

  function readField(name) {
    return (inputs.get(name)?.value || "").trim();
  }
  function numeric(name) {
    const raw = normalizeAsciiDigits(readField(name));
    if (!raw || !Number.isFinite(Number(raw))) throw new Error(t("error.invalidNumber"));
    return Number(raw);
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
      Array.from({ length: cols }, (_, c) => normalizeAsciiDigits(readField(name + r + c))),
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
    const n = Number(size.value);
    currentKey = op + ":" + n;
    inputs = new Map();
    fields.replaceChildren();
    sizeWrap.hidden = !(
      (kind === "matrix" && !SCI_VECTOR_OPS.includes(op)) ||
      (kind === "equation" && op === "linear")
    );
    error.textContent = "";
    if (kind === "calculus" || op === "root") {
      field(
        fields,
        "expression",
        op === "sum" ? "f(k)" : "f(x)",
        op === "sum" ? "k^2" : op === "root" ? "x^2-2" : "x^2",
        false,
      );
      if (op === "root" || op === "derivative") field(fields, "x0", "x₀", op === "root" ? "1" : "2");
      else {
        field(fields, "a", op === "sum" ? "k₀" : "a", op === "sum" ? "1" : "0");
        field(fields, "b", op === "sum" ? "k₁" : "b", op === "sum" ? "10" : "1");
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
        grid("b", n, 1, [["1"], ["2"], ["3"]]);
      } else {
        const cubic = op === "cubic";
        const defaults = cubic ? ["1", "-6", "11", "-6"] : ["1", "0", "1"];
        defaults.forEach((v, i) =>
          field(
            fields,
            "abcd"[i],
            "abcd"[i] + " · " + (cubic ? ["x³", "x²", "x", "1"] : ["x²", "x", "1"])[i],
            v,
          ),
        );
      }
    } else if (kind === "matrix") {
      if (SCI_VECTOR_OPS.includes(op)) {
        grid("u", 1, 3, [["1", "0", "0"]]);
        if (op !== "norm") grid("v", 1, 3, [["0", "1", "0"]]);
      } else {
        grid("A", n, n);
        if (["add", "sub", "mul"].includes(op)) grid("B", n, n);
      }
    } else if (op === "summary") {
      field(fields, "values", "sci.sample", "1, 2, 3, 4, 5", false);
    } else if (op.startsWith("normal")) {
      field(fields, "x", "x", "0");
      field(fields, "mean", "μ", "0");
      field(fields, "sigma", "σ", "1");
    } else {
      field(fields, "n", "n", "10");
      field(fields, "k", "k", "5");
      field(fields, "p", "p", "0.5");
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
        (op === "derivative" ? readField("x0") : readField("a") + "," + readField("b")) +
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
    if (op === "cubic" || op === "quadratic") {
      const vars = op === "cubic" ? ["x^3", "x^2", "x", ""] : ["x^2", "x", ""];
      return (
        vars
          .map((v, i) => (readField("abcd"[i]) || "0") + v)
          .join(" + ")
          .replace(/\+ -/g, "− ") + " = 0"
      );
    }
    if (op === "summary") return "x = [" + readField("values") + "]";
    const label = actions.find(([id]) => op === id)?.[1] || "";
    return label.startsWith("sci.") ? t(label) : label;
  }
  function request() {
    const op = action.value,
      n = Number(size.value),
      angle = angleUnit();
    const f = normalizeAsciiDigits(readField("expression"));
    if (kind === "calculus") {
      const bounds =
        op === "derivative"
          ? { x0: numeric("x0") }
          : op === "sum"
            ? { start: numeric("a"), end: numeric("b") }
            : { a: numeric("a"), b: numeric("b") };
      return ["calc.calculus", { action: op, expression: f, angleUnit: angle, ...bounds }];
    }
    if (kind === "complex") {
      const pair = (k) => [k + "r", k + "i"].map((key) => normalizeAsciiDigits(readField(key)));
      return [
        "calc.complex",
        { action: op, a: pair("a"), angleUnit: angle, ...(inputs.has("br") ? { b: pair("b") } : {}) },
      ];
    }
    if (kind === "equation") {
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
          coefficients: Array.from(inputs.keys(), (k) => normalizeAsciiDigits(readField(k))),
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
            a: valuesGrid("u", 1, 3)[0],
            ...(op === "norm" ? {} : { b: valuesGrid("v", 1, 3)[0] }),
          },
        ];
      }
      return [
        "calc.matrix",
        { action: op, a: valuesGrid("A", n, n), ...(inputs.has("B00") ? { b: valuesGrid("B", n, n) } : {}) },
      ];
    }
    if (op === "summary") {
      const values = normalizeAsciiDigits(readField("values"))
        .split(/[\s,;،]+/)
        .filter(Boolean)
        .map(Number);
      if (!values.length || values.some((x) => !Number.isFinite(x)))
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
      sizeKey = size.value, submittedAngle = angleUnit();
    error.textContent = "";
    try {
      const [name, args] = request();
      const response = await engineCall(name, args);
      if (ticket !== revision) return;
      if (response.ok !== "true") throw new Error(t("sci.invalid") + " " + (response.error?.message || ""));
      result = response.result;
      if (Object.hasOwn(result, "re")) {
        const a = [result.re, result.im];
        if (a.every(value => value === "0")) polarResult = ["0","0"];
        else {
          const polar = await Promise.all(["abs","arg"].map(action =>
            engineCall("calc.complex", {action, a, angleUnit:submittedAngle})));
          if (ticket !== revision) return;
          polarResult = polar.every(r => r.ok === "true") ? polar.map(r => r.result.re) : null;
        }
      }
      const answer = scienceAnswer(result, decimal, complexMode() === "polar" && polarResult);
      publish(kind, answer);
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
    hasResult: () => Boolean(result),
    recalculate: () => calculate(false),
    show,
    clear: () => {
      drafts.clear();
      for (const field of inputs.values()) field.value = "";
      changed();
    },
    restore: async (data) => {
      if (!actions.some(([id]) => id === data.op)) return;
      action.value = data.op;
      size.value = data.size === "3" ? "3" : "2";
      rebuild();
      setValues(data.fields);
      changed();
      await calculate(false);
    },
  };
}

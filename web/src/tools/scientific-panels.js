/* Data entry for the Scientific workbench. Each form submits a closed Rust op.
 * Decimal inputs stay strings. Floating graph and distribution inputs are parsed
 * explicitly, so a blank field can never be silently submitted as zero. */
import { distributionCount, distributionProbability, extendedProbability, probabilityText } from "./distribution-data.js";
import { mountMatrixEntry, matrixAnswer, matrixAnswerBank, inverseFractions, inverseDisplay } from "./matrix-entry.js";
import { acceptsRectangle, forgetHiddenCells, mountMatrixShape, operandSize, savedShape, startShape,
  captureMatrixShapes, hasHiddenCells, restoreMatrixShapes } from "./matrix-shape.js";
import { mountKeptProblems, isEmptyProblem, matrixDraftKey, matrixOperandNames } from "./matrix-kept.js";
import { SCI_OPERATIONS } from "./instrument-directory.js";
import { statMessages, statNote } from "./scientific-errors.js";
import { vectorExact, vectorExactAnswer } from "./vector-exact.js";
import { engineCall } from "../engine.js";
import { parseCoefficient, resolveCoefficient, translateCoefficient } from "./scientific-coefficients.js";
import { bindDecimalInput, el, updateDraftText, trackDraftComposition } from "../dom.js";
import { getCurrentLocale, localizeDigits, normalizeAsciiDigits, normalizeLocale, t } from "../i18n.js";
import { parseLocalizedFiniteNumber, parseLocalizedNumber, splitLocalizedList, translateNumberDraft, formatLocaleScalarInput } from "../locale-number.js";
import { textbookExpression, textbookMatrix } from "./textbook.js";
import { quartileCaption, quartilesOutdated, usedQuartileMethod, withQuartileMethod } from "./quartile-method.js";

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
const VECTOR_ARITHMETIC = { vAdd: "add", vSub: "sub", vScale: "scale" };
const SCI_VECTOR_OPS = ["dot", "cross", "norm", "unit", "angle", "vAdd", "vSub", "vScale"];
const scienceDecimalPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const solverIdentifier = /^[A-Z_][A-Z0-9_]*$/;
const solverConstants = new Set(["E", "PI", "TRUE", "FALSE"]);
function scienceDecimalInput(raw, locale) {
  const normalized = normalizeAsciiDigits(String(raw)).trim();
  const parsed = parseLocalizedNumber(normalized, locale);
  if (!parsed.ok || parsed.empty || !scienceDecimalPattern.test(parsed.canonical)) throw Error(t("error.invalidNumber"));
  return parsed.canonical;
}
function scienceComplexPair(raw, locale) {
  const text = String(raw).replace(/\s/g, "").replaceAll("−", "-").replaceAll("－", "-")
    .replaceAll("＋", "+").replace(/[Ｅｅ]/g, "e").replaceAll("ｉ", "i");
  if (!text.endsWith("i")) return [scienceDecimalInput(text, locale), "0"];
  const term = text.slice(0, -1);
  const pos = Array.from(term).findIndex((c, i) => i > 0 && /[+-]/.test(c) && !/e/i.test(term[i-1]));
  const imaginary = pos < 0 ? term : term.slice(pos);
  return [pos < 0 ? "0" : scienceDecimalInput(term.slice(0, pos), locale),
    imaginary === "" || imaginary === "+" ? "1" : imaginary === "-" ? "-1" : scienceDecimalInput(imaginary, locale)];
}

// Compound inputs have their own syntax. Never run a number formatter
// over the variable names, formulas, exponents or list separators in them.
function scientificDraft(raw, from, to, key, max) {
  const ratio = translateCoefficient(raw, from, to, max);
  if (ratio) return ratio;
  if (key === "bindings") {
    let valid = true;
    const text = raw.split(/([;\n])/).map(pair => {
      if (!pair.trim() || pair === ";") return pair;
      const assignment = /^(\s*[A-Z_][A-Z0-9_]*\s*=\s*)(.+?)(\s*)$/i.exec(pair);
      if (!assignment) { valid = false; return pair; }
      const next = translateNumberDraft(assignment[2], from, to);
      if (next.locale !== to) valid = false;
      return assignment[1] + next.raw + assignment[3];
    }).join("");
    return valid && text.length <= max ? { raw: text, locale: to } : { raw, locale: from };
  }
  if (/[iｉ]\s*$/.test(raw) && from && from !== to) {
    try {
      const [real, imaginary] = scienceComplexPair(raw, from);
      try {
        const [x, y] = scienceComplexPair(raw, to);
        if (x === real && y === imaginary) return { raw, locale: to };
      } catch { /* A translated decimal separator may be necessary. */ }
      const text = formatLocaleScalarInput(real, to) + (/^[+-]/.test(imaginary) ? "" : "+") +
        formatLocaleScalarInput(imaginary, to) + "i";
      const [a, b] = scienceComplexPair(text, to);
      if (a === real && b === imaginary && text.length <= max) return { raw: text, locale: to };
    } catch { /* Keep the exact draft and its original syntax until edited. */ }
    return { raw, locale: from };
  }
  return translateNumberDraft(raw, from, to, ["values", "xs", "ys", "breakpoints", "x"].includes(key), max);
}

function scienceLabel(text) {
  return /^(sci|lcd|lab|math|bundle|db)\./.test(text)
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
  if (res.target && Object.hasOwn(res, "lft")) {
    const rows = [[res.target, res.value], ["Lft", res.lft], ["Rgt", res.rgt], ["Lft − Rgt", res.residual]];
    const lines = rows.map(([key, value], i) =>
      key + (i === 0 && String(res.residual) !== "0" ? " ≈ " : " = ") + (value ?? "—"));
    return { text: lines.join(" · "), node: el("div", { className: "book-results" },
      lines.map(text => el("span", { text: localizeDigits(text) }))) };
  }
  if (Array.isArray(res.eigenvalues)) {
    const text = res.eigenvalues.map((z, i) => "λ" + (i+1) + " = " +
      (typeof z === "object" ? scienceComplex(Array.isArray(z) ? {re:z[0], im:z[1]} : z, decimal) : decimal(String(z)))).join(" · ");
    return {text, node:el("span", {text:localizeDigits(text)})};
  }
  if (Array.isArray(res.valueComplex)) {
    const display = z => scienceComplex(Array.isArray(z) ? {re:z[0], im:z[1]} : z, decimal);
    if (!Array.isArray(res.valueComplex[0])) {
      const text = display(res.valueComplex);
      return {text, node:el("span",{text:localizeDigits(text)})};
    }
    const rows = res.valueComplex.map(row => row.map(display));
    return {text:rows.map(row => "[" + row.join(", ") + "]").join(" "), node:textbookMatrix(rows)};
  }
  if (Object.hasOwn(res, "zLow")) {
    const text = ["zLow", "zUp", "low", "high"].map(k => k + " = " + (res[k] ?? "—")).join(" · ");
    return {text, node:el("span",{text:localizeDigits(text)})};
  }
  if (res.probabilities) {
    const items = res.probabilities.map((p) => Object.hasOwn(p, "zLow") ? scienceAnswer(p, decimal).text :
      p.endpoint || decimal(String(p.value)));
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

// An unsuccessful search can return a finite sample. Keep it available for
// checking the residual, but never format it as a solution (even in a preview).
function solverFailure(result, bounded) {
  const title = t("sci.solveUnconfirmed");
  const reason = t(scienceMessageKeys.get(result.status) || "sci.goalMissed");
  const advice = t(result.status === "domain_error" ? "sci.solveDomain" :
    bounded ? "sci.solveBounds" : "sci.solveRetry");
  const trial = result.value == null ? [] : [
    [t("sci.solveTest") + " (" + result.target + ")", result.value],
    [t("sci.solveLeft"), result.lft],
    [t("sci.solveRight"), result.rgt],
    [t("sci.solveDifference"), result.residual],
  ];
  const readings = [...trial,
    [t("sci.solveIterations"), result.iterations],
    [t("sci.method"), t(bounded ? "sci.solveInterval" : "sci.solveStart")],
    [t("sci.tier"), result.arithmeticTier === "decimal34" ? "Decimal34" : result.arithmeticTier],
  ].filter(([, value]) => value != null);
  const notices = [...(result.warnings || []), ...(result.limitations || [])].map(message =>
    scienceMessageKeys.has(message) ? t(scienceMessageKeys.get(message)) : String(message));
  const text = [title, reason, advice, ...readings.map(row => row.join(" ")), ...notices].join(" · ");
  const node = el("div", {
    className: "book-results area-result", dataset: { solverStatus: result.status }, attrs: { dir: "auto" },
  }, [
    el("strong", { className: "area-warning", text: title }),
    el("span", { text: reason }),
    el("small", { text: advice }),
  ]);
  const meta = el("dl", { className: "area-readings" });
  for (const [key, value] of readings) {
    meta.append(el("dt", { text: key }), el("dd", { text: localizeDigits(String(value)), attrs: { dir: "ltr" } }));
  }
  const notes = notices.map(text => el("p", { className: "area-note", text }));
  const details = el("details", { className: "area-details", attrs: { dir: "auto" } }, [
    el("summary", { text: t("sci.areaDetails") }), meta, ...notes,
  ]);
  const companion = el("section", { className: "area-companion" }, [
    node.cloneNode(true), meta.cloneNode(true), ...notes.map(item => item.cloneNode(true)),
  ]);
  return { text, node, details, companion, reviseSolver: true, localize: () => solverFailure(result, bounded) };
}

// Keep a failed accuracy check visible on the LCD, in History and
// on the companion. A grid of identical samples cannot establish zero.
function integralAnswer(result, answer, formula, bounds) {
  const missed = result.status === "unresolved_narrow_feature";
  const rounding = result.status === "rounding_limited";
  // Only this status confirms the area. Treat one from another engine
  // version that this screen does not know as an estimate.
  const warning = result.status !== "converged";
  const status = t(missed ? "sci.areaUnknown" : warning ? "sci.areaEstimate" : "sci.goalMet");
  const pole = missed && result.limitations?.some(reason => areaMessages.get(reason) === "sci.areaPole");
  const advice = !warning ? "" : t(pole ? "sci.areaPole" : missed ? "sci.areaSplit" :
    rounding ? "sci.areaRounding" : result.status === "budget_exhausted" ? "sci.areaLimit" :
    "sci.limitedSamples");
  const method = result.method === "tanhSinh" ? "Tanh–sinh" : t("graph.gauss");
  const rows = [
    [t("sci.method"), method],
    [t("sci.tier"), result.arithmeticTier],
    [t("sci.areaError"), result.errorEstimate == null ? "—" : Number(result.errorEstimate).toExponential(3)],
    [t("sci.areaWork"), String(result.evaluations)],
  ];
  const text = [warning && status, !missed && answer.text, warning ? advice : status,
    ...rows.map(row => row.join(" = ")), t("sci.limitedSamples")].filter(Boolean).join(" · ");
  const children = [];
  if (warning) children.push(el("strong", { className: "area-warning", text: status }));
  if (!missed) children.push(el("bdi", { attrs: { dir: "ltr" } }, [answer.node]));
  children.push(el("small", { text: advice || status }));
  const node = el("div", {
    className: "book-results area-result", dataset: { areaStatus: result.status }, attrs: { dir: "auto" },
  }, children);
  const meta = el("dl", { className: "area-readings" });
  for (const [key, value] of rows) {
    meta.append(el("dt", { text: key }), el("dd", { text: value, attrs: { dir: "auto" } }));
  }
  const hint = el("p", { className: "area-note", text: t("sci.limitedSamples") });
  const details = el("details", { className: "area-details", attrs: { dir: "auto" } }, [
    el("summary", { text: t("sci.areaDetails") }), meta, hint,
  ]);
  const companion = el("section", { className: "area-companion" }, [
    el("h3", { text: t("lcd.integral") }),
    el("div", { className: "area-expression", attrs: { dir: "ltr" },
      text: "∫ [" + bounds.join(", ") + "]  " + formula + " dx" }),
    node.cloneNode(true), meta.cloneNode(true), hint.cloneNode(true),
  ]);
  return { text, node, details, companion, reviseArea: warning && !pole && !rounding };
}

function discreteFamily(kind) {
  return ["binomial", "poisson", "geometric", "hypergeometric"].includes(kind);
}

function distributionCaption(query, family) {
  const { kind, x, lo, hi, p, area } = query;
  if (kind === "interval") return "P(" + lo + " ≤ X ≤ " + hi + ")";
  if (kind === "survival") return "P(X > " + x + ")";
  if (kind === "rightInclusive") return "P(X ≥ " + x + ")";
  if (kind === "cdf") return "P(X ≤ " + x + ")";
  if (kind === "inverse") return "Q(" + p + ")";
  if (kind === "invNormCenter") return "P(x₁ ≤ X ≤ x₂) = " + area;
  return discreteFamily(family) ? "P(X = " + x + ")" : "f(" + x + ")";
}

function distributionAnswer(args, result, decimal) {
  const query = args.query ?? args.queries[0];
  const describe = row => {
    if (row.endpoint) return row.endpoint === "negativeInfinity" ? "−∞" : "+∞";
    if (row.tail === "center")
      return "[" + decimal(String(row.low)) + "; " + decimal(String(row.high)) + "]";
    const tail = extendedProbability(row);
    if (tail) {
      if (tail.upperBound) return probabilityText(tail);
      const formatted = decimal(tail.decimal);
      // A fixed number of decimal places would display zero for this result.
      return /^0(?:\.0*)?$/.test(formatted) ? probabilityText(tail) : formatted;
    }
    return decimal(String(row.value));
  };
  const value = result.probabilities ? "[" + result.probabilities.map(describe).join("; ") + "]" : describe(result);
  const caption = args.query ? distributionCaption(query, args.family.kind) :
    query.kind === "rightInclusive" ? "P(X ≥ x)" : "";
  const marker = query.kind === "invNormCenter" ? " ⇒ " :
    extendedProbability(result)?.upperBound ? " " :
    result.arithmeticTier === "exact" || result.endpoint ? " = " : " ≈ ";
  const text = caption ? caption + marker + value : value;
  const node = el("div", { className: "distribution-answer", attrs: { dir: "ltr" } }, [
    ...(caption ? [el("span", { text: localizeDigits(caption + marker) })] : []),
    el("strong", { text: localizeDigits(value) }),
  ]);
  const details = el("details", { className: "distribution-details" }, [
    el("summary", { text: t("sci.method") + " · " + t("sci.tier") }),
  ]);
  if (result.probabilities) details.append(scienceLabel("sci.distOrder"));
  const rows = result.probabilities ?? [result];
  const precisionNotes = [];
  if (rows.some(row => extendedProbability(row)?.decimal)) precisionNotes.push("sci.distScaled");
  if (rows.some(row => extendedProbability(row)?.upperBound)) precisionNotes.push("sci.distBound");
  for (const key of precisionNotes) details.append(scienceLabel(key));
  // Preserve the original method ID, precision and all caveats in the
  // calculation record. Keep the visible notes in the selected language.
  const explanatoryNotes = new Map([
    ["Finite-precision distribution kernel on its supported parameter domain.", "sci.distFinite"],
    ["Exact integer binomial counts. Probabilities round once to binary64.", "sci.distCounts"],
    ["Each query uses the same distribution parameters.", "sci.distParameters"],
  ]);
  const notes = new Set([...(result.limitations || []), ...(result.warnings || [])]);
  const first = result.probabilities?.[0] ?? result;
  if (result.probabilities) {
    for (const row of result.probabilities)
      for (const line of [...(row.limitations || []), ...(row.warnings || [])]) notes.add(line);
  }
  for (const line of notes)
    details.append(explanatoryNotes.has(line) ? scienceLabel(explanatoryNotes.get(line)) : el("span", { text: line }));
  if (query.kind === "invNormCenter" && args.query)
    details.append(el("bdi", { text: localizeDigits("zLow = " + result.zLow + " · zUp = " + result.zUp), attrs: { dir: "ltr" } }));
  details.append(el("code", { text: first.method + " · " + first.arithmeticTier, attrs: { dir: "ltr" } }));
  return { text, node, details, notes: [...precisionNotes.map(k => t(k)),
    ...[...notes].map(line => explanatoryNotes.has(line) ? t(explanatoryNotes.get(line)) : line)] };
}

function distributionView(args, data, decimal, plot) {
  // Only rebuild the text. Locale changes must never submit another request,
  // change stored results or add a second history entry.
  const localize = () => {
    const answer = distributionAnswer(args, data, decimal);
    if (plot) {
      plot.setAttribute("aria-label", t("sci.graph") + " · " + localizeDigits(answer.text));
      answer.node = el("div", { className: "lcd-stat-result" }, [answer.node, plot]);
    }
    return answer;
  };
  return { ...localize(), localize };
}

async function normalCurve(query, result) {
  // Draw in standard units. Sampling mu + k*sigma can overflow, or collapse
  // to just mu when the spread is smaller than the spacing of nearby floats.
  const xs = Array.from({ length: 129 }, (_, i) => i / 16 - 4);
  const queries = xs.map(x => ({ kind: "density", x }));
  if (query.kind === "inverse") queries.push(query);
  const response = await engineCall("calc.stats", {
    action: "distributionBatch", family: { kind: "normal", mean: 0, sigma: 1 }, queries,
  });
  const rows = response.result?.probabilities;
  if (!rows) return null;
  let range = null;
  if (query.kind === "cdf" && result.bounds?.zUp !== undefined) range = [-Infinity, result.bounds.zUp];
  if (query.kind === "survival" && result.bounds?.zLow !== undefined) range = [result.bounds.zLow, Infinity];
  if (query.kind === "interval" && result.bounds?.zLow !== undefined && result.bounds?.zUp !== undefined)
    range = [result.bounds.zLow, result.bounds.zUp];
  if (query.kind === "invNormCenter") range = [result.zLow, result.zUp];
  if (query.kind === "inverse" && Number.isFinite(rows.at(-1).value)) range = [-Infinity, rows.at(-1).value];
  return sciencePlot(xs.map((x, i) => [x, rows[i].value]), [], range);
}

function sciencePlot(points, observations, range = null) {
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
  if (range) {
    // Clip the continuous curve at both bounds rather than dropping an
    // entire sample interval at either end of a narrow band.
    const left = Math.max(x0, range[0]), right = Math.min(x1, range[1]);
    if (left < right) {
      const x = project([left, 0])[0];
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, 0, project([right, 0])[0] - x, canvas.height);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(...project([x0, 0]));
      for (const point of samples) ctx.lineTo(...project(point));
      ctx.lineTo(...project([x1, 0]));
      ctx.closePath();
      ctx.globalAlpha = 0.27;
      ctx.fill();
      ctx.restore();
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

const areaMessages = new Map([
  ["No finite value at an integration endpoint.", "sci.areaEndpoint"],
  ["The interval contains a possible pole.", "sci.areaPole"],
  ["The result is outside the finite real domain.", "sci.areaDomain"],
  ["An improper integral requires distinct finite endpoints.", "sci.areaDistinct"],
  ["Supply at most 200 breakpoints strictly inside the integration interval.", "sci.areaBreaks"],
  ["Integration tolerance must be finite and positive.", "sci.areaTolerance"],
  ["Insufficient resolution near an integration endpoint.", "sci.areaConvergence"],
  ["The transformed integrand does not decay at an endpoint.", "sci.areaConvergence"],
  ["Improper integral diverges or its transformed tails did not converge within tolerance.", "sci.areaConvergence"],
  ["Too many interior features. Use shorter intervals.", "sci.areaLimit"],
]);

// Localize the explanatory text and preserve machine identifiers, raw
// response objects and any as-yet untranslated warning without alteration.
const scienceMessageKeys = new Map([
  ["Population variance divides by total frequency. Sample variance divides by total frequency minus one.", "sci.varianceDivisor"],
  ["Bounded numerical search; does not prove uniqueness or absence of other roots.", "sci.solveRange"],
  ["Finite-precision numerical evaluation.", "sci.finiteMath"],
  ["The error estimate is heuristic. Finite samples can miss narrow peaks or interior singularities.", "sci.limitedSamples"],
  ["The exact array holds fractions; the value array gives decimal projections.", "sci.fractionTable"],
  ["Residual is the infinity norm of A times its computed inverse minus I. It does not bound forward error.", "sci.inverseResidual"],
  ["Row-scaled rational elimination certifies pivot columns; displayed values use Decimal34.", "sci.pivotProof"],
  ["Numerical rank uses a relative 1e-32 cancellation cutoff and can change with input perturbations.", "sci.rankCut"],
  ["Ill-conditioned matrix: small backward residuals can coexist with large forward errors.", "sci.illConditioned"],
  ["Ill-conditioned matrix: the infinity-norm condition estimate exceeds the Decimal34 exponent range.", "sci.conditionRange"],
  ["converged", "sci.goalMet"], ["stalled", "sci.goalStalled"],
  ["no_sign_change", "sci.goalNoSign"], ["domain_error", "sci.goalDomain"], ["not_converged", "sci.goalMissed"],
]);

export function scienceDiagnosticRows(data) {
  const labels = {method:"sci.method", methodMetadata:"sci.method", status:"sci.status", arithmeticTier:"sci.tier",
    warnings:"sci.warnings", limitations:"sci.limits", assumptions:"sci.assumptions",
    errorEstimate:"ε", evaluations:"N", conditionEstimate:"κ", iterations:"k", residualRms:"RMS", converged:"✓"};
  return Object.entries(labels).filter(([k]) => Object.hasOwn(data, k)).flatMap(([key,label]) => {
    const value = data[key];
    const format = v => {
      if (key === "method" && v === "centeredScaledLeastSquares") return t("lab.methodCentered");
      if (key === "method" && v === "centeredWeightedCovariance") return t("lab.methodCovariance");
      if (["warnings", "limitations"].includes(key) && statMessages.has(v)) return statNote(v);
      if (data.inputTreatment === "decimal34_centered") {
        if (key === "method" && v === "shiftedWeightedMoments") return t("sci.centeredMethod");
        if (key === "arithmeticTier") return t("sci.centeredNote");
      }
      if (key === "converged" && typeof v === "boolean") return v ? t("sci.reached") : t("sci.notReached");
      if (["status","warnings","limitations"].includes(key) && scienceMessageKeys.has(v)) return t(scienceMessageKeys.get(v));
      return typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "—");
    };
    const parts = Array.isArray(value) ? value.map(format) : [format(value)];
    return parts.length ? [[label.startsWith("sci.") ? t(label) : label, parts.join(" · ")]] : [];
  });
}

export function mountScienceForm(
  kind,
  host,
  { angleUnit, settings, complexMode, decimal, preview, publish, recordHistory, surface, bindings = () => ({}),
    readList, listFile, storeList, registerWrite = () => {}, changed: schedule = () => {}, capsule,
    quartiles = () => "standard", fractionResult = () => "improper" },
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
  for (let dimension = 7; dimension <= 16; dimension++)
    size.append(el("option",{value:dimension,text:dimension}));
  const sizeWrap = el("label", { className: "sci-field" }, [scienceLabel("sci.dimensions"), size]);
  const fields = el("div", { className: "sci-fields" });
  const error = el("div", { className: "field-error", attrs: { role: "alert", dir: "auto" } });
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
  const locales = new WeakMap();
  const composing = new WeakMap();
  const drafts = new Map();
  let currentKey = "";
  let revision = 0;
  let restoringTicket = null,
    runningTicket = null;
  let result = null;
  let inverseProof = null, inverseFormat = null;
  let polarResult = null;
  let curve = null;
  let bank = {};
  let rectangle = null;
  let shape = null;
  let square = size.value;
  let unsolved = false, resumed = false;
  const kept = kind !== "matrix" ? null : mountKeptProblems({
    label: op => {
      const text = actions.find(([id]) => id === op)[1];
      return /^(sci|lcd)\./.test(text) ? t(text) : text;
    },
    open: openKept,
    discard: discardCurrent,
  });
  if (kept) form.querySelector(".sci-form-controls").prepend(kept.root);

  // A waiting problem contains no register bank, History row or other drafts.
  // Capture dimensions from the outgoing grid, even after a menu has changed.
  function matrixProblem(key = currentKey, draft = snapshot()) {
    const [op, side] = key.split(":");
    const { fields, numberLocales } = draft;
    const dimension = acceptsRectangle(op) ? (isSquare(fields) ? fields.rows : "") : side || square;
    const entry = { op, size: dimension, fields, numberLocales };
    if (acceptsRectangle(op)) {
      const shapes = captureMatrixShapes(size, new Map(), entry, square);
      if (shapes) entry.matrixShapes = shapes;
    }
    return entry;
  }
  function unfinished(entry, edited = unsolved) {
    return (edited || entry.matrixShapes?.views[entry.op]) && !isEmptyProblem(entry);
  }
  function currentDraft() {
    const entry = matrixProblem();
    return unfinished(entry) ? entry : null;
  }
  // On reload the controls contain no copies of the grid. Reconstruct only
  // the editor History will replace, including every intentionally blank cell.
  function previousProblem(key, draft) {
    const problem = matrixProblem(key, draft);
    const { op, size } = problem;
    if (op === "rref" || "A00" in draft.fields || "u00" in draft.fields) return problem;
    const fields = { ...draft.fields }, numberLocales = { ...draft.numberLocales };
    const shape = acceptsRectangle(op) && savedShape(op, problem);
    keepOperands(currentKey, snapshot());
    for (const name of matrixOperandNames(op)) {
      const group = operandGroup(key, fields, name);
      const source = operands.get(group + (fields.matrixMode === "complex" ? ":complex" : ""));
      const [rows, cols] = shape ? operandSize(op, name, shape) : ["uv".includes(name) ? 1 : +size, +size];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const cell = cellKey(name, r, c);
        fields[cell] = source?.fields[cell] ?? "";
        if (source?.numberLocales[cell]) numberLocales[cell] = source.numberLocales[cell];
      }
    }
    return { ...problem, fields, numberLocales };
  }
  function prepareMatrixHistory(data) {
    if (!actions.some(([id]) => id === data.op)) return false;
    const key = matrixDraftKey(data);
    const prior = key !== currentKey && drafts.get(key);
    const entries = [];
    if (prior) {
      const previous = previousProblem(key, prior);
      if (unfinished(previous, prior.unsolved === true)) entries.push(previous);
    }
    entries.push(currentDraft());
    return kept.exchange(entries);
  }
  function openKept(next, cycling = true) {
    // Keep editing cycles through all drafts. The operation menu should
    // instead restore the most recent edit when the user switches back.
    if (!kept.exchange([currentDraft()], next, cycling)) return;
    loadProblem(next, { fromButton: true });
    schedule();
    action.focus();
  }
  function discardCurrent() {
    // The confirmation names only the problem on screen. Other operations,
    // the register bank and the waiting list must all survive this action.
    forgetHiddenCells(size, action.value);
    rectangle?.close();
    for (const [key, node] of inputs) {
      if (/^[ABuv]\d/.test(key)) node.value = "";
      if (["rowB", "scalar", "exponent"].includes(key)) node.value = "2";
      if (key === "rowA") node.value = "1";
      node.removeAttribute("aria-invalid");
    }
    unsolved = resumed = false;
    changed();
    markCoefficient(null);
    schedule();
    action.focus();
  }
  function navigateMatrix(sizeChange) {
    if (kind !== "matrix") return rebuild();
    const current = matrixProblem();
    if (!sizeChange && current.op !== action.value) {
      const next = kept.find(action.value);
      if (next) {
        action.value = current.op;
        return openKept(next, false);
      }
    }
    // The RREF paste editor is separate from the shared Mat A grid. Its
    // incomplete text and chosen separators must survive an operation change.
    if ((resumed || kept.hasWaiting() || current.op === "rref") &&
        unfinished(current) && !kept.exchange([current])) {
      action.value = current.op;
      size.value = current.size;
      return;
    }
    rebuild();
  }

  function clearMessage() {
    error.replaceChildren();
    form.querySelector("[data-area-open]")?.remove();
  }
  function areaError(key, offer, restoring) {
    result = null;
    preview(kind, expression());
    error.id = "sci-calculus-error";
    error.dir = "auto";
    error.replaceChildren(el("span", { text: t(key), dataset: { i18n: key } }));
    let target = error;
    if (offer) {
      // This is an explicit copy. Never change methods, discard a
      // breakpoint or save a calculation on the user's behalf.
      const open = el("button", {
        type: "button", text: t("sci.areaOpen"),
        dataset: { areaOpen: "improper", i18n: "sci.areaOpen" },
        attrs: { "aria-describedby": error.id, dir: "auto" },
      });
      open.addEventListener("click", () => {
        const prior = snapshot();
        action.value = "improperIntegral";
        rebuild();
        setValues(prior);
        changed();
        schedule();
        action.focus();
      });
      form.append(open);
      target = open;
    }
    if (!restoring && form.isConnected) target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function readField(name) {
    return (inputs.get(name)?.value || "").trim();
  }
  function language(name) {
    return locales.get(inputs.get(name)) ?? getCurrentLocale();
  }
  function numeric(name) {
    const parsed = parseLocalizedFiniteNumber(readField(name), language(name));
    if (!parsed.ok || parsed.empty) throw new Error(t(parsed.messageKey || "error.invalidNumber"));
    return parsed.number;
  }
  function decimalText(name) {
    const raw = readField(name);
    const parsed = parseLocalizedNumber(raw, language(name));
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
  function grid(name, rows, cols, defaults, parent = fields) {
    const system = kind === "equation" && name === "A";
    const matrix = el("div", { className: "sci-matrix-input", attrs: { dir: "ltr" } });
    for (let r = 0; r < rows; r++) {
      const row = el("div", { className: "sci-matrix-input-row" });
      for (let c = 0; c < cols + Number(system); c++) {
        const rhs = c === cols;
        const id = rhs ? cellKey("b", r, 0) : cellKey(name, r, c);
        const value = rhs ? String(r + 1) : Array.isArray(defaults) ? defaults[r][c] : r === c ? "1" : "0";
        const input = el("input", {
          type: "text",
          id: "sci-" + kind + "-" + id,
          value,
          className: "num-ltr",
          attrs: {
            dir: "ltr",
            required: "",
            maxlength: 256,
            "aria-label": rhs ? "b[" + (r + 1) + "]" : name + "[" + (r + 1) + "," + (c + 1) + "]",
          },
        });
        inputs.set(id, input);
        if (rhs) row.append(el("span", { text: "=", attrs: { "aria-hidden": "true" } }));
        row.append(input);
      }
      matrix.append(row);
    }
    parent.append(el("fieldset", { className: "sci-grid-field" }, [el("legend", { text: system ? "A · x = b" : name }), matrix]));
  }
  function optional(parent, key, label, initial = "") {
    field(parent,key,label,initial,false);
    inputs.get(key).required = false;
  }
  function choice(parent, key, label, choices) {
    const control = el("select", {id:"sci-" + kind + "-" + key}, choices.map(([value,text]) => el("option",{value,text})));
    inputs.set(key,control);
    parent.append(el("label",{className:"sci-field"},[scienceLabel(label),control]));
    return control;
  }
  function cellKey(name, row, col) {
    return name + row + (row >= 10 || col >= 10 ? "_" : "") + col;
  }
  function valuesGrid(name, rows, cols, read = decimalText) {
    return Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => read(cellKey(name, r, c))),
    );
  }
  function snapshot() {
    const fields = Object.fromEntries(Array.from(inputs, ([k, v]) => [k, v.value]));
    // A 999-row series can exceed a form field's 4096-character storage
    // limit. Keep it lossless in bounded parts for session and History replay.
    if (kind === "stat") for (const key of statColumns()) {
      const text = fields[key];
      if (!text || text.length <= 4096) continue;
      fields[key] = text.slice(0, 4096);
      for (let i = 4096; i < text.length; i += 4096)
        fields[key + "_" + i] = text.slice(i, i + 4096);
    }
    const numberLocales = Object.fromEntries(Array.from(inputs)
      .filter(([, input]) => locales.has(input))
      .map(([k, input]) => [k, locales.get(input)]));
    return { fields, numberLocales };
  }
  function statColumns() {
    return action.value === "summary" ? ["values"] : ["xs", "ys"];
  }
  function rememberManualSeries() {
    // The forecast belongs to the operation and is shared across data sources.
    const draft = snapshot();
    delete draft.fields.forecast;
    delete draft.numberLocales.forecast;
    drafts.set(currentKey + ":manual", draft);
  }
  function statSources() {
    const file = t("lab.file") + " " + localizeDigits(String(listFile()));
    const columns = statColumns().map((_, i) => localizeDigits(String(i + 1))).join(", ");
    return [
      ["list", file + " · " + t("bundle.list") + " " + columns],
      ["manual", t("sci.manual")],
      ["sample", t("sci.sample") + " · n = " + localizeDigits("4")],
    ];
  }
  // Keep the displayed series and the submitted series identical. Manual
  // entries stay independent of List Editor changes. Examples are opt-in.
  function syncStatistics() {
    const source = inputs.get("source");
    if (kind !== "stat" || !source) return;
    const options = statSources();
    for (const [i, [, text]] of options.entries()) {
      if (source.options[i].textContent !== text) source.options[i].textContent = text;
    }
    for (const key of statColumns()) inputs.get(key).required = source.value === "manual";
    if (source.value === "manual") return;
    let updated = false;
    const sample = { values: ["2", "4", "4", "6"], xs: ["1", "2", "3", "4"], ys: ["2", "4", "6", "8"] };
    const columns = statColumns();
    let series;
    try {
      series = columns.map((key, i) => source.value === "sample" ? sample[key] : readList(i + 1));
    } catch {
      // An unreadable file cannot fall back to a previous file or a demo.
      series = columns.map(() => []);
    }
    for (const [i, key] of columns.entries()) {
      const input = inputs.get(key);
      const text = series[i].map(v => formatLocaleScalarInput(v)).join("; ");
      if (input.value !== text) {
        input.value = text;
        updated = true;
      }
      locales.set(input, getCurrentLocale());
    }
    if (updated) {
      const outdated = Boolean(result);
      changed();
      if (outdated) error.textContent = t("sci.stale");
    }
  }
  function tracksNumber(key, input) {
    return input.tagName === "INPUT" && !["equation", "expression", "target"].includes(key);
  }
  function refreshLocale() {
    kept?.draw();
    const current = getCurrentLocale();
    for (const [key, input] of inputs) {
      if (key === "query") input.setAttribute("aria-label", t("sci.operation"));
      if (input.tagName === "INPUT") bindDecimalInput(input, tracksNumber(key, input), {
        locale: () => locales.get(input), list: ["values", "xs", "ys", "breakpoints", "x"].includes(key),
      });
      if (!tracksNumber(key, input) || composing.has(input)) continue;
      const next = scientificDraft(input.value, locales.get(input), current, key, input.maxLength);
      updateDraftText(input, next.raw);
      locales.set(input, next.locale);
    }
    rectangle?.feedback();
    for (const label of form.querySelectorAll("[data-i18n]")) label.textContent = t(label.dataset.i18n);
    if (kind === "stat") syncStatistics();
  }
  function matrixOperand(name, read = decimalText) {
    const n = Number(size.value);
    const vector = name === "u" || name === "v";
    const [rows, cols] = shape ? shape.filled(name) : rectangle ? rectangle.size() : [vector ? 1 : n, n];
    // Parse both parts of a complex cell with its own input locale, once.
    return valuesGrid(name, rows, cols, readField("matrixMode") === "complex"
      ? key => scienceComplexPair(readField(key), language(key)) : read);
  }
  function registerControls(vector, dimension) {
    const kind = vector ? "vct" : "mat", prefix = vector ? "Vct " : "Mat ";
    const names = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "Ans"];
    const feedback = el("bdi", { className: "matrix-status", attrs: { role: "status", dir: "ltr" } });
    const group = el("details", { className: "matrix-register" }, [
      el("summary", { attrs: { tabindex: "0" } }, [
        el("span", { text: t("sci.register"), dataset: { i18n: "sci.register" } }),
        feedback,
      ]),
    ]);
    fields.append(group);
    group.addEventListener("toggle", () => {
      if (!group.open || !group.isConnected) return;
      // Keep the disclosure and its first choices in sight inside the LCD.
      // Never move the surrounding app or the user's document scroll.
      const viewport = group.closest(".lcd-content");
      if (!viewport) return;
      const box = group.getBoundingClientRect(), frame = viewport.getBoundingClientRect();
      if (box.bottom > frame.bottom) viewport.scrollTop += box.top - frame.top;
    });
    const register = choice(group, "register", "db.name", names.map(name => [name, prefix + name]));
    const operand = choice(group, "operand", "sci.operand", (vector ? ["u", "v"] : ["A", "B"])
      .filter((name, i) => !i || inputs.has(name + "00")).map(name => [name, name]));
    const memory = el("div", { className: "register-actions" });
    group.append(memory);
    const lists = choice(group, "list", "bundle.list", Array.from({length:26}, (_, i) => [i+1, String(i+1)]));
    if (!vector) {
      field(group, "column", "sci.column", "1");
      // Only list transfer uses this field. An empty column in the collapsed
      // register controls must never prevent EXE from submitting a matrix.
      inputs.get("column").required = false;
    }
    const transfer = el("div", { className: "register-actions" });
    group.append(transfer);
    async function run(op) {
      const ticket = ++revision;
      error.textContent = feedback.textContent = "";
      const name = register.value;
      const item = bank[kind]?.[name];
      const req = {action:"matrixBank", op, kind, name, bank:{[kind]: item ? {[name]:item} : {}}};
      const current = operand.value;
      const mode = readField("matrixMode");
      if (!item && (op === "recall" || op === "toList"))
        throw Error(prefix + name + " · " + t("sci.emptyRegister"));
      if (op === "store") {
        // Save just the chosen operand. A draft in the other grid or an
        // unfinished scale factor has no bearing on that register.
        // The transfer buttons bypass form validation. Only the chosen
        // operand needs to be complete. Never fill its gaps from the example.
        for (const [key, input] of inputs) {
          if (key.startsWith(current) && /^[ABuv]\d/.test(key) && !input.value.trim()) {
            const label = input.getAttribute("aria-label") || key;
            throw Error(label + " · " + t("sci.rowError"));
          }
        }
        const resolved = await resolvedCoefficients(ticket, current);
        if (ticket !== revision) return;
        const rows = matrixOperand(current, key => resolved.get(key) ?? decimalText(key));
        req.value = vector ? rows[0] : rows;
      }
      if (op === "toList" || op === "fromList") {
        if (!vector) {
          const column = numeric("column");
          if (!Number.isInteger(column) || column < 1 || column > (item?.[0]?.length ?? 1))
            throw Error(t("sci.registerColumn"));
          req.column = column - 1;
        }
        if (op === "fromList") {
          req.list = readList(Number(lists.value));
          if (!req.list?.length || req.list.length > 16 || (!vector && item && item.length !== req.list.length))
            throw Error(t("sci.registerLength"));
        }
      }
      const response = await engineCall("calc.worksheet", req);
      if (ticket !== revision) return;
      if (response.ok !== "true") throw Error(response.error?.message || t("sci.invalid"));
      const {value, bank:next} = response.result;
      if (op === "toList") {
        if (value.some(cell => Array.isArray(cell) && cell[1] !== "0"))
          throw Error(t("sci.realList"));
        const real = value.map(cell => Array.isArray(cell) ? cell[0] : cell);
        if (!storeList(Number(lists.value), real)) throw Error(t("sci.invalid"));
      }
      if (op === "recall") {
        const rows = vector ? [value] : value;
        const asText = cell => Array.isArray(cell)
          ? scienceComplex({ re: cell[0], im: cell[1] }).replaceAll("−", "-").replaceAll(" ", "")
          : String(cell);
        const rectangular = !vector && !shape && (rows.length !== rows[0].length || action.value === "rref");
        const needed = vector ? value.length : rows.length;
        // Check the destination before a rebuild can discard a user's draft.
        if (rectangular && current !== "A") throw Error(t("sci.registerRectangle"));
        if (vector && action.value === "cross" && ![2, 3].includes(needed))
          throw Error(t("sci.crossLength"));
        if (vector && !inputs.has("matrixMode") && value.some(cell => Array.isArray(cell) && cell[1] !== "0"))
          throw Error(t("sci.complexVector"));
        if (rectangular) action.value = "rref";
        if (shape) shape.place(current, prefix + name, rows.length, rows[0].length);
        else if (rectangular ? !rectangle : needed !== dimension) {
          size.value = String(needed);
          rebuild();
        }
        if (inputs.has("matrixMode"))
          inputs.get("matrixMode").value = rows.some(row => row.some(Array.isArray)) ? "complex" : mode;
        if (rectangular) rectangle.load(rows.map(row => row.map(asText)));
        else rows.forEach((row, r) => row.forEach((v, c) => {
          const cell = inputs.get(cellKey(current, r, c));
          cell.value = asText(v);
          cell.removeAttribute("aria-invalid");
          locales.set(cell, "en");
        }));
        markCoefficient(null);
        refreshLocale();
        unsolved = true;
        inputs.get("register").value = name;
        inputs.get("operand").value = current;
        inputs.get("list").value = lists.value;
        changed();
        if (!group.isConnected) {
          const controls = inputs.get("register").closest("details");
          controls.open = true;
          controls.querySelector('[data-matrix-bank="recall"]').focus({ preventScroll: true });
        }
      }
      if (op === "store" || op === "fromList") {
        bank = {...bank, [kind]:{...bank[kind], ...next[kind]}};
        registerWrite(kind, name);
      }
      const registerName = prefix + name;
      const list = t("bundle.list") + " " + lists.value;
      const route = op === "store" ? [current, registerName]
        : op === "recall" ? [registerName, current]
        : op === "toList" ? [registerName, list] : [list, registerName];
      // Resizing can replace the old controls. A successful transfer belongs
      // to the current register panel, away from the calculation error alert.
      const status = fields.querySelector(".matrix-status");
      status.replaceChildren(el("bdi", { text: route[0] }), " → ", el("bdi", { text: route[1] }));
      schedule();
    }
    for (const [op, key] of [["store", "db.save"], ["recall", "platform.recall"],
      ["toList", null], ["fromList", null]]) {
      const button = el("button", { type: "button", dataset: { matrixBank: op } });
      if (key) {
        button.dataset.i18n = key;
        button.textContent = t(key);
        memory.append(button);
      } else {
        const list = el("bdi", { text: t("bundle.list"), dataset: { i18n: "bundle.list" } });
        const label = el("bdi", { attrs: { dir: "ltr" } }, op === "toList"
          ? [prefix.trim() + " → ", list] : [list, " → " + prefix.trim()]);
        button.append(label);
        transfer.append(button);
      }
      button.addEventListener("click", () => run(op).catch(e => {
        error.textContent = e.message;
        error.scrollIntoView({ block: "nearest" });
      }));
    }
  }
  function distributionFields() {
    if (kind !== "distribution") return;
    const query = inputs.get("query");
    if (query.selectedIndex < 0) query.value = "cdf";
    const q = query.value;
    const lower = inputs.get("lo");
    lower.disabled = lower.parentElement.hidden = q !== "interval";
    const key = q === "interval" ? "math.upper" : q === "inverse" ? "sci.queryProbability" :
      q === "invNormCenter" ? "sci.queryArea" : q === "rightInclusive" ? "sci.queryAtLeast" :
      q === "survival" && discreteFamily(action.value) ? "sci.queryAbove" : "sci.queryValue";
    const label = inputs.get("x").parentElement.firstElementChild;
    label.dataset.i18n = key;
    label.textContent = t(key);
  }
  // EXE accepts one coefficient at a time. Never complete a partial
  // equation or matrix with sample numbers after a dimension change.
  let coefficients = [], example = null;
  function markCoefficient(node) {
    for (const input of coefficients) input.toggleAttribute("data-coefficient-active", input === node);
  }
  // A resize or recall replaces the grid inputs. The keypad, validation and
  // expression resolver all need the same new nodes, in visible row order.
  function bindGrid() {
    coefficients = Array.from(fields.querySelectorAll(".sci-matrix-input input"));
    bindCoefficients();
  }
  function bindCoefficients() {
    for (const input of coefficients) {
      input.setAttribute("aria-describedby", "sci-" + kind + "-hint");
      input.addEventListener("focus", () => markCoefficient(input));
      input.addEventListener("input", () => {
        input.removeAttribute("aria-invalid");
        markCoefficient(input);
      });
    }
  }
  function prepareCoefficients() {
    const equation = kind === "equation" && !["solver", "root", "solveN"].includes(action.value);
    const matrix = kind === "matrix" && !["rref", "identity"].includes(action.value);
    const enabled = equation || matrix;
    coefficients = enabled ? [...inputs.values()].filter(input =>
      equation || input.closest(".sci-matrix-input")) : [];
    example = null;
    if (!["equation", "matrix"].includes(kind)) return;
    form.noValidate = enabled;
    if (!enabled) return;
    const values = coefficients.map(input => input.value);
    for (const input of coefficients) input.value = "";
    bindCoefficients();
    const key = matrix ? "sci.matrixCellHint" : "sci.coefficientHint";
    const hint = el("span", { id: "sci-" + kind + "-hint", text: t(key), dataset: { i18n: key } });
    example = el("button", { type: "button", id: "sci-" + kind + "-example",
      text: t("sci.useExample"), dataset: { i18n: "sci.useExample" } });
    example.addEventListener("click", () => {
      if (shape?.hasHidden() || coefficients.some(input => input.value)) return;
      shape?.loadExample();
      coefficients.forEach((input, index) => {
        if (!shape) input.value = formatLocaleScalarInput(values[index]);
        input.removeAttribute("aria-invalid");
        locales.set(input, getCurrentLocale());
      });
      markCoefficient(null);
      changed();
      schedule();
    });
    const line = el("div", { className: "sci-equation-hint" }, [hint, example]);
    if (shape) fields.querySelector(".matrix-shape").after(line);
    else fields.prepend(line);
  }
  function invalidCoefficient(node) {
    try {
      const locale = locales.get(node) ?? getCurrentLocale();
      if (kind === "matrix" && readField("matrixMode") === "complex") scienceComplexPair(node.value, locale);
      else parseCoefficient(node.value, locale);
      node.removeAttribute("aria-invalid");
      return false;
    } catch (e) {
      node.setAttribute("aria-invalid", "true");
      error.textContent = e.message || t("error.invalidNumber");
      return true;
    }
  }
  function selectCoefficient(node, focus) {
    markCoefficient(node);
    focus(node);
    if (node !== go) node.setSelectionRange(0, node.value.length);
    const frame = node.closest(".lcd-content");
    if (!frame) return;
    const bounds = frame.getBoundingClientRect(), box = node.getBoundingClientRect();
    if (box.top < bounds.top) frame.scrollTop -= Math.ceil(bounds.top - box.top);
    else if (box.bottom > bounds.bottom) frame.scrollTop += Math.ceil(box.bottom - bounds.bottom);
    const grid = node.closest(".sci-matrix-input");
    if (!grid) return;
    const panel = grid.getBoundingClientRect();
    if (box.left < panel.left) grid.scrollLeft -= Math.ceil(panel.left - box.left);
    else if (box.right > panel.right) grid.scrollLeft += Math.ceil(box.right - panel.right);
  }
  function advanceCoefficient(input, key, focus) {
    if (!coefficients.length || !form.isConnected || document.activeElement === go) return false;
    if (kind === "matrix" && key !== "exe") {
      // On entry the first cell accepts a digit, but has not been selected.
      // An arrow should reach Operation before navigating between grid rows.
      if (!form.contains(document.activeElement) && !input?.hasAttribute("data-coefficient-active")) return false;
      if (document.activeElement.tagName === "SELECT") return false;
    }
    const at = coefficients.indexOf(input);
    if (at < 0) return false;
    // A complete recalled operand is ready for calculation. A fallback
    // first cell is not a selection made by the user.
    if (kind === "matrix" && key === "exe" && coefficients.every(node =>
        node.value.trim() && !node.hasAttribute("data-coefficient-active"))) return false;
    clearMessage();
    if (key !== "exe") {
      const row = input.closest(".sci-matrix-input-row");
      const direction = key === "down" ? 1 : -1;
      let destination = coefficients[at + direction];
      if (row) {
        // At the A/B boundary the adjacent row can have a different width.
        // Keep the column where possible and stop at the last cell otherwise.
        const rows = [...fields.querySelectorAll(".sci-matrix-input-row")];
        const adjacent = rows[rows.indexOf(row) + direction];
        if (!adjacent) return false;
        const column = [...row.querySelectorAll("input")].indexOf(input);
        const cells = adjacent.querySelectorAll("input");
        destination = cells[Math.min(column, cells.length - 1)];
      }
      if (!destination) return false;
      selectCoefficient(destination, focus);
    } else if (invalidCoefficient(input)) {
      selectCoefficient(input, focus);
    } else if (at + 1 < coefficients.length) {
      selectCoefficient(coefficients[at + 1], focus);
    } else {
      // Only the final EXE can submit. Missing or invalid entries return
      // directly to their cell without showing a result or writing History.
      go.click();
    }
    return true;
  }
  async function resolvedCoefficients(ticket, operand = "") {
    const values = new Map();
    if (readField("matrixMode") === "complex") return values;
    const entries = Array.from(inputs).filter(([key, input]) => {
      if (kind !== "distribution") return key.startsWith(operand) && (coefficients.includes(input) || key === "scalar");
      // A single real parameter may use a calculator template. Preserve
      // the count checks, batch grammar and inactive interval endpoint.
      if (["query", "n", "population", "successes", "draws"].includes(key)) return false;
      if (key === "lo" && readField("query") !== "interval") return false;
      return /[÷/π√(]|pi|[*×]10\^/i.test(input.value);
    });
    // One engine transaction per distinct compound coefficient. Do not let a slow
    // response submit a partially changed grid or update a different form.
    const evaluated = new Map();
    for (const [key, input] of entries) {
      const root = parseCoefficient(input.value, language(key));
      if (root.kind === "number") {
        values.set(key, root.value);
        continue;
      }
      const id = JSON.stringify(root);
      if (!evaluated.has(id)) evaluated.set(id, await resolveCoefficient(root));
      if (ticket !== revision) return values;
      values.set(key, evaluated.get(id));
    }
    return values;
  }
  function setValues(saved) {
    if (rectangle && saved?.fields) {
      inputs.get("matrixMode").value = saved.fields.matrixMode === "complex" ? "complex" : "real";
      rectangle.restore(saved.fields);
    }
    if (shape && saved?.fields && saved.size !== undefined) shape.restore(saved);
    for (const [k, input] of inputs) {
      if (typeof saved?.fields?.[k] !== "string") continue;
      if ((rectangle || shape) && ["rows", "cols", "colsB", "example", "rowText", "rowSyntax"].includes(k)) continue;
      input.value = saved.fields[k];
      if (kind === "stat" && statColumns().includes(k) && input.value.length === 4096) {
        let text = input.value;
        // At most 999 signed 192-character observations and separators.
        for (let i = 4096; i < 999 * 194; i += 4096) {
          const part = saved.fields[k + "_" + i];
          if (typeof part !== "string" || !part.length || part.length > 4096) break;
          text += part;
          if (part.length < 4096) break;
        }
        input.value = text;
      }
      if (tracksNumber(k, input))
        locales.set(input, normalizeLocale(saved.numberLocales?.[k]) ?? getCurrentLocale());
    }
    if (kind === "stat" && saved?.fields && !["list", "sample"].includes(saved.fields.source))
      inputs.get("source").value = "manual";
    distributionFields();
    refreshLocale();
    if (kind === "stat" && readField("source") === "manual") rememberManualSeries();
  }
  // The operation selector changes what we do with the operands. It
  // shouldn't replace them. Share cells by shape, not the operator-specific
  // fields (exponent, row numbers, scalar). A single-operand operation
  // doesn't own B or v, so those cells survive a round trip as well.
  const operands = new Map();
  function isSquare(fields) {
    return fields.rows === fields.cols && (!fields.colsB || fields.colsB === fields.rows);
  }
  function operandGroup(key, fields, name = "A") {
    if (kind !== "matrix" || !key || key === "rref") return "";
    const [op, n] = key.split(":");
    if (op === "identity") return "";
    if (acceptsRectangle(op)) {
      // A and B can now have different sizes. In A × B the rows of B
      // follow the columns of A. Only share cells with a matching grid.
      const [rows, cols] = operandSize(op, name, savedShape(op, { fields }));
      return rows === cols ? "square:" + rows : "rectangle:" + rows + "x" + cols;
    }
    return (SCI_VECTOR_OPS.includes(op) ? "vector:" : "square:") + n;
  }
  function keepOperands(key, values) {
    if (!operandGroup(key, values.fields)) return;
    const complex = values.fields.matrixMode === "complex";
    const groups = new Map();
    for (const [name, value] of Object.entries(values.fields)) {
      if (!/^[ABuv]\d/.test(name)) continue;
      const prefix = name[0];
      if (!groups.has(prefix)) {
        const group = operandGroup(key, values.fields, prefix);
        const id = complex ? group + ":complex" : group;
        if (values.fields.matrixMode) operands.set(group + ":mode", id);
        const next = operands.get(id) ?? { fields: {}, numberLocales: {} };
        if (values.fields.matrixMode) next.fields.matrixMode = values.fields.matrixMode;
        groups.set(prefix, next);
        operands.set(id, next);
      }
      const next = groups.get(prefix);
      next.fields[name] = value;
      next.numberLocales[name] = values.numberLocales[name];
    }
  }
  // The visible form already owns its current cells. Save only the other
  // nonempty drafts, once per shape and mode, with their original locales.
  // This belongs to the session, never to a History row or a Mat/Vct bank.
  function captureForm() {
    const values = { op: action.value, size: size.value, ...snapshot() };
    if (kind !== "matrix") return values;
    values.bank = structuredClone(bank);
    values.unsolved = unsolved;
    if (resumed) values.resumed = true;
    const waiting = kept.capture();
    if (waiting.length) values.kept = waiting;
    // Operands are shared by size. Save just the operation and its own
    // unfinished controls so History can still identify a displaced editor
    // after restarting from a different operation.
    const pending = [];
    for (const [key, draft] of drafts) {
      if (key === currentKey || key === "rref" || !draft.unsolved) continue;
      const { op, size } = matrixProblem(key, draft);
      const fields = {}, numberLocales = {};
      for (const name of ["rows", "cols", "colsB", "matrixMode", "scalar", "rowA", "rowB", "exponent"]) {
        if (draft.fields[name] === undefined) continue;
        fields[name] = draft.fields[name];
        if (draft.numberLocales[name]) numberLocales[name] = draft.numberLocales[name];
      }
      pending.push({ op, size, fields, numberLocales });
    }
    if (pending.length) values.pendingControls = pending;
    const group = operandGroup(currentKey, values.fields);
    const groupB = values.fields.B00 !== undefined ? operandGroup(currentKey, values.fields, "B") : group;
    const hidden = {};
    for (const [key, draft] of operands) {
      if (typeof draft === "string") continue;
      const fields = {}, numberLocales = {};
      for (const [name, value] of Object.entries(draft.fields)) {
        const id = name[0] === "B" ? groupB : group;
        const active = values.fields.matrixMode === "complex" ? id + ":complex" : id;
        if (!value || name === "matrixMode" || (key === active && Object.hasOwn(values.fields, name))) continue;
        fields[name] = value;
        if (draft.numberLocales[name]) numberLocales[name] = draft.numberLocales[name];
      }
      const base = key.replace(/:complex$/, "");
      const selected = key !== base && operands.get(base + ":mode") === key &&
        (base !== group || !values.fields.matrixMode);
      if (selected || Object.keys(fields).length) hidden[key] = { fields, numberLocales, ...(selected ? { selected } : {}) };
    }
    const shapes = captureMatrixShapes(size, drafts, values, square);
    if (shapes) values.matrixShapes = shapes;
    if (Object.keys(hidden).length) values.operandDrafts = hidden;
    return values;
  }
  // A whole session replaces the previous project. A History recall only
  // changes the visible operation and keeps the other working drafts.
  function prepareMatrixSession(data) {
    kept.restore(data.kept);
    drafts.clear();
    operands.clear();
    forgetHiddenCells(size);
    square = data.matrixShapes ? restoreMatrixShapes(size, drafts, data.matrixShapes) : "2";
    currentKey = "";
    for (const [key, draft] of Object.entries(data.operandDrafts ?? {})) {
      const matrixMode = key.endsWith(":complex") ? "complex" : "real";
      operands.set(key, { fields: { ...draft.fields, matrixMode }, numberLocales: { ...draft.numberLocales } });
      if (draft.selected) operands.set(key.replace(/:complex$/, ":mode"), key);
    }
    const op = actions.some(([id]) => id === data.op) ? data.op : "add";
    for (const pending of data.pendingControls ?? [])
      drafts.set(matrixDraftKey(pending), { fields: pending.fields, numberLocales: pending.numberLocales, unsolved: true });
    return { ...data, op, bank: data.bank ?? {} };
  }
  function rebuild() {
    if (currentKey) {
      const previous = snapshot();
      if (kept) previous.unsolved = unsolved;
      drafts.set(currentKey, previous);
      keepOperands(currentKey, previous);
    }
    const op = action.value;
    const vector = kind === "matrix" && SCI_VECTOR_OPS.includes(op);
    // The other operations keep the last square chosen, not a rectangle's size.
    if (size.value) square = size.value;
    const carried = shape?.size("A") ?? [Number(square), Number(square)];
    const saved = drafts.get(op);
    const initial = acceptsRectangle(op) && saved?.fields?.rows && (!isSquare(saved.fields) || hasHiddenCells(size, op))
      ? savedShape(op, saved) : startShape(op, carried);
    shape?.remove();
    shape = null;
    size.value = square;
    const allowSize1 = kind === "matrix" && !vector;
    const allowLarge = (kind === "equation" && op === "linear") || (kind === "matrix" && !vector);
    for (const option of size.options) {
      const v = Number(option.value);
      option.disabled = vector ? (op === "cross" && (v < 2 || v > 3)) :
        ((!allowSize1 && v === 1) || v > (kind === "matrix" ? 16 : allowLarge ? 6 : 4));
      option.textContent = vector ? option.value + "D" : option.value + " × " + option.value;
    }
    if (size.selectedOptions[0]?.disabled) size.value = vector ? "3" : "2";
    const n = Number(size.value);
    const shaped = kind === "matrix" && acceptsRectangle(op);
    currentKey = op === "rref" || shaped ? op : op + ":" + n;
    rectangle = null;
    go.hidden = false;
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
      if (op === "integral") optional(fields, "breakpoints", "sci.breaks");
      if (["integral", "improperIntegral"].includes(op)) optional(fields, "tolerance", "ε");
    } else if (kind === "complex") {
      const polar = op === "polar";
      field(fields, "ar", polar ? "r" : "Re(A)", polar ? "2" : "1");
      field(fields, "ai", polar ? "θ" : "Im(A)", polar ? "0" : "1");
      if (["add", "sub", "mul", "div", "pow"].includes(op)) {
        field(fields, "br", "Re(B)", "2");
        field(fields, "bi", "Im(B)", "0");
      }
    } else if (kind === "equation") {
      if (op === "solver") {
        field(fields, "equation", "sci.exprLabel", "H = V*T - 0.5*G*T^2", false);
        field(fields, "target", "sci.target", "V", false);
        optional(fields, "bindings", "lcd.variables", "H=14; T=2; G=9.8");
        optional(fields, "lower", "xₘᵢₙ");
        optional(fields, "upper", "xₘₐₓ");
        optional(fields, "x0", "x₀", "1");
      } else if (op === "linear") {
        grid("A", n, n);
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
        grid("u", 1, n, [Array.from({length:n}, (_, i) => i === 0 ? "1" : "0")]);
        if (!["norm", "unit", "vScale"].includes(op))
          grid("v", 1, n, [Array.from({length:n}, (_, i) => i === 1 ? "1" : "0")]);
      } else if (op === "rref") {
        rectangle = mountMatrixEntry({
          fields, inputs, locales, grid, cellKey, refreshLocale, changed, go,
          validate: raw => readField("matrixMode") === "complex"
            ? scienceComplexPair(raw, "en") : scienceDecimalInput(raw, "en"),
        });
      } else if (shaped) {
        shape = mountMatrixShape({ op, start: initial, size, fields, inputs, locales, grid, cellKey, changed, refreshLocale, bindGrid });
      } else grid("A", n, n);
      if (!vector || Object.hasOwn(VECTOR_ARITHMETIC, op))
        choice(fields, "matrixMode", "sci.complexMode", [["real", "ℝ"], ["complex", "a + bi"]]);
      if (["vScale","scale","rowScale","rowAdd"].includes(op)) field(fields,"scalar","s","2");
      if (op === "pow") field(fields,"exponent","n","2");
      if (["rowScale","rowSwap","rowAdd"].includes(op)) field(fields,"rowA","i","1");
      if (["rowSwap","rowAdd"].includes(op)) field(fields,"rowB","j","2");
      registerControls(vector, n);
    } else if (kind === "distribution") {
      const query = el("select", { id: "sci-distribution-query", attrs: { dir: "ltr", "aria-label": t("sci.operation") } });
      for (const [v, label] of [
        ["cdf", "P(X ≤ x)"],
        ["survival", "P(X > x)"],
        // Preserve strict survival in saved work. The engine handles integer
        // and fractional cutoffs directly, including tails too small for 1 − CDF.
        ...(discreteFamily(op) ? [["rightInclusive", "P(X ≥ x)"]] : []),
        ["interval", "P(a ≤ X ≤ b)"],
        ["inverse", "Q(p)"],
        ["density", discreteFamily(op) ? "P(X = x)" : "f(x)"],
      ])
        query.append(el("option", { value: v, text: label }));
      if (op === "normal") query.append(el("option",{value:"invNormCenter",text:"P(zₗ ≤ Z ≤ zᵤ)"}));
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
      field(fields, "lo", "math.lower", "0");
      field(fields, "x", "sci.queryValue", "1", false);
      query.addEventListener("change", distributionFields);
    } else if (kind === "stat") {
      const source = choice(fields, "source", "lab.source", statSources());
      source.addEventListener("change", () => {
        const manual = drafts.get(currentKey + ":manual");
        if (source.value === "manual" && manual) setValues(manual);
        else syncStatistics();
        changed();
      });
      if (op === "summary") field(fields, "values", "lab.values", "", false);
      else {
        field(fields, "xs", "x", "", false);
        field(fields, "ys", "y", "", false);
        if (op !== "paired") {
          field(fields, "forecast", "ŷ(x) · x", "");
          inputs.get("forecast").required = false;
        }
      }
    }
    prepareCoefficients();
    const draft = drafts.get(currentKey);
    const live = shape ? snapshot().fields : null;
    const group = operandGroup(currentKey, live);
    if (group) {
      const mode = inputs.has("matrixMode") ? operands.get(group + ":mode") : null;
      const complex = mode?.endsWith(":complex");
      const fields = { ...draft?.fields }, numberLocales = { ...draft?.numberLocales };
      // A saved operation contributes only its controls. Dimensions were
      // chosen above. An empty grid must not inherit an unrelated draft.
      for (const name of Object.keys(fields)) if (/^[ABuv]\d/.test(name)) {
        delete fields[name];
        delete numberLocales[name];
      }
      if (inputs.has("matrixMode")) fields.matrixMode = complex ? "complex" : "real";
      for (const name of ["A", "B", "u", "v"]) {
        if (!inputs.has(name + "00")) continue;
        const source = operandGroup(currentKey, live, name) + (complex ? ":complex" : "");
        const shared = operands.get(source);
        if (!shared) continue;
        for (const [key, text] of Object.entries(shared.fields)) {
          if (key[0] !== name || !inputs.has(key)) continue;
          fields[key] = text;
          numberLocales[key] = shared.numberLocales[key];
        }
      }
      setValues({ fields, numberLocales });
    } else setValues(draft);
    unsolved = draft?.unsolved === true;
    resumed = false;
    changed();
  }
  function loadProblem(data, { session = false, fromButton = false } = {}) {
    action.value = data.op;
    // A rectangle has no square of its own. Keep the last one chosen.
    if (/^(?:[1-9]|1[0-6])$/.test(data.size)) square = data.size;
    else if (kind !== "matrix" || data.size !== "") square = "2";
    else if (fromButton && data.matrixShapes) square = data.matrixShapes.square;
    size.value = square;
    if (kind === "matrix" && session) bank = structuredClone(data.bank ?? {});
    rebuild();
    if (kept && !session) {
      forgetHiddenCells(size, data.op);
      if (fromButton && data.matrixShapes) restoreMatrixShapes(size, new Map(), data.matrixShapes, true);
    }
    setValues(data);
    if (kept) {
      // A pre-guard project with entered numbers gets the benefit of the doubt.
      unsolved = fromButton || (session && (data.unsolved ?? !isEmptyProblem(matrixProblem())));
      resumed = fromButton || (session && data.resumed === true);
    }
    changed();
  }
  function expression() {
    const op = action.value;
    const f = readField("expression");
    if (op === "solver") return readField("equation");
    if (op === "root") return f + " = 0";
    if (op === "rref") return "RREF(A) · " + readField("rows") + " × " + readField("cols");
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
          .map((v, i) => (readField("abcdefg"[i]) || "□") + v)
          .join(" + ")
          .replace(/\+ -/g, "− ") + " = 0"
      );
    }
    if (op === "summary") return "x = [" + readField("values") + "]";
    const label = actions.find(([id]) => op === id)?.[1] || "";
    return (/^(sci|lcd)\./.test(label) ? t(label) : label) + (shape?.caption() ?? "");
  }
  function request(resolved) {
    const coefficient = key => resolved?.get(key) ?? decimalText(key);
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
      const options = {};
      if (readField("breakpoints")) {
        const parsed = splitLocalizedList(readField("breakpoints"), language("breakpoints"));
        if (!parsed.ok || !parsed.values.length || !parsed.values.every(v => Number.isFinite(Number(v))))
          throw Error(t("error.invalidNumber"));
        options.breakpoints = parsed.values.map(Number);
      }
      if (readField("tolerance")) options.tolerance = numeric("tolerance");
      return ["calc.calculus", { action: op, expression: f, angleUnit: angle, ...bounds, ...options }];
    }
    if (kind === "complex") {
      const pair = (k) => [k + "r", k + "i"].map((key) => decimalText(key));
      return [
        "calc.complex",
        { action: op, a: pair("a"), angleUnit: angle, ...(inputs.has("br") ? { b: pair("b") } : {}) },
      ];
    }
    if (kind === "equation") {
      if (op === "solver") {
        const target = readField("target").toUpperCase();
        if (!solverIdentifier.test(target) || solverConstants.has(target)) throw Error(t("sci.invalid"));
        const parameters = Object.fromEntries(Object.entries(bindings()).filter(([k, v]) =>
          solverIdentifier.test(k) && !solverConstants.has(k) && scienceDecimalPattern.test(v)));
        for (const pair of readField("bindings").split(/[;\n]/).filter(v => v.trim())) {
          const parsed = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.+?)\s*$/i.exec(pair);
          const name = parsed?.[1].toUpperCase();
          if (!name || solverConstants.has(name)) throw Error(t("sci.invalid"));
          parameters[name] = scienceDecimalInput(parsed[2], language("bindings"));
        }
        delete parameters[target];
        return ["calc.worksheet", { action: "solver", equation: normalizeAsciiDigits(readField("equation")), target,
          bindings: parameters, lower: readField("lower") ? decimalText("lower") : null,
          upper: readField("upper") ? decimalText("upper") : null, x0: readField("x0") ? decimalText("x0") : null, angleUnit: angle }];
      }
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
          { action: op, matrix: valuesGrid("A", n, n, coefficient), rhs: valuesGrid("b", n, 1, coefficient).flat() },
        ];
      return [
        "calc.equation",
        {
          action: "polynomial",
          coefficients: Array.from(inputs.keys(), coefficient),
        },
      ];
    }
    if (kind === "matrix") {
      const vector = SCI_VECTOR_OPS.includes(op);
      const complex = readField("matrixMode") === "complex";
      const name = vector ? "v" : "B";
      const a = matrixOperand(vector ? "u" : "A", coefficient);
      const b = inputs.has(name + "00") ? matrixOperand(name, coefficient) : null;
      const action = VECTOR_ARITHMETIC[op] ?? op;
      if (vector && !complex) {
        return ["calc.vector", {
          action, angleUnit: angle, a: a[0],
          ...(b ? { b: b[0] } : {}),
          ...(op === "vScale" ? { scalar: coefficient("scalar") } : {}),
        }];
      }
      // Complex vector addition, subtraction and scaling are the same
      // single-row operations used by the register engine. Keep the pair
      // representation all the way through display, memory and History.
      const request = complex
        ? { action, aComplex: a, ...(b ? { bComplex: b } : {}) }
        : { action, a, ...(b ? { b } : {}) };
      if (inputs.has("scalar")) {
        if (request.aComplex) request.scalarComplex = scienceComplexPair(readField("scalar"), language("scalar"));
        else request.scalar = coefficient("scalar");
      }
      if (inputs.has("exponent")) request.exponent = numeric("exponent");
      if (inputs.has("rowA")) request.rowA = numeric("rowA") - 1;
      if (inputs.has("rowB")) request.rowB = numeric("rowB") - 1;
      if (op === "identity") request.size = n;
      return ["calc.matrix", request];
    }
    if (kind === "distribution") {
      const q = readField("query");
      const family = { kind: op };
      const scalar = k => resolved?.get(k) ?? scienceDecimalInput(readField(k), language(k));
      const forward = op === "normal" && ["cdf", "density", "survival", "interval"].includes(q);
      for (const k of inputs.keys()) {
        if (["query", "x", "lo"].includes(k)) continue;
        if (forward) family[k] = scalar(k);
        else if (k === "p") family[k] = distributionProbability(coefficient(k), t);
        else if (["n", "population", "successes", "draws"].includes(k))
          family[k] = distributionCount(decimalText(k), 0, k === "draws" ? 200 : 100000, t);
        else {
          family[k] = resolved?.has(k) ? Number(resolved.get(k)) : numeric(k);
          if (!Number.isFinite(family[k])) throw Error(t("error.invalidNumber"));
        }
      }
      if (forward && Number(family.sigma) === 0 && /[1-9]/.test(family.sigma.split(/[Ee]/)[0]))
        throw Error(t("sci.spreadLimit"));
      if (forward && !(Number(family.sigma) > 0)) throw Error(t("sci.positiveSigma"));
      const split = resolved?.has("x") ? { ok: true, values: [resolved.get("x")] } :
        splitLocalizedList(readField("x"), language("x"));
      if (!split.ok || !split.values.length || split.values.length > 999 || split.values.some((v) => !Number.isFinite(Number(v))))
        throw Error(t(split.messageKey || "error.invalidNumber"));
      const terms = split.values;
      const endpoint = token => {
        if (forward) return token;
        if (q === "inverse" || q === "invNormCenter") return distributionProbability(token, t);
        const v = Number(token);
        // Fractional cutoffs are allowed. A rounded integer can move the
        // cutoff across an atom and change which outcomes are included.
        if (discreteFamily(op) && Number.isInteger(v) && v >= 0 && v <= 1e9)
          return distributionCount(token, 0, 1e9, t);
        return v;
      };
      const makeQuery = (x) =>
        q === "invNormCenter" ? { kind: q, area: x } : q === "interval"
          ? { kind: q, lo: endpoint(scalar("lo")), hi: x }
          : q === "inverse"
            ? { kind: q, p: x }
            : { kind: q, x };
      const queries = terms.map((v) => makeQuery(endpoint(v)));
      return [
        "calc.stats",
        queries.length === 1
          ? { action: "distribution", family, query: queries[0] }
          : { action: "distributionBatch", family, queries },
      ];
    }
    if (kind === "stat" && readField("source") === "list") {
      const empty = statColumns().findIndex(k => !readField(k));
      if (empty >= 0)
        throw new Error(t("bundle.list") + " " + localizeDigits(String(empty + 1)) + " · " + t("sci.listEmpty"));
    }
    if (kind === "stat" && op !== "summary") {
      const list = (k) => {
        const split = splitLocalizedList(readField(k), language(k));
        if (!split.ok) throw new Error(t(split.messageKey || "error.invalidNumber"));
        return split.values.map(Number);
      };
      const xy = { x: list("xs"), y: list("ys") };
      return [
        "calc.stats",
        op === "paired"
          ? withQuartileMethod({ action: "paired", ...xy }, quartiles())
          : {
              action: "regression",
              model: op.slice(0, -3),
              ...xy,
              ...(readField("forecast") ? { forecastAt: numeric("forecast") } : {}),
            },
      ];
    }
    if (op === "summary") {
      const split = splitLocalizedList(readField("values"), language("values"));
      if (!split.ok || !split.values.length) throw new Error(t(split.messageKey || "error.invalidNumber"));
      if (split.values.some(x => !scienceDecimalPattern.test(x)))
        throw new Error(t("error.invalidNumber"));
      return ["calc.stats", withQuartileMethod({ action: op, decimalValues: split.values }, quartiles())];
    }
    return [
      "calc.stats",
      { action: op, ...Object.fromEntries(Array.from(inputs.keys(), (k) => [k, numeric(k)])) },
    ];
  }
  function changed() {
    if (kept) kept.update(Boolean(currentDraft()));
    if (example) example.disabled = shape?.hasHidden() || coefficients.some(input => input.value !== "");
    const status = fields.querySelector(".matrix-status");
    if (status) status.textContent = "";
    rectangle?.feedback();
    revision++;
    clearMessage();
    result = null;
    polarResult = null;
    curve = null;
    preview(kind, expression());
  }
  function show() {
    preview(kind, expression());
    if (result) publish(kind, {...panelAnswer(), data:result});
  }
  function inverseView() {
    return inverseDisplay(inverseProof, inverseFormat, settings(), fractionResult());
  }
  function formatInverse(mode) {
    if (!result || !inverseProof) return;
    inverseFormat = mode === "toggle" ? (inverseView()?.primary ? "decimal" : "exact") : mode;
    // A standing setting may change while the user is in Calculate.
    // Refresh the cached view without navigating or writing a second answer.
    publish(kind, { ...panelAnswer(), data: result }, null, true);
  }
  function panelAnswer() {
    if (kind === "equation" && result.target && result.converged === false)
      return solverFailure(result, Boolean(readField("lower")));
    const answer = scienceAnswer(result, decimal, complexMode() === "polar" && polarResult);
    if (kind === "calculus" && ["gaussKronrod15", "tanhSinh"].includes(result.method)) {
      return integralAnswer(result, answer, readField("expression"), [readField("a"), readField("b")]);
    }
    if (kind === "matrix")
      return vectorExactAnswer(matrixAnswer(answer, result,
        scienceDiagnosticRows(result).filter(([, value]) => value !== "—"), inverseView()), result, decimal);
    const diagnostics = scienceDiagnosticRows(result).map(([k, v]) => k + " = " + v);
    const method = quartileCaption(result, t);
    if (method) diagnostics.unshift(method);
    if (diagnostics.length) {
      answer.text += " · " + diagnostics.join(" · ");
      answer.node = el("div",{className:"book-results"},[answer.node, ...diagnostics.map(text => el("small",{text}))]);
    }
    return answer;
  }
  async function calculate(save = true, restoring = false) {
    if (kind === "stat") syncStatistics();
    if (coefficients.length && form.isConnected && !restoring) {
      const scalar = kind === "matrix" && inputs.get("scalar");
      const invalid = coefficients.find(invalidCoefficient) || (scalar && invalidCoefficient(scalar) && scalar);
      if (invalid) {
        selectCoefficient(invalid, input => input.focus({ preventScroll: true }));
        return;
      }
    }
    // EXE inside the paste editor confirms the preview. The next EXE computes.
    if (save && rectangle?.applyRows()) return;
    const ticket = ++revision;
    if (restoring) restoringTicket = ticket;
    const expr = expression(),
      submittedSettings = kind === "matrix" ? settings() : null,
      values = snapshot(),
      opKey = action.value,
      sizeKey = size.value,
      submittedAngle = angleUnit();
    clearMessage();
    runningTicket = ticket;
    try {
      const resolved = coefficients.length || kind === "distribution" ? await resolvedCoefficients(ticket) : null;
      if (ticket !== revision) return;
      const [name, args] = request(resolved);
      const response = await engineCall(name, args);
      if (kind === "stat" && ticket === revision) syncStatistics();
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
      if (response.error?.code === "domain_error" && name === "calc.calculus" &&
          (opKey === "integral" || opKey === "improperIntegral")) {
        const key = areaMessages.get(response.error.message);
        if (key) {
          const offer = key === "sci.areaEndpoint" && opKey === "integral" && !args.breakpoints &&
            ["a", "b"].includes(response.error.field);
          areaError(key, offer, restoring);
          return;
        }
      }
      if (response.error?.code === "precision_loss") throw new Error(t("sci.spreadLimit"));
      if (response.error?.code === "invalid_number") throw new Error(t("error.invalidNumber"));
      if (response.ok !== "true") throw new Error(t("sci.invalid") + " " + (response.error?.message || ""));
      // The choice changed while this answer was on its way.
      if (quartilesOutdated([response.result], quartiles())) return calculate(save, restoring);
      result = response.result;
      if (kind === "matrix") {
        inverseFormat = null;
        inverseProof = inverseFractions(result, args, (r, c) => {
          const key = cellKey("A", r, c);
          const input = parseLocalizedNumber(values.fields[key], values.numberLocales[key]);
          return input.ok && !input.empty ? input.canonical : null;
        });
      }
      if (kind === "matrix" && args.aComplex && Array.isArray(result.value)) {
        if (Array.isArray(result.value[0]?.[0]) || (opKey === "det" && !Array.isArray(result.value[0])))
          result = {...result, valueComplex:result.value};
      }
      if (name === "calc.vector") result = { ...result, vectorExact: vectorExact(args, result.value) };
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
      if (kind === "distribution" && args.query && args.family.kind === "normal") {
        const plot = await normalCurve(args.query, result);
        if (ticket !== revision) return;
        curve = plot;
      }
      const answer = kind === "distribution" ? distributionView(args, result, decimal, curve) : panelAnswer();
      if (kept && !restoring) {
        unsolved = resumed = false;
        kept.take(matrixProblem());
        kept.update(Boolean(currentDraft()));
      }
      if (kind === "matrix" && !restoring) {
        const next = matrixAnswerBank(bank, name, result.value);
        if (bank !== next) {
          registerWrite("mat", "Ans");
          if (next.vct !== bank.vct) registerWrite("vct", "Ans");
          bank = next;
          schedule();
        }
      }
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
      if (kind !== "distribution" && curve) answer.node = el("div", { className: "lcd-stat-result" }, [answer.node, curve]);
      // The polar projection can itself be asynchronous. Remain in flight
      // until the entire answer is ready, but not while writing History.
      if (runningTicket === ticket) runningTicket = null;
      publish(kind, { ...answer, data: result }, args, restoring);
      if (save) {
        const saved = { workbench: kind, op: opKey, size: sizeKey, ...values, angleUnit: submittedAngle };
        // History replays a snapshot, even after editing or replacing the list.
        if (kind === "stat") saved.fields.source = "manual";
        if (usedQuartileMethod(result)) saved.quartiles = usedQuartileMethod(result);
        if (capsule) saved.capsule = capsule({
          ...result, unit: submittedAngle, ...(args.bindings ? { bindings: args.bindings } : {}),
        });
        if (kind === "equation" && opKey === "solver" && saved.capsule) {
          saved.capsule.solverConverged = result.converged;
        }
        if ((submittedSettings || opKey === "solver") && saved.capsule) {
          // The instrument shows these warnings in the localized result itself.
          saved.capsule.warnings = saved.capsule.warnings.map(w =>
            scienceMessageKeys.has(w) ? t(scienceMessageKeys.get(w)) : w);
        }
        await recordHistory({
          tool: "scientific",
          calculator: "scientific",
          expression: expr,
          result: answer.text,
          inputs: saved,
          ref: { traceLines: [expr, answer.text] },
          // The History card is a short preview. Retain every row for recall,
          // copying and CSV, including the last cell of a wide reduction.
          ...(submittedSettings ? { instrumentState: {
            version: 1, mode: SCI_VECTOR_OPS.includes(opKey) ? "vector" : "matrix",
            settings: submittedSettings, inputs: saved, result: answer.text,
            steps: [expr, ...answer.text.split("\n").slice(1).filter(line => line.length < 512)],
          } } : {}),
          savedBy: "manual",
          surface,
        });
      }
    } catch (err) {
      if (ticket !== revision) return;
      result = null;
      error.textContent = err.message || t("sci.invalid");
      preview(kind, expr);
    } finally {
      if (restoringTicket === ticket) restoringTicket = null;
      if (runningTicket === ticket) runningTicket = null;
    }
  }
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    calculate();
  });
  // Invalid drafts keep the original punctuation across language changes.
  // Record the language of an IME edit only when an input is accepted.
  const editLocales = new WeakMap();
  trackDraftComposition(fields, composing, input => input, refreshLocale);
  fields.addEventListener("compositionstart", ({ target }) => {
    if (locales.has(target)) editLocales.set(target, getCurrentLocale());
  });
  fields.addEventListener("input", event => {
    const { target } = event;
    if (kept && !target.closest(".matrix-register") && !["rows", "cols", "colsB"].some(k => inputs.get(k) === target))
      unsolved = true;
    if (kind === "matrix" && target === inputs.get("scalar")) target.removeAttribute("aria-invalid");
    if (locales.has(target))
      locales.set(target, composing.has(target) ? editLocales.get(target) ?? getCurrentLocale() : getCurrentLocale());
    if (kind === "stat" && statColumns().some(k => inputs.get(k) === event.target)) {
      inputs.get("source").value = "manual";
      rememberManualSeries();
    }
    changed();
  });
  action.addEventListener("change", () => navigateMatrix(false));
  size.addEventListener("change", () => {
    if (!shape) return navigateMatrix(true);
    square = size.value;
    shape.square(Number(square));
  });
  rebuild();
  return {
    capture: captureForm,
    prepareMatrixSession,
    prepareMatrixHistory,
    moveDraft: kept?.move,
    registerBank: () => bank,
    replaceRegisterBank: next => { bank = next; },
    refreshLocale,
    syncStatistics,
    advanceCoefficient,
    angleChanged() {
      if (kind !== "complex" && kind !== "calculus" &&
          !(kind === "matrix" && action.value === "angle") &&
          !(kind === "equation" && ["root", "solveN", "solver"].includes(action.value))) return false;
      // Invalidate in-flight work too. A response issued in degrees must
      // never repopulate a panel after its status bar switched to radians.
      changed();
      return true;
    },
    hasInverseResult: () => Boolean(result && action.value === "inverse"),
    hasInverseFractions: () => Boolean(result && inverseProof),
    formatInverse,
    hasResult: () => Boolean(result),
    running: () => runningTicket === revision,
    restoring: () => restoringTicket === revision,
    recalculate: (record = false, restoring = false) => calculate(record, restoring),
    // A calculation on its way checks the choice itself, and keeps its History row.
    quartilesChanged: () => {
      if (result && runningTicket === null && quartilesOutdated([result], quartiles())) calculate(false, true);
    },
    show,
    clear: () => {
      drafts.clear();
      operands.clear();
      forgetHiddenCells(size);
      rectangle?.close();
      unsolved = resumed = false;
      for (const field of inputs.values()) {
        if (kind === "matrix" && field.tagName === "SELECT") continue;
        if (kind === "distribution" && field === inputs.get("query")) continue;
        field.value = "";
      }
      if (kind === "stat") inputs.get("source").value = "manual";
      changed();
    },
    restore: async (data, commit = true, { session = false } = {}) => {
      if (!actions.some(([id]) => id === data.op)) return;
      loadProblem(data, { session });
      if (commit) await calculate(false, session);
    },
  };
}

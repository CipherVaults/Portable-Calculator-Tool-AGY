/* Scientific operations can share the same domain_error code. Translate
 * recognized diagnostics at presentation time only. Keep new or unfamiliar
 * messages intact so a more specific explanation is never lost. */
import { graphDiagnosticLabel } from "./graph-answers.js";
import { calcErrorMessage, localizeDigits, t } from "../i18n.js";

// Use the same language for the live result, History card and Copy.
export const scaledResultNote = "A small intermediate value uses a separate exponent.";
export const normalTailLimit = "Finite uniform resolution limits the sampled normal tails.";
export const statMessages = new Map([
  [normalTailLimit, "normalTailLimit"],
  ["Known population SD; normal sampling distribution of the mean.", "knownSigma"],
  ["Independent groups; sample SD uses n - 1 and group variances may differ.", "welchT"],
  ["Normally distributed observations; sample SD uses n - 1. Pooled samples assume equal variances.", "studentT"],
  ["Binomial sampling; normal approximation with estimated standard error.", "waldRule"],
  ["Binomial sampling; two-sided Wilson score inversion without continuity correction.", "wilsonRule"],
  ["Independent Bernoulli trials with constant success probability; equal-tailed exact binomial interval.", "exactRule"],
  ["Independent Bernoulli trials and sufficiently large expected counts for the normal approximation.", "proportionRule"],
  ["Independent normal errors around a linear mean with constant variance.", "slopeRule"],
  ["Independent counts with sufficiently large expected frequencies.", "chiRule"],
  ["Independent normal samples; sample variances use n - 1.", "fRule"],
  ["Independent normal samples; group variances may differ. Sample variances use n - 1.", "welchRule"],
  ["Independent observations with normal, equal-variance errors.", "anovaRule"],
  ["The p-value is a null-model tail probability, not P(H0 true).", "pMeaning"],
  ["Inference depends on the model and sampling design.", "scope"],
  ["Unreplicated additive model: interaction is confounded with residual error.", "unreplicated"],
  ["Type I sequential sums of squares in order A, B, A x B.", "sequential"],
  ["Frequency refinement is local within selected brackets; other oscillations may fit.", "waveLimit"],
  ["Damped least squares refines local solutions; weakly observed asymptotes may be uncertain.", "logisticLimit"],
  ["The predictor is ln(x).", "logPredictor"],
  ["Least squares minimizes squared errors in ln(y). Predictions and residuals use the original units of y.", "logResponse"],
  ["Covariance uses frequency weights. Sample covariance uses the total frequency minus one.", "covarianceRule"],
  ["Predictions outside the observed range extrapolate.", "extrapolation"],
]);
export function statNote(message) {
  if (message === scaledResultNote) return t("sci.distScaled");
  const key = statMessages.get(message);
  return key ? t("lab." + key) : String(message);
}

// Old History rows can contain a single string. The saved data stays
// intact. Keep every readable warning and flag anything we cannot read.
export function savedWarnings(capsule, included = "") {
  const source = capsule?.warnings;
  if (source == null) return [];
  const entries = Array.isArray(source) ? source : [source];
  const lines = entries.filter(item => typeof item === "string" && item.trim());
  if (lines.length !== entries.length) lines.push(t("history.warningUnreadable"));
  return lines.filter(line => !included.includes(line)).map(line => graphDiagnosticLabel(statNote(line), t))
    .filter(line => !included.includes(line));
}

const scientificMessages = new Map([
  ["Standard deviation must be positive.", "sci.positiveSigma"],
  ["Incomplete or unsupported expression node.", "sci.checkExpression"],
  ["Cannot divide by zero.", "calc.divide"],
  ["Expected an operand.", "sci.needNumber"],
  ["Remove the extra decimal point or insert an operator.", "sci.extraPoint"],
  ["Expected a number, constant, function, or '('.", "sci.needNumber"],
  ["Unexpected trailing token in expression.", "sci.checkEnd"],
  ["Expected closing parenthesis ')'.", "sci.closeGroup"],
  ["Unclosed parenthesis '('.", "sci.closeGroup"],
  ["Unexpected token in expression.", "sci.checkOrder"],
  ["Expression document exceeds its limit.", "sci.shortSteps"],
  ["Logarithm requires a positive argument and a positive base other than one.", "sci.logBase"],
  ["Negative base raised to an even-denominator rational exponent is undefined in real numbers.", "sci.realPower"],
  // The complex evaluator has its own grammar.
  ["Missing formula operand.", "sci.needNumber"],
  ["Unexpected token in formula.", "sci.checkOrder"],
  ["Missing closing parenthesis.", "sci.closeGroup"],
  ["Unknown complex expression symbol.", "sci.checkExpression"],
  ["The angle form needs a real number on each side.", "sci.polarParts"],
  ["Factorial is undefined for negative integers.", "sci.negativeFact"],
  ["A difference needs two entries.", "sci.deltaPair"],
  ["Invalid random integer interval.", "sci.randomInterval"],
  ["A square matrix is required.", "sci.arraySquare"],
  ["Matrix dimensions must match.", "sci.arraySame"],
  ["Supply a second vector of matching length.", "sci.arraySame"],
  ["Matrix dimensions do not match multiplication.", "sci.arrayMultiply"],
  ["The matrix is singular.", "sci.arraySingular"],
  ["The zero vector has no direction.", "sci.vectorDirection"],
  ["Cross product requires two or three components.", "sci.crossLength"],
  ["This vector operation requires real components.", "sci.complexVector"],
  ["Sample deviation needs at least two observations.", "sci.sampleSize"],
  ["The total frequency must be between 1 and 4294967295.", "sci.frequencyTotal"],
  ["Supply one frequency per observation for median or standard deviation.", "sci.listMatch"],
  ["List dimensions must agree.", "sci.listMatch"],
]);

const tangentAngles = new Map([["90 degrees", "90°"], ["100 gradians", "100 gon"], ["pi/2", "π/2"]]);
const logarithms = new Map([["Natural", "ln"], ["Base-10", "log"], ["Base-2", "log2"]]);

const mixedExample = () => localizeDigits("2+1/3");

// An example inside Arabic prose must retain the calculation's reading order.
// Keep textContent, copying and accessible names free of directional controls.
export function calculationNotice(node, text) {
  const example = text.match(/< [0-9٠-٩]+ × [0-9٠-٩]+\^-[0-9٠-٩]+/)?.[0] ?? mixedExample();
  const index = text.indexOf(example);
  if (index < 0) node.textContent = text;
  else {
    const math = document.createElement("bdi");
    math.dir = "ltr";
    math.className = "sheet-command";
    math.textContent = example;
    node.replaceChildren(text.slice(0, index), math, text.slice(index + example.length));
  }
  return node;
}

export function scientificErrorMessage(error) {
  const message = error?.message;
  if (!message || typeof message !== "string") return error?.code === "divide_by_zero" ? t("calc.divide") : t("sci.invalid");
  if (message === "Use an operator between numbers.") return t("sci.numberGap", { example: mixedExample() });
  const key = scientificMessages.get(message);
  if (key) return t(key);
  let hit = /^Unexpected character '([\p{L}\p{N}\p{P}\p{S}])'\.$/u.exec(message);
  if (hit) return t("sci.unsupportedChar", { symbol: hit[1] });
  if (/^Expected '\)' closing function '\w+'\.$/.test(message)) return t("sci.closeGroup");
  hit = /^Function '(\w+)' requires at least one argument\.$/.exec(message);
  if (hit) return t("sci.emptyFunction", { fn: hit[1] });
  hit = /^Unknown function '(\w+)' with (\d+) argument\(s\)\.$/.exec(message);
  if (hit) return t("sci.checkCall", { fn: hit[1], n: Number(hit[2]) });
  hit = /^(?:Unbound symbol (\w+)|Unknown identifier '(\w+)')\.$/.exec(message);
  if (hit) return t("sci.nameFirst", { name: hit[1] || hit[2] });
  if (/^Expression exceeds maximum of \d+ tokens\.$/.test(message)) return t("sci.shortSteps");
  hit = /^Expression nesting exceeds maximum depth of (\d+)\.$/.exec(message);
  if (hit) return t("sci.lessNesting", { n: Number(hit[1]) });
  hit = /^(Natural|Base-10|Base-2) logarithm is only defined for positive numbers\.$/.exec(message);
  if (hit) return t("sci.positiveLog", { fn: logarithms.get(hit[1]) });
  hit = /^Tangent is undefined at odd multiples of (.+)\.$/.exec(message);
  if (hit && tangentAngles.has(hit[1])) return t("sci.tanOdd", { angle: localizeDigits(tangentAngles.get(hit[1])) });
  hit = /^(asin|acos) input must be between -1 and 1\.$/.exec(message);
  if (hit) return t("sci.inUnit", { fn: hit[1] });
  if (message === "atanh input must be strictly between -1 and 1.") return t("sci.insideUnit", { fn: "atanh" });
  if (message === "acosh input must be greater than or equal to 1.") return t("sci.atLeastOne", { fn: "acosh" });
  hit = /^(nPr|nCr) requires non-negative integer arguments\.$/.exec(message);
  if (hit) return t("sci.wholeArgs", { fn: hit[1] });
  hit = /^(nPr|nCr) requires r <= n\.$/.exec(message);
  if (hit) return t("sci.rLimit", { fn: hit[1] });
  return calcErrorMessage(error);
}

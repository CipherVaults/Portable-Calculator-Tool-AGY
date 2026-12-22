/* Portable Calculator Tool — Percentage Tool (All 8 M1 Percentage Cards + M3 Upgrades)
 * M3 Upgrades:
 * - Field-level inline errors (aria-describedby, preserving typed value)
 * - Compact ± sign toggle on signed numeric inputs
 * - Coalesced ~800ms auto-save hook + ref-anchored Show Working traceLines
 */

import { engineCall } from "../engine.js";
import {
  bindModeTabs,
  byId,
  clearCardFieldErrors,
  clearFieldError,
  copyToClipboard,
  el,
  percentageText,
  renderErrorResult,
  renderInlineResult,
  renderSingleLiveResult,
  renderTraceList,
  setFieldError,
  toggleInputSign,
} from "../dom.js";
import { getCurrentLocale, getDigitsMode, t } from "../i18n.js";
import { formatLocaleScalarInput, parseLocalizedFiniteNumber } from "../locale-number.js";

const percentFieldErrors = new WeakMap();

// Remember an invalid draft across language changes. It stays invalid until
// edited, even when its separators would form a number in the new locale.
const blockedDrafts = new WeakMap();

function draftNumber(input, locale) {
  const blocked = blockedDrafts.get(input);
  if (blocked?.raw === input.value) return blocked.error;
  blockedDrafts.delete(input);
  return parseLocalizedFiniteNumber(input.value, locale);
}

function relocalizeField(input, fromLocale) {
  const raw = input.value.trim();
  if (!raw) return;
  const parsed = draftNumber(input, fromLocale);
  if (!parsed.ok) {
    blockedDrafts.set(input, { raw: input.value, error: parsed });
    return;
  }
  // Preserve intentional precision and unfinished decimals without passing
  // the digits through a JavaScript Number.
  const sign = raw.startsWith("+") ? "+" : "";
  const point = /[.,٫]$/.test(raw) ? "." : "";
  const next = sign + formatLocaleScalarInput(parsed.canonical + point);
  if (next === input.value) return;
  const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = input;
  const delta = next.length - input.value.length;
  input.value = next;
  if (document.activeElement === input) {
    input.setSelectionRange(Math.max(0, start + delta), Math.max(0, end + delta), direction);
  }
}

// The first versions stored localized input strings without their locale.
// For ambiguous separators use the numeric operands in the saved expression
// as evidence. Never guess when both readings are still possible.
function restoreScalar(input, raw, format, operand) {
  blockedDrafts.delete(input);
  const value = String(raw ?? "").trim();
  if (!value) {
    input.value = "";
    return;
  }
  if (format === "canonical" || typeof raw === "number") {
    if (/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) {
      input.value = formatLocaleScalarInput(value);
      return;
    }
  } else if (format == null) {
    // The parser has three separator patterns. It accepts Arabic digits
    // and Arabic separators in all three.
    const candidates = new Set();
    for (const locale of ["en", "de", "fr"]) {
      const parsed = parseLocalizedFiniteNumber(value, locale);
      if (parsed.ok) candidates.add(parsed.canonical);
    }
    const choices = [...candidates];
    const matches = choices.length < 2 ? choices : choices.filter(n => n === operand || String(Number(n)) === operand);
    if (matches.length === 1) {
      input.value = formatLocaleScalarInput(matches[0]);
      return;
    }
  }
  input.value = value;
  blockedDrafts.set(input, { raw: input.value, error: { ok: false, messageKey: "error.invalidNumber" } });
}

// Keep the engine request and the replay record on the same decimal string.
// null means empty. NaN is only an invalid-field marker, never an operand.
function parseNum(inputEl) {
  const parsed = draftNumber(inputEl, getCurrentLocale());
  if (parsed.empty) {
    percentFieldErrors.delete(inputEl);
    return null;
  }
  if (!parsed.ok) {
    percentFieldErrors.set(inputEl, parsed.messageKey || "error.invalidNumber");
    return NaN;
  }
  percentFieldErrors.delete(inputEl);
  return parsed.canonical;
}

function fmtIn(raw, fallback) {
  const s = String(raw ?? "").trim();
  return s || fallback;
}

function validateNumericFields(pairs) {
  let firstErrorKey = null;
  for (const [inp, val] of pairs) {
    if (Number.isNaN(val)) {
      const msgKey = percentFieldErrors.get(inp) || "error.invalidNumber";
      if (!firstErrorKey) firstErrorKey = msgKey;
      setFieldError(inp, t(msgKey));
    } else {
      clearFieldError(inp);
    }
  }
  return firstErrorKey === null;
}

// A long percentage gets a short reading for the headline, so that it stays on
// one line of a phone at the largest text size. It works on the engine's decimal
// digits, never on a JavaScript Number. Two decimals, or two digits after the
// leading zeros, so a nonzero rate never reads as zero. Longer readings use three
// digits and a power of ten. null means that the exact digits are short enough.
const EXACT_LENGTH = 11;
const SHORT_LENGTH = 9;
export function shortPercent(exact) {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(exact);
  if (!match || exact.length <= EXACT_LENGTH) return null;
  const [, sign, whole, fraction = "", shift = "0"] = match;
  const written = (whole + fraction).replace(/^0+/, "");
  const digits = written.replace(/0+$/, "");
  if (!digits) return null;
  const power = written.length - 1 - fraction.length + Number(shift);
  const round = (kept) => {
    const cut = digits.length - kept;
    if (cut <= 0) return digits.padEnd(kept, "0");
    const unit = 10n ** BigInt(cut);
    return String((BigInt(digits) + unit / 2n) / unit);
  };
  if (power >= -6 && power < SHORT_LENGTH) {
    const places = power < -1 ? 1 - power : 2;
    const kept = power + 1 + places;
    const near = round(kept).padStart(places + 1, "0");
    const text = sign + near.slice(0, -places) + "." + near.slice(-places);
    if (text.length <= SHORT_LENGTH) return { text, rounded: digits.length > kept };
  }
  const near = round(3);
  const scale = power + near.length - 3;
  const rounded = digits.length > 3;
  const rest = rounded ? near.slice(1, 3) : near.slice(1).replace(/0+$/, "");
  return { text: sign + near[0] + (rest && "." + rest) + "e" + (scale < 0 ? "" : "+") + scale, rounded };
}

// Cash amounts and rates show two decimals. A nonzero value that would then
// read as zero gets a bound with its own sign: <0.01 or >-0.01. The engine's
// digits decide, so the rounding rule itself stays in one place.
export function boundedAmount(text, exact) {
  const zero = /^-?0\.00(%?)$/.exec(text);
  if (!zero || !/^-?[0-9.]*[1-9]/.test(exact)) return { mark: "", shown: text, full: text };
  const negative = exact.startsWith("-");
  return { mark: negative ? ">" : "<", shown: (negative ? "-" : "") + "0.01" + zero[1], full: exact + zero[1] };
}

function invalidNumericMessage(inputs) {
  for (const inp of inputs) {
    const key = percentFieldErrors.get(inp);
    if (key) return t(key);
  }
  return t("error.invalidNumber");
}

const PERCENT_DOMAIN_FIELDS = {
  originalValue: "percent.change.orig", total: "percent.percent.total", percent: "percent.base.percent",
  cost: "percent.markup.cost", sellingPrice: "percent.markup.selling", bill: "percent.tip.bill", tipPercent: "percent.tip.percent",
};

function percentErrorMessage(error) {
  if (error?.code === "result_out_of_range") return t("pct.outOfRange");
  if (error?.code === "domain_error") {
    if (error.field === "people") return t("pct.invalidPeople");
    if (error.field === "ratePercent") return t("pct.invalidTaxRate");
    const label = PERCENT_DOMAIN_FIELDS[error.field];
    if (label) return t(error.field === "bill" || error.field === "tipPercent" ? "pct.nonnegative" : "pct.nonzero", { field: t(label) });
  }
  return error?.code === "invalid_number" || !error?.message ? t("error.invalidNumber") : error.message;
}

export function initPercentTool({
  recordHistory,
  scheduleAutoSave,
  cancelAutoSave,
  handoffToStandard,
  handoffToScientific,
}) {
  // Handoffs use the engine's number independently of translated labels and digits.
  const handoffValues = {};
  const copyTexts = {
    change: "",
    percent: "",
    what: "",
    discount: "",
    base: "",
    markup: "",
    tax: "",
    tip: "",
  };
  const stepTexts = {
    change: "",
    percent: "",
    what: "",
    discount: "",
    base: "",
    markup: "",
    tax: "",
    tip: "",
  };
  let taxMode = "add";
  let fieldLocale = getCurrentLocale();
  let fieldDigits = getDigitsMode();
  const numberFields = [...document.querySelectorAll("#tool-percent input[inputmode]")];
  for (const field of numberFields) {
    field.addEventListener("input", () => blockedDrafts.delete(field));
  }

  // Typing, clearing and relocalizing all invalidate older engine replies.
  const revisions = new Map();
  function beginRun(mode, copySteps) {
    const revision = (revisions.get(mode) || 0) + 1;
    revisions.set(mode, revision);
    copyTexts[mode] = stepTexts[mode] = "";
    delete handoffValues[mode];
    if (copySteps) copySteps.disabled = true;
    return () => revisions.get(mode) === revision;
  }

  // Bind all ± sign toggle buttons inside Percentage view
  document.querySelectorAll("#tool-percent .sign-toggle-btn[data-sign-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = byId(btn.dataset.signTarget);
      toggleInputSign(inp);
    });
  });

  function formatResult(value) {
    const result = formatLocaleScalarInput(value);
    return getCurrentLocale() === "ar" ? result.replace("%", "٪") : result;
  }

  // What the card shows, and what Copy, History and Show working keep.
  function readAmount(text, exact) {
    const { mark, shown, full } = boundedAmount(text, exact);
    return { shown: mark + formatResult(shown), full: formatResult(full) };
  }

  function renderAmount(node, primary, details) {
    renderInlineResult(node, primary, details);
    if (primary) node.querySelectorAll(".result-value, .result-sub").forEach(percentageText);
  }

  const presets = [...document.querySelectorAll("#tool-percent .pct-chip-btn")].map(button =>
    [button, button.textContent]);
  const examples = [...document.querySelectorAll("#tool-percent input[placeholder]")].map(input =>
    [input, input.placeholder]);
  function translatePresets() {
    for (const [button, label] of presets) button.textContent = formatResult(label);
    for (const [input, label] of examples) input.placeholder = formatResult(label);
  }
  translatePresets();

  function paymentFigure(groups) {
    // Wrap between groups. Keep the count and amount in mathematical order
    // even when the surrounding labels read from right to left.
    return el("bdi", { className: "pct-payments", attrs: { dir: "ltr" } },
      groups.map(([count, amount], i) => el("span", { className: "pct-group" }, [
        el("span", { className: "pct-multiplier", text: (i ? " + " : "") + count + " × " }),
        el("span", { className: "pct-number", text: amount }),
      ])),
    );
  }

  function paintBreakdown(result, liveResult, fields, groups) {
    const amounts = fields.map(([label, text, exact]) => {
      const { shown, full } = readAmount(text, exact);
      return [t(label), shown, full];
    });
    if (groups) {
      const payments = groups.map(pair => pair.join(" × ")).join(" + ");
      amounts.unshift([t("pct.paymentGroups"), payments, payments]);
    }
    const rows = amounts.map(([label, value]) => label + ": " + value);
    // Reuse unchanged live regions while typing. Give the amount its own
    // line so a translated label cannot push a colon onto the figure.
    if (result.textContent !== rows.join("") || !result.querySelector(".pct-breakdown")) {
      const parts = amounts.map(([label, value], index) => {
        const name = el("span", { className: "pct-amount-name", text: label });
        const separator = el("span", { className: "sr-only", text: ": " });
        const figure = index === 0 && groups ? paymentFigure(groups)
          : el("bdi", { className: "pct-number", text: value, attrs: { dir: "ltr" } });
        const line = [name, separator, figure];
        if (index) return el("div", { className: "result-sub pct-detail" }, line);
        return el("div", { className: "result-primary" }, [
          el("span", { className: "result-value pct-breakdown" }, line),
        ]);
      });
      result.replaceChildren(...parts);
    }
    renderSingleLiveResult(liveResult, rows.join(" · "));
    return amounts.map(([label, , full]) => label + ": " + full).join("\n");
  }

  function moreDigits(boxId, valueId) {
    const box = byId(boxId), value = byId(valueId);
    let last = null;
    return (exact = null, text = "", open = false) => {
      // Keep a reader's choice on Copy and Save. Reveal a new change if
      // rounding it to two places would otherwise produce zero.
      if (last !== exact) box.open = open;
      last = exact;
      value.textContent = text;
      if (text) percentageText(value);
      box.hidden = exact === null;
    };
  }

  function bindSwap(btnId, aId, bId, runFn) {
    byId(btnId).addEventListener("click", () => {
      const a = byId(aId);
      const b = byId(bId);
      const tmp = a.value;
      a.value = b.value;
      b.value = tmp;
      const blocked = blockedDrafts.get(a);
      if (blockedDrafts.has(b)) blockedDrafts.set(a, blockedDrafts.get(b));
      else blockedDrafts.delete(a);
      if (blocked) blockedDrafts.set(b, blocked);
      else blockedDrafts.delete(b);
      runFn(false);
    });
  }

  // =========================================================================
  // 1. PERCENTAGE CHANGE (percent.change)
  // =========================================================================
  const changeOrig = byId("changeOrig");
  const changeNew = byId("changeNew");
  const changeResult = byId("changeResult");
  const changeTrace = byId("changeTrace");
  const changeLiveResult = byId("changeLiveResult");
  const copyStepsChangeBtn = byId("copyStepsChangeBtn");
  const changeRatioBar = byId("changeRatioBar");
  const changeRatioLabel = byId("changeRatioLabel");
  const changeRatioOrigLabel = byId("changeRatioOrigLabel");
  const changeDeltaChip = byId("changeDeltaChip");

  const segments = changeRatioBar.querySelectorAll(".pct-ratio-seg");
  const showChangeDigits = moreDigits("changePrecision", "changePreciseValue");

  function updateChangeRatioBar(origVal, newVal, pct, delta = null) {
    if (!changeRatioBar) return;
    if (!Number.isFinite(pct) || delta === null) {
      for (const segment of segments) segment.value = 0;
      if (!Number.isFinite(pct)) showChangeDigits();
      changeRatioBar.dataset.ratioDir = "neutral";
      if (changeRatioLabel) changeRatioLabel.textContent = "—";
      if (changeRatioOrigLabel) changeRatioOrigLabel.textContent = "—";
      if (changeDeltaChip) {
        changeDeltaChip.textContent = "";
        changeDeltaChip.classList.add("hidden");
        changeDeltaChip.classList.remove("is-pos", "is-neg");
      }
      return;
    }
    // Each segment represents ten percentage points, including partial fills.
    segments.forEach((segment, i) => {
      segment.value = Math.min(10, Math.max(0, Math.abs(pct) - 10 * i));
    });
    changeRatioBar.dataset.ratioDir = pct > 0 ? "pos" : pct < 0 ? "neg" : "neutral";
    if (changeRatioOrigLabel) changeRatioOrigLabel.textContent = formatLocaleScalarInput(origVal);
    if (changeRatioLabel) changeRatioLabel.textContent = formatLocaleScalarInput(newVal);
    if (changeDeltaChip) {
      const negative = delta.startsWith("-");
      const positive = !negative && delta !== "0";
      const prefix = negative ? "▼ −" : positive ? "▲ +" : "• ";
      changeDeltaChip.textContent = prefix + formatLocaleScalarInput(negative ? delta.slice(1) : delta);
      changeDeltaChip.classList.remove("hidden");
      changeDeltaChip.classList.toggle("is-pos", positive);
      changeDeltaChip.classList.toggle("is-neg", negative);
    }
  }

  async function runChange(record = false, save = true) {
    const current = beginRun("change", copyStepsChangeBtn);
    const a = parseNum(changeOrig);
    const b = parseNum(changeNew);
    const exprLine =
      "((" +
      fmtIn(changeNew.value, t("percent.change.new")) +
      " − " +
      fmtIn(changeOrig.value, t("percent.change.orig")) +
      ") / " +
      fmtIn(changeOrig.value, t("percent.change.orig")) +
      ") × 100";
    if (!validateNumericFields([[changeOrig, a], [changeNew, b]])) {
      renderErrorResult(changeResult, invalidNumericMessage([changeOrig, changeNew]));
      updateChangeRatioBar();
      renderSingleLiveResult(changeLiveResult, "—");
      return;
    }
    if (a === null || b === null) {
      renderAmount(changeResult, null);
      updateChangeRatioBar();
      renderTraceList(
        changeTrace,
        [a === null && b === null ? t("percent.change.hint") : exprLine],
        a === null && b === null
      );
      renderSingleLiveResult(changeLiveResult, "—");
      return;
    }
    // Subtract in an isolated decimal reducer. Never round through a JS
    // number or share state with the user's Standard calculator.
    const request = { originalValue: a, newValue: b };
    const [resp, difference] = await Promise.all([
      engineCall("percent.change", request),
      engineCall("calc.standard.press", {
        state: { accumulator: b, pendingOp: "sub", entry: a }, key: "equals",
      }),
    ]);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "newValue" ? changeNew : changeOrig;
      setFieldError(targetInp, msg);
      renderErrorResult(changeResult, msg);
      updateChangeRatioBar();
      renderTraceList(changeTrace, [exprLine]);
      renderSingleLiveResult(changeLiveResult, "—");
      return;
    }
    const r = resp.result;
    const exact = r.valueExact ?? String(r.value);
    const magnitude = r.label.split("%", 1)[0];
    const rounded = magnitude.replace(/(\.\d)0$/, "$1").replace(/\.0$/, "");
    const more = rounded !== exact.replace(/^-/, "");
    const tiny = magnitude === "0.00" && exact !== "0";
    const key = exact === "0" ? "percent.change.unchanged"
      : exact.startsWith("-") ? "percent.change.decrease" : "percent.change.increase";
    const value = (tiny ? "<" : "") + formatLocaleScalarInput(tiny ? "0.01" : magnitude);
    // Use the decimal digits directly. The signed rate is the same for
    // Copy, History and Show working, even if the headline is only a bound.
    const sign = exact === "0" ? "" : exact.startsWith("-") ? "-" : "+";
    const rate = formatResult(sign + (more ? exact.replace(/^-/, "") : magnitude) + "%");
    // When the starting value is negative, calling +20 units a decrease
    // would be misleading. Name the sign of the rate and explain the base.
    const negativeBase = a.startsWith("-") && exact !== "0";
    const headline = !negativeBase ? t(key, { value }) : tiny ? rate : formatResult(sign + magnitude + "%");
    renderAmount(changeResult, headline, negativeBase ? [t("percent.change.negativeBase")] : []);
    if (more && !(negativeBase && tiny)) showChangeDigits(exact, rate, tiny);
    else showChangeDigits();
    const delta = difference.ok === "true" && !difference.result.error ? difference.result.display : null;
    updateChangeRatioBar(a, b, r.value, delta);
    renderTraceList(changeTrace, [exprLine]);
    renderSingleLiveResult(changeLiveResult, rate);
    copyTexts.change = rate;
    handoffValues.change = exact;
    stepTexts.change = exprLine + "\n→ " + rate;
    if (copyStepsChangeBtn) copyStepsChangeBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "change",
      expression: a + " → " + b,
      result: rate,
      ref: { traceLines: [exprLine, "→ " + rate] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:change");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:change", payload);
    }
  }

  changeOrig.addEventListener("input", () => runChange(false));
  changeNew.addEventListener("input", () => runChange(false));
  bindSwap("swapChangeBtn", "changeOrig", "changeNew", runChange);
  byId("calcChangeBtn").addEventListener("click", () => runChange(true));
  byId("resetChangeBtn").addEventListener("click", () => {
    cancelAutoSave("percent:change");
    clearCardFieldErrors(byId("card-change"));
    changeOrig.value = "";
    changeNew.value = "";
    runChange(false);
  });
  byId("copyChangeBtn").addEventListener("click", async () => {
    if (!copyTexts.change) await runChange(false);
    if (copyTexts.change) {
      const revision = revisions.get("change");
      await copyToClipboard(copyTexts.change, byId("copyChangeBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("change")) await runChange(true);
    }
  });
  copyStepsChangeBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.change, copyStepsChangeBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 2. X IS WHAT % OF Y (percent.percent)
  // =========================================================================
  const isWhatX = byId("isWhatX");
  const isWhatY = byId("isWhatY");
  const percentResult = byId("percentResult");
  const showPercentDigits = moreDigits("percentPrecision", "percentPreciseValue");
  const percentTrace = byId("percentTrace");
  const percentLiveResult = byId("percentLiveResult");
  const copyStepsPercentBtn = byId("copyStepsPercentBtn");

  async function runPercent(record = false, save = true) {
    const current = beginRun("percent", copyStepsPercentBtn);
    const x = parseNum(isWhatX);
    const y = parseNum(isWhatY);
    const exprLine = "(" + fmtIn(isWhatX.value, "X") + " / " + fmtIn(isWhatY.value, "Y") + ") × 100";
    if (!validateNumericFields([[isWhatX, x], [isWhatY, y]])) {
      renderErrorResult(percentResult, invalidNumericMessage([isWhatX, isWhatY]));
      showPercentDigits();
      renderSingleLiveResult(percentLiveResult, "—");
      return;
    }
    if (x === null || y === null) {
      renderAmount(percentResult, null);
      showPercentDigits();
      renderTraceList(
        percentTrace,
        [x === null && y === null ? t("percent.percent.hint") : exprLine],
        x === null && y === null
      );
      renderSingleLiveResult(percentLiveResult, "—");
      return;
    }
    const request = { part: x, total: y };
    const resp = await engineCall("percent.percent", request);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "part" ? isWhatX : isWhatY;
      setFieldError(targetInp, msg);
      renderErrorResult(percentResult, msg);
      showPercentDigits();
      renderTraceList(percentTrace, [exprLine]);
      renderSingleLiveResult(percentLiveResult, "—");
      return;
    }
    const r = resp.result;
    // Preserve the usual two-place layout when it already represents the result.
    // A rounded label would otherwise lose digits on screen, in history and on handoff.
    const padded = r.label.replace(/%$/, "");
    const short = padded.replace(/(\.\d)0$/, "$1").replace(/\.0$/, "");
    const label = formatResult(short === r.valueExact ? r.label : r.valueExact + "%");
    handoffValues.percent = r.valueExact;
    // Only the headline is short. Copy, History, working and handoffs keep every digit.
    const near = shortPercent(r.valueExact);
    const plain = padded.length > EXACT_LENGTH ? formatResult(r.valueExact + "%") : label;
    renderAmount(percentResult, near ? (near.rounded ? "≈\u00a0" : "") + formatResult(near.text + "%") : plain);
    if (near) showPercentDigits(r.valueExact, label);
    else showPercentDigits();
    renderTraceList(percentTrace, [exprLine]);
    renderSingleLiveResult(percentLiveResult, label);
    copyTexts.percent = label;
    stepTexts.percent = exprLine + "\n-> " + label;
    if (copyStepsPercentBtn) copyStepsPercentBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "percent",
      expression: request.part + " ÷ " + request.total + " × 100",
      result: label,
      ref: { traceLines: [exprLine, "→ " + label] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:percent");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:percent", payload);
    }
  }

  isWhatX.addEventListener("input", () => runPercent(false));
  isWhatY.addEventListener("input", () => runPercent(false));
  bindSwap("swapPercentBtn", "isWhatX", "isWhatY", runPercent);
  byId("calcPercentBtn").addEventListener("click", () => runPercent(true));
  byId("resetPercentBtn").addEventListener("click", () => {
    cancelAutoSave("percent:percent");
    clearCardFieldErrors(byId("card-percent"));
    isWhatX.value = "";
    isWhatY.value = "";
    runPercent(false);
  });
  byId("copyPercentBtn").addEventListener("click", async () => {
    if (!copyTexts.percent) await runPercent(false);
    if (copyTexts.percent) {
      const revision = revisions.get("percent");
      await copyToClipboard(copyTexts.percent, byId("copyPercentBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("percent")) await runPercent(true);
    }
  });
  copyStepsPercentBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.percent, copyStepsPercentBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 3. X% OF Y (percent.what)
  // =========================================================================
  const whatX = byId("whatX");
  const whatY = byId("whatY");
  const whatResult = byId("whatResult");
  const whatTrace = byId("whatTrace");
  const whatLiveResult = byId("whatLiveResult");
  const copyStepsWhatBtn = byId("copyStepsWhatBtn");

  async function runWhat(record = false, save = true) {
    const current = beginRun("what", copyStepsWhatBtn);
    const p = parseNum(whatX);
    const n = parseNum(whatY);
    const exprLine = "(" + fmtIn(whatX.value, "X") + " / 100) × " + fmtIn(whatY.value, "Y");
    if (!validateNumericFields([[whatX, p], [whatY, n]])) {
      renderErrorResult(whatResult, invalidNumericMessage([whatX, whatY]));
      renderSingleLiveResult(whatLiveResult, "—");
      return;
    }
    if (p === null || n === null) {
      renderAmount(whatResult, null);
      renderTraceList(
        whatTrace,
        [p === null && n === null ? t("percent.what.hint") : exprLine],
        p === null && n === null
      );
      renderSingleLiveResult(whatLiveResult, "—");
      return;
    }
    const request = { percent: p, number: n };
    const resp = await engineCall("percent.what", request);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "number" ? whatY : whatX;
      setFieldError(targetInp, msg);
      renderErrorResult(whatResult, msg);
      renderSingleLiveResult(whatLiveResult, "—");
      if (copyStepsWhatBtn) copyStepsWhatBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const { shown, full: label } = readAmount(r.label, r.valueExact);
    handoffValues.what = r.valueExact;
    renderAmount(whatResult, shown);
    renderTraceList(whatTrace, [exprLine]);
    renderSingleLiveResult(whatLiveResult, label);
    copyTexts.what = label;
    stepTexts.what = exprLine + "\n-> " + label;
    if (copyStepsWhatBtn) copyStepsWhatBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "what",
      expression: request.percent + "% × " + request.number,
      result: label,
      ref: { traceLines: [exprLine, "→ " + label] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:what");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:what", payload);
    }
  }

  whatX.addEventListener("input", () => runWhat(false));
  whatY.addEventListener("input", () => runWhat(false));
  bindSwap("swapWhatBtn", "whatX", "whatY", runWhat);
  byId("calcWhatBtn").addEventListener("click", () => runWhat(true));
  byId("resetWhatBtn").addEventListener("click", () => {
    cancelAutoSave("percent:what");
    clearCardFieldErrors(byId("card-what"));
    whatX.value = "";
    whatY.value = "";
    runWhat(false);
  });
  byId("copyWhatBtn").addEventListener("click", async () => {
    if (!copyTexts.what) await runWhat(false);
    if (copyTexts.what) {
      const revision = revisions.get("what");
      await copyToClipboard(copyTexts.what, byId("copyWhatBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("what")) await runWhat(true);
    }
  });
  copyStepsWhatBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.what, copyStepsWhatBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 4. DISCOUNT (percent.discount)
  // =========================================================================
  const discountPrice = byId("discountPrice");
  const discountPercent = byId("discountPercent");
  const discountResult = byId("discountResult");
  const discountTrace = byId("discountTrace");
  const discountLiveResult = byId("discountLiveResult");
  const copyStepsDiscountBtn = byId("copyStepsDiscountBtn");

  async function runDiscount(record = false, save = true) {
    const current = beginRun("discount", copyStepsDiscountBtn);
    const price = parseNum(discountPrice);
    const pct = parseNum(discountPercent);
    const pTxt = fmtIn(discountPrice.value, t("percent.discount.price"));
    const dTxt = fmtIn(discountPercent.value, t("percent.discount.percent"));
    const lines = [
      t("pct.final") + " = " + pTxt + " × (1 − " + dTxt + " / 100)",
      t("pct.saved") + " = " + pTxt + " × (" + dTxt + " / 100)",
    ];
    if (!validateNumericFields([[discountPrice, price], [discountPercent, pct]])) {
      renderErrorResult(discountResult, invalidNumericMessage([discountPrice, discountPercent]));
      renderSingleLiveResult(discountLiveResult, "—");
      return;
    }
    if (price === null || pct === null) {
      renderAmount(discountResult, null);
      renderTraceList(
        discountTrace,
        price === null && pct === null ? [t("percent.discount.hint")] : lines,
        price === null && pct === null
      );
      renderSingleLiveResult(discountLiveResult, "—");
      return;
    }
    const request = { price, discountPercent: pct };
    const resp = await engineCall("percent.discount", request);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "discountPercent" ? discountPercent : discountPrice;
      setFieldError(targetInp, msg);
      renderErrorResult(discountResult, msg);
      renderSingleLiveResult(discountLiveResult, "—");
      return;
    }
    const r = resp.result;
    const fields = [["pct.final", r.finalText, r.finalExact], ["pct.saved", r.savedText, r.savedExact]];
    const summary = paintBreakdown(discountResult, discountLiveResult, fields);
    renderTraceList(discountTrace, lines);
    copyTexts.discount = summary;
    handoffValues.discount = r.finalExact;
    stepTexts.discount = lines.join("\n") + "\n→ " + summary;
    if (copyStepsDiscountBtn) copyStepsDiscountBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "discount",
      expression: request.price + " − " + request.discountPercent + "%",
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:discount");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:discount", payload);
    }
  }

  discountPrice.addEventListener("input", () => runDiscount(false));
  discountPercent.addEventListener("input", () => runDiscount(false));
  bindSwap("swapDiscountBtn", "discountPrice", "discountPercent", runDiscount);
  byId("calcDiscountBtn").addEventListener("click", () => runDiscount(true));
  byId("resetDiscountBtn").addEventListener("click", () => {
    cancelAutoSave("percent:discount");
    clearCardFieldErrors(byId("card-discount"));
    discountPrice.value = "";
    discountPercent.value = "";
    runDiscount(false);
  });
  byId("copyDiscountBtn").addEventListener("click", async () => {
    if (!copyTexts.discount) await runDiscount(false);
    if (copyTexts.discount) {
      const revision = revisions.get("discount");
      await copyToClipboard(copyTexts.discount, byId("copyDiscountBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("discount")) await runDiscount(true);
    }
  });
  copyStepsDiscountBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.discount, copyStepsDiscountBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 5. REVERSE % / ORIGINAL VALUE (percent.base)
  // =========================================================================
  const baseX = byId("baseX");
  const baseY = byId("baseY");
  const baseResult = byId("baseResult");
  const baseTrace = byId("baseTrace");
  const baseLiveResult = byId("baseLiveResult");
  const copyStepsBaseBtn = byId("copyStepsBaseBtn");

  async function runBase(record = false, save = true) {
    const current = beginRun("base", copyStepsBaseBtn);
    const val = parseNum(baseX);
    const pct = parseNum(baseY);
    const exprLine = fmtIn(baseX.value, "X") + " / (" + fmtIn(baseY.value, "Y") + " / 100)";
    if (!validateNumericFields([[baseX, val], [baseY, pct]])) {
      renderErrorResult(baseResult, invalidNumericMessage([baseX, baseY]));
      renderSingleLiveResult(baseLiveResult, "—");
      return;
    }
    if (val === null || pct === null) {
      renderAmount(baseResult, null);
      renderTraceList(
        baseTrace,
        [val === null && pct === null ? t("percent.base.hint") : exprLine],
        val === null && pct === null
      );
      renderSingleLiveResult(baseLiveResult, "—");
      return;
    }
    const request = { value: val, percent: pct };
    const resp = await engineCall("percent.base", request);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "value" ? baseX : baseY;
      setFieldError(targetInp, msg);
      renderErrorResult(baseResult, msg);
      renderTraceList(baseTrace, [exprLine]);
      renderSingleLiveResult(baseLiveResult, "—");
      return;
    }
    const r = resp.result;
    const { shown, full: label } = readAmount(r.label, r.valueExact);
    handoffValues.base = r.valueExact;
    renderAmount(baseResult, shown);
    renderTraceList(baseTrace, [exprLine]);
    renderSingleLiveResult(baseLiveResult, label);
    copyTexts.base = label;
    stepTexts.base = exprLine + "\n-> " + label;
    if (copyStepsBaseBtn) copyStepsBaseBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "base",
      expression: request.value + " ÷ (" + request.percent + " / 100)",
      result: label,
      ref: { traceLines: [exprLine, "→ " + label] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:base");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:base", payload);
    }
  }

  baseX.addEventListener("input", () => runBase(false));
  baseY.addEventListener("input", () => runBase(false));
  bindSwap("swapBaseBtn", "baseX", "baseY", runBase);
  byId("calcBaseBtn").addEventListener("click", () => runBase(true));
  byId("resetBaseBtn").addEventListener("click", () => {
    cancelAutoSave("percent:base");
    clearCardFieldErrors(byId("card-base"));
    baseX.value = "";
    baseY.value = "";
    runBase(false);
  });
  byId("copyBaseBtn").addEventListener("click", async () => {
    if (!copyTexts.base) await runBase(false);
    if (copyTexts.base) {
      const revision = revisions.get("base");
      await copyToClipboard(copyTexts.base, byId("copyBaseBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("base")) await runBase(true);
    }
  });
  copyStepsBaseBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.base, copyStepsBaseBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 6. MARKUP & PROFIT MARGIN (percent.markup)
  // =========================================================================
  const markupCost = byId("markupCost");
  const markupPrice = byId("markupPrice");
  const markupResult = byId("markupResult");
  const markupTrace = byId("markupTrace");
  const markupLiveResult = byId("markupLiveResult");
  const copyStepsMarkupBtn = byId("copyStepsMarkupBtn");

  async function runMarkup(record = false, save = true) {
    const current = beginRun("markup", copyStepsMarkupBtn);
    const cost = parseNum(markupCost);
    const price = parseNum(markupPrice);
    const cTxt = fmtIn(markupCost.value, t("percent.markup.cost"));
    const pTxt = fmtIn(markupPrice.value, t("percent.markup.selling"));
    const lines = [
      t("pct.profit") + " = " + pTxt + " − " + cTxt,
      t("pct.markup") + " = (" + t("pct.profit") + " / " + cTxt + ") × 100",
      t("pct.margin") + " = (" + t("pct.profit") + " / " + pTxt + ") × 100",
    ];
    if (!validateNumericFields([[markupCost, cost], [markupPrice, price]])) {
      renderErrorResult(markupResult, invalidNumericMessage([markupCost, markupPrice]));
      renderSingleLiveResult(markupLiveResult, "—");
      return;
    }
    if (cost === null || price === null) {
      renderAmount(markupResult, null);
      renderTraceList(
        markupTrace,
        cost === null && price === null ? [t("percent.markup.hint")] : lines,
        cost === null && price === null
      );
      renderSingleLiveResult(markupLiveResult, "—");
      return;
    }
    const request = { cost, sellingPrice: price };
    const resp = await engineCall("percent.markup", request);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "sellingPrice" ? markupPrice : markupCost;
      setFieldError(targetInp, msg);
      renderErrorResult(markupResult, msg);
      renderTraceList(markupTrace, lines);
      renderSingleLiveResult(markupLiveResult, "—");
      return;
    }
    const r = resp.result;
    const fields = [
      ["pct.profit", r.profitText, r.profitExact],
      ["pct.markup", r.markupText, r.markupExact],
      ["pct.margin", r.marginText, r.marginExact],
    ];
    const summary = paintBreakdown(markupResult, markupLiveResult, fields);
    renderTraceList(markupTrace, lines);
    copyTexts.markup = summary;
    handoffValues.markup = r.profitExact;
    stepTexts.markup = lines.join("\n") + "\n→ " + summary;
    if (copyStepsMarkupBtn) copyStepsMarkupBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "markup",
      expression: t("percent.markup.cost") + " " + request.cost + " · " + t("percent.markup.selling") + " " + request.sellingPrice,
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:markup");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:markup", payload);
    }
  }

  markupCost.addEventListener("input", () => runMarkup(false));
  markupPrice.addEventListener("input", () => runMarkup(false));
  bindSwap("swapMarkupBtn", "markupCost", "markupPrice", runMarkup);
  byId("calcMarkupBtn").addEventListener("click", () => runMarkup(true));
  byId("resetMarkupBtn").addEventListener("click", () => {
    cancelAutoSave("percent:markup");
    clearCardFieldErrors(byId("card-markup"));
    markupCost.value = "";
    markupPrice.value = "";
    runMarkup(false);
  });
  byId("copyMarkupBtn").addEventListener("click", async () => {
    if (!copyTexts.markup) await runMarkup(false);
    if (copyTexts.markup) {
      const revision = revisions.get("markup");
      await copyToClipboard(copyTexts.markup, byId("copyMarkupBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("markup")) await runMarkup(true);
    }
  });
  copyStepsMarkupBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.markup, copyStepsMarkupBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 7. TAX / VAT (percent.tax)
  // =========================================================================
  const taxAmount = byId("taxAmount");
  const taxRate = byId("taxRate");
  const taxAmountLabel = byId("taxAmountLabel");
  const taxResult = byId("taxResult");
  const taxTrace = byId("taxTrace");
  const taxLiveResult = byId("taxLiveResult");
  const copyStepsTaxBtn = byId("copyStepsTaxBtn");

  function setTaxMode(next) {
    taxMode = next === "extract" ? "extract" : "add";
    byId("taxModeAddBtn").classList.toggle("active", taxMode === "add");
    byId("taxModeAddBtn").setAttribute("aria-pressed", String(taxMode === "add"));
    byId("taxModeExtractBtn").classList.toggle("active", taxMode === "extract");
    byId("taxModeExtractBtn").setAttribute("aria-pressed", String(taxMode === "extract"));
    taxAmountLabel.textContent =
      taxMode === "add" ? t("percent.tax.amountAdd") : t("percent.tax.amountExtract");
    runTax(false);
  }

  byId("taxModeAddBtn").addEventListener("click", () => setTaxMode("add"));
  byId("taxModeExtractBtn").addEventListener("click", () => setTaxMode("extract"));

  async function runTax(record = false, save = true) {
    const current = beginRun("tax", copyStepsTaxBtn);
    const amount = parseNum(taxAmount);
    const rate = parseNum(taxRate);
    const aTxt = fmtIn(taxAmount.value, t(taxMode === "add" ? "pct.net" : "pct.total"));
    const rTxt = fmtIn(taxRate.value, t("percent.tax.rate"));
    const lines =
      taxMode === "add"
        ? [t("pct.tax") + " = " + aTxt + " × (" + rTxt + " / 100)", t("pct.total") + " = " + aTxt + " + " + t("pct.tax")]
        : [t("pct.net") + " = " + aTxt + " / (1 + " + rTxt + " / 100)", t("pct.tax") + " = " + aTxt + " − " + t("pct.net")];
    if (!validateNumericFields([[taxAmount, amount], [taxRate, rate]])) {
      renderErrorResult(taxResult, invalidNumericMessage([taxAmount, taxRate]));
      renderSingleLiveResult(taxLiveResult, "—");
      return;
    }
    if (amount === null || rate === null) {
      renderAmount(taxResult, null);
      renderTraceList(
        taxTrace,
        amount === null && rate === null
          ? [taxMode === "add" ? t("percent.tax.hintAdd") : t("percent.tax.hintExtract")]
          : lines,
        amount === null && rate === null
      );
      renderSingleLiveResult(taxLiveResult, "—");
      return;
    }
    const request = { amount, ratePercent: rate, mode: taxMode };
    const resp = await engineCall("percent.tax", request);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "amount" ? taxAmount : taxRate;
      setFieldError(targetInp, msg);
      renderErrorResult(taxResult, msg);
      renderTraceList(taxTrace, lines);
      renderSingleLiveResult(taxLiveResult, "—");
      return;
    }
    const r = resp.result;
    const total = ["pct.total", r.totalText, r.totalExact];
    const tax = ["pct.tax", r.taxText, r.taxExact];
    const net = ["pct.net", r.netText, r.netExact];
    const fields = taxMode === "add" ? [total, tax, net] : [net, tax, total];
    const summary = paintBreakdown(taxResult, taxLiveResult, fields);
    renderTraceList(taxTrace, lines);
    copyTexts.tax = summary;
    handoffValues.tax = taxMode === "add" ? r.totalExact : r.netExact;
    stepTexts.tax = lines.join("\n") + "\n→ " + summary;
    if (copyStepsTaxBtn) copyStepsTaxBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "tax",
      expression: t(taxMode === "add" ? "percent.tax.modeAdd" : "percent.tax.modeExtract") + " " + request.amount + " @ " + request.ratePercent + "%",
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:tax");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:tax", payload);
    }
  }

  taxAmount.addEventListener("input", () => runTax(false));
  taxRate.addEventListener("input", () => runTax(false));
  bindSwap("swapTaxBtn", "taxAmount", "taxRate", runTax);
  byId("calcTaxBtn").addEventListener("click", () => runTax(true));
  byId("resetTaxBtn").addEventListener("click", () => {
    cancelAutoSave("percent:tax");
    clearCardFieldErrors(byId("card-tax"));
    taxAmount.value = "";
    taxRate.value = "";
    setTaxMode("add");
  });
  byId("copyTaxBtn").addEventListener("click", async () => {
    if (!copyTexts.tax) await runTax(false);
    if (copyTexts.tax) {
      const revision = revisions.get("tax");
      await copyToClipboard(copyTexts.tax, byId("copyTaxBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("tax")) await runTax(true);
    }
  });
  copyStepsTaxBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.tax, copyStepsTaxBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 8. TIP & BILL SPLIT (percent.tip)
  // =========================================================================
  const tipBill = byId("tipBill");
  const tipPercent = byId("tipPercent");
  const tipPeople = byId("tipPeople");
  tipPeople.value = formatResult(tipPeople.value);
  const tipResult = byId("tipResult");
  const tipTrace = byId("tipTrace");
  const tipLiveResult = byId("tipLiveResult");
  const copyStepsTipBtn = byId("copyStepsTipBtn");

  async function runTip(record = false, save = true) {
    const current = beginRun("tip", copyStepsTipBtn);
    const bill = parseNum(tipBill);
    const pct = parseNum(tipPercent);
    const people = parseNum(tipPeople);
    const bTxt = fmtIn(tipBill.value, t("percent.tip.bill"));
    const tTxt = fmtIn(tipPercent.value, t("pct.tip"));
    const pTxt = fmtIn(tipPeople.value, t("percent.tip.people"));
    const lines = [
      t("pct.tip") + " = " + bTxt + " × (" + tTxt + " / 100)",
      t("pct.total") + " = " + bTxt + " + " + t("pct.tip"),
      t("pct.each") + " = " + t("pct.total") + " / " + pTxt,
    ];
    if (!validateNumericFields([[tipBill, bill], [tipPercent, pct], [tipPeople, people]])) {
      renderErrorResult(tipResult, invalidNumericMessage([tipBill, tipPercent, tipPeople]));
      renderSingleLiveResult(tipLiveResult, "—");
      return;
    }
    if (bill === null || pct === null || people === null) {
      renderAmount(tipResult, null);
      renderTraceList(
        tipTrace,
        bill === null && pct === null ? [t("percent.tip.hint")] : lines,
        bill === null && pct === null
      );
      renderSingleLiveResult(tipLiveResult, "—");
      return;
    }
    const request = { bill, tipPercent: pct, people };
    const resp = await engineCall("percent.tip", request);
    if (!current()) return;
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const field = resp.error?.field;
      const targetInp = field === "bill" ? tipBill : field === "tipPercent" ? tipPercent : tipPeople;
      setFieldError(targetInp, msg);
      renderErrorResult(tipResult, msg);
      renderTraceList(tipTrace, lines);
      renderSingleLiveResult(tipLiveResult, "—");
      return;
    }
    const r = resp.result;
    const groups = r.paymentGroups?.map(g => [formatResult(g.people), formatResult(g.amount)]);
    const fields = [
      [groups ? "pct.averageShare" : "pct.each", r.perPersonText, r.perPersonExact],
      ["pct.total", r.totalText, r.totalExact],
      ["pct.tip", r.tipText, r.tipExact],
    ];
    const summary = paintBreakdown(tipResult, tipLiveResult, fields, groups);
    renderTraceList(tipTrace, lines);
    copyTexts.tip = summary;
    handoffValues.tip = r.perPersonExact;
    stepTexts.tip = lines.join("\n") + "\n→ " + summary;
    if (copyStepsTipBtn) copyStepsTipBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "tip",
      expression: "(" + request.bill + " × (1 + " + request.tipPercent + "%)) ÷ " + request.people,
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: { ...request, numberFormat: "canonical" },
    };
    if (record) {
      cancelAutoSave("percent:tip");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (save) {
      scheduleAutoSave("percent:tip", payload);
    }
  }

  tipBill.addEventListener("input", () => runTip(false));
  tipPercent.addEventListener("input", () => runTip(false));
  tipPeople.addEventListener("input", () => runTip(false));
  bindSwap("swapTipBtn", "tipBill", "tipPercent", runTip);

  document.querySelectorAll("#card-tip .preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      tipPercent.value = formatResult(btn.dataset.tip || "15");
      runTip(false);
    });
  });

  byId("calcTipBtn").addEventListener("click", () => runTip(true));
  byId("resetTipBtn").addEventListener("click", () => {
    cancelAutoSave("percent:tip");
    clearCardFieldErrors(byId("card-tip"));
    tipBill.value = "";
    tipPercent.value = "";
    tipPeople.value = formatResult("1");
    runTip(false);
  });
  byId("copyTipBtn").addEventListener("click", async () => {
    if (!copyTexts.tip) await runTip(false);
    if (copyTexts.tip) {
      const revision = revisions.get("tip");
      await copyToClipboard(copyTexts.tip, byId("copyTipBtn"), t("action.copy"), t("action.copied"));
      if (revision === revisions.get("tip")) await runTip(true);
    }
  });
  copyStepsTipBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.tip, copyStepsTipBtn, t("action.copySteps"), t("action.copied"))
  );

  // Enter key submits active percentage card
  const enterMap = [
    ["card-change", () => runChange(true)],
    ["card-percent", () => runPercent(true)],
    ["card-what", () => runWhat(true)],
    ["card-discount", () => runDiscount(true)],
    ["card-base", () => runBase(true)],
    ["card-markup", () => runMarkup(true)],
    ["card-tax", () => runTax(true)],
    ["card-tip", () => runTip(true)],
  ];
  for (const [cardId, fn] of enterMap) {
    byId(cardId)?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && ev.target instanceof HTMLInputElement) {
        ev.preventDefault();
        fn();
      }
    });
  }

  function clearAll() {
    byId("resetChangeBtn").click();
    byId("resetPercentBtn").click();
    byId("resetWhatBtn").click();
    byId("resetDiscountBtn").click();
    byId("resetBaseBtn").click();
    byId("resetMarkupBtn").click();
    byId("resetTaxBtn").click();
    byId("resetTipBtn").click();
  }

  const PCT_MODES = ["change", "percent", "what", "discount", "base", "markup", "tax", "tip"];
  const setActiveMode = bindModeTabs(byId("pctModeStrip"), "pctMode");

  // Keep reading and tab order aligned, retaining all bound fields and buttons.
  const compact = window.matchMedia("(max-width: 640px)");
  const forms = PCT_MODES.map(id => {
    const card = byId("card-" + id);
    return {
      card,
      inputs: card.querySelector(".pct-input-stage"),
      quick: card.querySelector(".pct-quick-section"),
      handoff: card.querySelector(".pct-handoff-pills"),
      hero: card.querySelector(".pct-hero-well"),
      tax: card.querySelector(".pct-hero-badges .mode-toggle"),
    };
  });
  function arrangeForms() {
    const focus = document.activeElement;
    for (const { card, inputs, quick, handoff, hero, tax } of forms) {
      if (compact.matches) {
        card.prepend(inputs);
        if (tax) inputs.prepend(tax);
        if (quick) card.append(quick);
        card.append(handoff);
      } else {
        card.prepend(hero);
        if (tax) hero.querySelector(".pct-hero-badges").append(tax);
        if (quick) inputs.append(quick);
        hero.querySelector(".pct-hero-top").append(handoff);
      }
      if (card.contains(focus) && document.activeElement !== focus) focus.focus({ preventScroll: true });
    }
  }
  compact.addEventListener("change", arrangeForms);
  if (compact.matches) arrangeForms();

  // Quick % delta chips on Percentage Change & Discount presets
  document.querySelectorAll("#card-change [data-pct-delta]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!changeOrig.value.trim()) changeOrig.value = formatResult("100");
      const base = parseNum(changeOrig);
      if (typeof base !== "string") return runChange(false);
      const current = beginRun("change", copyStepsChangeBtn);
      const response = await engineCall("percent.what", {
        percent: String(100 + Number(btn.dataset.pctDelta)),
        number: base,
      });
      if (!current()) return;
      if (response.ok !== "true") {
        const message = percentErrorMessage(response.error);
        setFieldError(changeOrig, message);
        renderErrorResult(changeResult, message);
        updateChangeRatioBar();
        renderSingleLiveResult(changeLiveResult, "—");
        return;
      }
      changeNew.value = formatLocaleScalarInput(response.result.valueExact);
      runChange(true);
    });
  });

  document.querySelectorAll("#card-discount [data-discount-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      discountPercent.value = formatResult(btn.dataset.discountPreset || "");
      if (!discountPrice.value.trim()) discountPrice.value = formatResult("100");
      runDiscount(true);
    });
  });

  document.querySelectorAll("#card-tax [data-tax-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      taxRate.value = formatResult(btn.dataset.taxPreset || "");
      if (!taxAmount.value.trim()) taxAmount.value = formatResult("100");
      runTax(true);
    });
  });

  document.querySelectorAll("#tool-percent [data-pct-handoff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const src = btn.dataset.pctSource;
      const value = handoffValues[src];
      if (!copyTexts[src] || !value) return;
      if (btn.dataset.pctHandoff === "standard") handoffToStandard?.(value);
      else if (btn.dataset.pctHandoff === "scientific") handoffToScientific?.(value);
    });
  });

  async function restoreEntry(entry) {
    const inp = entry.inputs || {};
    // Legacy expressions use ASCII numbers in operand order. Tip includes
    // a constant factor of 1 between the bill and the percentage.
    const operands = String(entry.expression || "").match(/[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) || [];
    if (entry.calculator === "tip") operands.splice(1, 1);
    if (entry.calculator && PCT_MODES.includes(entry.calculator)) {
      setActiveMode(entry.calculator);
    }
    if (entry.calculator === "change") {
      restoreScalar(changeOrig, inp.originalValue, inp.numberFormat, operands[0]);
      restoreScalar(changeNew, inp.newValue, inp.numberFormat, operands[1]);
      await runChange(false);
      return "card-change";
    }
    if (entry.calculator === "percent") {
      restoreScalar(isWhatX, inp.part, inp.numberFormat, operands[0]);
      restoreScalar(isWhatY, inp.total, inp.numberFormat, operands[1]);
      await runPercent(false);
      return "card-percent";
    }
    if (entry.calculator === "what") {
      restoreScalar(whatX, inp.percent, inp.numberFormat, operands[0]);
      restoreScalar(whatY, inp.number, inp.numberFormat, operands[1]);
      await runWhat(false);
      return "card-what";
    }
    if (entry.calculator === "discount") {
      restoreScalar(discountPrice, inp.price, inp.numberFormat, operands[0]);
      restoreScalar(discountPercent, inp.discountPercent, inp.numberFormat, operands[1]);
      await runDiscount(false);
      return "card-discount";
    }
    if (entry.calculator === "base") {
      restoreScalar(baseX, inp.value, inp.numberFormat, operands[0]);
      restoreScalar(baseY, inp.percent, inp.numberFormat, operands[1]);
      await runBase(false);
      return "card-base";
    }
    if (entry.calculator === "markup") {
      restoreScalar(markupCost, inp.cost, inp.numberFormat, operands[0]);
      restoreScalar(markupPrice, inp.sellingPrice, inp.numberFormat, operands[1]);
      await runMarkup(false);
      return "card-markup";
    }
    if (entry.calculator === "tax") {
      restoreScalar(taxAmount, inp.amount, inp.numberFormat, operands[0]);
      restoreScalar(taxRate, inp.ratePercent, inp.numberFormat, operands[1]);
      setTaxMode(inp.mode || "add");
      return "card-tax";
    }
    if (entry.calculator === "tip") {
      restoreScalar(tipBill, inp.bill, inp.numberFormat, operands[0]);
      restoreScalar(tipPercent, inp.tipPercent, inp.numberFormat, operands[1]);
      restoreScalar(tipPeople, inp.people ?? "1", inp.numberFormat, operands[2]);
      await runTip(false);
      return "card-tip";
    }
    return null;
  }

  async function acceptHandoffValue(rawVal) {
    const clean = String(rawVal ?? "").trim();
    if (!clean) return;
    setActiveMode("change");
    blockedDrafts.delete(changeOrig);
    changeOrig.value = formatLocaleScalarInput(clean);
    if (!changeNew.value) changeNew.value = "";
    await runChange(false);
    changeNew.focus();
  }

  setActiveMode("change");

  return {
    setActiveMode,
    onLocaleChanged() {
      translatePresets();
      if (fieldLocale !== getCurrentLocale() || fieldDigits !== getDigitsMode()) {
        for (const field of numberFields) relocalizeField(field, fieldLocale);
        fieldLocale = getCurrentLocale();
        fieldDigits = getDigitsMode();
      }
      taxAmountLabel.textContent = t(taxMode === "add" ? "percent.tax.amountAdd" : "percent.tax.amountExtract");
      for (const run of [runChange, runPercent, runWhat, runDiscount, runBase, runMarkup, runTax, runTip]) {
        run(false, false);
      }
    },
    clearAll,
    restoreEntry,
    acceptHandoffValue,
  };
}

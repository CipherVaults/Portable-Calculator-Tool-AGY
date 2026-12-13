/* Portable Calculator Tool — Percentage Tool (All 8 M1 Percentage Cards + M3 Upgrades)
 * M3 Upgrades:
 * - Field-level inline errors (aria-describedby, preserving typed value)
 * - Compact ± sign toggle on signed numeric inputs
 * - Coalesced ~800ms auto-save hook + ref-anchored Show Working traceLines
 */

import { engineCall } from "../engine.js";
import {
  byId,
  clearCardFieldErrors,
  clearFieldError,
  copyToClipboard,
  renderErrorResult,
  renderInlineResult,
  renderSingleLiveResult,
  renderTraceList,
  setFieldError,
  toggleInputSign,
} from "../dom.js";
import { getCurrentLocale, localizeDigits, t } from "../i18n.js";
import { formatLocaleScalarInput, parseLocalizedFiniteNumber } from "../locale-number.js";

const percentFieldErrors = new WeakMap();
const percentFieldCanon = new WeakMap();

function parseNum(raw, inputEl = null) {
  const parsed = parseLocalizedFiniteNumber(raw, getCurrentLocale());
  if (parsed.empty) {
    if (inputEl) {
      percentFieldErrors.delete(inputEl);
      percentFieldCanon.delete(inputEl);
    }
    return null;
  }
  if (!parsed.ok) {
    if (inputEl) {
      percentFieldErrors.set(inputEl, parsed.messageKey || "error.invalidNumber");
      percentFieldCanon.delete(inputEl);
    }
    return NaN;
  }
  if (inputEl) {
    percentFieldErrors.delete(inputEl);
    percentFieldCanon.set(inputEl, parsed.canonical);
  }
  return parsed.number;
}

function canonOf(inputEl, fallbackNum) {
  return (inputEl && percentFieldCanon.get(inputEl)) || String(fallbackNum);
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

  // Bind all ± sign toggle buttons inside Percentage view
  document.querySelectorAll("#tool-percent .sign-toggle-btn[data-sign-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = byId(btn.dataset.signTarget);
      toggleInputSign(inp);
    });
  });

  function paintBreakdown(result, liveResult, fields) {
    const rows = fields.map(([label, value]) => t(label) + ": " + localizeDigits(value));
    renderInlineResult(result, rows[0], [rows.slice(1).join(" · ")]);
    renderSingleLiveResult(liveResult, rows.join(" · "));
    return rows.join("\n");
  }

  function bindSwap(btnId, aId, bId, runFn) {
    byId(btnId).addEventListener("click", () => {
      const a = byId(aId);
      const b = byId(bId);
      const tmp = a.value;
      a.value = b.value;
      b.value = tmp;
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

  let changeRevision = 0;
  function updateChangeRatioBar(origVal, newVal, pct, delta = null) {
    if (!changeRatioBar) return;
    if (!Number.isFinite(pct) || delta === null) {
      changeRatioBar.dataset.ratioStep = "0";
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
    const step = Math.max(1, Math.min(10, Math.round(Math.abs(pct) / 10)));
    changeRatioBar.dataset.ratioStep = pct === 0 ? "0" : String(step);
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

  function beginChange() {
    copyTexts.change = stepTexts.change = "";
    if (copyStepsChangeBtn) copyStepsChangeBtn.disabled = true;
    return ++changeRevision;
  }

  async function runChange(record = false, save = true) {
    const revision = beginChange();
    const a = parseNum(changeOrig.value, changeOrig);
    const b = parseNum(changeNew.value, changeNew);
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
      renderInlineResult(changeResult, null);
      updateChangeRatioBar();
      renderTraceList(
        changeTrace,
        [a === null && b === null ? t("percent.change.hint") : exprLine],
        a === null && b === null
      );
      renderSingleLiveResult(changeLiveResult, "—");
      return;
    }
    const aCanon = canonOf(changeOrig, a);
    const bCanon = canonOf(changeNew, b);
    // Subtract in an isolated decimal reducer. Never round through a JS
    // number or share state with the user's Standard calculator.
    const [resp, difference] = await Promise.all([
      engineCall("percent.change", { originalValue: aCanon, newValue: bCanon }),
      engineCall("calc.standard.press", {
        state: { accumulator: bCanon, pendingOp: "sub", entry: aCanon }, key: "equals",
      }),
    ]);
    if (revision !== changeRevision) return;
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
    const key = r.value > 0 ? "percent.change.increase" : r.value < 0 ? "percent.change.decrease" : "percent.change.unchanged";
    const localized = text => {
      const magnitude = text.split("%", 1)[0];
      // The two-place label can round a genuine change down to zero.
      const value = magnitude === "0.00" && r.value !== 0 ? "<" + formatLocaleScalarInput("0.01")
        : formatLocaleScalarInput(magnitude);
      return t(key, { value });
    };
    renderInlineResult(changeResult, localized(r.label));
    const delta = difference.ok === "true" && !difference.result.error ? difference.result.display : null;
    updateChangeRatioBar(aCanon, bCanon, r.value, delta);
    renderTraceList(changeTrace, [exprLine]);
    renderSingleLiveResult(changeLiveResult, localized(r.liveResult));
    copyTexts.change = localized(r.label);
    handoffValues.change = r.valueExact || String(r.value);
    stepTexts.change = exprLine + "\n→ " + localized(r.liveResult);
    if (copyStepsChangeBtn) copyStepsChangeBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "change",
      expression: aCanon + " → " + bCanon,
      result: localized(r.label),
      ref: { traceLines: [exprLine, "→ " + localized(r.liveResult)] },
      inputs: { originalValue: changeOrig.value.trim(), newValue: changeNew.value.trim() },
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
      const revision = changeRevision;
      await copyToClipboard(copyTexts.change, byId("copyChangeBtn"), t("action.copy"), t("action.copied"));
      if (revision === changeRevision) await runChange(true);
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
  const percentTrace = byId("percentTrace");
  const percentLiveResult = byId("percentLiveResult");
  const copyStepsPercentBtn = byId("copyStepsPercentBtn");

  async function runPercent(record = false, save = true) {
    const x = parseNum(isWhatX.value, isWhatX);
    const y = parseNum(isWhatY.value, isWhatY);
    const exprLine = "(" + fmtIn(isWhatX.value, "X") + " / " + fmtIn(isWhatY.value, "Y") + ") × 100";
    if (!validateNumericFields([[isWhatX, x], [isWhatY, y]])) {
      renderErrorResult(percentResult, invalidNumericMessage([isWhatX, isWhatY]));
      renderSingleLiveResult(percentLiveResult, "—");
      copyTexts.percent = "";
      stepTexts.percent = "";
      if (copyStepsPercentBtn) copyStepsPercentBtn.disabled = true;
      return;
    }
    if (x === null || y === null) {
      renderInlineResult(percentResult, null);
      renderTraceList(
        percentTrace,
        [x === null && y === null ? t("percent.percent.hint") : exprLine],
        x === null && y === null
      );
      renderSingleLiveResult(percentLiveResult, "—");
      copyTexts.percent = "";
      stepTexts.percent = "";
      if (copyStepsPercentBtn) copyStepsPercentBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.percent", { part: canonOf(isWhatX, x), total: canonOf(isWhatY, y) });
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "part" ? isWhatX : isWhatY;
      setFieldError(targetInp, msg);
      renderErrorResult(percentResult, msg);
      renderTraceList(percentTrace, [exprLine]);
      renderSingleLiveResult(percentLiveResult, "—");
      copyTexts.percent = "";
      stepTexts.percent = "";
      if (copyStepsPercentBtn) copyStepsPercentBtn.disabled = true;
      return;
    }
    const r = resp.result;
    // Preserve the usual two-place layout when it already represents the result.
    // A rounded label would otherwise lose digits on screen, in history and on handoff.
    const label = Number.isFinite(r.value) && Number.parseFloat(r.label) !== r.value
      ? r.value + "%"
      : r.label;
    renderInlineResult(percentResult, label);
    renderTraceList(percentTrace, [exprLine]);
    renderSingleLiveResult(percentLiveResult, label);
    copyTexts.percent = label;
    stepTexts.percent = exprLine + "\n-> " + label;
    if (copyStepsPercentBtn) copyStepsPercentBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "percent",
      expression: x + " ÷ " + y + " × 100",
      result: label,
      ref: { traceLines: [exprLine, "→ " + label] },
      inputs: { part: isWhatX.value.trim(), total: isWhatY.value.trim() },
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
      await copyToClipboard(copyTexts.percent, byId("copyPercentBtn"), t("action.copy"), t("action.copied"));
      await runPercent(true);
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
    const p = parseNum(whatX.value, whatX);
    const n = parseNum(whatY.value, whatY);
    const exprLine = "(" + fmtIn(whatX.value, "X") + " / 100) × " + fmtIn(whatY.value, "Y");
    if (!validateNumericFields([[whatX, p], [whatY, n]])) {
      renderErrorResult(whatResult, invalidNumericMessage([whatX, whatY]));
      renderSingleLiveResult(whatLiveResult, "—");
      copyTexts.what = "";
      stepTexts.what = "";
      if (copyStepsWhatBtn) copyStepsWhatBtn.disabled = true;
      return;
    }
    if (p === null || n === null) {
      renderInlineResult(whatResult, null);
      renderTraceList(
        whatTrace,
        [p === null && n === null ? t("percent.what.hint") : exprLine],
        p === null && n === null
      );
      renderSingleLiveResult(whatLiveResult, "—");
      copyTexts.what = "";
      stepTexts.what = "";
      if (copyStepsWhatBtn) copyStepsWhatBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.what", { percent: canonOf(whatX, p), number: canonOf(whatY, n) });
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
    renderInlineResult(whatResult, r.label);
    renderTraceList(whatTrace, [exprLine]);
    renderSingleLiveResult(whatLiveResult, r.liveResult);
    copyTexts.what = r.label;
    stepTexts.what = exprLine + "\n-> " + r.liveResult;
    if (copyStepsWhatBtn) copyStepsWhatBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "what",
      expression: p + "% × " + n,
      result: r.label,
      ref: { traceLines: [exprLine, "→ " + r.liveResult] },
      inputs: { percent: whatX.value.trim(), number: whatY.value.trim() },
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
      await copyToClipboard(copyTexts.what, byId("copyWhatBtn"), t("action.copy"), t("action.copied"));
      await runWhat(true);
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
    const price = parseNum(discountPrice.value, discountPrice);
    const pct = parseNum(discountPercent.value, discountPercent);
    const pTxt = fmtIn(discountPrice.value, t("percent.discount.price"));
    const dTxt = fmtIn(discountPercent.value, t("percent.discount.percent"));
    const lines = [
      t("pct.final") + " = " + pTxt + " × (1 − " + dTxt + " / 100)",
      t("pct.saved") + " = " + pTxt + " × (" + dTxt + " / 100)",
    ];
    if (!validateNumericFields([[discountPrice, price], [discountPercent, pct]])) {
      renderErrorResult(discountResult, invalidNumericMessage([discountPrice, discountPercent]));
      renderSingleLiveResult(discountLiveResult, "—");
      copyTexts.discount = "";
      stepTexts.discount = "";
      if (copyStepsDiscountBtn) copyStepsDiscountBtn.disabled = true;
      return;
    }
    if (price === null || pct === null) {
      renderInlineResult(discountResult, null);
      renderTraceList(
        discountTrace,
        price === null && pct === null ? [t("percent.discount.hint")] : lines,
        price === null && pct === null
      );
      renderSingleLiveResult(discountLiveResult, "—");
      copyTexts.discount = "";
      stepTexts.discount = "";
      if (copyStepsDiscountBtn) copyStepsDiscountBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.discount", { price: canonOf(discountPrice, price), discountPercent: canonOf(discountPercent, pct) });
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "discountPercent" ? discountPercent : discountPrice;
      setFieldError(targetInp, msg);
      renderErrorResult(discountResult, msg);
      renderSingleLiveResult(discountLiveResult, "—");
      copyTexts.discount = "";
      stepTexts.discount = "";
      if (copyStepsDiscountBtn) copyStepsDiscountBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const fields = [["pct.final", r.finalText], ["pct.saved", r.savedText]];
    const summary = paintBreakdown(discountResult, discountLiveResult, fields);
    renderTraceList(discountTrace, lines);
    copyTexts.discount = summary;
    handoffValues.discount = r.finalText;
    stepTexts.discount = lines.join("\n") + "\n→ " + summary;
    if (copyStepsDiscountBtn) copyStepsDiscountBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "discount",
      expression: price + " − " + pct + "%",
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: { price: discountPrice.value.trim(), discountPercent: discountPercent.value.trim() },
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
      await copyToClipboard(copyTexts.discount, byId("copyDiscountBtn"), t("action.copy"), t("action.copied"));
      await runDiscount(true);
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
    const val = parseNum(baseX.value, baseX);
    const pct = parseNum(baseY.value, baseY);
    const exprLine = fmtIn(baseX.value, "X") + " / (" + fmtIn(baseY.value, "Y") + " / 100)";
    if (!validateNumericFields([[baseX, val], [baseY, pct]])) {
      renderErrorResult(baseResult, invalidNumericMessage([baseX, baseY]));
      renderSingleLiveResult(baseLiveResult, "—");
      copyTexts.base = "";
      stepTexts.base = "";
      if (copyStepsBaseBtn) copyStepsBaseBtn.disabled = true;
      return;
    }
    if (val === null || pct === null) {
      renderInlineResult(baseResult, null);
      renderTraceList(
        baseTrace,
        [val === null && pct === null ? t("percent.base.hint") : exprLine],
        val === null && pct === null
      );
      renderSingleLiveResult(baseLiveResult, "—");
      copyTexts.base = "";
      stepTexts.base = "";
      if (copyStepsBaseBtn) copyStepsBaseBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.base", { value: canonOf(baseX, val), percent: canonOf(baseY, pct) });
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "value" ? baseX : baseY;
      setFieldError(targetInp, msg);
      renderErrorResult(baseResult, msg);
      renderTraceList(baseTrace, [exprLine]);
      renderSingleLiveResult(baseLiveResult, "—");
      copyTexts.base = "";
      stepTexts.base = "";
      if (copyStepsBaseBtn) copyStepsBaseBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(baseResult, r.label);
    renderTraceList(baseTrace, [exprLine]);
    renderSingleLiveResult(baseLiveResult, r.liveResult);
    copyTexts.base = r.label;
    stepTexts.base = exprLine + "\n-> " + r.liveResult;
    if (copyStepsBaseBtn) copyStepsBaseBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "base",
      expression: val + " ÷ (" + pct + " / 100)",
      result: r.label,
      ref: { traceLines: [exprLine, "→ " + r.liveResult] },
      inputs: { value: baseX.value.trim(), percent: baseY.value.trim() },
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
      await copyToClipboard(copyTexts.base, byId("copyBaseBtn"), t("action.copy"), t("action.copied"));
      await runBase(true);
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
    const cost = parseNum(markupCost.value, markupCost);
    const price = parseNum(markupPrice.value, markupPrice);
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
      copyTexts.markup = "";
      stepTexts.markup = "";
      if (copyStepsMarkupBtn) copyStepsMarkupBtn.disabled = true;
      return;
    }
    if (cost === null || price === null) {
      renderInlineResult(markupResult, null);
      renderTraceList(
        markupTrace,
        cost === null && price === null ? [t("percent.markup.hint")] : lines,
        cost === null && price === null
      );
      renderSingleLiveResult(markupLiveResult, "—");
      copyTexts.markup = "";
      stepTexts.markup = "";
      if (copyStepsMarkupBtn) copyStepsMarkupBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.markup", { cost: canonOf(markupCost, cost), sellingPrice: canonOf(markupPrice, price) });
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "sellingPrice" ? markupPrice : markupCost;
      setFieldError(targetInp, msg);
      renderErrorResult(markupResult, msg);
      renderTraceList(markupTrace, lines);
      renderSingleLiveResult(markupLiveResult, "—");
      copyTexts.markup = "";
      stepTexts.markup = "";
      if (copyStepsMarkupBtn) copyStepsMarkupBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const fields = [["pct.profit", r.profitText], ["pct.markup", r.markupText], ["pct.margin", r.marginText]];
    const summary = paintBreakdown(markupResult, markupLiveResult, fields);
    renderTraceList(markupTrace, lines);
    copyTexts.markup = summary;
    handoffValues.markup = r.profitText;
    stepTexts.markup = lines.join("\n") + "\n→ " + summary;
    if (copyStepsMarkupBtn) copyStepsMarkupBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "markup",
      expression: t("percent.markup.cost") + " " + cost + " · " + t("percent.markup.selling") + " " + price,
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: { cost: markupCost.value.trim(), sellingPrice: markupPrice.value.trim() },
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
      await copyToClipboard(copyTexts.markup, byId("copyMarkupBtn"), t("action.copy"), t("action.copied"));
      await runMarkup(true);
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
    const amount = parseNum(taxAmount.value, taxAmount);
    const rate = parseNum(taxRate.value, taxRate);
    const aTxt = fmtIn(taxAmount.value, t(taxMode === "add" ? "pct.net" : "pct.total"));
    const rTxt = fmtIn(taxRate.value, t("percent.tax.rate"));
    const lines =
      taxMode === "add"
        ? [t("pct.tax") + " = " + aTxt + " × (" + rTxt + " / 100)", t("pct.total") + " = " + aTxt + " + " + t("pct.tax")]
        : [t("pct.net") + " = " + aTxt + " / (1 + " + rTxt + " / 100)", t("pct.tax") + " = " + aTxt + " − " + t("pct.net")];
    if (!validateNumericFields([[taxAmount, amount], [taxRate, rate]])) {
      renderErrorResult(taxResult, invalidNumericMessage([taxAmount, taxRate]));
      renderSingleLiveResult(taxLiveResult, "—");
      copyTexts.tax = "";
      stepTexts.tax = "";
      if (copyStepsTaxBtn) copyStepsTaxBtn.disabled = true;
      return;
    }
    if (amount === null || rate === null) {
      renderInlineResult(taxResult, null);
      renderTraceList(
        taxTrace,
        amount === null && rate === null
          ? [taxMode === "add" ? t("percent.tax.hintAdd") : t("percent.tax.hintExtract")]
          : lines,
        amount === null && rate === null
      );
      renderSingleLiveResult(taxLiveResult, "—");
      copyTexts.tax = "";
      stepTexts.tax = "";
      if (copyStepsTaxBtn) copyStepsTaxBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.tax", { amount: canonOf(taxAmount, amount), ratePercent: canonOf(taxRate, rate), mode: taxMode });
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const targetInp = resp.error?.field === "amount" ? taxAmount : taxRate;
      setFieldError(targetInp, msg);
      renderErrorResult(taxResult, msg);
      renderTraceList(taxTrace, lines);
      renderSingleLiveResult(taxLiveResult, "—");
      copyTexts.tax = "";
      stepTexts.tax = "";
      if (copyStepsTaxBtn) copyStepsTaxBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const fields = taxMode === "add"
      ? [["pct.total", r.totalText], ["pct.tax", r.taxText], ["pct.net", r.netText]]
      : [["pct.net", r.netText], ["pct.tax", r.taxText], ["pct.total", r.totalText]];
    const summary = paintBreakdown(taxResult, taxLiveResult, fields);
    renderTraceList(taxTrace, lines);
    copyTexts.tax = summary;
    handoffValues.tax = taxMode === "add" ? r.totalText : r.netText;
    stepTexts.tax = lines.join("\n") + "\n→ " + summary;
    if (copyStepsTaxBtn) copyStepsTaxBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "tax",
      expression: t(taxMode === "add" ? "percent.tax.modeAdd" : "percent.tax.modeExtract") + " " + amount + " @ " + rate + "%",
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: { amount: taxAmount.value.trim(), ratePercent: taxRate.value.trim(), mode: taxMode },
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
      await copyToClipboard(copyTexts.tax, byId("copyTaxBtn"), t("action.copy"), t("action.copied"));
      await runTax(true);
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
  const tipResult = byId("tipResult");
  const tipTrace = byId("tipTrace");
  const tipLiveResult = byId("tipLiveResult");
  const copyStepsTipBtn = byId("copyStepsTipBtn");

  async function runTip(record = false, save = true) {
    const bill = parseNum(tipBill.value, tipBill);
    const pct = parseNum(tipPercent.value, tipPercent);
    const people = parseNum(tipPeople.value, tipPeople);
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
      copyTexts.tip = "";
      stepTexts.tip = "";
      if (copyStepsTipBtn) copyStepsTipBtn.disabled = true;
      return;
    }
    if (bill === null || pct === null || people === null) {
      renderInlineResult(tipResult, null);
      renderTraceList(
        tipTrace,
        bill === null && pct === null ? [t("percent.tip.hint")] : lines,
        bill === null && pct === null
      );
      renderSingleLiveResult(tipLiveResult, "—");
      copyTexts.tip = "";
      stepTexts.tip = "";
      if (copyStepsTipBtn) copyStepsTipBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.tip", { bill: canonOf(tipBill, bill), tipPercent: canonOf(tipPercent, pct), people });
    if (resp.ok !== "true") {
      const msg = percentErrorMessage(resp.error);
      const field = resp.error?.field;
      const targetInp = field === "bill" ? tipBill : field === "tipPercent" ? tipPercent : tipPeople;
      setFieldError(targetInp, msg);
      renderErrorResult(tipResult, msg);
      renderTraceList(tipTrace, lines);
      renderSingleLiveResult(tipLiveResult, "—");
      copyTexts.tip = "";
      stepTexts.tip = "";
      if (copyStepsTipBtn) copyStepsTipBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const fields = [["pct.each", r.perPersonText], ["pct.total", r.totalText], ["pct.tip", r.tipText]];
    const summary = paintBreakdown(tipResult, tipLiveResult, fields);
    renderTraceList(tipTrace, lines);
    copyTexts.tip = summary;
    handoffValues.tip = r.perPersonText;
    stepTexts.tip = lines.join("\n") + "\n→ " + summary;
    if (copyStepsTipBtn) copyStepsTipBtn.disabled = false;

    const payload = {
      tool: "percent",
      calculator: "tip",
      expression: "(" + bill + " × (1 + " + pct + "%)) ÷ " + people,
      result: summary,
      ref: { traceLines: [...lines, "→ " + summary] },
      inputs: {
        bill: tipBill.value.trim(),
        tipPercent: tipPercent.value.trim(),
        people: tipPeople.value.trim(),
      },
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
      tipPercent.value = btn.dataset.tip || "15";
      runTip(false);
    });
  });

  byId("calcTipBtn").addEventListener("click", () => runTip(true));
  byId("resetTipBtn").addEventListener("click", () => {
    cancelAutoSave("percent:tip");
    clearCardFieldErrors(byId("card-tip"));
    tipBill.value = "";
    tipPercent.value = "";
    tipPeople.value = "1";
    runTip(false);
  });
  byId("copyTipBtn").addEventListener("click", async () => {
    if (!copyTexts.tip) await runTip(false);
    if (copyTexts.tip) {
      await copyToClipboard(copyTexts.tip, byId("copyTipBtn"), t("action.copy"), t("action.copied"));
      await runTip(true);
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

  // PCT Mode Switcher (Zero-Scroll 8-mode pill strip)
  const PCT_MODES = ["change", "percent", "what", "discount", "base", "markup", "tax", "tip"];
  function setActiveMode(nextMode) {
    const mode = PCT_MODES.includes(nextMode) ? nextMode : "change";
    byId("phonePctMode").value = mode;
    document.querySelectorAll("#pctModeStrip [data-pct-mode]").forEach((btn) => {
      const active = btn.dataset.pctMode === mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("#tool-percent .calc-section[data-calc]").forEach((card) => {
      card.classList.toggle("is-active-mode", card.dataset.calc === mode);
    });
  }

  const phoneMode = byId("phonePctMode");
  document.querySelectorAll("#pctModeStrip [data-pct-mode]").forEach((btn) => {
    const caption = btn.querySelector("[data-i18n]");
    const option = new Option(caption.textContent, btn.dataset.pctMode);
    option.dataset.i18n = caption.dataset.i18n;
    phoneMode.add(option);
    btn.addEventListener("click", () => setActiveMode(btn.dataset.pctMode));
  });
  phoneMode.addEventListener("change", () => setActiveMode(phoneMode.value));

  // Keep reading and tab order aligned, retaining all bound fields and buttons.
  const changeCard = byId("card-change");
  const inputs = changeCard.querySelector(".pct-input-stage");
  const quick = changeCard.querySelector(".pct-quick-section");
  const handoff = changeCard.querySelector(".pct-handoff-pills");
  const hero = changeCard.querySelector(".pct-hero-well");
  const compact = window.matchMedia("(max-width: 640px)");
  function fitChange() {
    const focus = document.activeElement;
    if (compact.matches) {
      changeCard.prepend(inputs);
      changeCard.append(quick, handoff);
    } else {
      changeCard.prepend(hero);
      inputs.append(quick);
      hero.querySelector(".pct-hero-top").append(handoff);
    }
    if (changeCard.contains(focus) && document.activeElement !== focus) focus.focus({preventScroll:true});
  }
  compact.addEventListener("change", fitChange);
  fitChange();

  // Quick % delta chips on Percentage Change & Discount presets
  document.querySelectorAll("#card-change [data-pct-delta]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!changeOrig.value.trim()) changeOrig.value = "100";
      const base = parseNum(changeOrig.value, changeOrig);
      if (!Number.isFinite(base)) return runChange(false);
      const revision = beginChange();
      const response = await engineCall("percent.what", {
        percent: String(100 + Number(btn.dataset.pctDelta)),
        number: canonOf(changeOrig, base),
      });
      if (revision !== changeRevision) return;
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
      discountPercent.value = btn.dataset.discountPreset || "";
      if (!discountPrice.value.trim()) discountPrice.value = "100";
      runDiscount(true);
    });
  });

  document.querySelectorAll("#card-tax [data-tax-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      taxRate.value = btn.dataset.taxPreset || "";
      if (!taxAmount.value.trim()) taxAmount.value = "100";
      runTax(true);
    });
  });

  document.querySelectorAll("#tool-percent [data-pct-handoff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const src = btn.dataset.pctSource;
      if (!copyTexts[src]) return;
      const value = handoffValues[src] || copyTexts[src].replace(/%$/, "");
      if (btn.dataset.pctHandoff === "standard") handoffToStandard?.(value);
      else if (btn.dataset.pctHandoff === "scientific") handoffToScientific?.(value);
    });
  });

  async function restoreEntry(entry) {
    const inp = entry.inputs || {};
    if (entry.calculator && PCT_MODES.includes(entry.calculator)) {
      setActiveMode(entry.calculator);
    }
    if (entry.calculator === "change") {
      changeOrig.value = inp.originalValue ?? "";
      changeNew.value = inp.newValue ?? "";
      await runChange(false);
      return "card-change";
    }
    if (entry.calculator === "percent") {
      isWhatX.value = inp.part ?? "";
      isWhatY.value = inp.total ?? "";
      await runPercent(false);
      return "card-percent";
    }
    if (entry.calculator === "what") {
      whatX.value = inp.percent ?? "";
      whatY.value = inp.number ?? "";
      await runWhat(false);
      return "card-what";
    }
    if (entry.calculator === "discount") {
      discountPrice.value = inp.price ?? "";
      discountPercent.value = inp.discountPercent ?? "";
      await runDiscount(false);
      return "card-discount";
    }
    if (entry.calculator === "base") {
      baseX.value = inp.value ?? "";
      baseY.value = inp.percent ?? "";
      await runBase(false);
      return "card-base";
    }
    if (entry.calculator === "markup") {
      markupCost.value = inp.cost ?? "";
      markupPrice.value = inp.sellingPrice ?? "";
      await runMarkup(false);
      return "card-markup";
    }
    if (entry.calculator === "tax") {
      taxAmount.value = inp.amount ?? "";
      taxRate.value = inp.ratePercent ?? "";
      setTaxMode(inp.mode || "add");
      return "card-tax";
    }
    if (entry.calculator === "tip") {
      tipBill.value = inp.bill ?? "";
      tipPercent.value = inp.tipPercent ?? "";
      tipPeople.value = inp.people ?? "1";
      await runTip(false);
      return "card-tip";
    }
    return null;
  }

  async function acceptHandoffValue(rawVal) {
    const clean = String(rawVal ?? "").trim();
    if (!clean) return;
    setActiveMode("change");
    changeOrig.value = clean;
    if (!changeNew.value) changeNew.value = "";
    await runChange(false);
    changeNew.focus();
  }

  setActiveMode("change");

  return {
    setActiveMode,
    onLocaleChanged() {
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

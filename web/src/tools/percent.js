/* Portable Calculator Tool — Percentage Tool (All 8 M1 Percentage Cards)
 * 1. Percentage Change (percent.change)
 * 2. X Is What % of Y (percent.percent)
 * 3. X% of Y (percent.what)
 * 4. Discount (percent.discount)
 * 5. Reverse % / Find Original Value (percent.base)
 * 6. Markup & Profit Margin (percent.markup)
 * 7. Tax / VAT (percent.tax)
 * 8. Tip & Bill Split (percent.tip)
 */

import { engineCall } from "../engine.js";
import {
  byId,
  copyToClipboard,
  renderErrorResult,
  renderInlineResult,
  renderSingleLiveResult,
  renderTraceList,
} from "../dom.js";
import { t } from "../i18n.js";

function parseNum(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function fmtIn(raw, fallback) {
  const s = String(raw ?? "").trim();
  return s || fallback;
}

export function initPercentTool({ recordHistory }) {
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

  async function runChange(record = false) {
    const a = parseNum(changeOrig.value);
    const b = parseNum(changeNew.value);
    const exprLine =
      "((" + fmtIn(changeNew.value, "new") + " − " + fmtIn(changeOrig.value, "original") + ") / " + fmtIn(changeOrig.value, "original") + ") × 100";
    if (a === null || b === null) {
      renderInlineResult(changeResult, null);
      renderTraceList(changeTrace, [a === null && b === null ? t("percent.change.hint") : exprLine], a === null && b === null);
      renderSingleLiveResult(changeLiveResult, "—");
      copyTexts.change = "";
      stepTexts.change = "";
      copyStepsChangeBtn.disabled = true;
      return;
    }
    if (Number.isNaN(a) || Number.isNaN(b)) {
      renderErrorResult(changeResult, "Enter valid numbers.");
      renderSingleLiveResult(changeLiveResult, "—");
      copyStepsChangeBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.change", { originalValue: a, newValue: b });
    if (resp.ok !== "true") {
      renderErrorResult(changeResult, resp.error?.message || "Invalid input.");
      renderTraceList(changeTrace, [exprLine]);
      renderSingleLiveResult(changeLiveResult, "—");
      copyTexts.change = "";
      stepTexts.change = "";
      copyStepsChangeBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(changeResult, r.label);
    renderTraceList(changeTrace, [exprLine]);
    renderSingleLiveResult(changeLiveResult, r.liveResult);
    copyTexts.change = r.label;
    stepTexts.change = exprLine + "\n-> " + r.liveResult;
    copyStepsChangeBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "change",
        expression: a + " → " + b,
        result: r.label,
        inputs: { originalValue: changeOrig.value.trim(), newValue: changeNew.value.trim() },
      });
    }
  }

  changeOrig.addEventListener("input", () => runChange(false));
  changeNew.addEventListener("input", () => runChange(false));
  bindSwap("swapChangeBtn", "changeOrig", "changeNew", runChange);
  byId("calcChangeBtn").addEventListener("click", () => runChange(true));
  byId("resetChangeBtn").addEventListener("click", () => {
    changeOrig.value = "";
    changeNew.value = "";
    runChange(false);
  });
  byId("copyChangeBtn").addEventListener("click", async () => {
    if (!copyTexts.change) await runChange(false);
    if (copyTexts.change) {
      await copyToClipboard(copyTexts.change, byId("copyChangeBtn"), t("action.copy"), t("action.copied"));
      await runChange(true);
    }
  });
  copyStepsChangeBtn.addEventListener("click", () =>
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

  async function runPercent(record = false) {
    const x = parseNum(isWhatX.value);
    const y = parseNum(isWhatY.value);
    const exprLine = "(" + fmtIn(isWhatX.value, "X") + " / " + fmtIn(isWhatY.value, "Y") + ") × 100";
    if (x === null || y === null) {
      renderInlineResult(percentResult, null);
      renderTraceList(percentTrace, [x === null && y === null ? t("percent.percent.hint") : exprLine], x === null && y === null);
      renderSingleLiveResult(percentLiveResult, "—");
      copyTexts.percent = "";
      stepTexts.percent = "";
      copyStepsPercentBtn.disabled = true;
      return;
    }
    if (Number.isNaN(x) || Number.isNaN(y)) {
      renderErrorResult(percentResult, "Enter valid numbers.");
      renderSingleLiveResult(percentLiveResult, "—");
      copyStepsPercentBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.percent", { part: x, total: y });
    if (resp.ok !== "true") {
      renderErrorResult(percentResult, resp.error?.message || "Invalid input.");
      renderTraceList(percentTrace, [exprLine]);
      renderSingleLiveResult(percentLiveResult, "—");
      copyTexts.percent = "";
      stepTexts.percent = "";
      copyStepsPercentBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(percentResult, r.label);
    renderTraceList(percentTrace, [exprLine]);
    renderSingleLiveResult(percentLiveResult, r.liveResult);
    copyTexts.percent = r.label;
    stepTexts.percent = exprLine + "\n-> " + r.liveResult;
    copyStepsPercentBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "percent",
        expression: x + " of " + y,
        result: r.label,
        inputs: { part: isWhatX.value.trim(), total: isWhatY.value.trim() },
      });
    }
  }

  isWhatX.addEventListener("input", () => runPercent(false));
  isWhatY.addEventListener("input", () => runPercent(false));
  bindSwap("swapPercentBtn", "isWhatX", "isWhatY", runPercent);
  byId("calcPercentBtn").addEventListener("click", () => runPercent(true));
  byId("resetPercentBtn").addEventListener("click", () => {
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
  copyStepsPercentBtn.addEventListener("click", () =>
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

  async function runWhat(record = false) {
    const p = parseNum(whatX.value);
    const n = parseNum(whatY.value);
    const exprLine = "(" + fmtIn(whatX.value, "X") + " / 100) × " + fmtIn(whatY.value, "Y");
    if (p === null || n === null) {
      renderInlineResult(whatResult, null);
      renderTraceList(whatTrace, [p === null && n === null ? t("percent.what.hint") : exprLine], p === null && n === null);
      renderSingleLiveResult(whatLiveResult, "—");
      copyTexts.what = "";
      stepTexts.what = "";
      copyStepsWhatBtn.disabled = true;
      return;
    }
    if (Number.isNaN(p) || Number.isNaN(n)) {
      renderErrorResult(whatResult, "Enter valid numbers.");
      renderSingleLiveResult(whatLiveResult, "—");
      copyStepsWhatBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.what", { percent: p, number: n });
    if (resp.ok !== "true") {
      renderErrorResult(whatResult, resp.error?.message || "Invalid input.");
      renderSingleLiveResult(whatLiveResult, "—");
      copyStepsWhatBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(whatResult, r.label);
    renderTraceList(whatTrace, [exprLine]);
    renderSingleLiveResult(whatLiveResult, r.liveResult);
    copyTexts.what = r.label;
    stepTexts.what = exprLine + "\n-> " + r.liveResult;
    copyStepsWhatBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "what",
        expression: p + "% of " + n,
        result: r.label,
        inputs: { percent: whatX.value.trim(), number: whatY.value.trim() },
      });
    }
  }

  whatX.addEventListener("input", () => runWhat(false));
  whatY.addEventListener("input", () => runWhat(false));
  bindSwap("swapWhatBtn", "whatX", "whatY", runWhat);
  byId("calcWhatBtn").addEventListener("click", () => runWhat(true));
  byId("resetWhatBtn").addEventListener("click", () => {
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
  copyStepsWhatBtn.addEventListener("click", () =>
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

  async function runDiscount(record = false) {
    const price = parseNum(discountPrice.value);
    const pct = parseNum(discountPercent.value);
    const pTxt = fmtIn(discountPrice.value, "price");
    const dTxt = fmtIn(discountPercent.value, "discount");
    const lines = [
      "final = " + pTxt + " × (1 − " + dTxt + " / 100)",
      "saved = " + pTxt + " × (" + dTxt + " / 100)",
    ];
    if (price === null || pct === null) {
      renderInlineResult(discountResult, null);
      renderTraceList(discountTrace, price === null && pct === null ? [t("percent.discount.hint")] : lines, price === null && pct === null);
      renderSingleLiveResult(discountLiveResult, "—");
      copyTexts.discount = "";
      stepTexts.discount = "";
      copyStepsDiscountBtn.disabled = true;
      return;
    }
    if (Number.isNaN(price) || Number.isNaN(pct)) {
      renderErrorResult(discountResult, "Enter valid numbers.");
      renderSingleLiveResult(discountLiveResult, "—");
      copyStepsDiscountBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.discount", { price, discountPercent: pct });
    if (resp.ok !== "true") {
      renderErrorResult(discountResult, resp.error?.message || "Invalid input.");
      renderSingleLiveResult(discountLiveResult, "—");
      copyStepsDiscountBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(discountResult, "Final: " + r.finalText, ["Saved: " + r.savedText]);
    renderTraceList(discountTrace, lines);
    const live = "Final: " + r.finalText + " · Saved: " + r.savedText;
    renderSingleLiveResult(discountLiveResult, live);
    copyTexts.discount = r.copyText;
    stepTexts.discount = lines.join("\n") + "\n-> " + live;
    copyStepsDiscountBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "discount",
        expression: price + " − " + pct + "%",
        result: live,
        inputs: { price: discountPrice.value.trim(), discountPercent: discountPercent.value.trim() },
      });
    }
  }

  discountPrice.addEventListener("input", () => runDiscount(false));
  discountPercent.addEventListener("input", () => runDiscount(false));
  bindSwap("swapDiscountBtn", "discountPrice", "discountPercent", runDiscount);
  byId("calcDiscountBtn").addEventListener("click", () => runDiscount(true));
  byId("resetDiscountBtn").addEventListener("click", () => {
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
  copyStepsDiscountBtn.addEventListener("click", () =>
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

  async function runBase(record = false) {
    const val = parseNum(baseX.value);
    const pct = parseNum(baseY.value);
    const exprLine = fmtIn(baseX.value, "X") + " / (" + fmtIn(baseY.value, "Y") + " / 100)";
    if (val === null || pct === null) {
      renderInlineResult(baseResult, null);
      renderTraceList(baseTrace, [val === null && pct === null ? t("percent.base.hint") : exprLine], val === null && pct === null);
      renderSingleLiveResult(baseLiveResult, "—");
      copyTexts.base = "";
      stepTexts.base = "";
      copyStepsBaseBtn.disabled = true;
      return;
    }
    if (Number.isNaN(val) || Number.isNaN(pct)) {
      renderErrorResult(baseResult, "Enter valid numbers.");
      renderSingleLiveResult(baseLiveResult, "—");
      copyStepsBaseBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.base", { value: val, percent: pct });
    if (resp.ok !== "true") {
      renderErrorResult(baseResult, resp.error?.message || "Invalid input.");
      renderTraceList(baseTrace, [exprLine]);
      renderSingleLiveResult(baseLiveResult, "—");
      copyTexts.base = "";
      stepTexts.base = "";
      copyStepsBaseBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(baseResult, r.label);
    renderTraceList(baseTrace, [exprLine]);
    renderSingleLiveResult(baseLiveResult, r.liveResult);
    copyTexts.base = r.label;
    stepTexts.base = exprLine + "\n-> " + r.liveResult;
    copyStepsBaseBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "base",
        expression: val + " is " + pct + "% of",
        result: r.label,
        inputs: { value: baseX.value.trim(), percent: baseY.value.trim() },
      });
    }
  }

  baseX.addEventListener("input", () => runBase(false));
  baseY.addEventListener("input", () => runBase(false));
  bindSwap("swapBaseBtn", "baseX", "baseY", runBase);
  byId("calcBaseBtn").addEventListener("click", () => runBase(true));
  byId("resetBaseBtn").addEventListener("click", () => {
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
  copyStepsBaseBtn.addEventListener("click", () =>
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

  async function runMarkup(record = false) {
    const cost = parseNum(markupCost.value);
    const price = parseNum(markupPrice.value);
    const cTxt = fmtIn(markupCost.value, "cost");
    const pTxt = fmtIn(markupPrice.value, "price");
    const lines = [
      "profit = " + pTxt + " − " + cTxt,
      "markup = (profit / " + cTxt + ") × 100",
      "margin = (profit / " + pTxt + ") × 100",
    ];
    if (cost === null || price === null) {
      renderInlineResult(markupResult, null);
      renderTraceList(markupTrace, cost === null && price === null ? [t("percent.markup.hint")] : lines, cost === null && price === null);
      renderSingleLiveResult(markupLiveResult, "—");
      copyTexts.markup = "";
      stepTexts.markup = "";
      copyStepsMarkupBtn.disabled = true;
      return;
    }
    if (Number.isNaN(cost) || Number.isNaN(price)) {
      renderErrorResult(markupResult, "Enter valid numbers.");
      renderSingleLiveResult(markupLiveResult, "—");
      copyStepsMarkupBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.markup", { cost, sellingPrice: price });
    if (resp.ok !== "true") {
      renderErrorResult(markupResult, resp.error?.message || "Invalid input.");
      renderTraceList(markupTrace, lines);
      renderSingleLiveResult(markupLiveResult, "—");
      copyTexts.markup = "";
      stepTexts.markup = "";
      copyStepsMarkupBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(markupResult, "Profit: " + r.profitText, [
      "Markup: " + r.markupText + " · Margin: " + r.marginText,
    ]);
    renderTraceList(markupTrace, lines);
    renderSingleLiveResult(markupLiveResult, r.liveResult);
    copyTexts.markup = r.copyText;
    stepTexts.markup = lines.join("\n") + "\n-> " + r.liveResult;
    copyStepsMarkupBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "markup",
        expression: "cost " + cost + " / sell " + price,
        result: r.liveResult,
        inputs: { cost: markupCost.value.trim(), sellingPrice: markupPrice.value.trim() },
      });
    }
  }

  markupCost.addEventListener("input", () => runMarkup(false));
  markupPrice.addEventListener("input", () => runMarkup(false));
  bindSwap("swapMarkupBtn", "markupCost", "markupPrice", runMarkup);
  byId("calcMarkupBtn").addEventListener("click", () => runMarkup(true));
  byId("resetMarkupBtn").addEventListener("click", () => {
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
  copyStepsMarkupBtn.addEventListener("click", () =>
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

  async function runTax(record = false) {
    const amount = parseNum(taxAmount.value);
    const rate = parseNum(taxRate.value);
    const aTxt = fmtIn(taxAmount.value, taxMode === "add" ? "net" : "gross");
    const rTxt = fmtIn(taxRate.value, "rate");
    const lines =
      taxMode === "add"
        ? ["tax = " + aTxt + " × (" + rTxt + " / 100)", "total = " + aTxt + " + tax"]
        : ["net = " + aTxt + " / (1 + " + rTxt + " / 100)", "tax = " + aTxt + " − net"];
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
      copyStepsTaxBtn.disabled = true;
      return;
    }
    if (Number.isNaN(amount) || Number.isNaN(rate)) {
      renderErrorResult(taxResult, "Enter valid numbers.");
      renderSingleLiveResult(taxLiveResult, "—");
      copyStepsTaxBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.tax", { amount, ratePercent: rate, mode: taxMode });
    if (resp.ok !== "true") {
      renderErrorResult(taxResult, resp.error?.message || "Invalid input.");
      renderTraceList(taxTrace, lines);
      renderSingleLiveResult(taxLiveResult, "—");
      copyTexts.tax = "";
      stepTexts.tax = "";
      copyStepsTaxBtn.disabled = true;
      return;
    }
    const r = resp.result;
    if (taxMode === "add") {
      renderInlineResult(taxResult, "Total: " + r.totalText, [
        "Tax: " + r.taxText + " (Net: " + r.netText + ")",
      ]);
    } else {
      renderInlineResult(taxResult, "Net: " + r.netText, [
        "Tax: " + r.taxText + " (Total: " + r.totalText + ")",
      ]);
    }
    renderTraceList(taxTrace, lines);
    renderSingleLiveResult(taxLiveResult, r.liveResult);
    copyTexts.tax = r.copyText;
    stepTexts.tax = lines.join("\n") + "\n-> " + r.liveResult;
    copyStepsTaxBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "tax",
        expression: (taxMode === "add" ? "+tax " : "extract ") + amount + " @ " + rate + "%",
        result: r.liveResult,
        inputs: { amount: taxAmount.value.trim(), ratePercent: taxRate.value.trim(), mode: taxMode },
      });
    }
  }

  taxAmount.addEventListener("input", () => runTax(false));
  taxRate.addEventListener("input", () => runTax(false));
  bindSwap("swapTaxBtn", "taxAmount", "taxRate", runTax);
  byId("calcTaxBtn").addEventListener("click", () => runTax(true));
  byId("resetTaxBtn").addEventListener("click", () => {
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
  copyStepsTaxBtn.addEventListener("click", () =>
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

  async function runTip(record = false) {
    const bill = parseNum(tipBill.value);
    const pct = parseNum(tipPercent.value);
    const people = parseNum(tipPeople.value);
    const bTxt = fmtIn(tipBill.value, "bill");
    const tTxt = fmtIn(tipPercent.value, "tip");
    const pTxt = fmtIn(tipPeople.value, "people");
    const lines = [
      "tip = " + bTxt + " × (" + tTxt + " / 100)",
      "total = " + bTxt + " + tip",
      "each (÷" + pTxt + ") = total / " + pTxt,
    ];
    if (bill === null || pct === null || people === null) {
      renderInlineResult(tipResult, null);
      renderTraceList(tipTrace, bill === null && pct === null ? [t("percent.tip.hint")] : lines, bill === null && pct === null);
      renderSingleLiveResult(tipLiveResult, "—");
      copyTexts.tip = "";
      stepTexts.tip = "";
      copyStepsTipBtn.disabled = true;
      return;
    }
    if (Number.isNaN(bill) || Number.isNaN(pct) || Number.isNaN(people)) {
      renderErrorResult(tipResult, "Enter valid numbers.");
      renderSingleLiveResult(tipLiveResult, "—");
      copyStepsTipBtn.disabled = true;
      return;
    }
    const resp = await engineCall("percent.tip", { bill, tipPercent: pct, people });
    if (resp.ok !== "true") {
      renderErrorResult(tipResult, resp.error?.message || "Invalid input.");
      renderTraceList(tipTrace, lines);
      renderSingleLiveResult(tipLiveResult, "—");
      copyTexts.tip = "";
      stepTexts.tip = "";
      copyStepsTipBtn.disabled = true;
      return;
    }
    const r = resp.result;
    renderInlineResult(tipResult, "Each: " + r.perPersonText, [
      "Total: " + r.totalText + " · Tip: " + r.tipText,
    ]);
    renderTraceList(tipTrace, lines);
    renderSingleLiveResult(tipLiveResult, r.liveResult);
    copyTexts.tip = r.copyText;
    stepTexts.tip = lines.join("\n") + "\n-> " + r.liveResult;
    copyStepsTipBtn.disabled = false;

    if (record) {
      await recordHistory({
        tool: "percent",
        calculator: "tip",
        expression: "bill " + bill + " + " + pct + "% ÷ " + people,
        result: r.liveResult,
        inputs: {
          bill: tipBill.value.trim(),
          tipPercent: tipPercent.value.trim(),
          people: tipPeople.value.trim(),
        },
      });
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
  copyStepsTipBtn.addEventListener("click", () =>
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

  async function restoreEntry(entry) {
    const inp = entry.inputs || {};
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

  return {
    clearAll,
    restoreEntry,
  };
}

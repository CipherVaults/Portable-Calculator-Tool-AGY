/* Portable Calculator Tool — 12 NIST SP 811 Unit Converters (M5 v1.3.0)
 * Powered 100% by Rust/WASM `units.catalog` and `units.convert` (34-digit `Dec` arithmetic).
 * Zero JS unit math; exact rational & affine temperature conversions; quick all-units strip.
 */

import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el, renderSingleLiveResult, renderTraceList, updateDraftText } from "../dom.js";
import { formatLocaleNumber, getCurrentLocale, getDigitsMode, localizeDigits, t } from "../i18n.js";
import { formatLocaleScalarInput, parseLocalizedNumber } from "../locale-number.js";

export const UNIT_CATEGORY_DOTS = {
  length: "",
  mass: "rail-dot-secondary",
  temperature: "rail-dot-deadline",
  area: "rail-dot-milestone",
  volume: "rail-dot-work",
  speed: "rail-dot-personal",
  time: "rail-dot-secondary",
  data: "rail-dot-milestone",
  energy: "",
  power: "rail-dot-urgent",
  pressure: "rail-dot-work",
  angle: "rail-dot-personal",
};

/* A narrow tile may cut decimals, never the size of its number. Returns the localized start,
   the decimals that may be cut and the exponent. The start holds the sign, the whole part, the
   decimal point and at least three significant digits. Lengths come from the engine's own text,
   because "." groups thousands in some languages. */
export function tileNumberParts(engineText, shown) {
  const [, decimals = "", exponent = ""] = /(\.\d+)?(e[+-]?\d+)?$/i.exec(engineText);
  const digits = engineText.slice(0, engineText.length - exponent.length).replace(/\D/g, "");
  const count = Math.max(0, decimals.length - 1);
  const whole = digits.length - count;
  const wanted = Math.max(digits.search(/[1-9]/) + 3, 10 - exponent.length, whole + 1);
  const spare = Math.max(0, digits.length - wanted);
  const tail = shown.length - exponent.length;
  const cut = tail - (spare > 1 ? spare : 0);
  return [shown.slice(0, cut), shown.slice(cut, tail), shown.slice(tail)];
}

export function initUnitsTool({
  recordHistory,
  scheduleAutoSave,
  cancelAutoSave,
  handoffToStandard,
  handoffToPercent,
  handoffToScientific,
  onCategorySelected,
  surface = "main",
}) {
  let categories = [];
  let fieldLocale = getCurrentLocale(), fieldDigits = getDigitsMode();
  let activeCategoryId = "length";
  let lastResult = null;
  let lastError = null;
  let stepText = "";
  let revision = 0;
  let resetVersion = 0;
  let preview = null;
  let composition = null;

  const catPillsEl = byId("unitsCatPills");
  const phoneCategory = byId("phoneUnitCategory");
  const catBadgeEl = byId("unitsActiveCategoryBadge");
  const valueInput = byId("unitsValueInput");
  const signBtn = byId("unitsSignBtn");
  const valueErrorEl = byId("unitsValueInput-error");
  const fromSelect = byId("unitsFromSelect");
  const toSelect = byId("unitsToSelect");
  const swapBtn = byId("unitsSwapBtn");
  const calcBtn = byId("calcUnitsBtn");
  const resetBtn = byId("resetUnitsBtn");
  const copyBtn = byId("copyUnitsBtn");
  const resultEl = byId("unitsResult");
  const allPanelEl = byId("unitsAllPanel");
  const allGridEl = byId("unitsAllGrid");
  const exactTagEl = byId("unitsExactTag");
  const exactDefEl = byId("unitsExactDefText");
  const dockUnitsHost = byId("dockUnitsHost");
  const traceEl = byId("unitsTrace");
  const copyStepsBtn = byId("copyStepsUnitsBtn");
  const liveResultEl = byId("unitsLiveResult");
  const toStdBtn = byId("unitsToStdBtn");
  const toPctBtn = byId("unitsToPercentBtn");
  const toSciBtn = byId("unitsToSciBtn");

  // Promote All-Units matrix cleanly into Right Dock on desktop (ArtCraft 06A)
  if (surface !== "mini" && allPanelEl && dockUnitsHost) {
    dockUnitsHost.replaceChildren(allPanelEl);
  }

  function currentCategory() {
    return categories.find((c) => c.id === activeCategoryId) || categories[0] || null;
  }

  // Localized chip label from units.cat.<id> in all 12 catalogs; engine name as a safety fallback.
  function categoryName(cat) {
    const key = "units.cat." + cat.id;
    const label = t(key);
    return label === key ? cat.name : label;
  }

  function unitName(unit) {
    const key = "units.name." + unit.id.replaceAll("_", ".");
    const label = t(key);
    return label === key ? unit.name : label;
  }

  // The same canonical trace format is present in saved History from earlier versions.
  // Translate its captions and names while retaining the engine's numbers and equations.
  function traceRows(lines, inputs) {
    const cat = categories.find(item => item.id === inputs?.category);
    const from = cat?.units.find(unit => unit.id === inputs.from);
    const to = cat?.units.find(unit => unit.id === inputs.to);
    // Only localize numeric punctuation in the displayed working. The stored
    // trace and exact values retain their original machine-readable spelling.
    const math = text => el("bdi", {
      className: "num-ltr",
      text: text.replace(/\d+(?:,\d{3})*(?:\.\d+)?/g, displayNumber),
    });
    const labeled = (label, value) => [label, " · ", math(value)];
    const definitionLabels = {
      "Exact": "units.exactDefinition", "Binary": "units.trace.binary", "Decimal": "units.trace.decimal",
      "Exact conventional": "units.trace.conventional", "Exact NIST SP 811": "NIST SP 811",
      "Exact 2019 SI": "SI 2019", "ISA sea level (15 °C)": "units.trace.isa",
    };
    function parts(line) {
      if (from && to && line.includes(" (" + from.name + ") → ")) {
        const input = line.slice(0, line.indexOf(" (" + from.name + ") → "));
        return [math(input), " (", unitName(from), ") → ", math(to.symbol), " (", unitName(to), ")"];
      }
      if (line.startsWith("Via SI base (")) {
        const split = line.indexOf("): ");
        if (split >= 0) return labeled(t("units.trace.base"), line.slice(split + 3));
      }
      if (line.startsWith("SI base: ")) return labeled(t("units.trace.base"), line.slice(9));
      if (line.startsWith("Conversion factor: ")) {
        const rhs = line.slice(19);
        const factorLabel = t("units.trace.factor") + " (" + t("units.approxLabel") + ")";
        return labeled(factorLabel, rhs);
      }
      if (line.startsWith("Approximate factor: ")) {
        return labeled(t("units.trace.factor") + " (" + t("units.approxLabel") + ")", line.slice(20));
      }
      if (line.startsWith("Rounded factor: ")) {
        return labeled(t("units.trace.factor") + " (" + t("units.approxLabel") + ")", line.slice(16));
      }
      if (line.startsWith("Exact factor: ")) {
        const rhs = line.slice(14);
        const factorApprox = isLongDecimalRatio(rhs);
        const factorLabel = factorApprox
          ? t("units.trace.factor") + " (" + t("units.approxLabel") + ")"
          : t("units.trace.factor");
        return labeled(factorLabel, rhs);
      }
      if (line.startsWith("Formula: ")) return labeled(t("units.trace.formula"), line.slice(9));
      if (line === "Note: value is below absolute zero (0 K / −273.15 °C).") {
        return labeled(t("units.trace.belowZero"), "0 K / −273.15 °C");
      }
      if (line.startsWith("Note: SI base intermediate exceeds")) {
        return [t("units.trace.directRange")];
      }
      if (!line.startsWith("Definition: ")) return [math(line)];
      const note = line.slice(12);
      if (note === "SI base unit") return [t("units.trace.siBase")];
      if (note.startsWith("SI derived unit")) {
        return [t("units.trace.siDerived"), math(note.slice("SI derived unit".length))];
      }
      const split = note.indexOf(": ");
      const prefix = note.slice(0, split);
      const label = definitionLabels[prefix];
      if (split >= 0 && typeof label === "string") {
        return labeled(label.startsWith("units.") ? t(label) : label, note.slice(split + 2).replace(" acres", " ac"));
      }
      return labeled(t("units.exactDefinition"), note === "8 bits" ? "8 bit" : note);
    }
    return lines.map(line => el("bdi", { attrs: { dir: "auto" } }, parts(String(line))));
  }

  function isLongDecimalRatio(text) {
    const matches = String(text ?? "").match(/\d+\.\d{24,}/g);
    return Boolean(matches && matches.length > 0);
  }

  function isApproximateConversion(res) {
    if (!res) return false;
    if (res.exact === false || res.factorExact === false || res.inverseFactorExact === false) return true;
    const steps = Array.isArray(res.steps) ? res.steps : [];
    if (steps.some((s) => /^(?:Approximate|Rounded|Conversion) factor:/i.test(String(s.text || "")))) return true;
    if (res.factor && isLongDecimalRatio(res.factor)) return true;
    if (res.value && isLongDecimalRatio(res.value)) return true;
    return false;
  }

  function renderSteps(res) {
    const rows = traceRows(res.steps.map(step => step.text), res);
    stepText = rows.map(row => row.textContent).join("\n");
    if (traceEl) traceEl.replaceChildren(...rows.map(row => el("li", {}, [row.cloneNode(true)])));
    if (copyStepsBtn) copyStepsBtn.disabled = !rows.length;
    if (exactTagEl) {
      exactTagEl.textContent = isApproximateConversion(res)
        ? t("units.approxFactor")
        : t("units.exactDefinition");
    }
    if (exactDefEl) exactDefEl.replaceChildren(...rows.flatMap((row, i) => i ? [" · ", row] : [row]));
  }

  function renderBadge(cat) {
    if (catBadgeEl && cat) {
      catBadgeEl.textContent = categoryName(cat) + " · " + t("units.unitCount", { n: localizeDigits(cat.units.length) });
    }
  }

  function setValueError(error) {
    lastError = error;
    if (!valueInput || !valueErrorEl) return;
    if (error) {
      if (error.messageKey === "units.unavailable") valueInput.removeAttribute("aria-invalid");
      else valueInput.setAttribute("aria-invalid", "true");
      valueInput.setAttribute("aria-describedby", "unitsValueInput-error");
      valueInput.classList.toggle("is-invalid", error.messageKey !== "units.unavailable");
      if (error.messageKey) {
        valueErrorEl.textContent = t(error.messageKey);
      } else if (error.code === "overflow" || error.code === "underflow") {
        const limit = error.code === "overflow" ? "1e9999" : "1e-9999";
        valueErrorEl.textContent = t("units.trace.range") + " (" + limit + ")";
      } else {
        valueErrorEl.textContent = error.code === "invalid_number" ? t("error.invalidNumber") : error.message;
      }
      valueErrorEl.classList.remove("hidden");
    } else {
      valueInput.removeAttribute("aria-invalid");
      valueInput.removeAttribute("aria-describedby");
      valueInput.classList.remove("is-invalid");
      valueErrorEl.textContent = "";
      valueErrorEl.classList.add("hidden");
    }
  }

  // Preserve the engine's displayed precision, including very long values.
  // Its grouping character is always a comma, independent of the input locale.
  function displayNumber(text) {
    return formatLocaleNumber(text.replaceAll(",", ""), { grouping: text.includes(",") });
  }

  function renderResultBox(
    text,
    { isError = false, unitSymbol = "", fullValue = null, isApprox = false, exactRatio = null } = {},
  ) {
    if (!resultEl) return;
    const prefix = el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } });
    if (isError || !unitSymbol) {
      const valSpan = el("span", { className: isError ? "result-value is-error" : "result-value num-ltr", text });
      resultEl.replaceChildren(el("div", { className: "result-primary" }, [prefix, valSpan]));
      return;
    }
    const localizedNum = displayNumber(text);
    const numSpan = el("span", {
      className: "units-result-num num-ltr",
      text: localizedNum,
      attrs: { title: (fullValue || text) + " " + unitSymbol },
    });
    const unitSpan = el("span", { className: "units-result-unit", text: unitSymbol });
    const valSpan = el("span", { className: "result-value num-ltr" }, [numSpan, " ", unitSpan]);
    const children = [el("div", { className: "result-primary" }, [prefix, valSpan])];

    const canonicalFull = String(fullValue ?? text);
    if (canonicalFull.length > 18 || canonicalFull !== text || isApprox || exactRatio) {
      const copyExactBtn = el("button", {
        type: "button",
        className: "units-full-copy-btn",
        text: t("units.copyCanonical"),
      });
      copyExactBtn.addEventListener("click", () => {
        copyToClipboard(canonicalFull, copyExactBtn, t("units.copyCanonical"), t("action.copied"));
      });
      const bodyNodes = [
        el("code", {
          className: "units-full-code num-ltr",
          text: localizeDigits(canonicalFull) + " " + unitSymbol,
        }),
        copyExactBtn,
      ];
      if (exactRatio) {
        bodyNodes.push(
          el("span", {
            className: "units-exact-text num-ltr",
            text: t("units.exactRatio") + ": " + localizeDigits(exactRatio),
          }),
        );
      }
      const disclosure = el("details", { className: "units-full-disclosure" }, [
        el("summary", {
          className: "units-full-summary",
          text: isApprox ? t("units.approxSummary") : t("units.fullValue"),
        }),
        el("div", { className: "units-full-body" }, bodyNodes),
      ]);
      children.push(disclosure);
    }
    resultEl.replaceChildren(...children);
  }

  function renderCategoryPills(refreshLabels = false) {
    if (!catPillsEl) return;
    const pills = categories.map((cat) => {
      const dotClass = UNIT_CATEGORY_DOTS[cat.id] || "";
      const active = cat.id === activeCategoryId;
      const btn = el(
        "button",
        {
          type: "button",
          className: active ? "units-cat-pill is-active" : "units-cat-pill",
          dataset: { unitCat: cat.id },
          attrs: { "aria-pressed": String(active) },
        },
        [
          el("span", { className: dotClass ? "rail-dot " + dotClass : "rail-dot", attrs: { "aria-hidden": "true" } }),
          el("span", { text: categoryName(cat) }),
        ]
      );
      btn.addEventListener("click", () => selectCategory(cat.id, true));
      return btn;
    });
    const keepFocus = catPillsEl.contains(document.activeElement);
    catPillsEl.replaceChildren(...pills);
    if (refreshLabels || !phoneCategory.options.length) {
      phoneCategory.replaceChildren(...categories.map(cat =>
        el("option", { value: cat.id, text: categoryName(cat) })));
    }
    phoneCategory.value = activeCategoryId;
    if (keepFocus) focusCategory();
  }

  function focusCategory() {
    const control = phoneCategory.getClientRects().length ? phoneCategory :
      catPillsEl.querySelector('[aria-pressed="true"]');
    control?.focus();
  }

  phoneCategory.addEventListener("change", () => selectCategory(phoneCategory.value));

  function populateUnitSelects(cat, fromOverride = null, toOverride = null) {
    if (!cat || !fromSelect || !toSelect) return;
    const mkOpts = () =>
      cat.units.map((u) =>
        el("option", {
          value: u.id,
          text: unitName(u) + " (" + u.symbol + ")",
        })
      );
    fromSelect.replaceChildren(...mkOpts());
    toSelect.replaceChildren(...mkOpts());
    fromSelect.value = fromOverride || cat.defaultFrom || cat.units[0]?.id || "";
    toSelect.value = toOverride || cat.defaultTo || cat.units[1]?.id || cat.units[0]?.id || "";
    renderBadge(cat);
  }

  function renderAllUnitsGrid(allUnits, activeToId, activeFromId = null) {
    if (!allGridEl) return;
    if (!Array.isArray(allUnits) || allUnits.length === 0) {
      allGridEl.replaceChildren(el("div", { className: "units-all-empty", text: t("units.allEmpty") }));
      return;
    }
    const tiles = allUnits.map((item) => {
      const isSelected = item.id === activeToId;
      const isSource = item.id === activeFromId;
      const classes = ["units-all-tile"];
      if (isSelected) classes.push("is-selected", "is-target");
      else if (isSource) classes.push("is-source");
      const headChildren = [el("bdi", { className: "units-tile-sym", text: item.symbol })];
      if (isSource) headChildren.push(el("span", { className: "units-tile-tag units-tile-tag-src", text: t("units.source") }));
      else if (isSelected) headChildren.push(el("span", { className: "units-tile-tag units-tile-tag-tgt", text: t("units.target") }));
      const tile = el(
        "button",
        {
          type: "button",
          className: classes.join(" "),
          dataset: { unitId: item.id },
          attrs: {
            title: unitName(item) + " (" + item.symbol + "): " + item.value,
            "aria-pressed": String(isSelected),
          },
        },
        [
          el("div", { className: "units-tile-head" }, headChildren),
          el("bdi", { className: "units-tile-val num-ltr" }, tileNumberParts(item.display, displayNumber(item.display)).map(
            (text, part) => (text ? el("span", { className: "units-tile-" + ["start", "rest", "exponent"][part], text }) : null),
          )),
          el("span", { className: "units-tile-name", text: unitName(item) }),
        ]
      );
      tile.addEventListener("click", () => {
        if (toSelect && toSelect.value !== item.id) {
          toSelect.value = item.id;
          runConvert("auto");
        }
      });
      return tile;
    });
    allGridEl.replaceChildren(...tiles);
  }

  // Keep the physical height of the result, steps and dock while a new value
  // is on the way. A previous answer must no longer be offered as input.
  function setBusy(pending) {
    for (const node of [resultEl, allGridEl, traceEl, liveResultEl, exactTagEl, exactDefEl]) {
      if (!node) continue;
      if (pending) node.setAttribute("aria-busy", "true");
      else node.removeAttribute("aria-busy");
      node.inert = pending;
    }
    if (!pending) return;
    lastResult = null;
    stepText = "";
    for (const button of [copyBtn, copyStepsBtn, toStdBtn, toPctBtn, toSciBtn,
      resultEl?.querySelector(".units-full-copy-btn")]) {
      if (button) button.disabled = true;
    }
  }

  function invalidatePreview() {
    revision++;
    preview?.abort();
    preview = null;
    cancelAutoSave("units:" + activeCategoryId);
  }

  function resetConversion() {
    resetVersion++;
    composition = null;
    updatePresets();
    invalidatePreview();
    if (valueInput) valueInput.value = "";
    setValueError(null);
    clearOutput();
  }

  function clearOutput() {
    setBusy(false);
    lastResult = null;
    stepText = "";
    if (exactTagEl) exactTagEl.textContent = t("units.exactDefinition");
    if (exactDefEl) exactDefEl.textContent = t("units.hint");
    renderResultBox("—");
    renderTraceList(traceEl, [t("units.hint")], true);
    renderSingleLiveResult(liveResultEl, "—");
    renderAllUnitsGrid([], null);
    if (copyBtn) copyBtn.disabled = true;
    if (copyStepsBtn) copyStepsBtn.disabled = true;
    if (toStdBtn) toStdBtn.disabled = true;
    if (toPctBtn) toPctBtn.disabled = true;
    if (toSciBtn) toSciBtn.disabled = true;
  }

  function useCurrentLocale() {
    fieldLocale = getCurrentLocale();
    fieldDigits = getDigitsMode();
  }

  // A period in 1.234 can change from decimal point to thousands separator.
  // Parse with the locale used for entry. Keep invalid drafts untouched and
  // invalid until the user edits, even if a new locale would accept the text.
  function relocalizeInput() {
    if (fieldLocale === getCurrentLocale() && fieldDigits === getDigitsMode()) return;
    const raw = valueInput.value.trim();
    const parsed = parseLocalizedNumber(raw, fieldLocale);
    if (!parsed.ok) return;
    useCurrentLocale();
    if (parsed.empty) return;
    const sign = raw.startsWith("+") ? "+" : "";
    const pendingPoint = /[.,٫]$/.test(raw) ? "." : "";
    updateDraftText(valueInput, sign + formatLocaleScalarInput(parsed.canonical + pendingPoint, fieldLocale));
  }

  async function runConvert(saveMode = "none") {
    const cat = currentCategory();
    if (composition || !cat || !valueInput || !fromSelect || !toSelect) return;
    invalidatePreview();
    const ticket = revision;
    const beforeReset = resetVersion;
    const raw = valueInput.value.trim();
    const parsed = parseLocalizedNumber(raw, fieldLocale);
    updatePresets(parsed.ok ? parsed.canonical : null);
    if (!raw || !parsed.ok || parsed.empty) {
      setValueError(raw && !parsed.ok ? { code: parsed.code, messageKey: parsed.messageKey } : null);
      clearOutput();
      return;
    }
    const request = {
      category: cat.id,
      from: fromSelect.value,
      to: toSelect.value,
      value: parsed.canonical,
      includeAll: true,
    };
    const manual = saveMode === "manual";
    setValueError(null);
    // Saving the already displayed conversion does not change its meaning.
    if (!manual || lastResult?.from !== request.from || lastResult?.to !== request.to ||
        lastResult?.input !== request.value) setBusy(true);
    // A manual Save captures exactly the submitted amounts, even if the
    // next edit starts immediately. Reset cancels outstanding saves too.
    if (!manual) preview = new AbortController();
    let resp;
    try {
      resp = await engineCall("units.convert", request, { signal: preview?.signal });
    } catch {
      resp = { ok: "false", error: { code: "engine_exception" } };
    }
    if (beforeReset !== resetVersion) return;
    const current = ticket === revision;
    if (!current && !manual) return;
    if (current) {
      preview = null;
      setBusy(false);
    }
    if (resp.ok !== "true") {
      if (current) {
        const reason = resp.error;
        const unavailable = !reason || ["engine_exception", "engine_not_ready", "timeout", "cancelled",
          "worker_error", "worker_crashed", "worker_restarted"].includes(reason.code);
        setValueError(unavailable ? { messageKey: "units.unavailable" } : reason);
        clearOutput();
      }
      return;
    }
    const res = resp.result;
    const primaryText = res.display + " " + res.toSymbol;
    if (current) {
      lastResult = res;
      renderResultBox(res.display, {
        unitSymbol: res.toSymbol,
        fullValue: res.value,
        isApprox: isApproximateConversion(res),
        exactRatio: res.exactRatio || null,
      });
      renderSteps(res);
      renderSingleLiveResult(liveResultEl, primaryText);
      renderAllUnitsGrid(res.allUnits, res.to, res.from);
      if (copyBtn) copyBtn.disabled = false;
      if (toStdBtn) toStdBtn.disabled = false;
      if (toPctBtn) toPctBtn.disabled = false;
      if (toSciBtn) toSciBtn.disabled = false;
    }
    const histPayload = {
      tool: "units",
      calculator: cat.id,
      expression: res.inputDisplay + " " + res.fromSymbol + " → " + res.toSymbol,
      result: primaryText,
      inputs: { category: cat.id, from: res.from, to: res.to, value: res.input },
      ref: { traceLines: res.steps.map(s => s.text) },
      surface,
    };
    if (manual) await recordHistory({ ...histPayload, savedBy: "manual" });
    else if (saveMode === "auto") scheduleAutoSave("units:" + cat.id, histPayload);
  }

  function selectCategory(catId, runImmediately = true, fromOverride = null, toOverride = null) {
    const found = categories.find((c) => c.id === catId);
    if (!found) return;
    activeCategoryId = found.id;
    renderCategoryPills();
    populateUnitSelects(found, fromOverride, toOverride);
    if (typeof onCategorySelected === "function") {
      onCategorySelected(found.id, categoryName(found), found.units.length);
    }
    if (runImmediately) {
      runConvert("none");
    }
  }

  // Sign ± toggle button
  signBtn?.addEventListener("click", () => {
    if (!valueInput || composition) return;
    useCurrentLocale();
    const raw = valueInput.value.trim();
    if (!raw) {
      valueInput.value = "-";
    } else if (/^[-−－]/.test(raw)) {
      valueInput.value = raw.slice(1);
    } else {
      valueInput.value = "-" + raw.replace(/^[+＋]/, "");
    }
    valueInput.focus();
    runConvert("auto");
  });

  const presets = document.querySelectorAll("#card-units [data-unit-quick]");
  function updatePresets(value = null) {
    for (const chip of presets) {
      const active = chip.dataset.unitQuick === value;
      chip.classList.toggle("is-active", active);
      chip.setAttribute("aria-pressed", String(active));
      chip.textContent = formatLocaleNumber(chip.dataset.unitQuick);
    }
  }
  for (const btn of presets) {
    btn.addEventListener("click", () => {
      if (!valueInput) return;
      composition = null;
      useCurrentLocale();
      valueInput.value = formatLocaleScalarInput(btn.dataset.unitQuick || "1", fieldLocale);
      runConvert("auto");
    });
  }

  // Some IMEs send their final input after compositionend. Keep the
  // punctuation rules from the start of entry until that input arrives.
  valueInput?.addEventListener("compositionstart", () => {
    composition = { raw: valueInput.value, locale: getCurrentLocale(), digits: getDigitsMode() };
    invalidatePreview();
    updatePresets();
    setBusy(true);
  });
  valueInput?.addEventListener("compositionend", () => {
    const started = composition;
    if (!started) return;
    setTimeout(() => {
      if (composition !== started) return;
      composition = null;
      const changed = valueInput.value !== started.raw;
      if (changed) {
        fieldLocale = started.locale;
        fieldDigits = started.digits;
      }
      relocalizeInput();
      runConvert(changed ? "auto" : "none");
    }, 0);
  });
  valueInput?.addEventListener("input", () => {
    if (composition) return;
    useCurrentLocale();
    runConvert("auto");
  });
  valueInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.isComposing && !ev.repeat) {
      ev.preventDefault();
      runConvert("manual");
    }
  });
  fromSelect?.addEventListener("change", () => runConvert("auto"));
  toSelect?.addEventListener("change", () => runConvert("auto"));

  swapBtn?.addEventListener("click", () => {
    if (!fromSelect || !toSelect) return;
    const prevFrom = fromSelect.value;
    fromSelect.value = toSelect.value;
    toSelect.value = prevFrom;
    runConvert("auto");
  });

  calcBtn?.addEventListener("click", () => runConvert("manual"));
  resetBtn?.addEventListener("click", resetConversion);

  copyBtn?.addEventListener("click", () => {
    if (!lastResult) return;
    copyToClipboard(lastResult.value, copyBtn, t("action.copy"), t("action.copied"));
    runConvert("manual");
  });

  copyStepsBtn?.addEventListener("click", () => {
    if (stepText) {
      copyToClipboard(stepText, copyStepsBtn, t("action.copySteps"), t("action.copied"));
    }
  });

  toStdBtn?.addEventListener("click", () => {
    if (lastResult && typeof handoffToStandard === "function") {
      handoffToStandard(lastResult.value);
    }
  });

  toPctBtn?.addEventListener("click", () => {
    if (lastResult && typeof handoffToPercent === "function") {
      handoffToPercent(lastResult.value);
    }
  });

  toSciBtn?.addEventListener("click", () => {
    if (lastResult && typeof handoffToScientific === "function") {
      handoffToScientific(lastResult.value);
    }
  });

  // Load 12-category catalog from Rust engine on init
  async function loadCatalog() {
    const resp = await engineCall("units.catalog", {});
    if (resp.ok === "true" && Array.isArray(resp.result?.categories)) {
      categories = resp.result.categories;
    }
    if (categories.length > 0) {
      selectCategory(activeCategoryId, false);
      if (valueInput && !resetVersion && !valueInput.value.trim()) {
        valueInput.value = "1";
      }
      await runConvert("none");
    }
  }

  const readyPromise = loadCatalog();

  return {
    ready: readyPromise,
    focusCategory,
    traceRows,
    onLocaleChanged() {
      if (!composition) relocalizeInput();
      const selected = Array.from(presets).find(chip => chip.classList.contains("is-active"));
      updatePresets(selected?.dataset.unitQuick);
      const cat = currentCategory();
      if (!cat) return;
      if (lastError) setValueError(lastError);
      renderCategoryPills(true);
      populateUnitSelects(cat, fromSelect.value, toSelect.value);
      if (typeof onCategorySelected === "function") {
        onCategorySelected(cat.id, categoryName(cat), cat.units.length);
      }
      if (lastResult) {
        renderResultBox(lastResult.display, {
          unitSymbol: lastResult.toSymbol,
          fullValue: lastResult.value,
          isApprox: isApproximateConversion(lastResult),
          exactRatio: lastResult.exactRatio || null,
        });
        renderSteps(lastResult);
        renderAllUnitsGrid(lastResult.allUnits, lastResult.to, lastResult.from);
      } else {
        if (exactTagEl) exactTagEl.textContent = t("units.exactDefinition");
        if (exactDefEl) exactDefEl.textContent = t("units.hint");
      }
    },
    getCategories: () => categories,
    getActiveCategory: () => activeCategoryId,
    selectCategory: async (catId) => {
      await readyPromise;
      selectCategory(catId, true);
    },
    clearAll: resetConversion,
    restoreEntry: async (entry) => {
      await readyPromise;
      composition = null;
      const inp = entry?.inputs || {};
      const catId = inp.category || entry?.calculator || "length";
      selectCategory(catId, false, inp.from || null, inp.to || null);
      if (valueInput && inp.value !== undefined) {
        useCurrentLocale();
        valueInput.value = formatLocaleScalarInput(inp.value, fieldLocale);
      }
      await runConvert("none");
      return "card-units";
    },
  };
}

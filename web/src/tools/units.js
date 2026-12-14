/* Portable Calculator Tool — 12 NIST SP 811 Unit Converters (M5 v1.3.0)
 * Powered 100% by Rust/WASM `units.catalog` and `units.convert` (34-digit `Dec` arithmetic).
 * Zero JS unit math; exact rational & affine temperature conversions; quick all-units strip.
 */

import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el, renderSingleLiveResult, renderTraceList } from "../dom.js";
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
  let busyChain = Promise.resolve();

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
      valueInput.setAttribute("aria-invalid", "true");
      valueInput.setAttribute("aria-describedby", "unitsValueInput-error");
      valueInput.classList.add("is-invalid");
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
          el("bdi", { className: "units-tile-val num-ltr", text: displayNumber(item.display) }),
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

  function clearOutput() {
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
    valueInput.value = sign + formatLocaleScalarInput(parsed.canonical + pendingPoint, fieldLocale);
  }

  function runConvert(saveMode = "none") {
    busyChain = busyChain.then(async () => {
      const cat = currentCategory();
      if (!cat || !valueInput || !fromSelect || !toSelect) return;
      const rawVal = valueInput.value.trim();
      if (!rawVal) {
        setValueError(null);
        clearOutput();
        cancelAutoSave("units:" + cat.id);
        return;
      }
      const parsed = parseLocalizedNumber(rawVal, fieldLocale);
      if (!parsed.ok) {
        setValueError({ code: parsed.code, messageKey: parsed.messageKey });
        clearOutput();
        cancelAutoSave("units:" + cat.id);
        return;
      }
      const fromId = fromSelect.value;
      const toId = toSelect.value;
      const resp = await engineCall("units.convert", {
        category: cat.id,
        from: fromId,
        to: toId,
        value: parsed.canonical,
        includeAll: true,
      });
      if (resp.ok !== "true") {
        setValueError(resp.error || { code: "invalid_number" });
        clearOutput();
        cancelAutoSave("units:" + cat.id);
        return;
      }
      setValueError(null);
      const res = resp.result;
      lastResult = res;

      const primaryText = res.display + " " + res.toSymbol;
      renderResultBox(res.display, {
        unitSymbol: res.toSymbol,
        fullValue: res.value,
        isApprox: isApproximateConversion(res),
        exactRatio: res.exactRatio || null,
      });

      const steps = Array.isArray(res.steps) ? res.steps : [];
      renderSteps(res);

      renderSingleLiveResult(liveResultEl, primaryText);
      renderAllUnitsGrid(res.allUnits, res.to, res.from);
      if (copyBtn) copyBtn.disabled = false;
      if (toStdBtn) toStdBtn.disabled = false;
      if (toPctBtn) toPctBtn.disabled = false;
      if (toSciBtn) toSciBtn.disabled = false;

      const histPayload = {
        tool: "units",
        calculator: cat.id,
        expression: res.inputDisplay + " " + res.fromSymbol + " → " + res.toSymbol,
        result: primaryText,
        inputs: {
          category: cat.id,
          from: res.from,
          to: res.to,
          value: res.input,
        },
        ref: {
          traceLines: steps.map((s) => s.text),
        },
        surface,
      };
      if (saveMode === "manual") {
        cancelAutoSave("units:" + cat.id);
        await recordHistory({ ...histPayload, savedBy: "manual" });
      } else if (saveMode === "auto") {
        scheduleAutoSave("units:" + cat.id, histPayload);
      }
    });
    return busyChain;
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
    if (!valueInput) return;
    useCurrentLocale();
    const raw = valueInput.value.trim();
    if (!raw) {
      valueInput.value = "-";
    } else if (raw.startsWith("-")) {
      valueInput.value = raw.slice(1);
    } else {
      valueInput.value = "-" + raw;
    }
    valueInput.focus();
    runConvert("auto");
  });

  document.querySelectorAll("#card-units [data-unit-quick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!valueInput) return;
      useCurrentLocale();
      valueInput.value = btn.dataset.unitQuick || "1";
      document.querySelectorAll("#card-units [data-unit-quick]").forEach((chip) => {
        chip.classList.toggle("is-active", chip === btn);
      });
      runConvert("auto");
    });
  });

  valueInput?.addEventListener("input", () => {
    useCurrentLocale();
    runConvert("auto");
  });
  valueInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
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
  resetBtn?.addEventListener("click", () => {
    if (valueInput) valueInput.value = "";
    setValueError(null);
    clearOutput();
    cancelAutoSave("units:" + activeCategoryId);
  });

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
      if (valueInput && !valueInput.value.trim()) {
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
      relocalizeInput();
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
    clearAll: () => {
      if (valueInput) valueInput.value = "";
      setValueError(null);
      clearOutput();
    },
    restoreEntry: async (entry) => {
      await readyPromise;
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

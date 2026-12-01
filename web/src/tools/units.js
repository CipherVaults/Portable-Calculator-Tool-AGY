/* Portable Calculator Tool — 12 NIST SP 811 Unit Converters (M5 v1.3.0)
 * Powered 100% by Rust/WASM `units.catalog` and `units.convert` (34-digit `Dec` arithmetic).
 * Zero JS unit math; exact rational & affine temperature conversions; quick all-units strip.
 */

import { engineCall } from "../engine.js";
import { byId, copyToClipboard, el, renderSingleLiveResult, renderTraceList } from "../dom.js";
import { localizeDigits, t } from "../i18n.js";

export const UNIT_CATEGORY_DOTS = {
  length: "",
  mass: "rail-dot-green",
  temperature: "rail-dot-deadline",
  area: "rail-dot-milestone",
  volume: "rail-dot-work",
  speed: "rail-dot-personal",
  time: "rail-dot-green",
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
  let activeCategoryId = "length";
  let lastResult = null;
  let stepText = "";
  let busyChain = Promise.resolve();

  const catPillsEl = byId("unitsCatPills");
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

  function renderBadge(cat) {
    if (catBadgeEl && cat) {
      catBadgeEl.textContent = categoryName(cat) + " · " + t("units.unitCount", { n: localizeDigits(cat.units.length) });
    }
  }

  function setValueError(msg) {
    if (!valueInput || !valueErrorEl) return;
    if (msg) {
      valueInput.setAttribute("aria-invalid", "true");
      valueInput.setAttribute("aria-describedby", "unitsValueInput-error");
      valueInput.classList.add("is-invalid");
      valueErrorEl.textContent = msg;
      valueErrorEl.classList.remove("hidden");
    } else {
      valueInput.removeAttribute("aria-invalid");
      valueInput.removeAttribute("aria-describedby");
      valueInput.classList.remove("is-invalid");
      valueErrorEl.textContent = "";
      valueErrorEl.classList.add("hidden");
    }
  }

  function renderResultBox(text, isError = false) {
    if (!resultEl) return;
    const prefix = el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } });
    const valSpan = el("span", { className: isError ? "result-value is-error" : "result-value num-ltr", text });
    resultEl.replaceChildren(el("div", { className: "result-primary" }, [prefix, valSpan]));
  }

  function renderCategoryPills() {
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
    catPillsEl.replaceChildren(...pills);
  }

  function populateUnitSelects(cat, fromOverride = null, toOverride = null) {
    if (!cat || !fromSelect || !toSelect) return;
    const mkOpts = () =>
      cat.units.map((u) =>
        el("option", {
          value: u.id,
          text: u.name + " (" + u.symbol + ")",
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
      if (isSource) headChildren.push(el("span", { className: "units-tile-tag units-tile-tag-src", text: "SOURCE" }));
      else if (isSelected) headChildren.push(el("span", { className: "units-tile-tag units-tile-tag-tgt", text: "TARGET" }));
      const tile = el(
        "button",
        {
          type: "button",
          className: classes.join(" "),
          dataset: { unitId: item.id },
          attrs: {
            title: item.name + " (" + item.symbol + "): " + item.value,
            "aria-pressed": String(isSelected),
          },
        },
        [
          el("div", { className: "units-tile-head" }, headChildren),
          el("bdi", { className: "units-tile-val num-ltr", text: localizeDigits(item.display) }),
          el("span", { className: "units-tile-name", text: item.name }),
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
      const fromId = fromSelect.value;
      const toId = toSelect.value;
      const resp = await engineCall("units.convert", {
        category: cat.id,
        from: fromId,
        to: toId,
        value: rawVal,
        includeAll: true,
      });
      if (resp.ok !== "true") {
        const msg = resp.error?.message || t("error.invalidNumber");
        setValueError(msg);
        clearOutput();
        cancelAutoSave("units:" + cat.id);
        return;
      }
      setValueError(null);
      const res = resp.result;
      lastResult = res;

      const primaryText = res.display + " " + res.toSymbol;
      renderResultBox(primaryText);

      const steps = Array.isArray(res.steps) ? res.steps : [];
      if (steps.length > 0) {
        renderTraceList(
          traceEl,
          steps.map((s) => s.text)
        );
        stepText = steps.map((s) => s.text).join("\n");
        if (copyStepsBtn) copyStepsBtn.disabled = false;
      } else {
        renderTraceList(traceEl, [t("units.hint")], true);
        stepText = "";
        if (copyStepsBtn) copyStepsBtn.disabled = true;
      }

      renderSingleLiveResult(liveResultEl, primaryText);
      if (exactDefEl) {
        exactDefEl.textContent =
          steps.length > 0
            ? steps.map((s) => s.text).join(" · ")
            : res.inputDisplay + " " + res.fromSymbol + " = " + primaryText;
      }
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
      valueInput.value = btn.dataset.unitQuick || "1";
      document.querySelectorAll("#card-units [data-unit-quick]").forEach((chip) => {
        chip.classList.toggle("is-active", chip === btn);
      });
      runConvert("auto");
    });
  });

  valueInput?.addEventListener("input", () => runConvert("auto"));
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
    onLocaleChanged() {
      renderCategoryPills();
      renderBadge(currentCategory());
      if (lastResult) renderAllUnitsGrid(lastResult.allUnits, lastResult.to);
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
        valueInput.value = String(inp.value);
      }
      await runConvert("none");
      return "card-units";
    },
  };
}

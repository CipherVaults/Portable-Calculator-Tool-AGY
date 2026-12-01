/* Portable Calculator Tool — Settings, About & Keyboard Shortcuts Modals */

import { engineCall, getEngineMeta, getEngineMode } from "./engine.js";
import { byId, copyToClipboard, el, trapTabKey } from "./dom.js";
import {
  LOCALE_META,
  PSEUDO_LOCALES,
  getCurrentLocale,
  getDigitsMode,
  t,
  tp,
} from "./i18n.js";
import { getThemePreference } from "./theme.js";
import { getA11yPrefs } from "./a11y-prefs.js";
import { extractCalendarSpec, formatCalendarSummary } from "./storage.js";
import {
  ALL_WORKSPACE_TOOLS,
  FOCUS_PRESETS,
  detectMatchingProfile,
  normalizeFocusProfile,
  normalizeHistoryDockMode,
  normalizeSciFinish,
  resolveVisibleTools,
} from "./focus-profiles.js";

export function initModals({
  getSettings,
  updateSettings,
  resetCardLayouts,
  getShortcutBindings,
  onExportJson,
  onExportCsv,
  onTriggerImport,
  onSelectTheme,
  onSelectLocale,
  onSelectDigits,
  onSelectContrast,
  onSelectScale,
  onOpenSpecimen,
  onOpenManual,
}) {
  const settingsModal = byId("settingsModal");
  const aboutModal = byId("aboutModal");
  const shortcutsModal = byId("shortcutsModal");
  const shortcutsList = byId("shortcutsList");

  const weekendCustomFieldset = byId("weekendCustomFieldset");
  const weekendNote = byId("weekendNote");
  const weekendError = byId("weekendError");
  const holidayPresetSelect = byId("holidayPresetSelect");
  const hijriBlock = byId("hijriBlock");
  const hijriOffsetValue = byId("hijriOffsetValue");
  const firstDaySelect = byId("firstDayOfWeekSelect");
  const calendarStatusText = byId("calendarStatusText");
  const customName = byId("customHolidayName");
  const customDate = byId("customHolidayDate");
  const customYearly = byId("customHolidayYearly");
  const customError = byId("customHolidayError");
  const customList = byId("customHolidayList");
  const customCount = byId("customHolidayCount");

  const historyModeAutoBtn = byId("historyModeAutoBtn");
  const historyModeManualBtn = byId("historyModeManualBtn");
  const historyRetentionSelect = byId("historyRetentionSelect");
  const historySettingsHint = byId("historySettingsHint");
  const desktopAppKeyBox = byId("desktopAppKeyBox");
  const appKey18Checkbox = byId("appKey18Checkbox");
  const appKey18Status = byId("appKey18Status");
  const settingsLangSelect = byId("settingsLangSelect");
  const arabicDigitsField = byId("arabicDigitsField");
  const openSpecimenBtn = byId("openSpecimenBtn");
  const focusProfileHint = byId("focusProfileHint");
  const settingsTactileCheckbox = byId("settingsTactileCheckbox");
  const resetFocusDefaultsBtn = byId("resetFocusDefaultsBtn");

  function populateLanguageSelect() {
    if (!settingsLangSelect) return;
    const opts = [];
    for (const loc of LOCALE_META) {
      opts.push(el("option", { value: loc.code, text: loc.nativeName + " (" + loc.code + ")" }));
    }
    for (const loc of PSEUDO_LOCALES) {
      opts.push(el("option", { value: loc.code, text: loc.nativeName }));
    }
    settingsLangSelect.replaceChildren(...opts);
  }
  populateLanguageSelect();

  async function syncDesktopAppKeyUi() {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!desktopAppKeyBox || typeof invoke !== "function") return;
    try {
      const st = await invoke("appkey_status");
      if (st && st.supported) {
        desktopAppKeyBox.classList.remove("hidden");
        if (appKey18Checkbox) appKey18Checkbox.checked = Boolean(st.enabled);
        if (appKey18Status && st.message) appKey18Status.textContent = st.message;
      } else {
        desktopAppKeyBox.classList.add("hidden");
      }
    } catch {
      desktopAppKeyBox.classList.add("hidden");
    }
  }

  appKey18Checkbox?.addEventListener("change", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke !== "function") return;
    const desired = Boolean(appKey18Checkbox.checked);
    try {
      const st = await invoke("appkey_set_enabled", { enabled: desired });
      if (appKey18Checkbox) appKey18Checkbox.checked = Boolean(st.enabled);
      if (appKey18Status && st.message) appKey18Status.textContent = st.message;
    } catch (err) {
      appKey18Checkbox.checked = !desired;
      if (appKey18Status) appKey18Status.textContent = String(err);
    }
  });

  // Each dialog remembers its own opener so focus returns to the right control on Esc/close.
  const lastTriggers = new Map();

  function openModal(modal, trigger) {
    if (!modal) return;
    const opener = trigger || document.activeElement;
    lastTriggers.set(modal, opener && opener !== document.body ? opener : null);
    modal.classList.remove("hidden");
    const closeBtn = modal.querySelector(".modal-close-x");
    if (closeBtn) closeBtn.focus();
  }

  function closeModal(modal) {
    if (!modal || modal.classList.contains("hidden")) return false;
    modal.classList.add("hidden");
    const opener = lastTriggers.get(modal);
    lastTriggers.delete(modal);
    if (opener && opener.isConnected && typeof opener.focus === "function") {
      opener.focus();
    }
    return true;
  }

  for (const modal of [settingsModal, aboutModal, shortcutsModal]) {
    modal?.addEventListener("keydown", (ev) => trapTabKey(modal.querySelector(".modal-card") || modal, ev));
  }

  function renderShortcutsModal() {
    if (!shortcutsList || typeof getShortcutBindings !== "function") return;
    const bindings = getShortcutBindings();
    const rows = bindings.map((b) => {
      const keyNodes = [];
      b.displayKeys.forEach((k, i) => {
        if (i > 0) {
          keyNodes.push(el("span", { className: "shortcut-sep", text: " / " }));
        }
        keyNodes.push(el("kbd", { className: "kbd-pill", text: k }));
      });
      return el("li", { className: "shortcut-row" }, [
        el("span", { className: "shortcut-desc", text: t(b.labelKey) }),
        el("span", { className: "shortcut-keys" }, keyNodes),
      ]);
    });
    shortcutsList.replaceChildren(...rows);
  }

  function syncSettingsUi() {
    const settings = getSettings();
    const activeProfile = normalizeFocusProfile(settings.focusProfile);
    const visibleTools = resolveVisibleTools(settings);
    const visibleSet = new Set(visibleTools);
    document.querySelectorAll("#settingsFocusPresetToggle [data-focus-choice]").forEach((btn) => {
      const on = btn.dataset.focusChoice === activeProfile;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    if (focusProfileHint) {
      focusProfileHint.textContent = t(FOCUS_PRESETS[activeProfile]?.descKey || "focus.profileAllDesc");
    }
    document.querySelectorAll("#settingsVisibleToolsGrid [data-vis-tool]").forEach((cb) => {
      cb.checked = visibleSet.has(cb.dataset.visTool);
    });
    const sciFinish = normalizeSciFinish(settings.sciFinish);
    document.querySelectorAll("#settingsSciFinishToggle [data-sci-finish-choice]").forEach((btn) => {
      const on = btn.dataset.sciFinishChoice === sciFinish;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    const dockMode = normalizeHistoryDockMode(settings.historyDock);
    document.querySelectorAll("#settingsDockModeToggle [data-dock-choice]").forEach((btn) => {
      const on = btn.dataset.dockChoice === dockMode;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    if (settingsTactileCheckbox) {
      settingsTactileCheckbox.checked = settings.tactileKeys !== false;
    }

    byId("settingsMiniModeSelect").value = settings.miniDefaultMode || "standard";
    const themePref = settings.theme || getThemePreference() || "terminal";
    document.querySelectorAll("#settingsThemeToggle [data-theme-choice]").forEach((btn) => {
      const on = btn.dataset.themeChoice === themePref;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    const activeLang = getCurrentLocale();
    if (settingsLangSelect) {
      settingsLangSelect.value = activeLang;
    }
    if (arabicDigitsField) {
      arabicDigitsField.classList.toggle("hidden", activeLang !== "ar");
    }
    const a11y = getA11yPrefs();
    document.querySelectorAll("#settingsContrastToggle [data-contrast-choice]").forEach((btn) => {
      const on = btn.dataset.contrastChoice === a11y.contrastPref;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("#settingsScaleToggle [data-scale-choice]").forEach((btn) => {
      const on = btn.dataset.scaleChoice === a11y.scale;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    const activeDigits = getDigitsMode();
    document.querySelectorAll("#settingsDigitsToggle [data-digits-choice]").forEach((btn) => {
      const on = btn.dataset.digitsChoice === activeDigits;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });

    const spec = extractCalendarSpec(settings);
    const sorted = [...spec.weekend].sort((a, b) => a - b).join(",");
    let activePreset = "custom";
    if (sorted === "6,7") activePreset = "satSun";
    else if (sorted === "5,6") activePreset = "friSat";
    else if (sorted === "5") activePreset = "friOnly";

    document.querySelectorAll("#settingsModal [data-weekend]").forEach((btn) => {
      const active = btn.dataset.weekend === activePreset;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    weekendCustomFieldset.classList.toggle("hidden", activePreset !== "custom");
    document.querySelectorAll("#weekendCustomFieldset input[type='checkbox']").forEach((cb) => {
      cb.checked = spec.weekend.includes(Number(cb.dataset.iso));
    });
    const working = 7 - spec.weekend.length;
    weekendNote.textContent = tp("plural.workingDays", working);
    weekendError.classList.add("hidden");

    holidayPresetSelect.value = spec.preset;
    hijriBlock.classList.toggle("hidden", spec.preset !== "eg");
    hijriOffsetValue.textContent = String(spec.hijriOffsetDays);
    firstDaySelect.value = settings?.dateCalendar?.firstDayOfWeek === "sunday" ? "sunday" : "monday";
    calendarStatusText.textContent = formatCalendarSummary(settings);
    renderCustomHolidayList(spec.customHolidays);

    // History Auto-Save & Retention controls
    const isAuto = settings.historyMode !== "manual";
    if (historyModeAutoBtn && historyModeManualBtn) {
      historyModeAutoBtn.classList.toggle("active", isAuto);
      historyModeAutoBtn.setAttribute("aria-pressed", String(isAuto));
      historyModeManualBtn.classList.toggle("active", !isAuto);
      historyModeManualBtn.setAttribute("aria-pressed", String(!isAuto));
    }
    if (historyRetentionSelect) {
      const ret = settings.historyRetentionDays;
      historyRetentionSelect.value = ret === 30 || ret === 90 || ret === 365 ? String(ret) : "forever";
    }
    if (historySettingsHint) {
      historySettingsHint.textContent = isAuto
        ? t("modal.settings.historyAutoHint")
        : t("modal.settings.historyManualHint");
    }
    syncDesktopAppKeyUi();
  }

  function renderCustomHolidayList(items) {
    customCount.textContent = "(" + items.length + " / 100)";
    if (items.length === 0) {
      customList.replaceChildren(el("li", { className: "holiday-empty", text: t("modal.settings.customEmpty") }));
      return;
    }
    const rows = items.map((h) => {
      const delBtn = el("button", {
        type: "button",
        className: "reset-btn",
        text: t("action.delete"),
        attrs: { "aria-label": "Remove " + h.name },
      });
      delBtn.addEventListener("click", async () => {
        const next = structuredClone(getSettings());
        next.dateCalendar.customHolidays = (next.dateCalendar.customHolidays || []).filter((x) => x.id !== h.id);
        await updateSettings(next);
        syncSettingsUi();
      });
      const dateText = h.yearly
        ? String(h.month).padStart(2, "0") + "-" + String(h.day).padStart(2, "0") + " (yearly)"
        : h.date || "";
      return el("li", { className: "custom-holiday-row" }, [
        el("span", { className: "holiday-hit-name", text: h.name + " · " + dateText }),
        delBtn,
      ]);
    });
    customList.replaceChildren(...rows);
  }

  async function applyCalendarMutation(mutator) {
    const next = structuredClone(getSettings());
    mutator(next.dateCalendar);
    const check = await engineCall("date.validate_calendar", { calendar: extractCalendarSpec(next) });
    if (check.ok !== "true") {
      weekendError.textContent = check.error?.message || "Invalid calendar configuration.";
      weekendError.classList.remove("hidden");
      return false;
    }
    weekendError.classList.add("hidden");
    await updateSettings(next);
    syncSettingsUi();
    return true;
  }

  document.querySelectorAll("#settingsFocusPresetToggle [data-focus-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const choice = normalizeFocusProfile(btn.dataset.focusChoice);
      const next = structuredClone(getSettings());
      next.focusProfile = choice;
      next.visibleTools = [...FOCUS_PRESETS[choice].tools];
      await updateSettings(next);
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsVisibleToolsGrid [data-vis-tool]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const chosen = [];
      document.querySelectorAll("#settingsVisibleToolsGrid [data-vis-tool]").forEach((box) => {
        if (box.checked && ALL_WORKSPACE_TOOLS.includes(box.dataset.visTool)) {
          chosen.push(box.dataset.visTool);
        }
      });
      if (chosen.length === 0) {
        cb.checked = true;
        return;
      }
      const next = structuredClone(getSettings());
      next.visibleTools = chosen;
      next.focusProfile = detectMatchingProfile(chosen);
      await updateSettings(next);
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsSciFinishToggle [data-sci-finish-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = structuredClone(getSettings());
      next.sciFinish = normalizeSciFinish(btn.dataset.sciFinishChoice);
      await updateSettings(next);
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsDockModeToggle [data-dock-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = structuredClone(getSettings());
      next.historyDock = normalizeHistoryDockMode(btn.dataset.dockChoice);
      await updateSettings(next);
      syncSettingsUi();
    });
  });

  settingsTactileCheckbox?.addEventListener("change", async () => {
    const next = structuredClone(getSettings());
    next.tactileKeys = Boolean(settingsTactileCheckbox.checked);
    await updateSettings(next);
    syncSettingsUi();
  });

  resetFocusDefaultsBtn?.addEventListener("click", async () => {
    const next = structuredClone(getSettings());
    next.focusProfile = "all";
    next.visibleTools = [];
    next.sciFinish = "obsidian";
    next.historyDock = "auto";
    next.tactileKeys = true;
    await updateSettings(next);
    syncSettingsUi();
  });

  document.querySelectorAll("#settingsThemeToggle [data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (typeof onSelectTheme === "function") {
        await onSelectTheme(btn.dataset.themeChoice);
      }
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsContrastToggle [data-contrast-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (typeof onSelectContrast === "function") onSelectContrast(btn.dataset.contrastChoice);
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsScaleToggle [data-scale-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (typeof onSelectScale === "function") onSelectScale(btn.dataset.scaleChoice);
      syncSettingsUi();
    });
  });

  settingsLangSelect?.addEventListener("change", async () => {
    if (typeof onSelectLocale === "function") {
      await onSelectLocale(settingsLangSelect.value);
    }
    syncSettingsUi();
  });

  byId("settingsMiniModeSelect").addEventListener("change", async (event) => {
    await updateSettings({ ...getSettings(), miniDefaultMode: event.target.value });
    syncSettingsUi();
  });

  document.querySelectorAll("#settingsDigitsToggle [data-digits-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (typeof onSelectDigits === "function") {
        await onSelectDigits(btn.dataset.digitsChoice);
      }
      syncSettingsUi();
    });
  });

  openSpecimenBtn?.addEventListener("click", () => {
    closeModal(settingsModal);
    if (typeof onOpenSpecimen === "function") {
      onOpenSpecimen();
    }
  });

  document.querySelectorAll("#settingsModal [data-weekend]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.weekend;
      if (kind === "satSun") applyCalendarMutation((c) => { c.weekend = [6, 7]; });
      else if (kind === "friSat") applyCalendarMutation((c) => { c.weekend = [5, 6]; });
      else if (kind === "friOnly") applyCalendarMutation((c) => { c.weekend = [5]; });
      else weekendCustomFieldset.classList.remove("hidden");
    });
  });

  document.querySelectorAll("#weekendCustomFieldset input[type='checkbox']").forEach((cb) => {
    cb.addEventListener("change", () => {
      const chosen = [];
      document.querySelectorAll("#weekendCustomFieldset input[type='checkbox']").forEach((elCb) => {
        if (elCb.checked) chosen.push(Number(elCb.dataset.iso));
      });
      if (chosen.length === 7) {
        cb.checked = false;
        weekendError.textContent = "The weekend cannot cover all seven days.";
        weekendError.classList.remove("hidden");
        return;
      }
      applyCalendarMutation((c) => { c.weekend = chosen; });
    });
  });

  holidayPresetSelect.addEventListener("change", () => {
    const preset = holidayPresetSelect.value;
    applyCalendarMutation((c) => {
      c.preset = preset;
      if (preset === "eg") c.weekend = [5, 6];
    });
  });

  byId("hijriOffsetMinusBtn").addEventListener("click", () => {
    const cur = getSettings().dateCalendar.hijriOffsetDays || 0;
    if (cur > -2) applyCalendarMutation((c) => { c.hijriOffsetDays = cur - 1; });
  });
  byId("hijriOffsetPlusBtn").addEventListener("click", () => {
    const cur = getSettings().dateCalendar.hijriOffsetDays || 0;
    if (cur < 2) applyCalendarMutation((c) => { c.hijriOffsetDays = cur + 1; });
  });

  firstDaySelect.addEventListener("change", async () => {
    const next = structuredClone(getSettings());
    next.dateCalendar.firstDayOfWeek = firstDaySelect.value === "sunday" ? "sunday" : "monday";
    await updateSettings(next);
    syncSettingsUi();
  });

  historyModeAutoBtn?.addEventListener("click", async () => {
    const next = structuredClone(getSettings());
    next.historyMode = "auto";
    await updateSettings(next);
    syncSettingsUi();
  });

  historyModeManualBtn?.addEventListener("click", async () => {
    const next = structuredClone(getSettings());
    next.historyMode = "manual";
    await updateSettings(next);
    syncSettingsUi();
  });

  historyRetentionSelect?.addEventListener("change", async () => {
    const val = historyRetentionSelect.value;
    const next = structuredClone(getSettings());
    next.historyRetentionDays = val === "forever" ? null : Number(val);
    await updateSettings(next);
    syncSettingsUi();
  });

  byId("settingsExportJsonBtn")?.addEventListener("click", () => {
    if (typeof onExportJson === "function") onExportJson();
  });
  byId("settingsExportCsvBtn")?.addEventListener("click", () => {
    if (typeof onExportCsv === "function") onExportCsv();
  });
  byId("settingsImportJsonBtn")?.addEventListener("click", () => {
    if (typeof onTriggerImport === "function") onTriggerImport();
  });

  byId("addCustomHolidayBtn").addEventListener("click", async () => {
    const name = customName.value.trim();
    const dateVal = customDate.value.trim();
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      customError.textContent = "Enter a holiday name and valid date (1900–2199).";
      customError.classList.remove("hidden");
      return;
    }
    const parts = dateVal.split("-").map(Number);
    const entry = customYearly.checked
      ? { id: "ch-" + Date.now().toString(36), name, yearly: true, month: parts[1], day: parts[2] }
      : { id: "ch-" + Date.now().toString(36), name, yearly: false, date: dateVal };
    const next = structuredClone(getSettings());
    next.dateCalendar.customHolidays = [...(next.dateCalendar.customHolidays || []), entry];
    const check = await engineCall("date.validate_calendar", { calendar: extractCalendarSpec(next) });
    if (check.ok !== "true") {
      customError.textContent = check.error?.message || "Invalid custom holiday.";
      customError.classList.remove("hidden");
      return;
    }
    customError.classList.add("hidden");
    customName.value = "";
    customDate.value = "";
    customYearly.checked = false;
    await updateSettings(next);
    syncSettingsUi();
  });

  byId("resetLayoutBtn").addEventListener("click", async () => {
    await resetCardLayouts();
    byId("layoutStatusText").textContent = "Card order reset and all cards expanded.";
  });

  function syncAboutUi() {
    const meta = getEngineMeta();
    const mode = getEngineMode();
    const pill = byId("aboutVersionPill");
    if (pill && meta) {
      pill.textContent = "v" + meta.app + " · " + (mode === "tauri" ? t("modal.about.native") : "WASM");
      byId("aboutEngines").replaceChildren(...Object.entries(meta.engines).map(([id, version]) =>
        el("span", { className: "credit-pill credit-pill-slate", text: id.replace(/[A-Z]/g, c => "-" + c.toLowerCase()) + " " + version })
      ));
    }
  }

  for (const button of aboutModal.querySelectorAll("[data-copy-link]")) {
    const link = byId(button.dataset.copyLink);
    button.addEventListener("click", () => copyToClipboard(link.href, button, t("action.copy"), t("action.copied")));
    link.addEventListener("click", async (event) => {
      if (getEngineMode() !== "tauri") return;
      event.preventDefault();
      try {
        await window.__TAURI__.core.invoke("open_project_link", { destination: link.id });
      } catch {
        // Keep the destination selectable on systems without a registered browser.
        link.textContent = link.href;
      }
    });
  }

  byId("settingsBtn").addEventListener("click", (ev) => {
    syncSettingsUi();
    openModal(settingsModal, ev.currentTarget);
  });
  byId("aboutBtn").addEventListener("click", (ev) => {
    syncAboutUi();
    openModal(aboutModal, ev.currentTarget);
  });
  byId("shortcutsBtn")?.addEventListener("click", (ev) => {
    renderShortcutsModal();
    openModal(shortcutsModal, ev.currentTarget);
  });

  byId("closeSettingsXBtn").addEventListener("click", () => closeModal(settingsModal));
  byId("closeSettingsBtn").addEventListener("click", () => closeModal(settingsModal));
  byId("closeAboutXBtn").addEventListener("click", () => closeModal(aboutModal));
  byId("closeAboutBtn").addEventListener("click", () => closeModal(aboutModal));
  byId("closeShortcutsXBtn")?.addEventListener("click", () => closeModal(shortcutsModal));
  byId("closeShortcutsBtn")?.addEventListener("click", () => closeModal(shortcutsModal));
  byId("openManualBtn")?.addEventListener("click", () => {
    closeModal(shortcutsModal);
    if (typeof onOpenManual === "function") onOpenManual();
  });

  settingsModal.addEventListener("click", (ev) => {
    if (ev.target === settingsModal) closeModal(settingsModal);
  });
  aboutModal.addEventListener("click", (ev) => {
    if (ev.target === aboutModal) closeModal(aboutModal);
  });
  shortcutsModal?.addEventListener("click", (ev) => {
    if (ev.target === shortcutsModal) closeModal(shortcutsModal);
  });

  function closeAnyModal() {
    let closed = false;
    if (closeModal(shortcutsModal)) closed = true;
    if (closeModal(settingsModal)) closed = true;
    if (closeModal(aboutModal)) closed = true;
    return closed;
  }

  return {
    openSettings: () => {
      syncSettingsUi();
      openModal(settingsModal, document.activeElement);
    },
    openAbout: () => {
      syncAboutUi();
      openModal(aboutModal, document.activeElement);
    },
    isAnyOpen: () => [settingsModal, aboutModal, shortcutsModal].some((m) => m && !m.classList.contains("hidden")),
    openShortcuts: () => {
      if (shortcutsModal && !shortcutsModal.classList.contains("hidden")) {
        closeModal(shortcutsModal);
        return;
      }
      renderShortcutsModal();
      openModal(shortcutsModal, document.activeElement);
    },
    closeAnyModal,
    syncAboutUi,
    syncSettingsUi,
  };
}

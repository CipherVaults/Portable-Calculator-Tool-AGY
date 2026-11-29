/* Portable Calculator Tool — Settings & About Modals (Zero External URLs) */

import { engineCall, getEngineMeta, getEngineMode } from "./engine.js";
import { byId, el } from "./dom.js";
import { t } from "./i18n.js";
import { extractCalendarSpec, formatCalendarSummary } from "./storage.js";

export function initModals({ getSettings, updateSettings, resetCardLayouts }) {
  const settingsModal = byId("settingsModal");
  const aboutModal = byId("aboutModal");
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

  let lastTrigger = null;

  function openModal(modal, trigger) {
    lastTrigger = trigger || document.activeElement;
    modal.classList.remove("hidden");
    const closeBtn = modal.querySelector(".modal-close-x");
    if (closeBtn) closeBtn.focus();
  }

  function closeModal(modal) {
    modal.classList.add("hidden");
    if (lastTrigger && typeof lastTrigger.focus === "function") {
      lastTrigger.focus();
    }
  }

  function syncSettingsUi() {
    const settings = getSettings();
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
    weekendNote.textContent = working + " working days per week.";
    weekendError.classList.add("hidden");

    holidayPresetSelect.value = spec.preset;
    hijriBlock.classList.toggle("hidden", spec.preset !== "eg");
    hijriOffsetValue.textContent = String(spec.hijriOffsetDays);
    firstDaySelect.value = settings?.dateCalendar?.firstDayOfWeek === "sunday" ? "sunday" : "monday";
    calendarStatusText.textContent = formatCalendarSummary(settings);
    renderCustomHolidayList(spec.customHolidays);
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
      const dateText = h.yearly ? String(h.month).padStart(2, "0") + "-" + String(h.day).padStart(2, "0") + " (yearly)" : h.date || "";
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
      const host = mode === "tauri" ? "Desktop Tauri v2 + Rust" : "Web Worker + Raw-ABI WASM";
      pill.textContent =
        "v" + meta.app + " · date-core " + meta.engines.dateCore + " · percent-core " + meta.engines.percentCore + " · " + host;
    }
  }

  byId("settingsBtn").addEventListener("click", (ev) => {
    syncSettingsUi();
    openModal(settingsModal, ev.currentTarget);
  });
  byId("aboutBtn").addEventListener("click", (ev) => {
    syncAboutUi();
    openModal(aboutModal, ev.currentTarget);
  });

  byId("closeSettingsXBtn").addEventListener("click", () => closeModal(settingsModal));
  byId("closeSettingsBtn").addEventListener("click", () => closeModal(settingsModal));
  byId("closeAboutXBtn").addEventListener("click", () => closeModal(aboutModal));
  byId("closeAboutBtn").addEventListener("click", () => closeModal(aboutModal));

  settingsModal.addEventListener("click", (ev) => {
    if (ev.target === settingsModal) closeModal(settingsModal);
  });
  aboutModal.addEventListener("click", (ev) => {
    if (ev.target === aboutModal) closeModal(aboutModal);
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      if (!settingsModal.classList.contains("hidden")) closeModal(settingsModal);
      if (!aboutModal.classList.contains("hidden")) closeModal(aboutModal);
    }
  });

  return {
    openSettings: () => {
      syncSettingsUi();
      openModal(settingsModal, document.activeElement);
    },
    syncAboutUi,
  };
}

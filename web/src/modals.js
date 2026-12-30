import { bindKeySound, keySoundDefaults, normalizeKeySound } from "./key-sound.js";
import { launcherChoice, launcherEdits } from "./launcher-icon.js";
/* Portable Calculator Tool — Settings, About & Keyboard Shortcuts Modals */

import { engineCall, getEngineMeta, getEngineMode } from "./engine.js";
import { byId, copyToClipboard, el, onBackdropDismiss, trapTabKey } from "./dom.js";
import {
  LOCALE_META,
  formatLocaleNumber,
  getCurrentLocale,
  getDigitsMode,
  t,
  tp,
} from "./i18n.js";
import { mountIcon } from "./icons.js";
import { getThemePreference } from "./theme.js";
import { getA11yPrefs } from "./a11y-prefs.js";
import { extractCalendarSpec } from "./storage.js";
import {
  ALL_WORKSPACE_TOOLS,
  FOCUS_PRESETS,
  detectMatchingProfile,
  normalizeFocusProfile,
  normalizeHistoryDockMode,
  sciFinishChoice,
  sciStartChoice,
  sciFinishEdits,
  resolveVisibleTools,
} from "./focus-profiles.js";

// Stable identifiers from the three date-core holiday presets.
const SETTINGS_HOLIDAYS = {
  us: ["newYearsDay", "mlkDay", "washingtonsBirthday", "memorialDay", "juneteenth", "independenceDay", "laborDay", "columbusDay", "veteransDay", "thanksgivingDay", "christmasDay"],
  uk: ["newYearsDay", "goodFriday", "easterMonday", "earlyMayBankHoliday", "springBankHoliday", "summerBankHoliday", "christmasDay", "boxingDay", "royalWedding1981", "millennium1999", "goldenJubilee2002", "royalWedding2011", "diamondJubilee2012", "platinumJubilee2022", "stateFuneral2022", "coronation2023"],
  eg: ["copticChristmas", "revolutionDay25Jan", "sinaiLiberationDay", "labourDay", "june30Revolution", "revolutionDay23Jul", "armedForcesDay", "copticEaster", "shamElNessim", "islamicNewYear", "mawlid", "eidAlFitr", "arafatDay", "eidAlAdha"],
};

export function initModals({
  getSettings,
  updateSettings,
  saveStartScreen,
  resetCardLayouts,
  getShortcutBindings,
  getActiveTool,
  onExportJson,
  onExportCsv,
  onTriggerImport,
  onClearHistory,
  getInstrumentSettings,
  onOpenInstrumentSettings,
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
  const startScreen = byId("sciStartScreen");
  const postResultSelect = byId("sciAfterResult");
  const resetFocusDefaultsBtn = byId("resetFocusDefaultsBtn");

  // Only a small preference object belongs in settings. Audio, PCM buffers
  // and live key state never enter a saved worksheet or a backup.
  const soundOn = byId("keySoundEnabled"), soundOptions = byId("keySoundOptions");
  const touchSelect = byId("keySoundTouch"), surfaceSelect = byId("keySoundSurface");
  const soundVolume = byId("keySoundVolume"), soundRelease = byId("keySoundRelease");
  const keyAudio = bindKeySound(failed => { byId("keySoundError").hidden = !failed; });
  const readSound = () => normalizeKeySound(getSettings().cardLayouts?.scientific?.keySound);
  let soundWrites = 0;
  function showLevel(control) {
    const n = Number(control.value);
    const unit = getCurrentLocale() === "ar" && getDigitsMode() === "arabic-indic" ? "٪" : "%";
    const text = getCurrentLocale() === "tr" ? "%" + formatLocaleNumber(n) : formatLocaleNumber(n) + unit;
    byId(control.id + "Value").textContent = text;
    control.setAttribute("aria-valuetext", text);
  }
  function syncKeySound() {
    const prefs = readSound();
    byId("keySoundAuto").textContent = t("modal.sound.auto") + " · " +
      (keyAudio.automatic === "tap" ? t("modal.sound.tap") : t("modal.sound.pad"));
    if (soundWrites) return;
    soundOn.checked = prefs.enabled;
    soundOptions.hidden = !prefs.enabled;
    touchSelect.value = prefs.touch;
    surfaceSelect.value = prefs.surface;
    soundVolume.value = String(prefs.volume);
    soundRelease.value = String(prefs.release);
    for (const control of [soundVolume, soundRelease]) showLevel(control);
    keyAudio.configure(prefs);
  }
  async function saveSound(patch) {
    soundWrites++;
    try {
      await updateSettings({
        cardLayouts: layouts => {
          const scientific = layouts?.scientific || {};
          const keySound = { ...normalizeKeySound(scientific.keySound), ...patch };
          return { ...layouts, scientific: { ...scientific, keySound } };
        },
      }, { soundOnly: true });
    } finally {
      soundWrites--;
      syncKeySound();
    }
  }
  soundOn.addEventListener("change", () => {
    // Mute immediately even if storage is slow.
    if (!soundOn.checked) keyAudio.configure({ enabled: false });
    saveSound({ enabled: soundOn.checked });
  });
  touchSelect.addEventListener("change", () => saveSound({ touch: touchSelect.value }));
  surfaceSelect.addEventListener("change", () => saveSound({ surface: surfaceSelect.value }));
  for (const [control, key] of [[soundVolume, "volume"], [soundRelease, "release"]]) {
    control.addEventListener("input", () => showLevel(control));
    control.addEventListener("change", () => saveSound({ [key]: Number(control.value) }));
  }
  byId("resetKeySound").addEventListener("click", () => saveSound(keySoundDefaults));
  syncKeySound();

  function populateLanguageSelect() {
    if (!settingsLangSelect) return;
    const opts = [];
    for (const loc of LOCALE_META) {
      opts.push(el("option", { value: loc.code, text: loc.nativeName + " (" + loc.code + ")" }));
    }

    settingsLangSelect.replaceChildren(...opts);
  }
  populateLanguageSelect();

  const scrollPane = byId("settingsScroll");
  const sectionSelect = byId("settingsSectionSelect");
  const saveError = byId("settingsSaveError");
  function resetWarning() {
    scrollPane.querySelector(".modal-header").after(saveError);
  }
  saveError.addEventListener("settings-write-failed", event => {
    const target = event.detail;
    const row = target?.closest(".settings-category > *");
    if (!row || !scrollPane.contains(row) || !row.getClientRects().length) {
      resetWarning();
      return;
    }
    row.after(saveError);
    requestAnimationFrame(() => {
      if (!saveError.hidden && target === document.activeElement && row.nextElementSibling === saveError) {
        saveError.scrollIntoView({ block: "nearest" });
      }
    });
  });
  const sectionLinks = Array.from(settingsModal.querySelectorAll("[data-settings-target]"));
  // A single scroll surface leaves the whole dialog available for reading.
  // Navigation is an action. Do not turn the last choice into a selection
  // that prevents jumping to the same heading twice.
  function showSection(id) {
    const heading = byId("settings-" + id);
    if (!heading || !scrollPane.contains(heading)) return;
    const section = heading.closest(".settings-category");
    scrollPane.scrollTop += section.getBoundingClientRect().top - scrollPane.getBoundingClientRect().top;
    heading.focus({ preventScroll: true });
  }
  for (const link of sectionLinks) {
    const id = link.dataset.settingsTarget;
    link.addEventListener("click", () => showSection(id));
    const heading = byId("settings-" + id);
    const back = el("button", {
      type: "button", className: "settings-up", text: "↑",
      attrs: {
        "aria-label": t("modal.settings.backToSections"),
        "data-i18n-aria-label": "modal.settings.backToSections",
        "title": t("modal.settings.backToSections"),
        "data-i18n-title": "modal.settings.backToSections",
      },
    });
    const row = el("div", { className: "settings-heading" });
    heading.before(row);
    row.append(heading, back);
    back.addEventListener("click", () => {
      scrollPane.scrollTop = 0;
      const target = sectionSelect.getClientRects().length ? sectionSelect : link;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    });
  }
  // A collapsed native select emits change on every arrow or type-ahead
  // key. Give keyboard users a chance to reach the second item and beyond.
  let browsingSections = false;
  function jumpToSelection() {
    const id = sectionSelect.value;
    browsingSections = false;
    sectionSelect.value = "";
    if (id) showSection(id);
  }
  sectionSelect.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Enter" && browsingSections && sectionSelect.value) {
      event.preventDefault();
      jumpToSelection();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.key === " ") {
      browsingSections = false;
    } else if (event.key.length === 1 ||
        ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(event.key)) {
      browsingSections = true;
    }
  });
  sectionSelect.addEventListener("pointerdown", () => { browsingSections = false; });
  sectionSelect.addEventListener("blur", () => { browsingSections = false; });
  sectionSelect.addEventListener("change", () => {
    if (!browsingSections) jumpToSelection();
  });
  settingsModal.querySelectorAll("[data-settings-icon]").forEach(node => mountIcon(node, node.dataset.settingsIcon, 17));
  byId("settingsFormatLink").addEventListener("click", () => {
    showSection("appearance");
    settingsLangSelect.focus();
  });
  byId("settingsClearHistory").addEventListener("click", () => {
    closeModal(settingsModal);
    onClearHistory();
  });
  byId("settingsInstrumentLink").addEventListener("click", () => {
    closeModal(settingsModal);
    onOpenInstrumentSettings();
  });
  byId("holidayObservedSelect").addEventListener("change", event => {
    const mode = event.target.value;
    applyCalendarMutation(c => { c.observedMode = mode; });
  });
  byId("settingsIncludedHolidays").addEventListener("change", event => {
    const input = event.target;
    const holiday = input.dataset.holiday;
    if (!holiday) return;
    const included = input.checked;
    const preset = getSettings().dateCalendar.preset;
    applyCalendarMutation(c => {
      const excluded = new Set(c.excludedHolidays?.[preset] || []);
      if (included) excluded.delete(holiday);
      else excluded.add(holiday);
      c.excludedHolidays = { ...c.excludedHolidays, [preset]: [...excluded] };
    });
  });
  let holidayListKey = "";
  function syncHolidayRules(spec) {
    const rules = SETTINGS_HOLIDAYS[spec.preset] || [];
    byId("settingsHolidayRules").hidden = rules.length === 0;
    byId("holidayObservedSelect").value = spec.observedMode;
    const host = byId("settingsIncludedHolidays");
    const listKey = spec.preset + "/" + getCurrentLocale();
    if (listKey !== holidayListKey) {
      holidayListKey = listKey;
      host.replaceChildren(...rules.map(id => el("label", { className: "settings-toggle-row" }, [
        el("span", { text: t("holiday." + id) }),
        el("input", { type: "checkbox", className: "settings-checkbox", dataset: { holiday: id } }),
      ])));
    }
    const excluded = spec.excludedHolidays?.[spec.preset] || [];
    host.querySelectorAll("input").forEach(input => { input.checked = !excluded.includes(input.dataset.holiday); });
  }
  function syncFinishField() {
    const sciFinish = sciFinishChoice(getSettings());
    document.querySelectorAll("#settingsSciFinishToggle [data-sci-finish-choice]").forEach((btn) => {
      const on = btn.dataset.sciFinishChoice === sciFinish;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }

  async function syncDesktopAppKeyUi() {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!desktopAppKeyBox || typeof invoke !== "function") return;
    try {
      const st = await invoke("appkey_status");
      if (st && st.supported) {
        desktopAppKeyBox.classList.remove("hidden");
        if (appKey18Checkbox) appKey18Checkbox.checked = Boolean(st.enabled);
        if (appKey18Status) appKey18Status.textContent = t("modal.settings.appkeyHint");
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
      if (appKey18Status) appKey18Status.textContent = t("modal.settings.appkeyHint");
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
    if (modal === settingsModal) {
      resetWarning();
      scrollPane.scrollTop = 0;
    }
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
    const help = byId("sciContinuationHelp");
    help.hidden = getActiveTool() !== "scientific";
    if (!help.hidden) {
      const edit = getSettings().cardLayouts?.scientific?.postResultMode === "edit";
      const hint = byId(edit ? "afterResultEdit" : "afterResultAnswer");
      help.replaceChildren(
        el("strong", { text: t(edit ? "modal.settings.editFormula" : "modal.settings.useResult") }),
        " · ", ...Array.from(hint.childNodes, node => node.cloneNode(true)),
      );
    }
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
    syncKeySound();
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
    const dockMode = normalizeHistoryDockMode(settings.historyDock);
    document.querySelectorAll("#settingsDockModeToggle [data-dock-choice]").forEach((btn) => {
      const on = btn.dataset.dockChoice === dockMode;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    if (settingsTactileCheckbox) {
      settingsTactileCheckbox.checked = settings.tactileKeys !== false;
    }
    startScreen.value = sciStartChoice(settings);
    const editFormula = settings.cardLayouts?.scientific?.postResultMode === "edit";
    postResultSelect.value = editFormula ? "edit" : "answer";
    byId("afterResultAnswer").hidden = editFormula;
    byId("afterResultEdit").hidden = !editFormula;

    const miniMode = byId("settingsMiniModeSelect");
    if (miniMode) miniMode.value = settings.miniDefaultMode || "standard";
    syncFinishField();
    const instrument = getInstrumentSettings();
    byId("settingsInstrumentLink").hidden = !visibleSet.has("scientific");
    if (instrument) {
      byId("settingsAngleValue").textContent = instrument.angleUnit.toUpperCase();
      byId("settingsNumberValue").textContent = instrument.numberFormat;
      byId("settingsComplexValue").textContent = ({ real: "ℝ", rect: "a+bi", polar: "r∠θ" })[instrument.complexMode];
    }
    const host = document.documentElement.dataset.host;
    const native = host === "native_desktop";
    byId("launcherField").hidden = native && !/Windows/i.test(navigator.userAgent);
    const icon = launcherChoice(getSettings(), native);
    for (const btn of document.querySelectorAll("[data-launcher-choice]")) {
      const active = btn.dataset.launcherChoice === icon;
      btn.setAttribute("aria-pressed", String(active));
      btn.classList.toggle("active", active);
    }
    const hint = byId("launcherHint");
    hint.dataset.i18n = native ? "modal.settings.launcherWindows" : host === "single_file"
      ? "modal.settings.launcherFile" : "modal.settings.launcherWeb";
    hint.textContent = t(hint.dataset.i18n);
    const themePref = getThemePreference();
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
      btn.checked = on;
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

    byId("settingsFormatExample").textContent = formatLocaleNumber(12.5) + (activeLang === "ar" && activeDigits === "arabic-indic" ? "٪" : "%");
    byId("settingsFormatDigits").textContent = t(activeDigits === "arabic-indic" ? "modal.settings.digitsArabicIndic" : "modal.settings.digitsWestern");
    const weekdays = t("cal.shortWeekdays").split("|");
    weekendCustomFieldset.querySelectorAll("label span").forEach((label, i) => { label.textContent = weekdays[i]; });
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
    syncHolidayRules(spec);
    hijriBlock.classList.toggle("hidden", spec.preset !== "eg");
    hijriOffsetValue.textContent = String(spec.hijriOffsetDays);
    firstDaySelect.value = settings?.dateCalendar?.firstDayOfWeek === "sunday" ? "sunday" : "monday";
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
        attrs: { "aria-label": t("action.delete") + " " + h.name },
      });
      delBtn.addEventListener("click", async () => {
        await applyCalendarMutation(c => {
          c.customHolidays = (c.customHolidays || []).filter(x => x.id !== h.id);
        });
      });
      const dateText = h.kind === "yearly"
        ? String(h.month).padStart(2, "0") + "-" + String(h.day).padStart(2, "0") + " (" + t("modal.settings.customYearly") + ")"
        : h.date || "";
      return el("li", { className: "custom-holiday-row" }, [
        el("span", { className: "holiday-hit-name", text: h.name + " · " + dateText }),
        delBtn,
      ]);
    });
    customList.replaceChildren(...rows);
  }

  // Validate and enqueue the edit together. A slow first validation must not let
  // the second choice reach the persistent settings queue out of order.
  let calendarEdits = Promise.resolve();
  function applyCalendarMutation(mutator) {
    const commit = () => validateAndSaveCalendar(mutator);
    calendarEdits = calendarEdits.then(commit, commit);
    return calendarEdits;
  }

  async function validateAndSaveCalendar(mutator) {
    const next = structuredClone(getSettings());
    mutator(next.dateCalendar);
    const check = await engineCall("date.validate_calendar", { calendar: extractCalendarSpec(next) });
    if (check.ok !== "true") {
      weekendError.textContent = t("modal.settings.calendarError");
      weekendError.classList.remove("hidden");
      return false;
    }
    weekendError.classList.add("hidden");
    const saved = await updateSettings({
      dateCalendar: current => {
        mutator(current);
        return current;
      },
    });
    syncSettingsUi();
    return saved;
  }

  document.querySelectorAll("#settingsFocusPresetToggle [data-focus-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const choice = normalizeFocusProfile(btn.dataset.focusChoice);
      await updateSettings({ focusProfile: choice, visibleTools: [...FOCUS_PRESETS[choice].tools] });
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
      await updateSettings({ visibleTools: chosen, focusProfile: detectMatchingProfile(chosen) });
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsSciFinishToggle [data-sci-finish-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await updateSettings(sciFinishEdits(btn.dataset.sciFinishChoice));
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsDockModeToggle [data-dock-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await updateSettings({ historyDock: normalizeHistoryDockMode(btn.dataset.dockChoice) });
      syncSettingsUi();
    });
  });

  settingsTactileCheckbox?.addEventListener("change", async () => {
    await updateSettings({ tactileKeys: Boolean(settingsTactileCheckbox.checked) });
    syncSettingsUi();
  });

  postResultSelect.addEventListener("change", async () => {
    const postResultMode = postResultSelect.value === "edit" ? "edit" : "answer";
    postResultSelect.disabled = true;
    try {
      await updateSettings({
        cardLayouts: (layouts) => ({
          ...(layouts || {}),
          scientific: { ...(layouts?.scientific || {}), postResultMode },
        }),
      });
    } finally {
      postResultSelect.disabled = false;
      syncSettingsUi();
    }
  });

  startScreen.addEventListener("change", async () => {
    startScreen.disabled = true;
    try {
      await saveStartScreen(startScreen.value);
    } finally {
      startScreen.disabled = false;
      startScreen.value = sciStartChoice(getSettings());
    }
  });

  resetFocusDefaultsBtn?.addEventListener("click", async () => {
    await updateSettings({ focusProfile: "all", visibleTools: [], historyDock: "auto", tactileKeys: true });
    syncSettingsUi();
  });

  for (const btn of document.querySelectorAll("[data-launcher-choice]")) {
    btn.addEventListener("click", async () => {
      const edits = launcherEdits(btn.dataset.launcherChoice);
      if (edits) await updateSettings(edits);
      syncSettingsUi();
    });
  }
  document.querySelectorAll("#settingsThemeToggle [data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (typeof onSelectTheme === "function") {
        await onSelectTheme(btn.dataset.themeChoice);
      }
      syncSettingsUi();
    });
  });

  document.querySelectorAll("#settingsContrastToggle [data-contrast-choice]").forEach((btn) => {
    btn.addEventListener("change", async () => {
      if (typeof onSelectContrast === "function") await onSelectContrast(btn.dataset.contrastChoice);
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

  byId("settingsMiniModeSelect")?.addEventListener("change", async (event) => {
    await updateSettings({ miniDefaultMode: event.target.value });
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
        weekendError.textContent = t("modal.settings.weekendError");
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
    applyCalendarMutation(c => { c.hijriOffsetDays = Math.max(-2, (c.hijriOffsetDays || 0) - 1); });
  });
  byId("hijriOffsetPlusBtn").addEventListener("click", () => {
    applyCalendarMutation(c => { c.hijriOffsetDays = Math.min(2, (c.hijriOffsetDays || 0) + 1); });
  });

  firstDaySelect.addEventListener("change", async () => {
    const day = firstDaySelect.value === "sunday" ? "sunday" : "monday";
    await applyCalendarMutation(c => { c.firstDayOfWeek = day; });
  });

  historyModeAutoBtn?.addEventListener("click", async () => {
    await updateSettings({ historyMode: "auto" });
    syncSettingsUi();
  });

  historyModeManualBtn?.addEventListener("click", async () => {
    await updateSettings({ historyMode: "manual" });
    syncSettingsUi();
  });

  historyRetentionSelect?.addEventListener("change", async () => {
    const val = historyRetentionSelect.value;
    await updateSettings({ historyRetentionDays: val === "forever" ? null : Number(val) });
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
      customError.textContent = t("modal.settings.holidayError");
      customError.classList.remove("hidden");
      return;
    }
    const parts = dateVal.split("-").map(Number);
    const next = structuredClone(getSettings());
    const ids = new Set((next.dateCalendar.customHolidays || []).map(h => h.id));
    let id;
    do {
      const [word] = crypto.getRandomValues(new Uint32Array(1));
      id = "c-" + word.toString(16).padStart(8, "0");
    } while (ids.has(id));
    const entry = customYearly.checked
      ? { id, name, kind: "yearly", month: parts[1], day: parts[2] }
      : { id, name, kind: "date", date: dateVal };
    next.dateCalendar.customHolidays = [...(next.dateCalendar.customHolidays || []), entry];
    const check = await engineCall("date.validate_calendar", { calendar: extractCalendarSpec(next) });
    if (check.ok !== "true") {
      customError.textContent = t("modal.settings.holidayError");
      customError.classList.remove("hidden");
      return;
    }
    customError.classList.add("hidden");
    const saved = await updateSettings({ dateCalendar: c => ({
      ...c, customHolidays: [...(c.customHolidays || []), entry],
    }) });
    if (!saved) return;
    customName.value = "";
    customDate.value = "";
    customYearly.checked = false;
    syncSettingsUi();
  });

  byId("resetLayoutBtn").addEventListener("click", async () => {
    if (await resetCardLayouts()) byId("layoutStatusText").textContent = t("modal.settings.layoutReset");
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

  onBackdropDismiss(settingsModal, () => closeModal(settingsModal));
  onBackdropDismiss(aboutModal, () => closeModal(aboutModal));
  onBackdropDismiss(shortcutsModal, () => closeModal(shortcutsModal));

  function closeAnyModal() {
    let closed = false;
    if (closeModal(shortcutsModal)) closed = true;
    if (closeModal(settingsModal)) closed = true;
    if (closeModal(aboutModal)) closed = true;
    return closed;
  }

  return {
    openSettings: section => {
      syncSettingsUi();
      openModal(settingsModal, document.activeElement);
      if (section === "diagnostics") showSection(section);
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

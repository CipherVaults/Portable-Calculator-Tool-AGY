/* Portable Calculator Tool — Date & Countdown Instrument (All 6 DCT Modes)
 * - Countdown: Live clock OR Custom start date/time, protected saved countdowns with theme-matched confirmation dialog,
 *   8 WCAG AA-safe named marks/glyphs, Attach Note, Duplicate, Delete, and 42-cell mini calendar
 * - Date Difference, Add / Subtract, Business Days, Age, Date Info: ArtCraft 05B dynamic header & mode switcher
 * - Zero history spam: ticks/restores/partial date-input keystrokes never auto-save; complete date commits & manual saves deduplicated
 */

import { engineCall } from "../engine.js";
import {
  byId,
  clearCardFieldErrors,
  clearFieldError,
  copyToClipboard,
  el,
  renderErrorResult,
  renderInlineResult,
  renderSingleLiveResult,
  renderTraceList,
  setFieldError,
  toggleInputSign,
  onBackdropDismiss,
  trapTabKey,
} from "../dom.js";
import { addPresentation, agePresentation, betweenPresentation, businessPresentation, countdownPresentation, holidayLabel, infoPresentation } from "./date-presentation.js";
import { formatLocaleNumber, tp, getCurrentLocale, localizeDigits, onLocaleChange, t } from "../i18n.js";
import { createMiniCalendar } from "../calendar-ui.js";
import { NAMED_MARKS, formatMarkOptionLabel, getMarkMeta } from "../marks.js";
import { extractCalendarSpec, formatCalendarSummary, loadNote } from "../storage.js";
import { byteLengthUtf8, MAX_COUNTDOWNS } from "../storage-core.js";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const AUTO_CD_TITLE_RE = /^Countdown \d{4}-\d{2}-\d{2}$/;
const DATE_DEDUP_WINDOW_MS = 1500;
const AUTO_DEDUP_WINDOW_MS = 2300;

const DCT_MODES = ["countdown", "between", "add", "business", "age", "info"];
const DCT_HEADER_KEYS = {
  countdown: ["date.countdown.title", "date.countdown.subtitle"],
  between: ["date.between.title", "date.between.subtitle"],
  add: ["date.add.title", "date.add.subtitle"],
  business: ["date.business.title", "date.business.subtitle"],
  age: ["date.age.title", "date.age.subtitle"],
  info: ["date.info.title", "date.info.subtitle"],
};

function pad2(n) {
  return String(n).padStart(2, "0");
}

function pad4(n) {
  return String(n).padStart(4, "0");
}

export function getLocalTodayIso() {
  const d = new Date();
  return pad4(d.getFullYear()) + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function getLocalNowMoment() {
  const d = new Date();
  return {
    date: pad4(d.getFullYear()) + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()),
    time: pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()),
    utcOffsetMinutes: -Math.round(d.getTimezoneOffset()),
  };
}

function getTargetUtcOffsetMinutes(dateIso, timeStr) {
  const parts = dateIso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return -Math.round(new Date().getTimezoneOffset());
  }
  const timeParts = (timeStr || "00:00:00").split(":").map(Number);
  const d = new Date(2000, 0, 1, timeParts[0] || 0, timeParts[1] || 0, timeParts[2] || 0, 0);
  d.setFullYear(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(d.getTime())) {
    return -Math.round(new Date().getTimezoneOffset());
  }
  return -Math.round(d.getTimezoneOffset());
}

function syncDateEmptyClass(input) {
  if (!input) return;
  input.classList.toggle("date-empty", !input.value);
}

function addDaysToIso(baseIso, deltaDays) {
  const [y, m, d] = baseIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return pad4(dt.getUTCFullYear()) + "-" + pad2(dt.getUTCMonth() + 1) + "-" + pad2(dt.getUTCDate());
}

function makeCountdownId() {
  return "cd-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

function normalizeStartTimeForEngine(rawTime) {
  const trimmed = (rawTime || "").trim();
  if (!trimmed) return "00:00:00";
  return trimmed.length === 5 ? trimmed + ":00" : trimmed;
}

function isProtectedSavedCountdown(item) {
  if (!item) return false;
  if (item.note) return true;
  const title = (item.title || "").trim();
  return title.length > 0 && !AUTO_CD_TITLE_RE.test(title);
}

export function initDateTool({
  getSettings,
  getCountdowns,
  adoptCountdowns,
  saveCountdowns,
  recordHistory,
  scheduleAutoSave,
  cancelAutoSave,
  openSettings,
  openNoteEditor,
  onCountdownsChanged,
  onModeChanged,
  onUpdateConfirmPref,
}) {
  const copyTexts = {
    countdown: "",
    between: "",
    add: "",
    business: "",
    age: "",
    info: "",
  };
  const stepTexts = {
    countdown: "",
    between: "",
    add: "",
    business: "",
    age: "",
    info: "",
  };

  // Keep the characters of an ISO date, a signed offset or a calculation
  // together. Leave surrounding Arabic prose and event names in reading order.
  function isolateDateNumbers(node) {
    if (!node || node.childElementCount || getCurrentLocale() !== "ar") return;
    const text = node.textContent;
    const tokens = text.split(/([+−-]?[0-9٠-٩]+(?:[.,:٬٫-][0-9٠-٩]+)*(?: +(?:[+−=×÷→-] +)?[+−-]?[0-9٠-٩]+(?:[.,:٬٫-][0-9٠-٩]+)*)*)/);
    if (tokens.length < 2) return;
    node.replaceChildren(...tokens.map((token, index) =>
      index % 2 ? el("bdi", { className: "date-number", text: token }) : token));
  }

  function displayWorkedResult(mode, r, view, resultNode, traceNode, liveNode) {
    const lines = getCurrentLocale() === "en" ? r.traceLines : view.trace;
    if (resultNode) renderInlineResult(resultNode, view.main, view.details, view.warning);
    renderTraceList(traceNode, lines);
    if (getCurrentLocale() === "ar") {
      const written = resultNode || byId("infoResult");
      written.querySelectorAll(".result-value, .result-sub, .info-val").forEach(isolateDateNumbers);
      traceNode.querySelectorAll("li").forEach(isolateDateNumbers);
    }
    if (liveNode) renderSingleLiveResult(liveNode, view.live);
    copyTexts[mode] = getCurrentLocale() === "en" ? r.copyText :
      [view.main, ...view.details, ...(view.copyDetails || []), view.warning].filter(Boolean).join("\n");
    stepTexts[mode] = [...lines, "→ " + view.live].join("\n");
  }

  const lastRecordedByCalc = new Map();
  const lastAutoScheduledByCalc = new Map();

  let currentDctMode = "countdown";
  let addMode = "add";
  let ageLeapRule = "feb28";
  let bizPickTarget = "start";
  let cdStartMode = "live";
  let activeCountdownId = null;
  let countdownRestored = false;
  let countdownTimer = null;
  let countdownSeq = 0;

  function clearDedupFor(calculator) {
    lastRecordedByCalc.delete(calculator);
    lastAutoScheduledByCalc.delete(calculator);
  }

  async function commitDateHistory(cardKey, payload, { record = false, allowAutoSave = false } = {}) {
    const nowMs = Date.now();
    const calc = payload.calculator;
    const expr = payload.expression;
    if (record) {
      cancelAutoSave(cardKey);
      lastAutoScheduledByCalc.delete(calc);
      const prev = lastRecordedByCalc.get(calc);
      if (prev && prev.expression === expr && nowMs - prev.atMs < DATE_DEDUP_WINDOW_MS) {
        return;
      }
      lastRecordedByCalc.set(calc, { expression: expr, atMs: nowMs });
      await recordHistory({ ...payload, savedBy: "manual" });
    } else if (allowAutoSave) {
      const prevRec = lastRecordedByCalc.get(calc);
      if (prevRec && prevRec.expression === expr && nowMs - prevRec.atMs < DATE_DEDUP_WINDOW_MS) {
        return;
      }
      const prevAuto = lastAutoScheduledByCalc.get(calc);
      if (prevAuto && prevAuto.expression === expr && nowMs - prevAuto.atMs < AUTO_DEDUP_WINDOW_MS) {
        return;
      }
      lastAutoScheduledByCalc.set(calc, { expression: expr, atMs: nowMs });
      scheduleAutoSave(cardKey, payload);
    }
  }

  function syncDctHeader(mode) {
    const [titleKey, subKey] = DCT_HEADER_KEYS[mode] || DCT_HEADER_KEYS.countdown;
    const titleEl = byId("dctHeaderTitle");
    const subEl = byId("dctHeaderSub");
    if (titleEl) {
      titleEl.dataset.i18n = titleKey;
      titleEl.textContent = t(titleKey);
    }
    if (subEl) {
      subEl.dataset.i18n = subKey;
      subEl.textContent = t(subKey);
    }
  }

  // Bind all ± sign toggle buttons inside Date view
  document.querySelectorAll("#tool-date .sign-toggle-btn[data-sign-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = byId(btn.dataset.signTarget);
      toggleInputSign(inp);
    });
  });

  // Update date-empty visual class on all date/time inputs
  document.querySelectorAll("#tool-date input[type='date'], #tool-date input[type='time']").forEach((inp) => {
    syncDateEmptyClass(inp);
    inp.addEventListener("input", () => syncDateEmptyClass(inp));
    inp.addEventListener("change", () => syncDateEmptyClass(inp));
  });

  function refreshCalendarSummaries() {
    const summary = formatCalendarSummary(getSettings());
    const addText = byId("addCalendarSummaryText");
    const bizText = byId("bizCalendarSummaryText");
    if (addText) addText.textContent = summary;
    if (bizText) bizText.textContent = summary;
  }

  byId("addCalendarEditBtn")?.addEventListener("click", openSettings);
  byId("bizCalendarEditBtn")?.addEventListener("click", openSettings);

  // =========================================================================
  // 1. COUNTDOWN (Live / Custom Start + Protected Saved Items + Confirm Modal)
  // =========================================================================
  const cdSelect = byId("cdSavedSelect");
  const cdNewBtn = byId("cdNewBtn");
  const cdDupBtn = byId("cdDuplicateBtn");
  const cdNoteBtn = byId("cdNoteBtn");
  const cdForgetBtn = byId("cdForgetBtn");
  const cdMarkSelect = byId("cdMarkSelect");
  const cdNoteChip = byId("cdNoteChip");
  const cdLabel = byId("cdLabel");
  const cdTarget = byId("cdTarget");
  const cdTime = byId("cdTime");
  const cdStartNowBtn = byId("cdStartNowBtn");
  const cdStartCustomBtn = byId("cdStartCustomBtn");
  const cdCustomStartRow = byId("cdCustomStartRow");
  const cdStartDate = byId("cdStartDate");
  const cdStartTime = byId("cdStartTime");
  const cdClock = byId("cdClock");
  const cdPhase = byId("cdPhase");
  const cdMarkBadge = byId("cdMarkBadge");
  const cdStatus = byId("cdStatus");
  const cdTrace = byId("cdTrace");
  const cdDetails = byId("cdDetails");
  const cdDetailsBtn = byId("cdDetailsBtn");
  const cdAnnouncement = byId("cdAnnouncement");
  const wideCountdown = window.matchMedia("(min-width: 960px)");
  let showDetails = null;
  let lastPhase = "";
  function syncDetails() {
    const available = !cdPhase.classList.contains("hidden");
    cdDetailsBtn.classList.toggle("hidden", !available);
    cdDetails.hidden = !available || !(showDetails ?? wideCountdown.matches);
    cdDetailsBtn.setAttribute("aria-expanded", String(!cdDetails.hidden));
    const key = cdDetails.hidden ? "date.countdown.showDetails" : "date.countdown.hideDetails";
    cdDetailsBtn.dataset.i18n = key;
    cdDetailsBtn.textContent = t(key);
  }
  cdDetailsBtn.addEventListener("click", () => {
    showDetails = cdDetails.hidden;
    syncDetails();
  });
  wideCountdown.addEventListener("change", syncDetails);
  const cdResult = byId("cdResult");
  const cdCopyStepsBtn = byId("copyStepsCdBtn");
  const cdFromNowClock = byId("cdFromNowClock");
  const railCountdownsList = byId("railCountdownsList");
  const dockCountdownsList = byId("dockCountdownsList");
  const railNewCountdownBtn = byId("railNewCountdownBtn");
  const cdSegDays = byId("cdSegDays");
  const cdSegHours = byId("cdSegHours");
  const cdSegMinutes = byId("cdSegMinutes");
  const cdSegSeconds = byId("cdSegSeconds");

  // Theme-Matched Saved Countdown Modification Confirmation Modal
  const confirmModal = byId("confirmCountdownModal");
  const confirmCard = confirmModal?.querySelector(".modal-card") || null;
  const confirmBody = byId("cdConfirmBody");
  const confirmDontShow = byId("cdConfirmDontShow");
  const confirmDeleteBtn = byId("cdConfirmDeleteBtn");
  const confirmUpdateBtn = byId("cdConfirmUpdateBtn");
  const confirmNewBtn = byId("cdConfirmNewBtn");
  const confirmCancelBtn = byId("cdConfirmCancelBtn");
  const confirmCloseXBtn = byId("cdConfirmCloseXBtn");

  let pendingConfirm = null;

  function closeConfirmModal(choice) {
    if (!pendingConfirm) return;
    const { resolve, opener } = pendingConfirm;
    pendingConfirm = null;
    const dontShowAgain = Boolean(confirmDontShow?.checked);
    confirmModal?.classList.add("hidden");
    if (opener && opener.isConnected && typeof opener.focus === "function") {
      opener.focus();
    }
    resolve({ choice, dontShowAgain });
  }

  function renderConfirmation(savedItem, removing) {
    byId("cdConfirmTitle").textContent = t(removing ? "date.countdown.deleteTitle" : "date.countdown.confirmTitle");
    const key = removing ? (savedItem.note ? "date.countdown.deleteWithNote" : "date.countdown.deleteBody")
      : "date.countdown.confirmBody";
    const [start, end] = t(key).split("{{name}}");
    confirmBody.replaceChildren(start, el("bdi", { text: savedItem.title || "" }), end || "");
    confirmDontShow.closest("label").hidden = removing;
    confirmNewBtn.hidden = confirmUpdateBtn.hidden = removing;
    confirmDeleteBtn.hidden = !removing;
  }

  function openConfirmCountdownModal(savedItem, trigger, removing = false) {
    if (!confirmModal) {
      return Promise.resolve({ choice: "cancel", dontShowAgain: false });
    }
    if (pendingConfirm) {
      closeConfirmModal("cancel");
    }
    renderConfirmation(savedItem, removing);
    if (confirmDontShow) {
      confirmDontShow.checked = false;
    }
    const opener = trigger || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
    confirmModal.classList.remove("hidden");
    (removing ? confirmCancelBtn : confirmUpdateBtn).focus();
    return new Promise((resolve) => {
      pendingConfirm = { resolve, opener, savedItem, removing };
    });
  }

  confirmDeleteBtn.addEventListener("click", () => closeConfirmModal("delete"));
  confirmUpdateBtn?.addEventListener("click", () => closeConfirmModal("update"));
  confirmNewBtn?.addEventListener("click", () => closeConfirmModal("new"));
  confirmCancelBtn?.addEventListener("click", () => closeConfirmModal("cancel"));
  confirmCloseXBtn?.addEventListener("click", () => closeConfirmModal("cancel"));
  onBackdropDismiss(confirmModal, () => closeConfirmModal("cancel"));
  confirmModal?.addEventListener("keydown", (ev) => {
    if (confirmCard) trapTabKey(confirmCard, ev);
  });
  document.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key === "Escape" && pendingConfirm) {
        ev.preventDefault();
        ev.stopPropagation();
        closeConfirmModal("cancel");
      }
    },
    true
  );

  function setCountdownSegments(days, hours, minutes, seconds) {
    if (cdSegDays) {
      cdSegDays.textContent = days;
      cdSegDays.classList.toggle("long-days", String(days).length > 3);
    }
    if (cdSegHours) cdSegHours.textContent = hours;
    if (cdSegMinutes) cdSegMinutes.textContent = minutes;
    if (cdSegSeconds) cdSegSeconds.textContent = seconds;
  }

  function updateFromNowClock() {
    if (!cdFromNowClock) return;
    if (cdStartMode === "custom") {
      const startDate = cdStartDate?.value.trim() || "";
      const startTime = cdStartTime?.value.trim() || "";
      const stamp = startDate ? startDate + (startTime ? " " + startTime : "") : "—";
      cdFromNowClock.replaceChildren(
        el("span", { className: "cd-from-prose", text: t("date.countdown.fromCustom") }),
        el("span", { className: "cd-from-sep", text: " · ", attrs: { "aria-hidden": "true" } }),
        el("span", { className: "cd-from-stamp num-ltr", text: localizeDigits(stamp) })
      );
      return;
    }
    const now = getLocalNowMoment();
    // Prose stays in the UI font and reading direction; only the timestamp is isolated LTR monospace.
    cdFromNowClock.replaceChildren(
      el("span", { className: "cd-from-prose", text: t("date.countdown.fromNow") }),
      el("span", { className: "cd-from-sep", text: " · ", attrs: { "aria-hidden": "true" } }),
      el("span", { className: "cd-from-stamp num-ltr", text: localizeDigits(now.date + " " + now.time) })
    );
  }

  function applyStartModeUi(mode) {
    cdStartMode = mode === "custom" ? "custom" : "live";
    const isCustom = cdStartMode === "custom";
    if (cdStartNowBtn) {
      cdStartNowBtn.classList.toggle("active", !isCustom);
      cdStartNowBtn.setAttribute("aria-pressed", String(!isCustom));
    }
    if (cdStartCustomBtn) {
      cdStartCustomBtn.classList.toggle("active", isCustom);
      cdStartCustomBtn.setAttribute("aria-pressed", String(isCustom));
    }
    if (cdCustomStartRow) {
      cdCustomStartRow.classList.toggle("hidden", !isCustom);
    }
    updateFromNowClock();
  }

  updateFromNowClock();
  window.setInterval(() => {
    if (cdStartMode === "live") updateFromNowClock();
  }, 1000);

  function populateMarkSelect() {
    if (!cdMarkSelect) return;
    const selected = cdMarkSelect.value;
    const opts = [el("option", { value: "", text: formatMarkOptionLabel(null) })];
    for (const m of NAMED_MARKS) {
      opts.push(el("option", { value: m.id, text: formatMarkOptionLabel(m) }));
    }
    cdMarkSelect.replaceChildren(...opts);
    cdMarkSelect.value = selected;
  }
  populateMarkSelect();

  function getActiveCountdownItem() {
    const items = getCountdowns().items || [];
    return items.find((it) => it.id === activeCountdownId) || null;
  }

  function hasWrittenCountdownName() {
    const label = cdLabel.value.trim();
    return label.length > 0 && !AUTO_CD_TITLE_RE.test(label);
  }

  function currentCountdownProposal(overrides = {}) {
    return {
      target: overrides.target !== undefined ? overrides.target : cdTarget.value.trim(),
      time: overrides.time !== undefined ? overrides.time : cdTime.value.trim(),
      startMode: overrides.startMode !== undefined ? overrides.startMode : cdStartMode,
      startDate: overrides.startDate !== undefined ? overrides.startDate : (cdStartDate?.value.trim() || ""),
      startTime: overrides.startTime !== undefined ? overrides.startTime : (cdStartTime?.value.trim() || ""),
    };
  }

  function countdownDiffersFromSaved(item, proposed) {
    if (!item) return false;
    const savedTarget = item.targetDate || "";
    const savedTime = item.targetTime || "";
    const savedStartMode = item.startDate ? "custom" : "live";
    const savedStartDate = item.startDate || "";
    const savedStartTime = item.startTime || "";
    if (proposed.target !== savedTarget) return true;
    if (proposed.time !== savedTime) return true;
    if (proposed.startMode !== savedStartMode) return true;
    if (proposed.startMode === "custom") {
      if (proposed.startDate !== savedStartDate || proposed.startTime !== savedStartTime) {
        return true;
      }
    }
    return false;
  }

  function applyCountdownItemToForm(item) {
    showCountdownIssue();
    cdLabel.value = item?.title || "";
    cdTarget.value = item?.targetDate || "";
    cdTime.value = item?.targetTime || "";
    if (cdMarkSelect) cdMarkSelect.value = item?.mark || "";
    if (item?.startDate) {
      if (cdStartDate) cdStartDate.value = item.startDate;
      if (cdStartTime) cdStartTime.value = item.startTime || "";
      applyStartModeUi("custom");
    } else {
      if (cdStartDate) cdStartDate.value = "";
      if (cdStartTime) cdStartTime.value = "";
      applyStartModeUi("live");
    }
    syncDateEmptyClass(cdTarget);
    syncDateEmptyClass(cdTime);
    syncDateEmptyClass(cdStartDate);
    syncDateEmptyClass(cdStartTime);
    syncActiveCountdownBadge();
  }

  function applyProposalToForm(proposed) {
    cdTarget.value = proposed.target || "";
    cdTime.value = proposed.time || "";
    if (cdStartDate) cdStartDate.value = proposed.startMode === "custom" ? (proposed.startDate || "") : "";
    if (cdStartTime) cdStartTime.value = proposed.startMode === "custom" ? (proposed.startTime || "") : "";
    applyStartModeUi(proposed.startMode);
    syncDateEmptyClass(cdTarget);
    syncDateEmptyClass(cdTime);
    syncDateEmptyClass(cdStartDate);
    syncDateEmptyClass(cdStartTime);
  }

  async function guardProtectedCountdownChange({ trigger = null, proposed, onUpdateSaved, onStartNew }) {
    const active = getActiveCountdownItem();
    const needsGuard =
      Boolean(active) &&
      isProtectedSavedCountdown(active) &&
      countdownDiffersFromSaved(active, proposed) &&
      getSettings()?.confirmCountdownEdit !== false;

    if (!needsGuard) {
      await onUpdateSaved();
      return "update";
    }

    const { choice, dontShowAgain } = await openConfirmCountdownModal(active, trigger);
    if (choice === "cancel") {
      applyCountdownItemToForm(active);
      await runCountdown(false, false, false);
      return "cancel";
    }
    if (dontShowAgain) {
      await onUpdateConfirmPref?.(false);
    }
    if (choice === "new") {
      activeCountdownId = makeCountdownId();
      countdownRestored = false;
      cdLabel.value = "";
      if (cdMarkSelect) cdMarkSelect.value = "";
      await onStartNew();
      return "new";
    }
    await onUpdateSaved();
    return "update";
  }

  function buildCountdownDateMarksMap() {
    const map = new Map();
    const items = getCountdowns().items || [];
    for (const item of items) {
      if (!item.targetDate) continue;
      const meta = getMarkMeta(item.mark);
      if (!meta) continue;
      // Active countdown takes precedence on shared dates
      if (!map.has(item.targetDate) || item.id === activeCountdownId) {
        map.set(item.targetDate, {
          glyph: meta.glyph,
          className: meta.className,
          title: meta.glyph + " " + t(meta.labelKey) + ": " + item.title,
        });
      }
    }
    return map;
  }

  const cdCal = createMiniCalendar({
    titleEl: byId("cdCalTitle"),
    weekdaysEl: byId("cdCalWeekdays"),
    gridEl: byId("cdCalGrid"),
    prevBtn: byId("cdCalPrevBtn"),
    nextBtn: byId("cdCalNextBtn"),
    todayBtn: byId("cdCalTodayBtn"),
    getSettings,
    getTodayIso: getLocalTodayIso,
    getSelection: () => {
      const startIso = cdStartMode === "custom" ? (cdStartDate?.value.trim() || "") : "";
      const targetIso = cdTarget.value.trim();
      if (startIso && targetIso) {
        return {
          singleDate: null,
          rangeStart: startIso,
          rangeEnd: targetIso,
        };
      }
      return {
        singleDate: targetIso || null,
        rangeStart: targetIso || null,
        rangeEnd: targetIso || null,
      };
    },
    getDateMarks: buildCountdownDateMarksMap,
    onPickDate: async (dateIso) => {
      const proposed = currentCountdownProposal({ target: dateIso });
      await guardProtectedCountdownChange({
        proposed,
        onUpdateSaved: async () => {
          applyProposalToForm(proposed);
          countdownRestored = false;
          if (getActiveCountdownItem() || hasWrittenCountdownName()) {
            await persistActiveCountdown();
          } else {
            renderCountdownSelect();
          }
          await runCountdown(false, false, true);
        },
        onStartNew: async () => {
          applyProposalToForm(proposed);
          renderCountdownSelect();
          await runCountdown(false, false, true);
        },
      });
    },
  });

  function syncActiveCountdownBadge() {
    const active = getActiveCountdownItem();
    const markId = cdMarkSelect ? cdMarkSelect.value || null : active?.mark || null;
    const meta = getMarkMeta(markId);
    if (cdMarkBadge) {
      if (meta) {
        cdMarkBadge.textContent = meta.glyph + " " + t(meta.labelKey);
        cdMarkBadge.className = "cd-mark-badge " + meta.className;
      } else {
        cdMarkBadge.textContent = "";
        cdMarkBadge.className = "cd-mark-badge hidden";
      }
    }
    if (cdNoteBtn) {
      cdNoteBtn.dataset.i18n = active?.note ? "action.editNote" : "action.addNote";
      cdNoteBtn.textContent = t(cdNoteBtn.dataset.i18n);
    }
    if (cdNoteChip) {
      if (active && active.note && active.note.headline) {
        cdNoteChip.replaceChildren(t("note.chipPrefix") + " ", el("bdi", { text: active.note.headline }));
        cdNoteChip.classList.remove("hidden");
      } else {
        cdNoteChip.textContent = "";
        cdNoteChip.classList.add("hidden");
      }
    }
  }

  function renderCountdownSelect() {
    const doc = getCountdowns();
    const items = Array.isArray(doc.items) ? doc.items : [];
    const options = [];
    cdSelect.classList.toggle("hidden", !items.length);
    if (items.length === 0) {
      options.push(el("option", { value: "", text: t("date.countdown.noneSaved") }));
    } else {
      for (const item of items) {
        const meta = getMarkMeta(item.mark);
        const prefix = meta ? meta.glyph + " " : "";
        const startPrefix = item.startDate ? item.startDate + " → " : "";
        const suffix = item.targetTime ? " " + item.targetTime : "";
        const noteTag = item.note ? " · " + t("action.noteAttached") : "";
        options.push(
          el("option", {
            value: item.id,
            text: prefix + item.title + " · " + startPrefix + item.targetDate + suffix + noteTag,
          })
        );
      }
    }
    if (items.length) {
      options.unshift(el("option", { value: "", text: t("date.countdown.savedLabel"), attrs: { disabled: "true" } }));
    }
    cdSelect.replaceChildren(...options);
    const activeSaved = items.find((it) => it.id === activeCountdownId) || null;
    if (activeSaved) {
      cdSelect.value = activeSaved.id;
    } else {
      cdSelect.value = "";
    }
    const hasActiveSaved = Boolean(activeSaved) && !pendingRecovery;
    cdForgetBtn.disabled = !hasActiveSaved;
    if (cdDupBtn) cdDupBtn.disabled = !hasActiveSaved;
    if (cdNoteBtn) cdNoteBtn.disabled = Boolean(pendingRecovery) || (!hasActiveSaved && !ISO_DATE_RE.test(cdTarget.value.trim()));
    syncActiveCountdownBadge();
    renderRailCountdowns(items);
  }

  function renderRailCountdowns(items) {
    const list = Array.isArray(items) ? items : [];
    onCountdownsChanged?.(list.length);

    if (dockCountdownsList) {
      if (list.length === 0) {
        dockCountdownsList.replaceChildren(
          el("div", { className: "history-empty", text: t("rail.noSavedCountdowns") })
        );
      } else {
        const dockCards = list.map((item) => {
          const meta = getMarkMeta(item.mark);
          const isActive = item.id === activeCountdownId;
          const tagLabel = (meta ? meta.glyph + " " + t(meta.labelKey) : t("nav.countdown"))
            + (isActive ? " · " + t("date.countdown.phaseActive") : "");
          const dateLine =
            (item.startDate ? item.startDate + " → " : "") +
            item.targetDate +
            (item.targetTime ? " · " + item.targetTime : "");
          const openBtn = el("button", {
            type: "button",
            className: "hcard-replay-btn",
            text: t("palette.hintOpen") + " ↗",
          });
          const activate = () => {
            setActiveMode("countdown");
            cdSelect.value = item.id;
            cdSelect.dispatchEvent(new Event("change", { bubbles: true }));
          };
          openBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            activate();
          });
          const card = el(
            "div",
            {
              className: isActive ? "history-item dock-cd-card is-latest" : "history-item dock-cd-card",
            },
            [
              el("div", { className: "history-card-head" }, [
                el("span", {
                  className: meta ? "history-calc " + meta.className : "history-calc",
                  text: tagLabel,
                }),
                el("span", { className: "dock-cd-star", text: isActive ? "★" : "☆", attrs: { "aria-hidden": "true" } }),
              ]),
              el("div", { className: "history-card-body" }, [
                el("div", {
                  className: "history-inputs num-ltr",
                  text: dateLine,
                }),
                el("div", { className: "history-result dock-cd-title", text: item.title, attrs: { dir: "auto" } }),
              ]),
              el("div", { className: "history-card-foot" }, [
                el("span", { className: "history-time", text: item.note?.headline || item.targetDate }),
                openBtn,
              ]),
            ]
          );
          card.addEventListener("click", activate);
          return card;
        });
        dockCountdownsList.replaceChildren(...dockCards);
      }
    }

    if (!railCountdownsList) return;
    if (list.length === 0) {
      railCountdownsList.replaceChildren(
        el("div", { className: "rail-cd-empty", text: t("rail.noSavedCountdowns") })
      );
      return;
    }
    const rows = list.map((item) => {
      const meta = getMarkMeta(item.mark);
      const isActive = item.id === activeCountdownId;
      const dateSpanText =
        (item.startDate ? item.startDate + " → " : "") +
        item.targetDate +
        (item.targetTime ? " " + item.targetTime : "");
      const metaParts = [
        el("span", { className: "num-ltr", text: dateSpanText }),
      ];
      if (meta) {
        metaParts.unshift(
          el("span", { className: meta.className, text: meta.glyph + " " + t(meta.labelKey) })
        );
      }
      const btn = el(
        "button",
        {
          type: "button",
          className: isActive ? "rail-cd-item is-active" : "rail-cd-item",
        },
        [
          el("span", { className: "rail-cd-title", text: item.title, attrs: { dir: "auto" } }),
          el("span", { className: "rail-cd-meta" }, metaParts),
        ]
      );
      btn.addEventListener("click", () => {
        setActiveMode("countdown");
        cdSelect.value = item.id;
        cdSelect.dispatchEvent(new Event("change", { bubbles: true }));
        byId("card-countdown")?.scrollIntoView({ block: "nearest" });
      });
      return btn;
    });
    railCountdownsList.replaceChildren(...rows);
  }

  railNewCountdownBtn?.addEventListener("click", () => {
    cdNewBtn?.click();
    byId("card-countdown")?.scrollIntoView({ block: "nearest" });
  });

  let countdownWrites = Promise.resolve();
  let pendingRecovery = null;
  let notice = null;
  const writeWarning = byId("cdWriteWarning");
  const reviewSaved = byId("cdReviewSaved");
  const copyDraft = byId("cdSaveNew");

  function showCountdownIssue(key = null, latest = null) {
    notice = key;
    pendingRecovery = latest;
    writeWarning.hidden = !key || key === "date.countdown.longName";
    reviewSaved.hidden = !latest;
    copyDraft.hidden = !latest || !ISO_DATE_RE.test(cdTarget.value);
    const message = key ? t(key, { limit: formatLocaleNumber(key === "date.countdown.full" ? MAX_COUNTDOWNS : 200) }) : "";
    byId("cdWriteMessage").textContent = writeWarning.hidden ? "" : message;
    if (key === "date.countdown.longName") setFieldError(cdLabel, message);
    else clearFieldError(cdLabel);
    if (latest) renderCountdownSelect();
  }

  // Changing the label can blur the field just before Note or Duplicate.
  // Capture its values now, then use our last committed row as the base.
  function queueCountdownWrite(work) {
    countdownWrites = countdownWrites.then(work).catch(() => {
      showCountdownIssue("date.countdown.writeFailed");
      return null;
    });
    return countdownWrites;
  }

  async function storeCountdown(edit) {
    const result = await saveCountdowns(edit);
    if (!result.document) {
      const errors = {
        full: "date.countdown.full", changed: "date.countdown.changed",
        read_only: "date.countdown.readOnly", unconfirmed: "date.countdown.unconfirmed",
      };
      showCountdownIssue(errors[result.error] || "date.countdown.writeFailed", result.latest);
      return null;
    }
    showCountdownIssue();
    renderCountdownSelect();
    return result.document;
  }

  reviewSaved.addEventListener("click", () => {
    if (!pendingRecovery) return;
    const doc = pendingRecovery;
    adoptCountdowns(doc);
    const active = getActiveCountdownItem() || doc.items[0] || null;
    activeCountdownId = active?.id || null;
    countdownRestored = Boolean(active);
    applyCountdownItemToForm(active);
    renderCountdownSelect();
    runCountdown(false, false, false);
    cdLabel.focus();
  });

  copyDraft.addEventListener("click", async () => {
    if (!pendingRecovery) return;
    const old = activeCountdownId;
    const id = makeCountdownId();
    activeCountdownId = id;
    if (!await persistActiveCountdown() && activeCountdownId === id) activeCountdownId = old;
    renderCountdownSelect();
    cdLabel.focus();
  });

  function countdownCopyTitle(name) {
    const suffix = " (" + t("date.countdown.copy") + ")";
    const chars = Array.from(name).slice(0, 120);
    while (chars.length && (chars.join("").length + suffix.length > 120 ||
      byteLengthUtf8(chars.join("") + suffix) > 200)) chars.pop();
    return chars.join("").trimEnd() + suffix;
  }

  async function persistActiveCountdown() {
    const targetDate = cdTarget.value.trim();
    if (!ISO_DATE_RE.test(targetDate)) return null;
    const title = cdLabel.value.trim() || t("date.countdown.title") + " " + targetDate;
    if (byteLengthUtf8(title) > 200) {
      showCountdownIssue("date.countdown.longName");
      return null;
    }
    const targetTime = cdTime.value.trim() || null;
    const existing = getActiveCountdownItem();
    const markVal = cdMarkSelect ? cdMarkSelect.value || null : existing?.mark || null;
    const customStartDate = cdStartMode === "custom" ? (cdStartDate?.value.trim() || "") : "";
    const customStartTime = cdStartMode === "custom" && ISO_DATE_RE.test(customStartDate) ? (cdStartTime?.value.trim() || "") : "";

    const entry = {
      id: activeCountdownId || makeCountdownId(),
      title,
      targetDate,
      targetTime,
      targetUtcOffsetMinutes: getTargetUtcOffsetMinutes(targetDate, targetTime || "00:00:00"),
      savedAtMs: existing?.savedAtMs || Date.now(),
      finishedSeenAtMs: existing?.finishedSeenAtMs ?? null,
      mark: markVal,
      note: existing?.note ?? null,
    };
    if (ISO_DATE_RE.test(customStartDate)) {
      entry.startDate = customStartDate;
      if (customStartTime) {
        entry.startTime = customStartTime;
      }
    }

    activeCountdownId = entry.id;
    return queueCountdownWrite(async () => {
      const before = getCountdowns().items.find(it => it.id === entry.id) || null;
      if (before) entry.savedAtMs = before.savedAtMs;
      const saved = await storeCountdown({ kind: "save", before, item: entry });
      return saved?.items.find(it => it.id === entry.id) || null;
    });
  }

  function stopCountdownTimer() {
    if (countdownTimer !== null) {
      window.clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function startCountdownTimer() {
    if (cdStartMode === "custom") {
      stopCountdownTimer();
      return;
    }
    if (countdownTimer !== null) return;
    countdownTimer = window.setInterval(() => {
      if (cdStartMode === "live" && cdTarget.value) {
        runCountdown(false, true, false);
      } else {
        stopCountdownTimer();
      }
    }, 1000);
  }

  async function runCountdown(record = false, isTick = false, allowAutoSave = false) {
    const seq = ++countdownSeq;
    const targetDate = cdTarget.value.trim();
    const targetTime = cdTime.value.trim();
    const isCustomStart = cdStartMode === "custom";
    const startDateVal = isCustomStart ? (cdStartDate?.value.trim() || "") : "";
    const startTimeVal = isCustomStart ? (cdStartTime?.value.trim() || "") : "";

    clearFieldError(cdTarget);
    clearFieldError(cdTime);
    clearFieldError(cdStartDate);
    clearFieldError(cdStartTime);

    if (cdNoteBtn && !getActiveCountdownItem()) {
      cdNoteBtn.disabled = Boolean(pendingRecovery) || !ISO_DATE_RE.test(targetDate);
    }

    if (isCustomStart) {
      updateFromNowClock();
    }

    if (!targetDate || (isCustomStart && !startDateVal)) {
      stopCountdownTimer();
      cdClock.textContent = "—";
      cdClock.className = "countdown-big is-idle num-ltr sr-only";
      setCountdownSegments("--", "--", "--", "--");
      cdPhase.classList.add("hidden");
      lastPhase = "";
      cdAnnouncement.textContent = "";
      syncDetails();
      cdStatus.textContent = t("date.countdown.idle");
      renderTraceList(cdTrace, [t("date.countdown.hint")], true);
      cdStatus.dataset.i18n = "date.countdown.idle";
      renderInlineResult(cdResult, null);
      copyTexts.countdown = "";
      stepTexts.countdown = "";
      if (cdCopyStepsBtn) cdCopyStepsBtn.disabled = true;
      cdCal.render();
      return;
    }

    let now;
    if (isCustomStart) {
      stopCountdownTimer();
      const normStartTime = normalizeStartTimeForEngine(startTimeVal);
      now = {
        date: startDateVal,
        time: normStartTime,
        utcOffsetMinutes: getTargetUtcOffsetMinutes(startDateVal, normStartTime),
      };
    } else {
      now = getLocalNowMoment();
    }

    const req = {
      now,
      target: {
        date: targetDate,
        time: targetTime,
        utcOffsetMinutes: getTargetUtcOffsetMinutes(targetDate, targetTime),
      },
    };
    const resp = await engineCall("date.countdown", req);
    if (seq !== countdownSeq) return;
    if (resp.ok !== "true") {
      stopCountdownTimer();
      const msg = resp.error?.message || "Invalid countdown target.";
      if (resp.error?.field === "now.date") {
        setFieldError(cdStartDate, msg);
      } else if (resp.error?.field === "now.time") {
        setFieldError(cdStartTime, msg);
      } else if (resp.error?.field === "target.time" || resp.error?.field === "time") {
        setFieldError(cdTime, msg);
      } else {
        setFieldError(cdTarget, msg);
      }
      renderErrorResult(cdResult, msg);
      cdClock.textContent = "—";
      setCountdownSegments("--", "--", "--", "--");
      cdPhase.classList.add("hidden");
      lastPhase = "";
      cdAnnouncement.textContent = "";
      syncDetails();
      cdStatus.textContent = msg;
      delete cdStatus.dataset.i18n;
      cdTrace?.replaceChildren();
      copyTexts.countdown = "";
      stepTexts.countdown = "";
      if (cdCopyStepsBtn) cdCopyStepsBtn.disabled = true;
      return;
    }

    const r = resp.result;
    const dFmt = formatLocaleNumber(r.days);
    const hFmt = localizeDigits(String(r.hours).padStart(2, "0"));
    const mFmt = localizeDigits(String(r.minutes).padStart(2, "0"));
    const sFmt = localizeDigits(String(r.seconds).padStart(2, "0"));
    setCountdownSegments(dFmt, hFmt, mFmt, sFmt);
    cdClock.textContent = t("date.countdown.clock", {
      d: dFmt,
      h: hFmt,
      m: mFmt,
      s: sFmt,
    });
    cdClock.className =
      r.status === "past" ? "countdown-big is-past num-ltr sr-only" : "countdown-big num-ltr sr-only";

    cdPhase.classList.remove("hidden", "is-finished");
    if (r.status === "now") {
      cdPhase.textContent = t("date.countdown.phaseNow");
      cdPhase.classList.add("is-finished");
    } else if (r.status === "past") {
      cdPhase.textContent = t("date.countdown.phaseElapsed");
    } else if (countdownRestored) {
      cdPhase.textContent = t("date.countdown.phaseRestored");
    } else {
      cdPhase.textContent = t("date.countdown.phaseActive");
    }
    syncActiveCountdownBadge();

    const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const day = t("date.weekdays").split("|")[weekdays.indexOf(r.targetWeekday)] || r.targetWeekday;
    const target = t("date.countdown.untilTarget", {
      date: localizeDigits(r.targetDate),
      time: localizeDigits(r.targetTime),
      day,
    });
    const label = cdLabel.value.trim();
    delete cdStatus.dataset.i18n;
    const parts = [];
    if (label) parts.push(label);
    if (isCustomStart) {
      const startStamp = localizeDigits(startDateVal + (startTimeVal ? " " + startTimeVal : ""));
      parts.push(t("date.countdown.fromLabel") + " " + startStamp);
    }
    parts.push(target);
    if (cdStatus.textContent !== parts.join(" · ")) {
      cdStatus.textContent = parts.join(" · ");
      isolateDateNumbers(cdStatus);
    }
    const view = countdownPresentation(r);
    if (r.status === "future" && r.targetDate >= r.nowDate) {
      const bizResp = await engineCall("date.business_days", {
        startDate: r.nowDate,
        endDate: r.targetDate,
        includeEndDay: false,
        calendar: extractCalendarSpec(getSettings()),
      });
      if (seq !== countdownSeq) return;
      if (bizResp.ok === "true") {
        view.details.unshift(
          t("date.business.title") + ": " + formatLocaleNumber(bizResp.result.businessDays) +
            " (" +
            formatCalendarSummary(getSettings()) +
            ")"
        );
      }
    }
    // The timer changes every second. Announce a new result or a phase
    // change once, keeping the individual ticks available on demand.
    if (!isTick || lastPhase !== r.status) {
      lastPhase = r.status;
      syncDetails();
      if (cdAnnouncement.textContent !== view.main) cdAnnouncement.textContent = view.main;
    }
    displayWorkedResult("countdown", r, view, cdResult, cdTrace);
    if (cdCopyStepsBtn) cdCopyStepsBtn.disabled = false;

    if (!isTick) {
      cdCal.focusDate(r.targetDate);
    }
    if (isCustomStart) {
      stopCountdownTimer();
    } else {
      startCountdownTimer();
    }

    // 1-second ticks NEVER touch history or storage
    if (isTick) return;

    const exprSpan = isCustomStart
      ? r.nowDate + (startTimeVal ? " " + startTimeVal : "") + " → " + r.targetDate + (targetTime ? " " + targetTime : "")
      : r.targetDate + (targetTime ? " " + targetTime : "");

    const historyPayload = {
      tool: "date",
      calculator: "countdown",
      expression: (label ? label + " · " : "") + exprSpan,
      result: getCurrentLocale() === "en" ? r.text : view.live,
      mark: cdMarkSelect ? cdMarkSelect.value || null : null,
      ref: {
        traceLines: getCurrentLocale() === "en" ? r.traceLines : view.trace,
        clockAnchor: {
          nowDate: now.date,
          nowTime: now.time,
          utcOffsetMinutes: now.utcOffsetMinutes,
        },
      },
      inputs: {
        label,
        targetDate,
        targetTime,
        startDate: isCustomStart ? startDateVal : "",
        startTime: isCustomStart ? startTimeVal : "",
        mark: cdMarkSelect ? cdMarkSelect.value || "" : "",
      },
    };

    if (record) {
      if (getActiveCountdownItem() || hasWrittenCountdownName()) {
        await persistActiveCountdown();
      }
      await commitDateHistory("date:countdown", historyPayload, { record: true });
    } else if (allowAutoSave) {
      await commitDateHistory("date:countdown", historyPayload, { record: false, allowAutoSave: true });
    }
  }

  // Toggle between Now (live) and Custom start
  async function handleStartModeSwitch(nextMode, trigger) {
    if (nextMode === cdStartMode) return;
    const proposed =
      nextMode === "custom"
        ? currentCountdownProposal({
            startMode: "custom",
            startDate: cdStartDate?.value.trim() || getLocalTodayIso(),
            startTime: cdStartTime?.value.trim() || "",
          })
        : currentCountdownProposal({
            startMode: "live",
            startDate: "",
            startTime: "",
          });

    await guardProtectedCountdownChange({
      trigger,
      proposed,
      onUpdateSaved: async () => {
        applyProposalToForm(proposed);
        countdownRestored = false;
        if (getActiveCountdownItem() || hasWrittenCountdownName()) {
          await persistActiveCountdown();
        } else {
          renderCountdownSelect();
        }
        await runCountdown(false, false, Boolean(cdTarget.value.trim()));
      },
      onStartNew: async () => {
        applyProposalToForm(proposed);
        renderCountdownSelect();
        await runCountdown(false, false, Boolean(cdTarget.value.trim()));
      },
    });
  }

  cdStartNowBtn?.addEventListener("click", (ev) => handleStartModeSwitch("live", ev.currentTarget));
  cdStartCustomBtn?.addEventListener("click", (ev) => handleStartModeSwitch("custom", ev.currentTarget));

  cdSelect.addEventListener("change", () => {
    const items = getCountdowns().items || [];
    const found = items.find((it) => it.id === cdSelect.value);
    if (!found) return;
    activeCountdownId = found.id;
    countdownRestored = true;
    applyCountdownItemToForm(found);
    renderCountdownSelect();
    // Selecting an existing saved countdown is passive: never spam history!
    runCountdown(false, false, false);
  });

  cdMarkSelect?.addEventListener("change", async () => {
    syncActiveCountdownBadge();
    if (ISO_DATE_RE.test(cdTarget.value.trim()) && (getActiveCountdownItem() || hasWrittenCountdownName())) {
      await persistActiveCountdown();
      cdCal.render();
    }
  });

  cdNewBtn.addEventListener("click", async () => {
    showCountdownIssue();
    cancelAutoSave("date:countdown");
    clearCardFieldErrors(byId("card-countdown"));
    activeCountdownId = makeCountdownId();
    countdownRestored = false;
    cdLabel.value = "";
    cdTarget.value = addDaysToIso(getLocalTodayIso(), 30);
    cdTime.value = "";
    if (cdMarkSelect) cdMarkSelect.value = "";
    if (cdStartDate) cdStartDate.value = "";
    if (cdStartTime) cdStartTime.value = "";
    applyStartModeUi("live");
    syncDateEmptyClass(cdTarget);
    syncDateEmptyClass(cdTime);
    syncDateEmptyClass(cdStartDate);
    syncDateEmptyClass(cdStartTime);
    renderCountdownSelect();
    await runCountdown(false, false, false);
    cdLabel.focus();
  });

  cdDupBtn?.addEventListener("click", async () => {
    const id = activeCountdownId;
    await queueCountdownWrite(async () => {
      if (id !== activeCountdownId || pendingRecovery) return;
      const before = getActiveCountdownItem();
      if (!before || (notice && cdLabel.value.trim() !== before.title)) return;
      const source = before.note ? { id, before: await loadNote(id, true) } : null;
      const item = {
        ...structuredClone(before),
        id: makeCountdownId(),
        title: countdownCopyTitle(before.title),
        savedAtMs: Date.now(),
      };
      const doc = await storeCountdown({ kind: "copy", before, item, source });
      if (!doc || id !== activeCountdownId) return;
      activeCountdownId = item.id;
      countdownRestored = false;
      applyCountdownItemToForm(item);
      renderCountdownSelect();
      await runCountdown(false, false, false);
      cdLabel.focus();
    });
  });

  async function openActiveCountdownNote(trigger) {
    const id = activeCountdownId;
    await countdownWrites;
    if (id !== activeCountdownId || pendingRecovery || notice === "date.countdown.longName") return;
    let active = getActiveCountdownItem();
    if (!active && ISO_DATE_RE.test(cdTarget.value.trim())) {
      active = await persistActiveCountdown();
    }
    if (!active) return;
    openNoteEditor({
      targetType: "countdown",
      id: active.id,
      targetTitle: active.title,
      targetValue: active.targetDate,
      existingLink: active.note,
      trigger,
      onCommitted: renderCountdownSelect,
    });
  }

  cdNoteBtn?.addEventListener("click", (ev) => openActiveCountdownNote(ev.currentTarget));
  cdNoteChip?.addEventListener("click", (ev) => openActiveCountdownNote(ev.currentTarget));

  cdForgetBtn.addEventListener("click", async () => {
    const id = activeCountdownId;
    await countdownWrites;
    const before = getActiveCountdownItem();
    if (!before || before.id !== id) return;
    const source = before.note ? { id, before: await loadNote(id, true) } : null;
    if (id !== activeCountdownId) return;
    const result = await openConfirmCountdownModal(before, cdForgetBtn, true);
    if (result.choice !== "delete" || id !== activeCountdownId) return;
    await queueCountdownWrite(async () => {
      const doc = await storeCountdown({ kind: "remove", before, source });
      if (!doc || id !== activeCountdownId) return;
      const next = doc.items[0] || null;
      activeCountdownId = next?.id || null;
      countdownRestored = Boolean(next);
      applyCountdownItemToForm(next);
      renderCountdownSelect();
      runCountdown(false, false, false);
      (next ? cdSelect : cdNewBtn).focus();
    });
  });

  cdLabel.addEventListener("change", async () => {
    if (ISO_DATE_RE.test(cdTarget.value.trim()) && (getActiveCountdownItem() || hasWrittenCountdownName())) {
      await persistActiveCountdown();
      await runCountdown(false, false, false);
    }
  });

  // Live preview on input (NEVER persist or auto-save partial keystrokes!)
  cdTarget.addEventListener("input", () => {
    countdownRestored = false;
    runCountdown(false, false, false);
  });
  cdTime.addEventListener("input", () => {
    countdownRestored = false;
    runCountdown(false, false, false);
  });
  cdStartDate?.addEventListener("input", () => {
    countdownRestored = false;
    updateFromNowClock();
    runCountdown(false, false, false);
  });
  cdStartTime?.addEventListener("input", () => {
    countdownRestored = false;
    updateFromNowClock();
    runCountdown(false, false, false);
  });

  // Commit complete date/time on change (with protected saved countdown guard + clean auto-save)
  async function handleCountdownFieldCommit(trigger) {
    const proposed = currentCountdownProposal();
    await guardProtectedCountdownChange({
      trigger,
      proposed,
      onUpdateSaved: async () => {
        countdownRestored = false;
        updateFromNowClock();
        if (ISO_DATE_RE.test(cdTarget.value.trim()) && (getActiveCountdownItem() || hasWrittenCountdownName())) {
          await persistActiveCountdown();
        } else {
          renderCountdownSelect();
        }
        await runCountdown(false, false, true);
      },
      onStartNew: async () => {
        applyProposalToForm(proposed);
        renderCountdownSelect();
        await runCountdown(false, false, true);
      },
    });
  }

  cdTarget.addEventListener("change", (ev) => handleCountdownFieldCommit(ev.currentTarget));
  cdTime.addEventListener("change", (ev) => handleCountdownFieldCommit(ev.currentTarget));
  cdStartDate?.addEventListener("change", (ev) => handleCountdownFieldCommit(ev.currentTarget));
  cdStartTime?.addEventListener("change", (ev) => handleCountdownFieldCommit(ev.currentTarget));

  document.querySelectorAll("#card-countdown .quick-pill").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const kind = btn.dataset.quick;
      const today = getLocalTodayIso();
      let nextTarget = cdTarget.value.trim();
      let nextTime = cdTime.value.trim();
      if (kind === "newYear") {
        const nextYear = Number(today.slice(0, 4)) + 1;
        nextTarget = pad4(nextYear) + "-01-01";
        if (!nextTime) nextTime = "00:00";
      } else if (kind === "plus30") {
        nextTarget = addDaysToIso(today, 30);
      } else if (kind === "plus100") {
        nextTarget = addDaysToIso(today, 100);
      }
      const proposed = currentCountdownProposal({ target: nextTarget, time: nextTime });
      await guardProtectedCountdownChange({
        trigger: btn,
        proposed,
        onUpdateSaved: async () => {
          applyProposalToForm(proposed);
          countdownRestored = false;
          if (getActiveCountdownItem() || hasWrittenCountdownName()) {
            await persistActiveCountdown();
          } else {
            renderCountdownSelect();
          }
          await runCountdown(false, false, true);
        },
        onStartNew: async () => {
          applyProposalToForm(proposed);
          renderCountdownSelect();
          await runCountdown(false, false, true);
        },
      });
    });
  });

  async function triggerExplicitCountdownCalculate(trigger) {
    const proposed = currentCountdownProposal();
    await guardProtectedCountdownChange({
      trigger,
      proposed,
      onUpdateSaved: async () => {
        await runCountdown(true, false, false);
      },
      onStartNew: async () => {
        applyProposalToForm(proposed);
        renderCountdownSelect();
        await runCountdown(true, false, false);
      },
    });
  }

  byId("calcCdBtn").addEventListener("click", (ev) => triggerExplicitCountdownCalculate(ev.currentTarget));
  byId("resetCdBtn").addEventListener("click", () => {
    cancelAutoSave("date:countdown");
    clearDedupFor("countdown");
    clearCardFieldErrors(byId("card-countdown"));
    activeCountdownId = null;
    countdownRestored = false;
    applyCountdownItemToForm(null);
    renderCountdownSelect();
    runCountdown(false, false, false);
  });
  byId("copyCdBtn").addEventListener("click", async () => {
    if (!copyTexts.countdown) await runCountdown(false, false, false);
    if (copyTexts.countdown) {
      await copyToClipboard(copyTexts.countdown, byId("copyCdBtn"), t("action.copy"), t("action.copied"));
      await runCountdown(true, false, false);
    }
  });
  cdCopyStepsBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.countdown, cdCopyStepsBtn, t("action.copySteps"), t("action.copied"))
  );

  // Bind all "today" buttons inside Date view (routing countdown dates through protected guard!)
  document.querySelectorAll("#tool-date .today-btn[data-target]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetId = btn.dataset.target;
      const input = byId(targetId);
      if (!input) return;
      const todayIso = getLocalTodayIso();
      if (targetId === "cdTarget" || targetId === "cdStartDate") {
        const proposed =
          targetId === "cdTarget"
            ? currentCountdownProposal({ target: todayIso })
            : currentCountdownProposal({ startMode: "custom", startDate: todayIso });
        await guardProtectedCountdownChange({
          trigger: btn,
          proposed,
          onUpdateSaved: async () => {
            applyProposalToForm(proposed);
            countdownRestored = false;
            if (ISO_DATE_RE.test(cdTarget.value.trim()) && (getActiveCountdownItem() || hasWrittenCountdownName())) {
              await persistActiveCountdown();
            } else {
              renderCountdownSelect();
            }
            await runCountdown(false, false, Boolean(cdTarget.value.trim()));
          },
          onStartNew: async () => {
            applyProposalToForm(proposed);
            renderCountdownSelect();
            await runCountdown(false, false, Boolean(cdTarget.value.trim()));
          },
        });
        return;
      }
      input.value = todayIso;
      syncDateEmptyClass(input);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });

  // =========================================================================
  // 2. DATE DIFFERENCE / DAYS BETWEEN (date.days_between)
  // =========================================================================
  const betweenStart = byId("betweenStart");
  const betweenEnd = byId("betweenEnd");
  const betweenIncludeEnd = byId("betweenIncludeEnd");
  const betweenResult = byId("betweenResult");
  const betweenTrace = byId("betweenTrace");
  const betweenLiveResult = byId("betweenLiveResult");
  const copyStepsBetweenBtn = byId("copyStepsBetweenBtn");

  async function runBetween(record = false, allowAutoSave = false) {
    const startDate = betweenStart.value.trim();
    const endDate = betweenEnd.value.trim();
    clearFieldError(betweenStart);
    clearFieldError(betweenEnd);
    if (!startDate || !endDate) {
      renderInlineResult(betweenResult, null);
      renderTraceList(betweenTrace, [t("date.between.hint")], true);
      renderSingleLiveResult(betweenLiveResult, "—");
      copyTexts.between = "";
      stepTexts.between = "";
      if (copyStepsBetweenBtn) copyStepsBetweenBtn.disabled = true;
      return;
    }
    const resp = await engineCall("date.days_between", {
      startDate,
      endDate,
      includeEndDay: betweenIncludeEnd.checked,
    });
    if (resp.ok !== "true") {
      const msg = resp.error?.message || "Invalid date.";
      if (resp.error?.field === "endDate") setFieldError(betweenEnd, msg);
      else setFieldError(betweenStart, msg);
      renderErrorResult(betweenResult, msg);
      renderSingleLiveResult(betweenLiveResult, "—");
      copyTexts.between = "";
      stepTexts.between = "";
      if (copyStepsBetweenBtn) copyStepsBetweenBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const view = betweenPresentation(r);
    displayWorkedResult("between", r, view, betweenResult, betweenTrace, betweenLiveResult);
    if (copyStepsBetweenBtn) copyStepsBetweenBtn.disabled = false;

    const payload = {
      tool: "date",
      calculator: "between",
      expression: r.startDate + " → " + r.endDate + (r.includeEndDay ? " (+" + tp("plural.days", 1) + ")" : ""),
      result: getCurrentLocale() === "en" ? r.summaryText : view.live,
      ref: { traceLines: getCurrentLocale() === "en" ? r.traceLines : view.trace },
      inputs: { startDate, endDate, includeEndDay: betweenIncludeEnd.checked },
    };
    await commitDateHistory("date:between", payload, { record, allowAutoSave });
  }

  betweenStart.addEventListener("input", () => runBetween(false, false));
  betweenStart.addEventListener("change", () => runBetween(false, true));
  betweenEnd.addEventListener("input", () => runBetween(false, false));
  betweenEnd.addEventListener("change", () => runBetween(false, true));
  betweenIncludeEnd.addEventListener("change", () => runBetween(false, true));
  byId("swapBetweenBtn").addEventListener("click", () => {
    const tmp = betweenStart.value;
    betweenStart.value = betweenEnd.value;
    betweenEnd.value = tmp;
    syncDateEmptyClass(betweenStart);
    syncDateEmptyClass(betweenEnd);
    runBetween(false, true);
  });
  byId("calcBetweenBtn").addEventListener("click", () => runBetween(true, false));
  byId("resetBetweenBtn").addEventListener("click", () => {
    cancelAutoSave("date:between");
    clearDedupFor("between");
    clearCardFieldErrors(byId("card-between"));
    betweenStart.value = "";
    betweenEnd.value = "";
    betweenIncludeEnd.checked = false;
    syncDateEmptyClass(betweenStart);
    syncDateEmptyClass(betweenEnd);
    runBetween(false, false);
  });
  byId("copyBetweenBtn").addEventListener("click", async () => {
    if (!copyTexts.between) await runBetween(false, false);
    if (copyTexts.between) {
      await copyToClipboard(copyTexts.between, byId("copyBetweenBtn"), t("action.copy"), t("action.copied"));
      await runBetween(true, false);
    }
  });
  copyStepsBetweenBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.between, copyStepsBetweenBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 3. ADD / SUBTRACT (date.add_subtract)
  // =========================================================================
  const addStart = byId("addStart");
  const addYears = byId("addYears");
  const addMonths = byId("addMonths");
  const addWeeks = byId("addWeeks");
  const addDays = byId("addDays");
  const addBusiness = byId("addBusiness");
  const addBusinessNote = byId("addBusinessNote");
  const addCalendarSummary = byId("addCalendarSummary");
  const addResult = byId("addResult");
  const addTrace = byId("addTrace");
  const addLiveResult = byId("addLiveResult");
  const copyStepsAddBtn = byId("copyStepsAddBtn");

  const ADD_FIELD_MAP = {
    date: addStart,
    years: addYears,
    months: addMonths,
    weeks: addWeeks,
    days: addDays,
  };

  function setAddMode(next, allowAutoSave = false) {
    addMode = next === "subtract" ? "subtract" : "add";
    byId("addModeAddBtn").classList.toggle("active", addMode === "add");
    byId("addModeAddBtn").setAttribute("aria-pressed", String(addMode === "add"));
    byId("addModeSubtractBtn").classList.toggle("active", addMode === "subtract");
    byId("addModeSubtractBtn").setAttribute("aria-pressed", String(addMode === "subtract"));
    runAdd(false, allowAutoSave);
  }

  byId("addModeAddBtn").addEventListener("click", () => setAddMode("add", true));
  byId("addModeSubtractBtn").addEventListener("click", () => setAddMode("subtract", true));

  addBusiness.addEventListener("change", () => {
    addBusinessNote.classList.toggle("hidden", !addBusiness.checked);
    addCalendarSummary.classList.toggle("hidden", !addBusiness.checked);
    refreshCalendarSummaries();
    runAdd(false, true);
  });

  async function runAdd(record = false, allowAutoSave = false) {
    const date = addStart.value.trim();
    clearCardFieldErrors(byId("card-add"));
    if (!date) {
      renderInlineResult(addResult, null);
      renderTraceList(addTrace, [t("date.add.hint")], true);
      renderSingleLiveResult(addLiveResult, "—");
      copyTexts.add = "";
      stepTexts.add = "";
      if (copyStepsAddBtn) copyStepsAddBtn.disabled = true;
      return;
    }
    const resp = await engineCall("date.add_subtract", {
      date,
      operation: addMode,
      years: addYears.value.trim(),
      months: addMonths.value.trim(),
      weeks: addWeeks.value.trim(),
      days: addDays.value.trim(),
      businessDays: addBusiness.checked,
      calendar: extractCalendarSpec(getSettings()),
    });
    if (resp.ok !== "true") {
      const msg = resp.error?.message || "Invalid input.";
      const targetInp = ADD_FIELD_MAP[resp.error?.field] || addStart;
      setFieldError(targetInp, msg);
      renderErrorResult(addResult, msg);
      renderSingleLiveResult(addLiveResult, "—");
      copyTexts.add = "";
      stepTexts.add = "";
      if (copyStepsAddBtn) copyStepsAddBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const view = addPresentation(r, extractCalendarSpec(getSettings()));
    displayWorkedResult("add", r, view, addResult, addTrace, addLiveResult);
    if (copyStepsAddBtn) copyStepsAddBtn.disabled = false;

    const payload = {
      tool: "date",
      calculator: "add",
      expression: getCurrentLocale() === "en" ? r.expressionText : view.expression,
      result: r.resultDate,
      ref: {
        traceLines: getCurrentLocale() === "en" ? r.traceLines : view.trace,
        calendarSummary: addBusiness.checked ? formatCalendarSummary(getSettings()) : null,
      },
      inputs: {
        date,
        operation: addMode,
        years: addYears.value.trim(),
        months: addMonths.value.trim(),
        weeks: addWeeks.value.trim(),
        days: addDays.value.trim(),
        businessDays: addBusiness.checked,
      },
    };
    await commitDateHistory("date:add", payload, { record, allowAutoSave });
  }

  addStart.addEventListener("input", () => runAdd(false, false));
  addStart.addEventListener("change", () => runAdd(false, true));
  [addYears, addMonths, addWeeks, addDays].forEach((inp) =>
    inp.addEventListener("input", () => runAdd(false, true))
  );
  byId("calcAddBtn").addEventListener("click", () => runAdd(true, false));
  byId("resetAddBtn").addEventListener("click", () => {
    cancelAutoSave("date:add");
    clearDedupFor("add");
    clearCardFieldErrors(byId("card-add"));
    addStart.value = "";
    addYears.value = "";
    addMonths.value = "";
    addWeeks.value = "";
    addDays.value = "";
    addBusiness.checked = false;
    addBusinessNote.classList.add("hidden");
    addCalendarSummary.classList.add("hidden");
    syncDateEmptyClass(addStart);
    setAddMode("add", false);
  });
  byId("copyAddBtn").addEventListener("click", async () => {
    if (!copyTexts.add) await runAdd(false, false);
    if (copyTexts.add) {
      await copyToClipboard(copyTexts.add, byId("copyAddBtn"), t("action.copy"), t("action.copied"));
      await runAdd(true, false);
    }
  });
  copyStepsAddBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.add, copyStepsAddBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 4. BUSINESS DAYS (date.business_days + date.month_grid)
  // =========================================================================
  const bizStart = byId("bizStart");
  const bizEnd = byId("bizEnd");
  const bizIncludeEnd = byId("bizIncludeEnd");
  const bizResult = byId("bizResult");
  const bizTrace = byId("bizTrace");
  const bizLiveResult = byId("bizLiveResult");
  const bizHolidayHits = byId("bizHolidayHits");
  const bizHolidayList = byId("bizHolidayList");
  const bizHolidayMore = byId("bizHolidayMore");
  const bizCalHint = byId("bizCalHint");
  const copyStepsBizBtn = byId("copyStepsBizBtn");

  const bizCal = createMiniCalendar({
    titleEl: byId("bizCalTitle"),
    weekdaysEl: byId("bizCalWeekdays"),
    gridEl: byId("bizCalGrid"),
    prevBtn: byId("bizCalPrevBtn"),
    nextBtn: byId("bizCalNextBtn"),
    todayBtn: byId("bizCalTodayBtn"),
    getSettings,
    getTodayIso: getLocalTodayIso,
    getSelection: () => ({
      rangeStart: bizStart.value || null,
      rangeEnd: bizEnd.value || null,
    }),
    onPickDate: (dateIso) => {
      if (bizPickTarget === "start") {
        bizStart.value = dateIso;
        syncDateEmptyClass(bizStart);
        bizPickTarget = "end";
        byId("bizPickEnd").checked = true;
        bizCalHint.textContent = t("date.business.pickEndHint");
      } else {
        bizEnd.value = dateIso;
        syncDateEmptyClass(bizEnd);
        bizPickTarget = "start";
        byId("bizPickStart").checked = true;
        bizCalHint.textContent = t("date.business.pickStartHint");
      }
      runBusiness(false, true);
    },
  });

  byId("bizPickStart").addEventListener("change", () => {
    bizPickTarget = "start";
    bizCalHint.textContent = t("date.business.pickStartHint");
  });
  byId("bizPickEnd").addEventListener("change", () => {
    bizPickTarget = "end";
    bizCalHint.textContent = t("date.business.pickEndHint");
  });

  async function runBusiness(record = false, allowAutoSave = false) {
    const startDate = bizStart.value.trim();
    const endDate = bizEnd.value.trim();
    clearFieldError(bizStart);
    clearFieldError(bizEnd);
    if (!startDate || !endDate) {
      renderInlineResult(bizResult, null);
      renderTraceList(bizTrace, [t("date.business.hint")], true);
      renderSingleLiveResult(bizLiveResult, "—");
      bizHolidayHits.classList.add("hidden");
      copyTexts.business = "";
      stepTexts.business = "";
      if (copyStepsBizBtn) copyStepsBizBtn.disabled = true;
      bizCal.render();
      return;
    }
    const resp = await engineCall("date.business_days", {
      startDate,
      endDate,
      includeEndDay: bizIncludeEnd.checked,
      calendar: extractCalendarSpec(getSettings()),
    });
    if (resp.ok !== "true") {
      const msg = resp.error?.message || "Invalid date range.";
      if (resp.error?.field === "endDate") setFieldError(bizEnd, msg);
      else setFieldError(bizStart, msg);
      renderErrorResult(bizResult, msg);
      renderSingleLiveResult(bizLiveResult, "—");
      bizHolidayHits.classList.add("hidden");
      copyTexts.business = "";
      stepTexts.business = "";
      if (copyStepsBizBtn) copyStepsBizBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const calendar = extractCalendarSpec(getSettings());
    const view = businessPresentation(r, calendar);
    displayWorkedResult("business", r, view, bizResult, bizTrace, bizLiveResult);
    if (copyStepsBizBtn) copyStepsBizBtn.disabled = false;

    if (r.holidays.length > 0) {
      bizHolidayHits.classList.remove("hidden");
      const items = r.holidays.map((h) =>
        el("li", {}, [
          el("span", { className: "holiday-hit-date", text: localizeDigits(h.date) }),
          el("span", { className: "holiday-hit-name", text: holidayLabel(h, calendar) }),
          h.approximate ? el("span", { className: "approx-tag", text: t("cal.legendEstimated") }) : null,
        ])
      );
      bizHolidayList.replaceChildren(...items);
      if (r.holidaysTruncated) {
        bizHolidayMore.textContent = t("date.business.holidaysTitle") + " · " + formatLocaleNumber(r.holidays.length) + " / " + formatLocaleNumber(r.holidayDays);
        bizHolidayMore.classList.remove("hidden");
      } else {
        bizHolidayMore.classList.add("hidden");
      }
    } else {
      bizHolidayHits.classList.add("hidden");
    }

    bizCal.focusDate(r.startDate);

    const payload = {
      tool: "date",
      calculator: "business",
      expression: r.startDate + " → " + r.endDate + (r.includeEndDay ? " (+" + tp("plural.days", 1) + ")" : ""),
      result: getCurrentLocale() === "en" ? r.summaryText : view.live,
      ref: {
        traceLines: getCurrentLocale() === "en" ? r.traceLines : view.trace,
        calendarSummary: formatCalendarSummary(getSettings()),
      },
      inputs: { startDate, endDate, includeEndDay: bizIncludeEnd.checked },
    };
    await commitDateHistory("date:business", payload, { record, allowAutoSave });
  }

  bizStart.addEventListener("input", () => runBusiness(false, false));
  bizStart.addEventListener("change", () => runBusiness(false, true));
  bizEnd.addEventListener("input", () => runBusiness(false, false));
  bizEnd.addEventListener("change", () => runBusiness(false, true));
  bizIncludeEnd.addEventListener("change", () => runBusiness(false, true));
  byId("swapBizBtn").addEventListener("click", () => {
    const tmp = bizStart.value;
    bizStart.value = bizEnd.value;
    bizEnd.value = tmp;
    syncDateEmptyClass(bizStart);
    syncDateEmptyClass(bizEnd);
    runBusiness(false, true);
  });
  byId("calcBizBtn").addEventListener("click", () => runBusiness(true, false));
  byId("resetBizBtn").addEventListener("click", () => {
    cancelAutoSave("date:business");
    clearDedupFor("business");
    clearCardFieldErrors(byId("card-business"));
    bizStart.value = "";
    bizEnd.value = "";
    bizIncludeEnd.checked = false;
    syncDateEmptyClass(bizStart);
    syncDateEmptyClass(bizEnd);
    runBusiness(false, false);
  });
  byId("copyBizBtn").addEventListener("click", async () => {
    if (!copyTexts.business) await runBusiness(false, false);
    if (copyTexts.business) {
      await copyToClipboard(copyTexts.business, byId("copyBizBtn"), t("action.copy"), t("action.copied"));
      await runBusiness(true, false);
    }
  });
  copyStepsBizBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.business, copyStepsBizBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 5. AGE (date.age)
  // =========================================================================
  const ageBirth = byId("ageBirth");
  const ageAsOf = byId("ageAsOf");
  const ageResult = byId("ageResult");
  const ageTrace = byId("ageTrace");
  const ageLiveResult = byId("ageLiveResult");
  const copyStepsAgeBtn = byId("copyStepsAgeBtn");

  function setAgeLeapRule(next, allowAutoSave = false) {
    ageLeapRule = next === "mar1" ? "mar1" : "feb28";
    byId("ageLeapFeb28Btn").classList.toggle("active", ageLeapRule === "feb28");
    byId("ageLeapFeb28Btn").setAttribute("aria-pressed", String(ageLeapRule === "feb28"));
    byId("ageLeapMar1Btn").classList.toggle("active", ageLeapRule === "mar1");
    byId("ageLeapMar1Btn").setAttribute("aria-pressed", String(ageLeapRule === "mar1"));
    runAge(false, allowAutoSave);
  }

  byId("ageLeapFeb28Btn").addEventListener("click", () => setAgeLeapRule("feb28", true));
  byId("ageLeapMar1Btn").addEventListener("click", () => setAgeLeapRule("mar1", true));

  async function runAge(record = false, allowAutoSave = false) {
    const birthDate = ageBirth.value.trim();
    clearFieldError(ageBirth);
    clearFieldError(ageAsOf);
    if (!birthDate) {
      renderInlineResult(ageResult, null);
      renderTraceList(ageTrace, [t("date.age.hint")], true);
      renderSingleLiveResult(ageLiveResult, "—");
      copyTexts.age = "";
      stepTexts.age = "";
      if (copyStepsAgeBtn) copyStepsAgeBtn.disabled = true;
      return;
    }
    const asOfDate = ageAsOf.value.trim() || getLocalTodayIso();
    const resp = await engineCall("date.age", {
      birthDate,
      asOfDate,
      leapDayRule: ageLeapRule,
    });
    if (resp.ok !== "true") {
      const msg = resp.error?.message || "Invalid birth or as-of date.";
      if (resp.error?.field === "asOfDate") setFieldError(ageAsOf, msg);
      else setFieldError(ageBirth, msg);
      renderErrorResult(ageResult, msg);
      renderSingleLiveResult(ageLiveResult, "—");
      copyTexts.age = "";
      stepTexts.age = "";
      if (copyStepsAgeBtn) copyStepsAgeBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const view = agePresentation(r);
    displayWorkedResult("age", r, view, ageResult, ageTrace, ageLiveResult);
    if (copyStepsAgeBtn) copyStepsAgeBtn.disabled = false;

    const payload = {
      tool: "date",
      calculator: "age",
      expression: r.birthDate + " → " + r.asOfDate,
      result: view.main,
      ref: {
        traceLines: getCurrentLocale() === "en" ? r.traceLines : view.trace,
        clockAnchor: { asOfDate: r.asOfDate },
      },
      inputs: { birthDate, asOfDate: ageAsOf.value.trim(), leapDayRule: ageLeapRule },
    };
    await commitDateHistory("date:age", payload, { record, allowAutoSave });
  }

  ageBirth.addEventListener("input", () => runAge(false, false));
  ageBirth.addEventListener("change", () => runAge(false, true));
  ageAsOf.addEventListener("input", () => runAge(false, false));
  ageAsOf.addEventListener("change", () => runAge(false, true));
  byId("calcAgeBtn").addEventListener("click", () => runAge(true, false));
  byId("resetAgeBtn").addEventListener("click", () => {
    cancelAutoSave("date:age");
    clearDedupFor("age");
    clearCardFieldErrors(byId("card-age"));
    ageBirth.value = "";
    ageAsOf.value = "";
    syncDateEmptyClass(ageBirth);
    syncDateEmptyClass(ageAsOf);
    setAgeLeapRule("feb28", false);
  });
  byId("copyAgeBtn").addEventListener("click", async () => {
    if (!copyTexts.age) await runAge(false, false);
    if (copyTexts.age) {
      await copyToClipboard(copyTexts.age, byId("copyAgeBtn"), t("action.copy"), t("action.copied"));
      await runAge(true, false);
    }
  });
  copyStepsAgeBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.age, copyStepsAgeBtn, t("action.copySteps"), t("action.copied"))
  );

  // =========================================================================
  // 6. DATE INFO (date.date_info + date.month_grid)
  // =========================================================================
  const infoDate = byId("infoDate");
  const infoResult = byId("infoResult");
  const infoTrace = byId("infoTrace");
  const infoLiveResult = byId("infoLiveResult");
  const copyStepsInfoBtn = byId("copyStepsInfoBtn");

  const infoCal = createMiniCalendar({
    titleEl: byId("infoCalTitle"),
    weekdaysEl: byId("infoCalWeekdays"),
    gridEl: byId("infoCalGrid"),
    prevBtn: byId("infoCalPrevBtn"),
    nextBtn: byId("infoCalNextBtn"),
    todayBtn: byId("infoCalTodayBtn"),
    getSettings,
    getTodayIso: getLocalTodayIso,
    getSelection: () => ({
      singleDate: infoDate.value || null,
      rangeStart: infoDate.value || null,
      rangeEnd: infoDate.value || null,
    }),
    onPickDate: (dateIso) => {
      infoDate.value = dateIso;
      syncDateEmptyClass(infoDate);
      runInfo(false, true);
    },
  });

  async function runInfo(record = false, allowAutoSave = false) {
    const date = infoDate.value.trim();
    clearFieldError(infoDate);
    if (!date) {
      renderInlineResult(infoResult, null);
      renderTraceList(infoTrace, [t("date.info.hint")], true);
      renderSingleLiveResult(infoLiveResult, "—");
      copyTexts.info = "";
      stepTexts.info = "";
      if (copyStepsInfoBtn) copyStepsInfoBtn.disabled = true;
      infoCal.render();
      return;
    }
    const todayIso = getLocalTodayIso();
    const resp = await engineCall("date.date_info", {
      date,
      today: todayIso,
    });
    if (resp.ok !== "true") {
      const msg = resp.error?.message || "Invalid date.";
      setFieldError(infoDate, msg);
      renderErrorResult(infoResult, msg);
      renderSingleLiveResult(infoLiveResult, "—");
      copyTexts.info = "";
      stepTexts.info = "";
      if (copyStepsInfoBtn) copyStepsInfoBtn.disabled = true;
      return;
    }
    const r = resp.result;
    const view = infoPresentation(r, todayIso);
    const grid = el("div", { className: "info-rows" });
    for (const [k, v] of view.rows) {
      grid.appendChild(el("span", { className: "info-key", text: k }));
      grid.appendChild(el("span", { className: "info-val num-ltr", text: v }));
    }

    infoResult.replaceChildren(
      el("div", { className: "result-primary" }, [
        el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } }),
        el("span", { className: "result-value", text: view.main }),
      ]),
      grid
    );
    displayWorkedResult("info", r, view, null, infoTrace, infoLiveResult);
    if (copyStepsInfoBtn) copyStepsInfoBtn.disabled = false;
    infoCal.focusDate(r.date);

    const payload = {
      tool: "date",
      calculator: "info",
      expression: r.date,
      result: view.main,
      ref: {
        traceLines: getCurrentLocale() === "en" ? r.traceLines : view.trace,
        clockAnchor: { today: todayIso },
      },
      inputs: { date },
    };
    await commitDateHistory("date:info", payload, { record, allowAutoSave });
  }

  infoDate.addEventListener("input", () => runInfo(false, false));
  infoDate.addEventListener("change", () => runInfo(false, true));
  byId("calcInfoBtn").addEventListener("click", () => runInfo(true, false));
  byId("resetInfoBtn").addEventListener("click", () => {
    cancelAutoSave("date:info");
    clearDedupFor("info");
    clearCardFieldErrors(byId("card-info"));
    infoDate.value = "";
    syncDateEmptyClass(infoDate);
    runInfo(false, false);
  });
  byId("copyInfoBtn").addEventListener("click", async () => {
    if (!copyTexts.info) await runInfo(false, false);
    if (copyTexts.info) {
      await copyToClipboard(copyTexts.info, byId("copyInfoBtn"), t("action.copy"), t("action.copied"));
      await runInfo(true, false);
    }
  });
  copyStepsInfoBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.info, copyStepsInfoBtn, t("action.copySteps"), t("action.copied"))
  );

  // Enter key submits active card
  const enterMap = [
    ["card-countdown", (target) => triggerExplicitCountdownCalculate(target)],
    ["card-between", () => runBetween(true, false)],
    ["card-add", () => runAdd(true, false)],
    ["card-business", () => runBusiness(true, false)],
    ["card-age", () => runAge(true, false)],
    ["card-info", () => runInfo(true, false)],
  ];
  for (const [cardId, fn] of enterMap) {
    byId(cardId)?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && ev.target instanceof HTMLInputElement) {
        ev.preventDefault();
        fn(ev.target);
      }
    });
  }

  // Initial load: restore saved countdown passively (zero history spam on boot)
  function bootDateState() {
    refreshCalendarSummaries();
    const items = getCountdowns().items || [];
    if (items.length > 0) {
      const first = items[0];
      activeCountdownId = first.id;
      countdownRestored = true;
      applyCountdownItemToForm(first);
      renderCountdownSelect();
      runCountdown(false, false, false);
    } else {
      activeCountdownId = null;
      applyStartModeUi("live");
      renderCountdownSelect();
      cdCal.render();
    }
    bizCal.render();
    infoCal.render();
  }

  function onSettingsChanged() {
    refreshCalendarSummaries();
    syncDctHeader(currentDctMode);
    updateFromNowClock();
    if (cdTarget.value) runCountdown(false, false, false);
    else cdCal.render();
    if (addStart.value) runAdd(false, false);
    if (bizStart.value && bizEnd.value) runBusiness(false, false);
    else bizCal.render();
    infoCal.render();
  }

  function onCountdownsReplaced() {
    const items = getCountdowns().items || [];
    if (items.length > 0) {
      const first = items[0];
      activeCountdownId = first.id;
      countdownRestored = true;
      applyCountdownItemToForm(first);
      renderCountdownSelect();
      runCountdown(false, false, false);
    } else {
      activeCountdownId = null;
      countdownRestored = false;
      applyCountdownItemToForm(null);
      renderCountdownSelect();
      cdCal.render();
    }
  }

  function clearAll() {
    byId("resetCdBtn").click();
    byId("resetBetweenBtn").click();
    byId("resetAddBtn").click();
    byId("resetBizBtn").click();
    byId("resetAgeBtn").click();
    byId("resetInfoBtn").click();
  }

  // A single selection drives both the phone picker and the wider tab strip.
  const phoneMode = byId("phoneDateMode");
  const tabs = [...document.querySelectorAll("#dctModeStrip [data-dct-mode]")];
  function setActiveMode(nextMode) {
    const mode = DCT_MODES.includes(nextMode) ? nextMode : "countdown";
    currentDctMode = mode;
    phoneMode.value = mode;
    tabs.forEach((btn) => {
      const active = btn.dataset.dctMode === mode;
      btn.tabIndex = active ? 0 : -1;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("#tool-date .calc-section[data-calc]").forEach((card) => {
      card.classList.toggle("is-active-mode", card.dataset.calc === mode);
    });
    syncDctHeader(mode);
    if (mode === "countdown") cdCal.render();
    else if (mode === "business") bizCal.render();
    else if (mode === "info") infoCal.render();
    onModeChanged?.(mode);
  }

  tabs.forEach((btn, index) => {
    const caption = btn.querySelector("[data-i18n]");
    const option = new Option(caption.textContent, btn.dataset.dctMode);
    option.dataset.i18n = caption.dataset.i18n;
    phoneMode.add(option);
    btn.setAttribute("aria-controls", "card-" + btn.dataset.dctMode);
    btn.addEventListener("click", () => setActiveMode(btn.dataset.dctMode));
    btn.addEventListener("keydown", event => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      const forward = document.documentElement.dir === "rtl" ? -1 : 1;
      const offset = { ArrowRight: forward, ArrowLeft: -forward, ArrowUp: -1, ArrowDown: 1 }[event.key];
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
        : offset ? (index + offset + tabs.length) % tabs.length : -1;
      if (next < 0) return;
      event.preventDefault();
      setActiveMode(tabs[next].dataset.dctMode);
      tabs[next].focus();
    });
  });
  phoneMode.addEventListener("change", () => setActiveMode(phoneMode.value));

  async function restoreEntry(entry) {
    const inp = entry.inputs || {};
    if (entry.calculator && DCT_MODES.includes(entry.calculator)) {
      setActiveMode(entry.calculator);
    }
    if (entry.calculator === "countdown") {
      // Restoring a history snapshot opens a scratch view so existing saved countdowns stay protected
      activeCountdownId = makeCountdownId();
      countdownRestored = false;
      cdLabel.value = inp.label || "";
      cdTarget.value = inp.targetDate || "";
      cdTime.value = inp.targetTime || "";
      if (cdMarkSelect) cdMarkSelect.value = inp.mark || entry.mark || "";
      if (inp.startDate) {
        if (cdStartDate) cdStartDate.value = inp.startDate;
        if (cdStartTime) cdStartTime.value = inp.startTime || "";
        applyStartModeUi("custom");
      } else {
        if (cdStartDate) cdStartDate.value = "";
        if (cdStartTime) cdStartTime.value = "";
        applyStartModeUi("live");
      }
      syncDateEmptyClass(cdTarget);
      syncDateEmptyClass(cdTime);
      syncDateEmptyClass(cdStartDate);
      syncDateEmptyClass(cdStartTime);
      renderCountdownSelect();
      await runCountdown(false, false, false);
      return "card-countdown";
    }
    if (entry.calculator === "between") {
      betweenStart.value = inp.startDate || "";
      betweenEnd.value = inp.endDate || "";
      betweenIncludeEnd.checked = Boolean(inp.includeEndDay);
      syncDateEmptyClass(betweenStart);
      syncDateEmptyClass(betweenEnd);
      await runBetween(false, false);
      return "card-between";
    }
    if (entry.calculator === "add") {
      addStart.value = inp.date || "";
      addYears.value = inp.years || "";
      addMonths.value = inp.months || "";
      addWeeks.value = inp.weeks || "";
      addDays.value = inp.days || "";
      addBusiness.checked = Boolean(inp.businessDays);
      addBusinessNote.classList.toggle("hidden", !addBusiness.checked);
      addCalendarSummary.classList.toggle("hidden", !addBusiness.checked);
      syncDateEmptyClass(addStart);
      setAddMode(inp.operation || "add", false);
      return "card-add";
    }
    if (entry.calculator === "business") {
      bizStart.value = inp.startDate || "";
      bizEnd.value = inp.endDate || "";
      bizIncludeEnd.checked = Boolean(inp.includeEndDay);
      syncDateEmptyClass(bizStart);
      syncDateEmptyClass(bizEnd);
      await runBusiness(false, false);
      return "card-business";
    }
    if (entry.calculator === "age") {
      ageBirth.value = inp.birthDate || "";
      ageAsOf.value = inp.asOfDate || "";
      syncDateEmptyClass(ageBirth);
      syncDateEmptyClass(ageAsOf);
      setAgeLeapRule(inp.leapDayRule || "feb28", false);
      return "card-age";
    }
    if (entry.calculator === "info") {
      infoDate.value = inp.date || "";
      syncDateEmptyClass(infoDate);
      await runInfo(false, false);
      return "card-info";
    }
    return null;
  }

  function localizeQuickTargets() {
    document.querySelectorAll("#card-countdown .quick-pill").forEach(isolateDateNumbers);
  }
  localizeQuickTargets();
  onLocaleChange(() => {
    if (notice) showCountdownIssue(notice, pendingRecovery);
    if (pendingConfirm) renderConfirmation(pendingConfirm.savedItem, pendingConfirm.removing);
    localizeQuickTargets();
    populateMarkSelect();
    renderCountdownSelect();
    onSettingsChanged();
    if (betweenStart.value && betweenEnd.value) runBetween(false, false);
    if (ageBirth.value) runAge(false, false);
    if (infoDate.value) runInfo(false, false);
  });
  bootDateState();
  setActiveMode("countdown");

  return {
    setActiveMode,
    getActiveMode: () => currentDctMode,
    onSettingsChanged,
    onCountdownsReplaced,
    clearAll,
    restoreEntry,
    refreshCalendars: () => {
      cdCal.render();
      bizCal.render();
      infoCal.render();
    },
  };
}

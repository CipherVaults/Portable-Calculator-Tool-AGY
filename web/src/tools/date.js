/* Portable Calculator Tool — Date Tool (All 6 M1 Date Cards + M3 Upgrades)
 * M3 Upgrades:
 * - Countdowns: New, Duplicate, Rename/Edit, 8 WCAG AA-safe named marks/glyphs, Attach Note, Delete
 * - Field-level errors (aria-describedby, preserving input value) + ± sign toggle on Add/Subtract offsets
 * - Coalesced ~800ms auto-save hook + ref-anchored Show Working snapshots + parentId re-run lineage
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
} from "../dom.js";
import { formatLocaleNumber, localizeDigits, t } from "../i18n.js";
import { createMiniCalendar } from "../calendar-ui.js";
import { NAMED_MARKS, formatMarkOptionLabel, getMarkMeta } from "../marks.js";
import { extractCalendarSpec, formatCalendarSummary, deleteNote, loadNote, saveNote } from "../storage.js";
import { CURRENT_SCHEMA_VERSION } from "../storage-core.js";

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

export function initDateTool({
  getSettings,
  getCountdowns,
  saveCountdowns,
  recordHistory,
  scheduleAutoSave,
  cancelAutoSave,
  openSettings,
  openNoteEditor,
  onCountdownsChanged,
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

  let addMode = "add";
  let ageLeapRule = "feb28";
  let bizPickTarget = "start";
  let activeCountdownId = null;
  let countdownRestored = false;
  let countdownTimer = null;
  let countdownSeq = 0;

  // Bind all "today" buttons inside Date view
  document.querySelectorAll("#tool-date .today-btn[data-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.target;
      const input = byId(targetId);
      if (!input) return;
      input.value = getLocalTodayIso();
      syncDateEmptyClass(input);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });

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
  // 1. COUNTDOWN (Multi-countdown + New/Duplicate + 8 Marks + Notes + Mini Cal)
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
  const cdClock = byId("cdClock");
  const cdPhase = byId("cdPhase");
  const cdMarkBadge = byId("cdMarkBadge");
  const cdStatus = byId("cdStatus");
  const cdTrace = byId("cdTrace");
  const cdDetails = byId("cdDetails");
  const cdDetailsBtn = byId("cdDetailsBtn");
  cdDetailsBtn?.addEventListener("click", () => {
    cdDetails.hidden = !cdDetails.hidden;
    cdDetailsBtn.setAttribute("aria-expanded", String(!cdDetails.hidden));
    const key = cdDetails.hidden ? "date.countdown.showDetails" : "date.countdown.hideDetails";
    cdDetailsBtn.dataset.i18n = key;
    cdDetailsBtn.textContent = t(key);
  });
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

  function setCountdownSegments(days, hours, minutes, seconds) {
    if (cdSegDays) cdSegDays.textContent = days;
    if (cdSegHours) cdSegHours.textContent = hours;
    if (cdSegMinutes) cdSegMinutes.textContent = minutes;
    if (cdSegSeconds) cdSegSeconds.textContent = seconds;
  }

  function updateFromNowClock() {
    if (!cdFromNowClock) return;
    const now = getLocalNowMoment();
    // Prose stays in the UI font and reading direction; only the timestamp is isolated LTR monospace.
    cdFromNowClock.replaceChildren(
      el("span", { className: "cd-from-prose", text: t("date.countdown.fromNow") }),
      el("span", { className: "cd-from-sep", text: " · ", attrs: { "aria-hidden": "true" } }),
      el("span", { className: "cd-from-stamp num-ltr", text: localizeDigits(now.date + " " + now.time) })
    );
  }
  updateFromNowClock();
  window.setInterval(updateFromNowClock, 1000);

  function populateMarkSelect() {
    if (!cdMarkSelect) return;
    const opts = [el("option", { value: "", text: formatMarkOptionLabel(null) })];
    for (const m of NAMED_MARKS) {
      opts.push(el("option", { value: m.id, text: formatMarkOptionLabel(m) }));
    }
    cdMarkSelect.replaceChildren(...opts);
  }
  populateMarkSelect();

  function getActiveCountdownItem() {
    const items = getCountdowns().items || [];
    return items.find((it) => it.id === activeCountdownId) || null;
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
    getSelection: () => ({
      singleDate: cdTarget.value || null,
      rangeStart: cdTarget.value || null,
      rangeEnd: cdTarget.value || null,
    }),
    getDateMarks: buildCountdownDateMarksMap,
    onPickDate: (dateIso) => {
      cdTarget.value = dateIso;
      syncDateEmptyClass(cdTarget);
      countdownRestored = false;
      persistActiveCountdown();
      runCountdown(false);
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
    if (cdNoteChip) {
      if (active && active.note && active.note.headline) {
        cdNoteChip.textContent = t("note.chipPrefix") + " " + active.note.headline;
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
    if (items.length === 0) {
      options.push(el("option", { value: "", text: t("date.countdown.noneSaved") }));
    } else {
      for (const item of items) {
        const meta = getMarkMeta(item.mark);
        const prefix = meta ? meta.glyph + " " : "";
        const suffix = item.targetTime ? " " + item.targetTime : "";
        const noteTag = item.note ? " [note]" : "";
        options.push(
          el("option", {
            value: item.id,
            text: prefix + item.title + " · " + item.targetDate + suffix + noteTag,
          })
        );
      }
    }
    cdSelect.replaceChildren(...options);
    if (activeCountdownId && items.some((it) => it.id === activeCountdownId)) {
      cdSelect.value = activeCountdownId;
    } else if (items.length > 0) {
      activeCountdownId = items[0].id;
      cdSelect.value = activeCountdownId;
    } else {
      activeCountdownId = null;
    }
    const hasItems = items.length > 0;
    cdForgetBtn.disabled = !hasItems;
    if (cdDupBtn) cdDupBtn.disabled = !hasItems;
    if (cdNoteBtn) cdNoteBtn.disabled = !hasItems;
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
          const tagLabel = (meta ? meta.glyph + " " + t(meta.labelKey) : t("nav.countdown")) + (isActive ? " · ACTIVE" : "");
          const openBtn = el("button", {
            type: "button",
            className: "hcard-replay-btn",
            text: "Open ↗",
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
                  text: item.targetDate + (item.targetTime ? " · " + item.targetTime : ""),
                }),
                el("div", { className: "history-result dock-cd-title", text: item.title }),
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
      const metaParts = [
        el("span", { className: "num-ltr", text: item.targetDate + (item.targetTime ? " " + item.targetTime : "") }),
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
          el("span", { className: "rail-cd-title", text: item.title }),
          el("span", { className: "rail-cd-meta" }, metaParts),
        ]
      );
      btn.addEventListener("click", () => {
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

  async function persistActiveCountdown(overrideFields = {}) {
    const targetDate = cdTarget.value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return null;
    const title = (cdLabel.value.trim() || "Countdown " + targetDate).slice(0, 120);
    const targetTime = cdTime.value.trim() || null;
    const doc = getCountdowns();
    const items = Array.isArray(doc.items) ? [...doc.items] : [];
    const existing = items.find((it) => it.id === activeCountdownId) || null;
    const markVal = cdMarkSelect ? cdMarkSelect.value || null : existing?.mark || null;
    const entry = {
      id: activeCountdownId || makeCountdownId(),
      title,
      targetDate,
      targetTime,
      targetUtcOffsetMinutes: getTargetUtcOffsetMinutes(targetDate, targetTime || "00:00:00"),
      savedAtMs: existing?.savedAtMs || Date.now(),
      finishedSeenAtMs: existing?.finishedSeenAtMs ?? null,
      mark: overrideFields.mark !== undefined ? overrideFields.mark : markVal,
      note: overrideFields.note !== undefined ? overrideFields.note : (existing?.note ?? null),
    };
    const idx = items.findIndex((it) => it.id === entry.id);
    if (idx >= 0) items[idx] = entry;
    else items.unshift(entry);
    activeCountdownId = entry.id;
    const nextDoc = { schemaVersion: 1, items: items.slice(0, 200) };
    const validated = await engineCall("countdowns.validate", nextDoc);
    if (validated.ok === "true") {
      await saveCountdowns(nextDoc);
      renderCountdownSelect();
      return entry;
    }
    return null;
  }

  function stopCountdownTimer() {
    if (countdownTimer !== null) {
      window.clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function startCountdownTimer() {
    if (countdownTimer !== null) return;
    countdownTimer = window.setInterval(() => {
      if (cdTarget.value) {
        runCountdown(false, true);
      } else {
        stopCountdownTimer();
      }
    }, 1000);
  }

  async function runCountdown(record = false, isTick = false) {
    const seq = ++countdownSeq;
    const targetDate = cdTarget.value.trim();
    const targetTime = cdTime.value.trim();
    clearFieldError(cdTarget);
    clearFieldError(cdTime);
    if (!targetDate) {
      stopCountdownTimer();
      cdClock.textContent = "—";
      cdClock.className = "countdown-big is-idle num-ltr sr-only";
      setCountdownSegments("--", "--", "--", "--");
      cdPhase.classList.add("hidden");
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

    const now = getLocalNowMoment();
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
      if (resp.error?.field === "target.time" || resp.error?.field === "time") {
        setFieldError(cdTime, msg);
      } else {
        setFieldError(cdTarget, msg);
      }
      renderErrorResult(cdResult, msg);
      cdClock.textContent = "—";
      cdPhase.classList.add("hidden");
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
    const target = t("date.countdown.untilTarget", { date: localizeDigits(r.targetDate), time: localizeDigits(r.targetTime), day });
    const label = cdLabel.value.trim();
    delete cdStatus.dataset.i18n;
    cdStatus.textContent = label ? label + " · " + target : target;
    renderTraceList(cdTrace, r.traceLines);

    const subLines = [];
    if (r.status === "future" && r.targetDate >= r.nowDate) {
      const bizResp = await engineCall("date.business_days", {
        startDate: r.nowDate,
        endDate: r.targetDate,
        includeEndDay: false,
        calendar: extractCalendarSpec(getSettings()),
      });
      if (seq !== countdownSeq) return;
      if (bizResp.ok === "true") {
        subLines.push(
          "business days left: " +
            bizResp.result.businessDays +
            " (" +
            formatCalendarSummary(getSettings()) +
            ")"
        );
      }
    }
    subLines.push(
      Math.abs(r.totalSeconds).toLocaleString("en-US") +
        " seconds · " +
        Math.abs(r.totalMinutes).toLocaleString("en-US") +
        " minutes · " +
        Math.abs(r.totalHours).toLocaleString("en-US") +
        " hours"
    );
    subLines.push(
      "Target: " + r.targetDate + " " + r.targetTime + " (" + r.targetWeekday + "), local clock."
    );

    renderInlineResult(cdResult, r.summaryText, subLines);
    copyTexts.countdown = r.copyText;
    stepTexts.countdown = r.traceLines.join("\n") + "\n-> " + r.text;
    if (cdCopyStepsBtn) cdCopyStepsBtn.disabled = false;

    if (!isTick) {
      cdCal.focusDate(r.targetDate);
    }
    startCountdownTimer();

    const historyPayload = {
      tool: "date",
      calculator: "countdown",
      expression:
        (cdLabel.value.trim() ? cdLabel.value.trim() + " · " : "") +
        r.targetDate +
        (targetTime ? " " + targetTime : ""),
      result: r.text,
      mark: cdMarkSelect ? cdMarkSelect.value || null : null,
      ref: {
        traceLines: r.traceLines,
        clockAnchor: {
          nowDate: now.date,
          nowTime: now.time,
          utcOffsetMinutes: now.utcOffsetMinutes,
        },
      },
      inputs: {
        label: cdLabel.value.trim(),
        targetDate,
        targetTime,
        mark: cdMarkSelect ? cdMarkSelect.value || "" : "",
      },
    };

    if (record) {
      cancelAutoSave("date:countdown");
      await persistActiveCountdown();
      await recordHistory({ ...historyPayload, savedBy: "manual" });
    } else if (!isTick) {
      scheduleAutoSave("date:countdown", historyPayload);
    }
  }

  cdSelect.addEventListener("change", () => {
    const items = getCountdowns().items || [];
    const found = items.find((it) => it.id === cdSelect.value);
    if (!found) return;
    activeCountdownId = found.id;
    countdownRestored = true;
    cdLabel.value = found.title || "";
    cdTarget.value = found.targetDate || "";
    cdTime.value = found.targetTime || "";
    if (cdMarkSelect) cdMarkSelect.value = found.mark || "";
    syncDateEmptyClass(cdTarget);
    syncDateEmptyClass(cdTime);
    syncActiveCountdownBadge();
    renderRailCountdowns(items);
    runCountdown(false);
  });

  cdMarkSelect?.addEventListener("change", async () => {
    syncActiveCountdownBadge();
    if (cdTarget.value) {
      await persistActiveCountdown();
      cdCal.render();
    }
  });

  cdNewBtn.addEventListener("click", async () => {
    activeCountdownId = makeCountdownId();
    countdownRestored = false;
    cdLabel.value = "";
    cdTarget.value = addDaysToIso(getLocalTodayIso(), 30);
    cdTime.value = "18:00";
    if (cdMarkSelect) cdMarkSelect.value = "milestone";
    syncDateEmptyClass(cdTarget);
    syncDateEmptyClass(cdTime);
    await persistActiveCountdown({ note: null });
    await runCountdown(false);
    cdLabel.focus();
  });

  cdDupBtn?.addEventListener("click", async () => {
    const active = getActiveCountdownItem();
    if (!active) return;
    const newId = makeCountdownId();
    const copyTitle = (active.title + " (copy)").slice(0, 120);
    let copiedNoteLink = null;
    if (active.note) {
      const origNote = await loadNote(active.id);
      if (origNote && !origNote._readOnly) {
        const cloned = {
          schemaVersion: CURRENT_SCHEMA_VERSION,
          id: newId,
          headline: origNote.headline,
          body: origNote.body,
          updatedAtMs: Date.now(),
        };
        const saved = await saveNote(cloned);
        if (saved.ok) {
          copiedNoteLink = { headline: origNote.headline, hasBody: Boolean(origNote.body.trim()) };
        }
      }
    }
    const items = [...(getCountdowns().items || [])];
    const clonedItem = {
      ...structuredClone(active),
      id: newId,
      title: copyTitle,
      savedAtMs: Date.now(),
      note: copiedNoteLink,
    };
    items.unshift(clonedItem);
    const nextDoc = { schemaVersion: 1, items: items.slice(0, 200) };
    const validated = await engineCall("countdowns.validate", nextDoc);
    if (validated.ok === "true") {
      await saveCountdowns(nextDoc);
      activeCountdownId = newId;
      cdLabel.value = clonedItem.title;
      cdTarget.value = clonedItem.targetDate;
      cdTime.value = clonedItem.targetTime || "";
      if (cdMarkSelect) cdMarkSelect.value = clonedItem.mark || "";
      syncDateEmptyClass(cdTarget);
      syncDateEmptyClass(cdTime);
      renderCountdownSelect();
      await runCountdown(false);
      cdLabel.focus();
    }
  });

  async function openActiveCountdownNote(trigger) {
    let active = getActiveCountdownItem();
    if (!active && cdTarget.value) {
      active = await persistActiveCountdown();
    }
    if (!active) return;
    openNoteEditor({
      targetType: "countdown",
      id: active.id,
      targetTitle: active.title + " · " + active.targetDate,
      existingLink: active.note,
      trigger,
      onSaved: async (id, link) => {
        const doc = getCountdowns();
        const items = (doc.items || []).map((it) => (it.id === id ? { ...it, note: link } : it));
        await saveCountdowns({ schemaVersion: 1, items });
        renderCountdownSelect();
      },
      onDeleted: async (id) => {
        const doc = getCountdowns();
        const items = (doc.items || []).map((it) => (it.id === id ? { ...it, note: null } : it));
        await saveCountdowns({ schemaVersion: 1, items });
        renderCountdownSelect();
      },
    });
  }

  cdNoteBtn?.addEventListener("click", (ev) => openActiveCountdownNote(ev.currentTarget));
  cdNoteChip?.addEventListener("click", (ev) => openActiveCountdownNote(ev.currentTarget));

  cdForgetBtn.addEventListener("click", async () => {
    const doc = getCountdowns();
    const deletedId = activeCountdownId;
    const remaining = (doc.items || []).filter((it) => it.id !== deletedId);
    const nextDoc = { schemaVersion: 1, items: remaining };
    await saveCountdowns(nextDoc);
    if (deletedId) {
      await deleteNote(deletedId);
    }
    if (remaining.length > 0) {
      activeCountdownId = remaining[0].id;
      cdLabel.value = remaining[0].title || "";
      cdTarget.value = remaining[0].targetDate || "";
      cdTime.value = remaining[0].targetTime || "";
      if (cdMarkSelect) cdMarkSelect.value = remaining[0].mark || "";
      countdownRestored = true;
    } else {
      activeCountdownId = null;
      cdLabel.value = "";
      cdTarget.value = "";
      cdTime.value = "";
      if (cdMarkSelect) cdMarkSelect.value = "";
      countdownRestored = false;
    }
    syncDateEmptyClass(cdTarget);
    syncDateEmptyClass(cdTime);
    renderCountdownSelect();
    runCountdown(false);
  });

  cdLabel.addEventListener("change", () => {
    if (cdTarget.value) {
      persistActiveCountdown();
      runCountdown(false);
    }
  });
  cdTarget.addEventListener("input", () => {
    countdownRestored = false;
    runCountdown(false);
  });
  cdTime.addEventListener("input", () => {
    countdownRestored = false;
    runCountdown(false);
  });

  document.querySelectorAll("#card-countdown .quick-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.quick;
      const today = getLocalTodayIso();
      if (kind === "newYear") {
        const nextYear = Number(today.slice(0, 4)) + 1;
        cdTarget.value = pad4(nextYear) + "-01-01";
        if (!cdTime.value) cdTime.value = "00:00";
      } else if (kind === "plus30") {
        cdTarget.value = addDaysToIso(today, 30);
      } else if (kind === "plus100") {
        cdTarget.value = addDaysToIso(today, 100);
      }
      countdownRestored = false;
      syncDateEmptyClass(cdTarget);
      syncDateEmptyClass(cdTime);
      persistActiveCountdown();
      runCountdown(false);
    });
  });

  byId("calcCdBtn").addEventListener("click", () => runCountdown(true));
  byId("resetCdBtn").addEventListener("click", () => {
    cancelAutoSave("date:countdown");
    clearCardFieldErrors(byId("card-countdown"));
    cdLabel.value = "";
    cdTarget.value = "";
    cdTime.value = "";
    countdownRestored = false;
    syncDateEmptyClass(cdTarget);
    syncDateEmptyClass(cdTime);
    runCountdown(false);
  });
  byId("copyCdBtn").addEventListener("click", async () => {
    if (!copyTexts.countdown) await runCountdown(false);
    if (copyTexts.countdown) {
      await copyToClipboard(copyTexts.countdown, byId("copyCdBtn"), t("action.copy"), t("action.copied"));
      await runCountdown(true);
    }
  });
  cdCopyStepsBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.countdown, cdCopyStepsBtn, t("action.copySteps"), t("action.copied"))
  );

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

  async function runBetween(record = false) {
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
    const dirNote = r.direction === "backward" ? " (earlier end date)" : "";
    renderInlineResult(betweenResult, r.breakdownText + dirNote, [
      r.summaryText + " · " + r.weeksText,
      r.totalHours.toLocaleString("en-US") +
        " hours · " +
        r.totalMinutes.toLocaleString("en-US") +
        " minutes · " +
        r.totalSeconds.toLocaleString("en-US") +
        " seconds",
      r.startDate + " (" + r.startWeekday + ") → " + r.endDate + " (" + r.endWeekday + ")",
    ]);
    renderTraceList(betweenTrace, r.traceLines);
    renderSingleLiveResult(betweenLiveResult, r.summaryText);
    copyTexts.between = r.copyText;
    stepTexts.between = r.traceLines.join("\n") + "\n-> " + r.summaryText;
    if (copyStepsBetweenBtn) copyStepsBetweenBtn.disabled = false;

    const payload = {
      tool: "date",
      calculator: "between",
      expression: r.startDate + " → " + r.endDate + (r.includeEndDay ? " (+1d)" : ""),
      result: r.summaryText,
      ref: { traceLines: r.traceLines },
      inputs: { startDate, endDate, includeEndDay: betweenIncludeEnd.checked },
    };
    if (record) {
      cancelAutoSave("date:between");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else {
      scheduleAutoSave("date:between", payload);
    }
  }

  betweenStart.addEventListener("input", () => runBetween(false));
  betweenEnd.addEventListener("input", () => runBetween(false));
  betweenIncludeEnd.addEventListener("change", () => runBetween(false));
  byId("swapBetweenBtn").addEventListener("click", () => {
    const tmp = betweenStart.value;
    betweenStart.value = betweenEnd.value;
    betweenEnd.value = tmp;
    syncDateEmptyClass(betweenStart);
    syncDateEmptyClass(betweenEnd);
    runBetween(false);
  });
  byId("calcBetweenBtn").addEventListener("click", () => runBetween(true));
  byId("resetBetweenBtn").addEventListener("click", () => {
    cancelAutoSave("date:between");
    clearCardFieldErrors(byId("card-between"));
    betweenStart.value = "";
    betweenEnd.value = "";
    betweenIncludeEnd.checked = false;
    syncDateEmptyClass(betweenStart);
    syncDateEmptyClass(betweenEnd);
    runBetween(false);
  });
  byId("copyBetweenBtn").addEventListener("click", async () => {
    if (!copyTexts.between) await runBetween(false);
    if (copyTexts.between) {
      await copyToClipboard(copyTexts.between, byId("copyBetweenBtn"), t("action.copy"), t("action.copied"));
      await runBetween(true);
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

  function setAddMode(next) {
    addMode = next === "subtract" ? "subtract" : "add";
    byId("addModeAddBtn").classList.toggle("active", addMode === "add");
    byId("addModeAddBtn").setAttribute("aria-pressed", String(addMode === "add"));
    byId("addModeSubtractBtn").classList.toggle("active", addMode === "subtract");
    byId("addModeSubtractBtn").setAttribute("aria-pressed", String(addMode === "subtract"));
    runAdd(false);
  }

  byId("addModeAddBtn").addEventListener("click", () => setAddMode("add"));
  byId("addModeSubtractBtn").addEventListener("click", () => setAddMode("subtract"));

  addBusiness.addEventListener("change", () => {
    addBusinessNote.classList.toggle("hidden", !addBusiness.checked);
    addCalendarSummary.classList.toggle("hidden", !addBusiness.checked);
    refreshCalendarSummaries();
    runAdd(false);
  });

  async function runAdd(record = false) {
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
    const subLines = [
      r.resultDate + " · " + (r.calendarDaysDelta >= 0 ? "+" : "") + r.calendarDaysDelta + " calendar days",
    ];
    if (r.monthClamped) subLines.push("Clamped to month end.");
    if (r.businessDays && r.skippedWeekendDays !== null) {
      subLines.push(
        "Skipped " + r.skippedWeekendDays + " weekend days and " + (r.skippedHolidays || 0) + " holidays."
      );
    }
    const warn = r.warnings.length > 0 ? "Range extends outside 1900–2199 holiday window." : null;
    renderInlineResult(addResult, r.resultLongText, subLines, warn);
    renderTraceList(addTrace, r.traceLines);
    renderSingleLiveResult(addLiveResult, r.resultLongText);
    copyTexts.add = r.copyText;
    stepTexts.add = r.traceLines.join("\n") + "\n-> " + r.resultLongText;
    if (copyStepsAddBtn) copyStepsAddBtn.disabled = false;

    const payload = {
      tool: "date",
      calculator: "add",
      expression: r.expressionText,
      result: r.resultDate,
      ref: {
        traceLines: r.traceLines,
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
    if (record) {
      cancelAutoSave("date:add");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else {
      scheduleAutoSave("date:add", payload);
    }
  }

  [addStart, addYears, addMonths, addWeeks, addDays].forEach((inp) =>
    inp.addEventListener("input", () => runAdd(false))
  );
  byId("calcAddBtn").addEventListener("click", () => runAdd(true));
  byId("resetAddBtn").addEventListener("click", () => {
    cancelAutoSave("date:add");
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
    setAddMode("add");
  });
  byId("copyAddBtn").addEventListener("click", async () => {
    if (!copyTexts.add) await runAdd(false);
    if (copyTexts.add) {
      await copyToClipboard(copyTexts.add, byId("copyAddBtn"), t("action.copy"), t("action.copied"));
      await runAdd(true);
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
      runBusiness(false);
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

  async function runBusiness(record = false) {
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
    const warn = r.warnings.length > 0 ? "Range extends outside 1900–2199 holiday window." : null;
    renderInlineResult(bizResult, r.summaryText, [r.breakdownText, r.formulaText], warn);
    renderTraceList(bizTrace, r.traceLines);
    renderSingleLiveResult(bizLiveResult, r.summaryText);
    copyTexts.business = r.copyText;
    stepTexts.business = r.traceLines.join("\n") + "\n-> " + r.summaryText;
    if (copyStepsBizBtn) copyStepsBizBtn.disabled = false;

    if (r.holidays.length > 0) {
      bizHolidayHits.classList.remove("hidden");
      const items = r.holidays.map((h) =>
        el("li", {}, [
          el("span", { className: "holiday-hit-date", text: h.date }),
          el("span", { className: "holiday-hit-name", text: h.name }),
          h.approximate ? el("span", { className: "approx-tag", text: "~est" }) : null,
        ])
      );
      bizHolidayList.replaceChildren(...items);
      if (r.holidaysTruncated) {
        bizHolidayMore.textContent = "Showing first " + r.holidays.length + " of " + r.holidayDays + " holiday dates.";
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
      expression: r.startDate + " → " + r.endDate + (r.includeEndDay ? " (+1d)" : ""),
      result: r.summaryText,
      ref: {
        traceLines: r.traceLines,
        calendarSummary: formatCalendarSummary(getSettings()),
      },
      inputs: { startDate, endDate, includeEndDay: bizIncludeEnd.checked },
    };
    if (record) {
      cancelAutoSave("date:business");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else {
      scheduleAutoSave("date:business", payload);
    }
  }

  bizStart.addEventListener("input", () => runBusiness(false));
  bizEnd.addEventListener("input", () => runBusiness(false));
  bizIncludeEnd.addEventListener("change", () => runBusiness(false));
  byId("swapBizBtn").addEventListener("click", () => {
    const tmp = bizStart.value;
    bizStart.value = bizEnd.value;
    bizEnd.value = tmp;
    syncDateEmptyClass(bizStart);
    syncDateEmptyClass(bizEnd);
    runBusiness(false);
  });
  byId("calcBizBtn").addEventListener("click", () => runBusiness(true));
  byId("resetBizBtn").addEventListener("click", () => {
    cancelAutoSave("date:business");
    clearCardFieldErrors(byId("card-business"));
    bizStart.value = "";
    bizEnd.value = "";
    bizIncludeEnd.checked = false;
    syncDateEmptyClass(bizStart);
    syncDateEmptyClass(bizEnd);
    runBusiness(false);
  });
  byId("copyBizBtn").addEventListener("click", async () => {
    if (!copyTexts.business) await runBusiness(false);
    if (copyTexts.business) {
      await copyToClipboard(copyTexts.business, byId("copyBizBtn"), t("action.copy"), t("action.copied"));
      await runBusiness(true);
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

  function setAgeLeapRule(next) {
    ageLeapRule = next === "mar1" ? "mar1" : "feb28";
    byId("ageLeapFeb28Btn").classList.toggle("active", ageLeapRule === "feb28");
    byId("ageLeapFeb28Btn").setAttribute("aria-pressed", String(ageLeapRule === "feb28"));
    byId("ageLeapMar1Btn").classList.toggle("active", ageLeapRule === "mar1");
    byId("ageLeapMar1Btn").setAttribute("aria-pressed", String(ageLeapRule === "mar1"));
    runAge(false);
  }

  byId("ageLeapFeb28Btn").addEventListener("click", () => setAgeLeapRule("feb28"));
  byId("ageLeapMar1Btn").addEventListener("click", () => setAgeLeapRule("mar1"));

  async function runAge(record = false) {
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
    const subLines = [
      "Born on " +
        r.bornWeekday +
        " · " +
        r.totalDays.toLocaleString("en-US") +
        " days (" +
        r.totalWeeks.toLocaleString("en-US") +
        " weeks, " +
        r.weekRemainderDays +
        " days)",
    ];
    if (r.nextBirthday) {
      subLines.push(
        r.nextBirthday.isToday
          ? "Birthday today! Turning " + r.nextBirthday.turningAge + " (" + r.nextBirthday.longText + ")."
          : "Next birthday: " +
              r.nextBirthday.longText +
              " (in " +
              r.nextBirthday.untilText +
              ", turning " +
              r.nextBirthday.turningAge +
              ")."
      );
    }
    renderInlineResult(ageResult, r.ageText, subLines);
    renderTraceList(ageTrace, r.traceLines);
    renderSingleLiveResult(ageLiveResult, r.ageText);
    copyTexts.age = r.copyText;
    stepTexts.age = r.traceLines.join("\n") + "\n-> " + r.ageText;
    if (copyStepsAgeBtn) copyStepsAgeBtn.disabled = false;

    const payload = {
      tool: "date",
      calculator: "age",
      expression: "born " + r.birthDate + " as of " + r.asOfDate,
      result: r.ageText,
      ref: {
        traceLines: r.traceLines,
        clockAnchor: { asOfDate: r.asOfDate },
      },
      inputs: { birthDate, asOfDate: ageAsOf.value.trim(), leapDayRule: ageLeapRule },
    };
    if (record) {
      cancelAutoSave("date:age");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else {
      scheduleAutoSave("date:age", payload);
    }
  }

  ageBirth.addEventListener("input", () => runAge(false));
  ageAsOf.addEventListener("input", () => runAge(false));
  byId("calcAgeBtn").addEventListener("click", () => runAge(true));
  byId("resetAgeBtn").addEventListener("click", () => {
    cancelAutoSave("date:age");
    clearCardFieldErrors(byId("card-age"));
    ageBirth.value = "";
    ageAsOf.value = "";
    syncDateEmptyClass(ageBirth);
    syncDateEmptyClass(ageAsOf);
    setAgeLeapRule("feb28");
  });
  byId("copyAgeBtn").addEventListener("click", async () => {
    if (!copyTexts.age) await runAge(false);
    if (copyTexts.age) {
      await copyToClipboard(copyTexts.age, byId("copyAgeBtn"), t("action.copy"), t("action.copied"));
      await runAge(true);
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
      runInfo(false);
    },
  });

  async function runInfo(record = false) {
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
    const rows = [
      ["ISO week", r.isoWeekText + " (" + r.isoWeeksInYear + " wks)"],
      ["Day of year", r.dayOfYear + " / " + r.daysInYear + " (" + r.daysRemainingInYear + " left)"],
      ["Quarter", "Q" + r.quarter + " · " + (r.isLeapYear ? "Leap year" : "Common year")],
      ["Epoch / JDN", "Unix " + r.unixTimestamp + " · JDN " + r.julianDayNumber],
    ];
    if (r.relativeText) rows.push(["Relative", r.relativeText]);

    const grid = el("div", { className: "info-rows" });
    for (const [k, v] of rows) {
      grid.appendChild(el("span", { className: "info-key", text: k }));
      grid.appendChild(el("span", { className: "info-val num-ltr", text: v }));
    }

    infoResult.replaceChildren(
      el("div", { className: "result-primary" }, [
        el("span", { className: "result-prefix", text: "=", attrs: { "aria-hidden": "true" } }),
        el("span", { className: "result-value num-ltr", text: r.longText }),
      ]),
      grid
    );
    renderTraceList(infoTrace, r.traceLines);
    renderSingleLiveResult(infoLiveResult, r.longText);
    copyTexts.info = r.copyText;
    stepTexts.info = r.traceLines.join("\n") + "\n-> " + r.longText;
    if (copyStepsInfoBtn) copyStepsInfoBtn.disabled = false;
    infoCal.focusDate(r.date);

    const payload = {
      tool: "date",
      calculator: "info",
      expression: r.date,
      result: r.longText,
      ref: {
        traceLines: r.traceLines,
        clockAnchor: { today: todayIso },
      },
      inputs: { date },
    };
    if (record) {
      cancelAutoSave("date:info");
      await recordHistory({ ...payload, savedBy: "manual" });
    } else {
      scheduleAutoSave("date:info", payload);
    }
  }

  infoDate.addEventListener("input", () => runInfo(false));
  byId("calcInfoBtn").addEventListener("click", () => runInfo(true));
  byId("resetInfoBtn").addEventListener("click", () => {
    cancelAutoSave("date:info");
    clearCardFieldErrors(byId("card-info"));
    infoDate.value = "";
    syncDateEmptyClass(infoDate);
    runInfo(false);
  });
  byId("copyInfoBtn").addEventListener("click", async () => {
    if (!copyTexts.info) await runInfo(false);
    if (copyTexts.info) {
      await copyToClipboard(copyTexts.info, byId("copyInfoBtn"), t("action.copy"), t("action.copied"));
      await runInfo(true);
    }
  });
  copyStepsInfoBtn?.addEventListener("click", () =>
    copyToClipboard(stepTexts.info, copyStepsInfoBtn, t("action.copySteps"), t("action.copied"))
  );

  // Enter key submits active card
  const enterMap = [
    ["card-countdown", () => runCountdown(true)],
    ["card-between", () => runBetween(true)],
    ["card-add", () => runAdd(true)],
    ["card-business", () => runBusiness(true)],
    ["card-age", () => runAge(true)],
    ["card-info", () => runInfo(true)],
  ];
  for (const [cardId, fn] of enterMap) {
    byId(cardId)?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && ev.target instanceof HTMLInputElement) {
        ev.preventDefault();
        fn();
      }
    });
  }

  // Initial load: restore saved countdown (or initialize mini calendars)
  function bootDateState() {
    refreshCalendarSummaries();
    renderCountdownSelect();
    const items = getCountdowns().items || [];
    if (items.length > 0) {
      const first = items[0];
      activeCountdownId = first.id;
      countdownRestored = true;
      cdLabel.value = first.title || "";
      cdTarget.value = first.targetDate || "";
      cdTime.value = first.targetTime || "";
      if (cdMarkSelect) cdMarkSelect.value = first.mark || "";
      syncDateEmptyClass(cdTarget);
      syncDateEmptyClass(cdTime);
      syncActiveCountdownBadge();
      runCountdown(false);
    } else {
      cdCal.render();
    }
    bizCal.render();
    infoCal.render();
  }

  function onSettingsChanged() {
    refreshCalendarSummaries();
    if (cdTarget.value) runCountdown(false);
    else cdCal.render();
    if (addStart.value) runAdd(false);
    if (bizStart.value && bizEnd.value) runBusiness(false);
    else bizCal.render();
    infoCal.render();
  }

  function onCountdownsReplaced() {
    renderCountdownSelect();
    const items = getCountdowns().items || [];
    if (items.length > 0) {
      const first = items[0];
      activeCountdownId = first.id;
      cdLabel.value = first.title || "";
      cdTarget.value = first.targetDate || "";
      cdTime.value = first.targetTime || "";
      if (cdMarkSelect) cdMarkSelect.value = first.mark || "";
      syncDateEmptyClass(cdTarget);
      syncDateEmptyClass(cdTime);
      runCountdown(false);
    } else {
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

  // DCT Mode Switcher (Zero-Scroll 6-mode pill strip)
  const DCT_MODES = ["countdown", "between", "add", "business", "age", "info"];
  function setActiveMode(nextMode) {
    const mode = DCT_MODES.includes(nextMode) ? nextMode : "countdown";
    document.querySelectorAll("#dctModeStrip [data-dct-mode]").forEach((btn) => {
      const active = btn.dataset.dctMode === mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("#tool-date .calc-section[data-calc]").forEach((card) => {
      card.classList.toggle("is-active-mode", card.dataset.calc === mode);
    });
    if (mode === "countdown") cdCal.render();
    else if (mode === "business") bizCal.render();
    else if (mode === "info") infoCal.render();
  }

  document.querySelectorAll("#dctModeStrip [data-dct-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setActiveMode(btn.dataset.dctMode));
  });

  async function restoreEntry(entry) {
    const inp = entry.inputs || {};
    if (entry.calculator && DCT_MODES.includes(entry.calculator)) {
      setActiveMode(entry.calculator);
    }
    if (entry.calculator === "countdown") {
      cdLabel.value = inp.label || "";
      cdTarget.value = inp.targetDate || "";
      cdTime.value = inp.targetTime || "";
      if (cdMarkSelect) cdMarkSelect.value = inp.mark || entry.mark || "";
      syncDateEmptyClass(cdTarget);
      syncDateEmptyClass(cdTime);
      syncActiveCountdownBadge();
      await runCountdown(false);
      return "card-countdown";
    }
    if (entry.calculator === "between") {
      betweenStart.value = inp.startDate || "";
      betweenEnd.value = inp.endDate || "";
      betweenIncludeEnd.checked = Boolean(inp.includeEndDay);
      syncDateEmptyClass(betweenStart);
      syncDateEmptyClass(betweenEnd);
      await runBetween(false);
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
      setAddMode(inp.operation || "add");
      return "card-add";
    }
    if (entry.calculator === "business") {
      bizStart.value = inp.startDate || "";
      bizEnd.value = inp.endDate || "";
      bizIncludeEnd.checked = Boolean(inp.includeEndDay);
      syncDateEmptyClass(bizStart);
      syncDateEmptyClass(bizEnd);
      await runBusiness(false);
      return "card-business";
    }
    if (entry.calculator === "age") {
      ageBirth.value = inp.birthDate || "";
      ageAsOf.value = inp.asOfDate || "";
      syncDateEmptyClass(ageBirth);
      syncDateEmptyClass(ageAsOf);
      setAgeLeapRule(inp.leapDayRule || "feb28");
      return "card-age";
    }
    if (entry.calculator === "info") {
      infoDate.value = inp.date || "";
      syncDateEmptyClass(infoDate);
      await runInfo(false);
      return "card-info";
    }
    return null;
  }

  bootDateState();
  setActiveMode("countdown");

  return {
    setActiveMode,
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

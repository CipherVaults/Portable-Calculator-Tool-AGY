/* Portable Calculator Tool — Reusable 42-Cell Mini Calendar backed by date.month_grid
 * Supports optional date marks (8 WCAG AA-safe named glyphs/tokens) for saved countdowns.
 */

import { engineCall } from "./engine.js";
import { el } from "./dom.js";
import { localizeDigits, t } from "./i18n.js";
import { extractCalendarSpec } from "./storage.js";

export function createMiniCalendar({
  titleEl,
  weekdaysEl,
  gridEl,
  prevBtn,
  nextBtn,
  todayBtn,
  getSettings,
  getTodayIso,
  getSelection,
  getDateMarks,
  onPickDate,
}) {
  const todayParts = getTodayIso().split("-").map(Number);
  let viewYear = todayParts[0] || 2026;
  let viewMonth = todayParts[1] || 1;
  let renderSeq = 0;

  async function render() {
    const seq = ++renderSeq;
    const settings = getSettings();
    const firstDayOfWeek = settings?.dateCalendar?.firstDayOfWeek === "sunday" ? "sunday" : "monday";
    const selection = getSelection() || {};
    const dateMarks = typeof getDateMarks === "function" ? getDateMarks() : null;
    const req = {
      year: viewYear,
      month: viewMonth,
      firstDayOfWeek,
      today: getTodayIso(),
      rangeStart: selection.rangeStart || null,
      rangeEnd: selection.rangeEnd || null,
      calendar: extractCalendarSpec(settings),
    };
    const resp = await engineCall("date.month_grid", req);
    if (seq !== renderSeq || resp.ok !== "true") return;
    const grid = resp.result;

    titleEl.textContent = t("cal.monthYear", {
      month: t("cal.months").split("|")[viewMonth - 1],
      year: localizeDigits(viewYear),
    });
    prevBtn.disabled = viewYear <= 1 && viewMonth <= 1;
    nextBtn.disabled = viewYear >= 9999 && viewMonth >= 12;

    const weekendSet = new Set(req.calendar.weekend || [6, 7]);
    const weekdays = t("cal.shortWeekdays").split("|");
    const headerNodes = grid.weekdayHeaders.map((_, idx) => {
      const isoDow = firstDayOfWeek === "sunday" ? (idx === 0 ? 7 : idx) : idx + 1;
      return el("span", {
        className: weekendSet.has(isoDow) ? "mini-cal-dow weekend" : "mini-cal-dow",
        text: weekdays[isoDow - 1],
      });
    });
    weekdaysEl.replaceChildren(...headerNodes);

    const cellNodes = grid.cells.map((cell) => {
      const classes = ["mini-cal-cell"];
      if (!cell.inMonth) classes.push("out");
      if (cell.outOfRange) classes.push("out-of-range");
      if (cell.weekend) classes.push("weekend");
      if (cell.holiday) classes.push("holiday");
      if (cell.approximate) classes.push("approx");
      if (cell.isToday) classes.push("today");
      if (cell.inRange) classes.push("in-range");
      if (selection.singleDate && cell.date === selection.singleDate) {
        classes.push("selected", "endpoint");
      } else {
        if (cell.isRangeStart) classes.push("pick-start", "endpoint");
        if (cell.isRangeEnd) classes.push("pick-end", "endpoint");
      }

      const markInfo = dateMarks instanceof Map ? dateMarks.get(cell.date) : null;
      if (markInfo) {
        classes.push("has-mark");
      }

      const titleParts = [];
      if (cell.holidayNames.length > 0) titleParts.push(cell.holidayNames.join(" / "));
      if (markInfo && markInfo.title) titleParts.push(markInfo.title);
      const titleText = titleParts.length > 0 ? titleParts.join(" · ") : cell.date;
      const ariaLabel = markInfo && markInfo.title ? cell.label + ", " + markInfo.title : cell.label;

      const children = [el("span", { className: "cal-cell-num num-ltr", text: localizeDigits(String(cell.day)) })];
      if (markInfo && markInfo.glyph) {
        children.push(
          el("span", {
            className: "cal-cell-mark " + (markInfo.className || ""),
            text: markInfo.glyph,
            attrs: { "aria-hidden": "true" },
          })
        );
      }

      const btn = el(
        "button",
        {
          type: "button",
          className: classes.join(" "),
          attrs: {
            "aria-label": ariaLabel,
            title: titleText,
            disabled: cell.outOfRange ? "true" : null,
          },
          dataset: { date: cell.date },
        },
        children
      );
      if (!cell.outOfRange) {
        btn.addEventListener("click", () => {
          onPickDate(cell.date);
        });
      }
      return btn;
    });
    gridEl.replaceChildren(...cellNodes);
  }

  prevBtn.addEventListener("click", () => {
    if (viewMonth === 1) {
      if (viewYear > 1) {
        viewYear -= 1;
        viewMonth = 12;
      }
    } else {
      viewMonth -= 1;
    }
    render();
  });

  nextBtn.addEventListener("click", () => {
    if (viewMonth === 12) {
      if (viewYear < 9999) {
        viewYear += 1;
        viewMonth = 1;
      }
    } else {
      viewMonth += 1;
    }
    render();
  });

  todayBtn.addEventListener("click", () => {
    const parts = getTodayIso().split("-").map(Number);
    viewYear = parts[0];
    viewMonth = parts[1];
    render();
  });

  function focusDate(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return;
    const parts = isoDate.split("-").map(Number);
    if (parts[0] >= 1 && parts[0] <= 9999 && parts[1] >= 1 && parts[1] <= 12) {
      viewYear = parts[0];
      viewMonth = parts[1];
    }
    render();
  }

  return {
    render,
    focusDate,
  };
}

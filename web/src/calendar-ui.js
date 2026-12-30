/* Portable Calculator Tool — Reusable 42-Cell Mini Calendar backed by date.month_grid
 * Supports optional date marks (8 WCAG AA-safe named glyphs/tokens) for saved countdowns.
 */

import { engineCall } from "./engine.js";
import { el } from "./dom.js";
import { localizeDigits, t } from "./i18n.js";
import { extractCalendarSpec } from "./storage.js";
import { holidayLabel } from "./tools/date-presentation.js";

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
  let drawn = Promise.resolve();
  // The day that a key moves to, until it is drawn. Another redraw in between must not lose it.
  let movingTo = null;
  let shownDate = null;
  titleEl.setAttribute("aria-live", "polite");

  // The promise ends when the newest grid is on screen, also when this one was overtaken.
  function render() {
    drawn = draw(++renderSeq);
    return drawn;
  }

  async function draw(seq) {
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
    if (seq !== renderSeq) return drawn;
    const requestedDate = movingTo;
    movingTo = null;
    if (resp.ok !== "true") return;
    const grid = resp.result;

    const heading = t("cal.monthYear", {
      month: t("cal.months").split("|")[viewMonth - 1],
      year: localizeDigits(viewYear),
    });
    if (titleEl.textContent !== heading) titleEl.textContent = heading;
    prevBtn.disabled = viewYear <= 1 && viewMonth <= 1;
    nextBtn.disabled = viewYear >= 9999 && viewMonth >= 12;

    const weekendSet = new Set(req.calendar.weekend || [6, 7]);
    const weekdays = t("cal.shortWeekdays").split("|");
    const weekdayNames = t("date.weekdays").split("|");
    const months = t("cal.monthsInDate").split("|");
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

      // ISO values and the weekday index come from the engine. The English
      // engine label cannot describe a date in the user's chosen language.
      const [year, month] = cell.date.split("-");
      const label = t("cal.spokenDate", {
        year: localizeDigits(year),
        month: months[Number(month) - 1],
        day: cell.day,
        weekday: weekdayNames[cell.isoWeekday - 1],
      });
      const details = [label];
      if (cell.isToday) details.push(t("cal.legendToday"));
      if (cell.weekend) details.push(t("cal.legendWeekend"));
      if (cell.isRangeStart) details.push(t("date.between.startDate"));
      if (cell.isRangeEnd) details.push(t("date.between.endDate"));
      if (cell.inRange && !cell.isRangeStart && !cell.isRangeEnd) details.push(t("cal.legendRange"));
      for (const name of cell.holidayNames) details.push(holidayLabel({ name, date: cell.date }, req.calendar));
      if (cell.approximate) details.push(t("cal.legendEstimated"));
      if (markInfo?.title) details.push(markInfo.title);
      const ariaLabel = details.join(" · ");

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
            tabindex: "-1",
            title: ariaLabel,
            "aria-current": cell.isToday ? "date" : null,
            "aria-pressed": classes.includes("endpoint") ? "true" : "false",
            disabled: cell.outOfRange ? "true" : null,
          },
          dataset: { date: cell.date },
        },
        children
      );
      if (!cell.outOfRange) {
        btn.addEventListener("click", () => {
          shownDate = null;
          onPickDate(cell.date);
        });
      }
      return btn;
    });
    // Only one tab stop per month. Repainting a picked date should keep
    // the user's place, but never take focus back from another control.
    const active = gridEl.contains(document.activeElement) ? document.activeElement : null;
    const preferred = requestedDate || active?.dataset.date;
    const available = cellNodes.filter(btn => !btn.disabled);
    const current = available.filter(btn => !btn.classList.contains("out"));
    const first = available.find(btn => btn.dataset.date === preferred) ||
      current.find(btn => btn.classList.contains("endpoint")) ||
      current.find(btn => btn.classList.contains("today")) || current[0];
    if (first) first.tabIndex = 0;
    gridEl.replaceChildren(...cellNodes);
    if (active) first?.focus({ preventScroll: !requestedDate });
  }

  gridEl.addEventListener("focusin", event => {
    if (!event.target.matches(".mini-cal-cell")) return;
    const last = gridEl.querySelector('[tabindex="0"]');
    if (last && last !== event.target) last.tabIndex = -1;
    event.target.tabIndex = 0;
  });

  async function moveDay(key) {
    const active = document.activeElement;
    if (!gridEl.contains(active) || !active.dataset.date) return;
    const cells = [...gridEl.children];
    const index = cells.indexOf(active);
    const forward = document.documentElement.dir === "rtl" ? -1 : 1;
    const column = index % 7;
    const days = {
      ArrowRight: forward, ArrowLeft: -forward, ArrowDown: 7, ArrowUp: -7,
      Home: -column, End: 6 - column,
    }[key];
    const target = days === undefined ? null : cells[index + days];
    if (target?.disabled || target === active) return;
    if (target && !target.classList.contains("out")) {
      target.focus();
      return;
    }
    if (target) return focusDate(target.dataset.date, true);
    // Ask the calendar engine for month-end clamping, leap days and dates
    // outside the 42 visible buttons. Never change the selection here.
    const { date } = active.dataset;
    const result = await engineCall("date.add_subtract", {
      date,
      operation: key === "PageUp" || days < 0 ? "subtract" : "add",
      years: "", months: days === undefined ? "1" : "", weeks: "",
      days: days === undefined ? "" : String(Math.abs(days)), businessDays: false,
      calendar: extractCalendarSpec(getSettings()),
    });
    // A redraw replaces the button but keeps its day. Go on unless the focus went elsewhere.
    const now = document.activeElement;
    if (!gridEl.contains(now) || now.dataset.date !== date || result.ok !== "true") return;
    return focusDate(result.result.resultDate, true);
  }

  let moving = Promise.resolve();
  gridEl.addEventListener("keydown", event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
        !["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown"].includes(event.key)) return;
    event.preventDefault();
    moving = moving.then(() => moveDay(event.key));
  });

  prevBtn.addEventListener("click", () => {
    movingTo = null;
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
    movingTo = null;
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
    movingTo = null;
    const parts = getTodayIso().split("-").map(Number);
    viewYear = parts[0];
    viewMonth = parts[1];
    render();
  });

  function focusDate(isoDate, moveFocus = false) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return;
    if (moveFocus) {
      movingTo = isoDate;
    } else {
      // The same date once more, while the keyboard is in the calendar. Stay where the keys went.
      if (isoDate === shownDate && gridEl.contains(document.activeElement)) return render();
      shownDate = isoDate;
      movingTo = null;
    }
    const parts = isoDate.split("-").map(Number);
    if (parts[0] >= 1 && parts[0] <= 9999 && parts[1] >= 1 && parts[1] <= 12) {
      viewYear = parts[0];
      viewMonth = parts[1];
    }
    return render();
  }

  return {
    render,
    focusDate,
  };
}

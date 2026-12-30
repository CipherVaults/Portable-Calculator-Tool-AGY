import assert from "node:assert/strict";
import test from "node:test";
import { extractCalendarSpec, formatCalendarSummary } from "../web/src/storage.js";
import { setLocale, t } from "../web/src/i18n.js";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { addPresentation, businessPresentation } from "../web/src/tools/date-presentation.js";

const settings = weekend => ({ dateCalendar: { weekend } });

test("an empty weekend means seven working days, distinct from a missing or unusable value", () => {
  const weekend = value => extractCalendarSpec(settings(value)).weekend;
  assert.deepEqual(weekend([]), []);
  for (const raw of [null, undefined, "5", {}, [0, 8, 7.5, "6"]]) assert.deepEqual(weekend(raw), [6, 7]);
  assert.deepEqual(weekend([0, 4, 5, "6"]), [4, 5]);
  // Leave these invalid combinations intact so date-core can explain them.
  for (const raw of [[2, 2], [1, 2, 3, 4, 5, 6, 7]]) assert.deepEqual(weekend(raw), raw);
});

test("date summaries and working do not contain empty weekend labels in any language", () => {
  for (const language of Object.keys(I18N_CATALOGS)) {
    setLocale(language);
    const calendar = extractCalendarSpec(settings([]));
    assert.equal(formatCalendarSummary(settings([])), t("cal.noHolidays"), language);
    const days = t("cal.shortWeekdays").split("|");
    assert.equal(formatCalendarSummary(settings([7, 6])), days[5] + "/" + days[6] + " · " + t("cal.noHolidays"));
    const label = t("modal.settings.weekend") + ": ";
    const result = { calendarDays: 7, businessDays: 7, weekendDays: 0, holidayDays: 0,
      weekend: [], holidays: [], warnings: [], startDate: "2026-12-14", endDate: "2026-12-21" };
    const business = businessPresentation(result, calendar);
    const typical = businessPresentation({ ...result, weekend: [6, 7] }, extractCalendarSpec(settings([6, 7])));
    assert.ok(typical.trace.includes(label + days[5] + "/" + days[6]), language);
    const add = addPresentation({
      warnings: [], date: result.startDate, businessStartDate: result.startDate, businessDays: true, weeks: 1, days: 0,
      businessDayCount: 7, skippedWeekendDays: 0, skippedHolidays: 0, calendarDaysDelta: 7,
      resultDate: result.endDate, resultWeekday: "Monday", resultLongText: "Monday, December 21, 2026",
    }, calendar);
    for (const lines of [business.trace, business.copyDetails, add.trace]) {
      assert.ok(!lines.some(line => line === label), language);
    }
  }
});

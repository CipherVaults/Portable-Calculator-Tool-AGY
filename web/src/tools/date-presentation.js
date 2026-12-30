import { formatLocaleNumber, getCurrentLocale, localizeDigits, t, tp } from "../i18n.js";

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const dateStamp = (date, weekday) =>
  localizeDigits(date) + " (" + t("date.weekdays").split("|")[weekdays.indexOf(weekday)] + ")";
const days = (value) => tp("plural.days", value, { count: formatLocaleNumber(value) });
const field = (key, value) => t(key) + ": " + value;
const unit = (key, value) => field(key, formatLocaleNumber(value));
const signed = (value) => (value > 0 ? "+" : "") + formatLocaleNumber(value);
const english = () => getCurrentLocale() === "en";
// The weekend row, such as "Weekend: Sat/Sun". With no weekend (every day is a working
// day) there are no weekday names, so there is no row.
const weekendRows = (weekend) =>
  weekend.length
    ? [field("modal.settings.weekend", weekend.map((d) => t("cal.shortWeekdays").split("|")[d - 1]).join("/"))]
    : [];

function span(r) {
  const parts = ["years", "months", "days"].filter((k) => r[k] !== 0).map((k) => unit("date.add." + k, r[k]));
  return parts.join(" · ") || days(0);
}

function totals(r) {
  return [
    unit("time.hours", Math.abs(r.totalHours)),
    unit("time.minutes", Math.abs(r.totalMinutes)),
    unit("time.seconds", Math.abs(r.totalSeconds)),
  ].join(" · ");
}

// The frozen engine contract exposes intermediate checkpoints in its worked trace.
// Extract only its date and quantity tokens. Arithmetic and clamping stay in Rust.
function calendarWalk(r) {
  const steps = [];
  for (const line of r.traceLines) {
    const matched = /^(\d{4,5}-\d\d-\d\d) \+ (.+?) = (\d{4,5}-\d\d-\d\d)(.*)$/.exec(line);
    if (!matched || /birthday/.test(matched[4])) continue;
    const terms = [...matched[2].matchAll(/([\d,]+) (year|month|day)s?/g)].map((part) =>
      unit("date.add." + part[2] + "s", Number(part[1].replaceAll(",", ""))),
    );
    const note =
      matched[4] &&
      (/mar(?:ch)? 1/i.test(matched[4])
        ? field("date.age.leapRule", t("date.age.mar1"))
        : t("date.result.monthEnd"));
    if (terms.length)
      steps.push(
        localizeDigits(matched[1]) +
          " + (" +
          terms.join(" · ") +
          ") = " +
          localizeDigits(matched[3]) +
          (note ? " · " + note : ""),
      );
  }
  return steps;
}

function range(r) {
  const [lo, hi] = [r.startDate, r.endDate].sort();
  return {
    lo,
    hi,
    label:
      localizeDigits(lo + " → " + hi) +
      " · " +
      t(r.includeEndDay ? "date.between.includeEnd" : "date.result.excludeEnd"),
  };
}

export function countdownPresentation(r) {
  const duration = t("date.countdown.clock", {
    d: formatLocaleNumber(r.days),
    h: localizeDigits(String(r.hours).padStart(2, "0")),
    m: localizeDigits(String(r.minutes).padStart(2, "0")),
    s: localizeDigits(String(r.seconds).padStart(2, "0")),
  });
  const main = english()
    ? r.summaryText
    : t(
        {
          future: "date.countdown.phaseActive",
          past: "date.countdown.phaseElapsed",
          now: "date.countdown.phaseNow",
        }[r.status],
      ) +
      " · " +
      duration;
  const stamp = /: (.+?) = (-?[\d,]+) s/;
  const instants = r.traceLines.slice(0, 2).map((line) => stamp.exec(line));
  const stamps = instants.map((match) =>
    match ? formatLocaleNumber(Number(match[2].replaceAll(",", ""))) : null,
  );
  const endpoints = [r.nowDate + " " + r.nowTime, r.targetDate + " " + r.targetTime].map((iso, index) =>
    field(
      index ? "date.countdown.targetDate" : "date.countdown.fromLabel",
      instants[index] ? localizeDigits(instants[index][1]) + " = " + stamps[index] + " s" : localizeDigits(iso),
    ),
  );
  const details = [
    totals(r),
    localizeDigits(r.nowDate + " " + r.nowTime + " → ") +
      dateStamp(r.targetDate, r.targetWeekday) +
      " " +
      localizeDigits(r.targetTime),
  ];
  const difference =
    stamps.length === 2 && stamps.every((value) => value !== null) ? stamps[1] + " − " + stamps[0] + " = " : "";
  const trace = [
    ...endpoints,
    difference + formatLocaleNumber(r.totalSeconds) + " s",
    formatLocaleNumber(Math.abs(r.totalSeconds)) +
      " = " +
      formatLocaleNumber(r.days) +
      " × " +
      formatLocaleNumber(86400) +
      " + " +
      formatLocaleNumber(r.hours) +
      " × " +
      formatLocaleNumber(3600) +
      " + " +
      formatLocaleNumber(r.minutes) +
      " × 60 + " +
      formatLocaleNumber(r.seconds),
  ];
  return { main, details, trace, live: duration };
}

export function betweenPresentation(r) {
  const { lo, hi, label } = range(r);
  const main = english() ? r.breakdownText : span(r);
  const live = days(r.totalDays);
  const details = [
    live + " · " + unit("date.add.weeks", r.weeks) + " · " + days(r.weekRemainderDays),
    totals(r),
    dateStamp(r.startDate, r.startWeekday) + " → " + dateStamp(r.endDate, r.endWeekday),
  ];
  if (r.direction === "backward") details.push(t("date.result.reversed"));
  return {
    main,
    live,
    details,
    trace: [
      label,
      ...calendarWalk(r),
      localizeDigits(hi + " − " + lo) + (r.includeEndDay ? " + 1" : "") + " = " + live,
    ],
  };
}

export function addPresentation(r, calendar) {
  const main = english() ? r.resultLongText : dateStamp(r.resultDate, r.resultWeekday);
  const details = [
    localizeDigits(r.resultDate) + " · " + field("date.result.calendarDays", signed(r.calendarDaysDelta)),
  ];
  if (r.monthClamped) details.push(t("date.result.monthEnd"));
  const trace = [field("date.add.startDate", localizeDigits(r.date))];
  if (r.years || r.months) {
    const intermediate = r.businessStartDate || / -> ([-\d]+)/.exec(r.traceLines[1])?.[1];
    trace.push(
      unit("date.add.years", r.years) +
        " · " +
        unit("date.add.months", r.months) +
        (intermediate ? " → " + localizeDigits(intermediate) : ""),
    );
    if (r.monthClamped) trace.push(t("date.result.monthEnd"));
  }
  if (r.businessDays) {
    const weekdaysPerWeek = 7 - calendar.weekend.length;
    trace.push(...weekendRows(calendar.weekend));
    trace.push(
      field(
        "date.business.title",
        formatLocaleNumber(r.weeks) +
          " × " +
          formatLocaleNumber(weekdaysPerWeek) +
          " + " +
          formatLocaleNumber(r.days) +
          " = " +
          formatLocaleNumber(r.businessDayCount),
      ),
    );
    trace.push(localizeDigits(r.businessStartDate) + " → " + localizeDigits(r.resultDate));
    details.push(
      unit("date.result.skippedWeekend", r.skippedWeekendDays) +
        " · " +
        unit("date.result.skippedHolidays", r.skippedHolidays),
    );
    trace.push(details.at(-1));
    if (!r.businessDayCount) trace.push(field("date.business.title", r.startIsBusinessDay ? "✓" : "✕"));
    if (r.usedApproximateHolidays) details.push(t("cal.legendEstimated"));
  } else if (r.weeks || r.days) {
    trace.push(
      formatLocaleNumber(r.weeks) +
        " × 7 + " +
        formatLocaleNumber(r.days) +
        " = " +
        days(r.weeks * 7 + r.days) +
        " → " +
        localizeDigits(r.resultDate),
    );
  }
  const offsets = ["years", "months", "weeks", "days"]
    .filter((key) => r[key])
    .map((key) => unit("date.add." + key, r[key]));
  const expression = [localizeDigits(r.date), ...offsets].join(" · ") + " → " + localizeDigits(r.resultDate);
  return {
    main,
    live: main,
    details,
    trace,
    expression,
    copyDetails: [expression],
    warning: r.warnings.length ? t("date.result.holidayWindow") : null,
  };
}

// HolidayHit carries the rule's display name. Custom names retain the owner's spelling.
const holidayKeys = new Map(
  Object.entries({
    "Arafat Day": "arafatDay",
    "Armed Forces Day": "armedForcesDay",
    "Birthday of Martin Luther King, Jr.": "mlkDay",
    "Boxing Day": "boxingDay",
    "Christmas Day": "christmasDay",
    "Columbus Day": "columbusDay",
    "Coptic Christmas": "copticChristmas",
    "Coptic Easter": "copticEaster",
    "Coronation of King Charles III": "coronation2023",
    "Diamond Jubilee bank holiday": "diamondJubilee2012",
    "Early May bank holiday": "earlyMayBankHoliday",
    "Easter Monday": "easterMonday",
    "Eid al-Adha": "eidAlAdha",
    "Eid al-Fitr": "eidAlFitr",
    "Golden Jubilee bank holiday": "goldenJubilee2002",
    "Good Friday": "goodFriday",
    "Independence Day": "independenceDay",
    "Islamic New Year": "islamicNewYear",
    "January 25 Revolution & Police Day": "revolutionDay25Jan",
    "July 23 Revolution Day": "revolutionDay23Jul",
    "June 30 Revolution": "june30Revolution",
    "Juneteenth National Independence Day": "juneteenth",
    "Labor Day": "laborDay",
    "Labour Day": "labourDay",
    "Memorial Day": "memorialDay",
    "Millennium Day": "millennium1999",
    "New Year's Day": "newYearsDay",
    "Platinum Jubilee bank holiday": "platinumJubilee2022",
    "Prophet's Birthday (Mawlid)": "mawlid",
    "Sham el-Nessim": "shamElNessim",
    "Sinai Liberation Day": "sinaiLiberationDay",
    "Spring bank holiday": "springBankHoliday",
    "State Funeral of Queen Elizabeth II": "stateFuneral2022",
    "Summer bank holiday": "summerBankHoliday",
    "Thanksgiving Day": "thanksgivingDay",
    "Veterans Day": "veteransDay",
    "Washington's Birthday (Presidents' Day)": "washingtonsBirthday",
  }),
);

export function holidayLabel(hit, calendar) {
  if (getCurrentLocale() === "en") return hit.name;
  if (calendar.customHolidays.some((item) => item.date === hit.date && item.name === hit.name)) return hit.name;
  return hit.name
    .split(" / ")
    .map((name) => {
      if (calendar.customHolidays.some((item) => item.date === hit.date && item.name === name)) return name;
      const base = name.replace(/ \((?:observed|substitute day)\)$/, "");
      const key =
        base === "Royal Wedding Day" ? "royalWedding" + (hit.actualDate || hit.date).slice(0, 4) : holidayKeys.get(base);
      if (!key) return name;
      // A month cell carries holiday names, not the original observance dates.
      if (base !== name && !hit.actualDate) return t("holiday." + key) + " (" + t("cal.observed") + ")";
      return (
        t("holiday." + key) +
        (base === name ? "" : " (" + localizeDigits(hit.actualDate) + " → " + localizeDigits(hit.date) + ")")
      );
    })
    .join(" / ");
}

export function businessPresentation(r, calendar) {
  const { label } = range(r);
  const main = english() ? r.summaryText : unit("date.business.title", r.businessDays);
  const formula =
    formatLocaleNumber(r.calendarDays) +
    " − " +
    formatLocaleNumber(r.weekendDays) +
    " − " +
    formatLocaleNumber(r.holidayDays) +
    " = " +
    formatLocaleNumber(r.businessDays);
  const detail =
    unit("date.result.calendarDays", r.calendarDays) +
    " · " +
    unit("date.result.skippedWeekend", r.weekendDays) +
    " · " +
    unit("date.result.skippedHolidays", r.holidayDays);
  const details = [english() ? r.breakdownText : detail, formula];
  if (r.direction === "backward") details.push(t("date.result.reversed"));
  const weekend = weekendRows(r.weekend);
  const holidays = r.holidays.map(
    (h) =>
      localizeDigits(h.date) +
      " · " +
      holidayLabel(h, calendar) +
      (h.approximate ? " · " + t("cal.legendEstimated") : ""),
  );
  const trace = [
    label,
    formatLocaleNumber(r.calendarDays) +
      " = " +
      formatLocaleNumber(Math.floor(r.calendarDays / 7)) +
      " × 7 + " +
      formatLocaleNumber(r.calendarDays % 7),
    ...weekend,
    detail,
    ...holidays.slice(0, 10),
    formula,
  ];
  if (r.holidayDays > 10)
    trace.push(
      field(
        "date.business.holidaysTitle",
        formatLocaleNumber(Math.min(10, r.holidays.length)) + " / " + formatLocaleNumber(r.holidayDays),
      ),
    );
  const copyDetails = [label, ...weekend, ...holidays.slice(0, 10)];
  if (r.holidayDays > 10) copyDetails.push(trace.at(-1));
  return {
    main,
    live: main,
    details,
    trace,
    copyDetails,
    warning: r.warnings.length ? t("date.result.holidayWindow") : null,
  };
}

export function agePresentation(r) {
  const main = english() ? r.ageText : span(r);
  const details = [
    dateStamp(r.birthDate, r.bornWeekday) + " · " + days(r.totalDays),
    unit("date.add.weeks", r.totalWeeks) + " · " + days(r.weekRemainderDays),
  ];
  const next = r.nextBirthday;
  let birthday = field("date.result.nextBirthday", "> 9999-12-31");
  if (next)
    birthday =
      field("date.result.nextBirthday", dateStamp(next.date, next.weekday)) +
      " · " +
      (next.isToday ? t("action.today") : days(next.daysUntil)) +
      " · " +
      unit("date.age.title", next.turningAge);
  details.push(birthday);
  const trace = [
    field("date.age.birthDate", dateStamp(r.birthDate, r.bornWeekday)),
    ...calendarWalk(r),
    field("date.age.asOf", localizeDigits(r.asOfDate)) + " = " + main,
    birthday,
  ];
  if (r.birthDate.endsWith("-02-29"))
    trace.push(field("date.age.leapRule", t(r.leapDayRule === "mar1" ? "date.age.mar1" : "date.age.feb28")));
  const copyDetails = [
    field("date.age.asOf", localizeDigits(r.asOfDate)),
    unit("date.add.months", r.totalMonths) + " · " + days(r.days),
  ];
  if (next && !next.isToday) copyDetails.push(field("date.result.nextBirthday", span(next)));
  if (r.birthDate.endsWith("-02-29")) copyDetails.push(trace.at(-1));
  return { main, live: main, details, trace, copyDetails };
}

export function infoPresentation(r, today) {
  const main = english() ? r.longText : dateStamp(r.date, r.weekday);
  const leap = t(r.isLeapYear ? "date.result.leapYear" : "date.result.commonYear");
  const rows = [
    [
      t("date.result.isoWeek"),
      localizeDigits(r.isoWeekText) + " · " + unit("date.add.weeks", r.isoWeeksInYear),
    ],
    [
      t("date.result.dayOfYear"),
      formatLocaleNumber(r.dayOfYear) +
        " / " +
        formatLocaleNumber(r.daysInYear) +
        " · " +
        unit("date.result.remaining", r.daysRemainingInYear),
    ],
    [t("date.result.quarter"), formatLocaleNumber(r.quarter) + " · " + leap],
    ["Unix / JDN", formatLocaleNumber(r.unixTimestamp) + " · " + formatLocaleNumber(r.julianDayNumber)],
  ];
  if (r.daysFromToday !== null)
    rows.push([t("date.result.relative"), field("date.add.days", signed(r.daysFromToday))]);
  const z = r.epochDay,
    week = Math.floor((r.dayOfYear - r.isoWeekday + 10) / 7);
  const trace = [
    localizeDigits(r.date) + " = Unix " + formatLocaleNumber(z),
    "(" +
      formatLocaleNumber(z) +
      " + 3) mod 7 + 1 = " +
      formatLocaleNumber(r.isoWeekday) +
      " · " +
      t("date.weekdays").split("|")[r.isoWeekday - 1],
    field(
      "date.result.dayOfYear",
      formatLocaleNumber(z) +
        " − " +
        formatLocaleNumber(z - r.dayOfYear + 1) +
        " + 1 = " +
        formatLocaleNumber(r.dayOfYear),
    ),
    field(
      "date.result.isoWeek",
      "⌊(" +
        formatLocaleNumber(r.dayOfYear) +
        " − " +
        formatLocaleNumber(r.isoWeekday) +
        " + 10) / 7⌋ = " +
        formatLocaleNumber(week) +
        " → " +
        localizeDigits(r.isoWeekText),
    ),
    field(
      "date.result.quarter",
      "⌊(" + formatLocaleNumber(r.month) + " − 1) / 3⌋ + 1 = " + formatLocaleNumber(r.quarter),
    ),
    field(
      r.isLeapYear ? "date.result.leapYear" : "date.result.commonYear",
      [4, 100, 400]
        .map(
          (divisor) =>
            formatLocaleNumber(r.year) +
            " mod " +
            formatLocaleNumber(divisor) +
            " = " +
            formatLocaleNumber(r.year % divisor),
        )
        .join(" · "),
    ),
    field(
      "date.result.remaining",
      formatLocaleNumber(r.daysInYear) +
        " − " +
        formatLocaleNumber(r.dayOfYear) +
        " = " +
        formatLocaleNumber(r.daysRemainingInYear) +
        " · " +
        formatLocaleNumber(r.daysInMonth) +
        " − " +
        formatLocaleNumber(r.day) +
        " = " +
        formatLocaleNumber(r.daysRemainingInMonth),
    ),
    "JDN = " +
      formatLocaleNumber(z) +
      " + " +
      formatLocaleNumber(2440588) +
      " = " +
      formatLocaleNumber(r.julianDayNumber),
  ];
  if (r.daysFromToday !== null)
    trace.push(localizeDigits(r.date + " − " + today) + " = " + days(r.daysFromToday));
  const copyDetails = [
    "ISO 8601 · " + localizeDigits(r.ordinalText),
    "Unix · " + formatLocaleNumber(z),
    field("date.add.months", formatLocaleNumber(r.month) + " · " + days(r.daysInMonth)),
  ];
  return { main, live: main, details: rows.map(([k, v]) => k + ": " + v), rows, trace, copyDetails };
}

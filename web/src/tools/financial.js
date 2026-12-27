import { FINANCE_MODES, financeFieldLabel } from "./instrument-directory.js";
import { bindDecimalInput, el, focusableWithin, updateDraftText, trackDraftComposition } from "../dom.js";
import { createMiniCalendar } from "../calendar-ui.js";
import { getLocalTodayIso } from "./date.js";
import { SVG_NS } from "../icons.js";
import { engineCall } from "../engine.js";
import { parseCoefficient, resolveCoefficient, translateCoefficient } from "./scientific-coefficients.js";
import { t, normalizeAsciiDigits, localizeDigits, calcErrorMessage, getCurrentLocale, normalizeLocale, isRtlLocale } from "../i18n.js";
import { formatLocaleScalarInput, parseLocalizedNumber, splitLocalizedList, translateNumberDraft } from "../locale-number.js";

const FINANCE_DEFAULTS = {
  n: "360",
  rate: "6",
  pv: "100000",
  pmt: "-599.550525152752394591461243684476",
  fv: "0",
  payments: "12",
  compounds: "12",
  begin: "false",
  flows: "-1000; 400; 500; 600",
  basis: "365",
  pm1: "1",
  pm2: "12",
  margin: "20",
  start: "2024-06-01",
  end: "2028-12-15",
  days: "90",
  life: "5",
  months: "12",
  salvage: "0",
  redemption: "100",
  coupon: "3",
  frequency: "2",
  price: "-95.886162",
};
const FINANCE_INTEGERS = new Set("payments compounds basis pm1 pm2 days life months frequency".split(" "));

const FINANCE_DATES = new Set(["start", "end"]);
// Every language may put a four-digit year first. Otherwise a date follows the
// order in which that language writes one. The rest put the day first.
const DATE_ORDER = { en: "mdy", zh: "ymd", ja: "ymd", ko: "ymd" };

// Read one whole date, or say what is wrong with it. A missing part is never
// completed, a month above 12 is not swapped with the day, and February 30
// does not become March 1.
export function readFinanceDate(raw, locale = getCurrentLocale()) {
  const text = normalizeAsciiDigits(raw ?? "")
    .replace(/[\u06F0-\u06F9]/g, c => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[０-９－．／]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u2010-\u2013\u2212]/g, "-")
    .trim();
  const order = DATE_ORDER[locale.split("-")[0]] ?? "dmy";
  const first = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(text);
  const last = order === "ymd" ? null : /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(text);
  if (!first && !last) return { problem: "format" };
  const [year, month, day] = (first ? [first[1], first[3], first[4]]
    : order === "mdy" ? [last[4], last[1], last[3]] : [last[4], last[3], last[1]]).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (!year || !days || !day || day > days) return { problem: "calendar" };
  const pad = (n, size) => String(n).padStart(size, "0");
  return { year, month, day, iso: pad(year, 4) + "-" + pad(month, 2) + "-" + pad(day, 2) };
}

// Name the month, so that 3/4 and 4/3 cannot be mistaken for each other.
function spokenFinanceDate({ year, month, day }) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return t("cal.spokenDate", {
    year: localizeDigits(String(year)), month: t("cal.monthsInDate").split("|")[month - 1],
    day: localizeDigits(String(day)), weekday: t("date.weekdays").split("|")[(date.getUTCDay() + 6) % 7],
  });
}

// The browser's own calendar needs a date box that can be opened from a button.
// A browser on iPhone or iPad can accept the request without showing a date.
// Offer the app’s month grid there and wherever this control is missing.
function hasNativeCalendar() {
  const box = el("input", { type: "date" });
  const { userAgent, maxTouchPoints } = navigator;
  return box.type === "date" && typeof box.showPicker === "function" &&
    !/iPhone|iPad|iPod/.test(userAgent) && !(/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}
function calendarIcon() {
  const icon = document.createElementNS(SVG_NS, "svg");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  const lines = document.createElementNS(SVG_NS, "path");
  lines.setAttribute("d", "M2 3.5h12v10.5h-12zM2 7h12M5 1.5v3.5M11 1.5v3.5M5 10.5h2M9 10.5h2");
  icon.append(lines);
  return icon;
}

function fieldProblem(key, message) {
  return Object.assign(Error(message), { financeField: key });
}

const financeCaption = key => financeFieldLabel(key, t);

// Compound interest and Loan amortization describe the same loan with these lines.
const LOAN_FIELDS = ["rate", "pv", "pmt", "payments", "compounds", "begin"];

function financeDefaults(mode) {
  const spec = FINANCE_MODES[mode];
  return { ...FINANCE_DEFAULTS, ...spec.defaults, mode, solve: spec.solve?.split(" ")[0] ?? "" };
}

function financeFields(state) {
  const { mode, solve } = state;
  return FINANCE_MODES[mode].fields.split(" ").filter((key) => {
    if (mode === "tvm" || mode === "margin") return key !== solve;
    if (mode === "cash") return key !== "rate" || solve !== "irr";
    if (mode === "days") return key !== (solve === "between" ? "days" : "end");
    if (mode === "depreciation") return key !== "rate" || ["fp", "db"].includes(solve);
    if (mode === "bond") return key !== (solve === "yield" ? "rate" : "price");
    return true;
  });
}

function financialNumericField(key) {
  return !FINANCE_INTEGERS.has(key) && !["mode", "solve", "begin", "start", "end"].includes(key);
}

// The value of a line without its spelling, so that 1,5 in German and 1.50 in
// English compare equal. A draft that is not a number equals only itself.
function financeValue({ state, locales }, key) {
  const text = String(state[key] ?? "").trim();
  if (!financialNumericField(key)) return normalizeAsciiDigits(text);
  const { ok, empty, canonical } = parseLocalizedNumber(text, locales.get(key));
  // A loan can be carried into another mode or reopened in another locale.
  // Keep compound entries in one grammar, without the invalid-draft marker.
  if (!ok && key !== "flows") {
    const source = translateCoefficient(text, locales.get(key), "en", 4096);
    if (source?.locale === "en") return source.raw;
  }
  if (!ok || empty) return "?" + text;
  return (/^[^e]*\.[^e]*$/i.test(canonical) ? canonical.replace(/\.?0+$/, "") : canonical).replace(/^(-?)0+(?=\d)/, "$1");
}
function financeValues(form, keys) {
  return Object.fromEntries(keys.map(key => [key, financeValue(form, key)]));
}
const loanInputs = (form, solved) =>
  financeValues(form, FINANCE_MODES.tvm.fields.split(" ").filter(key => key !== solved));
const SAMPLE_INPUTS = Object.fromEntries(FINANCE_MODES.tvm.fields.split(" ")
  .filter(key => key !== "pmt").map(key => [key, FINANCE_DEFAULTS[key]]));
const SAMPLE_LOAN = JSON.stringify(Object.fromEntries(LOAN_FIELDS.map(key => [key, FINANCE_DEFAULTS[key]])));
const SAMPLE_ORIGINS = [["tvm.pmt", SAMPLE_INPUTS], ["amortization.pmt", SAMPLE_INPUTS]];
// Read back which lines hold an answer, and the inputs it was worked out from.
function savedOrigins(text) {
  try {
    return Object.entries(JSON.parse(text)).filter(([line, inputs]) => /^(?:tvm|amortization)\.(?:n|rate|pv|pmt|fv)$/.test(line) &&
      inputs && typeof inputs === "object" && Object.values(inputs).every(value => typeof value === "string"));
  } catch {
    return [];
  }
}
// Thirty digits decide whether two inputs are the same. Solving a loan back and
// forth can change the last of its 34 digits, as in 15000.00000000000000000000000000001.
function thirtyDigits(value) {
  const [, sign, whole, part = "", power = "0"] = /^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(value) ?? [];
  if (whole === undefined) return value;
  let digits = (whole + part).replace(/^0+/, ""), scale = Number(power) - part.length;
  if (digits.length > 30) {
    scale += digits.length - 30;
    digits = String((BigInt(digits.slice(0, 31)) + 5n) / 10n);
  }
  const kept = digits.replace(/0+$/, "");
  return kept ? sign.replace("+", "") + kept + "e" + (scale + digits.length - kept.length) : "0";
}
const sameValues = (a, b, keys = Object.keys(a)) =>
  keys.every(key => a[key] === b[key] || thirtyDigits(a[key]) === thirtyDigits(b[key] ?? "?"));

// Read back the last loan that was worked out: its lines, and the inputs behind its answer.
function savedLoan(text) {
  try {
    const { values, origins } = JSON.parse(text);
    return LOAN_FIELDS.every(key => typeof values[key] === "string") ? { values, origins: savedOrigins(JSON.stringify(origins)) } : null;
  } catch {
    return null;
  }
}
// Long decimal answers are shown to ten digits. The full value stays one tap away.
function roundedAnswer(value) {
  if (value.length <= 15 || !/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ||
      !Number.isFinite(Number(value)) || Number(value) === 0) return "";
  return Number(value).toPrecision(10).replace(/(\.\d*?[1-9])0+(?=e|$)|\.0+(?=e|$)/i, "$1");
}

// Why the app left a line empty.
const emptyReason = (emptied, mode, key) => mode === "amortization" && emptied.has("unsolved." + key)
  ? t("finance.loanUnsolved", { field: financeCaption(key), mode: t("finance.tvm") })
  : t("finance.answerCleared", { field: financeCaption(key) });

function financialRequest(state, readList, locales, emptied) {
  const request = { mode: state.mode };
  const coefficients = [];
  if (state.solve) request.solve = state.solve;
  for (const key of financeFields(state)) {
    const text = normalizeAsciiDigits(String(state[key]).trim());
    if (key === "begin") request.begin = text === "true";
    else if (key === "flows") {
      const named = /^List\s*(2[0-6]|1\d|[1-9])$/i.exec(text);
      if (named) {
        const list = readList?.(named[1]);
        if (!Array.isArray(list) || !list.length) throw Error(t("sci.invalid"));
        request.flows = list.map(String);
      } else {
        const split = splitLocalizedList(text, locales.get(key));
        if (!split.ok) throw Error(t(split.messageKey || "error.invalidNumber"));
        request.flows = split.values;
      }
    } else if (FINANCE_INTEGERS.has(key)) {
      if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw Error(t("error.invalidNumber"));
      request[key] = Number(text);
    } else if (FINANCE_DATES.has(key)) {
      const date = readFinanceDate(state[key], locales.get(key));
      if (!date.iso) {
        // A hyphen between Arabic words would turn the number around.
        const typed = isRtlLocale() ? text.replaceAll("-", "/") : text;
        throw fieldProblem(key, date.problem === "calendar"
          ? t("finance.dateCalendar", { field: financeCaption(key), date: localizeDigits(typed) })
          : t("finance.dateFormat", { field: financeCaption(key) }));
      }
      request[key] = date.iso;
    } else {
      if (!text && emptied?.has(state.mode + "." + key))
        throw fieldProblem(key, emptyReason(emptied, state.mode, key));
      const root = parseCoefficient(state[key], locales.get(key));
      if (root.kind === "number") request[key] = root.value;
      else coefficients.push([key, root]);
    }
  }
  return { request, coefficients };
}

function financeSchedule(schedule) {
  const chart = document.createElementNS(SVG_NS, "svg");
  chart.setAttribute("viewBox", "0 0 300 86");
  chart.setAttribute("role", "img");
  chart.setAttribute("aria-label", t("finance.balanceChart"));
  chart.classList.add("financial-chart");
  // Geometry is a preview of the decimal balances printed in the table.
  // Scale the significands first so large decimal exponents remain drawable.
  const magnitude = (value) => {
    const [mantissa, exp = "0"] = String(value).split("e");
    const digits = mantissa.replace(".", "").replace(/^0+/, "");
    return digits.length
      ? Math.log10(Number(digits.slice(0, 15)) / 10 ** (Math.min(digits.length, 15) - 1)) +
          Number(exp) +
          digits.length -
          (mantissa.split(".")[1]?.length || 0) -
          1
      : -Infinity;
  };
  const values = schedule.map((row) => magnitude(row.book));
  const max = Math.max(...values);
  const points = values.map(
    (v, i) =>
      4 +
      (292 * i) / Math.max(1, values.length - 1) +
      "," +
      (81 - (v === -Infinity ? 0 : 76 * 10 ** (v - max))),
  );
  const line = document.createElementNS(SVG_NS, "polyline");
  line.setAttribute("points", points.join(" "));
  chart.append(line);
  const table = el("table", { className: "lcd-data", attrs: { dir: "ltr" } });
  table.append(
    el("thead", {}, [
      el(
        "tr",
        {},
        ["j", "DEP", "RDV", "BV"].map((text) => el("th", { text })),
      ),
    ]),
  );
  const body = el("tbody");
  for (const row of schedule) {
    body.append(
      el(
        "tr",
        {},
        ["year", "charge", "remaining", "book"].map((key) =>
          el("td", {
            text: localizeDigits(String(row[key])),
            dataset: { financeRow: row.year - 1 + "." + key },
          }),
        ),
      ),
    );
  }
  table.append(body);
  return [chart, table];
}

// A historical IRR is a set of rates for one specific series of payments.
// Validate imported snapshots before drawing them. Recalculate always reads the current list.
function validRateSnapshot(snapshot) {
  const number = v => typeof v === "string" && v.length <= 100 &&
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,5})?$/i.test(v);
  const { selected, flows, roots, status, residual } = snapshot || {};
  return Array.isArray(flows) && flows.length >= 2 && flows.length <= 255 && flows.every(number) &&
    Array.isArray(roots) && roots.length >= 1 && roots.length < flows.length && roots.every(number) &&
    roots.includes(selected) && new Set(roots).size === roots.length && number(residual) &&
    (roots.length > 1 ? status === "multiple" : ["unique", "tangent"].includes(status));
}

function rateNote(status) {
  if (status === "multiple") return t("finance.irrChoice");
  if (status === "tangent") return t("finance.irrRepeat");
  return "";
}

function rateDetails({ selected, flows, roots, status, residual }) {
  const group = el("section", {
    className: "financial-rates", dataset: { irrStatus: status }, attrs: { dir: isRtlLocale() ? "rtl" : "ltr" },
  });
  const amount = (value, key) => el("bdi", {
    attrs: { dir: "ltr" }, dataset: { irrValue: key }, text: localizeDigits(value),
  });
  if (status === "multiple") {
    const other = el("div", { className: "financial-other" }, [
      el("strong", { text: t("finance.irrOthers") }),
    ]);
    const values = el("div");
    for (const rate of roots)
      if (rate !== selected) values.append(amount(rate + "%", "other"));
    other.append(values);
    group.append(other);
  }
  const note = rateNote(status);
  if (note) group.append(el("p", { text: localizeDigits(note) }));
  group.append(el("div", {}, [
    el("span", { text: t("finance.irrNpv") + " " }), amount("≈ " + residual, "npv"),
  ]));
  const series = el("details", {}, [el("summary", { text: t("finance.irrFlows") })]);
  flows.forEach((value, i) => series.append(amount("CF" + i + " = " + value, "flow")));
  group.append(series);
  return group;
}

export function createFinancialApp({ changeTab, record, openTool, readList }) {
  let state = financeDefaults("simple"),
    result = null,
    ticket = 0,
    failure = "",
    failedField = "",
    // The language that the message about it is in.
    failedLocale = "",
    // The open calendar's date box, what it held at first, and the text that a choice may replace.
    picking = null,
    closePicker = null,
    // Whether the line that Solve for has hidden holds an answer to its present form.
    answered = false,
    // The loan that Loan amortization already received from Compound interest.
    carried = SAMPLE_LOAN,
    // Whether the user has edited the loan lines in Loan amortization since then.
    draft = false,
    // The loan line in Loan amortization that was edited last.
    edited = "pmt",
    // The last loan that was worked out in Compound interest.
    computed = null;
  // Other calculations keep their lines while one is open.
  const shelf = new Map();
  // Lines that hold an answer, with the inputs it came from. Typing in a line ends that.
  const origins = new Map(SAMPLE_ORIGINS);
  // Lines emptied because their answer had become old.
  const emptied = new Set();
  const forms = new Map();
  const mirrors = new Map();
  const locales = new Map();
  const composing = new Map();
  function resetLocales(saved = {}) {
    locales.clear();
    composing.clear();
    for (const key of FINANCE_MODES[state.mode].fields.split(" ")) {
      if (financialNumericField(key) || FINANCE_DATES.has(key))
        locales.set(key, normalizeLocale(saved?.[key]) ?? getCurrentLocale());
    }
    refreshLocale();
  }
  resetLocales();
  const openForm = () => ({ state, locales });
  const solvedLine = () => state.mode === "tvm" ? state.solve : "";
  // On the calculator an answer line is also an input line. The hidden line is an
  // answer only if it was worked out from the inputs beside it now. Anything else
  // in it was typed, or is being reused on purpose, and stays.
  function matchesOrigin() {
    const key = solvedLine(), inputs = key && origins.get("tvm." + key);
    return Boolean(inputs) && sameValues(inputs, loanInputs(openForm(), key));
  }
  const answerIsOld = () => answered && !matchesOrigin();
  // Before the solved line is shown or passed on, empty it if its inputs have changed.
  function releaseAnswer() {
    if (answerIsOld()) emptyLine(solvedLine());
    answered = false;
  }
  function emptyLine(key) {
    state[key] = "";
    origins.delete("tvm." + key);
    emptied.add("tvm." + key);
  }
  function keepAnswer(value) {
    const key = solvedLine();
    if (!key) return;
    state[key] = formatLocaleScalarInput(value);
    locales.set(key, getCurrentLocale());
    emptied.delete("tvm." + key);
    origins.set("tvm." + key, loanInputs(openForm(), key));
    answered = true;
    noteLoan();
  }
  function noteLoan() {
    computed = { values: financeValues(openForm(), LOAN_FIELDS),
      origins: [...origins].filter(([line]) => LOAN_FIELDS.some(key => line === "tvm." + key)) };
  }
  function putAside() {
    releaseAnswer();
    shelf.set(state.mode, { state, locales: new Map(locales) });
  }
  const loanOf = form => JSON.stringify(financeValues(form, LOAN_FIELDS));
  // Loan amortization follows the loan in Compound interest until the user edits
  // one of the loan's lines. From then on it changes only when they ask for it.
  function carryLoan() {
    const loan = shelf.get("tvm");
    if (draft || !loan || loanOf(loan) === carried) return;
    carried = loanOf(loan);
    // The line still to be solved for may hold the sample's value or an older one.
    // Pass it on only if it belongs to the lines beside it.
    const { solve } = loan.state, inputs = origins.get("tvm." + solve);
    const unsolved = LOAN_FIELDS.includes(solve) && loanOf(loan) !== JSON.stringify(computed?.values) &&
      !(inputs && sameValues(inputs, loanInputs(loan, solve)));
    for (const key of LOAN_FIELDS) {
      state[key] = loan.state[key];
      if (locales.has(key)) locales.set(key, loan.locales.get(key));
      emptied.delete("amortization." + key);
      if (emptied.has("tvm." + key)) emptied.add("amortization." + key);
      emptied.delete("unsolved." + key);
      if (unsolved && key === solve && !emptied.has("tvm." + key)) {
        state[key] = "";
        emptied.add("amortization." + key).add("unsolved." + key);
      }
      origins.delete("amortization." + key);
      if (origins.has("tvm." + key)) origins.set("amortization." + key, origins.get("tvm." + key));
    }
  }
  // Put the last computed loan in place of the user's lines, because they asked for it.
  // After that Loan amortization follows Compound interest again.
  function useLoan() {
    ticket++;
    failure = failedField = "";
    result = null;
    for (const key of LOAN_FIELDS) {
      const value = computed.values[key];
      state[key] = locales.has(key) ? loanInput(value) : value;
      if (locales.has(key)) locales.set(key, getCurrentLocale());
      emptied.delete("amortization." + key);
      origins.delete("amortization." + key);
    }
    for (const [line, inputs] of computed.origins) origins.set(line.replace("tvm.", "amortization."), inputs);
    draft = false;
    composing.clear();
    const loan = shelf.get("tvm");
    if (loan) carried = loanOf(loan);
    // Write into the lines that are there. In a new form the keys would type in its first line.
    for (const form of forms.values()) {
      for (const key of LOAN_FIELDS) form.querySelector('[data-finance-field="' + key + '"]').value = state[key];
      drawFailure(form);
    }
    for (const host of mirrors.values()) drawResult(host);
  }
  function loanOffer(form, surface) {
    const id = "finance-offer-" + surface;
    const button = el("button", { type: "button", attrs: { "aria-describedby": id + "-values" } });
    button.addEventListener("click", () => {
      useLoan();
      // Go back to the line that was edited last, for the calculator's keys too. On a
      // touch screen leave the focus alone, because a text box would open the keyboard.
      const control = form.querySelector('[data-finance-field="' + edited + '"]');
      control.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      if (!matchMedia("(pointer: coarse)").matches) control.focus({ preventScroll: true });
    });
    return el("div", { className: "financial-offer", attrs: { role: "group", "aria-labelledby": id } }, [
      el("p", { id }), el("bdi", { id: id + "-values", attrs: { dir: "ltr" } }), button,
    ]);
  }
  function loanInput(value) {
    return translateCoefficient(value, "en", getCurrentLocale(), 4096)?.raw ?? formatLocaleScalarInput(value);
  }
  function loanValue(value) {
    const rounded = roundedAnswer(value);
    return rounded ? "≈ " + formatLocaleScalarInput(rounded) : loanInput(value);
  }
  function drawOffer(form) {
    const block = form.querySelector(".financial-offer");
    if (!block) return;
    block.hidden = !draft || !computed || JSON.stringify(computed.values) === loanOf(openForm());
    if (block.hidden) return;
    const [text, values, button] = block.children;
    const name = { mode: t("finance.tvm") };
    block.dir = isRtlLocale() ? "rtl" : "ltr";
    text.textContent = t("finance.loanKept", name);
    button.textContent = t("finance.loanUse", name);
    const { begin, payments, compounds } = computed.values;
    values.replaceChildren(...["pv", "rate", "pmt"].map(key =>
      el("span", { text: financeCaption(key) + " " + loanValue(computed.values[key]) })),
    el("span", { text: "P/Y " + localizeDigits(payments) }), el("span", { text: "C/Y " + localizeDigits(compounds) }),
    el("bdi", { text: t(begin === "true" ? "finance.begin" : "finance.end") }));
  }
  function translateDate(raw, from, to) {
    if (from === to || !raw.trim()) return { raw, locale: to };
    const { iso } = readFinanceDate(raw, from);
    if (iso) return { raw: iso, locale: to };
    // A refused 13/1/2024 is a date in the new language. The line below it says which.
    return { raw, locale: readFinanceDate(raw, to).iso ? to : from };
  }
  function drawNotes(form) {
    drawOffer(form);
    for (const button of form.querySelectorAll("[data-finance-calendar]")) {
      button.title = t("finance.calendarOpen", { field: financeCaption(button.dataset.financeCalendar) });
      button.setAttribute("aria-label", button.title);
    }
    for (const note of form.querySelectorAll("[data-finance-note]")) {
      const key = note.dataset.financeNote;
      // The message is below the last line. Repeat it at the box on the small screen.
      const failed = failedField === key && form.dataset.financeSurface === "lcd";
      const text = failed ? failure : fieldNote(key);
      note.classList.toggle("lcd-error", failed);
      note.dir = isRtlLocale() ? "rtl" : "ltr";
      if (note.textContent !== text) note.textContent = text;
      note.hidden = !text;
      const control = form.querySelector('[data-finance-field="' + key + '"]');
      if (failedField === key) control.setAttribute("aria-invalid", "true");
      else control.removeAttribute("aria-invalid");
    }
  }
  function fallbackCalendar(key, control, button, typedDate) {
    const id = control.getAttribute("aria-describedby") + "-calendar";
    const panel = el("section", {
      id, className: "financial-picker", attrs: { role: "dialog", "aria-modal": "false", tabindex: "-1" },
    });
    button.setAttribute("aria-controls", id);
    button.setAttribute("aria-expanded", "false");
    // Use the browser’s non-modal popover for light dismissal where available.
    // Keep the same tab order and month grid on browsers without that API.
    const floating = typeof panel.showPopover === "function" && "popoverTargetElement" in button;
    let dismiss;
    function open() {
      closePicker?.();
      control.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      const original = state[key], selected = typedDate(), today = getLocalTodayIso();
      const rtl = isRtlLocale(), opener = document.activeElement;
      const action = (text, name = text) => el("button", {
        type: "button", className: "mini-cal-nav", text, attrs: { "aria-label": name, title: name },
      });
      const prevBtn = action(rtl ? "›" : "‹", t("access.prevMonth"));
      const nextBtn = action(rtl ? "‹" : "›", t("access.nextMonth"));
      const todayBtn = action(t("cal.legendToday"));
      const clear = action(t("action.clear")), cancel = action(t("action.cancel"));
      const titleEl = el("span", { id: id + "-month" });
      const heading = el("strong", { className: "mini-cal-title" }, [
        el("bdi", { text: financeCaption(key) }), el("span", { text: " · " }), titleEl,
      ]);
      const weekdaysEl = el("div", { className: "mini-cal-weekdays", attrs: { "aria-hidden": "true" } });
      const gridEl = el("div", {
        className: "mini-cal-grid", attrs: { role: "group", "aria-labelledby": titleEl.id },
      });
      panel.dir = rtl ? "rtl" : "ltr";
      panel.setAttribute("aria-label", button.title);
      panel.replaceChildren(
        el("div", { className: "mini-cal-head" }, [prevBtn, heading, nextBtn]),
        weekdaysEl, gridEl,
        el("div", { className: "financial-picker-actions" }, [todayBtn, clear, cancel]),
      );
      if (!floating) panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      function close(restore = false, closing = false) {
        if (closePicker !== close) return;
        closePicker = dismiss = null;
        button.setAttribute("aria-expanded", "false");
        if (!floating) panel.hidden = true;
        else if (!closing && panel.matches(":popover-open")) panel.hidePopover();
        panel.replaceChildren();
        if (restore) button.focus();
      }
      closePicker = dismiss = close;
      function choose(iso) {
        if (closePicker !== close || !panel.isConnected || state[key] !== original) return;
        close(true);
        // A second press on the chosen date preserves the user's spelling.
        if (!iso || iso !== selected) setState(key, iso);
      }
      clear.addEventListener("click", () => choose(""));
      cancel.addEventListener("click", () => close(true));
      const calendar = createMiniCalendar({
        titleEl, weekdaysEl, gridEl, prevBtn, nextBtn, todayBtn,
        // No saved countdowns, holiday lists or personal calendar settings.
        getSettings: () => ({ dateCalendar: { preset: "none" } }),
        getTodayIso: () => today, getSelection: () => ({ singleDate: selected }),
        onPickDate: choose,
      });
      calendar.focusDate(selected || today).then(() => {
        if (closePicker === close && panel.isConnected &&
            (document.activeElement === button || document.activeElement === opener))
          gridEl.querySelector('[tabindex="0"]')?.focus();
      });
    }
    if (floating) {
      panel.setAttribute("popover", "auto");
      button.setAttribute("popovertarget", id);
      panel.addEventListener("beforetoggle", event => {
        if (event.newState === "open") open();
        else dismiss?.(false, true);
      });
    } else {
      panel.hidden = true;
      button.addEventListener("click", () => dismiss ? dismiss(true) : open());
    }
    panel.addEventListener("keydown", event => {
      // Arrows and Enter operate the grid. Tab must still leave it freely.
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss?.(true);
      }
    });
    panel.addEventListener("focusout", event => {
      const to = event.relatedTarget;
      if (to && !panel.contains(to) && !(to === button && button.matches(":active"))) dismiss?.();
    });
    return [button, panel];
  }
  function calendarButton(key, control) {
    const button = el("button", {
      type: "button", className: "financial-calendar", dataset: { financeCalendar: key }, attrs: { "aria-haspopup": "dialog" },
    }, [calendarIcon()]);
    const typedDate = () => readFinanceDate(state[key], locales.get(key)).iso ?? "";
    if (!hasNativeCalendar()) return fallbackCalendar(key, control, button, typedDate);
    const box = el("input", {
      type: "date", className: "financial-calendar-source",
      attrs: { tabindex: "-1", "aria-hidden": "true", min: "0001-01-01", max: "9999-12-31" },
    });
    // The hidden box only carries the calendar. If a browser focuses it, the
    // calculator's keys must still type in the visible date.
    box.addEventListener("focusin", event => event.stopPropagation());
    button.addEventListener("click", () => {
      control.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      box.value = typedDate();
      picking = { box, first: box.value, typed: state[key], text: state[key] };
      try {
        box.showPicker();
      } catch {
        picking = null;
        failure = t("finance.calendarRefused", { field: financeCaption(key) });
        for (const form of forms.values()) drawFailure(form, true);
        button.form.querySelector('[role="alert"]').scrollIntoView({ block: "nearest" });
      }
    });
    // Take a choice only while the date is as it was when the calendar opened.
    // Anything typed since then is newer. Calendars report each day the reader
    // moves over, and report the first one again when that is cancelled. Then
    // put back the text exactly as it was typed.
    const take = () => {
      if (picking?.box !== box || !box.isConnected || state[key] !== picking.text) return;
      const text = box.value === picking.first ? picking.typed : box.value;
      if (text === state[key]) return;
      const { first, typed } = picking;
      setState(key, text);
      picking = { box, first, typed, text };
    };
    box.addEventListener("input", take);
    box.addEventListener("change", take);
    return [box, button];
  }
  function drawFailure(form, translated = Boolean(failedField)) {
    const alert = form.querySelector('[role="alert"]');
    alert.textContent = failure;
    alert.dir = translated ? (isRtlLocale() ? "rtl" : "ltr") : state.solve === "irr" ? "auto" : "";
    drawNotes(form);
  }
  function fieldNote(key) {
    const date = FINANCE_DATES.has(key) && readFinanceDate(state[key], locales.get(key));
    if (date) return date.iso ? spokenFinanceDate(date) : "";
    const caption = { field: financeCaption(key) };
    if (emptied.has(state.mode + "." + key)) return emptyReason(emptied, state.mode, key);
    // A payment may be used on purpose with another term or rate. Keep it, and say so.
    const inputs = origins.get(state.mode + "." + key);
    if (!inputs) return "";
    const shown = financeFields(state).filter(name => Object.hasOwn(inputs, name));
    return sameValues(inputs, financeValues(openForm(), shown), shown)
      ? "" : t("finance.answerEarlier", caption);
  }
  function refreshLocale() {
    closePicker?.();
    const current = getCurrentLocale();
    // The message about a box explains it in the language that has just been left.
    const outdated = failedField && failedLocale !== current;
    if (outdated) failure = failedField = "";
    for (const [key, previous] of locales) {
      if (composing.has(key)) continue;
      const raw = state[key];
      if (key === "flows" && /^List\s*\d+$/i.test(raw.trim())) {
        locales.set(key, current);
        continue;
      }
      // A whole date moves to year-month-day, which reads the same everywhere.
      // Keep the order of an unfinished one until the user edits it.
      const next = FINANCE_DATES.has(key) ? translateDate(raw, previous, current)
        : key === "flows" ? translateNumberDraft(raw, previous, current, true)
        : translateCoefficient(raw, previous, current, 4096) ?? translateNumberDraft(raw, previous, current);
      state[key] = next.raw;
      locales.set(key, next.locale);
      for (const form of forms.values()) {
        const control = form.querySelector('[data-finance-field="' + key + '"]');
        if (control) updateDraftText(control, next.raw);
      }
    }
    for (const form of forms.values()) {
      for (const [key, label] of [["mode", "sci.operation"], ["solve", "finance.solve"],
        ["begin", "finance.timing"], ["cost", "percent.markup.cost"], ["sell", "percent.markup.selling"]]) {
        const field = form.querySelector('[data-finance-field="' + key + '"]');
        if (!field) continue;
        field.previousElementSibling.textContent = t(label);
        if (key === "mode")
          for (const option of field.options) option.textContent = t("finance." + option.value);
        if (key === "solve")
          for (const option of field.options) option.textContent = financeCaption(option.value);
        if (key === "begin")
          for (const option of field.options) option.textContent = t(option.value === "true" ? "finance.begin" : "finance.end");
      }
      form.querySelector('[type="submit"]').textContent = t("action.calculate");
      if (outdated) drawFailure(form); else drawNotes(form);
    }
    for (const host of mirrors.values()) drawResult(host);
  }
  // Lines that appear above the one being edited must not push it away.
  function keepInPlace(control, draw) {
    if (!control?.isConnected) return draw();
    const top = control.getBoundingClientRect().top;
    draw();
    const moved = control.getBoundingClientRect().top - top;
    if (!moved) return;
    for (let box = control.parentElement; box; box = box.parentElement)
      if (box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY)) {
        box.scrollTop += moved;
        return;
      }
  }
  function setState(key, value) {
    // Choosing the current calculation or target again changes nothing. Nor does
    // DEL at the start of a line.
    if (value === state[key]) return;
    closePicker?.();
    ticket++;
    failure = failedField = "";
    result = null;
    if (key === "mode") {
      putAside();
      const kept = shelf.get(value);
      state = kept ? { ...kept.state } : financeDefaults(value);
      resetLocales(kept && Object.fromEntries(kept.locales));
      if (value === "amortization") carryLoan();
      refreshLocale();
      answered = matchesOrigin();
    } else {
      if (key === "solve") releaseAnswer();
      state[key] = value;
      if (state.mode === "amortization" && LOAN_FIELDS.includes(key)) [draft, edited] = [true, key];
      emptied.delete(state.mode + "." + key);
      origins.delete(state.mode + "." + key);
      if (key === "solve") answered = matchesOrigin();
      if (locales.has(key) && !composing.has(key)) locales.set(key, getCurrentLocale());
    }
    for (const [surface, form] of forms) {
      if (key === "mode" || key === "solve") drawForm(form, surface);
      else {
        const field = form.querySelector('[data-finance-field="' + key + '"]');
        if (field && field.value !== value) field.value = value;
        keepInPlace(field, () => drawFailure(form));
      }
    }
    for (const host of mirrors.values()) drawResult(host);
  }
  function field(form, surface, key, label, choices) {
    const control = choices
      ? el("select")
      : el("input", {
          type: "text",
          attrs: { maxlength: 4096, dir: "ltr", autocomplete: "off", spellcheck: "false" },
        });
    if (choices) {
      for (const [value, text] of choices) control.append(el("option", { value, text }));
    }
    control.value = state[key] ?? "";
    control.dataset.financeField = key;
    if (!choices && financialNumericField(key)) bindDecimalInput(control, true, { locale: () => locales.get(key), list: key === "flows" });
    if (locales.has(key)) trackDraftComposition(control, composing, () => key, refreshLocale);
    control.dataset.field = key;
    control.addEventListener(choices ? "change" : "input", () => setState(key, control.value));
    const line = el("label", { className: "lcd-field" }, [el("span", { text: label }), control]);
    const noted = FINANCE_DATES.has(key) ||
      (["tvm", "amortization"].includes(state.mode) && FINANCE_MODES.tvm.solve.split(" ").includes(key));
    if (!noted) return form.append(line);
    const id = "finance-note-" + surface + "-" + key;
    control.setAttribute("aria-describedby", id);
    form.append(el("div", { className: "financial-field" }, [
      line, ...(FINANCE_DATES.has(key) ? calendarButton(key, control) : []),
      el("p", { id, className: "financial-note", dataset: { financeNote: key } }),
    ]));
  }
  function drawForm(form, surface) {
    form.replaceChildren();
    field(
      form,
      surface,
      "mode",
      t("sci.operation"),
      Object.keys(FINANCE_MODES).map((mode) => [mode, t("finance." + mode)]),
    );
    // At the top of the calculator's small screen it is seen first. In the panel it comes
    // last, so that no line and no button moves while the user is typing.
    const offer = state.mode === "amortization" && loanOffer(form, surface);
    if (offer && surface === "lcd") form.append(offer);
    const choices = FINANCE_MODES[state.mode].solve;
    if (choices)
      field(
        form,
        surface,
        "solve",
        t("finance.solve"),
        choices.split(" ").map((key) => [key, financeCaption(key)]),
      );
    for (const key of financeFields(state)) {
      const opts =
        key === "basis"
          ? [
              ["365", "365"],
              ["360", "360"],
            ]
          : key === "frequency"
            ? [
                ["1", "1"],
                ["2", "2"],
              ]
            : key === "begin"
              ? [
                  ["false", t("finance.end")],
                  ["true", t("finance.begin")],
                ]
              : null;
      const label =
        key === "rate" && state.mode === "conversion"
          ? state.solve === "eff"
            ? "APR %"
            : "EFF %"
          : key === "rate" && state.mode === "bond"
            ? "YLD %"
            : financeCaption(key);
      field(form, surface, key, label, opts);
    }
    const submit = el("button", { type: "submit", text: t("action.calculate") });
    form.append(submit, el("div", { className: "lcd-error", attrs: { role: "alert" } }));
    if (offer && surface !== "lcd") form.append(offer);
    form.dataset.financeSurface = surface;
    drawFailure(form);
  }
  function handoff(host) {
    if (!openTool || !result) return;
    const mode = state.mode;
    if (mode !== "margin" && mode !== "days") return;
    const tool = mode === "margin" ? "percent" : "date";
    const button = el("button", { type: "button", text: t("tool." + tool) });
    button.addEventListener("click", () => {
      const data = { ...state, ...result.values };
      const inputs =
        mode === "margin"
          ? { cost: data.cost, sellingPrice: data.sell }
          : {
              startDate: data.start,
              endDate: state.solve === "between" ? data.end : data.date,
              includeEndDay: false,
            };
      openTool(tool, { tool, calculator: mode === "margin" ? "markup" : "between", inputs });
    });
    host.append(button);
  }
  // Show a long input, such as a reused payment, in the same way as an answer.
  function inputText(key) {
    const { ok, canonical } = parseLocalizedNumber(state[key], locales.get(key));
    return ok && canonical.length > 15 ? canonical : state[key];
  }
  function drawResult(host) {
    host.replaceChildren();
    if (!result) return;
    const heading = el("div", { className: "financial-heading" }, [
      el("strong", { text: t("finance." + state.mode) }),
    ]);
    if (["tvm", "amortization"].includes(state.mode)) {
      heading.append(
        el("span", {
          text:
            t(state.begin === "true" ? "finance.begin" : "finance.end") +
            " · P/Y " +
            localizeDigits(state.payments) +
            " · C/Y " +
            localizeDigits(state.compounds),
        }),
      );
    }
    if (result.irr) {
      heading.dir = isRtlLocale() ? "rtl" : "ltr";
      if (result.saved) heading.append(el("strong", { text: t("finance.irrSaved"), dataset: { irrSaved: "true" } }));
      heading.append(el("span", { text: t("finance.irrRate") }));
    }
    host.append(heading);
    const table = el("table", { className: "lcd-data", attrs: { dir: "ltr" } });
    const rows = el("tbody");
    const items =
      state.mode === "tvm"
        ? ["n", "rate", "pv", "pmt", "fv"].map((name) => [name, result.values[name] ?? inputText(name)])
        : Object.entries(result.values);
    for (const [name, value] of items) {
      const cell = el("td");
      const exact = el("span", { text: localizeDigits(value), dataset: { financeResult: name } });
      const rounded = name !== "irr" && roundedAnswer(value);
      if (rounded) {
        const details = el("details");
        details.append(el("summary", { text: "≈ " + localizeDigits(rounded) }), exact);
        cell.append(details);
      } else cell.append(exact);
      if (name === "irr") cell.append("%");
      rows.append(
        el("tr", { className: name === state.solve ? "financial-answer" : "" }, [
          el("th", { text: financeCaption(name), attrs: { scope: "row" } }),
          cell,
        ]),
      );
    }
    table.append(rows);
    host.append(table);
    if (result.irr) host.append(rateDetails(result.irr));
    if (result.schedule) host.append(...financeSchedule(result.schedule));
    if (result.coupons) {
      const memo = el("details", {}, [el("summary", { text: t("finance.coupons") })]);
      result.coupons.forEach((date, i) =>
        memo.append(el("div", { text: localizeDigits(date), dataset: { financeCoupon: i } })),
      );
      host.append(memo);
    }
    handoff(host);
  }
  function captureOpen() {
    const fields = { mode: state.mode, solve: state.solve };
    for (const key of FINANCE_MODES[state.mode].fields.split(" ")) fields[key] = state[key];
    if (answerIsOld()) fields[state.solve] = "";
    saveOrigins(fields, line => line.startsWith(state.mode + "."));
    return { fields, numberLocales: Object.fromEntries(locales) };
  }
  // The limit for one saved line is 4096 characters.
  function saveLine(fields, name, text) {
    if (text.length <= 4096) fields[name] = text;
  }
  function saveOrigins(fields, wanted) {
    const old = answerIsOld() ? "tvm." + state.solve : "";
    saveLine(fields, "origins", JSON.stringify(Object.fromEntries(
      [...origins].filter(([line]) => wanted(line) && line !== old))));
    saveLine(fields, "emptied", [...emptied, ...(old ? [old] : [])].filter(wanted).join(" "));
  }
  // A session keeps every calculation that was used. History keeps only its own.
  function capture() {
    const saved = captureOpen();
    for (const [mode, kept] of shelf) {
      if (mode === state.mode) continue;
      saved.fields[mode + "-solve"] = kept.state.solve;
      for (const key of FINANCE_MODES[mode].fields.split(" ")) {
        saved.fields[mode + "-" + key] = kept.state[key];
        if (kept.locales.has(key)) saved.numberLocales[mode + "-" + key] = kept.locales.get(key);
      }
    }
    saveLine(saved.fields, "carried", carried);
    saveLine(saved.fields, "draft", String(draft));
    if (computed) saveLine(saved.fields, "computed", JSON.stringify({ ...computed, origins: Object.fromEntries(computed.origins) }));
    saveOrigins(saved.fields, () => true);
    return saved;
  }
  function restoreShelf({ fields, numberLocales }) {
    for (const [mode, spec] of Object.entries(FINANCE_MODES)) {
      const names = spec.fields.split(" ");
      if (!names.every(key => typeof fields[mode + "-" + key] === "string")) continue;
      const kept = financeDefaults(mode);
      for (const key of names) kept[key] = fields[mode + "-" + key];
      if (spec.solve?.split(" ").includes(fields[mode + "-solve"])) kept.solve = fields[mode + "-solve"];
      shelf.set(mode, { state: kept, locales: new Map(names
        .filter(key => financialNumericField(key) || FINANCE_DATES.has(key))
        .map(key => [key, normalizeLocale(numberLocales?.[mode + "-" + key]) ?? getCurrentLocale()])) });
    }
    if (typeof fields.carried === "string") carried = fields.carried;
    computed = savedLoan(fields.computed);
  }
  // A saved session says whether its amortization lines are the user's own. For older
  // work, and for a schedule from History, they are if they differ from the last loan received.
  function restoreDraft(fields, one) {
    if (!one && typeof fields.draft === "string") draft = fields.draft === "true";
    else {
      const own = state.mode === "amortization" ? openForm() : !one && shelf.get("amortization");
      const loan = one && shelf.get("tvm");
      if (own) draft = loanOf(own) !== (loan ? loanOf(loan) : carried);
      else if (!one) draft = false;
    }
  }
  // Put a value into its line in every open form without counting it as an edit.
  function rewrite(key, text) {
    state[key] = text;
    locales.set(key, getCurrentLocale());
    for (const form of forms.values()) {
      const control = form.querySelector('[data-finance-field="' + key + '"]');
      if (control) updateDraftText(control, text);
    }
  }
  function restoreOrigins(fields, one) {
    const wanted = line => !one || line.startsWith(state.mode + ".");
    if (typeof fields.origins === "string") {
      for (const [line, inputs] of savedOrigins(fields.origins)) if (wanted(line)) origins.set(line, inputs);
      for (const line of (typeof fields.emptied === "string" ? fields.emptied : "").split(" ")) if (line && wanted(line)) emptied.add(line);
      return;
    }
    // Earlier versions did not record this. Their sample payment is recognizable.
    // Hidden beside another loan it is not an answer, so do not offer it as one.
    const sample = form => form && financeValue(form, "pmt") === FINANCE_DEFAULTS.pmt;
    const kept = mode => state.mode === mode ? openForm() : shelf.get(mode);
    for (const mode of ["tvm", "amortization"])
      if (wanted(mode + ".") && (!kept(mode) || sample(kept(mode)))) origins.set(mode + ".pmt", SAMPLE_INPUTS);
    if (solvedLine() === "pmt" && sample(openForm()) && !matchesOrigin()) emptyLine("pmt");
  }
  async function calculate(save = true, show = save) {
    const current = ++ticket;
    try {
      const { request, coefficients } = financialRequest(state, readList, locales, emptied);
      // Resolve only after taking a complete input snapshot. Editing a field
      // while a coefficient is pending cancels the entire old submission.
      for (const [key, root] of coefficients) {
        request[key] = await resolveCoefficient(root);
        if (ticket !== current) return;
      }
      const response = await engineCall("financial.calculate", request);
      if (ticket !== current) return;
      if (response.ok !== "true") {
        const { code, field } = response.error || {};
        if (request.solve === "irr") {
          if (code === "irr_indeterminate") throw Error(t("finance.irrSame"));
          if (code === "irr_unresolved") throw Error(t("finance.irrLimit"));
          if (code === "domain_error" && field === "rate") throw Error(t("finance.irrNone"));
        }
        throw Error(calcErrorMessage(response.error) || t("sci.invalid"));
      }
      result = response.result;
      if (request.solve === "irr") {
        const { values, roots, residual, status } = result;
        result.irr = { selected: values.irr, flows: request.flows, roots, residual, status };
      }
      failure = failedField = "";
      for (const key of FINANCE_DATES) if (request[key]) rewrite(key, request[key]);
      if (solvedLine()) keepAnswer(result.values[state.solve]);
      const first =
        result.values[state.solve] ??
        result.values[
          { simple: "sfv", amortization: "bal", depreciation: "first", days: "days" }[state.mode]
        ] ??
        Object.values(result.values)[0];
      for (const host of mirrors.values()) drawResult(host);
      if (show) changeTab("result");
      if (save && result.irr) {
        const rates = [first, ...result.roots.filter(r => r !== first)].map(r => r + "%");
        const warnings = [rateNote(result.status)].filter(Boolean);
        record?.("financial", captureOpen(), "IRR ≈ " + rates.join(" · "), { ...result, warnings });
      } else if (save) record?.("financial", captureOpen(), first, result);
    } catch (e) {
      if (ticket !== current) return;
      failure = e.message;
      failedField = e.financeField ?? "";
      failedLocale = getCurrentLocale();
      // Return to the box that needs correcting. When its form is already open, leave
      // it in place: drawing it again would send the next key to another box.
      if (show && (state.solve === "irr" || (failedField && !forms.get("lcd")?.isConnected))) changeTab("parameters");
      result = null;
      for (const host of mirrors.values()) drawResult(host);
      for (const form of forms.values()) drawFailure(form);
      if (show && failedField)
        forms.get("lcd")?.querySelector('[data-finance-note="' + failedField + '"]').parentElement.scrollIntoView({ block: "nearest" });
    }
  }
  function makeForm(surface) {
    if (!forms.has(surface)) {
      const form = el("form", { className: "lcd-form financial-form", attrs: { novalidate: "" } });
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        calculate();
      });
      forms.set(surface, form);
    }
    const form = forms.get(surface);
    drawForm(form, surface);
    return form;
  }
  function output(surface) {
    const node =
      mirrors.get(surface) ||
      el("div", { className: "lcd-output financial-results", attrs: { "aria-live": "polite" } });
    mirrors.set(surface, node);
    drawResult(node);
    return node;
  }
  return {
    render(host, tab) {
      host.replaceChildren(tab === "result" ? output("lcd") : makeForm("lcd"));
    },
    renderCompanion(host) {
      if (forms.has("companion") && host.contains(forms.get("companion")) &&
          forms.get("companion").contains(document.activeElement)) {
        host.querySelector("h3").textContent = t("finance." + state.mode);
        return;
      }
      host.replaceChildren(
        el("h3", { text: t("finance." + state.mode) }),
        makeForm("companion"),
        output("companion"),
      );
    },
    capture,
    calculate,
    refreshLocale,
    // The calculator's arrows go from one line to the next. Step over a button
    // among the lines, because the keys would go on typing in the line before it.
    move(key) {
      const step = { up: -1, "page-up": -1, down: 1, "page-down": 1 }[key];
      const form = forms.get("lcd");
      if (step && form?.isConnected) {
        const stops = focusableWithin(form);
        const from = document.activeElement, next = stops[stops.indexOf(from) + step];
        if (next?.matches("[data-finance-calendar], .financial-offer button")) {
          next.focus({ preventScroll: true });
          // On a touch screen the line after it does not take the focus. OK must not press the button then.
          queueMicrotask(() => { if (document.activeElement === next) from.focus({ preventScroll: true }); });
        }
      }
      return false;
    },
    restoreRates(snapshot) {
      if (state.mode !== "cash" || state.solve !== "irr" || !validRateSnapshot(snapshot)) return false;
      result = { values: { irr: snapshot.selected }, irr: snapshot, saved: true };
      for (const host of mirrors.values()) drawResult(host);
      return true;
    },
    restore(data, commit = true) {
      const fields = data?.fields, known = Boolean(fields) && Object.hasOwn(FINANCE_MODES, fields.mode);
      if (known) {
        // A History entry replaces one calculation. A session, such as an opened
        // project, replaces them all.
        if (data.workbench) {
          putAside();
          for (const line of [...origins.keys(), ...emptied])
            if (line.startsWith(fields.mode + ".")) { origins.delete(line); emptied.delete(line); }
        } else {
          for (const store of [shelf, origins, emptied]) store.clear();
          carried = SAMPLE_LOAN;
          restoreShelf(data);
        }
        state = financeDefaults(fields.mode);
        for (const key of FINANCE_MODES[fields.mode].fields.split(" "))
          if (typeof fields[key] === "string") state[key] = fields[key];
        if (FINANCE_MODES[fields.mode].solve?.split(" ").includes(fields.solve)) state.solve = fields.solve;
      }
      failure = failedField = "";
      result = null;
      resetLocales(data?.numberLocales);
      if (known) restoreOrigins(fields, Boolean(data.workbench));
      if (known) restoreDraft(fields, Boolean(data.workbench));
      answered = matchesOrigin();
      if (answered && data?.workbench) noteLoan();
      ticket++;
      for (const [surface, form] of forms) drawForm(form, surface);
      for (const host of mirrors.values()) drawResult(host);
      return commit ? calculate(false, false) : Promise.resolve();
    },
  };
}

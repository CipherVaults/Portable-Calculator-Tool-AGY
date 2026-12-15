import { FINANCE_MODES, financeFieldLabel } from "./instrument-directory.js";
import { el, updateDraftText, trackDraftComposition } from "../dom.js";
import { SVG_NS } from "../icons.js";
import { engineCall } from "../engine.js";
import { t, normalizeAsciiDigits, localizeDigits, calcErrorMessage, getCurrentLocale, normalizeLocale, isRtlLocale } from "../i18n.js";
import { parseLocalizedNumber, splitLocalizedList, translateNumberDraft } from "../locale-number.js";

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

const financeCaption = key => financeFieldLabel(key, t);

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

function financialRequest(state, readList, locales) {
  const request = { mode: state.mode };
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
    } else if (key === "start" || key === "end") {
      request[key] = text;
    } else {
      const parsed = parseLocalizedNumber(state[key], locales.get(key));
      if (!parsed.ok || parsed.empty) throw Error(t(parsed.messageKey || "error.invalidNumber"));
      request[key] = parsed.canonical;
    }
  }
  return request;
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
    failure = "";
  const forms = new Map();
  const mirrors = new Map();
  const locales = new Map();
  const composing = new Map();
  function resetLocales(saved = {}) {
    locales.clear();
    composing.clear();
    for (const key of FINANCE_MODES[state.mode].fields.split(" ")) {
      if (financialNumericField(key))
        locales.set(key, normalizeLocale(saved?.[key]) ?? getCurrentLocale());
    }
    refreshLocale();
  }
  resetLocales();
  function refreshLocale() {
    const current = getCurrentLocale();
    for (const [key, previous] of locales) {
      if (composing.has(key)) continue;
      const raw = state[key];
      if (key === "flows" && /^List\s*\d+$/i.test(raw.trim())) {
        locales.set(key, current);
        continue;
      }
      const next = translateNumberDraft(raw, previous, current, key === "flows");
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
    }
    for (const host of mirrors.values()) drawResult(host);
  }
  function setState(key, value) {
    ticket++;
    failure = "";
    result = null;
    if (key === "mode") {
      state = financeDefaults(value);
      resetLocales();
    } else {
      state[key] = value;
      if (locales.has(key) && !composing.has(key)) locales.set(key, getCurrentLocale());
    }
    for (const [surface, form] of forms) {
      if (key === "mode" || key === "solve") drawForm(form, surface);
      else {
        const field = form.querySelector('[data-finance-field="' + key + '"]');
        if (field && field.value !== value) field.value = value;
        form.querySelector('[role="alert"]').textContent = "";
      }
    }
    for (const host of mirrors.values()) drawResult(host);
  }
  function field(form, key, label, choices) {
    const control = choices
      ? el("select")
      : el("input", {
          type: ["start", "end"].includes(key) ? "date" : "text",
          attrs: { maxlength: 4096, dir: "ltr", autocomplete: "off", spellcheck: "false" },
        });
    if (choices) {
      for (const [value, text] of choices) control.append(el("option", { value, text }));
    }
    control.value = state[key] ?? "";
    control.dataset.financeField = key;
    if (locales.has(key)) trackDraftComposition(control, composing, () => key, refreshLocale);
    control.dataset.field = key;
    control.addEventListener(choices ? "change" : "input", () => setState(key, control.value));
    form.append(el("label", { className: "lcd-field" }, [el("span", { text: label }), control]));
  }
  function drawForm(form, surface) {
    form.replaceChildren();
    field(
      form,
      "mode",
      t("sci.operation"),
      Object.keys(FINANCE_MODES).map((mode) => [mode, t("finance." + mode)]),
    );
    const choices = FINANCE_MODES[state.mode].solve;
    if (choices)
      field(
        form,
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
      field(form, key, label, opts);
    }
    const submit = el("button", { type: "submit", text: t("action.calculate") });
    form.append(submit, el("div", { className: "lcd-error", text: failure, attrs: { role: "alert" } }));
    if (state.solve === "irr") form.querySelector('[role="alert"]').dir = "auto";
    form.dataset.financeSurface = surface;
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
        ? ["n", "rate", "pv", "pmt", "fv"].map((name) => [name, result.values[name] ?? state[name]])
        : Object.entries(result.values);
    for (const [name, value] of items) {
      const cell = el("td");
      const exact = el("span", { text: localizeDigits(value), dataset: { financeResult: name } });
      if (
        name !== "irr" && value.length > 15 &&
        /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) &&
        Number.isFinite(Number(value)) &&
        Number(value) !== 0
      ) {
        const details = el("details");
        const rounded = Number(value)
          .toPrecision(10)
          .replace(/(\.\d*?[1-9])0+(?=e|$)|\.0+(?=e|$)/i, "$1");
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
  function capture() {
    const fields = { mode: state.mode, solve: state.solve };
    for (const key of FINANCE_MODES[state.mode].fields.split(" ")) fields[key] = state[key];
    return { fields, numberLocales: Object.fromEntries(locales) };
  }
  async function calculate(save = true, show = save) {
    const current = ++ticket;
    try {
      const request = financialRequest(state, readList, locales);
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
      failure = "";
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
        record?.("financial", capture(), "IRR ≈ " + rates.join(" · "), { ...result, warnings });
      } else if (save) record?.("financial", capture(), first, result);
    } catch (e) {
      if (ticket !== current) return;
      failure = e.message;
      if (show && state.solve === "irr") changeTab("parameters");
      result = null;
      for (const host of mirrors.values()) drawResult(host);
      for (const form of forms.values()) form.querySelector('[role="alert"]').textContent = failure;
    }
  }
  function makeForm(surface) {
    if (!forms.has(surface)) {
      const form = el("form", { className: "lcd-form financial-form" });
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
    move() {
      return false;
    },
    restoreRates(snapshot) {
      if (state.mode !== "cash" || state.solve !== "irr" || !validRateSnapshot(snapshot)) return false;
      result = { values: { irr: snapshot.selected }, irr: snapshot, saved: true };
      for (const host of mirrors.values()) drawResult(host);
      return true;
    },
    restore(data, commit = true) {
      const fields = data?.fields;
      if (fields && Object.hasOwn(FINANCE_MODES, fields.mode)) {
        state = financeDefaults(fields.mode);
        for (const key of FINANCE_MODES[fields.mode].fields.split(" "))
          if (typeof fields[key] === "string") state[key] = fields[key];
        if (FINANCE_MODES[fields.mode].solve?.split(" ").includes(fields.solve)) state.solve = fields.solve;
      }
      failure = "";
      result = null;
      resetLocales(data?.numberLocales);
      ticket++;
      for (const [surface, form] of forms) drawForm(form, surface);
      for (const host of mirrors.values()) drawResult(host);
      return commit ? calculate(false, false) : Promise.resolve();
    },
  };
}

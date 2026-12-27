/* The companion reads the same confirmed worksheet as the LCD. It never
 * evaluates a preview, looks up history by text or changes the active Ans. */
import { copyToClipboard, el } from "../dom.js";
import { graphDefinitionLines, graphInputLine, graphSourceLabel, graphWorkingLines } from "./function-recall.js";
import { calculationNotice, savedWarnings } from "./scientific-errors.js";
import { SVG_NS } from "../icons.js";
import { localizeDigits, t } from "../i18n.js";
import { normalizeExpressionNumbers } from "../locale-number.js";
import { drawGuide, drawSignature, worksheetListItems, worksheetApproximate } from "./worksheet.js";
import { textbookExpression, textbookResult } from "./textbook.js";

// Allow a long decimal to use several lines. Keep the exponent attached
// to its base. Fractions, roots and structured expressions pan as one unit.
function worksheetNumber(decimal, inList = false) {
  const number = s => localizeDigits(s.replace("-", "−"));
  const digits = number(decimal[1]);
  // A break opportunity near the middle avoids leaving a lone digit on
  // the last line of a narrow list. No extra characters in copied numbers.
  const mid = inList && digits.length > 20 ? Math.ceil(digits.length / 2) : digits.length;
  return el("span", { className: "sheet-number" }, [
    document.createTextNode(digits.slice(0, mid)),
    mid < digits.length && el("wbr"),
    mid < digits.length && document.createTextNode(digits.slice(mid)),
    decimal[3] && document.createTextNode(decimal[3]),
    decimal[2] && el("span", { className: "sheet-power" }, [
      document.createTextNode(" × " + localizeDigits("10")),
      el("sup", { text: number(decimal[2]) }),
    ]),
  ]);
}

function worksheetMath(source, className, result = false) {
  const value = normalizeExpressionNumbers(source);
  const decimal = /^(-?\d+(?:\.\d+)?)(?: × 10\^(-?\d+)|(\u00a0[fpnμmkMGTPE]))?$/.exec(value);
  const width = decimal ? value.length : 0;
  const extent = width > 37 ? "extended" : width > 28 ? "long" : width > 20 ? "medium" : width > 13 ? "short" : null;
  return el("span", {
    className: "sheet-math " + className,
    ...(result && extent ? { dataset: { extent } } : {}),
    attrs: { dir: "ltr", role: "math", "aria-label": localizeDigits(value) },
  }, [
    el("span", { attrs: { "aria-hidden": "true" } }, [
      decimal ? worksheetNumber(decimal) : result ? textbookResult(value) : textbookExpression(value),
    ]),
  ]);
}

function worksheetAction(label, action, name) {
  const button = el("button", {
    type: "button", text: label, className: "utility-btn", dataset: { sheetAction: name },
  });
  button.addEventListener("click", action);
  return button;
}

const workedExamples = [
  { source: "1/3+1/6", question: "sci.pizza", answer: "sci.sixths" },
  { source: "sqrt(81)", question: "sci.garden", answer: "sci.sideLength" },
  { source: "2^10", question: "sci.switches", answer: "sci.combinations" },
];

function worksheetDiagram(index) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 112 80");
  svg.setAttribute("focusable", "false");
  function draw(tag, properties) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(properties)) node.setAttribute(name, String(value));
    svg.append(node);
  }
  if (index === 0) {
    draw("circle", { cx: 56, cy: 40, r: 33 });
    draw("path", { d: "M56 40V7A33 33 0 0 1 84.58 56.5Z", class: "example-fill" });
    draw("path", { d: "M56 40L84.58 56.5A33 33 0 0 1 56 73Z", class: "example-accent" });
    draw("path", { d: "M56 7V73M27.42 23.5l57.16 33M27.42 56.5l57.16-33" });
  } else if (index === 1) {
    draw("rect", { x: 27, y: 5, width: 58, height: 58, rx: 2, class: "example-fill" });
    draw("path", { d: "M46.33 5V63M65.67 5V63M27 24.33H85M27 43.67H85" });
    draw("path", { d: "M27 68v8m0-4H85m0-4v8", class: "example-accent" });
  } else {
    for (let i = 0; i < 10; i++) {
      const x = 16 + (i % 5) * 20, y = i < 5 ? 9 : 45;
      const on = [0, 2, 3, 6, 9].includes(i);
      draw("rect", { x: x - 7, y, width: 14, height: 26, rx: 7 });
      draw("circle", { cx: x, cy: y + (on ? 7.5 : 18.5), r: 4, class: on ? "example-accent" : "example-fill" });
    }
  }
  return svg;
}

function startWorksheet(view, pick) {
  const examples = el("div", { className: "sci-examples" });
  workedExamples.forEach((example, index) => {
    const question = localizeDigits(t(example.question));
    const button = worksheetAction("", () => pick(example), "try");
    button.append(
      worksheetDiagram(index),
      el("span", { className: "example-prompt", text: question }),
      worksheetMath(example.source, "example-equation"),
    );
    examples.append(button);
  });
  view.append(
    el("h2", { className: "sci-directory-title", text: t("home.try") }),
    el("p", { text: t("home.tryHint") }),
    examples,
  );
}

// The graph on screen may have changed. Explain the actual point calculation.
function worksheetGraph(graph, input) {
  const line = text => el("div", { text: localizeDigits(text), attrs: { dir: "ltr" } });
  return el("details", { className: "sheet-graph" }, [
    el("summary", { text: graphSourceLabel(graph) }),
    input && el("div", { text: localizeDigits(graphInputLine(input)), attrs: { dir: "auto" } }),
    ...graphDefinitionLines(graph).map(line),
  ]);
}

// Render a window of the confirmed list. Paging must never evaluate the
// expression again, advance a random seed or change what Copy returns.
function listAnswer(items) {
  const size = 8;
  const pages = Math.ceil(items.length / size);
  const digits = n => localizeDigits(String(n));
  const body = el("tbody");
  const label = t("bundle.list") + " · " + digits(items.length);
  const long = items.some(value => value.length > 20);
  const grid = el("table", {
    className: "sheet-list", attrs: { "aria-label": label },
    ...(long ? { dataset: { long: "true" } } : {}),
  }, [
    el("thead", {}, [el("tr", {}, [
      el("th", { attrs: { scope: "col", "aria-label": t("lab.row") } }, [
        el("span", { className: "sheet-list-row", text: t("lab.row") }),
        el("span", { className: "sheet-list-index", text: "#", attrs: { "aria-hidden": "true" } }),
      ]),
      el("th", { text: t("lab.value"), attrs: { scope: "col" } }),
    ])]),
    body,
  ]);
  function range(index) {
    const first = index * size;
    return t("sci.rowRange", { start: digits(first + 1), end: digits(Math.min(first + size, items.length)) });
  }
  let page = 0;
  const previous = worksheetAction("‹", () => show(page - 1), "previous");
  const next = worksheetAction("›", () => show(page + 1), "next");
  previous.setAttribute("aria-label", t("db.previous"));
  next.setAttribute("aria-label", t("db.next"));
  const jump = el("select", { attrs: { "aria-label": t("sci.rows") } },
    Array.from({ length: pages }, (_, i) => el("option", { value: String(i), text: range(i) })));
  jump.addEventListener("change", () => show(jump.selectedIndex));
  const current = el("span", { attrs: { role: "status" }, className: "sr-only" });
  function show(index) {
    if (index < 0 || index >= pages) return;
    page = index;
    jump.selectedIndex = index;
    // Keep keyboard focus on the same control at the beginning and end.
    previous.setAttribute("aria-disabled", String(page === 0));
    next.setAttribute("aria-disabled", String(page === pages - 1));
    const start = index * size;
    body.replaceChildren(...items.slice(start, start + size).map((value, i) => {
      const decimal = /^([+-]?\d+(?:\.\d+)?)(?:e([+-]?\d+))?$/i.exec(value);
      return el("tr", {}, [
        el("th", { text: digits(start + i + 1), attrs: { scope: "row" } }),
        el("td", { attrs: { dir: "ltr" } }, [
          decimal ? worksheetNumber(decimal, true) : document.createTextNode(localizeDigits(value)),
        ]),
      ]);
    }));
    current.textContent = t("sci.rows") + " " + range(index);
  }
  show(0);
  return el("div", { className: "sheet-list-view" }, [
    pages > 1 && el("div", { className: "sheet-pages" }, [
      previous, jump, next, current,
    ]),
    grid,
  ]);
}

function worksheetAnswer(state) {
  const { primary, secondary, copyValue, notice } = state;
  const items = worksheetListItems(state.special);
  const expanded = items && (items.length > 5 || state.special.length > 27);
  const title = items ? t("bundle.list") + " · " + localizeDigits(String(items.length))
    : secondary ? primary.kind : t("lcd.result");
  const status = el("span", { className: "sheet-status", attrs: { role: "status" } });
  async function write(copy, lines) {
    const focused = document.activeElement === copy;
    const ok = await copyToClipboard([...lines, notice].filter(Boolean).join("\n"));
    if (!copy.isConnected) return;
    if (focused && document.activeElement === document.body) copy.focus({ preventScroll: true });
    status.textContent = ok ? t("action.copied") : t("sci.copyFailed");
    if (ok) window.setTimeout(() => { status.textContent = ""; }, 1800);
  }
  const copy = worksheetAction(t("sci.copyAnswer"), () => write(copy, [copyValue]), "copy");
  const steps = state.graph && worksheetAction(t("action.copySteps"), () =>
    write(steps, graphWorkingLines(state.graph, state.source, state.special || state.value, state.graphInputs)), "steps");
  const caption = el("h3", { className: "sheet-caption", text: title });
  const controls = el("div", { className: "sheet-controls" }, [copy, steps, status]);
  const result = el("section", { className: "sheet-answer", attrs: { "aria-label": title } }, [
    expanded ? el("div", { className: "sheet-list-head" }, [caption, controls]) : caption,
    expanded ? listAnswer(items) : worksheetMath(primary.text, "sheet-value", true),
    secondary && el("div", { className: "sheet-pair" }, [
      el("span", { className: "sheet-caption", text: secondary.kind }),
      worksheetMath(secondary.text, "sheet-other", true),
    ]),
    state.latest && el("div", { className: "sheet-pair" }, [
      el("span", { className: "sheet-caption", text: t("sci.ansPrefix") }),
      worksheetMath(state.latest, "sheet-other", true),
    ]),
    state.graph && worksheetGraph(state.graph, state.graphInputs),
    state.example && el("p", {
      className: "example-context", text: localizeDigits(t(state.example.answer, { n: state.value })),
    }),
    !expanded && controls,
  ]);
  return result;
}

function worksheetPrevious(state) {
  const { rows, offset, source, primary, correction } = state;
  const tail = t("lab.normalTailLimit");
  let tailShown = Boolean(primary && state.notice.includes(tail));
  const items = [];
  for (let i = rows.length - 1; i >= 0 && items.length < 5; i--) {
    const row = rows[i];
    const position = offset + i;
    if (position === correction) continue;
    if (i === rows.length - 1 && primary && source === row.source &&
        row.value === state.value && (row.special || "") === state.special) continue;
    const number = localizeDigits(String(position + 1));
    const description = t("sci.recallRow", { row: number });
    const answer = state.previousAnswer(row);
    const approximate = answer.rounded || worksheetApproximate(row.capsule, row.functionGraph);
    const button = worksheetAction("", () => state.recall(position, row), "recall");
    button.dataset.row = String(position);
    button.append(
      el("bdi", { className: "sheet-equation", attrs: { dir: "ltr" } }, [
        el("span", { className: "sci-history-math", text: localizeDigits(row.source.replaceAll("*", "×")) }),
        el("span", { className: "sci-history-math", text: (approximate ? "≈ " : "= ") + localizeDigits(answer.text) }),
      ]),
      el("span", { className: "sheet-link", text: description }),
    );
    for (const warning of savedWarnings(row.capsule)) {
      // State the common sampling limit once in the visible worksheet.
      // Keep every row self-contained for a reader navigating by button.
      const repeated = warning === tail && tailShown;
      button.append(el("span", { className: repeated ? "sr-only" : "sheet-note", text: warning }));
      if (warning === tail) tailShown = true;
    }
    items.push(el("li", {}, [button]));
  }
  if (!items.length) return null;
  return el("section", { className: "sheet-previous" }, [
    el("h2", { text: t("sci.previousRows") }),
    el("p", { className: "sheet-hint", text: t("sci.updateRows") }),
    el("ol", {}, items),
  ]);
}

// Only put a math row in the Tab order when there is more to see.
const mathSize = typeof ResizeObserver === "function" && new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (target.scrollWidth > target.clientWidth + 1) target.tabIndex = 0;
    else target.removeAttribute("tabindex");
  }
});

// Arabic digits can pull the # and series number to the other side of
// the Latin function name. Keep each command together within the prose.
export function drawGuideParagraph(source, position) {
  const parts = drawGuide(source, position).split(/(Ran#\d|RanNorm#|NormAvg#)/g);
  return el("p", {}, parts.map((part, i) => i % 2
    ? el("bdi", { className: "sheet-command", attrs: { dir: "ltr" }, text: localizeDigits(part) })
    : part));
}

export function renderWorksheet(host, state) {
  const { source, primary, notice, invalid, correction } = state;
  const signature = drawSignature(source);
  // At large text sizes, put the result and Copy before the longer
  // explanation. Invalid input still belongs next to the correction.
  const footer = primary && signature && !invalid;
  const note = notice && calculationNotice(el("p", { className: "sheet-note" }), notice);
  const guide = signature && drawGuideParagraph(source, state.position);
  const caption = correction === null ? t("sci.exprLabel")
    : t("sci.editRow", { row: localizeDigits(String(correction + 1)) });
  const view = el("section", { className: "sheet-review", attrs: { "aria-label": t("lcd.calculate") } });
  if (!source && correction === null && !primary && !notice) startWorksheet(view, state.pick);
  else {
    const edit = worksheetAction(t("modal.settings.editFormula"), state.edit, "edit");
    const controls = el("div", { className: "sheet-controls" }, [edit]);
    if (!primary && !invalid && source.trim()) {
      controls.append(worksheetAction(t("lcd.calculate"), state.submit, "submit"));
    }
    view.append(el("div", { className: "sheet-current" }, [
      el("section", { className: "sheet-formula" }, [
        el("h2", { className: "sheet-caption", text: caption }),
        state.example && el("p", { className: "example-context", text: localizeDigits(t(state.example.question)) }),
        source && worksheetMath(source, "sheet-source"),
        signature && el("div", { className: "sheet-draw-hint" }, [
          el("bdi", { text: localizeDigits(signature), attrs: { dir: "ltr" } }),
          !footer && guide,
        ]),
        !footer && note,
        controls,
      ]),
      primary && worksheetAnswer(state),
      footer && el("div", { className: "sheet-draw-footer sheet-draw-hint" }, [guide, note]),
    ]));
  }
  const previous = worksheetPrevious(state);
  if (previous) view.append(previous);
  if (mathSize) mathSize.disconnect();
  host.replaceChildren(view);
  if (mathSize) for (const math of view.querySelectorAll(".sheet-current .sheet-math")) mathSize.observe(math);
}

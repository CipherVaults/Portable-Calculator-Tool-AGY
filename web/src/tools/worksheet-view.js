/* The companion reads the same confirmed worksheet as the LCD. It never
 * evaluates a preview, looks up history by text or changes the active Ans. */
import { copyToClipboard, el } from "../dom.js";
import { graphDefinitionLines, graphInputLine, graphSourceLabel, graphWorkingLines } from "./function-recall.js";
import { calculationNotice } from "./scientific-errors.js";
import { SVG_NS } from "../icons.js";
import { localizeDigits, t } from "../i18n.js";
import { normalizeExpressionNumbers } from "../locale-number.js";
import { textbookExpression, textbookResult } from "./textbook.js";

// Allow a long decimal to use several lines. Keep the exponent attached
// to its base. Fractions, roots and structured expressions pan as one unit.
function worksheetNumber(decimal) {
  const number = s => localizeDigits(s.replace("-", "−"));
  return el("span", { className: "sheet-number" }, [
    document.createTextNode(number(decimal[1])),
    decimal[2] && el("span", { className: "sheet-power" }, [
      document.createTextNode(" × " + localizeDigits("10")),
      el("sup", { text: number(decimal[2]) }),
    ]),
  ]);
}

function worksheetMath(source, className, result = false) {
  const value = normalizeExpressionNumbers(source);
  const decimal = /^(-?\d+(?:\.\d+)?)(?: × 10\^(-?\d+))?$/.exec(value);
  return el("span", {
    className: "sheet-math " + className,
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

function worksheetAnswer(state) {
  const { primary, secondary, copyValue, notice } = state;
  const title = secondary ? primary.kind : t("lcd.result");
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
  const result = el("section", { className: "sheet-answer", attrs: { "aria-label": title } }, [
    el("h3", { className: "sheet-caption", text: title }),
    worksheetMath(primary.text, "sheet-value", true),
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
    el("div", { className: "sheet-controls" }, [copy, steps, status]),
  ]);
  return result;
}

function worksheetPrevious(state) {
  const { rows, offset, source, primary, correction } = state;
  const items = [];
  for (let i = rows.length - 1; i >= 0 && items.length < 5; i--) {
    const row = rows[i];
    const position = offset + i;
    if (position === correction) continue;
    if (i === rows.length - 1 && primary && source === row.source &&
        row.value === state.value && (row.special || "") === state.special) continue;
    const number = localizeDigits(String(position + 1));
    const description = t("sci.recallRow", { row: number });
    const answer = row.special || row.exact || row.display;
    const button = worksheetAction("", () => state.recall(position, row), "recall");
    button.dataset.row = String(position);
    button.append(
      el("bdi", { className: "sheet-equation", attrs: { dir: "ltr" } }, [
        el("span", { className: "sci-history-math", text: localizeDigits(row.source.replaceAll("*", "×")) }),
        el("span", { className: "sci-history-math", text: (row.functionGraph ? "≈ " : "= ") + localizeDigits(answer) }),
      ]),
      el("span", { className: "sheet-link", text: description }),
    );
    const warnings = row.capsule?.warnings;
    for (const warning of Array.isArray(warnings) ? warnings : [])
      button.append(el("span", { className: "sheet-note", text: warning }));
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

export function renderWorksheet(host, state) {
  const { source, primary, notice, invalid, correction } = state;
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
        notice && calculationNotice(el("p", { className: "sheet-note" }), notice),
        controls,
      ]),
      primary && worksheetAnswer(state),
    ]));
  }
  const previous = worksheetPrevious(state);
  if (previous) view.append(previous);
  if (mathSize) mathSize.disconnect();
  host.replaceChildren(view);
  if (mathSize) for (const math of view.querySelectorAll(".sheet-current .sheet-math")) mathSize.observe(math);
}

// The LCD and the companion share the same chronological worksheet. Keep
// the actual editor mounted as we move it between earlier and later rows.
// Browsing changes only a selection, never the draft, Ans or a saved row.
import { normalizeExpressionNumbers } from "../locale-number.js";
import { mathDocument } from "./math-document.js";
import { el } from "../dom.js";
import { getCurrentLocale, getDigitsMode, localizeDigits, t } from "../i18n.js";
import { textbookExpression, textbookResult } from "./textbook.js";
import { worksheetApproximate } from "./worksheet.js";
import { savedWarnings } from "./scientific-errors.js";

export function createLcdWorksheet({ sheet, content, expression, natural, display, exactDisplay, reveal, edit, copy, fresh, announce }) {
  const earlier = el("div"), later = el("div");
  const live = el("div", { className: "lcd-live" });
  live.append(...sheet.childNodes);
  const cursor = el("button", { attrs: { type: "button", "data-lcd-cursor": "", hidden: "" } });
  cursor.addEventListener("click", fresh);
  sheet.append(earlier, live, later, cursor);
  const cache = new WeakMap();
  let lines = [], selected = null, previous = null;
  let activeSource = null, activeAnswer = null;

  function release() {
    selected?.node.removeAttribute("data-lcd-selected");
    selected = null;
    sheet.removeAttribute("data-lcd-browsing");
  }

  function select(line) {
    release();
    if (!line) {
      reveal(cursor.hidden ? expression : cursor);
      return;
    }
    selected = line;
    line.node.setAttribute("data-lcd-selected", "");
    sheet.setAttribute("data-lcd-browsing", "");
    reveal(line.node);
    announce(line.label);
  }

  function activate(line, key) {
    if (!line) return;
    const { row, position, answer } = line;
    release();
    if (answer) copy(position, row);
    else edit(position, row, key);
  }

  function move(key) {
    if (!lines.length) return false;
    const step = { up: -1, down: 1, "page-up": -6, "page-down": 6 }[key];
    if (step) {
      const at = selected ? lines.indexOf(selected) : lines.length;
      select(lines[Math.max(0, Math.min(lines.length, at + step))]);
      return true;
    }
    if (!selected) return false;
    if (key === "back" || key === "ac") select(null);
    else if (key === "ok" || key === "exe") activate(selected, key);
    else if (key === "left" || key === "right") {
      if (!selected.answer) activate(selected, key);
    } else return false;
    return true;
  }

  function makePair(row, position, format, locale) {
    const saved = cache.get(row);
    if (saved && saved.position === position && saved.locale === locale) return saved;
    const source = el("button", { attrs: { type: "button", dir: "ltr", "data-lcd-line": "source" } },
      [textbookExpression(row.source)]);
    const { text, structured, rounded } = format(row);
    const answer = el("button", { attrs: { type: "button", dir: "ltr", "data-lcd-line": "answer" } });
    if (rounded || worksheetApproximate(row.capsule, row.functionGraph)) answer.append("≈ ");
    if (structured) answer.append(textbookResult(text));
    else answer.append(localizeDigits(text));
    const pair = el("div", { className: "lcd-pair", attrs: { "data-lcd-row": String(position + 1) } }, [source, answer]);
    const item = { pair, source, answer, position, locale };
    cache.set(row, item);
    return item;
  }

  // A source expression is unique only by position, even if it has the
  // same text and value as another row. Never recall by comparing strings.
  function register(node, row, position, answer, isLive) {
    const number = localizeDigits(String(position + 1));
    const action = answer ? t("sci.copyAnswer") : t("sci.recallRow", { row: number });
    const label = answer ? [action, localizeDigits(row.display), ...savedWarnings(row.capsule)].join(" · ")
      : action + " · " + localizeDigits(row.source);
    const line = { node, row, position, answer, label };
    lines.push(line);
    if (!isLive) node.setAttribute("aria-label", label);
  }

  function paint({ rows, offset, current, correction, settled, format, policy }) {
    const locale = [getCurrentLocale(), getDigitsMode(), policy].join("/");
    const target = correction >= 0 ? correction : current ? rows.indexOf(current) : -1;
    const answer = exactDisplay.hidden ? display : exactDisplay;
    cursor.hidden = !settled;
    cursor.setAttribute("aria-label", t("sci.newLine"));
    sheet.toggleAttribute("data-lcd-settled", settled);
    sheet.toggleAttribute("data-lcd-empty", !expression.value);
    if (previous && previous.rows === rows && previous.target === target && previous.locale === locale &&
        previous.answer === answer && previous.current === current && previous.offset === offset) return;
    previous = { rows, offset, target, locale, answer, current };
    const old = selected;
    release();
    lines = [];
    activeSource = activeAnswer = null;
    live.removeAttribute("data-lcd-row");
    for (const node of [natural, display, exactDisplay]) node.removeAttribute("data-lcd-line");
    const before = [], after = [];
    rows.forEach((row, index) => {
      const position = index + offset;
      if (index === target) {
        if (current !== row) return;
        live.dataset.lcdRow = String(position + 1);
        natural.dataset.lcdLine = "source";
        answer.dataset.lcdLine = "answer";
        activeSource = natural;
        activeAnswer = answer;
        register(natural, row, position, false, true);
        register(answer, row, position, true, true);
      } else {
        const item = makePair(row, position, format, locale);
        (target < 0 || index < target ? before : after).push(item.pair);
        register(item.source, row, position, false, false);
        register(item.answer, row, position, true, false);
      }
    });
    earlier.replaceChildren(...before);
    later.replaceChildren(...after);
    if (old) select(lines.find(item => item.row === old.row && item.answer === old.answer));
  }

  sheet.addEventListener("click", event => {
    const node = event.target.closest("[data-lcd-line]");
    if (!node || node === activeSource || node === activeAnswer) return;
    activate(lines.find(line => line.node === node), "left");
  });
  sheet.addEventListener("pointerdown", () => release(), true);
  // First mount, font loading, opening a mini and rotation can all change
  // line heights after paint. Manual scrolling does not trigger a resize.
  const resize = new ResizeObserver(() => {
    if (selected) reveal(selected.node);
    else if (!cursor.hidden) reveal(cursor);
    else if (expression.getAttribute("aria-invalid") !== "true" && !activeAnswer) reveal(expression);
  });
  resize.observe(sheet);
  resize.observe(content);
  return { paint, move, release, selected: () => selected,
    revealCurrent: () => reveal(selected?.node || (cursor.hidden ? expression : cursor)) };
}

// Use the stored answer, never its original formula, a mutable register or a
// rounded label. Saved exact text is a claim. Ask the engine to verify it as
// data before parsing the canonical result as a self-contained operand.
export async function exactOperand(row, call) {
  const { value, exact, special } = row;
  if (special || worksheetApproximate(row.capsule, row.functionGraph) || row.capsule?.solverConverged != null ||
      typeof exact !== "string" || !exact || exact.length > 256 || !/^(?:sqrt|pi|[0-9()+*/^-])+$/.test(exact) ||
      typeof value !== "string" || value.length > 96 ||
      !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(value)) return null;
  const matches = async request => {
    const reply = await call("calc.scientific.document", {
      version: 1, angleUnit: "rad", requestedRepresentation: "decimal", ...request,
    });
    return reply?.ok === "true" && reply.result?.exact === exact && reply.result.value === value;
  };
  if (!await matches({ root: { kind: "expression", source: "Ans" }, bindings: { Ans: value }, exact: { Ans: exact } }))
    return null;
  // Group signs, denominators and powers. Re-entering long integers or
  // combinations of radicals can otherwise lose a digit of precision.
  const literal = "(" + exact + ")";
  return await matches({ root: mathDocument(literal), bindings: {} }) ? literal : null;
}

// This action inserts one operand. SHIFT + decimal remains literal paste.
// Never split a token, turn two digits into one number or complete part of
// an identifier. Incomplete expressions on either side can still be edited.
export function operandInsertion(source, start, end, literal) {
  const text = normalizeExpressionNumbers(source);
  if (start < 0 || end < start || end > text.length) return null;
  let left = "", right = "";
  const tokens = /(?:List\s+(?:\d+|Ans)|(?:Mat|Vct)\s+(?:[A-Z]|Ans))\b|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|\S/giu;
  for (const token of text.matchAll(tokens)) {
    const from = token.index, to = from + token[0].length;
    if ((from < start && start < to) || (from < end && end < to)) return null;
    if (to <= start) left = token[0];
    if (from >= end) {
      right = token[0];
      break;
    }
  }
  if (/\d\.?[eE][+-]?$/.test(text.slice(0, start).trimEnd())) return null;
  const atom = /^(?:Ans|pi|[A-Zrexπθ]|(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?)$/;
  const after = atom.test(left) || /^[)!%°]$/.test(left);
  const call = /^(?:sin|cos|tan|asin|acos|atan|sqrt|abs|ln|log|exp|root|f\d+)\s*\(/i.test(text.slice(end).trimStart());
  const before = atom.test(right) || right === "(" || call;
  if (left && !after && !/^[+*/×÷^(,{-]$/.test(left)) return null;
  if (right && !before && !/^[+*/×÷^),}!%°→-]$/.test(right)) return null;
  return (after ? "*" : "") + literal + (before ? "*" : "");
}

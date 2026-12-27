import { adjacentNumbers, mixedTemplate, textbookExpression } from "./textbook.js";
import { el } from "../dom.js";
import { t } from "../i18n.js";
import { worksheetSymbol } from "./distribution-data.js";
import { normalizeExpressionNumbers } from "../locale-number.js";

// A key-built fraction has one outer pair of parentheses. Keep the
// grouping in plain text so evaluation, history and paste agree about
// the scope of a leading minus, division, or a following power.
export const fractionTemplate = "((□)/(□))";

// A letter chosen from the keypad is a complete token. Use a space only
// where the lexer could combine it with an adjacent identifier or parse
// a typed E as an exponent. An explicit × would change 1 ÷ 2E to (1÷2)×E.
// Text pasted or typed directly keeps its own tokens (e.g. 2E+3).
export function registerEntry(source, start, end, token) {
  if (!/^(?:[A-Zxr]|Ans)$/.test(token)) return token;
  const before = source[start - 1] ?? "", after = source[end] ?? "";
  const separate = /[A-Za-z_]/.test(before) ||
    (token === "E" && /[\p{Nd}.٫,]/u.test(before));
  return (separate ? " " : "") + token + (/[A-Za-z_\p{Nd}]/u.test(after) ? " " : "");
}

// Slot offsets refer to the editable UTF-16 source. The same source can be pasted,
// copied, restored from history, or assembled by inserting templates on the deck.
export function mathDocument(source) {
  const parts = Array.from(
    // A spaced register is one operand. Keep the spoken MathML from
    // announcing a nonexistent multiplication between List and its number.
    source.matchAll(/(?:List\s+(?:\d+|Ans)|(?:Mat|Vct)\s+(?:[A-Z]|Ans))\b|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|[^\s]/giu),
    (m) => m[0],
  );
  if (parts.some((token) => /^(?:mod|npr|ncr|rmdr|intdiv|and|or|xor|xnor|[<>=≤≥≠])$/i.test(token)))
    return { kind: "expression", source };
  let index = 0;
  const precedence = { "+": 10, "-": 10, "*": 20, "/": 20, "^": 30 };
  function read(minimum, depth) {
    if (depth > 48 || index >= parts.length) throw new Error();
    const token = parts[index++];
    let node;
    if (token === "(") {
      node = read(0, depth + 1);
      if (parts[index++] !== ")") throw new Error();
    } else if (token === "+" || token === "-") {
      const operand = read(25, depth + 1);
      node = token === "+" ? operand : { kind: "unary", op: token, operand };
    } else if (/^(?:\d|\.\d)/.test(token)) node = { kind: "number", value: token };
    else if (/^(?:[A-Za-z_]|π|θ)/u.test(token)) {
      if (parts[index] === "(" && !worksheetSymbol(token)) {
        index++;
        const args = [read(0, depth + 1)];
        while (parts[index] === ",") {
          index++;
          args.push(read(0, depth + 1));
        }
        if (parts[index++] !== ")") throw new Error();
        // The document API accepts alphanumeric function names. Keep the
        // catalog spelling in the source and send the engine's equivalent alias.
        const name = /^mod_exp$/i.test(token) ? "modexp" : token;
        node =
          token === "sqrt" && args.length === 1
            ? { kind: "root", radicand: args[0] }
            : { kind: "call", name, args };
      } else node = { kind: "symbol", id: token };
    } else throw new Error();
    while (index < parts.length) {
      let op = parts[index],
        implicit = false;
      if (op === ")" || op === ",") break;
      if (!Object.hasOwn(precedence, op)) {
        if (!/^(?:\d|\.|\(|[a-zA-Zπθ])/u.test(op)) throw new Error();
        implicit = true;
        op = "*";
      }
      const p = implicit ? (worksheetSymbol(parts[index]) ? 28 : 24) : precedence[op];
      if (p < minimum) break;
      if (!implicit) index++;
      const right = read(op === "^" ? p : p + 1, depth + 1);
      node =
        op === "/"
          ? { kind: "fraction", numerator: node, denominator: right }
          : op === "^"
            ? { kind: "power", base: node, exponent: right }
            : { kind: "binary", op, left: node, right };
    }
    return node;
  }
  try {
    if (parts.length <= 256 && !adjacentNumbers(parts)) {
      const node = read(0, 0);
      if (index === parts.length) return node;
    }
  } catch {}
  return { kind: "expression", source };
}

/** The linear input and the two-dimensional worksheet share UTF-16 selection offsets.
 * Template edits are atomic transactions. Native typing, paste and IME keep the input as
 * their editing surface; the visual lanes only project and navigate its selected range. */
function semanticExpression(source) {
  const namespace = document.getElementById("mathNamespace").content.firstElementChild.namespaceURI;
  function mathNode(tag, ...children) {
    const node = document.createElementNS(namespace, tag);
    node.append(...children);
    return node;
  }
  function renderNode(node) {
    switch (node.kind) {
      case "number": return mathNode("mn", node.value);
      case "symbol": return mathNode("mi", node.id);
      case "root": return mathNode("msqrt", renderNode(node.radicand));
      case "power": return mathNode("msup", renderNode(node.base), renderNode(node.exponent));
      case "fraction": return mathNode("mfrac", renderNode(node.numerator), renderNode(node.denominator));
      case "binary": return mathNode("mrow", renderNode(node.left), mathNode("mo", node.op), renderNode(node.right));
      case "unary": return mathNode("mrow", mathNode("mo", node.op), renderNode(node.operand));
      case "call":
        if (node.name === "root" && node.args.length === 2)
          return mathNode("mroot", renderNode(node.args[0]), renderNode(node.args[1]));
        if (node.name === "log" && node.args.length === 2)
          return mathNode("mrow", mathNode("msub", mathNode("mi", "log"), renderNode(node.args[1])),
            mathNode("mo", "("), renderNode(node.args[0]), mathNode("mo", ")"));
        return mathNode("mrow", mathNode("mi", node.name), mathNode("mo", "("),
        ...node.args.flatMap((arg, i) => i ? [mathNode("mo", ","), renderNode(arg)] : [renderNode(arg)]), mathNode("mo", ")"));
      default: return mathNode("mtext", source);
    }
  }
  const math = mathNode("math", renderNode(mathDocument(source)));
  math.classList.add("sr-only");
  return math;
}

export function createMathEditor(field, view, { captureResult, restoreResult } = {}) {
  const undoStack = [],
    redoStack = [];
  let updating = false,
    expected = field.value;
  const snapshot = () => ({
    value: field.value, start: field.selectionStart, end: field.selectionEnd,
    direction: field.selectionDirection, result: captureResult?.(),
  });
  function remember(state = snapshot()) {
    const last = undoStack.at(-1);
    if (!last || last.value !== state.value || last.start !== state.start || last.end !== state.end) {
      undoStack.push(state);
      if (undoStack.length > 100) undoStack.shift();
    }
    redoStack.length = 0;
  }
  const slots = () => Array.from(view.querySelectorAll("[data-math-slot]"));
  const start = (slot) => Number(slot.dataset.slotStart),
    end = (slot) => Number(slot.dataset.slotEnd);
  function containing() {
    return slots()
      .filter((s) => start(s) <= field.selectionStart && field.selectionEnd <= end(s))
      .sort((a, b) => end(a) - start(a) - (end(b) - start(b)) || (a.contains(b) ? 1 : -1));
  }
  // Only the natural expression pans. Keep the selected box in sight
  // when it is wider than the LCD, without scrolling the whole worksheet.
  let pendingPan = false, reviewing = false;
  function showEdges() {
    const width = view.clientWidth;
    const extra = width ? view.scrollWidth - width : 0;
    view.toggleAttribute("data-before", extra > 1 && view.scrollLeft > 1);
    view.toggleAttribute("data-after", extra > 1 && view.scrollLeft + 1 < extra);
    if (extra > 1) {
      if (view.tabIndex !== 0) view.tabIndex = 0;
    } else view.removeAttribute("tabindex");
    return extra > 1;
  }
  view.addEventListener("scroll", showEdges, { passive: true });
  if (typeof ResizeObserver === "function") new ResizeObserver(showEdges).observe(view);
  view.addEventListener("keydown", event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const step = view.clientWidth * .75;
    const next = { ArrowLeft: view.scrollLeft - step, ArrowRight: view.scrollLeft + step,
      Home: 0, End: view.scrollWidth }[event.key];
    if (typeof next !== "number") return;
    event.preventDefault();
    view.scrollLeft = next;
  });
  function revealCaret() {
    if (pendingPan || !view.isConnected) return;
    pendingPan = true;
    requestAnimationFrame(() => {
      pendingPan = false;
      if (!view.isConnected || !showEdges()) return;
      if (reviewing) {
        view.scrollLeft = 0;
        return;
      }
      const cursor = field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd;
      if (cursor === 0 || cursor === field.value.length) {
        view.scrollLeft = cursor === 0 ? 0 : view.scrollWidth;
        return;
      }
      const hits = Array.from(view.querySelectorAll("[data-math-start]"));
      const part = hits.reverse().find(n => Number(n.dataset.mathStart) <= cursor && Number(n.dataset.mathEnd) >= cursor);
      if (!part) return;
      const frame = view.getBoundingClientRect();
      const box = part.getBoundingClientRect();
      if (box.width > frame.width - 4) {
        const ratio = (cursor - Number(part.dataset.mathStart)) /
          Math.max(1, Number(part.dataset.mathEnd) - Number(part.dataset.mathStart));
        view.scrollLeft += box.left + box.width * ratio - frame.left - frame.width / 2;
      } else if (box.left < frame.left + 2 || box.right > frame.right - 2) {
        view.scrollLeft += (box.left + box.right - frame.left - frame.right) / 2;
      }
    });
  }
  function highlight() {
    revealCaret();
    const current = containing()[0];
    for (const s of slots()) s.classList.toggle("is-current", s === current);
    const names = { whole: "math.whole", numerator: "math.numerator", denominator: "math.denominator", exponent: "math.exponent",
      radicand: "math.radicand", base: "math.base", "log-base": "math.base",
      "root-index": "math.rootIndex", lower: "math.lower", upper: "math.upper" };
    if (current) field.setAttribute("aria-description", t(names[current.dataset.mathSlot] || "math.argument"));
    else field.removeAttribute("aria-description");
  }
  function select(a, b = a, direction) {
    field.focus({ preventScroll: true });
    field.setSelectionRange(a, b, direction);
    highlight();
  }
  function render(showAnswer = false) {
    reviewing = showAnswer;
    const parsed = normalizeExpressionNumbers(field.value);
    view.toggleAttribute("data-long", /[0-9]{28}/.test(parsed));
    if (!updating && expected !== field.value) {
      undoStack.length = 0;
      redoStack.length = 0;
    }
    expected = field.value;
    view.replaceChildren();
    view.setAttribute("aria-label", field.value);
    if (field.value) {
      const visual = el("span");
      visual.setAttribute("aria-hidden", "true");
      // Each digit and decimal separator maps to one UTF-16 code unit.
      // Parse localized numbers without moving the caret or changing the source.
      visual.append(textbookExpression(parsed, true));
      // Power on an empty line creates (□)^(□). Its base groups the
      // future operand, but typing or deleting acts on the box alone.
      for (const base of visual.querySelectorAll('[data-math-slot="base"]')) {
        if (field.value.slice(start(base), end(base)) !== "(□)") continue;
        base.dataset.slotStart = String(start(base) + 1);
        base.dataset.slotEnd = String(end(base) - 1);
      }
      view.append(visual, semanticExpression(parsed));
    }
    highlight();
  }
  function changed() {
    expected = field.value;
    updating = true;
    try {
      field.dispatchEvent(new Event("input", { bubbles: true }));
    } finally {
      updating = false;
    }
    highlight();
  }
  function undo(redo = false) {
    const from = redo ? redoStack : undoStack,
      to = redo ? undoStack : redoStack;
    if (!from.length) return false;
    const s = from.pop();
    to.push(snapshot());
    field.value = s.value;
    select(s.start, s.end, s.direction);
    changed();
    if (s.result) restoreResult?.(s.result);
    return true;
  }
  function preceding(at, minimum = 25) {
    const nodes = Array.from(view.querySelectorAll("[data-math-rank]"))
      .filter((n) => Number(n.dataset.mathEnd) === at && Number(n.dataset.mathRank) >= minimum)
      .sort((a, b) => Number(a.dataset.mathStart) - Number(b.dataset.mathStart));
    if (nodes.length) return Number(nodes[0].dataset.mathStart);
    const prefix = normalizeExpressionNumbers(field.value.slice(0, at));
    const match = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$|[A-Za-z_][A-Za-z_0-9]*$|[πθ]$/u.exec(prefix);
    return match?.index ?? at;
  }
  // While the whole-number box is empty, its minus belongs to the
  // complete number. A manually typed sum keeps its normal meaning.
  function signMixedNumber() {
    const a = field.selectionStart, b = field.selectionEnd;
    if (field.value.slice(a, b) !== "□") return false;
    const lane = containing()[0];
    if (lane?.dataset.mathSlot !== "whole") return false;
    const owner = lane.parentElement.closest("[data-math-rank]");
    if (!owner || (field.maxLength > 0 && field.value.length >= field.maxLength)) return false;
    remember();
    const at = Number(owner.dataset.mathStart);
    field.setRangeText("-", at, at);
    select(a + 1, b + 1);
    changed();
    return true;
  }
  const ownerOf = lane => lane.parentElement.closest("[data-math-rank]");
  function peersOf(lane, all = slots()) {
    return all.filter(s => s.dataset.slotGroup === lane.dataset.slotGroup)
      .sort((a, b) => Number(a.dataset.slotOrder) - Number(b.dataset.slotOrder));
  }
  // Horizontal movement puts the caret beside a value. Only an empty box
  // needs a selection for the next digit to replace it.
  function enterLane(lane, forward) {
    if (field.value.slice(start(lane), end(lane)) === "□") select(start(lane), end(lane));
    else select(forward ? start(lane) : end(lane));
  }
  function enterAt(at, forward, all) {
    const edge = forward ? "mathStart" : "mathEnd";
    // The first slot in document order identifies the outermost template.
    // Log and indexed roots have a different visual and source order.
    const seen = new Set();
    for (const lane of all) {
      const group = lane.dataset.slotGroup;
      if (seen.has(group)) continue;
      seen.add(group);
      if (Number(ownerOf(lane).dataset[edge]) !== at) continue;
      const target = peersOf(lane, all).at(forward ? 0 : -1);
      // A power and its base can start together. In (7/6)² the next
      // visible stop still belongs to the fraction inside that base.
      if (at === (forward ? start(target) : end(target))) continue;
      enterLane(target, forward);
      return true;
    }
    return false;
  }
  function insert(template, { erase = false, overwrite = false, replace = false, entry = null, beforeWrap } = {}) {
    let a = field.selectionStart,
      b = field.selectionEnd;
    if (!erase && !replace && template === "-" && signMixedNumber()) return true;
    let removingLane = false;
    if (erase) {
      const groups = containing(), lane = groups[0];
      if (lane && b === end(lane) && (a === start(lane) || (a === b && b - start(lane) === 1))) {
        a = start(lane);
        if (field.value.slice(a, b) !== "□") {
          template = "□";
        } else {
          const owner = ownerOf(lane);
          const peers = peersOf(lane);
          const whole = peers.find((s) => s.dataset.mathSlot === "whole");
          const left = whole ||
            peers.find((s) => s.dataset.mathSlot === "numerator" || s.dataset.mathSlot === "base");
          // An empty limit, argument or box must never erase its filled
          // siblings. Keep the established fraction and power shortcuts
          // only when every filled part survives unwrapping.
          const filled = peers.filter(s => field.value.slice(start(s), end(s)) !== "□");
          if (lane !== whole && filled.some(s => s !== left)) {
            const previous = filled.filter(s => peers.indexOf(s) < peers.indexOf(lane)).at(-1);
            enterLane(previous || filled[0], !previous);
            return true;
          }
          if (owner) {
            a = Number(owner.dataset.mathStart);
            b = Number(owner.dataset.mathEnd);
            template =
              left && left !== lane
                ? field.value.slice(start(left), end(left))
                : owner.closest("[data-math-slot]")
                  ? "□"
                  : "";
            if (lane === whole) {
              const [n, d] = peers.slice(1).map((s) => field.value.slice(start(s), end(s)));
              if (n !== "□" || d !== "□") template = "((" + n + ")/(" + d + "))";
            }
          }
        }
        removingLane = true;
      } else if (a === b && a > 0) {
        // Step into a completed template before editing its contents.
        // Never backspace through the hidden delimiters of a slot.
        if (field.value[a - 1] === ")" && enterAt(a, false, slots())) return true;
        if (groups.some(s => a === start(s) && a > Number(ownerOf(s).dataset.mathStart)))
          return move("left");
      }
    }
    if (replace) {
      a = 0;
      b = field.value.length;
    }
    if (erase && !removingLane && a === b) {
      if (a === 0) return false;
      a -= Array.from(field.value.slice(0, a)).at(-1).length;
    }
    const fraction = template === fractionTemplate,
      power = template === "^(□)" || template === "^2";
    // A bare power attaches to the last factor, not its sign or an
    // implied coefficient. An explicit selection still wraps as a unit.
    if (!erase && !replace && a === b && (fraction || power)) a = preceding(a, power ? 30 : 25);
    if (!erase && !replace && a === b && template === mixedTemplate) {
      const before = preceding(a);
      const part = normalizeExpressionNumbers(field.value.slice(before, a));
      if (/^[+-]?[0-9]+$/.test(part)) a = before + (/^[+-]/.test(part) ? 1 : 0);
    }
    // Preserve a selected whole number's leading sign, just as when
    // typing the sign before opening the template.
    if (!erase && !replace && template === mixedTemplate && a < b &&
        /^[+-][0-9]+$/.test(normalizeExpressionNumbers(field.value.slice(a, b)))) a++;
    let chosen = replace ? "" : field.value.slice(a, b);
    if (chosen === "□") chosen = "";
    if (entry === "register" && !replace)
      template = registerEntry(field.value, a, b, template);
    // Close trig explicitly unless wrapping a selected operand.
    let text = entry === "trig" && !chosen ? template.replace("□)", "") : template;
    if (power) {
      // Group multi-term bases and signed literals to keep power precedence exact.
      const group = chosen.startsWith("(") && chosen.endsWith(")") &&
        view.querySelector('[data-math-rank="100"][data-math-start="' + a + '"][data-math-end="' + b + '"]');
      const base = group || (chosen && /^(?:[\w.]+|π|θ|\([^()]*\))$/u.test(chosen))
        ? chosen : "(" + (chosen || "□") + ")";
      text = base + template;
    } else if (!erase && chosen && text.includes("□")) {
      text = text.replace("□", () => chosen);
    }
    if (!erase && a === b && overwrite && b < field.value.length)
      b += Array.from(field.value.slice(b))[0].length;
    if (field.maxLength > 0 && field.value.length - (b - a) + text.length > field.maxLength) {
      if (beforeWrap) select(beforeWrap.start, beforeWrap.end, beforeWrap.direction);
      return false;
    }
    remember(beforeWrap);
    field.setRangeText(text, a, b, "end");
    // Preserve the source order log(value,base) and root(value,index).
    const next = entry === "base" || entry === "index" ? text.lastIndexOf("□") : text.indexOf("□");
    if (next >= 0) select(a + next, a + next + 1);
    else select(a + text.length);
    changed();
    return true;
  }
  function move(direction) {
    if (!["left", "right", "up", "down"].includes(direction)) return false;
    const groups = containing(), all = slots();
    const forward = direction === "right", horizontal = forward || direction === "left";
    const at = field.selectionStart, collapsed = at === field.selectionEnd;
    if (horizontal && collapsed && enterAt(at, forward, all)) return true;
    for (const parent of groups) {
      const peers = peersOf(parent, all);
      if (horizontal) {
        if (collapsed && (forward ? at < end(parent) : at > start(parent))) {
          select(at + (forward ? 1 : -1));
          return true;
        }
        const target = peers[peers.indexOf(parent) + (forward ? 1 : -1)];
        if (target) {
          // A mixed number uses Right from its whole part to edit the
          // numerator, just as Down edits the denominator.
          if (parent.dataset.mathSlot === "whole") select(start(target), end(target));
          else enterLane(target, forward);
          return true;
        }
        // Leave exactly one template. For example, moving out of ^(2)
        // inside sqrt(3^(2)) stops before the radical's closing delimiter.
        // A fixed square has no delimiter, so it already shares that stop.
        const boundary = Number(ownerOf(parent).dataset[forward ? "mathEnd" : "mathStart"]);
        if (!collapsed || at !== boundary) {
          select(boundary);
          return true;
        }
      } else {
        const up = direction === "up",
          tiers = {
            numerator: 1,
            denominator: -1,
            base: 0,
            exponent: 1,
            argument: 0,
            "log-base": -1,
            "root-index": 1,
            at: -1,
            integrand: 0,
            summand: 0,
            lower: -1,
            upper: 1,
            radicand: 0,
          };
        const here = tiers[parent.dataset.mathSlot] ?? 0;
        const target = peers
          .filter((s) => (up ? tiers[s.dataset.mathSlot] > here : tiers[s.dataset.mathSlot] < here))
          .sort(
            (a, b) =>
              Math.abs(tiers[a.dataset.mathSlot] - here) - Math.abs(tiers[b.dataset.mathSlot] - here),
          )[0];
        if (target) {
          select(start(target), end(target));
          return true;
        }
      }
    }
    return false;
  }
  function pickLane(event) {
    const lane = event.target.closest?.("[data-math-slot]");
    if (!lane) return;
    event.preventDefault();
    select(start(lane), end(lane));
  }
  view.addEventListener("pointerdown", pickLane);
  view.addEventListener("click", pickLane);
  field.addEventListener("select", highlight);
  field.addEventListener("selectionchange", revealCaret);
  // A cancelled candidate must leave both Undo and Redo untouched.
  // Capture the caret before pre-edit but remember it only on commit.
  let beforeComposition = null;
  field.addEventListener("compositionstart", () => {
    beforeComposition = snapshot();
  });
  field.addEventListener("compositionend", () => {
    if (field.value === beforeComposition?.value) beforeComposition = null;
  });
  field.addEventListener("beforeinput", (event) => {
    if (event.defaultPrevented) return;
    if (event.cancelable && !event.isComposing && event.inputType === "insertText" &&
        event.data === "-" && signMixedNumber()) {
      event.preventDefault();
      return;
    }
    if (!event.inputType.startsWith("history")) {
      remember();
      expected = null;
    } else if (event.cancelable && undo(event.inputType === "historyRedo")) event.preventDefault();
  });
  // Native beforeinput fires before the value changes; accept that one transition
  // before the containing worksheet paints.
  field.addEventListener(
    "input",
    () => {
      if (beforeComposition) {
        remember(beforeComposition);
        beforeComposition = null;
        expected = field.value;
      } else if (expected === null) expected = field.value;
    },
    { capture: true },
  );
  field.addEventListener("keydown", (event) => {
    if (event.isComposing || event.altKey) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
      if (undo(key === "y" || event.shiftKey)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      key.startsWith("arrow") &&
      move(key.slice(5))
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  function wrapFollowing() {
    if (field.selectionStart !== field.selectionEnd) return;
    const at = field.selectionStart;
    const node = Array.from(view.querySelectorAll("[data-math-start]"))
      .filter(n => Number(n.dataset.mathStart) === at && Number(n.dataset.mathRank) >= 25)
      .sort((a, b) => Number(b.dataset.mathEnd) - Number(a.dataset.mathEnd))[0];
    // While a larger expression is incomplete, take a single literal,
    // including any scientific-notation exponent, or a single name.
    const atom = /^(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|π|θ)/u
      .exec(normalizeExpressionNumbers(field.value.slice(at)));
    const finish = node ? Number(node.dataset.mathEnd) : at + (atom?.[0].length || 0);
    if (finish === at) return;
    // The temporary selection only supplies an operand. Undo should
    // restore the user's caret before it, never a replacement selection.
    const before = snapshot();
    select(at, finish);
    return before;
  }
  return { render, insert, move, undo, wrapFollowing };
}

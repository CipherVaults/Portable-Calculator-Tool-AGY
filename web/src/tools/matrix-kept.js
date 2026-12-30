/* Matrix and vector edits displaced by opening a History answer.
 * Reject a full exchange before changing the queue or the live problem. */
import { el } from "../dom.js";
import { t } from "../i18n.js";
import { acceptsRectangle, operandSize, savedShape } from "./matrix-shape.js";

const keptLimit = 5, keptCharacters = 200000;
const besideProblem = new Set(["register", "operand", "list", "column", "example"]);
function problemFields(entry) {
  const values = Object.entries(entry.fields).filter(([key]) => !besideProblem.has(key)).sort();
  return values.map(([key, value]) => [key, value, /[.,٫٬]/.test(value) ? entry.numberLocales?.[key] : ""]);
}

export function matrixDraftKey({ op, size }) {
  return acceptsRectangle(op) || op === "rref" ? op : op + ":" + size;
}
export function matrixOperandNames(op) {
  if (["norm", "unit", "vScale"].includes(op)) return "u";
  if (["dot", "cross", "angle", "vAdd", "vSub"].includes(op)) return "uv";
  return ["add", "sub", "mul", "augment"].includes(op) ? "AB" : "A";
}

export function sameProblem(a, b) {
  if (a.op !== b.op || a.size !== b.size || JSON.stringify(problemFields(a)) !== JSON.stringify(problemFields(b))) return false;
  const av = a.matrixShapes?.views[a.op], bv = b.matrixShapes?.views[b.op];
  return (!av && !bv) || Boolean(av && bv && JSON.stringify(problemFields(av)) === JSON.stringify(problemFields(bv)));
}
export function isEmptyProblem(entry) {
  if (entry.matrixShapes?.views[entry.op]) return false;
  const initial = { scalar: "2", rowA: "1", rowB: "2", exponent: "2" };
  return !Object.entries(entry.fields).some(([key, value]) => /^[ABuv]\d|^rowText$/.test(key)
    ? value.trim() : Object.hasOwn(initial, key) && value.trim() && value !== initial[key]);
}

export function withinKeptLimits(list) {
  if (!Array.isArray(list) || list.length > keptLimit) return false;
  try { return JSON.stringify(list).length <= keptCharacters; }
  catch { return false; }
}

// History puts the most recent edit first. The button puts it last so
// successive presses reach every draft, even when all five places are used.
export function nextKeptProblems(list, entries, taking = null, last = false) {
  let next = taking ? list.filter(item => item !== taking) : list.slice();
  for (const entry of entries) {
    if (!entry || isEmptyProblem(entry) || (taking && sameProblem(entry, taking))) continue;
    next = next.filter(item => !sameProblem(item, entry));
    if (last) next.push(entry);
    else next.unshift(entry);
  }
  return withinKeptLimits(next) ? next : null;
}

export function problemSize({ op, size, fields }) {
  if (op === "rref") return fields.rows + " × " + fields.cols;
  if (Object.hasOwn(fields, "u00")) return size + "D";
  if (!acceptsRectangle(op)) return size + " × " + size;
  const shape = savedShape(op, { size, fields });
  return (Object.hasOwn(shape, "colsB") ? ["A", "B"] : ["A"]).map(name => operandSize(op, name, shape).join(" × ")).join(", ");
}

export function mountKeptProblems({ label, open, discard }) {
  let kept = [], dirty = false, confirming = false;
  const text = key => el("span", { text: t(key), dataset: { i18n: key } });
  const control = (id, key) => el("button", { type: "button", id: "sci-matrix-" + id }, [text(key)]);
  const button = control("kept", "note.keepEditing");
  const name = el("bdi", { attrs: { dir: "ltr" } });
  button.append(" · ", name);
  const remove = control("drop", "sci.dropDraft");
  const yes = control("drop-yes", "note.discard");
  const no = control("drop-no", "note.cancel");
  const question = text("sci.dropDraftAsk");
  question.id = "sci-matrix-drop-question";
  for (const choice of [yes, no]) choice.setAttribute("aria-describedby", question.id);
  const notice = el("div", { id: "sci-matrix-full", attrs: { role: "alert", tabindex: "-1" } });
  const root = el("div", { className: "matrix-waiting" }, [notice, button, remove, question, no, yes]);
  const draw = () => {
    root.hidden = !kept.length && !notice.textContent;
    button.hidden = confirming || !kept.length;
    remove.hidden = confirming || !dirty;
    question.hidden = no.hidden = yes.hidden = !confirming;
    if (!button.hidden) {
      const first = kept[0];
      name.textContent = label(first.op) + " " + problemSize(first) + (kept.length > 1 ? " · " + kept.length : "");
    }
    if (notice.textContent) notice.textContent = t("sci.draftsFull");
  };
  const reset = () => {
    confirming = false;
    notice.replaceChildren();
    draw();
  };
  button.addEventListener("click", () => { if (kept.length) open(kept[0]); });
  remove.addEventListener("click", () => {
    if (!dirty) return;
    confirming = true;
    draw();
    no.focus();
  });
  const cancel = () => { reset(); remove.focus(); };
  no.addEventListener("click", cancel);
  yes.addEventListener("click", () => {
    if (!confirming || !dirty) return;
    reset();
    discard();
  });
  // Let the calculator's own arrows and EXE reach these controls too.
  // BACK cancels the confirmation before it can leave the current app.
  function move(key, focus) {
    if (confirming && key === "back") {
      cancel();
      return true;
    }
    const active = document.activeElement;
    if (root.hidden || !root.contains(active)) return false;
    const choices = [button, remove, no, yes].filter(item => !item.hidden);
    if (key === "ok" || key === "exe") {
      if (choices.includes(active)) active.click();
      else focus(choices[0]);
      return true;
    }
    const direction = { up: -1, left: -1, down: 1, right: 1 }[key];
    if (!direction) return false;
    const next = choices.indexOf(active) + direction;
    if (!confirming && next === choices.length) return false;
    focus(choices[Math.max(0, Math.min(next, choices.length - 1))]);
    return true;
  }
  draw();
  return {
    root, draw, move,
    update(active) { dirty = active; reset(); },
    hasWaiting: () => kept.length > 0,
    find: op => kept.find(entry => entry.op === op),
    exchange(entries, taking, last = false) {
      const proposed = nextKeptProblems(kept, entries, taking, last);
      if (!proposed) {
        confirming = false;
        notice.textContent = t("sci.draftsFull");
        draw();
        notice.focus();
        return false;
      }
      kept = proposed;
      reset();
      return true;
    },
    take(entry) {
      kept = kept.filter(item => !sameProblem(item, entry));
      reset();
    },
    capture: () => structuredClone(kept),
    restore(saved) {
      kept = structuredClone(saved ?? []);
      dirty = false;
      reset();
    },
  };
}

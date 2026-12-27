/* Matrix and vector problems that were typed but not calculated, when an older
 * answer is opened over them. They wait under one button. Nothing is asked. */
import { el } from "../dom.js";
import { t } from "../i18n.js";
import { acceptsRectangle, operandSize, savedShape } from "./matrix-shape.js";

const keptLimit = 5, keptBytes = 200000;
// Register controls and the example mark are not part of the problem.
const besideProblem = new Set(["register", "operand", "list", "column", "example"]);
const problemFields = entry => Object.entries(entry.fields).filter(([key]) => !besideProblem.has(key));
const isRecord = v => v !== null && typeof v === "object" && !Array.isArray(v);

export const sameProblem = (a, b) => a.op === b.op && a.size === b.size &&
  JSON.stringify(problemFields(a).sort()) === JSON.stringify(problemFields(b).sort());
export const isEmptyProblem = entry =>
  !problemFields(entry).some(([key, value]) => /^[ABuv]\d|^rowText$/.test(key) && value.trim());

// What a saved session may bring back. Anything else is left out.
export function keptProblems(saved, operations) {
  let room = keptBytes;
  return (Array.isArray(saved) ? saved : []).filter(entry => isRecord(entry) && operations.includes(entry.op) &&
    /^(?:[1-9]|1[0-6])?$/.test(entry.size) && isRecord(entry.fields) && Object.keys(entry.fields).length <= 530 &&
    Object.values(entry.fields).every(value => typeof value === "string") &&
    (entry.numberLocales === undefined || isRecord(entry.numberLocales)) &&
    (room -= JSON.stringify(entry).length) >= 0).slice(0, keptLimit)
    .map(({ op, size, fields, numberLocales = {} }) => ({ op, size, fields, numberLocales }));
}

export function problemSize({ op, size, fields }) {
  if (op === "rref") return fields.rows + " × " + fields.cols;
  if (Object.hasOwn(fields, "u00")) return size + "D";
  if (!acceptsRectangle(op)) return size + " × " + size;
  const shape = savedShape(op, { size, fields });
  return (Object.hasOwn(shape, "colsB") ? ["A", "B"] : ["A"]).map(name => operandSize(op, name, shape).join(" × ")).join(", ");
}

/* label names an operation, and open puts a problem back on the screen. */
export function mountKeptProblems({ operations, label, open }) {
  let kept = [];
  const name = el("bdi");
  const button = el("button", { type: "button", id: "sci-matrix-kept", attrs: { hidden: "", dir: "auto" } }, [
    el("span", { text: t("note.keepEditing"), dataset: { i18n: "note.keepEditing" } }), " · ", name]);
  const draw = () => {
    button.hidden = !kept.length;
    name.textContent = kept.length ? label(kept[0].op) + " " + problemSize(kept[0]) : "";
  };
  const without = entry => kept.filter(other => !sameProblem(other, entry));
  button.addEventListener("click", () => {
    const [next, ...rest] = kept;
    kept = rest;
    open(next);
    draw();
  });
  return {
    button, draw,
    // From History the newest waits first. From the button it goes last, so
    // that pressing again reaches every one.
    keep(entry, last = false) {
      if (isEmptyProblem(entry)) return;
      kept = (last ? [...without(entry), entry] : [entry, ...without(entry)]).slice(0, keptLimit);
      draw();
    },
    // The problem is on the screen again or has its answer. Tells if it waited.
    take(entry) {
      const before = kept.length;
      kept = without(entry);
      draw();
      return kept.length < before;
    },
    capture: () => keptProblems(kept, operations),
    restore(saved) { kept = keptProblems(saved, operations); draw(); },
  };
}

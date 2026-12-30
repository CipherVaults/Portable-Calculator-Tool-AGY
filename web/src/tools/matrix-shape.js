/* Which sizes a matrix operation accepts, and the row and column menus that
 * choose them. The rules above the menus know nothing about the page, so a
 * changed screen can use them alone. Nothing here calculates a result. */
import { el } from "../dom.js";
import { t } from "../i18n.js";

// The engine, the registers and saved sessions share this limit.
export const matrixSide = 16;

const matrixAlone = new Set(["transpose", "scale", "abs", "rowSwap", "rowScale", "rowAdd"]);
// How the size of B follows from A: the same, the inner side, or its rows.
const matrixPairs = { add: "same", sub: "same", mul: "inner", augment: "rows" };
const isMatrixSide = n => Number.isInteger(n) && n >= 1 && n <= matrixSide;
const matrixSizeText = ([rows, cols]) => rows + " × " + cols;

// det, inverse, powers, identity and eigenvalues need a square. RREF has its
// own editor. Neither is listed, so both keep the screen they had.
export const acceptsRectangle = op => matrixAlone.has(op) || Object.hasOwn(matrixPairs, op);

// A shape is { rows, cols } of A, with colsB where B has columns of its own.
export function operandSize(op, operand, shape) {
  if (operand === "A" || matrixPairs[op] === "same") return [shape.rows, shape.cols];
  return [matrixPairs[op] === "inner" ? shape.cols : shape.rows, shape.colsB];
}

export function resultSize(op, { rows, cols, colsB }) {
  if (op === "transpose") return [cols, rows];
  if (op === "mul") return [rows, colsB];
  return [rows, op === "augment" ? cols + colsB : cols];
}

export function validShape(op, shape) {
  const own = ["inner", "rows"].includes(matrixPairs[op]);
  return acceptsRectangle(op) && isMatrixSide(shape?.rows) && isMatrixSide(shape.cols) &&
    (!own || isMatrixSide(shape.colsB)) && resultSize(op, shape).every(isMatrixSide);
}

// The first shape for an operation, given the size A had before. For a square
// both grids are that square, except where [A | B] would pass 16 columns.
export function startShape(op, [rows, cols]) {
  if (matrixPairs[op] === "inner") return { rows, cols, colsB: rows };
  if (matrixPairs[op] !== "rows") return { rows, cols };
  const left = Math.min(cols, matrixSide - 1);
  return { rows, cols: left, colsB: Math.min(left, matrixSide - left) };
}

const savedSide = text => typeof text === "string" && /^(?:[1-9]|1[0-6])$/.test(text) ? Number(text) : 0;
function savedExtent(fields, name) {
  let rows = 0, cols = 0;
  for (const key of Object.keys(fields)) {
    const at = /^([AB])(?:(\d)(\d)|(\d\d?)_(\d\d?))$/.exec(key);
    if (at?.[1] !== name) continue;
    rows = Math.max(rows, Math.min(matrixSide, 1 + Number(at[2] ?? at[4])));
    cols = Math.max(cols, Math.min(matrixSide, 1 + Number(at[3] ?? at[5])));
  }
  return [rows, cols];
}

// Sessions and History from before this module hold only a square size. A size
// that is damaged follows the cells. Every saved cell is shown, even for an old
// [A | B] of more than 16 columns, which the engine refuses as it always did.
export function savedShape(op, saved) {
  const fields = saved?.fields ?? {}, side = savedSide(saved?.size) || 2;
  const own = ["inner", "rows"].includes(matrixPairs[op]);
  const earlier = !["rows", "cols", "colsB"].some(key => Object.hasOwn(fields, key));
  const [rows, cols] = savedExtent(fields, "A"), colsB = savedExtent(fields, "B")[1];
  const pick = (key, found) => earlier && savedSide(saved?.size) ? side : savedSide(fields[key]) || found || side;
  return { rows: pick("rows", rows), cols: pick("cols", cols), ...(own ? { colsB: pick("colsB", colsB) } : {}) };
}

// The shape once a matrix of this size fills one operand. The other operand
// follows. The result can break a limit, so check it with validShape.
export function shapeAround(op, operand, [rows, cols], shape) {
  if (operand === "A") return { ...shape, rows, cols };
  if (matrixPairs[op] === "same") return { rows, cols };
  return matrixPairs[op] === "inner" ? { rows: shape.rows, cols: rows, colsB: cols }
    : { rows, cols: shape.cols, colsB: cols };
}

// The size that the other operand still allows, with n for a free side.
export function neededSize(op, operand, shape) {
  const [rows, cols] = operandSize(op, operand, shape);
  if (matrixPairs[op] === "same") return matrixSizeText([rows, cols]);
  return matrixPairs[op] === "inner" && operand === "A" ? matrixSizeText(["n", cols]) : matrixSizeText([rows, "n"]);
}

// Cells that a smaller size hides, by form and operation. They come back when
// the grid grows again. A History answer replaces only its own grid.
const hiddenCells = new WeakMap();
export function forgetHiddenCells(size, op) {
  if (!op) hiddenCells.delete(size);
  else for (const name of ["A", "B"]) hiddenCells.get(size)?.delete(op + name);
}

// Returning from a different square must preserve a cropped draft even
// when its visible rows and columns now happen to be equal.
export function hasHiddenCells(size, op) {
  return ["A", "B"].some(name => hiddenCells.get(size)?.get(op + name)?.size);
}

// The visible form and operandDrafts already hold the active cells and the
// other grids. Save only the operation's dimensions, parameters and cells
// outside its current rectangle. None of these are History or Mat Ans.
export function captureMatrixShapes(size, drafts, active, square) {
  const views = {};
  for (const [op, draft] of new Map([...drafts, [active.op, active]])) {
    if (!acceptsRectangle(op)) continue;
    const fields = {}, numberLocales = {};
    const source = draft.fields;
    const unequal = source.rows !== source.cols || (source.colsB && source.colsB !== source.rows);
    for (const name of ["A", "B"]) {
      for (const [key, [value, locale]] of hiddenCells.get(size)?.get(op + name) ?? []) {
        if (!value || Object.hasOwn(source, key)) continue;
        fields[key] = value;
        if (locale) numberLocales[key] = locale;
      }
    }
    // A fully visible square follows the square selector. Keep per-operation
    // controls for a resized grid without freezing an untouched starter grid.
    const controls = Object.entries({ scalar: "2", rowA: "1", rowB: "2" })
      .some(([key, value]) => source[key] !== undefined && source[key] !== value);
    if (!Object.keys(fields).length && (op === active.op || (!unequal && !controls))) continue;
    for (const key of ["rows", "cols", "colsB", "scalar", "rowA", "rowB"]) {
      if (source[key] === undefined) continue;
      fields[key] = source[key];
      if (draft.numberLocales[key]) numberLocales[key] = draft.numberLocales[key];
    }
    views[op] = { fields, numberLocales };
  }
  return Object.keys(views).length || (!active.size && square !== "2") ? { square, views } : null;
}

export function restoreMatrixShapes(size, drafts, { square, views }, keepOthers = false) {
  const hidden = (keepOthers && hiddenCells.get(size)) || new Map();
  for (const [op, view] of Object.entries(views)) {
    const fields = {}, numberLocales = {};
    for (const [key, text] of Object.entries(view.fields)) {
      const locale = view.numberLocales[key];
      if (/^[AB]\d/.test(key)) {
        const name = op + key[0];
        if (!hidden.has(name)) hidden.set(name, new Map());
        hidden.get(name).set(key, [text, locale]);
      } else {
        fields[key] = text;
        if (locale) numberLocales[key] = locale;
      }
    }
    drafts.set(op, { fields, numberLocales });
  }
  hiddenCells.set(size, hidden);
  return square;
}

/* Draw the menus and grids of one operation. grid, cellKey, inputs and locales
 * belong to the form, which reads, saves and restores the cells as before. */
export function mountMatrixShape({ op, start, size, fields, inputs, locales, grid, cellKey, changed, refreshLocale, bindGrid }) {
  const operands = Object.hasOwn(matrixPairs, op) ? ["A", "B"] : ["A"];
  let shape = start;
  const hidden = name => {
    if (!hiddenCells.has(size)) hiddenCells.set(size, new Map());
    const forms = hiddenCells.get(size), key = op + name;
    if (!forms.has(key)) forms.set(key, new Map());
    return forms.get(key);
  };
  const menu = (key, label, operand) => {
    const select = el("select", { id: "sci-matrix-" + key }, Array.from({ length: matrixSide },
      (_, i) => el("option", { value: i + 1, text: i + 1 })));
    inputs.set(key, select);
    const name = el("span", { text: t(label), dataset: { i18n: label } });
    select.addEventListener("change", () => {
      resize({ ...shape, [key]: Number(select.value) });
    });
    return el("label", {}, [operand ? el("span", {}, [el("bdi", { text: operand }), " · ", name]) : name, select]);
  };
  const separate = Object.hasOwn(startShape(op, [1, 1]), "colsB");
  // Rows can always change. Columns stop where [A | B] would pass 16.
  const offered = (key, side) => key === "rows" || matrixPairs[op] !== "rows" || side < shape[key] ||
    side + shape[key === "cols" ? "colsB" : "cols"] <= matrixSide;
  const body = el("div");
  const menus = el("div", { className: "matrix-shape" }, [
    menu("rows", "sci.rows", separate && "A"), menu("cols", "sci.cols", separate && "A"),
    ...(separate ? [menu("colsB", "sci.cols", "B")] : []),
  ]);
  const root = el("div", { className: "matrix-entry matrix-operands" }, [menus, body]);
  fields.append(root);
  // The square menu stays as a shortcut and shows any other size as text.
  const other = el("option", { value: "", attrs: { disabled: "", hidden: "" } });
  size.prepend(other);

  function cells(name) {
    const [rows, cols] = operandSize(op, name, shape);
    return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => inputs.get(cellKey(name, r, c))));
  }
  // Keep only the cells outside the current grid. A restored grid and a
  // newly revealed cell both start blank unless the user supplied a value.
  function draw(next, fresh = false, initial = false) {
    if (!fresh) for (const name of operands) {
      cells(name).forEach((row, r) => row.forEach((cell, c) => {
        const key = cellKey(name, r, c);
        if (cell.value) hidden(name).set(key, [cell.value, locales.get(cell)]);
        else hidden(name).delete(key);
      }));
    }
    for (const key of [...inputs.keys()]) if (/^[AB]\d/.test(key)) inputs.delete(key);
    shape = next;
    body.replaceChildren();
    for (const name of operands) {
      const [rows, cols] = operandSize(op, name, shape);
      const old = hidden(name);
      const values = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) =>
        fresh ? "" : old.get(cellKey(name, r, c))?.[0] ?? ""));
      grid(name, rows, cols, values, body);
      body.lastElementChild.querySelector("legend").textContent = name + " · " + matrixSizeText([rows, cols]);
      if (!fresh) for (const [key, [, locale]] of old) {
        if (!inputs.has(key)) continue;
        if (locale) locales.set(inputs.get(key), locale);
        old.delete(key);
      }
    }
    sync();
    if (!initial) bindGrid();
  }
  function resize(next) {
    draw(next);
    refreshLocale();
    changed();
    // The next key belongs to the first empty cell, not to the first number.
    // Tell the keypad without a real focus, which could open a phone keyboard.
    operands.flatMap(name => cells(name).flat()).find(cell => !cell.value)
      ?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  }
  function sync() {
    for (const [key, side] of Object.entries(shape)) {
      const select = inputs.get(key);
      select.value = String(side);
      for (const option of select.options)
        option.disabled = !offered(key, Number(option.value));
    }
    for (const option of size.options)
      if (option !== other) {
        const side = Number(option.value);
        const candidate = startShape(op, [side, side]);
        option.disabled = candidate.cols !== side || (candidate.colsB ?? side) !== side;
      }
    const square = operands.every(name => operandSize(op, name, shape).every(side => side === shape.rows));
    other.textContent = square ? "" : operands.map(name => matrixSizeText(operandSize(op, name, shape))).join(", ");
    size.value = square ? String(shape.rows) : "";
  }
  body.addEventListener("input", event => {
    // Show the cell that took the key. Only the grid and the LCD scroll.
    for (const box of [event.target.closest(".sci-matrix-input"), event.target.closest(".lcd-content")]) {
      if (!box) continue;
      const at = event.target.getBoundingClientRect(), frame = box.getBoundingClientRect();
      box.scrollLeft += Math.min(0, at.left - frame.left) || Math.max(0, at.right - frame.right);
      box.scrollTop += Math.min(0, at.top - frame.top) || Math.max(0, at.bottom - frame.bottom);
    }
  });
  draw(start, true, true);

  return {
    size: name => operandSize(op, name, shape),
    hasHidden: () => hasHiddenCells(size, op),
    loadExample() {
      for (const name of operands) cells(name).forEach((row, r) => row.forEach((cell, c) => {
        cell.value = r === c ? "1" : "0";
      }));
    },
    // Nothing is stored or calculated from a grid with a gap.
    filled(name) {
      if (cells(name).flat().some(cell => !cell.value.trim())) throw Error(t("sci.rowError"));
      return operandSize(op, name, shape);
    },
    square: side => resize(startShape(op, [side, side])),
    // Make room for a register, or refuse before anything has changed.
    place(name, register, rows, cols) {
      const free = operands.filter(other => other !== name && cells(other).flat().every(cell => !cell.value));
      const plain = text => "\u2066" + text + "\u2069"; // keep names and sizes left to right
      let next = shapeAround(op, name, [rows, cols], shape);
      if (!validShape(op, next) && free.length) {
        const room = matrixSide - cols;
        next = name === "A" ? { ...next, colsB: room } : { ...next, cols: room };
      }
      if (!validShape(op, next)) throw Error(t("sci.registerWide", { register: plain(register) }));
      for (const other of operands) {
        if (other === name || free.includes(other)) continue;
        const [height, width] = operandSize(op, other, next);
        if (cells(other).some((row, r) => row.some((cell, c) => (r >= height || c >= width) && cell.value)))
          throw Error(t("sci.registerShape", { register: plain(register), size: plain(matrixSizeText([rows, cols])),
            grid: plain(name), needed: plain(neededSize(op, name, shape)) }));
      }
      // A recall may enlarge the other grid too. Its new cells start empty, so that
      // a number hidden earlier can never reach the answer unseen.
      for (const each of operands) hidden(each).clear();
      draw(next);
      hidden(name).clear();
    },
    restore(saved) {
      draw(savedShape(op, saved), true);
    },
    // Name the sizes in History only where the title would hide them.
    caption() {
      const sizes = operands.map(name => matrixSizeText(operandSize(op, name, shape)));
      return size.value ? "" : " · " + (matrixPairs[op] === "same" ? sizes[0] : operands.map((name, i) => name + " " + sizes[i]).join(" · "));
    },
    remove() { other.remove(); },
  };
}

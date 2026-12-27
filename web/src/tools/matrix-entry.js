/* RREF accepts a rectangle. Keep dimensions and values explicit when editing,
 * pasting or replaying an earlier version's single-line input. */
import { textbookMatrix, textbookMixed } from "./textbook.js";
import { el } from "../dom.js";
import { t, localizeDigits, normalizeAsciiDigits } from "../i18n.js";
import { formatLocaleScalarInput } from "../locale-number.js";

const matrixEntryLimit = 16;

// The engine returns vector components as a flat array and matrices by rows.
// A complex determinant is also a pair, so only calc.vector can turn a flat
// result into a row. Explicit register edits never pass through this function.
export function matrixAnswerBank(bank, operation, value) {
  if (!Array.isArray(value) || !value.length) return bank;
  const rows = operation === "calc.vector" ? [value] : value;
  if (!Array.isArray(rows[0])) return bank;
  const next = { ...bank, mat: { ...bank.mat, Ans: structuredClone(rows) } };
  if (rows.length === 1 || rows[0].length === 1) {
    // Flatten only the row dimension. A complex component remains one cell.
    const vector = rows.length === 1 ? rows[0] : rows.map(row => row[0]);
    next.vct = { ...bank.vct, Ans: structuredClone(vector) };
  }
  return next;
}

const initialMatrix = [["1", "2", "5"], ["2", "5", "12"]];

function matrixEntryRows(raw, syntax) {
  if (!raw || raw.length > 4096) throw Error(t("sci.rowError"));
  // Unversioned history always meant decimal points and comma/space columns,
  // including in comma-decimal locales. Only that reader coalesces commas.
  const legacy = syntax === "legacy";
  const source = legacy ? normalizeAsciiDigits(raw).trim() : raw
    .replace(/[０-９．，＋－Ｅｅ；ｉ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replaceAll("؛", ";").replaceAll("−", "-").replaceAll("،", ",")
    .replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const lines = legacy ? source.split(";") : source.split(/[;\n]/);
  if (lines.length > matrixEntryLimit) throw Error(t("sci.rowError"));
  const rows = lines.map(line => {
    const row = line.replace(/^ +| +$/g, "");
    if (legacy) return row.trim().split(/[\s,،]+/);
    if (syntax === "csv") return row.split(",").map(v => v.replace(/^ +| +$/g, ""));
    // Empty spreadsheet cells must not close up, even at a row boundary.
    const values = row.includes("\t") ? row.split("\t").map(v => v.replace(/^ +| +$/g, "")) : row.split(/ +/);
    if (syntax === "comma") {
      if (row.includes(".")) throw Error(t("sci.rowError"));
      return values.map(value => value.replaceAll(",", "."));
    }
    if (syntax !== "point" || row.includes(",")) throw Error(t("sci.rowError"));
    return values;
  });
  if (rows.some(row => row.length !== rows[0].length || row.length > matrixEntryLimit ||
      row.some(v => !v || v.length > 256 || (!legacy && /[\s٬]/.test(v))))) throw Error(t("sci.rowError"));
  return rows;
}

export function mountMatrixEntry({ fields, inputs, locales, grid, cellKey, refreshLocale, changed, validate, go }) {
  const root = el("div", { className: "matrix-entry" });
  const button = (name, label) => el("button", {
    type: "button", id: "sci-matrix-" + name, text: t(label), dataset: { i18n: label },
  });
  const sizeControl = (name, label) => {
    const select = el("select", { id: "sci-matrix-" + name }, Array.from({ length: matrixEntryLimit },
      (_, i) => el("option", { value: i + 1, text: i + 1 })));
    inputs.set(name, select);
    return el("label", {}, [el("span", { text: t(label), dataset: { i18n: label } }), select]);
  };
  const paste = button("paste", "sci.pasteRows");
  const dimensions = el("div", { className: "matrix-shape" }, [
    sizeControl("rows", "sci.rows"), sizeControl("cols", "sci.cols"), paste,
  ]);
  const rows = inputs.get("rows"), cols = inputs.get("cols");
  const body = el("div");
  const syntax = el("select", { id: "sci-matrix-rowSyntax", attrs: { dir: "ltr" } }, [
    el("option", { value: "point", text: "1.5  2   ↵   3  4" }),
    el("option", { value: "comma", text: "1,5  2   ↵   3  4" }),
    el("option", { value: "csv", text: "1.5,2   ↵   3,4" }),
  ]);
  const area = el("textarea", {
    id: "sci-matrix-rowText", className: "num-ltr",
    attrs: { dir: "ltr", rows: 2, spellcheck: "false", maxlength: 4096, "aria-labelledby": "sci-matrix-instructions" },
  });
  const review = el("div", { className: "matrix-size", attrs: { role: "status", dir: "auto" } });
  const apply = button("apply", "sci.applyRows"), cancel = button("cancel", "note.cancel");
  const editor = el("div", { className: "matrix-paste" }, [
    el("label", { className: "sci-field" }, [el("span", { text: t("sci.rowFormat"), dataset: { i18n: "sci.rowFormat" } }), syntax]),
    el("div", { id: "sci-matrix-instructions", text: t("sci.rowHint"), dataset: { i18n: "sci.rowHint" } }),
    area, el("div", { className: "matrix-shape" }, [review, apply, cancel]),
  ]);
  root.append(dimensions, body, editor);
  fields.append(root);

  function draw(height, width, values) {
    const previous = new Map();
    for (const [key, input] of inputs) {
      if (!/^A\d/.test(key)) continue;
      previous.set(key, input);
      inputs.delete(key);
    }
    rows.value = String(height);
    cols.value = String(width);
    body.replaceChildren();
    grid("A", height, width, values ?? Array.from({ length: height }, (_, r) =>
      Array.from({ length: width }, (_, c) => previous.get(cellKey("A", r, c))?.value ?? "")), body);
    for (const [key, input] of inputs) {
      if (!/^A\d/.test(key)) continue;
      if (values) locales.set(input, "en");
      else if (locales.has(previous.get(key))) locales.set(input, locales.get(previous.get(key)));
    }
  }
  function parsed() {
    const values = matrixEntryRows(area.value, syntax.value);
    for (const row of values) for (const cell of row) validate(cell);
    return values;
  }
  function feedback() {
    if (editor.hidden) return;
    try {
      const v = parsed();
      review.textContent = "A · " + v.length + " × " + v[0].length;
      area.removeAttribute("aria-invalid");
    } catch {
      review.textContent = area.value ? t("sci.rowError") : "";
      area.setAttribute("aria-invalid", "true");
    }
  }
  function editing(open, text = "", format) {
    editor.hidden = area.disabled = !open;
    dimensions.hidden = body.hidden = go.hidden = open;
    for (const input of body.querySelectorAll("input")) input.disabled = open;
    if (open) {
      inputs.set("rowText", area);
      inputs.set("rowSyntax", syntax);
      area.value = text;
      syntax.value = format ?? (formatLocaleScalarInput("1.5").includes(",") ? "comma" : "point");
      feedback();
    } else {
      inputs.delete("rowText");
      inputs.delete("rowSyntax");
      area.value = "";
    }
  }
  function load(values) {
    draw(values.length, values[0].length, values);
    editing(false);
    refreshLocale();
  }
  function applyRows() {
    if (editor.hidden) return false;
    let values;
    try { values = parsed(); }
    catch {
      feedback();
      area.focus();
      return true;
    }
    load(values);
    changed();
    inputs.get("A00").focus();
    return true;
  }

  for (const select of [rows, cols]) select.addEventListener("change", () => {
    draw(Number(rows.value), Number(cols.value));
    refreshLocale();
    changed();
  });
  paste.addEventListener("click", () => {
    editing(true);
    changed();
    area.focus();
  });
  apply.addEventListener("click", applyRows);
  cancel.addEventListener("click", () => {
    editing(false);
    changed();
    paste.focus();
  });
  area.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text/plain")?.replace(/\r\n?/g, "\n");
    if (text && text.length + area.value.length - (area.selectionEnd - area.selectionStart) > area.maxLength) {
      event.preventDefault();
      review.textContent = t("sci.rowError") + " (4096)";
    }
  });
  load(initialMatrix);

  return {
    load, feedback, applyRows,
    close: () => editing(false),
    size() {
      if (!editor.hidden || !rows.value || !cols.value) throw Error(t("sci.rowError"));
      return [Number(rows.value), Number(cols.value)];
    },
    restore(data) {
      if (typeof data?.matrix === "string") {
        try {
          const values = matrixEntryRows(data.matrix, "legacy");
          for (const row of values) for (const cell of row) validate(cell);
          load(values);
        } catch {
          draw(1, 1);
          editing(true, data.matrix, "csv");
        }
        return;
      }
      const bound = n => /^(?:[1-9]|1[0-6])$/.test(n) ? Number(n) : 1;
      const r = bound(data?.rows), c = bound(data?.cols);
      draw(r, c, Array.from({ length: r }, () => Array(c).fill("")));
      editing(typeof data?.rowText === "string", data?.rowText, data?.rowSyntax);
    },
  };
}

// A proof applies to the Decimal34 cells received by the engine. A rounded
// quotient, root or constant typed in a box may represent a different number.
// Only plain numeric literals known to reach the engine unchanged qualify.
export function inverseFractions(result, args, literal) {
  const { exact, value } = result;
  const n = args.a?.length;
  if (args.action !== "inverse" || result.method !== "gauss_jordan_inverse" || !n ||
      !Array.isArray(exact) || exact.length !== n ||
      !Array.isArray(value) || value.length !== n) return null;
  let fraction = false, compact = true, decimal = false;
  for (let r = 0; r < n; r++) {
    if (![exact[r], value[r], args.a[r]].every(row => Array.isArray(row) && row.length === n)) return null;
    for (let c = 0; c < n; c++) {
      const input = args.a[r][c], cell = exact[r][c];
      // Match signed, locale-normalized text byte for byte. A plain literal
      // with at most 34 significant digits fits Decimal34 without rounding.
      if (typeof input !== "string" || !/^-?\d+(?:\.\d+)?$/.test(input) ||
          input.replace(/[-.]/g, "").replace(/^0+|0+$/g, "").length > 34 || literal(r, c) !== input ||
          typeof cell !== "string" || !/^-?\d+(?:\/[1-9]\d*)?$/.test(cell)) return null;
      if (input.includes(".")) decimal = true;
      if (cell.includes("/")) fraction = true;
      if ((textbookMixed(cell) ?? cell).replace(/^-/, "").length > 10) compact = false;
    }
  }
  return fraction ? { rows: exact, compact, decimal } : null;
}

export function inverseDisplay(proof, requested, settings, preference) {
  if (!proof || (proof.decimal && (!requested || requested === "decimal"))) return null;
  const automatic = proof.compact && settings.numberFormat === "NORM";
  const format = requested ?? (automatic ? settings.resultFormat : "decimal");
  const mixed = format === "mixed" || (format === "exact" && preference === "mixed");
  const rows = mixed ? proof.rows.map(row => row.map(cell => textbookMixed(cell) ?? cell)) : proof.rows;
  return { rows, primary: ["exact", "mixed", "improper"].includes(format) };
}

// The LCD, History and CSV share the same ordered values. The API identifies
// columns from zero, while the keypad labels and matrix positions start at one.
export function matrixAnswer(answer, result, diagnostics, inverse) {
  const facts = [];
  if (Number.isInteger(result.rank) && Array.isArray(result.pivots)) {
    const pivots = result.pivots.map(column => column + 1).join(" · ") || "—";
    facts.push([t("sci.rank"), String(result.rank)], [t("sci.pivotCols"), pivots]);
  }
  const text = [answer.text, ...facts.map(([name, value]) => name + " = " + value)];
  const details = (name, nodes, className) => el("details", { className }, [
    el("summary", { text: name }), ...nodes,
  ]);
  const scroll = child => el("div", { className: "matrix-scroll" }, [child]);
  const children = [scroll(answer.node)];
  if (facts.length) children.push(el("div", { className: "matrix-facts" }, facts.map(([name, value]) =>
    el("span", {}, [name + " = ", el("bdi", { text: localizeDigits(value), attrs: { dir: "ltr" } })]))));
  // The decimal projection and diagnostics remain intact for registers,
  // History and CSV. Only the two visible representations exchange places.
  const exact = result.method === "gauss_jordan_inverse" ? inverse?.rows : result.exact;
  if (Array.isArray(exact) && exact.length) {
    const label = t("sci.exactValues");
    const line = label + " · " + exact.map(row => "[" + row.join(", ") + "]").join(" ");
    text.push(line);
    if (inverse?.primary) {
      const matrix = textbookMatrix(exact);
      matrix.setAttribute("role", "math");
      matrix.setAttribute("aria-label", localizeDigits(line));
      children[0] = scroll(matrix);
      children.push(details(t("sci.formatDecimal"), [scroll(answer.node)], "matrix-decimal"));
    } else {
      const table = el("table", { className: "lcd-data", attrs: { dir: "ltr" } }, [
        el("tbody", {}, exact.map(row =>
          el("tr", {}, row.map(v => el("td", { text: localizeDigits(v) }))))),
      ]);
      children.push(details(label, [scroll(table)], "matrix-exact"));
    }
  }
  const notes = [];
  for (const [name, value] of diagnostics) {
    text.push(name + " = " + value);
    const line = el("div", {}, [name + " = ", el("bdi", { text: value })]);
    if (name === t("sci.warnings") || name === "κ") children.push(line);
    else notes.push(line);
  }
  if (notes.length) children.push(details(t("sci.method") + " · " + t("sci.tier"), notes, "matrix-method"));
  return { text: text.join("\n"), node: el("div", { className: "matrix-answer" }, children) };
}

// A Calculate expression names the same Mat/Vct registers as the editor.
// Only the operands of one operation cross the wire. Sending a full bank
// would exceed the request limit long before all 26 memories were in use.
import { t } from "../i18n.js";
import { matrixAnswerBank } from "./matrix-entry.js";

const registerReference = /^(Mat|Vct)\s*([A-Z]|Ans)(?:\s*\[(.+)\])?$/i;
const registerAddress = (kind, name) => kind + "." + name;
const arrayTerm = /\b(?:Mat|Vct)\s*(?:[A-Z]|Ans)\b|(?:^|[({,،、+\-−*×/÷^])\s*\[\s*[\[+\-−.\d]/i;

export function hasWorksheetArray(text) {
  return arrayTerm.test(text);
}

function registerParts(match) {
  const [, prefix, letter, index] = match;
  return { kind: prefix.toLowerCase(), name: /^ans$/i.test(letter) ? "Ans" : letter.toUpperCase(), index };
}

export function worksheetArrayTarget(source) {
  const match = /(?:→|->)\s*((?:Mat|Vct)\s*(?:[A-Z]|Ans)(?:\s*\[.+\])?)\s*$/i.exec(source);
  if (!match) return null;
  const target = registerParts(registerReference.exec(match[1]));
  if (target.name === "Ans") throw Error(t("sci.assignHint"));
  return { ...target, expression: source.slice(0, match.index).trim() };
}

// Capture only registers actually read or replaced. During a correction
// the draft overrides the original reads until a manual edit in Matrix /
// Vector. Even a store of the same value creates that boundary.
export function worksheetArrayReplay(live) {
  const pending = new Map();
  function at(original) {
    const reads = {}, writes = new Map();
    function read(kind, name) {
      const address = registerAddress(kind, name);
      const v = pending.has(address) ? pending.get(address) :
        original?.readArrays?.[kind]?.[name] ?? (original?.arrayWrites?.includes(address) ? undefined : live[kind]?.[name]);
      if (v) (reads[kind] ??= {})[name] = v;
      return v;
    }
    function write(kind, name, value) {
      read(kind, name);
      writes.set(registerAddress(kind, name), value);
    }
    function finish(row) {
      for (const address of original?.arrayWrites ?? []) {
        // Retargeting or removing a store restores the previous value.
        if (!writes.has(address)) pending.set(address, read(...address.split(".")));
      }
      if (Object.keys(reads).length) row.readArrays = reads;
      if (writes.size) row.arrayWrites = [...writes.keys()];
      for (const [address,value] of writes) pending.set(address, value);
      if (original?.manualArrays) {
        row.manualArrays = original.manualArrays;
        for (const address of row.manualArrays) pending.delete(address);
      }
    }
    return { read, write, finish };
  }
  function result() {
    if (!pending.size) return null;
    const bank = { mat: { ...live.mat }, vct: { ...live.vct } };
    for (const [address,value] of pending) {
      const [kind, name] = address.split(".");
      if (value) bank[kind][name] = value;
      else delete bank[kind][name];
    }
    return bank;
  }
  return { at, result };
}

function invalidArray() {
  throw Error(t("sci.invalid"));
}

function arrayCell(cell) {
  if (!Array.isArray(cell)) return String(cell);
  const [re, im] = cell;
  return im === "0" ? re : re + (im.startsWith("-") ? "" : "+") + im + "i";
}

function arrayDisplay({ kind, data }) {
  const row = cells => "[" + cells.map(arrayCell).join(", ") + "]";
  return kind === "mat" ? "[" + data.map(row).join("") + "]" : row(data);
}

export function worksheetArrayAnswer(text, bank) {
  if (!text.startsWith("[")) return "";
  const kind = text.startsWith("[[") ? "mat" : "vct";
  const data = bank[kind]?.Ans;
  if (!data || arrayDisplay({ kind, data }) !== text) return "";
  return kind === "mat" ? "Mat Ans" : "Vct Ans";
}

// Restrict literals to real decimals. Matrix / Vector can also store
// complex cells. Preserve both components when reading those registers.
function arrayLiteral(input, args) {
  const body = input.slice(1,-1).trim();
  const matrix = body.startsWith("[");
  const row = source => {
    const items = args(source).map(v => v.replace(/^−/, "-").replace(/ᴇ\(([+-]?\d+)\)$/, "e$1").replace("ᴇ", "e"));
    if (items.length > 16 || !items.every(x => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(x))) invalidArray();
    return items;
  };
  if (!matrix) return { kind: "vct", data: row(body) };
  if (!body.endsWith("]")) invalidArray();
  const rows = body.slice(1,-1).split(/\]\s*[,،、]?\s*\[/);
  if (rows.length > 16) invalidArray();
  const data = rows.map(row);
  if (data.some(r => r.length !== data[0].length)) invalidArray();
  return { kind: "mat", data };
}

export function worksheetArrays(registers = worksheetArrayReplay({}).at(), calculate, args, integer, angleUnit) {
  const execute = (kind, params) => calculate("calc.worksheet", {
    action: "matrixBank", name: "A", kind, ...params,
  });
  const scalar = item => {
    if (typeof item?.value !== "string" || item.value.endsWith("i")) invalidArray();
    return item.value;
  };
  function operand({ kind, name, index }) {
    const data = registers.read(kind, name);
    if (!data) throw Error((kind === "mat" ? "Mat " : "Vct ") + name + " · " + t("sci.emptyRegister"));
    const indices = index ? args(index) : null;
    if (!indices) return { kind, data };
    if (indices.length !== (kind === "mat" ? 2 : 1)) invalidArray();
    const row = integer(indices[0], 1, data.length) - 1;
    const column = kind === "mat" ? integer(indices[1], 1, data[0].length) - 1 : undefined;
    return { kind, data, row, column };
  }
  async function terminal(input) {
    const reference = registerReference.exec(input);
    if (reference) {
      const { kind, data: raw, row, column } = operand(registerParts(reference));
      // Session validation checks shape and notation. Ask Decimal34 to
      // check range too, including when the entire expression is a cell.
      const { value: data } = await execute(kind, { op: "recall", bank: { [kind]: { A: raw } } });
      if (row !== undefined) return { value: arrayCell(column === undefined ? data[row] : data[row][column]) };
      return { kind, data };
    }
    if (input.startsWith("[") && input.endsWith("]")) {
      const { kind, data } = arrayLiteral(input, args);
      const result = await execute(kind, { op: "store", value: data });
      return { kind, data: result.value };
    }
    return null;
  }
  async function evaluate(operation, a, b, extra) {
    const { kind, data } = a;
    if (!kind || (b && b.kind !== kind)) invalidArray();
    const bank = { [kind]: { A: data, ...(b ? { B: b.data } : {}) } };
    const result = await execute(kind, {
      op: "eval", operation, bank, angleUnit, ...(b ? { other: "B" } : {}), ...extra,
    });
    // A two-component complex determinant is a scalar, never a vector.
    return result.bank[kind]?.Ans ? { kind, data: result.value } : { value: arrayCell(result.value) };
  }
  function binary(a, b, operation) {
    if (operation === "multiply" && (!a.kind || !b.kind))
      return evaluate("scale", a.kind ? a : b, null, { scalar: scalar(a.kind ? b : a) });
    if (operation === "power" && a.kind === "mat" && !b.kind)
      return evaluate("pow", a, null, { exponent: integer(scalar(b), -32, 32) });
    if (!a.kind || !b.kind || a.kind !== b.kind) invalidArray();
    if (operation === "add" || operation === "subtract") return evaluate(operation === "add" ? "add" : "sub", a, b);
    if (operation === "multiply" && a.kind === "mat") return evaluate("mul", a, b);
    invalidArray();
  }
  async function call(name, text, child) {
    const syntax = {
      det:["mat","det"], trn:["mat","transpose"], rref:["mat","rref"],
      dotp:["vct","dot",2], crossp:["vct","cross",2], angle:["vct","angle",2],
      norm:["vct","norm"], unitv:["vct","unit"], dim:[null,"dim"],
    };
    if (!Object.hasOwn(syntax, name)) return null;
    const [kind, operation, arity = 1] = syntax[name];
    const terms = args(text);
    if (terms.length !== arity) invalidArray();
    const a = await child(terms[0]);
    if (!a?.kind || (kind && kind !== a.kind)) invalidArray();
    if (operation === "dim") {
      const rows = a.kind === "mat" ? a.data : [a.data];
      return { values: [String(rows.length), String(rows[0].length)] };
    }
    return evaluate(operation, a, arity === 2 ? await child(terms[1]) : null);
  }
  async function complete(result, target) {
    if (target?.index) {
      const { kind, name } = target;
      const { data, row, column } = operand(target);
      const updated = await execute(kind, {
        op: "setElement", bank: { [kind]: { A: data } }, row, column, element: scalar(result),
      });
      registers.write(kind, name, updated.value);
      return { value: arrayCell(column === undefined ? updated.value[row] : updated.value[row][column]) };
    }
    if (target && target.kind !== result.kind) invalidArray();
    if (!result.kind) return result;
    const { kind, data } = result;
    if (target) registers.write(kind, target.name, data);
    const answers = matrixAnswerBank({}, kind === "mat" ? "calc.matrix" : "calc.vector", data);
    for (const [type, slots] of Object.entries(answers)) registers.write(type, "Ans", slots.Ans);
    return { arrayDisplay: arrayDisplay(result) };
  }
  return { terminal, call, binary, complete };
}

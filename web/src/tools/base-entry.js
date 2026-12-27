// Handheld Base-N. Parse the keypad expression here, but ask prog.eval
// for every word operation. No JavaScript Number steps, even on 64-bit words.
import { t } from "../i18n.js";
import { engineCall } from "../engine.js";

const baseOperators = new Map([
  ["or", [1, "or"]], ["xor", [1, "xor"]], ["xnor", [1, "xnor"]],
  ["and", [2, "and"]], ["+", [3, "add"]], ["-", [3, "sub"]],
  ["*", [4, "mul"]], ["/", [4, "div"]], ["mod", [4, "mod"]],
]);
const baseDigits = { bin: /^[01]+$/, oct: /^[0-7]+$/, dec: /^\d+$/, hex: /^[0-9a-f]+$/i };
const basePrefixes = { h: "hex", d: "dec", b: "bin", o: "oct" };

function baseSyntax() {
  throw Error(t("error.invalidNumber"));
}

function parseBaseInput(source, radix) {
  const text = source.replaceAll("−", "-").replaceAll("×", "*").replaceAll("÷", "/");
  let at = 0, remaining = 128;
  function spaces() {
    while (at < text.length && /\s/.test(text[at])) at++;
  }
  function takeWord() {
    let mode = radix;
    // h10, d10, b10 and o10 are explicit. In HEX a leading b or d
    // is a digit. Require 0b: or 0d: for those two ambiguous prefixes.
    const prefix = /^(?:0([hdbo]):|([hdbo])(?=[0-9A-F]))/.exec(text.slice(at));
    if (prefix && (!prefix[2] || radix !== "hex" || !/[bd]/.test(prefix[2]))) {
      mode = basePrefixes[prefix[1] || prefix[2]];
      at += prefix[0].length;
    }
    const start = at;
    while (at < text.length && baseDigits[mode]?.test(text[at])) at++;
    const word = text.slice(start, at);
    if (!baseDigits[mode]?.test(word)) baseSyntax();
    return { set_value: { radix: mode, value: word } };
  }
  function operand(depth) {
    if (--remaining < 0 || depth > 24) baseSyntax();
    spaces();
    const unary = /^(?:[+-]|Not(?=\s*\()|Neg(?=\s*\())/i.exec(text.slice(at));
    if (unary) {
      at += unary[0].length;
      const arg = operand(depth + 1);
      if (unary[0] === "+") return arg;
      // Pass the minus to the integer parser so INT_MIN is legal, and
      // a decimal literal smaller than it is rejected without wrapping.
      if (unary[0] === "-" && arg.set_value?.radix === "dec" && !arg.set_value.value.startsWith("-"))
        return { set_value: { radix: "dec", value: "-" + arg.set_value.value } };
      return { left: arg, op: unary[0].toLowerCase() === "not" ? "not" : "negate" };
    }
    if (text[at] !== "(") return takeWord();
    at++;
    const inner = expression(0, depth + 1);
    spaces();
    if (text[at++] !== ")") baseSyntax();
    return inner;
  }
  function expression(min, depth) {
    let left = operand(depth);
    for (;;) {
      spaces();
      const token = /^(?:[+*/-]|xnor|xor|and|or|mod)/i.exec(text.slice(at))?.[0];
      const entry = token && baseOperators.get(token.toLowerCase());
      if (!entry || entry[0] < min) return left;
      at += token.length;
      left = { left, op: entry[1], right: expression(entry[0] + 1, depth) };
    }
  }
  const node = expression(0, 0);
  spaces();
  if (at !== text.length) baseSyntax();
  return node;
}

export async function evaluateBaseEntry({ a, b, radix, width, op }, current) {
  let tree = parseBaseInput(a, radix);
  if (op === "not") tree = { left: tree, op };
  else if (op !== "convert") {
    if (!["and", "or", "xor", "xnor", "lsh", "rsh", "add", "sub", "mul", "div", "mod"].includes(op))
      baseSyntax();
    tree = { left: tree, op, right: parseBaseInput(b, radix) };
  }
  async function word(node) {
    if (node.set_value) return node;
    const result = await run(node);
    return { set_value: { radix: "hex", value: result.result.readouts.hexRaw } };
  }
  async function run(node) {
    const keys = [{ set_width: { width } }, { set_radix: { radix } }];
    if (node.set_value) keys.push(node);
    else {
      keys.push(await word(node.left), node.op);
      if (node.right) keys.push(await word(node.right), "equals");
    }
    if (!current()) throw Error(t("sci.stale"));
    const response = await engineCall("prog.eval", { keys, checkedSigned: true });
    const error = response.error || response.result?.error;
    if (response.ok !== "true" || error) {
      if (error?.code === "overflow" && !/division/i.test(error.message || ""))
        throw Error(t("prog.outsideWidth", { width: width.toUpperCase() }));
      const label = error?.code === "divide_by_zero" ? "calc.divide" :
        error?.code === "overflow" && /division/i.test(error.message || "") ? "prog.intOverflow" : "error.invalidNumber";
      throw Error(t(label));
    }
    return response;
  }
  return run(tree);
}

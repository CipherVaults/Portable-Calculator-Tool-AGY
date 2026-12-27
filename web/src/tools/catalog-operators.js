// Catalog tokens stay stable for pins and project files. Named infix
// operators need spaces so the identifier cannot absorb the next digit.
import { RELATION_OPERATORS } from "./catalog-history.js";

const catalogInfixTokens = new Map([
  ["npr(", "nPr"], ["ncr(", "nCr"], ["Int÷", "IntDiv"], ["Rmdr", "Rmdr"],
  ...RELATION_OPERATORS.map(sign => [sign, sign]),
]);
export const isCatalogOperator = token => catalogInfixTokens.has(token);

function hasCatalogOperand(field) {
  const before = field.value.slice(0, field.selectionStart).trimEnd();
  if (field.selectionStart !== field.selectionEnd)
    return field.value.slice(field.selectionStart, field.selectionEnd) !== "□";
  return /[\p{Nd}A-Za-zπθ)\]}!%²³°′″]$/u.test(before) &&
    !/\b(?:npr|ncr|intdiv|rmdr|mod|and|or|xor|xnor)$/i.test(before);
}

// Retain the two-argument call at the beginning of a formula or after
// another operator. Only the worksheet has contextual answer chaining.
export function catalogOperatorLabel(token, field, afterAnswer) {
  if (token !== "npr(" && token !== "ncr(") return token;
  return afterAnswer || hasCatalogOperand(field) ? catalogInfixTokens.get(token) : token;
}

export function catalogOperatorInput(token, field, answer = "") {
  if (!catalogInfixTokens.has(token)) return token;
  const label = catalogOperatorLabel(token, field, !!answer);
  if (label.endsWith("(")) return label;
  const selected = field.value.slice(field.selectionStart, field.selectionEnd);
  const operand = answer || (selected && selected !== "□" ? "(□)" : "");
  const op = catalogInfixTokens.get(token);
  const separator = RELATION_OPERATORS.includes(op) ? op : " " + op + " ";
  return operand + separator;
}

// Same relative order as the evaluator. These ranks are for the natural
// display only. The editable source remains the engine's input.
const catalogNotations = new Map([
  ["npr", ["nPr", 22]], ["ncr", ["nCr", 22]],
  ["intdiv", ["Int÷", 20]], ["rmdr", ["Rmdr", 20]],
  ...RELATION_OPERATORS.map(sign => [sign, [sign, 5]]),
]);
export const operatorNotation = token => catalogNotations.get(token.toLowerCase());

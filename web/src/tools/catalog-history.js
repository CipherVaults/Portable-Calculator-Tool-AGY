/* Catalog history contains only built-in templates. Keep validation independent
 * of the UI, evaluator, worksheet contents and screen/clipboard history. */
import { DISTRIBUTION_NAMES } from "./distribution-data.js";
import { DISTRIBUTION_TEMPLATES } from "./distribution-functions.js";

export const SCIENTIFIC_CATALOG = [
  ["sci.calculus", ["derivative(□,□)", "secondDerivative(□,□)", "integral(□,□,□)", "sum(□,□,□)", "product(□,□,□)"]],
  ["sci.complex", ["cabs(3,4)", "carg(1,1)", "Arg(", "ReP(", "ImP(", "Conjg(", "Pol(□,□)", "Rec(□,□)"]],
  ["sci.decimalMode", ["Int(", "Intg(", "Frac(", "Rnd(", "RndFix(□,□)", "MOD(□,□)", "MOD_Exp(□,□,□)"]],
  ["sci.trigHyp", ["sin(", "cos(", "tan(", "asin(", "acos(", "atan(", "sinh(", "cosh(", "tanh("]],
  ["sci.logExp", ["ln(", "log(", "log2(", "exp(", "sqrt(", "cbrt("]],
  ["sci.probComb", ["npr(", "ncr(", "gcd(", "lcm(", "!", "RanInt#(□,□)", "RanNorm#(□,□)", "RanBin#(□,□)", "RanList#(□)", "Ran#□", "RanList#(□,□)"]],
  ["sci.matrix", ["det(1,0,0,1)", "dot(1,0,0,0,1,0)", "norm(1,2,3)"]],
  ["sci.constants", ["π", "e", "Ans"]],
  ["lcd.variableData", ["25.4[cm]→[in]", "List 1", "{1,2,3}→List 1", "Seq(x^2,x,1,5,1)", "Cuml(List 1)", "Percent(List 1)", "ΔList(List 1)", "Ran#", "Ran#(1)", "RanSamp#(List 1,2,1)", "SolveN(x^2-1,-2,2)", "15/60▶Simp"]],
  [
    "sci.distribution",
    ["normalPdf(0,0,1)", "normalCdf(0,0,1)", "binomialPmf(10,5,0.5)", "binomialCdf(10,5,0.5)", ...DISTRIBUTION_TEMPLATES],
  ],
];

export const CATALOG_SYMBOLS = ["{", "}", "[", "]", ";", "x"];
const catalogTemplates = new Set([
  ...SCIENTIFIC_CATALOG.flatMap(([, tokens]) => tokens), ...CATALOG_SYMBOLS,
  ...DISTRIBUTION_NAMES.flatMap(name => [name, name + "[□]"]),
]);
const catalogLimit = 10;

export function isCatalogHistory(entries) {
  if (!Array.isArray(entries) || entries.length > catalogLimit) return false;
  const seen = new Set();
  for (const item of entries) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        !Object.hasOwn(item, "token") || !Object.hasOwn(item, "pinned") || Object.keys(item).length !== 2 ||
        !catalogTemplates.has(item.token) || typeof item.pinned !== "boolean" || seen.has(item.token))
      return false;
    seen.add(item.token);
  }
  return true;
}

// Keep recency separate from display order. Unpinning restores the real position.
export function rememberCatalogInput(entries, token) {
  if (!catalogTemplates.has(token)) return entries;
  const match = entries.find(item => item.token === token);
  const rest = entries.filter(item => item !== match);
  if (rest.length === catalogLimit) {
    const oldest = rest.findLastIndex(item => !item.pinned);
    // All ten pinned. Inserting a new function must never displace one.
    if (oldest === -1) return entries;
    rest.splice(oldest, 1);
  }
  return [match ?? { token, pinned: false }, ...rest];
}

export function orderedCatalogHistory(entries) {
  return [...entries.filter(item => item.pinned), ...entries.filter(item => !item.pinned)];
}

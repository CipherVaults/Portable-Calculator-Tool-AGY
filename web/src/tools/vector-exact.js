/* Exact forms of vector answers, such as √10, √2/2 or π/2.
 *
 * They are proved with whole numbers from the numbers that were typed, and
 * never read off the engine's rounded decimal. Where the proof doesn't
 * succeed, the decimal stays alone. The engine still works out every value. */
import { el } from "../dom.js";
import { getCurrentLocale, localizeDigits, t } from "../i18n.js";
import { textbookExpression } from "./textbook.js";

// A longer number is most likely an earlier answer that was rounded to 34
// digits, or to 17 in a graph. Its own digits prove nothing about its source.
const VECTOR_TYPED_DIGITS = 15;
const VECTOR_EXPONENT = 400n;
// A fraction of up to ten places, as in the calculator guide, page 18. A form
// with a root has no other exact spelling, so it may be longer.
const VECTOR_FRACTION_PLACES = 10;
const VECTOR_ROOT_PLACES = 16;
const VECTOR_TRIAL_PRIME = 100000n;
// Pi to 50 decimals, for the check against the engine only.
const VECTOR_PI = [314159265358979323846264338327950288419716939937510n, 10n ** 50n];

const vectorAbs = n => n < 0n ? -n : n;
function vectorGcd(a, b) {
  a = vectorAbs(a);
  b = vectorAbs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}
function vectorFraction(n, d) {
  const g = vectorGcd(n, d) || 1n;
  return d < 0n ? [-n / g, -d / g] : [n / g, d / g];
}
const vectorAdd = ([a, b], [c, d]) => vectorFraction(a * d + c * b, b * d);
const vectorTimes = ([a, b], [c, d]) => vectorFraction(a * c, b * d);
const vectorNegative = ([a, b]) => [-a, b];

function vectorDecimal(text, digits = Infinity) {
  const m = /^([+-]?)(\d*)\.?(\d*)(?:e([+-]?\d{1,9}))?$/i.exec(String(text).trim());
  if (!m || !(m[2] + m[3])) return null;
  const significant = (m[2] + m[3]).replace(/^0+/, "");
  const coefficient = significant.replace(/0+$/, "");
  if (!coefficient) return [0n, 1n];
  if (coefficient.length > digits) return null;
  const power = BigInt(m[4] || 0) - BigInt(m[3].length) + BigInt(significant.length - coefficient.length);
  if (vectorAbs(power) > VECTOR_EXPONENT) return null;
  const n = BigInt(m[1] === "-" ? "-" + coefficient : coefficient);
  return power < 0n ? vectorFraction(n, 10n ** -power) : [n * 10n ** power, 1n];
}
// A decimal, or a fraction of two whole numbers such as -2/3.
function vectorTyped(text) {
  const parts = /^([+-]?\d+)\/(\d+)$/.exec(String(text).trim());
  if (!parts) return vectorDecimal(text, VECTOR_TYPED_DIGITS);
  const [n, d] = parts.slice(1).map(part => vectorDecimal(part, VECTOR_TYPED_DIGITS));
  return n && d && d[0] ? vectorFraction(n[0], d[0]) : null;
}

function vectorFloorRoot(n) {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const next = (x + n / x) >> 1n;
    if (next >= x) return x;
    x = next;
  }
}
// The square root of a positive whole number as whole * sqrt(rest), where
// rest has no square factor left. Null if that can't be settled quickly.
function vectorSquareRoot(n) {
  let whole = 1n, rest = 1n;
  for (let p = 2n; p <= VECTOR_TRIAL_PRIME && p * p <= n; p += p === 2n ? 1n : 2n) {
    let odd = false;
    while (n % p === 0n) {
      n /= p;
      if (odd) whole *= p;
      odd = !odd;
    }
    if (odd) rest *= p;
  }
  const root = vectorFloorRoot(n);
  if (root * root === n) return [whole * root, rest];
  // Every prime left is above the trial limit. A square of one, times
  // anything but 1, would be larger than the cube of that limit.
  return n < VECTOR_TRIAL_PRIME ** 3n ? [whole, rest * n] : null;
}

// v = scale * whole, with whole numbers that have no common factor.
function vectorPrimitive(v) {
  const common = v.reduce((m, [, d]) => m / vectorGcd(m, d) * d, 1n);
  const scaled = v.map(([n, d]) => n * (common / d));
  const g = scaled.reduce(vectorGcd, 0n);
  return g ? { whole: scaled.map(n => n / g), scale: vectorFraction(g, common) } : null;
}
const vectorProduct = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0n);

// One answer is n * sqrt(root) / d, times pi when pi is 1.
const vectorRational = ([n, d]) => ({ n, root: 1n, d, pi: 0 });
function vectorSurd([n, d], root) {
  const [a, b] = vectorFraction(n, d);
  return { n: a, root: a ? root : 1n, d: b, pi: 0 };
}

// cos² of the angle is a fraction here. By Niven's theorem the angle is then
// a rational part of a turn only if 4cos² is 0, 1, 2, 3 or 4. So every exact
// angle is one of these nine, and all others have no exact form to show.
const VECTOR_ACUTE = [90n, 60n, 45n, 30n, 0n];
function vectorTurn(u, v, unit) {
  const a = vectorPrimitive(u)?.whole, b = vectorPrimitive(v)?.whole;
  if (!a || !b) return null;
  const dot = vectorProduct(a, b), size = vectorProduct(a, a) * vectorProduct(b, b);
  const four = 4n * dot * dot;
  if (four % size) return null;
  const acute = VECTOR_ACUTE[Number(four / size)];
  const degrees = dot < 0n ? 180n - acute : acute;
  if (unit === "deg") return vectorRational([degrees, 1n]);
  if (unit === "grad") return vectorRational(vectorFraction(degrees * 10n, 9n));
  if (unit !== "rad") return null;
  const [n, d] = vectorFraction(degrees, 180n);
  return { n, root: 1n, d, pi: n ? 1 : 0 };
}

function vectorSolve({ action, a, b, scalar, angleUnit }) {
  const read = v => {
    const cells = v.map(vectorTyped);
    return cells.length && cells.every(Boolean) ? cells : null;
  };
  const u = read(a);
  if (!u) return null;
  if (action === "norm" || action === "unit") {
    const p = vectorPrimitive(u);
    if (!p) return action === "norm" ? [vectorRational([0n, 1n])] : null;
    const root = vectorSquareRoot(vectorProduct(p.whole, p.whole));
    if (!root) return null;
    const [whole, rest] = root;
    return action === "norm" ? [vectorSurd(vectorTimes(p.scale, [whole, 1n]), rest)]
      : p.whole.map(n => vectorSurd([n, whole * rest], rest));
  }
  if (action === "scale") {
    const factor = scalar == null ? null : vectorTyped(scalar);
    return factor && u.map(x => vectorRational(vectorTimes(x, factor)));
  }
  const v = b?.length === a.length ? read(b) : null;
  if (!v) return null;
  const minor = (i, j) => vectorRational(vectorAdd(vectorTimes(u[i], v[j]), vectorNegative(vectorTimes(u[j], v[i]))));
  switch (action) {
    case "dot": return [vectorRational(u.reduce((sum, x, i) => vectorAdd(sum, vectorTimes(x, v[i])), [0n, 1n]))];
    case "add": return u.map((x, i) => vectorRational(vectorAdd(x, v[i])));
    case "sub": return u.map((x, i) => vectorRational(vectorAdd(x, vectorNegative(v[i]))));
    case "cross":
      if (u.length === 2) return [vectorRational([0n, 1n]), vectorRational([0n, 1n]), minor(0, 1)];
      return u.length === 3 ? [minor(1, 2), minor(2, 0), minor(0, 1)] : null;
    case "angle": {
      const turn = vectorTurn(u, v, angleUnit ?? "deg");
      return turn && [turn];
    }
    default: return null;
  }
}

// Compare the squares, so that no root is ever rounded. The engine carries 34
// digits. A form that differs before the 30th belongs to some other request.
function vectorAgrees({ n, root, d, pi }, value) {
  const given = vectorDecimal(value);
  if (!given || (n < 0n) !== (given[0] < 0n)) return false;
  const [top, bottom] = pi ? VECTOR_PI : [1n, 1n];
  const exact = (n * top) ** 2n * root * given[1] ** 2n;
  const shown = (given[0] * d * bottom) ** 2n;
  return vectorAbs(exact - shown) * 10n ** 30n <= exact;
}

// The engine's own spelling, such as 2*sqrt(3)/5 or pi/2.
function vectorSpelling({ n, root, d, pi }) {
  const signs = [root === 1n ? "" : "sqrt(" + root + ")", pi ? "pi" : ""].filter(Boolean);
  const size = vectorAbs(n);
  const top = [...(size === 1n && signs.length ? [] : [String(size)]), ...signs].join("*");
  return (n < 0n ? "-" : "") + top + (d === 1n ? "" : "/" + d);
}
function vectorReadable({ n, root, d }) {
  const places = (String(vectorAbs(n)) + (root === 1n ? "" : root) + (d === 1n ? "" : "/" + d)).length;
  return places <= (root === 1n ? VECTOR_FRACTION_PLACES : VECTOR_ROOT_PLACES);
}

/** The exact form of every component of a calc.vector answer, or null.
 * `request` is what was sent to the engine and `value` is what came back. */
export function vectorExact(request, value) {
  if (!Array.isArray(request?.a)) return null;
  const forms = vectorSolve(request);
  const values = Array.isArray(value) ? value : [value];
  return forms?.length === values.length &&
    forms.every((form, i) => vectorReadable(form) && vectorAgrees(form, values[i])) ? forms.map(vectorSpelling) : null;
}

/** Put the exact form above the decimal of a shown answer, unless the decimal
 * says the same. `result` is the engine's result with vectorExact added to it,
 * and `decimal` writes a number in the chosen format, as on the screen. */
export function vectorExactAnswer(answer, { vectorExact: exact, value }, decimal) {
  if (!exact) return answer;
  const values = Array.isArray(value) ? value : [value];
  // 1/2 and 0.5 are the same number, so only a decimal that was rounded, by
  // the engine or by FIX and SCI, gets the ≈.
  const rounded = exact.some((form, i) => {
    const whole = vectorTyped(form), shown = vectorDecimal(decimal(String(values[i])).replace(" × 10^", "e"));
    return !whole || !shown || whole[0] * shown[1] !== shown[0] * whole[1];
  });
  if (!rounded && !exact.some(form => form.includes("/"))) return answer;
  const plain = exact.map(form => form.replace(/sqrt\((\d+)\)/, "√$1").replace("pi", "π").replaceAll("*", ""));
  const text = !Array.isArray(value) ? plain[0] : "[" + plain.join(", ") + "]";
  const cells = exact.map(form => textbookExpression(form));
  const form = el("div", { className: "vector-exact", attrs: { role: "math", dir: "ltr", "aria-label": localizeDigits(text) } }, [
    !Array.isArray(value) ? cells[0] : el("span", { className: "book-matrix" }, [
      el("span", { className: "book-matrix-row" }, cells.map(cell => el("span", {}, [cell]))),
    ]),
  ]);
  const [scroll, ...rest] = answer.node.childNodes;
  if (rounded) scroll.classList.add("vector-decimal");
  answer.node.replaceChildren(form, scroll, ...rest);
  const [first, ...lines] = answer.text.split("\n");
  // Among Arabic words, √5/3 would otherwise be laid out as 5/3√.
  const line = t("sci.exactValues") + " · " + (getCurrentLocale() === "ar" ? "\u2066" + text + "\u2069" : text);
  return {
    ...answer,
    text: [first, line, ...lines].join("\n"),
    companion: el("section", { className: "vector-companion" }, [
      form.cloneNode(true), scroll.cloneNode(true), ...lines.map(text => el("p", { text })),
    ]),
  };
}

/** The text of a screen for copying. A drawn fraction would come out as two
 * lines, so an exact form is read as it is spoken, such as 3π/4. */
export function vectorScreenText(screen) {
  const drawn = [...screen.querySelectorAll(".vector-exact")].map(form => {
    const line = el("div", { text: form.getAttribute("aria-label") });
    form.replaceWith(line);
    return [form, line];
  });
  const text = screen.innerText;
  for (const [form, line] of drawn) line.replaceWith(form);
  return text;
}

/* Presentation only. Arithmetic and symbolic simplification belong to the engine.
 * Incomplete expressions remain editable and fall back to their literal text. */
import { el } from "../dom.js";
import { localizeDigits } from "../i18n.js";

function bookText(text) {
  return document.createTextNode(localizeDigits(String(text)));
}

function bookRow(...parts) {
  return el("span", { className: "book-row" }, parts);
}

function bookFraction(top, bottom) {
  return el("span", { className: "book-fraction" }, [bookRow(top), bookRow(bottom)]);
}

function bookBounds(symbol, lower, upper) {
  return el("span", { className: "book-bounds" }, [bookRow(upper), bookRow(symbol), bookRow(lower)]);
}

export function textbookMatrix(rows) {
  return el(
    "span",
    { className: "book-matrix", attrs: { dir: "ltr" } },
    rows.map((row) =>
      el(
        "span",
        { className: "book-matrix-row" },
        row.map((v) => el("span", { text: localizeDigits(String(v)) })),
      ),
    ),
  );
}

export function textbookExpression(source) {
  const raw = String(source || "0");
  if (raw.length > 2048) return bookText(raw);
  const normalized = raw.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  const tokens = normalized.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_]+\d*|[^\s]/gu) || [];
  // Bound parser recursion and DOM growth even on pasted, unvalidated input.
  if (tokens.length > 256) return bookText(raw);
  let pos = 0;
  function read(minPower = 0, depth = 0) {
    if (depth > 32 || pos >= tokens.length) throw new RangeError();
    const first = tokens[pos++];
    let left;
    if (first === "(") {
      const body = read(0, depth + 1);
      if (tokens[pos++] !== ")") throw new RangeError();
      left = bookRow("(", body, ")");
    } else if (first === "-" || first === "+") {
      left = bookRow(first === "-" ? "−" : "+", read(25, depth + 1));
    } else if (/^[a-zA-Z_]/.test(first) && tokens[pos] === "(") {
      pos++;
      const args = [read(0, depth + 1)];
      while (tokens[pos] === ",") {
        pos++;
        args.push(read(0, depth + 1));
      }
      if (tokens[pos++] !== ")") throw new RangeError();
      left = call(first, args);
    } else if (/^(?:[\d.a-zA-Z_]|π|θ|Σ)/u.test(first)) {
      left = bookText(first === "pi" ? "π" : first);
    } else {
      throw new RangeError();
    }
    while (pos < tokens.length) {
      const op = tokens[pos];
      if (op === "!" || op === "%") {
        pos++;
        left = bookRow(left, op);
        continue;
      }
      if (op === ")" || op === ",") break;
      const power = { "=": 5, "+": 10, "-": 10, "*": 20, "/": 20, "^": 30 }[op];
      const implicit = power === undefined && /^[\d.(a-zA-Zπθ]/u.test(op);
      if (!implicit && power === undefined) throw new RangeError();
      const p = implicit ? 20 : power;
      if (p < minPower) break;
      if (!implicit) pos++;
      const right = read(op === "^" ? p : p + 1, depth + 1);
      if (op === "/") left = bookFraction(left, right);
      else if (op === "^") left = bookRow(left, el("sup", {}, [right]));
      else
        left = bookRow(left, implicit ? "" : { "=": " = ", "*": " × ", "+": " + ", "-": " − " }[op], right);
    }
    return left;
  }
  function call(name, args) {
    if ((name === "sqrt" || name === "cbrt") && args.length === 1) {
      return bookRow(name === "sqrt" ? "√" : "∛", el("span", { className: "book-radicand" }, args));
    }
    if (name === "derivative" && args.length === 2) {
      return bookRow(bookFraction("d", "dx"), "(", args[0], ")", el("sub", {}, ["x=", args[1]]));
    }
    if (name === "integral" && args.length === 3) {
      return bookRow(bookBounds("∫", args[1], args[2]), args[0], " dx");
    }
    if (name === "sum" && args.length === 3) {
      return bookRow(bookBounds("Σ", bookRow("k=", args[1]), args[2]), args[0]);
    }
    return bookRow(name, "(", ...args.flatMap((arg, i) => (i ? [", ", arg] : [arg])), ")");
  }
  try {
    const node = read();
    return pos === tokens.length ? node : bookText(raw);
  } catch {
    return bookText(raw);
  }
}

// Decimal display formatting operates on the canonical string without coercing
// a 34-digit engine result to a binary double. FIX displays six decimal places.
export function textbookDecimal(value, mode) {
  const source = String(value);
  const match = source.match(/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  if (!match || mode === "NORM") return source;
  const [, sign, whole, fraction = "", exp = "0"] = match;
  const digits = whole + fraction;
  const first = digits.search(/[1-9]/);
  if (first === -1) return mode === "FIX" ? "0.000000" : "0 × 10^0";
  const shift = whole.length + Number(exp);
  const significant = digits.slice(first).replace(/0+$/, "");
  const exponent = shift - first - 1;
  if (mode === "ENG") {
    const power = Math.floor(exponent / 3) * 3;
    const point = exponent - power + 1;
    const mantissa = significant.padEnd(point, "0");
    return sign + mantissa.slice(0, point) + (mantissa.length > point ? "." + mantissa.slice(point) : "") + " × 10^" + power;
  }
  const scientific =
    sign +
    significant[0] +
    (significant.length > 1 ? "." + significant.slice(1) : "") +
    " × 10^" +
    exponent;
  if (mode === "SCI" || shift > 80) return scientific;
  if (shift < -6) return "0.000000";
  const padded = (shift <= 0 ? "0".repeat(1 - shift) : "") + digits;
  const point = Math.max(1, shift);
  const fixed = padded.padEnd(point + 7, "0");
  let units = BigInt(fixed.slice(0, point + 6));
  const round = fixed.slice(point + 6);
  if (round[0] > "5" || (round[0] === "5" && (/[1-9]/.test(round.slice(1)) || units % 2n !== 0n))) units++;
  const out = String(units).padStart(7, "0");
  return (units === 0n ? "" : sign) + out.slice(0, -6) + "." + out.slice(-6);
}

// An exact engine fraction can be divided into a signed whole part and a proper remainder.
export function textbookMixed(exact) {
  const fraction = /^(-?)(\d+)\/(\d+)$/.exec(exact || "");
  if (!fraction) return null;
  const [, sign, numerator, denominator] = fraction;
  const n = BigInt(numerator), d = BigInt(denominator);
  if (d === 0n || n < d) return exact;
  const rest = n % d;
  return sign + String(n / d) + (rest ? " " + rest + "/" + d : "");
}

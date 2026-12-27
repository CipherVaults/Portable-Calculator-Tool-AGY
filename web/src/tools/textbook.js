/* Presentation only. Arithmetic and symbolic simplification belong to the engine.
 * Incomplete expressions remain editable and fall back to their literal text. */
import { el } from "../dom.js";
import { localizeDigits } from "../i18n.js";
import { worksheetSymbol } from "./distribution-data.js";
import { operatorNotation } from "./catalog-operators.js";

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

// A mixed number is one value, not an expression with adjacent factors.
// Limit this notation to the display. Typed expressions use normal precedence.
export function textbookResult(source) {
  const mixed = /^(-?\d+) (\d+)\/(\d+)$/.exec(source);
  if (!mixed) return textbookExpression(source);
  return bookRow(bookText(mixed[1].replace("-", "−")), " ", bookFraction(bookText(mixed[2]), bookText(mixed[3])));
}

// Let the engine diagnose adjacent literals in the original source. A
// structured product would change the calculation and hide the separator.
export function adjacentNumbers(tokens) {
  const number = /^(?:\d|\.\d)/;
  return tokens.some((s, i) => i > 0 && number.test(s) && number.test(tokens[i - 1]));
}

export const mixedTemplate = "((□)+(□)/(□))";
const mixedShape = [...mixedTemplate];

export function textbookExpression(source, editable = false) {
  const raw = String(source || "0");
  if (raw.length > 2048) return bookText(raw);
  const normalized = raw.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  const matches = Array.from(
    normalized.matchAll(/(?:List\s+(?:\d+|Ans)|(?:Mat|Vct)\s+(?:[A-Z]|Ans))\b|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_]+\d*|[^\s]/giu),
  );
  const tokens = matches.map((match) => match[0]);
  // Bound parser recursion and DOM growth even on pasted, unvalidated input.
  if (tokens.length > 256 || adjacentNumbers(tokens)) return bookText(raw);
  let pos = 0;
  function ranged(node, begin, end, rank) {
    if (!editable) return node;
    const result = el(
      "span",
      {
        dataset: {
          mathStart: String(matches[begin].index),
          mathEnd: String(matches[end - 1].index + matches[end - 1][0].length),
          mathRank: String(rank),
        },
      },
      [node],
    );
    return result;
  }
  function lane(node, name, group, order, stripGroup = false) {
    if (!editable) return node;
    if (stripGroup && node.dataset.mathGroupBody === "true") node = node.firstChild.childNodes[1];
    return el(
      "span",
      {
        className: "book-lane",
        dataset: {
          mathSlot: name,
          slotGroup: group,
          slotOrder: String(order),
          slotStart: node.dataset.mathStart,
          slotEnd: node.dataset.mathEnd,
        },
      },
      [node],
    );
  }
  // Recognize the grouped sum only at the three integer boxes of
  // the mixed-number key. More general edits are rendered as algebra.
  function mixedAt(begin) {
    return mixedShape.every((part, i) => part === "□"
      ? /^(?:[0-9]+|□)$/.test(tokens[begin + i]) : part === tokens[begin + i]);
  }
  function mixedBody(begin) {
    const group = "mixed:" + begin;
    const part = (i, name, order) => lane(ranged(bookText(tokens[i]), i, i + 1, 100), name, group, order);
    const whole = part(begin + 2, "whole", 0);
    const top = part(begin + 6, "numerator", 1);
    const bottom = part(begin + 10, "denominator", 2);
    const fraction = bookFraction(top, bottom);
    // A leading zero, an improper remainder or a zero denominator is
    // clearer as a sum. Keep all three cursor stops in that case too.
    const w = tokens[begin + 2], n = tokens[begin + 6], d = tokens[begin + 10];
    const sum = /^0+$/.test(w) || /^0+$/.test(d) ||
      (n !== "□" && d !== "□" && BigInt(n) >= BigInt(d));
    return bookRow(whole, sum ? " + " : " ", fraction);
  }
  function read(minPower = 0, depth = 0) {
    if (depth > 32 || pos >= tokens.length) throw new RangeError();
    const begin = pos;
    const first = tokens[pos++];
    let left, grouped = false;
    if (first === "(" && mixedAt(begin)) {
      left = bookRow("(", mixedBody(begin), ")");
      pos = begin + mixedShape.length;
    } else if (first === "(") {
      const body = read(0, depth + 1);
      if (editable && pos === tokens.length) return ranged(bookRow("(", body), begin, pos, 0);
      if (tokens[pos++] !== ")") throw new RangeError();
      // A stacked bar already binds both boxes. Make the surrounding
      // parentheses part of the same cursor stop as the fraction.
      const inner = editable ? body.firstElementChild : body;
      const bar = inner?.classList?.contains("book-fraction");
      grouped = !bar;
      if (bar) {
        // 22 is the right side of ∠: 1∠½π needs none.
        const parens = (minPower && minPower !== 22) || tokens[pos] === "^";
        left = parens ? bookRow("(", inner, ")") : inner;
      } else left = bookRow("(", body, ")");
    } else if (first === "-" || first === "+") {
      left = bookRow(first === "-" ? "−" : "+", read(minPower === 33 ? 33 : 25, depth + 1));
    } else if (/^[a-zA-Z_]/.test(first) && tokens[pos] === "(" && !worksheetSymbol(first)) {
      pos++;
      const args = [read(0, depth + 1)];
      while (tokens[pos] === ",") {
        pos++;
        args.push(read(0, depth + 1));
      }
      // Keep nested boxes usable while a typed call such as sin( is
      // still open. Never add the missing delimiter to the expression.
      if (editable && pos === tokens.length)
        return ranged(bookRow(first, "(", ...args.flatMap((arg, i) => i ? [", ", arg] : [arg])), begin, pos, 0);
      if (tokens[pos++] !== ")") throw new RangeError();
      left = call(first, args, first + ":" + begin);
    } else if (/^(?:[\d.a-zA-Z_]|π|θ|Σ|□)/u.test(first)) {
      left = bookText(first === "pi" ? "π" : first);
    } else {
      throw new RangeError();
    }
    // A sign binds less tightly than a power. Keep this distinct from
    // explicitly entered parentheses, which are a single base.
    left = ranged(left, begin, pos, first === "-" || first === "+" ? 25 : 100);
    if (editable && grouped) left.dataset.mathGroupBody = "true";
    // A suffix outside the exponent box applies to the whole mantissa.
    // Parenthesized subexpressions still use the ordinary precedence.
    if (minPower === 33) return left;
    while (pos < tokens.length) {
      const op = tokens[pos];
      if (op === "°") {
        if (minPower > 31) break;
        // All components belong to one operand. Fraction, square and the
        // exponent cursor must see the same source range as the evaluator.
        const parts = [left, tokens[pos++]];
        for (const suffix of ["′", "″"]) {
          if (!/^[.\d]/.test(tokens[pos])) break;
          const number = read(32, depth + 1);
          if (tokens[pos] !== suffix && tokens[pos] !== "°") throw new RangeError();
          parts.push(number, tokens[pos++]);
        }
        left = ranged(bookRow(...parts), begin, pos, 31);
        continue;
      }
      if (op === "!" || op === "%" || op === "²" || op === "³") {
        pos++;
        left = ranged(bookRow(left, op), begin, pos, 60);
        continue;
      }
      if (op === ")" || op === ",") break;
      const infix = operatorNotation(op);
      const power = infix?.[1] ?? { "+": 10, "-": 10, "*": 20, "/": 20, "∠": 22, "⁄":29, "^": 30, "ᴇ":32 }[op];
      const implicit = power === undefined && /^[\d.(a-zA-Zπθ]/u.test(op);
      if (!implicit && power === undefined) throw new RangeError();
      const p = implicit ? (worksheetSymbol(op) ? 28 : 24) : power;
      if (p < minPower) break;
      const group = op + ":" + pos;
      if (!implicit) pos++;
      const exponentSlot = op === "ᴇ" && tokens[pos] === "(";
      const right = read(op === "^" || op === "∠" ? p : p + 1, depth + 1);
      if (op === "ᴇ") {
        if (exponentSlot) {
          const exponent = lane(right,"exponent",group,1,true);
          // In the stacked entry style the mantissa and power of ten form one
          // visible operand. A sexagesimal suffix supplies its own boundary.
          const value = bookRow(lane(left,"base",group,0), bookText(" × 10"), el("sup",{},[exponent]));
          left = ["°","′","″"].includes(tokens[pos]) ? value : bookRow("(",value,")");
        } else left = bookRow(left, " ᴇ ", right);
      } else if (op === "/" || op === "⁄")
        left = bookFraction(
          lane(left, "numerator", group, 0, true),
          lane(right, "denominator", group, 1, true),
        );
      else if (op === "^")
        left = bookRow(
          lane(left, "base", group, 0),
          el("sup", {}, [lane(right, "exponent", group, 1, true)]),
        );
      else
        left = bookRow(
          left,
          implicit ? "" : infix ? " " + infix[0] + " " : { "∠": "∠", "*": " × ", "+": " + ", "-": " − " }[op],
          right,
        );
      left = ranged(left, begin, pos, p);
    }
    return left;
  }
  function call(name, args, group) {
    if ((name === "sqrt" || name === "cbrt") && args.length === 1) {
      return bookRow(
        name === "sqrt" ? "√" : "∛",
        el("span", { className: "book-radicand" }, [lane(args[0], "radicand", group, 0)]),
      );
    }
    if (name === "root" && args.length === 2)
      return bookRow(
        el("sup", {}, [lane(args[1], "root-index", group, 0)]),
        "√",
        el("span", { className: "book-radicand" }, [lane(args[0], "radicand", group, 1)]),
      );
    if (name === "log" && args.length === 2)
      return bookRow(
        "log",
        el("sub", {}, [lane(args[1], "log-base", group, 0)]),
        "(",
        lane(args[0], "argument", group, 1),
        ")",
      );
    if (name === "exp" && args.length === 1)
      return bookRow("e", el("sup", {}, [lane(args[0], "exponent", group, 0)]));
    if (name === "derivative" && args.length === 2) {
      return bookRow(
        bookFraction("d", "dx"),
        "(",
        lane(args[0], "argument", group, 0),
        ")",
        el("sub", {}, ["x=", lane(args[1], "at", group, 1)]),
      );
    }
    if (name === "integral" && args.length === 3) {
      return bookRow(
        bookBounds("∫", lane(args[1], "lower", group, 1), lane(args[2], "upper", group, 2)),
        lane(args[0], "integrand", group, 0),
        " dx",
      );
    }
    if (name === "sum" && args.length === 3) {
      return bookRow(
        bookBounds(
          "Σ",
          bookRow("k=", lane(args[1], "lower", group, 1)),
          lane(args[2], "upper", group, 2),
        ),
        lane(args[0], "summand", group, 0),
      );
    }
    return bookRow(
      name,
      "(",
      ...args.flatMap((arg, i) =>
        i ? [", ", lane(arg, "argument", group, i)] : [lane(arg, "argument", group, i)],
      ),
      ")",
    );
  }
  try {
    const node = read();
    return pos === tokens.length ? node : bookText(raw);
  } catch {
    return bookText(raw);
  }
}

// SI prefixes used in Calculate. The nonbreaking space keeps a display
// suffix such as E (exa) distinct from a typed exponent or a variable.
const engineeringPrefix = new Map([
  [-15, "f"], [-12, "p"], [-9, "n"], [-6, "μ"], [-3, "m"],
  [3, "k"], [6, "M"], [9, "G"], [12, "T"], [15, "P"], [18, "E"],
]);

// Round the coefficient as decimal digits. Only the bounded exponent and
// digit counts are converted to machine numbers.
export function textbookDecimal(value, mode, { fixDigits = 6, sciDigits = 10, norm = 1, normDigits, engStep = 0, engineeringSymbols = false } = {}) {
  const source = String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(source);
  if (!match) return source;
  const [, sign, whole, fraction = "", power = "0"] = match;
  const raw = whole + fraction;
  const first = raw.search(/[1-9]/);
  let exponent = whole.length - first - 1 + Number(power);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 20000) return source;
  let digits = first < 0 ? "0" : raw.slice(first).replace(/0+$/, "");
  if (first < 0) exponent = 0;
  function roundAt(count) {
    if (count < 0) return "0";
    const keep = digits.slice(0, count);
    const tail = digits.slice(count);
    const inc = tail[0] > "5" || (tail[0] === "5" &&
      (/[1-9]/.test(tail.slice(1)) || /[13579]$/.test(keep)));
    return String(BigInt(keep || "0") + (inc ? 1n : 0n));
  }
  const decimal = (coefficient, point) => point <= 0 ? "0." + "0".repeat(-point) + coefficient :
    coefficient.padEnd(point, "0").slice(0, point) + (coefficient.length > point ? "." + coefficient.slice(point) : "");
  // Optional LCD preview. Never route decimal34 through Number, including
  // when rounding carries into a new exponent or a NORM display boundary.
  if (mode === "NORM" && normDigits === 10 && digits.length > normDigits) {
    const rounded = roundAt(normDigits);
    if (rounded.length > normDigits) exponent++;
    digits = rounded.replace(/0+$/, "");
  }
  if (mode === "SCI") {
    const rounded = roundAt(sciDigits).padEnd(sciDigits, "0");
    if (rounded.length > sciDigits) exponent++;
    digits = rounded.slice(0, sciDigits);
  }
  if (engineeringSymbols && first >= 0) {
    let power = Math.floor(exponent / 3) * 3;
    let coefficient = digits, point = exponent - power + 1;
    // FIX counts decimal places on the displayed coefficient. A carry
    // from 999.99… can advance the prefix, including across the units.
    if (mode === "FIX" && power >= -15 && power <= 18) {
      const count = point + fixDigits;
      coefficient = roundAt(count).padEnd(count, "0");
      if (coefficient.length > count) point++;
      if (point === 4) {
        point = 1;
        power += 3;
        coefficient = coefficient.slice(0, 1 + fixDigits);
      }
    }
    const prefix = engineeringPrefix.get(power);
    if (prefix) return sign + decimal(coefficient, point) + "\u00a0" + prefix;
  }
  if (mode === "NORM" && exponent < 10 && exponent >= (norm === 2 ? -9 : -2))
    return (digits === "0" ? "" : sign) + decimal(digits, exponent + 1);
  if (mode === "FIX" && exponent < 80) {
    const count = exponent + 1 + fixDigits;
    const units = count >= digits.length ? digits.padEnd(count, "0") : roundAt(count);
    const padded = units.padStart(fixDigits + 1, "0");
    return (/^0+$/.test(units) ? "" : sign) + (fixDigits ?
      padded.slice(0, -fixDigits) + "." + padded.slice(-fixDigits) : padded);
  }
  // Move the decimal point without re-parsing a rounded mantissa. Bound
  // padding to the same order as a Decimal34 coefficient even for bad input.
  const shift = Number.isInteger(engStep) && Math.abs(engStep) <= 10 && first >= 0 ? engStep : 0;
  const scale = mode === "ENG" ? (Math.floor(exponent / 3) - shift) * 3 : exponent;
  return (first < 0 ? "" : sign) + decimal(digits, exponent - scale + 1) + " × 10^" + scale;
}

// An exact engine fraction can be divided into a signed whole part and a proper remainder.
export function textbookMixed(exact) {
  const fraction = /^(-?)(\d+)\/(\d+)$/.exec(exact || "");
  if (!fraction) return null;
  const [, sign, numerator, denominator] = fraction;
  const n = BigInt(numerator),
    d = BigInt(denominator);
  if (d === 0n || n < d) return exact;
  const rest = n % d;
  return sign + String(n / d) + (rest ? " " + rest + "/" + d : "");
}

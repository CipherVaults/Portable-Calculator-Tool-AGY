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

export function textbookExpression(source, editable = false) {
  const raw = String(source || "0");
  if (raw.length > 2048) return bookText(raw);
  const normalized = raw.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  const matches = Array.from(
    normalized.matchAll(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_]+\d*|[^\s]/gu),
  );
  const tokens = matches.map((match) => match[0]);
  // Bound parser recursion and DOM growth even on pasted, unvalidated input.
  if (tokens.length > 256) return bookText(raw);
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
  function read(minPower = 0, depth = 0) {
    if (depth > 32 || pos >= tokens.length) throw new RangeError();
    const begin = pos;
    const first = tokens[pos++];
    let left;
    if (first === "(") {
      const body = read(0, depth + 1);
      if (tokens[pos++] !== ")") throw new RangeError();
      left = bookRow("(", body, ")");
    } else if (first === "-" || first === "+") {
      left = bookRow(first === "-" ? "−" : "+", read(25, depth + 1));
    } else if (/^[a-zA-Z_]/.test(first) && tokens[pos] === "(" && !/^(?:[A-Z]|pi|e|Ans)$/.test(first)) {
      pos++;
      const args = [read(0, depth + 1)];
      while (tokens[pos] === ",") {
        pos++;
        args.push(read(0, depth + 1));
      }
      if (tokens[pos++] !== ")") throw new RangeError();
      left = call(first, args, first + ":" + begin);
    } else if (/^(?:[\d.a-zA-Z_]|π|θ|Σ|□)/u.test(first)) {
      left = bookText(first === "pi" ? "π" : first);
    } else {
      throw new RangeError();
    }
    left = ranged(left, begin, pos, 100);
    if (editable && first === "(") left.dataset.mathGroupBody = "true";
    while (pos < tokens.length) {
      const op = tokens[pos];
      if (op === "!" || op === "%") {
        pos++;
        left = ranged(bookRow(left, op), begin, pos, 60);
        continue;
      }
      if (op === ")" || op === ",") break;
      const power = { "=": 5, "+": 10, "-": 10, "*": 20, "/": 20, "⁄":29, "^": 30, "ᴇ":32 }[op];
      const implicit = power === undefined && /^[\d.(a-zA-Zπθ]/u.test(op);
      if (!implicit && power === undefined) throw new RangeError();
      const p = implicit ? (/^(?:π|pi|e|Ans|[A-Z]|Xbar|R2|FResult|RResult|SimResult|PlyResult)$/.test(op) ? 28 : 24) : power;
      if (p < minPower) break;
      const group = op + ":" + pos;
      if (!implicit) pos++;
      const exponentSlot = op === "ᴇ" && tokens[pos] === "(";
      const right = read(op === "^" ? p : p + 1, depth + 1);
      if (op === "ᴇ") {
        if (exponentSlot) {
          const exponent = lane(right,"exponent",group,1,true);
          // In the stacked entry style the mantissa and power of ten form one
          // visible operand. A sexagesimal suffix supplies its own boundary.
          const value = bookRow(lane(left,"base",group,0), " × 10", el("sup",{},[exponent]));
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
          implicit ? "" : { "=": " = ", "*": " × ", "+": " + ", "-": " − " }[op],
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
    if (name === "log" && args.length === 2)
      return bookRow(
        "log",
        el("sub", {}, [lane(args[1], "log-base", group, 1)]),
        "(",
        lane(args[0], "argument", group, 0),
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
    return (
      sign +
      mantissa.slice(0, point) +
      (mantissa.length > point ? "." + mantissa.slice(point) : "") +
      " × 10^" +
      power
    );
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
  if (round[0] > "5" || (round[0] === "5" && (/[1-9]/.test(round.slice(1)) || units % 2n !== 0n)))
    units++;
  const out = String(units).padStart(7, "0");
  return (units === 0n ? "" : sign) + out.slice(0, -6) + "." + out.slice(-6);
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

import { engineCall } from "../engine.js";
import { scientificErrorMessage } from "./scientific-errors.js";
import { t } from "../i18n.js";

// The repeated ° key delimits degrees, minutes and seconds (guide p. 289).
// Keep the user's source for editing and replay. Only the engine evaluates
// the parenthesized arithmetic, including any exponent and leading sign.
export function sexagesimalInput(source, ans) {
  if (!source.includes("°")) return source;
  const tokens = Array.from(source.matchAll(
    /\[[^\[\]]*\]|(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+|ᴇ(?:[+-]?\d+|\([+-]?\d+\)))?|[A-Za-z_]\w*|[^\s]/gu,
  ));
  const numeric = token => /^[.\d]/.test(token);
  const invalid = () => { throw Error(t("sci.invalid")); };
  let output = "", previous = 0;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i], degrees = first[0];
    if (/^[°′″]$/.test(degrees)) invalid();
    if (tokens[i + 1]?.[0] !== "°") continue;
    if (!numeric(degrees) && (degrees !== "Ans" || ans.endsWith("i"))) invalid();
    if (numeric(tokens[i - 1]?.[0])) invalid();
    i++;
    const parts = [degrees];
    while (numeric(tokens[i + 1]?.[0])) {
      const mark = tokens[i + 2]?.[0];
      const suffix = parts.length === 1 ? "′" : "″";
      if (parts.length >= 3 || (mark !== "°" && mark !== suffix)) invalid();
      parts.push(tokens[i + 1][0]);
      i += 2;
    }
    // A pasted temperature such as 20°C must never become 20 × variable C.
    // Bracketed unit conversions stay intact as single tokens.
    if (/^[CF]$/i.test(tokens[i + 1]?.[0])) invalid();
    const [d, m, s] = parts;
    // In -1°30° the unary sign applies to the whole literal. A negative
    // previous answer already carries its sign inside the Ans binding.
    const sign = d === "Ans" && ans.startsWith("-") ? "-" : "+";
    const rest = s ? "(" + m + "*60+" + s + ")/3600" : m ? m + "/60" : "";
    const component = rest ? d + sign + rest : d;
    output += source.slice(previous, first.index) + "(" + component + ")";
    previous = tokens[i].index + 1;
  }
  return output + source.slice(previous);
}

// Only a final, single capital letter denotes scalar storage. A list destination
// and a bracketed unit conversion belong to their existing evaluators.
export function worksheetStore(source) {
  const match = /(?:→|->)\s*([A-Z])\s*$/.exec(source);
  return match ? { expression: source.slice(0, match.index).trim(), name: match[1], end: match.index } : null;
}

// A user can store the same value twice. Comparing numbers alone would let
// correcting a prior row overwrite that later choice. Record only the names
// changed between each pair of rows, including after the final row. An old
// document cannot establish ownership, even for two identical snapshots.
// Unknown boundaries permit normal replay, but never propagate a new store.
export function worksheetOverrides(rows, saved) {
  if (!Array.isArray(saved) || saved.length !== rows.length) return rows.map(() => null);
  return saved.map(names => typeof names === "string" && /^[A-Z]{0,26}$/.test(names) ? names : null);
}

export function worksheetReplay() {
  const changes = new Map();
  // Calculate privately until every dependent row succeeds. An absent prior
  // value is a deletion when an assignment is removed or retargeted.
  function advance(row, original, writes, following) {
    const now = worksheetStore(row.source)?.name;
    const old = original && worksheetStore(original.source)?.name;
    if (old && old !== now) changes.set(old, row.bindings[old]);
    if (now) changes.set(now, row.value);
    if (!original || !changes.size) return;
    if (writes === null) throw Error(t("sci.replayConflict"));
    for (const name of changes.keys()) {
      const previous = name === old ? original.value : original.bindings[name];
      if (writes.includes(name) || following[name] !== previous) changes.delete(name);
    }
  }
  function bindingsAt(snapshot) {
    const next = { ...snapshot };
    for (const [name, value] of changes) {
      if (value === undefined) delete next[name];
      else next[name] = value;
    }
    return next;
  }
  function commit(symbols) {
    for (const [name, value] of changes) {
      if (value === undefined) symbols.delete(name);
      else symbols.set(name, value);
    }
  }
  return { advance, bindingsAt, commit };
}

// Keep list operands and random state explicit. Every arithmetic operation uses
// the same closed Rust API on desktop and in the offline worker.
const worksheetDecimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
function worksheetArguments(text) {
  const result = [];
  let start = 0,
    depth = 0;
  for (let i = 0; i < text.length; i++) {
    if ("({[".includes(text[i])) depth++;
    if (")}]".includes(text[i])) depth--;
    if (depth < 0) throw Error(t("sci.invalid"));
    if (!depth && text[i] === ",") {
      result.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (depth) throw Error(t("sci.invalid"));
  result.push(text.slice(start).trim());
  return result;
}
const worksheetOperations = {
  "+": "add",
  "-": "subtract",
  "−": "subtract",
  "*": "multiply",
  "×": "multiply",
  "/": "divide",
  "÷": "divide",
  "^": "power",
};
const worksheetListExpression =
  /\{|\bList\s*(?:\d+|Ans)\b|(?:\b(?:Seq|Cuml|Percent|DeltaList|Ran(?:Int|Norm|Bin|List|Samp)#|Pol|Rec|SolveN)|ΔList)\s*\(/i;

// Split at the weakest outer operator. Choosing the last at each precedence
// gives subtraction and division their ordinary left associativity.
function worksheetSplit(input) {
  let depth = 0,
    sum = -1,
    product = -1,
    power = -1,
    previous = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (/\s/.test(ch)) continue;
    if ("({[".includes(ch)) depth++;
    if (")}]".includes(ch)) depth--;
    if (depth < 0) throw Error(t("sci.invalid"));
    if (!depth && Object.hasOwn(worksheetOperations, ch)) {
      const signed = "+-−".includes(ch);
      const inExponent = signed && /[eEᴇ]/.test(input.charAt(i - 1)) && /[\d.]/.test(input.charAt(i - 2));
      const unary = signed && (!previous || "+-−*/×÷^(,{".includes(previous));
      if (!unary && !inExponent) {
        if (signed) sum = i;
        else if (ch === "^") {
          if (power === -1) power = i;
        } else product = i;
      }
    }
    previous = ch;
  }
  if (depth) throw Error(t("sci.invalid"));
  return sum !== -1 ? sum : product !== -1 ? product : power;
}

export async function worksheetCommand(source, { lists, seed, angleUnit, bindings = {} }) {
  const text = source.trim();
  const listNumber = (s) => {
    const id = /^List\s*(2[0-6]|1\d|[1-9]|Ans)$/i.exec(s)?.[1];
    return id?.toLowerCase() === "ans" ? "Ans" : id;
  };
  let destination,
    nextSeed = seed,
    sampled = false;
  const provenance = {};
  const warnings = new Set(), limitations = new Set();
  const assignment = /^(.*?)\s*(?:→|->)\s*(List\s*(?:\d+|Ans))\s*(?:\[(.+)\])?$/i.exec(text);
  const input = assignment ? assignment[1].trim() : text;
  if (assignment) {
    destination = listNumber(assignment[2]);
    if (!destination || destination === "Ans") throw Error(t("sci.invalid"));
  }
  async function calculate(endpoint, request) {
    if (endpoint === "calc.worksheet" && ["sample", "random"].includes(request.action) && request.seed === nextSeed)
      request.seed = Number(BigInt.asUintN(32, BigInt(nextSeed)));
    const response = await engineCall(endpoint, request);
    if (response.ok !== "true") throw Error(scientificErrorMessage(response.error));
    const result = response.result;
    for (const key of ["method","exactness","arithmeticTier"])
      if (result[key] !== undefined) provenance[key] = result[key];
    for (const [key, collected] of [["warnings",warnings],["limitations",limitations]]) {
      for (const item of [result[key] ?? []].flat()) collected.add(typeof item === "string" ? item : JSON.stringify(item));
    }
    if (result.values) result.values = result.values.map(String);
    nextSeed = result.nextSeed ?? result.seed ?? nextSeed;
    if (result.coverage === "sampledWindow") sampled = true;
    return result;
  }
  async function combine(left, right, operation) {
    if (!left || !right || [left, right].some((v) => v.value === undefined && !v.values))
      throw Error(t("sci.invalid"));
    const values = left.values ?? Array(right.values?.length ?? 1).fill(left.value);
    const operand = right.values ?? right.value;
    if (!values.length || (right.values && values.length !== right.values.length))
      throw Error(t("sci.invalid"));
    const result = [];
    if (operation === "power") {
      for (let i = 0; i < values.length; i++) {
        const exponent = right.values ? operand[i] : operand;
        const evaluated = await calculate("calc.scientific.eval", {
          expression: "(" + values[i] + ")^(" + exponent + ")",
          angleUnit,
        });
        result.push(evaluated.value);
      }
      return left.values || right.values ? { values: result } : { value: result[0] };
    }
    // Two 999-element lists of full-precision decimals can exceed the wire
    // request budget. Element-wise operations are independent across chunks.
    for (let i = 0; i < values.length; i += 400) {
      const part = await calculate("calc.worksheet", {
        action: "list",
        operation,
        values: values.slice(i, i + 400),
        operand: right.values ? operand.slice(i, i + 400) : operand,
      });
      result.push(...part.values);
    }
    return left.values || right.values ? { values: result } : { value: result[0] };
  }
  async function resolve(input, depth) {
    if (depth > 48 || !input) throw Error(t("sci.invalid"));
    const child = (s) => resolve(s.trim(), depth + 1);
    async function readList(s) {
      const result = await child(s);
      if (!result?.values) throw Error(t("sci.invalid"));
      return result.values;
    }
    const listExpression = worksheetListExpression.test(input);
    if (listExpression) {
      const at = worksheetSplit(input);
      if (at >= 0 && !(input[at] === "^" && /^[+−-]/.test(input))) {
        const left = await child(input.slice(0, at));
        const right = await child(input.slice(at + 1));
        return combine(left, right, worksheetOperations[input[at]]);
      }
      if (input.startsWith("(") && input.endsWith(")")) return child(input.slice(1, -1));
      if (/^[+−-]/.test(input)) {
        const operand = await child(input.slice(1));
        return input[0] === "+" ? operand : combine({ value: "0" }, operand, "subtract");
      }
      const squareRoot = /^(?:sqrt|√)\s*\((.+)\)$/i.exec(input);
      if (squareRoot) return combine(await child(squareRoot[1]), { value: "0.5" }, "power");
      if (/[²³]$/.test(input)) {
        return combine(await child(input.slice(0, -1)), { value: input.endsWith("²") ? "2" : "3" }, "power");
      }
      const element = /^(List\s*(?:\d+|Ans))\s*\[(.+)\]$/i.exec(input);
      if (element) {
        const data = lists[listNumber(element[1])];
        const position = await elementIndex(element[2], data, depth + 1);
        return { value: String(data[position]) };
      }
      const index = listNumber(input);
      if (index || (input.startsWith("{") && input.endsWith("}"))) {
        const values = index ? lists[index] : worksheetArguments(input.slice(1, -1));
        if (!Array.isArray(values) || values.length > 999 || !values.every((v) => worksheetDecimal.test(v)))
          throw Error(t("sci.invalid"));
        return combine({ values: values.map(String) }, { value: "0" }, "add");
      }
    }
    let request,
      endpoint = "calc.worksheet";
    const call = /^(Seq|Cuml|Percent|ΔList|DeltaList|RanSamp#|RanInt#|RanNorm#|RanBin#|RanList#|Ran#|Pol|Rec|SolveN|Factor)\s*\((.*)\)$/i.exec(input);
    const simplify = /^\(?(-?\d+)\)?\s*\/\s*\(?(-?\d+)\)?\s*(?:▶Simp|Simp)\s*(\d+)?$/i.exec(input);
    if (call) {
      const args = worksheetArguments(call[2]);
      const name = call[1].toLowerCase();
      const arity = {
        seq: [4, 5],
        cuml: [1],
        percent: [1],
        δlist: [1],
        deltalist: [1],
        "ransamp#": [2, 3, 4],
        "ran#": [1],
        "ranint#": [2, 3],
        "rannorm#": [2, 3],
        "ranbin#": [2, 3],
        "ranlist#": [1],
        pol: [2],
        rec: [2],
        solven: [1, 2, 3, 4],
        factor: [1],
      };
      if (!arity[name].includes(args.length)) throw Error(t("sci.invalid"));
      if (name === "seq")
        request = {
          action: "seq",
          expression: args[0].replaceAll("²", "^2").replaceAll("³", "^3")
            .replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-"),
          variable: args[1],
          start: args[2],
          end: args[3],
          step: args[4] ?? "1",
          angleUnit,
        };
      else if (["ranint#", "rannorm#", "ranbin#", "ranlist#", "pol", "rec"].includes(name)) {
        const operands = [];
        for (const arg of args) {
          const item = await child(arg);
          if (!worksheetDecimal.test(item?.value)) throw Error(t("sci.invalid"));
          operands.push(String(item.value));
        }
        const [a, b, count] = operands;
        if (name === "pol" || name === "rec") {
          const polar = name === "pol";
          const pair = await calculate(endpoint, polar
            ? { action: "pol", x: a, y: b, angleUnit }
            : { action: "rec", r: a, theta: b, angleUnit });
          return { values: polar ? [pair.r, pair.theta] : [pair.x, pair.y] };
        }
        const params = {
          "ranint#": { action: "ranInt", min: Number(a), max: Number(b) },
          "rannorm#": { action: "ranNorm", mean: a, sigma: b },
          "ranbin#": { action: "ranBin", n: Number(a), p: b },
          "ranlist#": { action: "ranList" },
        };
        const batch = await calculate(endpoint, {
          ...params[name], seed: nextSeed, count: Number(name === "ranlist#" ? a : count ?? 1),
        });
        return name !== "ranlist#" && count === undefined ? {value: batch.values[0]} : batch;
      } else if (name === "ran#") request = { action: "random", seed: args[0] ? Number(args[0]) : nextSeed };
      else if (name === "ransamp#") {
        const values = await readList(args[0]);
        request = {
          action: "sample",
          seed: args[3] === undefined ? nextSeed : Number(args[3]),
          values,
          count: Number(args[1]),
          replacement: (args[2] ?? "0") === "0",
        };
      } else if (name === "factor") request = { action: "factor", value: Number(args[0]) };
      else if (name === "solven") {
        endpoint = "calc.equation";
        let expression = args[0];
        if (args.length === 2 || args.length === 4) {
          if (!/^[a-z]$/i.test(args[1])) throw Error(t("sci.invalid"));
          expression = expression.replace(/[a-zA-Z_][a-zA-Z_0-9]*/g, (id) =>
            id.toLowerCase() === args[1].toLowerCase() ? "x" : id,
          );
        }
        const sides = expression.split("=");
        if (sides.length === 2) expression = "(" + sides[0] + ")-(" + sides[1] + ")";
        request = {
          action: "solveN",
          expression,
          angleUnit,
          ...(args.length >= 3 ? { a: Number(args.at(-2)), b: Number(args.at(-1)) } : {}),
        };
      } else
        request = {
          action: "list",
          operation: name.endsWith("list") ? "delta" : name,
          values: await readList(args[0]),
        };
    } else if (simplify) {
      if (
        !simplify
          .slice(1)
          .filter(Boolean)
          .every((v) => Number.isSafeInteger(Number(v)))
      )
        throw Error(t("sci.invalid"));
      request = {
        action: "simplify",
        numerator: Number(simplify[1]),
        denominator: Number(simplify[2]),
        divisor: simplify[3] ? Number(simplify[3]) : null,
      };
    } else if (/^Ran#$/i.test(input)) request = { action: "random", seed: nextSeed };
    else if (depth && !listExpression) {
      if (worksheetDecimal.test(input)) return { value: input };
      return calculate("calc.scientific.document", {
        version: 1,
        root: { kind: "expression", source: input },
        angleUnit,
        bindings,
      });
    } else if (listExpression) throw Error(t("sci.invalid"));
    else return null;
    return calculate(endpoint, request);
  }
  async function elementIndex(source, data, depth) {
    const index = Number((await resolve(source, depth))?.value);
    if (!Array.isArray(data) || !Number.isSafeInteger(index) || index < 1 || index > data.length)
      throw Error(t("sci.invalid"));
    return index - 1;
  }
  const r = await resolve(input, assignment?.[3] ? 1 : 0);
  if (!r) return null;
  let destinationValues = r.values;
  if (assignment?.[3]) {
    if (r.value === undefined || r.values) throw Error(t("sci.invalid"));
    const data = lists[destination];
    const index = await elementIndex(assignment[3], data, 1);
    destinationValues = data.slice();
    destinationValues[index] = String(r.value);
  }
  let display;
  if (r.values) display = "{" + r.values.join(", ") + "}";
  else if (r.factors) display = r.factors.map(([p, n]) => p + (n > 1 ? "^" + n : "")).join(" × ");
  else if (r.divisor !== undefined) display = r.numerator + "/" + r.denominator;
  else display = r.value;
  if (destination && !destinationValues) throw Error(t("sci.invalid"));
  return {
    display,
    value: r.value,
    seed: nextSeed,
    destination,
    destinationValues,
    values: r.values,
    sampled,
    ...provenance, warnings:[...warnings], limitations:[...limitations],
  };
}

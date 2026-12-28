// SolveN(f(x) [= right side] [, variable] [, lower, upper]) in Calculate.
//
// The roots come from the engine's calc.equation solveN. This module reads the
// command, gives both limits their 34-digit value, and checks what comes back:
//   certified  a polynomial of degree four or less. The engine proves how many
//              real roots there are, so the list is complete.
//   sampled    everything else. The engine looks for roots between sample points,
//              so a root can be missing. The caller must always say that.
// Every sampled root is tried again in Calculate's own evaluator. No DOM, no
// texts: failures carry a message key, or the engine's own error.

export class SolveNError extends Error {
  constructor(key, { cause = null, name } = {}) {
    super(cause?.message ?? key);
    this.key = key;
    this.cause = cause;
    this.vars = name === undefined ? {} : { name };
  }
}
const solveNFail = (key, details) => { throw new SolveNError(key, details); };

// ---- Decimals as n × 10^e -------------------------------------------------
const SOLVE_N_DIGITS = 34;
const solveNAbs = n => n < 0n ? -n : n;
function solveNRead(text) {
  const m = /^([+-]?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(String(text));
  if (!m || !(m[2] + m[3])) return null;
  const n = BigInt(m[2] + m[3]);
  return solveNTrim({ n: m[1] === "-" ? -n : n, e: Number(m[4] ?? 0) - m[3].length });
}
function solveNTrim({ n, e }) {
  if (n === 0n) return { n, e: 0 };
  const digits = String(n), zeros = /0*$/.exec(digits)[0].length;
  return zeros ? { n: BigInt(digits.slice(0, digits.length - zeros)), e: e + zeros } : { n, e };
}
function solveNRound(d, digits = SOLVE_N_DIGITS) {
  const drop = String(solveNAbs(d.n)).length - digits;
  if (drop <= 0) return d;
  const unit = 10n ** BigInt(drop), half = unit / 2n;
  return solveNTrim({ n: (d.n + (d.n < 0n ? -half : half)) / unit, e: d.e + drop });
}
function solveNAdd(a, b) {
  if (a.n === 0n) return b;
  if (b.n === 0n) return a;
  // A term far below the last digit of the other cannot change it.
  const top = d => d.e + String(solveNAbs(d.n)).length;
  if (Math.abs(top(a) - top(b)) > 200) return top(a) > top(b) ? a : b;
  const e = Math.min(a.e, b.e);
  return solveNTrim({ n: a.n * 10n ** BigInt(a.e - e) + b.n * 10n ** BigInt(b.e - e), e });
}
const solveNMinus = (a, b) => solveNAdd(a, { n: -b.n, e: b.e });
const solveNSign = d => d.n === 0n ? 0 : d.n < 0n ? -1 : 1;
const solveNFrom = value => solveNRead(String(value));
const solveNNumber = d => Number(d.n + "e" + d.e);
// a / b as a number, also where both are far below the smallest binary64 value.
function solveNRatio(a, b) {
  return Number(a.n) / Number(b.n) * 10 ** (a.e - b.e);
}
// The engine's own way of writing a decimal: 0.000001, 1e-7, 1.5e+40.
export function solveNText(d) {
  if (d.n === 0n) return "0";
  const sign = d.n < 0n ? "-" : "", digits = String(solveNAbs(d.n)), top = d.e + digits.length - 1;
  if (top < -6 || top >= SOLVE_N_DIGITS)
    return sign + digits[0] + (digits.length > 1 ? "." + digits.slice(1) : "") + "e" + (top < 0 ? "" : "+") + top;
  if (d.e >= 0) return sign + digits + "0".repeat(d.e);
  if (top < 0) return sign + "0." + "0".repeat(-top - 1) + digits;
  return sign + digits.slice(0, top + 1) + "." + digits.slice(top + 1);
}

// ---- Reading the expression -----------------------------------------------
// A decimal literal is one token, with its power of ten: 3e2. When E or e is the
// variable, 3E+2 means 3 times E plus 2. Without a sign 3E2 is still 300.
const SOLVE_N_TOKEN = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|\s+|[^]/gu;
const SOLVE_N_TOKEN_E = /(?:\d+\.?\d*|\.\d+)(?:[eE]\d+)?|[A-Za-z_][A-Za-z_0-9]*|\s+|[^]/gu;
const solveNTokens = (source, pattern = SOLVE_N_TOKEN) => source.match(pattern) ?? [];
const solveNPlain = source => source.replaceAll("×", "*")
  .replaceAll("·", "*").replaceAll("÷", "/").replaceAll("−", "-")
  .replace(/ᴇ\s*\(\s*([+-]?\d+)\s*\)/g, "ᴇ$1").replace(/((?:^|[^\w.])(?:\d+\.?\d*|\.\d+))ᴇ([+-]?\d+)/g, "$1e$2");

// The variable is x unless the command names a letter. T and t can both be in
// use: only the one that is written there is solved for, the other is a value.
function solveNVariable(names, given) {
  const other = v => v === v.toLowerCase() ? v.toUpperCase() : v.toLowerCase();
  const v = given ?? "x";
  return names.includes(v) || !names.includes(other(v)) ? v : other(v);
}

// Polynomials with exact rational coefficients, lowest power first. Anything
// that is not plainly such a polynomial gives null and is left to the engine.
const solveNGcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
function solveNFraction(n, d = 1n) {
  if (d < 0n) { n = -n; d = -d; }
  const g = solveNGcd(solveNAbs(n), d) || 1n;
  return { n: n / g, d: d / g };
}
const solveNPlus = (a, b) => solveNFraction(a.n * b.d + b.n * a.d, a.d * b.d);
const solveNTimes = (a, b) => solveNFraction(a.n * b.n, a.d * b.d);
const SOLVE_N_ZERO = { n: 0n, d: 1n };
const solveNExact = d => Math.abs(d.e) > 400 ? null
  : d.e >= 0 ? solveNFraction(d.n * 10n ** BigInt(d.e)) : solveNFraction(d.n, 10n ** BigInt(-d.e));

// With bulk every sign counts as plus. That gives the size of the terms before
// they cancel, which is what rounding is measured against.
export function solveNPolynomial(source, variable, bindings = {}, bulk = false) {
  const tokens = solveNTokens(solveNPlain(source)).filter(token => token.trim());
  let at = 0, work = 0;
  const bail = () => { throw new RangeError(); };
  const clean = p => {
    while (p.length && p.at(-1).n === 0n) p.pop();
    if (p.length > 5 || ++work > 2000 || p.some(c => solveNAbs(c.n) > 10n ** 400n || c.d > 10n ** 400n)) bail();
    return p;
  };
  const add = (a, b, sign) => bulk && sign < 0n ? add(a, b, 1n) : clean(Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
    solveNPlus(a[i] ?? SOLVE_N_ZERO, solveNTimes(b[i] ?? SOLVE_N_ZERO, { n: sign, d: 1n }))));
  const multiply = (a, b) => {
    if (!a.length || !b.length) return [];
    if (a.length + b.length > 6) bail();
    const out = Array(a.length + b.length - 1).fill(SOLVE_N_ZERO);
    a.forEach((x, i) => b.forEach((y, j) => { out[i + j] = solveNPlus(out[i + j], solveNTimes(x, y)); }));
    return clean(out);
  };
  function power(base, exponent) {
    if (exponent.length > 1 || (exponent[0] && exponent[0].d !== 1n)) bail();
    let n = Number(exponent[0]?.n ?? 0n);
    if (Math.abs(n) > 64 || (!base.length && n <= 0)) bail();
    if (n < 0) {
      if (base.length !== 1) bail();
      base = [solveNFraction(base[0].d, base[0].n)];
      n = -n;
    }
    let out = [{ n: 1n, d: 1n }];
    for (; n > 0; n--) out = multiply(out, base);
    return out;
  }
  // The same order as Calculate: a power, then a product without a sign (2x),
  // then × and ÷, then + and −. So 1/2x is 1/(2x), and −x^2 is −(x^2).
  function atom() {
    const token = tokens[at++];
    if (token === "(") {
      const inner = sum(0);
      if (tokens[at++] !== ")") bail();
      return inner;
    }
    if (/^[\d.]/.test(token ?? "")) {
      const value = solveNExact(solveNRead(token));
      return value ? clean([value]) : bail();
    }
    if (token === variable) return [SOLVE_N_ZERO, { n: 1n, d: 1n }];
    const bound = /^(?:[A-Z]|Ans)$/.test(token ?? "") && typeof bindings[token] === "string" ? solveNRead(bindings[token]) : null;
    const value = bound && solveNExact(bound);
    return value ? clean([bulk ? { n: solveNAbs(value.n), d: value.d } : value]) : bail();
  }
  // ² and ³ belong to what stands right before them: 2²³ is (2²)³ = 64.
  function raised() {
    let left = atom();
    for (; /^[²³]$/.test(tokens[at] ?? ""); at++) left = power(left, [{ n: tokens[at] === "²" ? 2n : 3n, d: 1n }]);
    return left;
  }
  function sum(min, depth = 0) {
    if (depth > 60 || ++work > 2000) bail();
    let left;
    if (tokens[at] === "-" || tokens[at] === "+") {
      const sign = tokens[at++] === "-" ? -1n : 1n;
      left = add([], sum(3, depth + 1), sign);
    } else left = raised();
    for (;;) {
      const op = tokens[at];
      const implied = op !== undefined && /^(?:\(|[A-Za-z_])/.test(op);
      const level = implied ? 3 : op === "+" || op === "-" ? 1 : op === "*" || op === "/" ? 2 : op === "^" ? 4 : 0;
      if (!level || level < min) return left;
      if (!implied) at++;
      const right = sum(op === "^" ? 4 : level + 1, depth + 1);
      if (op === "+" || op === "-") left = add(left, right, op === "+" ? 1n : -1n);
      else if (op === "/") {
        if (right.length !== 1) bail();
        left = multiply(left, [solveNFraction(right[0].d, right[0].n)]);
      } else left = op === "^" ? power(left, right) : multiply(left, right);
    }
  }
  try {
    const result = sum(0);
    if (at !== tokens.length) return null;
    if (bulk) return result;
    // Whole numbers without a common factor. This changes no root.
    const scale = result.reduce((m, c) => m / solveNGcd(m, c.d) * c.d, 1n);
    const whole = result.map(c => c.n * (scale / c.d));
    const common = whole.reduce((g, c) => solveNGcd(g, solveNAbs(c)), 0n) || 1n;
    return { rational: result, whole: whole.map(c => c / common), bulk: solveNPolynomial(source, variable, bindings, true) ?? [] };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
// The exact value at a decimal, up to a positive factor.
function solveNAt(whole, { n, e }) {
  const top = e < 0 ? 10n ** BigInt(-e) : 1n, x = e < 0 ? n : n * 10n ** BigInt(e);
  let total = 0n, scale = 1n;
  for (let i = whole.length - 1; i >= 0; i--) {
    total = total * x + whole[i] * scale;
    scale *= top;
  }
  return total;
}

// The same polynomial with every repeated root once: p / gcd(p, p′).
function solveNSimple(whole) {
  const trim = p => { while (p.length && p.at(-1) === 0n) p.pop(); return p; };
  const primitive = p => {
    const g = p.reduce((g, c) => solveNGcd(g, solveNAbs(c)), 0n) || 1n;
    return p.map(c => c / g);
  };
  const divide = (p, q) => {
    const rest = [...p], out = [];
    for (let k = p.length - q.length; k >= 0; k--) {
      const lead = rest[k + q.length - 1];
      for (let i = 0; i < rest.length; i++) rest[i] *= q.at(-1);
      for (let i = 0; i < out.length; i++) out[i] *= q.at(-1);
      out.unshift(lead);
      q.forEach((c, i) => { rest[k + i] -= lead * c; });
    }
    return { out: primitive(out), rest: primitive(trim(rest)) };
  };
  let a = whole, b = primitive(solveNSlope(whole));
  while (b.length > 1) [a, b] = [b, divide(a, b).rest];
  return b.length || a.length < 2 ? whole : divide(whole, a).out;
}
const solveNSlope = whole => whole.slice(1).map((c, i) => c * BigInt(i + 1));
const solveNHalf = (a, b) => { const sum = solveNAdd(a, b); return solveNTrim({ n: sum.n * 5n, e: sum.e - 1 }); };

// The engine has counted the roots and gives each one nearly right. Exact signs
// must confirm that count: the polynomial has to change sign between neighbours.
// Then each root is worked out to 50 digits inside its own part, or null.
function solveNPlaces(whole, near) {
  const simple = solveNSimple(whole), slope = solveNSlope(simple);
  // No root lies further out than this (Cauchy's bound).
  const far = simple.reduce((m, c) => Math.max(m, String(solveNAbs(c)).length), 1) + 1;
  const walls = [{ n: -1n, e: far }, ...near.slice(1).map((x, i) => solveNHalf(near[i], x)), { n: 1n, e: far }];
  const signs = walls.map(x => solveNSign({ n: solveNAt(simple, x) }));
  if (!near.length) return signs[0] === signs[1] ? [] : null;
  if (signs.some((sign, i) => !sign || sign === signs[i - 1])) return null;
  return near.map((start, i) => {
    let lo = walls[i], hi = walls[i + 1], x = start;
    if (simple[0] === 0n && lo.n < 0n && hi.n > 0n) return { n: 0n, e: 0 };
    for (let k = 0; k < 600; k++) {
      const y = solveNAt(simple, x), rise = solveNAt(slope, x);
      if (y === 0n) return x;
      if (solveNSign({ n: y }) === signs[i]) lo = x;
      else hi = x;
      let next = null;
      if (rise !== 0n) {
        // solveNAt scales the polynomial by one power of ten more than its slope.
        const step = { n: -y * 10n ** 60n / rise, e: Math.min(x.e, 0) - 60 };
        next = solveNRound(solveNAdd(x, solveNTrim(step)), 50);
        const moved = solveNMinus(next, x);
        if (moved.n === 0n || Math.abs(solveNRatio(moved, next)) < 1e-46) return next;
      }
      const inside = next && solveNMinus(next, lo).n > 0n && solveNMinus(hi, next).n > 0n;
      x = inside ? next : solveNRound(solveNHalf(lo, hi), 50);
    }
    return null;
  });
}

// ---- Solving --------------------------------------------------------------
// ask(operation, request) returns the engine's envelope.
// value(text) returns the 34-digit decimal of a limit, or throws.
// The work has a limit, and nothing goes on after the answer or a refusal.
const SOLVE_N_WORK = 60000;
// The app's engine takes a limited number of questions at once and refuses more.
const SOLVE_N_ASKED = 24;
export async function solveN(args, { ask: engine, ...rest }) {
  let work = 0, asked = 0;
  const waiting = [];
  const ask = async (operation, request) => {
    if (++work > SOLVE_N_WORK) solveNFail("sci.solveMany");
    // Without a worker the engine answers at once. Let the page breathe.
    if (work % 2000 === 0) await new Promise(resolve => setTimeout(resolve));
    if (asked < SOLVE_N_ASKED) asked++;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      if (work === Infinity) solveNFail("sci.solveMany");
      return await engine(operation, request);
    } finally {
      // The next one in line takes this place.
      const next = waiting.shift();
      if (next) next();
      else asked--;
    }
  };
  try {
    return await solveNCommand(args, { ask, ...rest });
  } finally {
    work = Infinity;
  }
}
async function solveNCommand(args, { ask, value, bindings = {}, angleUnit }) {
  const [body, named] = args.length === 2 || args.length === 4 ? args : [args[0], undefined];
  if (named !== undefined && !/^[A-Za-z]$/.test(named)) solveNFail("sci.invalid");
  const sides = body.split("=");
  if (sides.length > 2 || sides.some(side => !side.trim())) solveNFail("sci.invalid");
  const source = sides.length === 2 ? "(" + sides[0] + ")-(" + sides[1] + ")" : body;
  const tokens = solveNTokens(source, /^[eE]$/.test(named ?? "") ? SOLVE_N_TOKEN_E : SOLVE_N_TOKEN);
  const variable = solveNVariable(tokens.filter(token => /^[A-Za-z]$/.test(token)), named);
  let limits = null;
  if (args.length >= 3) {
    limits = [];
    for (const text of args.slice(-2)) {
      const limit = solveNRead(await value(text));
      if (!limit) solveNFail("sci.invalid");
      // A calculated limit carries the rounding of its calculation.
      const typed = /^[-−+\s]*(?:\d+\.?\d*|\.\d+)(?:[eEᴇ]\(?[-−+]?\d+\)?)?\s*$/.test(text);
      limits.push({ ...solveNRound(limit), slack: typed ? 4e-33 : 1e-30 });
    }
    if (solveNSign(solveNMinus(limits[1], limits[0])) <= 0) solveNFail("sci.solveOrder");
  }
  const numbers = Object.fromEntries(Object.entries(bindings).filter(([name, v]) =>
    /^(?:[A-Z]|Ans)$/.test(name) && name !== variable && typeof v === "string" && solveNRead(v)));

  // Without a value a letter is refused, as anywhere else in Calculate. The engine's
  // search reads X as x, so an X without a value would quietly become the unknown.
  // A longer name before a bracket is a function. A single letter never is.
  const written = tokens.filter(token => token.trim());
  const missing = written.find((token, i) => /^[A-Za-z_θ]/.test(token) && token !== variable &&
    !(token.length > 1 && written[i + 1] === "(") &&
    !Object.hasOwn(numbers, token) && !/^(?:[eE]|pi|PI|Pi|Ans|ans)$/.test(token));
  if (missing) solveNFail("sci.nameFirst", { name: missing });

  // Calculate's evaluator only takes capital letters as names of values, so
  // the variable borrows one that the expression doesn't use.
  const letter = [..."XYZTUVWABCDFGHJKLMNOPQRS"].find(c => c === variable || !tokens.includes(c));
  const formula = tokens.map(token => token === variable ? letter : token).join("");
  const within = text => tokens.map(token => token === variable ? "(" + text + ")" : token).join("");
  const known = Object.fromEntries(Object.entries(numbers).filter(([name]) => name !== letter));
  async function evaluate(x) {
    const reply = await ask("calc.scientific.document", { version: 1, root: { kind: "expression", source: formula },
      bindings: { ...known, [letter]: solveNText(x) }, angleUnit, requestedRepresentation: "decimal" });
    if (reply.ok !== "true") {
      // Only "no value here" is an answer. A failing engine is not.
      if (reply.error?.code !== "domain_error") solveNFail(null, { cause: reply.error });
      return { error: reply.error };
    }
    const y = solveNRead(reply.result.value);
    return y ? { y, sign: solveNSign(y), proven: reply.result.exact === "0", exact: reply.result.exact } : { error: null };
  }
  // Has the function no value at a number itself, such as 1/3 or 2π?
  async function missingAt(text) {
    const reply = await ask("calc.scientific.document", { version: 1, root: { kind: "expression", source: within(text) },
      bindings: known, angleUnit, requestedRepresentation: "decimal" });
    if (reply.ok !== "true" && reply.error?.code !== "domain_error") solveNFail(null, { cause: reply.error });
    return reply.ok !== "true";
  }
  // What the numerical search reads: x, and every stored value as a number.
  const plain = solveNTokens(solveNPlain(formula)).map(token => token === letter ? "x"
    : Object.hasOwn(known, token) ? "(" + solveNText(solveNRead(known[token])) + ")" : token).join("");
  const context = { ask, evaluate, missingAt, plain, angleUnit, limits };

  const polynomial = await solveNChecked(solveNPolynomial(formula, letter, known), evaluate);
  if (polynomial) {
    if (!polynomial.whole.length) solveNFail("sci.solveEvery");
    const roots = await solveNCertified(polynomial.whole, context);
    if (roots) return solveNReply(roots, false);
  }
  // A missing letter or a slip in the formula comes first, in Calculate's words.
  const trial = await evaluate(solveNRead("0.7316"));
  if (SOLVE_N_UNREAD.test(trial.error?.message ?? "")) {
    const own = await ask("calc.equation", { action: "solveN", expression: plain, a: 0, b: 1, angleUnit });
    if (own.ok !== "true") solveNFail(null, { cause: trial.error });
  }
  if (!limits) solveNFail("sci.solveLimits");
  return solveNReply(await solveNSearch(context), true);
}

function solveNReply(roots, sampled) {
  return {
    values: roots.map(root => solveNText(root.x)),
    sampled,
    coverage: sampled ? "sampledWindow" : "certifiedRealRootCount",
    method: sampled ? "sampled_root_search" : "certified_real_roots",
    arithmeticTier: sampled ? "mixed" : "decimal34",
    exactness: !sampled && roots.every(root => root.proven) ? "exact" : "approximate",
  };
}

// The reader above must agree with Calculate's evaluator at ten points before
// anything is built on it. Near 0 the low powers show, far out the high ones.
async function solveNChecked(polynomial, evaluate) {
  if (!polynomial) return null;
  for (const text of ["0", "1", "-2", "3", "0.5", "-7.25", "1e-15", "-1e-30", "1e15", "-1e30"]) {
    const point = solveNRead(text), p = solveNExact(point), got = await evaluate(point);
    if (got.error !== undefined) return null;
    let want = SOLVE_N_ZERO, size = SOLVE_N_ZERO, power = { n: 1n, d: 1n };
    for (let i = 0; i < Math.max(polynomial.rational.length, polynomial.bulk.length); i++) {
      const terms = [polynomial.rational, polynomial.bulk].map(list => solveNTimes(list[i] ?? SOLVE_N_ZERO, power));
      want = solveNPlus(want, terms[0]);
      for (const term of terms) size = solveNPlus(size, { n: solveNAbs(term.n), d: term.d });
      power = solveNTimes(power, p);
    }
    const y = solveNExact(got.y);
    if (!y) return null;
    const off = solveNPlus(want, { n: -y.n, d: y.d });
    if (solveNAbs(off.n) * size.d * 10n ** 30n > size.n * off.d) return null;
  }
  return polynomial;
}

// Is a root inside the limits? One that agrees with a limit up to rounding lies
// at it.
function solveNInside(x, limits) {
  if (!limits) return true;
  return [[x, limits[0], limits[0]], [limits[1], x, limits[1]]].every(([high, low, limit]) => {
    const gap = solveNMinus(high, low);
    if (gap.n >= 0n) return true;
    return low.n !== 0n && high.n !== 0n && Math.abs(solveNRatio(gap, low)) <= limit.slack;
  });
}

async function solveNCertified(whole, { ask, angleUnit, limits }) {
  if (whole.length === 1) return [];
  if (whole.some(c => String(solveNAbs(c)).length > SOLVE_N_DIGITS)) return null;
  const expression = whole.map((c, i) => "(" + c + ")" + (i ? "*x^" + i : "")).join("+");
  const reply = await ask("calc.equation", { action: "solveN", expression, angleUnit });
  // Too large to certify, or inconclusive: the numerical search can still help.
  if (reply.ok !== "true" || reply.result.coverage !== "certifiedRealRootCount") return null;
  const places = solveNPlaces(whole, reply.result.values.map(solveNRead).sort((a, b) => solveNSign(solveNMinus(a, b))));
  if (!places || places.includes(null)) return null;
  return places.filter(x => solveNInside(x, limits)).map(x => {
    const shown = solveNRound(x);
    return { x: shown, proven: solveNAt(whole, shown) === 0n };
  });
}

// In a long list each root is only checked, not worked out to 34 digits.
const SOLVE_N_MANY = 128;
const SOLVE_N_LIST = 999;
// The evaluator could not read the formula. Its other errors only say that the
// function has no value at one point.
const SOLVE_N_UNREAD = /^(?:Un(?:known|bound|expected|closed)|Expected|Incomplete|Use an operator|Remove the extra|Function '|Expression )/;
const SOLVE_N_REFUSALS = new Map([
  ["The zero set is not isolated at the sampling resolution.", "sci.solvePlateau"],
  ["Too many roots in this domain.", "sci.solveMany"],
]);
async function solveNSearch(context) {
  const { ask, evaluate, plain, angleUnit, limits } = context;
  const [a, b] = limits.map(solveNNumber), span = b - a;
  // Limits that are the same number in binary64, or too far apart for it.
  if (!Number.isFinite(span) || !(span > 0)) solveNFail("sci.solveMany");
  // The factor keeps a polynomial that cannot be certified in the numerical search.
  const expression = "(" + plain + ")*exp(0)";
  // One pass can miss a root that falls on a sample point or on a limit. Look
  // again on two unequal parts, and once from just outside to just outside.
  const middle = a + span * 0.3819660112501051, edge = span / 512;
  const found = new Set();
  async function pass(lo, hi, extra = false) {
    if (!(lo < hi)) return;
    const reply = await ask("calc.equation", { action: "solveN", expression, a: lo, b: hi, angleUnit });
    if (reply.ok !== "true") {
      const key = SOLVE_N_REFUSALS.get(reply.error?.message) ?? null;
      // Another look can be too close for binary64. The first pass still stands.
      if (extra && key) return;
      solveNFail(key, { cause: reply.error });
    }
    for (const x of reply.result.values) found.add(Number(x));
  }
  await pass(a, b);
  const once = found.size;
  for (const [lo, hi] of [[a, middle], [middle, b], [a - edge, b + edge]]) await pass(lo, hi, true);
  // A curve that is faster than the samples gives other roots each time. Part of
  // a long list would look like the whole.
  if (found.size > 1.5 * once + 64) solveNFail("sci.solveMany");
  // Several roots can lie between two sample points. Look closely around each one.
  // The engine sees where a curve crosses 0, but often not where it only touches
  // it, such as sin(x) = 1.
  for (const x of await solveNDips(a, b, evaluate)) found.add(x);
  const step = span / 1024;
  if (found.size <= SOLVE_N_MANY)
    for (const x of [...found]) await pass(Math.max(a - edge, x - step), Math.min(b + edge, x + step), true);
  const starts = [...found].sort((x, y) => x - y), roots = [];
  // Starts far closer than the samples are one root seen through rounding, such
  // as (x − 1)^5 written out. They have to be worked out, however many there are.
  const many = starts.length > SOLVE_N_MANY && starts.every((x, i) => !i || x - starts[i - 1] > span * 1e-5 ||
    x - starts[i - 1] <= Math.abs(x) * 1e-12);
  for (const x of [...limits, ...await solveNEdges(a, b, evaluate)]) {
    if (!solveNInside(x, limits)) continue;
    const root = await solveNZero(x, solveNNumber(x), span, context);
    if (root) roots.push(root);
  }
  const spots = [];
  for (const x of starts) {
    if (!many && x - spots.at(-1)?.at(-1) <= span * 6e-4) spots.at(-1).push(x);
    else spots.push([x]);
  }
  const list = [];
  for (const spot of spots) list.push(...spot.length > 24 ? await solveNSpot(spot, span, evaluate) : spot);
  let next = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < list.length) {
      const root = await solveNConfirm(list[next++], span, context, many);
      if (root && solveNInside(root.x, limits)) roots.push(root);
    }
  }));
  roots.sort((p, q) => solveNSign(solveNMinus(p.x, q.x)));
  const groups = [];
  for (const root of roots) {
    const before = groups.at(-1)?.at(-1);
    if (before && await solveNSame(before, root, span, evaluate, many)) groups.at(-1).push(root);
    else groups.push([root]);
  }
  // A list holds 999 values. More could neither be stored nor saved.
  if (groups.length > SOLVE_N_LIST) solveNFail("sci.solveMany");
  const merged = [];
  for (const group of groups) {
    const one = many ? group[0] : await solveNMerge(group, span, context), last = merged.at(-1);
    // Two flat parts of one root can end on the same number.
    if (!last || Math.abs(solveNNumber(solveNMinus(one.x, last.x))) > Math.max(one.wide ?? 0, last.wide ?? 0)) merged.push(one);
  }
  return merged;
}

// Many starts in one spot are usually one flat root, where binary64 sees only
// rounding. The 34-digit evaluator still sees on which side of zero each part
// lies. Gives one start for each crossing, or the lowest point.
async function solveNSpot(spot, span, evaluate) {
  const [a, b] = [spot[0], spot.at(-1)], margin = (b - a) * 0.02;
  const parts = Math.min(400, 2 * spot.length);
  const points = Array.from({ length: parts + 1 }, (_, i) => solveNFrom(a - margin + (b - a + 2 * margin) * i / parts));
  const seen = await Promise.all(points.map(evaluate)), starts = [];
  for (let i = 0; i <= parts; i++) {
    if (seen[i].sign === 0) starts.push(solveNNumber(points[i]));
    else if (i && seen[i].sign * seen[i - 1].sign < 0) {
      const x = await solveNHalve(points[i - 1], points[i], Math.max(Math.abs(b), span * 1e-6), evaluate);
      if (x) starts.push(solveNNumber(x));
    }
  }
  // A crossing for every third start: a fast curve and not one root.
  if (starts.length > spot.length / 3) return spot;
  if (starts.length) return starts;
  const low = seen.reduce((best, at, i) => at.y && (best < 0 || Math.abs(solveNRatio(at.y, seen[best].y)) < 1) ? i : best, -1);
  return low < 0 ? [] : [solveNNumber(points[low])];
}

// Halves a bracket whose ends have different signs. Null at a gap.
async function solveNHalve(lo, hi, size, evaluate) {
  const left = (await evaluate(lo)).sign;
  for (let i = 0; i < 120; i++) {
    const middle = solveNRound(solveNHalf(lo, hi)), at = await evaluate(middle);
    if (at.error !== undefined) return null;
    if (at.sign === 0) return middle;
    if (at.sign === left) lo = middle;
    else hi = middle;
    if (Math.abs(solveNNumber(solveNMinus(hi, lo))) <= size * 1e-33) break;
  }
  return hi;
}

// Are two neighbours one root? They are if the function between them is only
// rounding: a tiny step there changes its value by more than one percent.
async function solveNSame(p, q, span, evaluate, many) {
  const apart = solveNNumber(solveNMinus(q.x, p.x)), size = Math.max(Math.abs(solveNNumber(q.x)), span * 1e-6);
  if (apart <= Math.max(p.blur, q.blur) * size) return true;
  if (many || apart > size * 1e-2) return false;
  const between = part => evaluate(solveNRound(solveNAdd(p.x, solveNFrom(apart * part))));
  const [at, ...near] = await Promise.all([0.3812345678912345, 0.3813345678, 0.3810345679, 0.3815345671, 0.3808345673, 0.3817345677, 0.3806345671].map(between));
  if (!at.y || near.some(side => !side.y)) return false;
  return at.sign === 0 || near.some(side => Math.abs(solveNRatio(solveNMinus(side.y, at.y), at.y)) > 0.01);
}

// One root for a group, with no more digits than the function supports there: a
// root such as (x − 1)^5 written out is flat, and rounding hides where it ends.
// A short decimal in that part which gives exactly 0 is the root.
async function solveNMerge(group, span, { evaluate, limits }) {
  const sharp = Math.min(...group.map(one => one.blur)), best = group.filter(one => one.blur === sharp);
  const root = group.find(one => one.proven) ?? best[best.length >> 1];
  if (root.proven || (root.blur >= 1e-12 && !root.zero)) return root;
  const at = solveNNumber(root.x), size = Math.max(Math.abs(at), span * 1e-6);
  const beside = d => evaluate(solveNRound(solveNAdd(root.x, solveNFrom(d * size))));
  // A tenth of a thousandth further on, a function above its rounding hardly
  // moves. The long decimals matter: the evaluator works out short ones exactly.
  const rough = async d => {
    const [y, ...near] = await Promise.all([1.0234567891234567, 1.0235591347, 1.0232520977, 1.0237638261, 1.0230474064,
      1.0239685175, 1.0228427151].map(k => beside(d * k)));
    return !y.y || y.sign === 0 || near.some(side => !side.y || Math.abs(solveNRatio(solveNMinus(side.y, y.y), y.y)) > 0.02);
  };
  if (!await rough(1e-18) && !await rough(-1e-18)) return root;
  let digits = 4;
  while (digits < 18 && !await rough(10 ** -digits) && !await rough(-(10 ** -digits))) digits++;
  const wide = size * 10 ** (1 - digits);
  const shorts = [0, 4, 6, 8, 10, 12, 15].map(d => d ? solveNRound(root.x, d) : solveNFrom(0))
    .filter(c => Math.abs(solveNNumber(solveNMinus(c, root.x))) <= wide && solveNInside(c, limits));
  for (const c of shorts) if ((await evaluate(c)).sign === 0) return { ...root, x: c, wide };
  const short = solveNRound(root.x, digits);
  return { ...root, x: solveNInside(short, limits) ? short : root.x, wide };
}

// Points where |f| dips towards 0 without a change of sign, from 256 samples.
async function solveNDips(a, b, evaluate) {
  const parts = 256, part = (b - a) / parts, at = x => evaluate(solveNFrom(x)), dips = [];
  const seen = await Promise.all(Array.from({ length: parts + 1 }, (_, i) => at(i === parts ? b : a + part * i)));
  for (let i = 1; i < parts && dips.length < 32; i++) {
    const [l, m, r] = [seen[i - 1], seen[i], seen[i + 1]];
    if (!l.sign || l.sign !== m.sign || r.sign !== m.sign) continue;
    if (Math.abs(solveNRatio(m.y, l.y)) > 1 || Math.abs(solveNRatio(m.y, r.y)) >= 1) continue;
    const x = await solveNLowest(at, a + part * (i - 1), a + part * (i + 1), 14), low = await at(x);
    // A dip that stays well above 0 is no root.
    if (low.sign !== undefined && Math.abs(solveNRatio(low.y, l.y)) < 1e-2 && Math.abs(solveNRatio(low.y, r.y)) < 1e-2)
      dips.push(await solveNLowest(at, x - part * 3e-3, x + part * 3e-3, 24));
  }
  return dips;
}

// Where the function begins or stops having a value, such as 2 for √(x − 2). The
// search sees no change of sign there. Short decimals only; gaps can be missed.
async function solveNEdges(a, b, evaluate) {
  const parts = 48, defined = async x => (await evaluate(solveNFrom(x))).error === undefined;
  const points = Array.from({ length: parts + 1 }, (_, i) => i === parts ? b : a + (b - a) * i / parts);
  const states = await Promise.all(points.map(defined)), edges = [];
  for (let i = 1; i <= parts && edges.length < 32; i++) {
    if (states[i] === states[i - 1]) continue;
    let lo = points[i - 1], hi = points[i];
    for (let k = 0; k < 60; k++) {
      const x = lo + (hi - lo) / 2;
      if (x === lo || x === hi) break;
      if (await defined(x) === states[i - 1]) lo = x;
      else hi = x;
    }
    // Next to 0 the last step is tiny, but it is never 0 itself.
    const near = Math.abs(lo) + Math.abs(hi) < (b - a) * 1e-12 ? 0 : hi;
    for (const digits of [16, 12]) edges.push(solveNRound(solveNFrom(near), digits));
  }
  return edges;
}

// A decimal at which the function is 0 to 34 digits, or null.
async function solveNZero(c, start, span, { evaluate, limits }, blur = 1e-25) {
  const at = await evaluate(c);
  if (at.sign !== 0) return null;
  // A function that stays 0 beside this point has no separate root here. Two
  // points on one side, because another root can lie at one of them.
  const d = Math.max(Math.abs(start), span * 1e-6) * 1e-5;
  for (const side of [-d, d]) {
    const beside = [side, side * 0.73].map(d => solveNRound(solveNAdd(c, solveNFrom(d))));
    if (!beside.every(x => solveNInside(x, limits))) continue;
    if ((await Promise.all(beside.map(evaluate))).every(point => point.sign === 0)) solveNFail("sci.solvePlateau");
  }
  return { x: c, proven: at.proven, blur, zero: true };
}

// Next to a gap such as x = 1 in (x² − x)/(x − 1), the function comes close to 0
// or seems to cross it, but the point itself has no value. Tries 0 and the short
// decimals, fractions, square roots and parts of π at x. A gap at any other
// number can't be seen.
async function solveNGap(x, size, span, { evaluate, missingAt, limits }) {
  const at = solveNNumber(x), close = c => Math.abs(solveNNumber(solveNMinus(c, x))) <= size * 1e-14;
  const part = d => evaluate(solveNRound({ n: x.n, e: x.e + d }));
  if (x.n !== 0n && Math.abs(at) <= span * 1e-14 && solveNInside(solveNFrom(0), limits) && (await evaluate(solveNFrom(0))).error !== undefined) {
    // ln(x) + 40 has a root very close to 0. (x² + x)/x only shrinks towards it.
    const [near, far] = await Promise.all([part(-3), part(3)]);
    if (near.sign === 0 || (near.sign === far.sign && Math.abs(solveNRatio(near.y, far.y)) < 1e-3)) return true;
  }
  const shorts = new Map([10, 8, 5].map(digits => solveNRound(x, digits)).filter(close).map(c => [solveNText(c), c]));
  for (const c of shorts.values()) if ((await evaluate(c)).error !== undefined) return true;
  if (shorts.size) return false;
  const sign = at < 0 ? "-" : "";
  for (const [most, value, text] of [[99, q => q, (p, q) => p + "/" + q], [12, q => q / Math.PI, (p, q) => p + "π/" + q],
    [9, q => q * at, (p, q) => sign + "√(" + p + "/" + q + ")"]]) {
    for (let q = 1; q <= most; q++) {
      const p = Math.round(at * value(q)), off = Math.abs(at * value(q) - p) / Math.abs(value(q));
      if (p && Math.abs(p) < 1e6 && off <= size * 3e-15) return missingAt(text(p, q));
    }
  }
  return false;
}

// Try one root of the binary64 search again with 34 digits. Returns null when
// the function has no zero there, for example where a tiny value was rounded to 0.
async function solveNConfirm(start, span, context, many) {
  const root = await solveNTry(start, span, context, many);
  return root && await solveNGap(root.x, Math.max(Math.abs(start), span * 1e-6), span, context) ? null : root;
}
async function solveNTry(start, span, context, many) {
  const { ask, evaluate, plain, angleUnit } = context;
  const size = Math.max(Math.abs(start), span * 1e-6), origin = solveNFrom(start);
  const move = (x, d) => solveNRound(solveNAdd(x, solveNFrom(d)));
  const both = (x, d) => Promise.all([-d, d].map(d => evaluate(move(x, d))));
  const zero = (c, blur) => solveNZero(c, start, span, context, blur);
  const first = await evaluate(origin);
  // The evaluator can't work this function out here. Keep the search's own answer.
  if (first.error !== undefined) return { x: origin, proven: false, blur: 1e-12 };
  if (first.sign === 0) return zero(origin, 1e-15);

  // A change of sign close by proves a crossing or a jump.
  let gap = 0;
  for (let d = size * 4e-16; d <= size * 1e-3; d *= 40) {
    const [l, r] = await both(origin, d);
    if (l.sign * r.sign < 0) { gap = d; break; }
  }
  if (gap) {
    const far = await both(origin, size * 1e-3);
    const exact = many ? null : await solveNRefine(origin, gap, size, move, both, context), x = exact ?? origin;
    // Halving ran into a point without a value: the sign changes across a gap.
    if (!many && !exact) return null;
    // 99.99…98 is 100 when the function is 0 there as well.
    for (const c of [solveNFrom(0), ...(exact ? [28, 15, 12, 10, 8] : [12]).map(digits => solveNRound(x, digits))]) {
      if (Math.abs(solveNNumber(solveNMinus(c, x))) > size * (c.n ? exact ? 1e-9 : 1e-14 : 1e-6)) continue;
      if (!c.n && x.n) {
        // A root of its own next to 0 has different signs at half and at twice x.
        const [half, twice] = await Promise.all([solveNHalf(x, c), solveNAdd(x, x)].map(evaluate));
        if (half.sign * twice.sign < 0) continue;
      }
      const hit = await zero(c, 1e-25);
      if (hit) return hit;
    }
    // A jump: right beside the point one side is as large as further away.
    const [close, next] = await Promise.all([1e-14, 1e-9].map(d => both(x, size * d)));
    if (close.some((side, i) => side.sign && [next[i], far[i]].every(out => !out.sign || Math.abs(solveNRatio(side.y, out.y)) > 0.5)))
      return null;
    return { x, proven: false, blur: exact ? 1e-25 : many ? 1e-15 : 1e-12 };
  }

  // No change of sign: the curve may only touch zero.
  for (const c of [solveNFrom(0), ...[15, 12, 10, 8].map(digits => solveNRound(solveNFrom(start), digits))]) {
    if (Math.abs(solveNNumber(solveNMinus(c, solveNFrom(start)))) > size * 1e-7) continue;
    const hit = await zero(c, 1e-15);
    if (hit) return hit;
  }
  return solveNTouch(origin, size, evaluate);
}

// The crossing to 34 digits, or null at a gap. Newton steps with a measured slope come
// first. A crossing without a slope, such as (x − 1)^3, needs the
// engine's solver. Either answer counts only if the sign changes right there.
async function solveNRefine(origin, gap, size, move, both, context) {
  const x = await solveNStep(origin, gap, size, move, both, context);
  if (x) {
    const at = await context.evaluate(x), [l, r] = await both(x, size * 1e-30);
    if (at.sign === 0 || l.sign * r.sign < 0) return x;
  }
  // Too flat for both, such as (x − 1)^5 written out.
  return solveNHalve(move(origin, -gap), move(origin, gap), size, context.evaluate);
}
async function solveNStep(origin, gap, size, move, both, { ask, evaluate, plain, angleUnit }) {
  let x = origin, last = Infinity;
  for (let i = 0; i < 4; i++) {
    const at = await evaluate(x);
    if (at.sign === 0) return x;
    const h = size * 1e-9, [l, r] = await both(x, h);
    if (!at.y || !l.y || !r.y) break;
    const rise = solveNMinus(r.y, l.y), step = rise.n === 0n ? NaN : -solveNRatio(at.y, rise) * 2 * h;
    if (!(Math.abs(step) <= Math.min(gap * 2, last))) {
      if (last <= size * 1e-31) return x;
      break;
    }
    x = move(x, step);
    last = Math.abs(step);
    if (last <= size * 1e-33) return x;
  }
  if (last <= size * 1e-31) return x;
  const [lower, upper] = [-gap, gap].map(d => solveNText(move(origin, d)));
  const reply = await ask("calc.worksheet", { action: "solver", equation: plain, target: "x", bindings: {}, lower, upper, angleUnit });
  return reply.ok === "true" && reply.result.converged ? solveNRead(reply.result.value) : null;
}

// The lowest point of a curve that keeps its sign, for example sin(x)^2 at π or
// |x − √2|. It is a root only if it reaches 0 as closely as 34 digits can tell.
async function solveNTouch(start, size, evaluate) {
  const at = (x, d) => evaluate(solveNRound(solveNAdd(x, solveNFrom(d))));
  const wall = await Promise.all([-1e-4, 1e-4].map(d => at(start, d * size)));
  const defined = wall.filter(side => side.y && side.sign);
  if (!defined.length) return null;
  const depth = async x => {
    const y = (await evaluate(x)).y;
    return y ? Math.max(...defined.map(side => Math.abs(solveNRatio(y, side.y)))) : Infinity;
  };
  // The edge of the domain, such as √(x − √2).
  if (defined.length === 1) return await depth(start) < 1e-5 ? { x: start, proven: false, blur: 1e-10 } : null;
  let flat = false;
  for (const [corner, limit] of [[false, 1e-24], [true, 1e-14]]) {
    let x = start;
    for (const step of [1e-5, 1e-7, 1e-9, 1e-11]) {
      const h = step * size;
      const [l2, l, m, r, r2] = await Promise.all([-2, -1, 0, 1, 2].map(k => at(x, k * h)));
      if (![l2, l, m, r, r2].every(side => side.y)) break;
      let move;
      if (corner) {
        // A corner is straight: twice as far out, twice as high. A curve that
        // only comes close to 0 is not.
        if ([[l2, l], [r2, r]].some(([out, near]) => !(Math.abs(Math.abs(solveNRatio(out.y, near.y)) - 2) < 0.4))) break;
        // Follow the straight line on each side down to 0.
        const left = -h + h * solveNRatio(l.y, solveNMinus(l2.y, l.y)), right = h - h * solveNRatio(r.y, solveNMinus(r2.y, r.y));
        move = (left + right) / 2;
      } else {
        // Twice as far out, more than eight times as high: flatter than a parabola.
        flat = [[l2, l], [r2, r]].some(([out, near]) => Math.abs(solveNRatio(out.y, near.y)) > 8);
        if (flat) break;
        const bend = solveNAdd(solveNMinus(l.y, m.y), solveNMinus(r.y, m.y));
        move = bend.n === 0n ? NaN : h * solveNRatio(solveNMinus(l.y, r.y), bend) / 2;
      }
      if (!(Math.abs(move) <= 4 * h)) break;
      x = solveNRound(solveNAdd(x, solveNFrom(move)));
      if (await depth(x) <= limit) return { x: solveNRound(x, 17), proven: false, blur: 1e-15 };
    }
  }
  // A parabola's step only swaps sides on a flatter curve, and a cusp such as
  // ∛(x − π)² has no slope to follow. The golden section always closes in.
  const low = await solveNLowest(move => at(start, move), -1e-4 * size, 1e-4 * size, 75), x = solveNRound(solveNAdd(start, solveNFrom(low)));
  if (!flat) {
    // At a zero each step inwards lowers the curve by the same power. A curve
    // that only comes close to 0 stops falling.
    const [here, ...rim] = await Promise.all([0, -1e-16, -1e-10, 1e-16, 1e-10].map(d => at(x, d * size)));
    for (const [near, far] of [[rim[0], rim[1]], [rim[2], rim[3]]]) {
      if (!near.sign || !far.sign || !here.y) return null;
      const power = -Math.log10(Math.abs(solveNRatio(near.y, far.y))) / 6;
      if (!(power > 0.15) || Math.abs(solveNRatio(here.y, near.y)) > 10 ** -power) return null;
    }
    return { x: solveNRound(x, 16), proven: false, blur: 1e-15 };
  }
  if (await depth(x) > 1e-24) return null;
  // Rounding hides the lowest point of a flat curve written out. As many digits
  // as the curve shows: it must rise clearly on both sides within the last one.
  let digits = 5;
  for (; digits < 17; digits++) {
    const d = size * 10 ** -digits, sides = await Promise.all([-3, -1, 1, 3].map(k => at(x, k * d)));
    if (!sides.every(side => side.sign) || Math.abs(solveNRatio(sides[1].y, sides[0].y)) > 0.6 ||
      Math.abs(solveNRatio(sides[2].y, sides[3].y)) > 0.6) break;
  }
  const wide = size * 10 ** (1 - digits);
  for (const c of [solveNFrom(0), ...[4, 6, 8, 10, 12].map(n => solveNRound(x, n))])
    if (Math.abs(solveNNumber(solveNMinus(c, x))) <= wide && (await evaluate(c)).sign === 0) return { x: c, proven: false, blur: 10 ** (1 - digits) };
  return { x: solveNRound(x, digits), proven: false, blur: 10 ** (1 - digits) };
}

// Where |f| is lowest between lo and hi, by the golden section.
async function solveNLowest(f, lo, hi, steps) {
  const g = 0.6180339887498949, lower = (a, b) => !b.y || (a.y && Math.abs(solveNRatio(a.y, b.y)) <= 1);
  let p = hi - g * (hi - lo), q = lo + g * (hi - lo), [fp, fq] = await Promise.all([f(p), f(q)]);
  for (let i = 0; i < steps; i++) {
    if (fp.sign === 0) return p;
    if (fq.sign === 0) return q;
    if (lower(fp, fq)) {
      [hi, q, fq] = [q, p, fp];
      fp = await f(p = hi - g * (hi - lo));
    } else {
      [lo, p, fp] = [p, q, fq];
      fq = await f(q = lo + g * (hi - lo));
    }
  }
  return lower(fp, fq) ? p : q;
}

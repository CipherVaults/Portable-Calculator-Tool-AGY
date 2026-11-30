#!/usr/bin/env node
// Independent M5 Oracle (zero external dependencies):
// 1. JS BigInt oracle for Programmer Mode across QWORD (64), DWORD (32), WORD (16), BYTE (8):
//    +, -, *, / (signed truncating + INT_MIN/-1 & /0 safe errors), mod, AND/OR/XOR/NOT/NAND/NOR,
//    non-wrapping LSH/RSH (arithmetic & logical), ROL/ROR, RoL_C/RoR_C with explicit 1-bit carry,
//    bit-toggle bounds, and 400 seeded random BigInt tests — verified on target/engine/engine.wasm.
// 2. Exact NIST SP 811 / SI Brochure 9th ed. / IEC 80000-13 oracle across all 12 unit categories:
//    exact conversion vectors, affine temperature formulas, SI vs IEC data storage,
//    and full A -> B -> A round-trip precision verification across every unit in all 12 categories.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function loadWasm() {
  assert(existsSync(ENGINE_WASM), "Missing target/engine/engine.wasm — run `node scripts/build-wasm.mjs` first.");
  const bytes = readFileSync(ENGINE_WASM);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exp = instance.exports;
  assert(exp.pc_abi() === 1, "Unexpected WASM ABI version");
  const enc = new TextEncoder();
  const dec = new TextDecoder("utf-8");
  return function call(op, payload) {
    const opB = enc.encode(op);
    const reqB = enc.encode(typeof payload === "string" ? payload : JSON.stringify(payload));
    const ptr = exp.pc_in(opB.length + reqB.length);
    assert(ptr !== 0, "WASM pc_in returned 0");
    const mem = new Uint8Array(exp.memory.buffer, ptr, opB.length + reqB.length);
    mem.set(opB, 0);
    mem.set(reqB, opB.length);
    const outLen = exp.pc_call(opB.length, reqB.length);
    const outPtr = exp.pc_out();
    return JSON.parse(dec.decode(new Uint8Array(exp.memory.buffer, outPtr, outLen)));
  };
}

// ===========================================================================
// PART 1: Independent JS BigInt Programmer Oracle
// ===========================================================================
const WIDTHS = [
  { name: "qword", bits: 64n },
  { name: "dword", bits: 32n },
  { name: "word", bits: 16n },
  { name: "byte", bits: 8n },
];

function maskFor(bits) {
  return (1n << bits) - 1n;
}

function toSigned(u, bits) {
  const m = maskFor(bits);
  const v = u & m;
  const sign = 1n << (bits - 1n);
  return (v & sign) !== 0n ? v - (1n << bits) : v;
}

function fromSigned(s, bits) {
  return BigInt.asUintN(Number(bits), s);
}

function minSigned(bits) {
  return -(1n << (bits - 1n));
}

function refProgBinary(op, aRaw, bRaw, bits, shiftMode, carryIn) {
  const m = maskFor(bits);
  const a = aRaw & m;
  const b = bRaw & m;
  const sa = toSigned(a, bits);
  const sb = toSigned(b, bits);

  switch (op) {
    case "add":
      return { ok: true, val: (a + b) & m, carry: carryIn };
    case "sub":
      return { ok: true, val: (a - b) & m, carry: carryIn };
    case "mul":
      return { ok: true, val: (a * b) & m, carry: carryIn };
    case "div":
      if (sb === 0n) return { ok: false, code: "divide_by_zero" };
      if (sa === minSigned(bits) && sb === -1n) return { ok: false, code: "overflow" };
      // JS BigInt division truncates toward zero!
      return { ok: true, val: fromSigned(sa / sb, bits), carry: carryIn };
    case "mod":
      if (sb === 0n) return { ok: false, code: "divide_by_zero" };
      if (sa === minSigned(bits) && sb === -1n) return { ok: true, val: 0n, carry: carryIn };
      return { ok: true, val: fromSigned(sa % sb, bits), carry: carryIn };
    case "and":
      return { ok: true, val: (a & b) & m, carry: carryIn };
    case "or":
      return { ok: true, val: (a | b) & m, carry: carryIn };
    case "xor":
      return { ok: true, val: (a ^ b) & m, carry: carryIn };
    case "nand":
      return { ok: true, val: (~(a & b)) & m, carry: carryIn };
    case "nor":
      return { ok: true, val: (~(a | b)) & m, carry: carryIn };
    case "lsh":
      return { ok: true, val: b >= bits ? 0n : (a << b) & m, carry: carryIn };
    case "rsh":
      if (shiftMode === "logical") {
        return { ok: true, val: b >= bits ? 0n : a >> b, carry: carryIn };
      }
      if (b >= bits) {
        return { ok: true, val: sa < 0n ? m : 0n, carry: carryIn };
      }
      return { ok: true, val: fromSigned(sa >> b, bits), carry: carryIn };
    case "rol_by": {
      const r = b % bits;
      const val = r === 0n ? a : ((a << r) | (a >> (bits - r))) & m;
      return { ok: true, val, carry: carryIn };
    }
    case "ror_by": {
      const r = b % bits;
      const val = r === 0n ? a : ((a >> r) | (a << (bits - r))) & m;
      return { ok: true, val, carry: carryIn };
    }
    case "rol_c_by": {
      const steps = Number(b % (bits + 1n));
      let cur = a;
      let cf = carryIn;
      for (let i = 0; i < steps; i += 1) {
        const nextCf = ((cur >> (bits - 1n)) & 1n) === 1n;
        cur = ((cur << 1n) | (cf ? 1n : 0n)) & m;
        cf = nextCf;
      }
      return { ok: true, val: cur, carry: cf };
    }
    case "ror_c_by": {
      const steps = Number(b % (bits + 1n));
      let cur = a;
      let cf = carryIn;
      for (let i = 0; i < steps; i += 1) {
        const nextCf = (cur & 1n) === 1n;
        cur = ((cur >> 1n) | (cf ? 1n << (bits - 1n) : 0n)) & m;
        cf = nextCf;
      }
      return { ok: true, val: cur, carry: cf };
    }
    default:
      throw new Error(`Unknown op ${op}`);
  }
}

function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}

function runProgrammerOracle(call) {
  let checks = 0;

  // 1. Deterministic corner cases for every width
  for (const w of WIDTHS) {
    const m = maskFor(w.bits);
    const intMinU = 1n << (w.bits - 1n);
    const negOneU = m;

    // INT_MIN / -1 MUST return overflow error, NEVER panic
    const divMin = call("prog.eval", {
      keys: [
        { set_width: { width: w.name } },
        { set_value: { value: intMinU.toString(16), radix: "hex" } },
        "div",
        { set_value: { value: negOneU.toString(16), radix: "hex" } },
        "equals",
      ],
    });
    assert(divMin.ok === "true" && divMin.result.error?.code === "overflow", `${w.name} INT_MIN/-1 failed: ${JSON.stringify(divMin)}`);
    checks += 1;

    // INT_MIN mod -1 MUST be 0 (never panic)
    const modMin = call("prog.eval", {
      keys: [
        { set_width: { width: w.name } },
        { set_value: { value: intMinU.toString(16), radix: "hex" } },
        "mod",
        { set_value: { value: negOneU.toString(16), radix: "hex" } },
        "equals",
      ],
    });
    assert(modMin.ok === "true" && !modMin.result.error && modMin.result.readouts.decSigned === "0", `${w.name} INT_MIN mod -1 failed`);
    checks += 1;

    // Non-wrapping LSH by width bits MUST be 0 (never wraps to 1!)
    const lshEdge = call("prog.eval", {
      keys: [
        { set_width: { width: w.name } },
        { set_value: { value: "1", radix: "hex" } },
        "lsh",
        { set_value: { value: w.bits.toString(16), radix: "hex" } },
        "equals",
      ],
    });
    assert(lshEdge.ok === "true" && lshEdge.result.readouts.decUnsigned === "0", `${w.name} non-wrapping LSH(1, ${w.bits}) failed`);
    checks += 1;

    // Full (W + 1) cycle of RoL_C restores original value and carry!
    const seedVal = (0xA5A5A5A5A5A5A5A5n & m) | 1n;
    const keys = [
      { set_width: { width: w.name } },
      { set_value: { value: seedVal.toString(16), radix: "hex" } },
      "toggle_carry", // CF = 1
    ];
    for (let i = 0; i < Number(w.bits) + 1; i += 1) keys.push("rol_c");
    const cyc = call("prog.eval", { keys });
    assert(
      cyc.ok === "true" &&
        BigInt("0x" + cyc.result.readouts.hexRaw) === seedVal &&
        cyc.result.carry === true,
      `${w.name} (W+1) RoL_C cycle failed: ${JSON.stringify(cyc)}`
    );
    checks += 1;

    // Bit toggle valid high bit & out-of-range bit
    const bitHi = Number(w.bits) - 1;
    const baseState = call("prog.press", { key: { set_width: { width: w.name } } }).result;
    const toggled = call("prog.toggle_bit", { state: baseState, index: bitHi });
    assert(
      toggled.ok === "true" &&
        BigInt("0x" + toggled.result.readouts.hexRaw) === intMinU &&
        toggled.result.readouts.decSigned === minSigned(w.bits).toString(),
      `${w.name} toggle bit ${bitHi} failed`
    );
    checks += 1;

    if (Number(w.bits) < 64) {
      const badBit = call("prog.toggle_bit", { state: baseState, index: Number(w.bits) });
      assert(badBit.ok === "false" && badBit.error?.code === "domain_error", `${w.name} out-of-range bit did not fail cleanly`);
      checks += 1;
    }
  }

  // 2. 400 seeded random BigInt tests across all 4 widths & all binary ops
  const rng = makeRng(20261130);
  const rand64 = () => (BigInt(rng()) << 32n) | BigInt(rng());
  const ops = [
    "add", "sub", "mul", "div", "mod",
    "and", "or", "xor", "nand", "nor",
    "lsh", "rsh", "rol_by", "ror_by", "rol_c_by", "ror_c_by",
  ];

  for (let i = 0; i < 400; i += 1) {
    const w = WIDTHS[i % WIDTHS.length];
    const m = maskFor(w.bits);
    const op = ops[rng() % ops.length];
    const shiftMode = (rng() & 1) === 0 ? "arithmetic" : "logical";
    const carryIn = (rng() & 1) === 1;
    const a = rand64() & m;
    const b =
      op.includes("sh") || op.includes("ro")
        ? BigInt(rng() % (Number(w.bits) + 8)) & m
        : rand64() & m;

    const keys = [
      { set_width: { width: w.name } },
      { set_shift_mode: { mode: shiftMode } },
    ];
    if (carryIn) keys.push("toggle_carry");
    keys.push(
      { set_value: { value: a.toString(16), radix: "hex" } },
      op,
      { set_value: { value: b.toString(16), radix: "hex" } },
      "equals"
    );
    const resp = call("prog.eval", { keys });
    assert(resp.ok === "true", `prog.eval failed on case #${i}: ${JSON.stringify(resp)}`);
    const expected = refProgBinary(op, a, b, w.bits, shiftMode, carryIn);
    if (!expected.ok) {
      assert(
        resp.result.error?.code === expected.code,
        `case #${i} (${w.name} ${op}) expected error ${expected.code}, got ${JSON.stringify(resp.result.error)}`
      );
    } else {
      assert(!resp.result.error, `case #${i} (${w.name} ${op}) unexpected error: ${JSON.stringify(resp.result.error)}`);
      const gotU = BigInt("0x" + resp.result.readouts.hexRaw);
      assert(
        gotU === expected.val,
        `case #${i} (${w.name} ${op} a=0x${a.toString(16)} b=0x${b.toString(16)}): want 0x${expected.val.toString(16)}, got 0x${gotU.toString(16)}`
      );
      assert(
        resp.result.readouts.decSigned === toSigned(expected.val, w.bits).toString(),
        `case #${i} signed mismatch`
      );
      assert(
        resp.result.readouts.decUnsigned === expected.val.toString(),
        `case #${i} unsigned mismatch`
      );
      assert(
        resp.result.readouts.octRaw === expected.val.toString(8),
        `case #${i} oct mismatch`
      );
      assert(
        resp.result.readouts.binRaw === expected.val.toString(2),
        `case #${i} bin mismatch`
      );
      assert(
        resp.result.carry === expected.carry,
        `case #${i} carry mismatch: want ${expected.carry}, got ${resp.result.carry}`
      );
    }
    checks += 1;
  }

  return checks;
}

// ===========================================================================
// PART 2: Exact NIST SP 811 / SI Brochure / IEC 80000-13 Units Oracle
// ===========================================================================
const NIST_EXACT_VECTORS = [
  // 1. Length
  ["length", "in", "cm", "1", "2.54"],
  ["length", "ft", "m", "1", "0.3048"],
  ["length", "yd", "m", "1", "0.9144"],
  ["length", "mi", "m", "1", "1609.344"],
  ["length", "mi", "ft", "1", "5280"],
  ["length", "nmi", "m", "1", "1852"],
  ["length", "km", "nm", "1", "1000000000000"],
  // 2. Mass
  ["mass", "lb", "kg", "1", "0.45359237"],
  ["mass", "lb", "oz", "1", "16"],
  ["mass", "st", "lb", "1", "14"],
  ["mass", "short_ton", "lb", "1", "2000"],
  ["mass", "short_ton", "kg", "1", "907.18474"],
  ["mass", "t", "g", "1", "1000000"],
  // 3. Temperature (exact affine)
  ["temperature", "C", "F", "0", "32"],
  ["temperature", "C", "F", "100", "212"],
  ["temperature", "C", "F", "-40", "-40"],
  ["temperature", "C", "F", "37", "98.6"],
  ["temperature", "C", "K", "0", "273.15"],
  ["temperature", "C", "K", "-273.15", "0"],
  ["temperature", "K", "R", "0", "0"],
  ["temperature", "F", "R", "-459.67", "0"],
  ["temperature", "F", "C", "32", "0"],
  ["temperature", "F", "C", "212", "100"],
  ["temperature", "C", "R", "0", "491.67"],
  // 4. Area
  ["area", "in2", "cm2", "1", "6.4516"],
  ["area", "ft2", "in2", "1", "144"],
  ["area", "yd2", "ft2", "1", "9"],
  ["area", "acre", "yd2", "1", "4840"],
  ["area", "acre", "m2", "1", "4046.8564224"],
  ["area", "mi2", "acre", "1", "640"],
  ["area", "ha", "m2", "1", "10000"],
  ["area", "ha", "a", "1", "100"],
  // 5. Volume
  ["volume", "m3", "L", "1", "1000"],
  ["volume", "L", "mL", "1", "1000"],
  ["volume", "mL", "cm3", "250", "250"],
  ["volume", "us_gal", "L", "1", "3.785411784"],
  ["volume", "us_gal", "us_qt", "1", "4"],
  ["volume", "us_gal", "us_pt", "1", "8"],
  ["volume", "us_gal", "us_cup", "1", "16"],
  ["volume", "us_gal", "us_fl_oz", "1", "128"],
  ["volume", "us_gal", "us_tbsp", "1", "256"],
  ["volume", "us_gal", "us_tsp", "1", "768"],
  ["volume", "imp_gal", "L", "1", "4.54609"],
  // 6. Speed
  ["speed", "km_h", "m_s", "36", "10"],
  ["speed", "m_s", "km_h", "10", "36"],
  ["speed", "mph", "m_s", "1", "0.44704"],
  ["speed", "kn", "m_s", "900", "463"],
  ["speed", "ft_s", "m_s", "1", "0.3048"],
  ["speed", "mach_isa", "m_s", "1", "340.29"],
  // 7. Time
  ["time", "h", "s", "1", "3600"],
  ["time", "d", "s", "1", "86400"],
  ["time", "wk", "d", "1", "7"],
  ["time", "yr_365", "d", "1", "365"],
  ["time", "yr_365", "s", "1", "31536000"],
  ["time", "s", "ns", "1", "1000000000"],
  // 8. Data Storage (SI decimal vs IEC binary!)
  ["data", "KB", "B", "1", "1000"],
  ["data", "KiB", "B", "1", "1024"],
  ["data", "MB", "KB", "1", "1000"],
  ["data", "MiB", "KiB", "1", "1024"],
  ["data", "GiB", "B", "1", "1073741824"],
  ["data", "TiB", "GiB", "1", "1024"],
  ["data", "PiB", "TiB", "1", "1024"],
  ["data", "PB", "TB", "1", "1000"],
  ["data", "B", "bit", "1", "8"],
  ["data", "kbit", "B", "1", "125"],
  ["data", "Gbit", "MB", "1", "125"],
  // 9. Energy
  ["energy", "kWh", "MJ", "1", "3.6"],
  ["energy", "Wh", "J", "1", "3600"],
  ["energy", "cal_th", "J", "1", "4.184"],
  ["energy", "kcal_th", "cal_th", "1", "1000"],
  ["energy", "BTU_IT", "J", "1", "1055.05585262"],
  ["energy", "eV", "J", "1", "1.602176634e-19"],
  ["energy", "ft_lbf", "J", "1", "1.3558179483314004"],
  // 10. Power
  ["power", "kW", "W", "1", "1000"],
  ["power", "MW", "kW", "1", "1000"],
  ["power", "hp_mech", "W", "1", "745.69987158227022"],
  ["power", "hp_metric", "W", "1", "735.49875"],
  ["power", "BTU_h", "W", "3600", "1055.05585262"],
  // 11. Pressure
  ["pressure", "atm", "Pa", "1", "101325"],
  ["pressure", "atm", "Torr", "1", "760"],
  ["pressure", "bar", "kPa", "1", "100"],
  ["pressure", "bar", "mbar", "1", "1000"],
  ["pressure", "MPa", "bar", "1", "10"],
  ["pressure", "mmHg", "Pa", "1", "133.322387415"],
  ["pressure", "psi", "Pa", "64516", "444822161.52605"],
  // 12. Angle
  ["angle", "deg", "grad", "90", "100"],
  ["angle", "deg", "arcmin", "1", "60"],
  ["angle", "deg", "arcsec", "1", "3600"],
  ["angle", "turn", "deg", "1", "360"],
  ["angle", "turn", "grad", "1", "400"],
  ["angle", "deg", "rad", "180", "3.141592653589793238462643383279503"],
];

function runUnitsOracle(call) {
  let checks = 0;

  // 1. Verify catalog has all 12 categories
  const catResp = call("units.catalog", {});
  assert(catResp.ok === "true", `units.catalog failed: ${JSON.stringify(catResp)}`);
  const cats = catResp.result.categories;
  assert(cats.length === 12, `Expected 12 unit categories, got ${cats.length}`);
  checks += 1;

  // 2. Verify all exact NIST SP 811 / SI / IEC vectors
  for (const [category, from, to, value, expected] of NIST_EXACT_VECTORS) {
    const resp = call("units.convert", { category, from, to, value });
    assert(
      resp.ok === "true",
      `units.convert(${category} ${value} ${from}->${to}) failed: ${JSON.stringify(resp)}`
    );
    assert(
      resp.result.value === expected,
      `NIST vector mismatch for ${category} ${value} ${from}->${to}: want ${expected}, got ${resp.result.value}`
    );
    checks += 1;
  }

  // 3. Full A -> B -> A round-trip across EVERY unit in all 12 categories
  const testVals = ["1", "42.75", "-17.5", "0.00125"];
  for (const cat of cats) {
    const base = cat.units[0].id;
    for (const u of cat.units) {
      for (const vStr of testVals) {
        const fwd = call("units.convert", { category: cat.id, from: base, to: u.id, value: vStr });
        assert(fwd.ok === "true", `round-trip fwd failed ${cat.id} ${base}->${u.id}`);
        const back = call("units.convert", {
          category: cat.id,
          from: u.id,
          to: base,
          value: fwd.result.value,
        });
        assert(back.ok === "true", `round-trip back failed ${cat.id} ${u.id}->${base}`);
        const err = Math.abs(Number(back.result.value) - Number(vStr));
        const scale = Math.max(1, Math.abs(Number(vStr)));
        assert(
          err / scale <= 1e-14,
          `round-trip drift ${cat.id} ${base}<->${u.id} val=${vStr}: got ${back.result.value}`
        );
        checks += 1;
      }
    }
  }

  return checks;
}

async function main() {
  const call = await loadWasm();
  const progChecks = runProgrammerOracle(call);
  const unitChecks = runUnitsOracle(call);
  console.log(
    `check-prog-units-oracle OK: ${progChecks} JS BigInt Programmer checks (QWORD/DWORD/WORD/BYTE + non-wrapping shifts + carry rotates + INT_MIN/-1) + ${unitChecks} NIST SP 811 / SI / IEC Unit Converter checks (12 categories + exact vectors + full A->B->A round-trips) PASS.`
  );
}

main().catch((err) => {
  console.error(`check-prog-units-oracle FAIL: ${err.message}`);
  process.exit(1);
});

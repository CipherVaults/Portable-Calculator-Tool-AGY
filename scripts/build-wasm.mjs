#!/usr/bin/env node
// Builds target/engine/engine.wasm deterministically with --max-memory=67108864,
// local path remapping, local-path leak scanning, export/ABI verification,
// size budget enforcement (<= 2.5 MB), and optional --check-twice reproducibility.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_MEMORY_BYTES, MAX_WASM_BYTES } from "./wasm-limits.mjs";
import { packWasmData } from "./pack-wasm-data.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = resolve(homedir());
const CARGO_HOME = resolve(process.env.CARGO_HOME || join(HOME, ".cargo"));
const TARGET = join(ROOT, "target");
const REPRO_TARGET = join(TARGET, "wasm-repro");
const ENGINE_DIR = join(TARGET, "engine");
const ENGINE_WASM = join(ENGINE_DIR, "engine.wasm");
const ENGINE_MANIFEST = join(ENGINE_DIR, "engine.manifest.json");

const wasmIn = (targetDir) => join(targetDir, "wasm32-unknown-unknown", "wasm", "pcalc_wasm.wasm");

function tryRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

function uniquePaths(...paths) {
  const out = [];
  const seen = new Set();
  for (const p of paths) {
    if (!p) continue;
    for (const variant of [resolve(p), tryRealpath(p)]) {
      if (variant && !seen.has(variant)) {
        seen.add(variant);
        out.push(variant);
      }
    }
  }
  return out;
}

function findLocalPathLeak(bytes) {
  const candidates = new Set();
  for (const p of uniquePaths(ROOT, CARGO_HOME, HOME)) {
    candidates.add(p);
    candidates.add(p.replace(/\\/g, "/"));
    candidates.add(p.replace(/\//g, "\\"));
  }
  for (const c of candidates) {
    if (c.length >= 4 && bytes.includes(Buffer.from(c, "utf8"))) {
      return c;
    }
  }
  return null;
}

function inspectMemoryMaxPages(bytes) {
  // Parse WASM section 5 (Memory section) to confirm maximum memory limit = 1024 pages (64 MiB).
  if (bytes.length < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error("Invalid WASM magic header");
  }
  let pos = 8;
  const readUleb = () => {
    let result = 0;
    let shift = 0;
    while (pos < bytes.length) {
      const b = bytes[pos++];
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
    }
    throw new Error("Truncated LEB128 in WASM");
  };
  while (pos < bytes.length) {
    const id = bytes[pos++];
    const size = readUleb();
    const end = pos + size;
    if (id === 5) {
      const count = readUleb();
      if (count !== 1) throw new Error(`Expected 1 memory in WASM, found ${count}`);
      const flags = bytes[pos++];
      const _minPages = readUleb();
      if ((flags & 0x01) === 0) {
        throw new Error("WASM memory section has no maximum page limit (--max-memory missing)");
      }
      return readUleb();
    }
    pos = end;
  }
  throw new Error("WASM memory section (id=5) not found");
}

async function verifyWasmModule(bytes) {
  if (bytes.length > MAX_WASM_BYTES) {
    throw new Error(`WASM size ${bytes.length} bytes exceeds budget ${MAX_WASM_BYTES} bytes`);
  }
  const leak = findLocalPathLeak(bytes);
  if (leak) {
    throw new Error(`WASM binary leaks local path: ${leak}`);
  }
  const maxPages = inspectMemoryMaxPages(bytes);
  if (maxPages * 65536 !== MAX_MEMORY_BYTES) {
    throw new Error(
      `Expected WASM max memory ${MAX_MEMORY_BYTES} B (1024 pages), found ${maxPages * 65536} B (${maxPages} pages)`,
    );
  }
  const mod = await WebAssembly.compile(bytes);
  if (WebAssembly.Module.imports(mod).length !== 0) throw new Error("WASM must have no imports");
  const exports = WebAssembly.Module.exports(mod)
    .map((e) => e.name)
    .sort();
  const expected = ["memory", "pc_abi", "pc_call", "pc_in", "pc_out"];
  if (JSON.stringify(exports) !== JSON.stringify(expected)) {
    throw new Error(
      `Unexpected WASM exports: ${JSON.stringify(exports)} (expected ${JSON.stringify(expected)})`,
    );
  }
  const inst = await WebAssembly.instantiate(mod, {});
  const abi = inst.exports.pc_abi();
  if (abi !== 1) {
    throw new Error(`Expected pc_abi() === 1, got ${abi}`);
  }
  return { maxPages, abi };
}

function buildOnce(targetDir) {
  mkdirSync(targetDir, { recursive: true });
  // Map logical and canonical realpaths (e.g. Windows junctions) plus targetDir
  // (placed after ROOT so rustc's last-match precedence maps target and wasm-repro identically).
  const rustflags = [
    ...uniquePaths(CARGO_HOME).map((p) => `--remap-path-prefix=${p}=/cargo`),
    ...uniquePaths(ROOT).map((p) => `--remap-path-prefix=${p}=/src`),
    ...uniquePaths(targetDir).map((p) => `--remap-path-prefix=${p}=/target`),
    `-C`,
    `link-arg=--max-memory=${MAX_MEMORY_BYTES}`,
    "-C",
    "link-arg=--compress-relocations",
    "-C",
    "passes=iroutliner",
    "-C",
    "llvm-args=-enable-merge-functions",
  ];
  const env = {
    ...process.env,
    CARGO_INCREMENTAL: "0",
    CARGO_TARGET_DIR: targetDir,
    CARGO_ENCODED_RUSTFLAGS: rustflags.join("\x1f"),
  };
  delete env.RUSTFLAGS;
  delete env.CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS;

  const args = [
    "build",
    "-p",
    "pcalc-wasm",
    "--target",
    "wasm32-unknown-unknown",
    "--profile",
    "wasm",
    "--locked",
  ];
  const r = spawnSync("cargo", args, { cwd: ROOT, env, stdio: "inherit" });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);

  const wasmPath = join(targetDir, "pcalc-optimized.wasm");
  // Keep the offline catalogues and decimal engine inside the original ABI size budget.
  const optimizer = join(ROOT, "scripts", "node_modules", "binaryen", "bin", "wasm-opt");
  const optimize = (input, output, passes) => {
    const opt = spawnSync(process.execPath, [
      optimizer, input, "--all-features", "--disable-custom-descriptors", "--closed-world",
      "--low-memory-unused", ...passes, "-o", output,
    ], { cwd: ROOT, stdio: "inherit" });
    if (opt.error) throw opt.error;
    if (opt.status !== 0)
      throw Error("WASM optimization failed. Install build dependencies with npm ci --prefix scripts.");
  };
  optimize(wasmIn(targetDir), wasmPath, ["--gufa", "-Oz", "--converge"]);
  // Final instruction frequencies determine which local and function indices deserve short encodings.
  const ordered = join(targetDir, "pcalc-reordered.wasm");
  optimize(wasmPath, ordered, ["--coalesce-locals-learning", "--reorder-locals", "--reorder-functions", "--reorder-globals"]);
  const raw = readFileSync(ordered);
  if (findLocalPathLeak(raw)) throw new Error("Unpacked WASM embeds a local path.");
  const packedPath = packWasmData(ROOT, targetDir, ordered, MAX_MEMORY_BYTES);
  const bytes = readFileSync(packedPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { wasmPath: packedPath, bytes, sha256, size: bytes.length };
}

async function main() {
  const twice = process.argv.includes("--check-twice");

  const first = buildOnce(TARGET);
  const meta = await verifyWasmModule(first.bytes);
  console.log(
    `build-wasm: built ${first.size} bytes (budget ${MAX_WASM_BYTES}), maxMemory=${meta.maxPages * 65536} B, abi=${meta.abi}, sha256=${first.sha256}`,
  );

  if (twice) {
    rmSync(REPRO_TARGET, { recursive: true, force: true });
    const second = buildOnce(REPRO_TARGET);
    if (second.sha256 !== first.sha256) {
      console.error(`build-wasm FAIL: non-deterministic build (${first.sha256} vs ${second.sha256})`);
      process.exit(1);
    }
    rmSync(REPRO_TARGET, { recursive: true, force: true });
    console.log("build-wasm: second clean build is 100% byte-identical.");
  }

  mkdirSync(ENGINE_DIR, { recursive: true });
  copyFileSync(first.wasmPath, ENGINE_WASM);
  const copiedSha = createHash("sha256").update(readFileSync(ENGINE_WASM)).digest("hex");
  if (copiedSha !== first.sha256) {
    throw new Error("Copied engine.wasm SHA-256 mismatch");
  }
  const manifest = {
    sha256: first.sha256,
    bytes: first.size,
    maxMemoryBytes: MAX_MEMORY_BYTES,
    abiVersion: meta.abi,
  };
  writeFileSync(ENGINE_MANIFEST, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(`build-wasm OK: wrote target/engine/engine.wasm and target/engine/engine.manifest.json`);
}

main().catch((err) => {
  console.error(`build-wasm FAIL: ${err.message}`);
  process.exit(1);
});

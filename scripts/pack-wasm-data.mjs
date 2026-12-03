// Use Binaryen's data separation and module linker to compress only the static image.
// The resulting stand-alone module reconstructs its data before its ABI becomes callable.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function compress(input) {
  const output = [];
  const heads = new Map();
  const previous = new Int32Array(input.length);
  const key = (i) => input[i] * 65536 + input[i + 1] * 256 + input[i + 2];
  let literalStart = 0;
  function literals(end) {
    for (let i = literalStart; i < end; i += 128) {
      const size = Math.min(128, end - i);
      output.push(size - 1, ...input.subarray(i, i + size));
    }
  }
  for (let i = 0; i < input.length;) {
    let best = 0;
    let distance = 0;
    const limit = Math.min(130, input.length - i);
    let candidate = heads.get(key(i)) ?? -1;
    for (let tries = 0; tries < 64 && candidate >= 0 && i - candidate <= 65535; tries++) {
      let n = 0;
      while (n < limit && input[candidate + n] === input[i + n]) n++;
      if (n > best) {
        best = n;
        distance = i - candidate;
        if (n === limit) break;
      }
      candidate = previous[candidate];
    }
    const count = best >= 4 ? best : 1;
    if (best >= 4) {
      literals(i);
      output.push(128 + best - 3, distance & 255, distance >> 8);
      literalStart = i + best;
    }
    for (let end = i + count; i < end; i++) {
      if (i + 2 < input.length) {
        const k = key(i);
        previous[i] = heads.get(k) ?? -1;
        heads.set(k, i);
      }
    }
  }
  literals(input.length);
  return Uint8Array.from(output);
}

function huffman(tokens) {
  const counts = Array(256).fill(0);
  for (const value of tokens) counts[value]++;
  const queue = counts.map((count, id) => ({ count, id })).filter((x) => x.count);
  const pairs = [];
  while (queue.length > 1) {
    queue.sort((a, b) => a.count - b.count || a.id - b.id);
    const [a, b] = queue.splice(0, 2);
    queue.push({ count: a.count + b.count, id: 256 + pairs.length });
    pairs.push([a.id, b.id]);
  }
  const codes = [];
  function visit(id, bits) {
    if (id < 256) {
      codes[id] = bits;
      return;
    }
    const [a, b] = pairs[id - 256];
    visit(a, [...bits, 0]);
    visit(b, [...bits, 1]);
  }
  visit(queue[0].id, []);
  const bytes = pairs.flatMap(([a, b]) => [a & 255, a >> 8, b & 255, b >> 8]);
  let bit = 0;
  for (const value of tokens) {
    for (const x of codes[value]) {
      if (bit === 0) bytes.push(0);
      bytes[bytes.length - 1] |= x << bit;
      bit = (bit + 1) % 8;
    }
  }
  return { bytes, treeBytes: pairs.length * 4, root: queue[0].id, tokenCount: tokens.length };
}

function decoder({ bytes, treeBytes, root, tokenCount }, address, initialPages, maxPages) {
  // The packed source occupies a verified zero prefix at instantiation. No engine
  // function runs during decoding. Erasing the source restores the original stack image.
  const data = Array.from(bytes, (x) => "\\" + x.toString(16).padStart(2, "0")).join("");
  return `(module
    (import "engine" "memory" (memory ${initialPages} ${maxPages}))
    (data (i32.const 0) "${data}")
    (func $initialize
      (local $src i32) (local $dst i32) (local $token i32) (local $n i32) (local $dist i32)
      (local $bit i32) (local $node i32)
      (local.set $src (i32.const ${bytes.length}))
      (loop $symbol
        (local.set $node (i32.const ${root}))
        (block $leaf (loop $branch
          (br_if $leaf (i32.lt_u (local.get $node) (i32.const 256)))
          (local.set $n (i32.load8_u offset=${treeBytes} (i32.shr_u (local.get $bit) (i32.const 3))))
          (local.set $n (i32.and (i32.shr_u (local.get $n) (i32.and (local.get $bit) (i32.const 7))) (i32.const 1)))
          (local.set $bit (i32.add (local.get $bit) (i32.const 1)))
          (local.set $node (i32.load16_u (i32.add
            (i32.shl (i32.sub (local.get $node) (i32.const 256)) (i32.const 2))
            (i32.shl (local.get $n) (i32.const 1)))))
          (br $branch)))
        (i32.store8 (local.get $src) (local.get $node))
        (local.set $src (i32.add (local.get $src) (i32.const 1)))
        (br_if $symbol (i32.lt_u (local.get $src) (i32.const ${bytes.length + tokenCount}))))
      (local.set $src (i32.const ${bytes.length}))
      (local.set $dst (i32.const ${address}))
      (block $done (loop $read
        (br_if $done (i32.ge_u (local.get $src) (i32.const ${bytes.length + tokenCount})))
        (local.set $token (i32.load8_u (local.get $src)))
        (local.set $src (i32.add (local.get $src) (i32.const 1)))
        (if (i32.lt_u (local.get $token) (i32.const 128)) (then
          (local.set $n (i32.add (local.get $token) (i32.const 1)))
          (memory.copy (local.get $dst) (local.get $src) (local.get $n))
          (local.set $src (i32.add (local.get $src) (local.get $n)))
          (local.set $dst (i32.add (local.get $dst) (local.get $n)))
        ) (else
          (local.set $dist (i32.load16_u align=1 (local.get $src)))
          (local.set $src (i32.add (local.get $src) (i32.const 2)))
          (local.set $n (i32.sub (local.get $token) (i32.const 125)))
          (loop $copy
            (i32.store8 (local.get $dst) (i32.load8_u (i32.sub (local.get $dst) (local.get $dist))))
            (local.set $dst (i32.add (local.get $dst) (i32.const 1)))
            (local.set $n (i32.sub (local.get $n) (i32.const 1)))
            (br_if $copy (local.get $n))
          )
        ))
        (br $read)
      ))
      (memory.fill (i32.const 0) (i32.const 0) (i32.const ${bytes.length + tokenCount}))
    )
    (start $initialize))`;
}

export function packWasmData(root, dir, input, maxBytes) {
  const run = (tool, ...args) => {
    const bin = join(root, "scripts", "node_modules", "binaryen", "bin", tool);
    const result = spawnSync(
      process.execPath,
      [bin, ...args, "--all-features", "--disable-custom-descriptors"],
      { stdio: "inherit" },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`Binaryen ${tool} failed to prepare the static image.`);
  };
  const file = (name) => join(dir, name);
  const image = file("pcalc-static-image.bin");
  const stripped = file("pcalc-code.wasm");
  const initText = file("pcalc-init.wat");
  const initWasm = file("pcalc-init.wasm");
  const packedFile = file("pcalc-packed.wasm");
  run(
    "wasm-opt",
    input,
    "--separate-data-segments",
    "--pass-arg=separate-data-segments-global-base@0",
    "--pass-arg=separate-data-segments@" + image,
    "-o",
    stripped,
  );
  const memory = readFileSync(image);
  const address = memory.findIndex((x) => x !== 0);
  if (address < 0) throw new Error("Missing static image.");
  const archive = huffman(compress(memory.subarray(address)));
  if (archive.bytes.length + archive.tokenCount > address)
    throw new Error("Static image lacks a disjoint initialization buffer.");
  const original = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(input)));
  const originalMemory = Buffer.from(original.exports.memory.buffer);
  writeFileSync(
    initText,
    decoder(archive, address, originalMemory.length / 65536, maxBytes / 65536),
  );
  run("wasm-as", initText, "-o", initWasm);
  run("wasm-merge", stripped, "engine", initWasm, "init", "-o", packedFile);
  const packed = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(packedFile)));
  if (!Buffer.from(packed.exports.memory.buffer).equals(originalMemory)) {
    throw new Error("Packed WASM does not reproduce the complete initial memory image.");
  }
  return packedFile;
}

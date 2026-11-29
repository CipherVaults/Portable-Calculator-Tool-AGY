/* Portable Calculator Tool — Dedicated Web Worker Raw-ABI WASM Host
 * Exposes M1's exact C-ABI: pc_abi(), pc_in(len), pc_call(op_len, req_len), pc_out().
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

let wasmExports = null;
let initError = null;

function callRaw(op, reqJson) {
  if (!wasmExports) {
    return JSON.stringify({
      ok: "false",
      error: {
        code: "engine_not_ready",
        field: null,
        message: initError || "WASM engine is not initialized.",
      },
    });
  }
  const opBytes = encoder.encode(String(op));
  const reqBytes = encoder.encode(String(reqJson));
  const total = opBytes.length + reqBytes.length;
  const ptr = wasmExports.pc_in(total);
  if (ptr === 0) {
    return JSON.stringify({
      ok: "false",
      error: {
        code: "request_too_large",
        field: null,
        message: "Request exceeds WASM input buffer limit.",
      },
    });
  }
  const mem = new Uint8Array(wasmExports.memory.buffer, ptr, total);
  mem.set(opBytes, 0);
  mem.set(reqBytes, opBytes.length);
  const outLen = wasmExports.pc_call(opBytes.length, reqBytes.length);
  const outPtr = wasmExports.pc_out();
  return decoder.decode(new Uint8Array(wasmExports.memory.buffer, outPtr, outLen));
}

async function initEngine(msg) {
  if (typeof WebAssembly !== "object" || typeof WebAssembly.instantiate !== "function") {
    throw new Error("WebAssembly is not supported in this browser.");
  }
  let bytes;
  if (msg.wasmBytes instanceof ArrayBuffer) {
    bytes = new Uint8Array(msg.wasmBytes);
  } else if (ArrayBuffer.isView(msg.wasmBytes)) {
    bytes = new Uint8Array(msg.wasmBytes.buffer, msg.wasmBytes.byteOffset, msg.wasmBytes.byteLength);
  } else {
    const wasmUrl = msg.wasmUrl || "../../engine.wasm";
    const resp = await fetch(wasmUrl, { cache: "no-store" });
    if (!resp.ok) {
      throw new Error("Failed to fetch engine.wasm (HTTP " + resp.status + ")");
    }
    bytes = new Uint8Array(await resp.arrayBuffer());
  }
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exports = instance.exports;
  if (typeof exports.pc_abi !== "function" || exports.pc_abi() !== 1) {
    throw new Error("Unexpected WASM ABI version.");
  }
  wasmExports = exports;
  initError = null;
  const versionsRaw = callRaw("meta.versions", "{}");
  return JSON.parse(versionsRaw);
}

self.addEventListener("message", async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;
  const { id, type } = msg;

  if (type === "init") {
    try {
      const meta = await initEngine(msg);
      self.postMessage({ id, ok: true, meta });
    } catch (err) {
      initError = err instanceof Error ? err.message : String(err);
      self.postMessage({ id, ok: false, error: initError });
    }
    return;
  }

  if (type === "call") {
    try {
      const raw = callRaw(msg.op, msg.req);
      self.postMessage({ id, ok: true, raw });
    } catch (err) {
      self.postMessage({
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
});

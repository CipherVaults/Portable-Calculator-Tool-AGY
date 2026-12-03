/* Portable Calculator Tool — Unified Async Engine Host
 * 1. Tauri v2 desktop: native Rust IPC (`engine_call`).
 * 2. Served PWA: Dedicated Web Worker hosting raw-ABI `engine.wasm`.
 * 3. Single-file offline HTML: Dedicated Blob Worker (with direct async WASM fallback if file:// blocks Blob Workers).
 */

let mode = "uninitialized";
let worker = null;
let directExports = null;
let nextId = 1;
const pending = new Map();
let cachedMeta = null;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

function decodeBase64(b64) {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function getTauriInvoke() {
  return window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function"
    ? window.__TAURI__.core.invoke
    : null;
}

function postWorker(payload, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...payload, id }, transfer);
  });
}

function attachWorkerListeners(w) {
  w.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.ok) {
      entry.resolve(msg);
    } else {
      entry.reject(new Error(msg.error || "Worker call failed."));
    }
  });
  w.addEventListener("error", (event) => {
    const err = new Error(event.message || "Engine worker error.");
    for (const entry of pending.values()) {
      entry.reject(err);
    }
    pending.clear();
  });
}

function callDirectRaw(op, reqJson) {
  const opBytes = encoder.encode(String(op));
  const reqBytes = encoder.encode(String(reqJson));
  const total = opBytes.length + reqBytes.length;
  const ptr = directExports.pc_in(total);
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
  const mem = new Uint8Array(directExports.memory.buffer, ptr, total);
  mem.set(opBytes, 0);
  mem.set(reqBytes, opBytes.length);
  const outLen = directExports.pc_call(opBytes.length, reqBytes.length);
  const outPtr = directExports.pc_out();
  return decoder.decode(new Uint8Array(directExports.memory.buffer, outPtr, outLen));
}

export async function initEngine() {
  const invoke = getTauriInvoke();
  if (invoke) {
    const raw = await invoke("engine_call", { op: "meta.versions", req: "{}" });
    const parsed = JSON.parse(raw);
    if (parsed.ok !== "true") {
      throw new Error(parsed.error?.message || "Tauri engine check failed.");
    }
    mode = "tauri";
    cachedMeta = parsed.result;
    return { mode, meta: cachedMeta };
  }

  if (typeof WebAssembly !== "object" || typeof WebAssembly.instantiate !== "function") {
    throw new Error("WebAssembly is disabled or unsupported in this browser.");
  }

  const embeddedWasmEl = document.getElementById("pcalc-wasm-b64");
  const embeddedWorkerEl = document.getElementById("pcalc-worker-src");

  if (embeddedWasmEl && embeddedWasmEl.textContent) {
    const wasmBytes = decodeBase64(embeddedWasmEl.textContent);
    if (typeof Worker === "function" && embeddedWorkerEl && embeddedWorkerEl.textContent) {
      try {
        const blob = new Blob([embeddedWorkerEl.textContent], { type: "text/javascript" });
        const blobUrl = URL.createObjectURL(blob);
        worker = new Worker(blobUrl);
        attachWorkerListeners(worker);
        const copy = wasmBytes.slice();
        const res = await postWorker({ type: "init", wasmBytes: copy.buffer }, [copy.buffer]);
        URL.revokeObjectURL(blobUrl);
        if (res.meta && res.meta.ok === "true") {
          mode = "worker-single";
          cachedMeta = res.meta.result;
          return { mode, meta: cachedMeta };
        }
      } catch {
        if (worker) {
          worker.terminate();
          worker = null;
        }
      }
    }
    // Graceful direct async WASM fallback when file:// restricts Blob Workers
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    if (typeof instance.exports.pc_abi !== "function" || instance.exports.pc_abi() !== 1) {
      throw new Error("Unexpected embedded WASM ABI version.");
    }
    directExports = instance.exports;
    const versions = JSON.parse(callDirectRaw("meta.versions", "{}"));
    if (versions.ok !== "true") {
      throw new Error("Embedded WASM meta.versions check failed.");
    }
    mode = "wasm-single";
    cachedMeta = versions.result;
    return { mode, meta: cachedMeta };
  }

  if (typeof Worker !== "function") {
    throw new Error("Web Workers are unavailable in this browser.");
  }

  const workerUrl = new URL("./src/worker/engine-worker.js", window.location.href);
  const wasmUrl = new URL("./engine.wasm", window.location.href);
  worker = new Worker(workerUrl.href);
  attachWorkerListeners(worker);
  const res = await postWorker({ type: "init", wasmUrl: wasmUrl.href });
  if (!res.meta || res.meta.ok !== "true") {
    throw new Error("WASM engine initialization returned an invalid envelope.");
  }
  mode = "worker";
  cachedMeta = res.meta.result;
  return { mode, meta: cachedMeta };
}

export async function engineCall(op, reqObj = {}) {
  const reqJson = typeof reqObj === "string" ? reqObj : JSON.stringify(reqObj);
  let raw;
  if (mode === "tauri") {
    const invoke = getTauriInvoke();
    raw = await invoke("engine_call", { op, req: reqJson });
  } else if (mode === "worker" || mode === "worker-single") {
    const res = await postWorker({ type: "call", op, req: reqJson });
    raw = res.raw;
  } else if (mode === "wasm-single" && directExports) {
    raw = await Promise.resolve().then(() => callDirectRaw(op, reqJson));
  } else {
    return {
      ok: "false",
      error: {
        code: "engine_not_ready",
        field: null,
        message: "Calculation engine is not ready.",
      },
    };
  }
  return JSON.parse(raw);
}

export function getEngineMode() {
  return mode;
}

// History v1 fixes its optional snapshot property on disk. Rust owns that wire
// name, including for older JSON exports and profiles opened in a newer app.
export function historySnapshot(entry) {
  return entry?.[cachedMeta?.historySnapshotField];
}

export function getEngineMeta() {
  return cachedMeta;
}

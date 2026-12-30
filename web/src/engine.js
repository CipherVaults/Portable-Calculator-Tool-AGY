/* Portable Calculator Tool — Unified Async Engine Host
 * 1. Tauri v2 desktop: native Rust IPC (`engine_call`).
 * 2. Served PWA: Dedicated Web Worker hosting raw-ABI `engine.wasm`.
 * 3. Single-file offline HTML: Dedicated Blob Worker (with direct async WASM fallback if file:// blocks Blob Workers).
 *
 * Hardening (UX-20):
 * - Per-call timeout, AbortSignal cancellation, and stale-generation suppression per logical group
 * - Bounded in-flight worker queue
 * - Automatic Worker termination & clean restart/recovery on crash or timeout
 */

import { decodeBase64 } from "./base64.js";
import { timeEngineCall, finishEngineCall, reportWorkerStop } from "./diagnostics.js";

const ENGINE_DEFAULT_TIMEOUT_MS = 15000;
const ENGINE_MAX_PENDING = 128;

let mode = "uninitialized";
let worker = null;
let workerEpoch = 0;
let workerBroken = false;
let workerRestartPromise = null;
let workerConfig = null;
let directExports = null;
let nextId = 1;
const pending = new Map();
const groupLatestGen = new Map();
let cachedMeta = null;
let restartCount = 0;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

function getTauriInvoke() {
  return window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function"
    ? window.__TAURI__.core.invoke
    : null;
}

function makeEngineError(code, message) {
  return {
    ok: "false",
    error: { code, field: null, message },
  };
}

function cleanupPendingEntry(entry) {
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (entry.signal && entry.onAbort) {
    entry.signal.removeEventListener("abort", entry.onAbort);
    entry.onAbort = null;
  }
}

function failAllPending(reason, code = "worker_error") {
  for (const [id, entry] of pending) {
    pending.delete(id);
    cleanupPendingEntry(entry);
    if (entry.returnEnvelope) {
      entry.resolve(makeEngineError(code, reason));
    } else {
      entry.reject(new Error(reason));
    }
  }
}

function terminateWorkerInstance() {
  workerEpoch += 1;
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // ignore termination failure
    }
    worker = null;
  }
  workerBroken = true;
}

function attachWorkerListeners(w, epoch) {
  w.addEventListener("message", (event) => {
    if (epoch !== workerEpoch) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    cleanupPendingEntry(entry);
    if (entry.group && groupLatestGen.get(entry.group) !== entry.groupGen) {
      if (entry.returnEnvelope) {
        entry.resolve(makeEngineError("cancelled", "Superseded by a newer request."));
      } else {
        entry.reject(new Error("Superseded by a newer request."));
      }
      return;
    }
    if (msg.ok) {
      entry.resolve(msg);
    } else if (entry.returnEnvelope) {
      entry.resolve(makeEngineError("worker_error", msg.error || "Worker call failed."));
    } else {
      entry.reject(new Error(msg.error || "Worker call failed."));
    }
  });
  const onCrash = (event) => {
    if (epoch !== workerEpoch) return;
    const reason = event?.message || "Engine worker stopped unexpectedly.";
    terminateWorkerInstance();
    if (!pending.size) reportWorkerStop();
    failAllPending(reason, "worker_crashed");
  };
  w.addEventListener("error", onCrash);
  w.addEventListener("messageerror", onCrash);
}

function postWorkerRaw(w, epoch, payload, transfer = [], opts = {}) {
  const {
    timeoutMs = ENGINE_DEFAULT_TIMEOUT_MS,
    signal = null,
    group = null,
    groupGen = 0,
    returnEnvelope = false,
  } = opts;

  if (signal?.aborted) {
    if (returnEnvelope) return Promise.resolve(makeEngineError("cancelled", "Calculation cancelled."));
    return Promise.reject(new Error("Calculation cancelled."));
  }
  if (pending.size >= ENGINE_MAX_PENDING) {
    const errMsg = "Engine request queue limit reached.";
    if (returnEnvelope) return Promise.resolve(makeEngineError("queue_full", errMsg));
    return Promise.reject(new Error(errMsg));
  }

  return new Promise((resolve, reject) => {
    const id = nextId++;
    const entry = {
      resolve,
      reject,
      timer: null,
      signal,
      onAbort: null,
      group,
      groupGen,
      returnEnvelope,
    };

    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      entry.timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        cleanupPendingEntry(entry);
        // Uninterruptible WASM call timed out: terminate & mark worker for clean restart
        if (epoch === workerEpoch) {
          terminateWorkerInstance();
          failAllPending("Calculation timed out; engine restarting.", "timeout");
        }
        if (returnEnvelope) {
          resolve(makeEngineError("timeout", "Calculation timed out."));
        } else {
          reject(new Error("Calculation timed out."));
        }
      }, timeoutMs);
    }

    if (signal && typeof signal.addEventListener === "function") {
      entry.onAbort = () => {
        if (!pending.has(id)) return;
        pending.delete(id);
        cleanupPendingEntry(entry);
        if (returnEnvelope) {
          resolve(makeEngineError("cancelled", "Calculation cancelled."));
        } else {
          reject(new Error("Calculation cancelled."));
        }
      };
      signal.addEventListener("abort", entry.onAbort, { once: true });
    }

    pending.set(id, entry);
    try {
      w.postMessage({ ...payload, id }, transfer);
    } catch (err) {
      pending.delete(id);
      cleanupPendingEntry(entry);
      const msg = err instanceof Error ? err.message : String(err);
      if (epoch === workerEpoch) {
        terminateWorkerInstance();
      }
      if (returnEnvelope) resolve(makeEngineError("worker_error", msg));
      else reject(err instanceof Error ? err : new Error(msg));
    }
  });
}

async function spawnWorkerFromConfig(cfg) {
  let blobUrl = null;
  let w = null;
  const epoch = ++workerEpoch;
  try {
    if (cfg.kind === "worker-single") {
      const blob = new Blob([cfg.workerSrc], { type: "text/javascript" });
      blobUrl = URL.createObjectURL(blob);
      w = new Worker(blobUrl);
      worker = w;
      attachWorkerListeners(w, epoch);
      const copy = cfg.wasmBytes.slice();
      const res = await postWorkerRaw(
        w,
        epoch,
        { type: "init", wasmBytes: copy.buffer },
        [copy.buffer],
        { timeoutMs: 20000 },
      );
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
      if (!res.meta || res.meta.ok !== "true") {
        throw new Error("Embedded WASM worker initialization failed.");
      }
      workerBroken = false;
      cachedMeta = res.meta.result;
      return cachedMeta;
    }

    w = new Worker(cfg.workerUrl);
    worker = w;
    attachWorkerListeners(w, epoch);
    const res = await postWorkerRaw(
      w,
      epoch,
      { type: "init", wasmUrl: cfg.wasmUrl, integrity: cfg.integrity },
      [],
      { timeoutMs: 20000 },
    );
    if (!res.meta || res.meta.ok !== "true") {
      throw new Error("WASM engine initialization returned an invalid envelope.");
    }
    workerBroken = false;
    cachedMeta = res.meta.result;
    return cachedMeta;
  } catch (err) {
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
    }
    if (w) {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
    if (worker === w) {
      worker = null;
      workerBroken = true;
    }
    throw err;
  }
}

export async function restartEngineWorker() {
  if (!workerConfig || (mode !== "worker" && mode !== "worker-single")) {
    return false;
  }
  if (workerRestartPromise) {
    await workerRestartPromise;
    return !workerBroken && worker !== null;
  }
  terminateWorkerInstance();
  failAllPending("Engine worker restarted.", "worker_restarted");
  workerRestartPromise = spawnWorkerFromConfig(workerConfig)
    .then(() => {
      restartCount += 1;
      return true;
    })
    .finally(() => {
      workerRestartPromise = null;
    });
  return workerRestartPromise;
}

async function ensureWorkerReady() {
  if (worker && !workerBroken) return true;
  if (!workerConfig) return false;
  try {
    return await restartEngineWorker();
  } catch {
    return false;
  }
}

export function cancelEngineGroup(group) {
  if (!group) return 0;
  const nextGen = (groupLatestGen.get(group) || 0) + 1;
  groupLatestGen.set(group, nextGen);
  let cancelled = 0;
  for (const [id, entry] of pending) {
    if (entry.group === group && entry.groupGen < nextGen) {
      pending.delete(id);
      cleanupPendingEntry(entry);
      cancelled += 1;
      if (entry.returnEnvelope) {
        entry.resolve(makeEngineError("cancelled", "Calculation cancelled."));
      } else {
        entry.reject(new Error("Calculation cancelled."));
      }
    }
  }
  return cancelled;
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
      const cfg = {
        kind: "worker-single",
        workerSrc: embeddedWorkerEl.textContent,
        wasmBytes,
      };
      try {
        await spawnWorkerFromConfig(cfg);
        workerConfig = cfg;
        mode = "worker-single";
        return { mode, meta: cachedMeta };
      } catch {
        terminateWorkerInstance();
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
  const cfg = {
    kind: "worker",
    workerUrl: workerUrl.href,
    wasmUrl: wasmUrl.href,
    integrity: document.querySelector('meta[name="pct-engine"]')?.content,
  };
  await spawnWorkerFromConfig(cfg);
  workerConfig = cfg;
  mode = "worker";
  return { mode, meta: cachedMeta };
}

export async function engineCall(op, reqObj = {}, options = {}) {
  const start = timeEngineCall();
  try {
    const answer = await dispatchToEngine(op, reqObj, options);
    finishEngineCall(start, answer?.error?.code, op);
    return answer;
  } catch (error) {
    finishEngineCall(start, "engine_exception", op);
    throw error;
  }
}

async function dispatchToEngine(op, reqObj, options) {
  const { timeoutMs = ENGINE_DEFAULT_TIMEOUT_MS, signal = null, group = null } = options || {};
  if (signal?.aborted) {
    return makeEngineError("cancelled", "Calculation cancelled.");
  }
  let groupGen = 0;
  if (group) {
    groupGen = (groupLatestGen.get(group) || 0) + 1;
    groupLatestGen.set(group, groupGen);
    for (const [id, entry] of pending) {
      if (entry.group === group && entry.groupGen < groupGen) {
        pending.delete(id);
        cleanupPendingEntry(entry);
        if (entry.returnEnvelope) {
          entry.resolve(makeEngineError("cancelled", "Superseded by a newer request."));
        } else {
          entry.reject(new Error("Superseded by a newer request."));
        }
      }
    }
  }

  const reqJson = typeof reqObj === "string" ? reqObj : JSON.stringify(reqObj);
  let raw;
  if (mode === "tauri") {
    const invoke = getTauriInvoke();
    raw = await invoke("engine_call", { op, req: reqJson });
  } else if (mode === "worker" || mode === "worker-single") {
    const ready = await ensureWorkerReady();
    if (!ready || !worker) {
      return makeEngineError("engine_not_ready", "Calculation engine worker could not be restarted.");
    }
    const res = await postWorkerRaw(
      worker,
      workerEpoch,
      { type: "call", op, req: reqJson },
      [],
      { timeoutMs, signal, group, groupGen, returnEnvelope: true },
    );
    if (res && res.ok === "false") {
      return res;
    }
    raw = res.raw;
  } else if (mode === "wasm-single" && directExports) {
    raw = await Promise.resolve().then(() => callDirectRaw(op, reqJson));
  } else {
    return makeEngineError("engine_not_ready", "Calculation engine is not ready.");
  }

  if (signal?.aborted || (group && groupLatestGen.get(group) !== groupGen)) {
    return makeEngineError("cancelled", "Superseded by a newer request.");
  }
  return JSON.parse(raw);
}

export function getEngineMode() {
  return mode;
}

export function getEngineHealth() {
  return {
    mode,
    ready: mode === "tauri" || mode === "wasm-single" || (Boolean(worker) && !workerBroken),
    pendingCount: pending.size,
    restartCount,
  };
}

// Native and browser history loads return the canonical snapshot property.
export function historySnapshot(entry) {
  return entry?.instrumentState;
}

// Distribution and older Statistics rows store the complete answer in the
// second working line. Require both the exact expression and a full-length
// preview before taking more digits from it.
export function fullHistoryResult(entry) {
  const result = historySnapshot(entry)?.result;
  if (typeof result === "string") return result;
  const preview = entry?.result;
  const lines = entry?.ref?.traceLines;
  const source = entry?.inputs?.workbench;
  const hasWorking = source === "distribution" ||
    (source === "stat" && ["tests", "intervals", "models"].includes(entry.inputs.statTab));
  if (entry?.tool === "scientific" && hasWorking && typeof entry.expression === "string" &&
      typeof preview === "string" && preview.length >= 512 && Array.from(preview).length === 512 &&
      Array.isArray(lines) && lines.length === 2 && lines[0] === entry.expression &&
      typeof lines[1] === "string" && lines[1].startsWith(preview)) return lines[1];
  return preview;
}

// Keep the marker on screen only. Copy, CSV and replay must never include it.
export function historyPreview(entry) {
  const full = fullHistoryResult(entry);
  const text = entry?.result;
  return typeof full === "string" && typeof text === "string" && full.length > text.length && full.startsWith(text)
    ? text + "…" : text;
}

export function getEngineMeta() {
  return cachedMeta;
}

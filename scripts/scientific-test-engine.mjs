// Share the application's raw ABI with the focused Calculate tests.
// An unbuilt local checkout can still run purely JavaScript checks. On CI
// the verified engine must exist before these tests start.
import { existsSync, readFileSync } from "node:fs";
import { ENGINE_WASM, WasmEngine } from "./check-wasm.mjs";

export const skipEngine = existsSync(ENGINE_WASM) ? false : "Run node scripts/build-wasm.mjs first.";
if (skipEngine && (process.env.CI === "true" || process.env.PCT_REQUIRE_ENGINE === "1"))
  throw Error("Missing target/engine/engine.wasm. " + skipEngine);

let engine;
export function callScientific(op, request) {
  engine ??= new WasmEngine(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(ENGINE_WASM)), {}));
  return JSON.parse(engine.call(op, JSON.stringify(request)));
}

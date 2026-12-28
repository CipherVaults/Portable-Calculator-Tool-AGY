#!/usr/bin/env node
// Undo when History is full (PART 10 of history-cleanup-followup-qa.mjs), in separate processes
// (browser checks in two halves, desktop) so that each stays inside that script's time limit.
// Passes only if every run passes.
// The whole History follow-up suite is: history-cleanup-followup-qa.mjs (PARTS 1-9) and this.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./history-cleanup-followup-qa.mjs", import.meta.url));
let failed = 0;
const runs = ["web:1", "web:2", "desktop"];
for (const platform of runs) {
  const run = spawnSync(process.execPath, [script, `--capacity=${platform}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  process.stdout.write(run.stdout || "");
  process.stderr.write(run.stderr || "");
  if (run.status !== 0) failed += 1;
}
console.log(`history-undo-capacity-qa ${failed === 0 ? "PASS" : "FAIL"}: ${runs.length - failed} of ${runs.length} runs passed`);
if (failed) process.exitCode = 1;

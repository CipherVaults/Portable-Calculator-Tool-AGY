#!/usr/bin/env node
// Optional high-memory check of real exports and the WASM import validator.
//   node scripts/backup-limits-qa.mjs [-1|0|1]
// Supply one offset to run that size in its own process. No files are written.
import assert from "node:assert/strict";
import {
  buildExportBundle, MAX_BUNDLE_IMPORT_BYTES, MAX_NOTE_BODY_BYTES, preflightExportBundle, validateImportBundle,
} from "../web/src/storage-core.js";
import { callScientific } from "./scientific-test-engine.mjs";

async function check(offset) {
  const notes = Array.from({ length: 22 }, (_, i) => ({
    schemaVersion: 1, id: "n" + i, headline: "Sample", body: "", updatedAtMs: 1766000000001,
  }));
  const bundle = buildExportBundle({ appVersion: "3.0.0", historyEntries: [], notes });
  const overhead = preflightExportBundle(bundle).bytes;
  const full = "a".repeat(MAX_NOTE_BODY_BYTES);
  for (const note of notes.slice(0, -1)) note.body = full;
  notes.at(-1).body = "b".repeat(MAX_BUNDLE_IMPORT_BYTES - overhead - 21 * full.length + offset);
  const file = preflightExportBundle(bundle);
  assert.equal(file.bytes, 128 * 1024 * 1024 + offset);
  assert.equal(Buffer.byteLength(file.json), file.bytes);
  assert.equal(file.ok, offset <= 0);
  const result = await validateImportBundle(file.json, callScientific);
  assert.equal(result.ok, file.ok);
  if (file.ok) assert.deepEqual(result.bundle.notes, notes);
  else assert.equal(result.code, "bundle_too_large");
  console.log("PASS", file.bytes, "bytes", file.ok ? "22 notes restored" : "refused by both checks");
}

const offsets = process.argv.slice(2);
assert(offsets.length <= 1 && offsets.every(o => ["-1", "0", "1"].includes(o)), "Expected one of -1, 0, 1");
for (const offset of offsets.length ? offsets.map(Number) : [-1, 0, 1]) await check(offset);

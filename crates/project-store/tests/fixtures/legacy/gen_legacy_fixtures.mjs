// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0
//
// Regenerates the v1/v2 legacy bundle fixtures with the app's own exporter
// (web/src/storage-core.js buildExportBundle + preflightExportBundle), so the import tests
// read exactly what the shipped app writes. Run from the repository root:
//   node crates/project-store/tests/fixtures/legacy/gen_legacy_fixtures.mjs
// The sample data below is synthetic; exportedAt is pinned so the output is reproducible.

import { writeFileSync } from "node:fs";
import { buildExportBundle, preflightExportBundle } from "../../../../../web/src/storage-core.js";

const outDir = new URL(".", import.meta.url);

const settings = { schemaVersion: 1, angleUnit: "deg", decimalPlaces: 10, theme: "dark", locale: "ar-EG" };
const countdowns = {
  schemaVersion: 1,
  items: [
    { id: "cd-1", title: "Exam day", target: "2027-01-15T09:00:00.000Z", createdAt: 1765400000000 },
    { id: "cd-2", title: "Release \u{1F680}", target: "2027-03-01T00:00:00.000Z", createdAt: 1765400001000 },
  ],
};
const historyEntries = [];
for (let i = 0; i < 600; i++) {
  historyEntries.push({
    schemaVersion: 1,
    id: "h-" + i,
    expression: i % 7 === 0 ? "sqrt(2)" : i + "*3/4",
    result: i % 7 === 0 ? "1.4142135623730951" : String((i * 3) / 4),
    createdAt: 1765400000000 + i * 1000,
    protected: i % 50 === 0,
    tags: i % 3 === 0 ? ["work", "مالية"] : [],
  });
}
const notes = [
  { schemaVersion: 1, id: "n-1", headline: "Formulas", body: "Line one\nLine two\t\"quoted\" \\ back", createdAt: 1765400000000 },
  { schemaVersion: 1, id: "n-2", headline: "ملاحظة", body: "x".repeat(20000), createdAt: 1765400005000 },
];
const lists = [];
for (let i = 0; i < 26; i++) {
  const values = i < 2 ? ["1", "2.5", "-3", "4e2"] : [];
  lists.push({ name: "List" + (i + 1), values, colors: values.map((_, j) => j % 4) });
}
const project = {
  projectVersion: 1,
  memoryBank: { slots: [{ value: "12.5", display: "A" }, { value: "-3" }] },
  scientificSession: null,
  statListFiles: { 1: { version: 1, lists }, 2: null },
  geometryFigures: {},
};

function write(name, bundle) {
  bundle.exportedAt = "2026-12-11T12:00:00.000Z";
  const pre = preflightExportBundle(bundle);
  if (!pre.ok) throw new Error("preflight failed for " + name);
  writeFileSync(new URL(name, outDir), pre.json);
}

write("bundle_v1.json", buildExportBundle({ appVersion: "2.4.0", settings, countdowns, historyEntries, notes }));
write("bundle_v2.json", buildExportBundle({ appVersion: "3.0.0", settings, countdowns, historyEntries, notes, project }));
write("bundle_v1_empty.json", buildExportBundle({ appVersion: "2.0.0" }));

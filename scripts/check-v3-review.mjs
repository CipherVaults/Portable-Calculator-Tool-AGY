// Check the paths in the reader's index against a fresh math-stress run.
// A linked example only demonstrates the assertions attached to its ID.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scripts = dirname(fileURLToPath(import.meta.url));
const root = dirname(scripts);
const doc = name => readFileSync(join(root, "Documentation", "pbs", name), "utf8");
const folder = resolve(process.argv[2] || process.env.PCT_MATH_QA_DIR || join(root, "target", "math-stress"));
const revision = process.argv[3] || execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
assert.match(revision, /^[a-f0-9]{40}$/, "Use the full commit ID");
const read = name => JSON.parse(readFileSync(join(folder, name), "utf8"));
const report = read("MATH_ACCURACY_REPORT.json");
const sprint = read("V3_SPRINT_ORACLES.json");
const wasm = createHash("sha256").update(readFileSync(join(root, "target", "engine", "engine.wasm"))).digest("hex");
for (const study of [report, sprint]) {
  assert.equal(study.base, revision, "The reports must be from the requested revision");
  assert.equal(study.wasmSha256, wasm, "The report and local engine bytes differ");
}
assert.equal(report.cleanSource, true);
assert.equal(sprint.workingTreeModified, false);
assert.deepEqual(report.missingUI, []);
assert.equal(report.summary.pass, true);
assert.equal(report.summary.diagnostic, false);
assert.equal(report.summary.spatialOnly, false);
assert.deepEqual(report.summary.sprint, { passed: sprint.passed, executed: sprint.executed, pass: true });
assert.equal(sprint.pass, true);
assert.equal(sprint.executed, sprint.results.length);
assert.equal(sprint.passed, sprint.executed);

const suites = [
  ["Sprint", sprint.results, true, sprint.executed],
  ["Engine", report.engine, true, report.summary.engineCases],
  ["Screen", report.ui, false, report.summary.uiObservations],
  ["Audit engine", report.auditEngine, true, report.summary.auditEngineCases],
  ["Audit screen", report.auditUi, false, report.summary.auditUiObservations],
];
const observed = new Set();
for (const [label, rows, compare, expected] of suites) {
  assert.equal(rows.length, expected, label + " count");
  assert.ok(rows.length > 0, label + " missing");
  const found = new Set();
  for (const row of rows) {
    assert.ok(row.id && !found.has(row.id), label + " duplicate or missing ID " + row.id);
    found.add(row.id);
    observed.add(row.id);
    assert.equal(row.pass, true, label + " failed " + row.id);
    if (compare) assert.equal(row.parity, true, label + " native/WASM difference " + row.id);
  }
}

const matrix = doc("V3_CONFORMANCE_MATRIX.md").split("## Findings\n")[1].split("## Executable cross-reference")[0];
const ids = Array.from(matrix.matchAll(/^\|\s*([A-Z]+-?\d\d|SA3-\d\d)\s*·/gm), m => m[1]);
assert.equal(ids.length, 199);
assert.equal(new Set(ids).size, ids.length);
const linked = new Set();
const keys = [];
const counts = { Examples: 0, Review: 0, Future: 0 };
const review = doc("V3_REVIEW_INDEX.md");
for (const line of review.split("\n")) {
  if (!/^\| (?:[A-Z]+-?\d\d|SA3-\d\d) \|/.test(line)) continue;
  const cols = line.split("|").slice(1, -1).map(cell => cell.trim());
  assert.equal(cols.length, 6, line);
  const [id, area, kind, examples, source, exercise] = cols;
  keys.push(id);
  assert.ok(area && exercise && Object.hasOwn(counts, kind), id);
  counts[kind]++;
  if (source !== "—") {
    const name = source.match(/^\[([a-z0-9.-]+)\]\(\.\.\/\.\.\/scripts\/\1\)$/)?.[1];
    assert.ok(name && name.endsWith(".mjs") && statSync(join(scripts, name)).isFile(), id + " related check");
  }
  if (kind !== "Examples") {
    assert.equal(examples, "—", id);
    continue;
  }
  const labels = examples.split(", ");
  assert.equal(new Set(labels).size, labels.length, id);
  for (const label of labels) {
    const name = label.match(/^`([^`]+)`$/)?.[1];
    assert.ok(name && observed.has(name), id + " missing result " + label);
    linked.add(name);
  }
}
assert.deepEqual(keys, ids, "The review and matrix must name the same rows in order");
assert.deepEqual(counts, { Examples: 132, Review: 52, Future: 15 });
// Match the printed total as well as the individual names. A new link
// must be reflected in the summary even if it passes the result lookup.
const stated = review.match(/^\| Examples \| (\d+) \| [^|]*?\b(\d+) distinct case IDs\b/m);
assert.ok(stated, "Missing example and case counts in the review index");
assert.equal(Number(stated[1]), counts.Examples, "Example rows in the review summary");
assert.equal(Number(stated[2]), linked.size, "Distinct case IDs in the review summary");
assert.ok(linked.has("sheet-repair-ui"), "Spreadsheet navigation evidence is missing");
assert.ok(linked.size >= 272, "Review coverage decreased");
console.log("Review index OK", { revision, wasm, rows: keys.length, ...counts, linked: linked.size });

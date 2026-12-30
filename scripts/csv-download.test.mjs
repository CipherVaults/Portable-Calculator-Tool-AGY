#!/usr/bin/env node
// Check the file bytes separately from the actual browser downloads in csv-download-qa.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { downloadTextFile } from "../web/src/dom.js";
import { buildHistoryCsv } from "../web/src/storage-core.js";
import { worksheetCsvText, worksheetReadCsv } from "../web/src/tools/worksheet-graphs.js";

async function saved(...args) {
  const before = { document: globalThis.document, window: globalThis.window, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  let blob;
  const node = { style: {}, dataset: {}, classList: { add() {} }, append() {}, setAttribute() {}, click() {}, remove() {}, addEventListener() {} };
  globalThis.document = { createElement: () => node, body: { appendChild() {} } };
  globalThis.window = { setTimeout: run => run() };
  URL.createObjectURL = value => { blob = value; return "blob:test"; };
  URL.revokeObjectURL = () => {};
  try { downloadTextFile(...args); }
  finally {
    Object.assign(globalThis, { document: before.document, window: before.window });
    URL.createObjectURL = before.create;
    URL.revokeObjectURL = before.revoke;
  }
  return { bytes: Buffer.from(await blob.arrayBuffer()), blob };
}
const signature = Buffer.from([0xef, 0xbb, 0xbf]);
const type = "text/csv;charset=utf-8";
const entry = (id, expression, result, body) => ({ id, timestampMs: 0, tool: "percent", calculator: "percent",
  expression, result, savedBy: "manual", note: { headline: body }, inputs: {} });

test("a saved CSV starts with exactly one signature, and the text after it is unchanged", async () => {
  const csv = buildHistoryCsv([
    entry("a", "500 ÷ 7000 × 100", "7.142857142857142857142857142857143%", "Δ 计算"),
    entry("b", "-5", "-5", "試験 مثال, \"q\""), entry("c", "=1+1", "2", "@x"),
  ], new Map(), "snapshot");
  assert.equal(csv.charCodeAt(0), "i".charCodeAt(0), "the CSV text itself has no signature");
  const { bytes, blob } = await saved("history.csv", csv, type);
  assert.deepEqual(bytes.subarray(0, 3), signature);
  assert.deepEqual(bytes.subarray(3), Buffer.from(csv, "utf8"));
  assert.equal(bytes.indexOf(signature, 3), -1);
  assert.equal(blob.type, type);
  // Reading a chosen file drops the signature, so both imports see the plain text.
  assert.equal(await blob.text(), csv);
});

test("CSV media types are case insensitive and an existing signature stays single", async () => {
  const expected = Buffer.from("\uFEFF列,λ\r\n1,2", "utf8");
  for (const mime of ["text/csv", "Text/CSV; charset=UTF-8"]) {
    for (const text of ["列,λ\r\n1,2", "\uFEFF列,λ\r\n1,2"]) {
      assert.deepEqual((await saved("lists.csv", text, mime)).bytes, expected);
    }
  }
});

test("JSON, SVG and an unnamed type are saved as they were", async () => {
  for (const [name, text, mime] of [
    ["p.csv", "a,b", "text/csv-other"], ["b.json", '{"a":"÷ 计算"}', "application/json;charset=utf-8"], ["d.json", "{}", undefined],
    ["g.svg", "<svg>مثال</svg>", "image/svg+xml;charset=utf-8"], ["n.txt", "÷", "text/plain;charset=utf-8"],
  ]) assert.deepEqual((await saved(name, text, mime)).bytes, Buffer.from(text, "utf8"), name);
});

test("a saved worksheet opens again with and without the signature", async () => {
  const cells = [
    { address: "A1", source: "-2", value: "-2" }, { address: "B1", source: "=6÷2×(1+2)", value: "9" },
    { address: "A2", source: "=π", value: "3.141592653589793238462643383279503" },
  ];
  const text = worksheetCsvText(cells, { mode: "formula", angleUnit: "rad" });
  const { blob, bytes } = await saved("worksheet.csv", text, type);
  const plain = new Blob([bytes.subarray(3)]);
  for (const file of [blob, plain]) {
    const read = worksheetReadCsv(await file.text(), "deg");
    assert.equal(read.angleUnit, "rad");
    assert.deepEqual(read.cells.map(cell => [cell.address, cell.source]).filter(([, source]) => source),
      cells.map(cell => [cell.address, cell.source]));
  }
});

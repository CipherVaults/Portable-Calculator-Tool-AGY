import test from "node:test";
import assert from "node:assert/strict";
import { worksheetCsvText, worksheetReadCsv } from "../web/src/tools/worksheet-graphs.js";

const heading = "PCT-Worksheet,1,deg,formula\r\n";
const write = source => worksheetCsvText([{ address: "A1", source }], { mode: "formula", angleUnit: "deg" });

test("source CSV preserves marked text and formula guards at the worksheet byte limit", () => {
  for (const source of ["'0012", "''tag", "'=1+2", "'a,\"b\"\nline", "'" + "x".repeat(1023),
    "=1" + " ".repeat(1022), "'" + "م".repeat(511) + "x"]) {
    const csv = write(source);
    assert.ok(csv.startsWith(heading));
    assert.deepEqual(worksheetReadCsv(csv, "rad"), {
      cells: [{ address: "A1", source }], angleUnit: "deg",
    });
  }
});

test("only a source export can remove a guard and the decoded cell still has a 1,024 byte limit", () => {
  for (const header of ["", "PCT-Worksheet,1,deg,value\r\n"]) {
    assert.equal(worksheetReadCsv(header + "'=1+2", "deg").cells[0].source, "'=1+2");
    assert.throws(() => worksheetReadCsv(header + "''" + "x".repeat(1023), "deg"));
  }
  for (const source of ["'" + "x".repeat(1024), "=" + "1".repeat(1024), "'" + "م".repeat(512)])
    assert.throws(() => worksheetReadCsv(write(source), "rad"));
  assert.throws(() => worksheetReadCsv(heading + "x".repeat(1025), "rad"));
});

import test from "node:test";
import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { worksheetAddress, worksheetBounds, worksheetRewrite } from "../web/src/tools/worksheet-graphs.js";

const move = (dx, dy) => (col, row, fixedCol, fixedRow) =>
  [fixedCol ? col : col + dx, fixedRow ? row : row + dy];
const formula = "=2D2+$D2+D$2+$D$2+D2+2E2+1.25e-3";
const outside = { message: I18N_CATALOGS.en["lcd.sheetAddressLimit"] };

test("moving D2 to any cell preserves fixed coordinates, implicit products and scientific literals", () => {
  for (let col = 0; col < 26; col++) {
    const letter = String.fromCharCode(65 + col);
    for (let row = 1; row <= 999; row++) {
      const address = letter + row;
      assert.equal(worksheetAddress(col, row), address);
      assert.deepEqual(worksheetBounds(address), { col, row, width: 1, height: 1 });
      // Only the implicit product needs parentheses in column E. The
      // independent 2E2 and 1.25e-3 literals must stay exactly as typed.
      const factor = letter === "E" ? "(" + address + ")" : address;
      const expected = "=2" + factor + "+$D" + row + "+" + letter + "$2+$D$2+" + address + "+2E2+1.25e-3";
      assert.equal(worksheetRewrite(formula, move(col - 3, row - 2)), expected, address);
    }
  }
});

test("each edge rejects the first unreachable relative reference and leaves absolute references valid", () => {
  for (const [dx, dy] of [[-4, 0], [23, 0], [0, -2], [0, 998]]) {
    assert.throws(() => worksheetRewrite(formula, move(dx, dy)), outside);
    assert.equal(worksheetRewrite("=$D$2+2E2", move(dx, dy)), "=$D$2+2E2");
  }
});

test("address errors stay distinct from syntax and range capacity errors", () => {
  const invalid = { message: I18N_CATALOGS.en["sci.invalid"] };
  assert.notEqual(invalid.message, outside.message);
  for (const range of ["A0", "AA1", "Y998:Z1000", "XFD1048576"])
    assert.throws(() => worksheetBounds(range), outside);
  for (const range of ["A1:Z999", "A01", "A1::A3", "nonsense"])
    assert.throws(() => worksheetBounds(range), invalid);
});

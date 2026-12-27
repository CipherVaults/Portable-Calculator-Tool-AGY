import assert from "node:assert/strict";
import test from "node:test";
import { parseLocalizedNumber } from "../web/src/locale-number.js";
import { inverseDisplay, inverseFractions } from "../web/src/tools/matrix-entry.js";

const settings = { numberFormat: "NORM", resultFormat: "exact" };
const standard = [["2", "1"], ["1", "2"]];
const proof = {
  method: "gauss_jordan_inverse",
  exact: [["2/3", "-1/3"], ["-1/3", "2/3"]],
  value: [["0.6666666666666666666666666666666667", "-0.3333333333333333333333333333333333"],
    ["-0.3333333333333333333333333333333333", "0.6666666666666666666666666666666667"]],
};
const entered = (source, a = standard, result = proof, locale = "en") =>
  inverseFractions(result, { action: "inverse", a }, (r, c) => parseLocalizedNumber(source[r][c], locale).canonical);

test("only a supplied proof with the right shape and source can be presented", () => {
  const verified = entered(standard);
  assert.deepEqual(inverseDisplay(verified, null, settings, "improper"), { rows: proof.exact, primary: true });
  for (const changes of [{ resultFormat: "decimal" }, { numberFormat: "FIX" }, { numberFormat: "SCI" }, { numberFormat: "ENG" }])
    assert.equal(inverseDisplay(verified, null, { ...settings, ...changes }, "mixed").primary, false);
  for (const exact of [null, [], [["2/3"]], [["1", "1/0"], ["0", "1"]], [["1", "0"], ["0", "1"]]])
    assert.equal(entered(standard, standard, { ...proof, exact }), null);
  for (const token of ["-2", "sqrt(4)", "2/1", "π", "2e0", "2.0000000000000000000000000000000001"])
    assert.equal(entered([[token, "1"], ["1", "2"]]), null);
});

test("lossless decimal entries require an explicit request and an identical signed value", () => {
  const a = [["-1.25", "0"], ["0", "2"]];
  const result = { ...proof, value: [["-0.8", "0"], ["0", "0.5"]], exact: [["-4/5", "0"], ["0", "1/2"]] };
  for (const [lang, literal] of [["en", "-1.25"], ["de", "−1,25"], ["ar", "−١٫٢٥"], ["ja", "－１．２５"]]) {
    const source = [[literal, "0"], ["0", "2"]];
    const verified = entered(source, a, result, lang);
    assert.ok(verified, lang);
    assert.equal(inverseDisplay(verified, null, settings, "improper"), null);
    assert.deepEqual(inverseDisplay(verified, "exact", settings, "improper"), { rows: result.exact, primary: true });
    assert.equal(entered(source, [["1.25", "0"], ["0", "2"]], result, lang), null);
    assert.equal(entered(source, [["-125", "0"], ["0", "2"]], result, lang), null);
  }
  const precise = [["1.234567890123456789012345678901234", "0"], ["0", "2"]];
  const different = [["1.234567890123456789012345678901235", "0"], ["0", "2"]];
  assert.equal(Number(precise[0][0]), Number(different[0][0]));
  assert.equal(entered(precise, different, result), null, "Binary64 equality is not enough");
  for (const token of ["1.2500000000000000000000000000000001", "10000000000000000000000000000000001", "1e-3"]) {
    const rows = [[token, "1"], ["1", "2"]];
    assert.equal(entered(rows, rows), null);
  }
});

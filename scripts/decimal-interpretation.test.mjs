import assert from "node:assert/strict";
import test from "node:test";
import { ambiguousGrouping, parseLocalizedNumber, splitLocalizedList, translateNumberDraft } from "../web/src/locale-number.js";

const dotGroup = new Set(["de", "es", "it", "pt-BR", "tr"]);
const languages = [...dotGroup, "en", "ar", "fr", "ru", "ja", "zh-Hans", "ko"];

test("Grouping remains locale-specific, including old drafts and non-Western digits", () => {
  for (const lang of languages) {
    for (const [raw, decimal, group] of [
      ["4.125", "4.125", "4125"], ["-1.625", "-1.625", "-1625"], ["+12.345", "12.345", "12345"],
      ["999.999", "999.999", "999999"], ["1.000", "1.000", "1000"],
      ["−４．１２５", "-4.125", "-4125"], ["٤.١٢٥", "4.125", "4125"], ["۴.۱۲۵", "4.125", "4125"],
    ]) {
      const expected = dotGroup.has(lang) ? group : decimal;
      assert.equal(parseLocalizedNumber(raw, lang).canonical, expected);
      const hint = ambiguousGrouping(raw, lang);
      assert.equal(hint.length, Number(dotGroup.has(lang)));
      if (hint.length) {
        assert.equal(hint[0].integer, group);
        assert.equal(parseLocalizedNumber(hint[0].decimal, lang).canonical, decimal);
      }
      const restored = translateNumberDraft(raw, lang, "en");
      assert.equal(parseLocalizedNumber(restored.raw, restored.locale).canonical, expected);
    }
    for (const raw of ["", "4", ".125", "0.625", "1.62", "1.6250", "1000.625", "1.625e0",
      "1.625e-5", "1.234,5", "1.234.567", "٤٫١٢٥", "٤٬١٢٥", "1,625", "1.625+1", "a=1.625", "1.2.3"])
      assert.deepEqual(ambiguousGrouping(raw, lang), [], lang + " " + raw);
    assert.equal(parseLocalizedNumber("1.234.567", lang).ok, dotGroup.has(lang));
    assert.equal(parseLocalizedNumber("1.2.3", lang).ok, false);
  }
});

test("List positions follow the localized parser, even around comma decimals and IME delimiters", () => {
  for (const lang of dotGroup) {
    const sequence = "1,625; ４．１２５； 5; −10.007; 4.125,5";
    assert.deepEqual(splitLocalizedList(sequence, lang).values, ["1.625", "4125", "5", "-10007", "4125.5"]);
    assert.deepEqual(ambiguousGrouping(sequence, lang, true), [
      { index: 2, source: "4.125", integer: "4125", decimal: "4,125" },
      { index: 4, source: "-10.007", integer: "-10007", decimal: "-10,007" },
    ]);
    assert.deepEqual(ambiguousGrouping("1.625; 2.5", lang, true).map(x => x.index), [1]);
    assert.deepEqual(ambiguousGrouping("1.625, 0", lang, true).map(x => x.index), [1]);
    assert.deepEqual(ambiguousGrouping("1.625; bad", lang, true), []);
    assert.deepEqual(ambiguousGrouping("1.625; 2.5", lang), []);
    assert.deepEqual(ambiguousGrouping("1.625,5", lang, true), []);
  }
});

test("Decimal reads and grouped reads stay distinct over a deterministic sample", () => {
  let state = 20261227;
  const draw = n => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state % n;
  };
  for (const lang of languages) {
    let grouped = 0;
    for (let i = 0; i < 20000; i++) {
      const whole = String(draw(1600));
      const digits = String(draw(1000000)).padStart(6, "0").slice(0, 1 + draw(6));
      const sign = draw(2) ? "-" : "";
      const exponent = !draw(7) ? "e-2" : "";
      const text = sign + whole + "." + digits + exponent;
      const expected = dotGroup.has(lang) && whole !== "0" && whole.length <= 3 && digits.length === 3 && !exponent;
      const hints = ambiguousGrouping(text, lang);
      assert.equal(hints.length, Number(expected), lang + " " + text);
      assert.equal(parseLocalizedNumber(text, lang).canonical, expected ? text.replace(".", "") : text);
      if (expected) {
        grouped++;
        assert.equal(parseLocalizedNumber(hints[0].decimal, lang).canonical, text);
      }
    }
    if (dotGroup.has(lang)) assert(grouped > 500);
  }
});

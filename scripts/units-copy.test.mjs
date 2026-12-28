import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatLocaleNumber, localizeDigits, setDigitsMode, setLocale, toArabicIndicDigits } from "../web/src/i18n.js";
import { formatLocaleScalarInput, normalizeExpressionNumbers, parseLocalizedNumber, splitLocalizedList,
  unambiguousDecimalText } from "../web/src/locale-number.js";

const source = readFileSync(new URL("../web/src/tools/units.js", import.meta.url), "utf8");
const locales = ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"];
const dotGroups = new Set(["es", "de", "pt-BR", "it", "tr"]);
// Engine text for ordinary Copy. The first row is the ambiguous form.
const ambiguous = ["1.625", "-1.625", "12.345", "-12.345", "999.999", "1.234", "100.001", "-9.000"];
const plain = ["0", "7", "1625", "-1625", "1234567", "0.625", "-0.625", "0.001", "1.5", "1.62", "1.6250", "1.6251", "-7.380000000000001",
  "1000.625", "1234567.891", "1.625e-7", "-1.625e-7", "1.625e21", "1e30", "0.3333333333333333333333333333333333"];
const use = (locale, digits = "latin") => {
  setLocale(locale, { persistLocal: false });
  setDigitsMode(digits, { persistLocal: false });
};
const read = (text, locale) => {
  const parsed = parseLocalizedNumber(text, locale);
  return parsed.ok ? parsed.number : null;
};

// Run the click handler from units.js. It must not need the page.
function ordinaryCopy(value) {
  const body = source.match(/copyBtn\?\.addEventListener\("click", \(\) => \{([^]*?)\n {2}\}\);/)[1];
  const lastResult = Object.freeze({ value }), copied = [];
  Function("lastResult", "copyBtn", "t", "copyToClipboard", "runConvert", "unambiguousDecimalText", body)(
    lastResult, {}, key => key, text => copied.push(text), () => {}, unambiguousDecimalText);
  assert.equal(copied.length, 1);
  return copied[0];
}

test("ordinary Copy adds one zero to the ambiguous form and changes nothing else", () => {
  for (const text of ambiguous) assert.equal(ordinaryCopy(text), text + "0");
  for (const text of plain) assert.equal(ordinaryCopy(text), text);
  for (const text of ["1,625", "1.625 km", "01.625", "1.625.000", "٫", "", "NaN"]) assert.equal(unambiguousDecimalText(text), text);
});

test("the copied number means the same in all 144 language pairs", () => {
  let changedBefore = 0, checked = 0;
  for (const from of locales) for (const to of locales) {
    use(from);
    for (const value of [...ambiguous, ...plain]) {
      const copied = ordinaryCopy(value);
      assert.equal(read(copied, to), Number(value), from + " to " + to + ": " + value);
      // The same number typed with Arabic digits, with the dot or U+066B.
      for (const point of [".", "٫"])
        assert.equal(read(toArabicIndicDigits(copied.replace(".", point)), to), Number(value));
      checked++;
      if (read(value, to) !== Number(value)) changedBefore++;
    }
  }
  assert.equal(checked, 144 * 28);
  assert.equal(changedBefore, 12 * dotGroups.size * ambiguous.length);
});

test("the copied number also works in a formula, a list and a translated field", () => {
  for (const locale of locales) for (const digits of locale === "ar" ? ["latin", "arabic-indic"] : ["latin"]) {
    use(locale, digits);
    for (const value of [...ambiguous, ...plain]) {
      const copied = ordinaryCopy(value);
      assert.equal(Number(normalizeExpressionNumbers(localizeDigits(copied))), Number(value));
      assert.deepEqual(splitLocalizedList(copied + "; 2").values.map(Number), [Number(value), 2]);
      const canonical = parseLocalizedNumber(copied, locale).canonical;
      assert.equal(read(formatLocaleScalarInput(canonical), locale), Number(value));
    }
  }
});

test("genuine grouping keeps its meaning", () => {
  for (const locale of locales) for (const digits of locale === "ar" ? ["latin", "arabic-indic"] : ["latin"]) {
    use(locale, digits);
    for (const value of ["1234", "-1234", "999999", "1234567", "1234567.5"])
      assert.equal(read(formatLocaleNumber(value), locale), Number(value));
    assert.equal(read("1.234", locale), dotGroups.has(locale) ? 1234 : 1.234);
    assert.equal(read("-1.234", locale), dotGroups.has(locale) ? -1234 : -1.234);
  }
});

test("display, canonical Copy, saved text and hand-offs still use the engine's own text", () => {
  assert.equal(source.split("unambiguousDecimalText").length - 1, 2);
  assert.match(source, /const canonicalFull = String\(fullValue \?\? text\);/);
  assert.match(source, /copyToClipboard\(canonicalFull, copyExactBtn,/);
  assert.match(source, /const primaryText = res\.display \+ " " \+ res\.toSymbol;/);
  for (const name of ["Standard", "Percent", "Scientific"]) assert.ok(source.includes("handoffTo" + name + "(lastResult.value);"));
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import * as financial from "../web/src/tools/financial.js";

const read = (...args) => financial.readFinanceDate(...args);
const iso = (text, locale = "en") => read(text, locale).iso;
const pad = n => String(n).padStart(2, "0");

test("each language reads a date in the order in which it writes one", () => {
  const languages = Object.keys(I18N_CATALOGS);
  assert.equal(languages.length, 12);
  for (const locale of languages) {
    const { "cal.spokenDate": pattern } = JSON.parse(
      readFileSync(new URL("../web/i18n/" + locale + ".json", import.meta.url), "utf8"));
    const order = ["year", "month", "day"].sort((a, b) => pattern.indexOf("{{" + a) - pattern.indexOf("{{" + b)).join();
    const text = "3/4/2024";
    if (order === "year,month,day") assert.equal(read(text, locale).problem, "format", locale);
    else assert.equal(iso(text, locale), order === "month,day,year" ? "2024-03-04" : "2024-04-03", locale);
    for (const same of ["2024-3-4", "2024/03/04", "2024.3.4"]) assert.equal(iso(same, locale), "2024-03-04", locale);
  }
});

test("every day of ordinary, leap and century years is read, and the day after it is not", () => {
  for (const year of [1, 1900, 2000, 2023, 2024, 2100, 9999]) for (let month = 1; month <= 12; month++) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
    const full = String(year).padStart(4, "0");
    for (let day = 1; day <= days; day++) {
      const expected = full + "-" + pad(month) + "-" + pad(day);
      assert.equal(iso(expected), expected);
      assert.equal(iso(month + "/" + day + "/" + full), expected);
      assert.equal(iso(day + "." + month + "." + full, "de"), expected);
    }
    for (const day of [0, days + 1]) assert.equal(read(full + "-" + month + "-" + day, "en").problem, "calendar");
  }
  assert.equal(read("0000-01-01", "en").problem, "calendar");
  assert.equal(read("2024-13-01", "en").problem, "calendar");
  assert.equal(read("13/1/2024", "en").problem, "calendar", "an impossible month is not swapped with the day");
});

test("unfinished, short and joined entries are never completed by guessing", () => {
  for (const text of ["", " ", "2024", "2024-", "2024-01", "2024-01-", "-2024-01-15", "1/15", "1/15/24", "24-01-15",
    "20240115", "01152024", "2024-01-157", "12024-01-15", "2024-01-15-", "2024-01/15", "2024--01-15", "Jan 15 2024",
    "2024-1.5-1", "2024-001-15", "2024 01 15", "2024-01-15x", "1e3-01-01"])
    for (const locale of ["en", "de", "ja"]) assert.equal(read(text, locale).problem, "format", text + " " + locale);
});

test("digits and separators typed on other keyboards mean the same day", () => {
  assert.equal(iso(" 2024-01-15 "), "2024-01-15");
  assert.equal(iso("٥/٣/٢٠٢٤", "ar"), "2024-03-05");
  assert.equal(iso("۵/۳/۲۰۲۴", "ar"), "2024-03-05");
  assert.equal(iso("２０２４／１／１５", "ja"), "2024-01-15");
  assert.equal(iso("2024−01−15"), "2024-01-15");
});

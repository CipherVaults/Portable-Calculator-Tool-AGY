#!/usr/bin/env node
// An engine message with its own translation must never show its English text in another language.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";

const source = readFileSync(new URL("../web/src/tools/scientific-errors.js", import.meta.url), "utf8");
const table = source.slice(source.indexOf("const scientificMessages"), source.indexOf("]);", source.indexOf("const scientificMessages")));
const messages = new Map([...table.matchAll(/\["(.+?)", "([\w.]+)"\]/g)].map(([, message, key]) => [message, key]));

test("the engine messages about a small spread and underflow have a translation", () => {
  for (const message of [
    "The spread is too small to measure. Rescale the observations.",
    "The function underflows to zero near this starting value, so a root cannot be determined.",
    "The function underflows to zero in this interval, so its sign cannot be determined.",
  ]) assert(messages.has(message), message);
});

test("every translated engine message has its own text in all 12 languages", () => {
  assert(messages.size >= 19);
  for (const [message, key] of messages) for (const [lang, catalog] of Object.entries(I18N_CATALOGS)) {
    assert(catalog[key], lang + " " + key);
    if (lang !== "en") assert.notEqual(catalog[key], I18N_CATALOGS.en[key], lang + " " + key);
    if (lang !== "en") assert(!catalog[key].includes(message), lang + " " + key);
  }
});

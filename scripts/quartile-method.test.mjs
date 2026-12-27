import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { QUARTILE_METHODS, quartileCaption, quartilesOutdated, savedQuartileMethod, usedQuartileMethod,
  withQuartileMethod } from "../web/src/tools/quartile-method.js";

test("older, damaged and unknown saved choices mean Standard", () => {
  assert.equal(savedQuartileMethod("onData"), "onData");
  for (const old of ["standard", undefined, null, "", "ondata", "OnData", 1, true, {}, ["onData"], "__proto__"])
    assert.equal(savedQuartileMethod(old), "standard");
});

test("only requests that report quartiles carry OnData", () => {
  const asked = [
    { action: "summary", decimalValues: ["2", "4"] },
    { action: "paired", x: [1, 2], y: [3, 4] },
    { kind: "box", values: [2, 4], outliers: true },
  ];
  for (const request of asked) {
    const before = structuredClone(request);
    assert.deepEqual(withQuartileMethod(request, "onData"), { ...before, quartileMode: "onData" });
    assert.equal(withQuartileMethod(request, "standard"), request);
    assert.equal(withQuartileMethod(request, undefined), request);
    assert.deepEqual(request, before);
  }
  for (const request of [{ action: "regression", x: [], y: [] }, { kind: "histogram", values: [1] },
    { kind: "density", values: [1] }, { kind: "t1" }])
    assert.equal(withQuartileMethod(request, "onData"), request);
});

test("the caption names the method the engine reports, never the one asked for", () => {
  const words = { "lab.quartiles": "Quartiles (Q₁, Q₃)" };
  const t = key => words[key];
  assert.equal(quartileCaption({ q1: 3, quartileMode: "standard" }, t), "Quartiles (Q₁, Q₃): Standard");
  assert.equal(quartileCaption({ boxPlot: [], quartileMode: "onData" }, t), "Quartiles (Q₁, Q₃): OnData");
  assert.equal(quartileCaption({ x: { quartileMode: "onData" }, y: { quartileMode: "onData" } }, t),
    "Quartiles (Q₁, Q₃): OnData");
  for (const reply of [{}, null, undefined, { bins: [] }, { quartileMode: "new" }, { x: [1, 2] }]) {
    assert.equal(usedQuartileMethod(reply), null);
    assert.equal(quartileCaption(reply, t), "");
  }
});

test("a shown answer is outdated only when it holds quartiles of the other method", () => {
  const standard = { quartileMode: "standard" }, onData = { quartileMode: "onData" }, bars = { bins: [] };
  assert.equal(quartilesOutdated([bars, standard], "onData"), true);
  assert.equal(quartilesOutdated([bars, standard], "standard"), false);
  assert.equal(quartilesOutdated([onData], undefined), true);
  assert.equal(quartilesOutdated([bars, {}], "onData"), false);
  assert.equal(quartilesOutdated([], "onData"), false);
});

test("every language has the three phrases", () => {
  for (const lang of ["en", "ar", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "tr", "zh-Hans"]) {
    const words = JSON.parse(readFileSync(new URL(`../web/i18n/${lang}.json`, import.meta.url), "utf8"));
    for (const key of ["lab.quartiles", ...QUARTILE_METHODS.map(([, , hint]) => hint)])
      assert.ok(words[key]?.trim(), lang + " " + key);
    assert.match(words["lab.quartiles"], /Q₁.*Q₃/, lang);
  }
});

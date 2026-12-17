import test from "node:test";
import assert from "node:assert/strict";
import { graphPowerText } from "../web/src/tools/graph-notation.js";

test("right-associated powers stay distinct from successive postfix keys", () => {
  for (const [input, label] of [
    ["x²³", "(x²)³"], ["x²^3", "(x²)³"], ["x^23", "x²³"],
    ["x^2³", "x^(2³)"], ["x^2^3", "x^(2³)"], ["x ^ 2 ^ 3", "x^(2³)"],
    ["x^2^3^2", "x^(2^(3²))"], ["x^(x+1)^2", "x^((x+1)²)"],
    ["(x^2)^3", "(x²)³"], ["(x+1)³²", "((x+1)³)²"],
    ["sin(x)²³", "(sin(x)²)³"], ["x(x+1)²³", "x((x+1)²)³"],
    ["mod(x,2)²³", "(mod(x,2)²)³"], ["x mod (x+1)²³", "x mod ((x+1)²)³"],
    ["Y1(x+1)²³", "(Y1(x+1)²)³"],
  ]) assert.equal(graphPowerText(input), label, input);
});

test("numbers, signs and implicit factors keep their intended scope", () => {
  for (const [input, label] of [
    ["x^1e-3", "x^(1e-3)"], ["x^1e−3", "x^(1e−3)"], ["x^.5E+2", "x^(.5E+2)"],
    ["2.5e-1^2", "(2.5e-1)²"], ["x^2.5", "x^2.5"], ["x^(-2)", "x^(-2)"],
    ["x^2e", "x²e"], ["x^2exp(x)", "x²exp(x)"], ["x^2x", "x²x"],
    ["x^-2x", "x^(-2x)"], ["x^−2theta", "x^(−2theta)"], ["x^-2θ", "x^(-2θ)"],
    ["x^2^-3", "x^(2⁻³)"], ["x^-2^3", "x^(-2³)"], ["x^(-2)^3", "x^((-2)³)"],
    ["x^-2sin(x)", "x⁻²sin(x)"], ["x^-2 x^2", "x^(-2 x²)"], ["t^-1", "t⁻¹"],
    ["x^2-4", "x²-4"], ["x^2 + 4", "x² + 4"], ["y<=x^3", "y<=x³"],
  ]) assert.equal(graphPowerText(input), label, input);
});

test("incomplete source and long input keep the typed spelling", () => {
  for (const input of ["x^", "x^2^", "(x^2", "x^2)", "x^--2", "x^2+".repeat(150), "1".repeat(4096)+"^2"]) {
    assert.equal(graphPowerText(input), input, input.slice(0,32));
  }
});

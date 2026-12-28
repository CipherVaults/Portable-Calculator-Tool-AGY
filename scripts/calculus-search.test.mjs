import assert from "node:assert/strict";
import test from "node:test";
import { searchFormula, worksheetSearchCalls } from "../web/src/tools/scientific-search.js";
import { isCatalogHistory, SCIENTIFIC_CATALOG } from "../web/src/tools/catalog-history.js";

test("the original five calculus options keep their shortcuts", () => {
  const group = SCIENTIFIC_CATALOG.find(([key]) => key === "sci.calculus")[1];
  assert.deepEqual(group.slice(0,8), [
    "derivative(□,□)", "secondDerivative(□,□)", "integral(□,□,□)", "sum(□,□,□)", "product(□,□,□)",
    "Solve(", "FMin(", "FMax(",
  ]);
  assert(isCatalogHistory(group.slice(5,8).map(token => ({token, pinned:true}))));
  assert(!isCatalogHistory([{token:"Solve(x^2-1,1)",pinned:false}]));
});

test("balanced searches distinguish a single root from SolveN and retain outer arithmetic", () => {
  assert.deepEqual(worksheetSearchCalls("SolveN(x^2-1,-2,2)+MySolve(x,1)"), []);
  assert.deepEqual(worksheetSearchCalls("Sum(FMin(x,0,1))").map(c => c.action), ["fMin"]);
  const source = "2Solve(cos(x)-x,1)+FMIN(abs(x-2),-3,3,9)+FMax(-x²,0,4)";
  const calls = worksheetSearchCalls(source);
  assert.deepEqual(calls.map(c => c.action), ["solve","fMin","fMax"]);
  assert.deepEqual(calls.map(c => source.slice(c.start,c.end)),
    ["Solve(cos(x)-x,1)", "FMIN(abs(x-2),-3,3,9)", "FMax(-x²,0,4)"]);
  assert.deepEqual(worksheetSearchCalls("SOLVE(x^2=2,sqrt(3),-5,5)")[0].args, ["x^2=2","sqrt(3)","-5","5"]);
  for (const source of [
    "Solve(x)", "Solve(x,1,3)", "Solve(x,,1,3)", "Solve(x,1", "Solve(x,1))",
    "FMin(x,,2)", "FMin(x,1)", "FMax(x,1,2,3,4)", "Solve(Solve(x,1),1)",
    "Solve(FMax(x,1,2),2)", "FMin(derivative(x,1),0,2)", "FMax(x,1,Solve(x,1))",
    "sum(Solve(x,1),1,2)", "integral(FMin(x,1,2),1,2)", "SolveN(Solve(x,1),0,2)",
    "secondDerivative(FMin(x,1,2),0)", "RndFix(FMin(x,1,2),4)",
    "FMin(x,1,2)+".repeat(8)+"FMin(x,1,2)",
    "(".repeat(49)+"Solve(x,1)"+")".repeat(49),
  ]) assert.throws(() => worksheetSearchCalls(source), source);
});

test("the independent variable survives bound memory, explicit products and decimal exponents", () => {
  const compact = (expr, bindings, solve=true) => searchFormula(expr, bindings, solve).replaceAll(" ", "");
  assert.equal(compact("SIN (x)-0.5", {}), "SIN(x)-0.5");
  assert.equal(compact("2ᴇ(-3)x-1", {}), "2e-3x-1");
  assert.equal(compact("x^2-2", {X:"21",x:"5"}), "x^2-2");
  assert.equal(compact("E^2-4", {}), "x^2-4");
  assert.equal(compact("E^2-4", {E:"8"}), "x^2-4");
  assert.equal(compact("H=VT-0.5GT^2", {H:"14",G:"9.8",T:"2"}), "(14)=x(2)-0.5(9.8)(2)^2");
  assert.equal(compact("Ax-x^2", {A:"3",X:"1"},false), "(3)x-x^2");
  assert.equal(compact("1E-3x+E+e", {E:"2"}), "1E-3x+(2)+e");
  assert.equal(compact("Ans*x^2-xInv", {Ans:"-2",xInv:"1.7"}), "(-2)*x^2-(1.7)");
  for (const [expression, bindings] of [["x-1e-500",{}],["A+B",{}], ["x+C",{}], ["x+A",{A:"1e-400"}],
    ["x+A",{A:"1e400"}], ["x+A",{A:"1)+Solve(x,1)"}], ["2",{}]])
    assert.throws(() => compact(expression,bindings));
});

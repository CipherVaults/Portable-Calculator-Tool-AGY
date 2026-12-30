// Rnd in Calculate, worked with the calculator's own keys. Guide v2.20, page 278.
// The cases only need a page they can click and evaluate, so one list serves every browser.
// Expected digits are worked by hand: 10 ÷ 3 to three places is 3.333, and 3.333 × 3 is 9.999.
const wait = ms => new Promise(done => setTimeout(done, ms));
// Keypad choices keep Settings open so another option can be changed.
const FIX = n => "settings 3 2 " + (n + 1) + " back";
const SESSION = "pcalc:instrument:main";

export function displayRoundingCases(page) {
  const { click, evaluate, open } = page;
  const keys = async text => { for (const id of text.trim().split(/\s+/)) await click('[data-key-id="' + id + '"]'); };
  // The answer as a person reads it: digits on the screen, or the message of a refusal.
  const look = () => evaluate(`(() => {
    const shown = id => { const node = document.getElementById(id); return node?.getClientRects().length ? node : null; };
    if (document.getElementById("sciExprInput").getAttribute("aria-invalid") === "true") return "refused";
    const text = shown("sciExactDisplay")?.getAttribute("aria-label") ?? shown("sciDisplay")?.textContent ?? "";
    return text.replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replaceAll("٫", ".").replaceAll("−", "-").trim();
  })()`);
  // Wait until the screen has stopped changing.
  const answer = async () => {
    let last, same = 0;
    for (let i = 0; i < 100 && same < 5; i++) {
      const now = await look();
      same = now === last && now !== "" ? same + 1 : 0;
      last = now;
      await wait(40);
    }
    return last;
  };
  const exe = async text => { await keys(text + " exe"); return answer(); };
  const decimal = async text => { await keys(text + " shift exe"); return answer(); };
  // Lists and functions take long menu trips. Fill the line, then press the real EXE key.
  const correct = async source => {
    await evaluate(`(() => {
      const field = document.getElementById("sciExprInput");
      field.value = ${JSON.stringify(source)};
      field.setSelectionRange(field.value.length, field.value.length);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    return exe("");
  };
  // AC starts a new line first.
  const type = async source => { await keys("ac"); return correct(source); };
  const saved = async () => {
    await evaluate("(dispatchEvent(new Event('pagehide')), 1)");
    return evaluate(`JSON.parse(localStorage.getItem("${SESSION}")).document`);
  };
  const rows = async () => (await saved()).worksheet.map(row => [row.source, row.value]);
  // Open a worksheet row from the history tab: 1 is the newest.
  const recall = async n => {
    await keys("next" + " down".repeat(n - 1) + " ok");
    await answer();
  };
  const check = (saw, expected) => ({ ok: JSON.stringify(saw) === JSON.stringify(expected), saw, expected });
  const RND = "catalog 3 4";
  const cases = [];
  const add = (id, title, run, lang = "en") => cases.push({ id, title, lang, run });

  add("guide", "the guide's own keys: Fix3, 10 ÷ 3, Rnd, × 3 is 9.999", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    const kept = await exe(RND);
    return check([kept, await decimal("times 3"), await rows()],
      ["3.333", "9.999", [["10/3", "3.333333333333333333333333333333333"], ["Rnd", "3.333"], ["Ans*3", "9.999"]]]);
  });
  add("arabic", "the same in Arabic", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    return check([await exe(RND), await decimal("times 3")], ["3.333", "9.999"]);
  }, "ar");
  add("with-a-value", "Rnd(Ans) and Rnd(10 ÷ 3) round the same way", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    const kept = await exe(RND + " alpha format close");
    return check([kept, await decimal("times 3"), await type("Rnd(10/3)*3")], ["3.333", "9.999", "9.999"]);
  });
  add("without-rnd", "without Rnd every digit stays in use", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    return check([await decimal("times 3"), await type("ln(2)")], ["10.000", "0.693"]);
  });
  add("ties-and-signs", "Rnd keeps the digits on the screen for ties of both signs", async () => {
    const saw = [];
    await keys(FIX(0));
    for (const n of ["2.5", "3.5", "-2.5", "-3.5", "-0.4"]) {
      await keys("ac");
      await type(n);
      await keys("shift exe");
      const shown = await answer();
      const kept = await exe(RND);
      saw.push([n, shown, kept, (await saved()).calculator.ans]);
    }
    return check(saw, [["2.5", "2", "2", "2"], ["3.5", "4", "4", "4"], ["-2.5", "-2", "-2", "-2"],
      ["-3.5", "-4", "-4", "-4"], ["-0.4", "0", "0", "0"]]);
  });
  add("sci", "SCI 2 keeps two significant digits", async () => {
    await keys("settings 3 3 2 back");
    await exe("2 0 0 divide 3");
    const kept = await exe(RND);
    return check([kept, (await saved()).calculator.ans], ["6.7 × 10^1", "67"]);
  });
  add("norm-and-eng", "NORM and ENG keep ten significant digits, as before", async () => {
    const saw = [];
    for (const setting of ["settings 3 1 1", "settings 3 1 2", "settings 3 4"]) {
      await keys(setting + " back");
      await exe("2 divide 3");
      await exe(RND + " alpha format close");
      saw.push((await saved()).calculator.ans);
    }
    return check(saw, Array(3).fill("0.6666666667"));
  });
  add("rndfix", "RndFix uses written places, and the setting when they are left out", async () => {
    await keys(FIX(2));
    await keys("catalog 3 5");
    await keys("1 0 divide 3 right");
    const open = await exe("");
    const written = await type("RndFix(10/3,4)");
    return check([open, written, (await rows()).map(row => row[1])], ["3.33", "3.33", ["3.33", "3.3333"]]);
  });
  add("inside-functions", "Rnd inside a list sum, a probability and a stored graph function", async () => {
    await keys(FIX(1));
    const saw = [await type("{1,2}*Rnd(10/3)")];
    for (const source of ["normalCdf(Rnd(0.04),0,1)", "Y1(Rnd(10/3))-Y1(3.3)", "Rnd(2/3)*Rnd(1/3)", "Rnd(10/3)→A"]) {
      await type(source);
      saw.push(Number((await saved()).calculator.ans));
    }
    return check([...saw, (await saved()).symbols], ["{3.3, 6.6}", 0.5, 0, 0.21, 3.3, { A: "3.3" }]);
  });
  add("list-before", "Rnd after a list never rounds the older number", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await type("{1.23456,2.34567}");
    const alone = await exe("ac " + RND);
    return check([alone, await type("Rnd(Ans)")], ["refused", "3.333"]);
  });
  add("complex-before", "Rnd after a complex answer is refused", async () => {
    await keys(FIX(3));
    await type("10/3+i");
    return check([await exe("ac " + RND), (await saved()).worksheet.length], ["refused", 1]);
  });
  add("setting-changed", "a kept number stays when the setting changes, and so does its row", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await exe(RND);
    await exe("times 3");
    await keys(FIX(6));
    const before = await rows();
    // Correct the first row to 10 ÷ 3 × 2. The rows below follow with the rounding they had.
    await recall(3);
    await exe("times 2");
    return check([before.map(row => row[1]), (await rows()).map(row => row[1])], [
      ["3.333333333333333333333333333333333", "3.333", "9.999"],
      ["6.666666666666666666666666666666667", "6.667", "20.001"]]);
  });
  add("run-again", "a recalled Rnd line that is run again uses the setting on the screen", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await exe(RND);
    await keys(FIX(5));
    await recall(1);
    const shown = await look();
    return check([shown, await exe(""), (await rows()).map(row => row[0])], ["3.33300", "3.33333", ["10/3", "Rnd"]]);
  });
  add("history", "a reopened History line brings its setting back", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await exe(RND);
    await keys(FIX(5));
    await click("#sciWbTab-history");
    await click(".companion-history");
    return check([await answer(), (await saved()).options.displayPolicy.fixDigits, await decimal("times 3")],
      ["3.333", 3, "9.999"]);
  });
  add("reload", "the rounding of a row survives closing the app", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await exe(RND);
    await saved();
    await open("en", true);
    await keys(FIX(6));
    await recall(2);
    await exe("times 2");
    return check((await rows()).map(row => row[1]), ["6.666666666666666666666666666666667", "6.667"]);
  });
  add("older-rows", "a row saved before this change keeps its ten digits", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await type("Rnd(Ans)");
    await saved();
    await evaluate(`(() => {
      const file = JSON.parse(localStorage.getItem("${SESSION}"));
      const row = file.document.worksheet[1];
      delete row.rounding;
      row.value = row.display = "3.333333333";
      localStorage.setItem("${SESSION}", JSON.stringify(file));
    })()`);
    await open("en", true);
    const opened = await rows();
    await recall(2);
    await exe("times 2");
    return check([opened[1][1], (await rows())[1][1]], ["3.333333333", "6.666666667"]);
  });
  add("line-shown", "the line reads Rnd once it is worked out, and can be stored", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await exe(RND);
    const line = await evaluate('document.getElementById("sciExprInput").value');
    await type("10/3");
    await type("Rnd(→A");
    return check([line, (await rows()).map(row => row[0]), (await saved()).symbols],
      ["Rnd", ["10/3", "Rnd", "10/3", "Rnd→A"], { A: "3.333" }]);
  });
  add("range", "a rounded value can fill a register range", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    const answer = await type("Rnd(→r~θ");
    const state = await saved();
    return check([answer, state.worksheet.at(-1).source, state.symbols], ["3.333", "Rnd→r~θ", { r: "3.333", θ: "3.333" }]);
  });
  add("letters", "the letters R, N and D in a row are not the Rnd command", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    const typed = await exe("ac alpha 6 alpha 8 alpha power");
    const line = await evaluate('document.getElementById("sciExprInput").value');
    return check([line, typed, (await rows()).length], ["R N D", "refused", 1]);
  });
  add("corrected-to-list", "correcting a number to a list never rounds the older number below it", async () => {
    await keys(FIX(3));
    await exe("7 divide 3");
    await exe("ac 1 0 divide 3");
    await exe(RND);
    const before = await rows();
    await recall(2);
    return check([await correct("{1.23456,2.34567}"), JSON.stringify(await rows()) === JSON.stringify(before)], ["refused", true]);
  });
  add("corrected-under-list", "a line under a list can't be corrected to round the number above the list", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await type("{1.23456,2.34567}");
    await exe("ac 7 divide 3");
    await recall(1);
    return check([await correct("Rnd("), (await rows()).map(row => row[0])],
      ["refused", ["10/3", "{1.23456,2.34567}", "7/3"]]);
  });
  add("list-from-history", "a list reopened from History still has no last number, even after closing the app", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await type("{1.23456,2.34567}");
    await exe("ac 7 divide 3");
    await click("#sciWbTab-history");
    await evaluate("document.querySelectorAll('.companion-history')[1].setAttribute('data-pick', '1')");
    await click("[data-pick]");
    await answer();
    await saved();
    await open("en", true);
    const list = await exe("ac " + RND);
    // The other way round: a number reopened while the newest row is a list.
    await type("{1.23456,2.34567}");
    await click("#sciWbTab-history");
    await evaluate("document.querySelectorAll('.companion-history')[1].setAttribute('data-pick', '1')");
    await click("[data-pick]");
    const number = await answer();
    await saved();
    await open("en", true);
    return check([list, number, await exe("ac " + RND)], ["refused", "7/3", "2.333"]);
  });
  add("run-again-under-list", "a Rnd line under a list can be run again when its number came from History", async () => {
    await keys(FIX(3));
    await exe("1 0 divide 3");
    await type("{1.23456,2.34567}");
    await click("#sciWbTab-history");
    await evaluate("document.querySelectorAll('.companion-history')[1].setAttribute('data-pick', '1')");
    await click("[data-pick]");
    await answer();
    const first = await exe("ac " + RND);
    await keys(FIX(5));
    await recall(1);
    return check([first, await exe(""), (await rows()).map(row => row[0])],
      ["3.333", "3.33333", ["10/3", "{1.23456,2.34567}", "Rnd"]]);
  });
  return cases;
}

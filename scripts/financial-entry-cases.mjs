// Dates and computed loan payments in Financial, entered with the calculator's own keys.
// The cases only need a page they can click, type into and evaluate, so one list serves
// every browser. Expected amounts come from 50-digit formulas, not from the app.
const LCD = "#sciLcdViewport ";
const field = name => LCD + '[data-finance-field="' + name + '"]';
const PAYMENT = "-1199.101050305504789182922487368952"; // 200,000 at 6%, 360 months

const near = (text, expected, relative = 1e-30) => {
  // Compare the shared leading digits as integers. Number() would hide digits 17 to 34.
  const digits = (value, places) => {
    const [, sign, whole, part = "", exp = "0"] = /^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(value) ?? [];
    if (whole === undefined) return null;
    const shift = places - part.length + Number(exp);
    if (shift < 0) {
      const all = whole + part;
      return BigInt(sign + (all.length + shift > 0 ? all.slice(0, all.length + shift) : "0"));
    }
    return BigInt(sign + whole + part) * 10n ** BigInt(shift);
  };
  const places = 40, a = digits(text, places), b = digits(expected, places);
  if (a === null || b === null) return false;
  const difference = a > b ? a - b : b - a, size = b < 0n ? -b : b;
  return difference <= size / BigInt(Math.round(1 / relative)) + 10n;
};

export function financialEntryCases(page) {
  const { click, evaluate, open, press } = page;
  const ascii = text => String(text ?? "").replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632);
  const read = (selector, what = "value") =>
    evaluate(`(document.querySelector(${JSON.stringify(selector)})?.${what} ?? null)`);
  const settle = async (test, limit = 3000) => {
    for (let waited = 0; waited < limit; waited += 40) {
      if (await evaluate(test)) return true;
      await new Promise(done => setTimeout(done, 40));
    }
    return false;
  };
  const keys = async text => {
    for (const id of text.trim().split(/\s+/)) await click('[data-key-id="' + id + '"]');
  };
  const KEY = { "-": "minus", "/": "divide", ".": "decimal" };
  // An answer moves the calculator to its Result page. Come back before editing.
  const back = async () => {
    if (await evaluate('document.querySelector("#card-scientific").dataset.lcdTab === "result"')) await keys("prev");
  };
  const app = async id => {
    await keys("home");
    await click('#sciHomeGrid [data-app="' + id + '"]');
    if (id === "financial") await back();
  };
  const choose = async (name, value) => {
    await back();
    return evaluate(`(() => {
    const select = document.querySelector(${JSON.stringify(field(name))});
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return select.value;
  })()`);
  };
  // Tap the box, AC, then one calculator key per character.
  const type = async (name, text, clear = true) => {
    await back();
    await click(field(name));
    if (clear) await keys("ac");
    if (text) await keys([...text].map(c => KEY[c] ?? c).join(" "));
  };
  const loan = async values => { for (const [name, value] of Object.entries(values)) await type(name, value); };
  const finance = async (mode, solve) => {
    await app("financial");
    await choose("mode", mode);
    if (solve) await choose("solve", solve);
  };
  const alertText = async () => ascii(await read(LCD + '[role="alert"]', "textContent"));
  const answer = async name => {
    await settle(`!!document.querySelector(${JSON.stringify(LCD + '[data-finance-result="' + name + '"]')}) ||
      !!document.querySelector(${JSON.stringify(LCD + '[role="alert"]:not(:empty)')})`);
    const value = await read(LCD + '[data-finance-result="' + name + '"]', "textContent");
    return value === null ? null : ascii(value);
  };
  const calculate = async name => { await keys("exe"); return answer(name); };
  const refused = async (saw, label) => {
    const text = await alertText();
    return { ok: saw === null && text.includes(label), saw: { answer: saw, message: text } };
  };
  const note = async name => ascii(await read(LCD + '[data-finance-note="' + name + '"]', "textContent"));
  const reload = async () => {
    await evaluate("dispatchEvent(new Event('pagehide'))");
    await open("en", true);
    await app("financial");
  };
  // Press a button of the oldest History entry: 0 restores it, 1 calculates it again.
  const history = async (button, count) => {
    await settle(`document.querySelectorAll("#historyList .history-item").length >= ${count}`);
    await evaluate(`[...document.querySelectorAll("#historyList .history-item")].at(-1)
      .querySelectorAll(".hcard-replay-btn")[${button}].click()`);
  };
  const exportProject = async () => {
    await evaluate(`(() => {
      const make = URL.createObjectURL;
      URL.createObjectURL = blob => { window.project = blob; return make.call(URL, new Blob([])); };
      document.getElementById("exportJsonBtn").click();
    })()`);
    await settle("!!window.project");
    await evaluate("window.project.text().then(text => sessionStorage.setItem('project', text))");
    await settle("!!sessionStorage.getItem('project')");
  };
  const importProject = () => evaluate(`(() => {
    const input = document.getElementById("importFileInput"), files = new DataTransfer();
    files.items.add(new File([sessionStorage.getItem("project")], "project.json", { type: "application/json" }));
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  // Whether a line can be seen on the calculator's screen, without scrolling.
  const visible = name => evaluate(`(() => {
    const box = document.querySelector(${JSON.stringify(field(name))}).getBoundingClientRect();
    const seen = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return seen?.dataset.financeField === ${JSON.stringify(name)};
  })()`);
  const language = code => evaluate(`(() => {
    const select = document.getElementById("settingsLangSelect");
    select.value = ${JSON.stringify(code)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`).then(() => settle(`document.documentElement.lang === ${JSON.stringify(code)}`));
  const equal = (saw, expected) => ({ ok: JSON.stringify(saw) === JSON.stringify(expected), saw, expected });

  const dates = {
    "date-iso": ["Year-month-day typed with the keys is the date that is used", "en", async () => {
      await finance("days", "between");
      await type("start", "2024-01-15");
      await type("end", "2024-03-15");
      return equal([await calculate("days")], ["60"]);
    }],
    "date-guide-order": ["Bond dates typed month/day/year, as on p.152", "en", async () => {
      await finance("bond", "price");
      await type("start", "3/10/2025");
      await type("end", "9/20/2031");
      const price = await calculate("price");
      return { ok: near(price ?? "", "-94.3039034481024890978423627600403012", 1e-28), saw: price };
    }],
    "date-order-en": ["English reads 5/3/2024 as May 3", "en", async () => {
      await finance("days", "between");
      await type("start", "5/3/2024");
      return equal(await calculate("days"), "1687");
    }],
    "date-order-de": ["German reads 5.3.2024 as 5 March", "de", async () => {
      await finance("days", "between");
      await type("start", "5.3.2024");
      return equal(await calculate("days"), "1746");
    }],
    "date-order-ar": ["Arabic reads 5/3/2024 as 5 March", "ar", async () => {
      await finance("days", "between");
      await type("start", "5/3/2024");
      return equal(await calculate("days"), "1746");
    }],
    "date-order-ja": ["Japanese puts the year first and refuses 5/3/2024", "ja", async () => {
      await finance("days", "between");
      await type("start", "5/3/2024");
      const no = await refused(await calculate("days"), "d₁");
      await type("start", "2024/3/5");
      const days = await calculate("days");
      return { ok: no.ok && days === "1746", saw: [no.saw, days] };
    }],
    "date-readback": ["The date is read back with its month by name before EXE", "de", async () => {
      await finance("days", "between");
      await type("start", "5.3.2024");
      const text = await evaluate(`document.querySelector(${JSON.stringify(LCD + ".financial-form")}).innerText`);
      return { ok: text.includes("5. März 2024"), saw: text };
    }],
    "date-half": ["A half-typed date is refused by name and stays in the box", "en", async () => {
      const saw = [];
      let ok = true;
      await finance("days", "between");
      for (const text of ["2024-01", "2024-1-", "1/15/24", "20240115", "1/15"]) {
        await type("start", text);
        const no = await refused(await calculate("days"), "d₁");
        const kept = await read(field("start"));
        ok &&= no.ok && kept === text;
        saw.push([text, kept, no.saw]);
      }
      return { ok, saw };
    }],
    "date-impossible": ["A day that does not exist is refused, never moved", "en", async () => {
      const saw = [];
      let ok = true;
      await finance("days", "between");
      for (const text of ["2023-02-29", "2024-04-31", "13/1/2024", "2024-0-10", "0000-01-01"]) {
        await type("end", text);
        const no = await refused(await calculate("days"), "d₂");
        const kept = await read(field("end"));
        ok &&= no.ok && kept === text;
        saw.push([text, kept, no.saw]);
      }
      return { ok, saw };
    }],
    "date-empty": ["An emptied date is refused, not replaced by the sample", "en", async () => {
      await finance("days", "between");
      await type("start", "");
      return refused(await calculate("days"), "d₁");
    }],
    "date-joined": ["Digits joined to the sample date are not ignored", "en", async () => {
      await finance("days", "between");
      await type("start", "7", false);
      return refused(await calculate("days"), "d₁");
    }],
    "date-edit": ["DEL and the arrow keys correct a date", "en", async () => {
      await finance("days", "between");
      await type("start", "2024-02-28");
      await keys("delete 9");
      const last = await read(field("start"));
      await keys("left left left delete 3");
      const month = await read(field("start"));
      return equal([last, month, await calculate("days")], ["2024-02-29", "2024-03-29", "1722"]);
    }],
    "date-keyboard": ["A PC keyboard can type a date", "en", async () => {
      await finance("days", "between");
      await click(field("start"));
      await keys("ac");
      for (const c of "2024-01-15") await press(c === "-" ? "minus" : c);
      await press("Return");
      return equal(await answer("days"), "1796");
    }],
    "date-language": ["Changing language keeps the day that was typed", "de", async () => {
      await finance("days", "between");
      await type("start", "5.3.2024");
      await language("en");
      const box = await read(field("start"));
      const days = await calculate("days");
      return equal([box, days], ["2024-03-05", "1746"]);
    }],
    "date-return": ["Dates survive another app, a reload and a half-typed edit", "en", async () => {
      await finance("days", "between");
      await type("start", "2024-01-15");
      await type("end", "2025-1");
      await app("equation");
      await app("financial");
      const left = [await read(field("start")), await read(field("end"))];
      await evaluate("dispatchEvent(new Event('pagehide'))");
      await open("en", true);
      await app("financial");
      const reloaded = [await read(field("start")), await read(field("end"))];
      return equal([left, reloaded], Array(2).fill(["2024-01-15", "2025-1"]));
    }],
    "date-saved": ["Saved year-month-day work still opens", "en", async () => {
      await finance("days", "between");
      await type("start", "2/29/2024");
      const days = await calculate("days");
      await evaluate("dispatchEvent(new Event('pagehide'))");
      const saved = await evaluate(
        'JSON.parse(localStorage.getItem("pcalc:instrument:main")).document.forms.financial.fields.start');
      return equal([days, saved], ["1751", "2024-02-29"]);
    }],
  };

  const A = { n: "360", rate: "6", pv: "200000", fv: "0" };
  const loans = {
    "mode-return": ["Dates are still there after another calculation", "en", async () => {
      await finance("days", "between");
      await type("start", "2024-01-15");
      await choose("mode", "bond");
      await choose("mode", "days");
      return equal(await calculate("days"), "1796");
    }],
    "loan-fv": ["The worked-out payment is the one used for FV", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await back();
      await choose("solve", "fv");
      const box = await read(field("pmt"));
      const fv = await calculate("fv");
      return { ok: near(payment ?? "", PAYMENT, 1e-32) && box === payment && fv !== null && Math.abs(Number(fv)) < 1e-20,
        saw: { payment, box, fv } };
    }],
    "loan-amortization": ["Amortization opens with the same loan and the full payment", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      const boxes = [];
      for (const name of ["pv", "rate", "pmt"]) boxes.push(await read(field(name)));
      const balance = await calculate("bal"), interest = await answer("sumInt"), principal = await answer("sumPrn");
      return { ok: JSON.stringify(boxes) === JSON.stringify(["200000", "6", payment]) &&
        near(balance ?? "", "197543.976575446562243698817612188586") &&
        near(interest ?? "", "-11933.1891791126197138938874606160075") &&
        near(principal ?? "", "-2456.02342455343775630118238781141448"), saw: { boxes, balance, interest, principal } };
    }],
    "loan-timing": ["Payments at the start, four a year, carry over with their signs", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ n: "40", rate: "7.2", pv: "50000", fv: "-10000", payments: "4", compounds: "12" });
      await choose("begin", "true");
      const payment = await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      await loan({ pm2: "4" });
      const boxes = [await read(field("payments")), await read(field("compounds")), await read(field("begin"))];
      const balance = await calculate("bal");
      return { ok: near(payment ?? "", "-1566.86264980960168722798270262014518") &&
        boxes.join() === "4,12,true" && near(balance ?? "", "46325.9618431945678082866453174246174"),
        saw: { payment, boxes, balance } };
    }],
    "loan-sign": ["A loan entered as a negative amount keeps its positive payment", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ ...A, pv: "-200000" });
      await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      const boxes = [await read(field("pv")), await read(field("pmt"))];
      const balance = await calculate("bal");
      return { ok: boxes[0] === "-200000" && near(boxes[1], PAYMENT.slice(1), 1e-32) &&
        near(balance ?? "", "-197543.976575446562243698817612188586"), saw: { boxes, balance } };
    }],
    "loan-back": ["Compound interest still holds the typed loan", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ ...A, rate: "4.5" });
      await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      await choose("mode", "tvm");
      return equal([await read(field("pv")), await read(field("rate")), await read(field("solve"))],
        ["200000", "4.5", "pmt"]);
    }],
    "loan-stale-fv": ["A payment from other values is not offered for FV", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await back();
      await loan({ rate: "7" });
      await choose("solve", "fv");
      const box = await read(field("pmt"));
      const no = await refused(await calculate("fv"), "PMT");
      return { ok: box === "" && no.ok, saw: [box, no.saw] };
    }],
    "loan-stale-amortization": ["Nor is it carried into Amortization", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await back();
      await loan({ rate: "7" });
      await choose("mode", "amortization");
      const boxes = [await read(field("rate")), await read(field("pmt"))];
      const no = await refused(await calculate("bal"), "PMT");
      return { ok: boxes.join() === "7," && no.ok, saw: [boxes, no.saw] };
    }],
    "loan-sample": ["The sample payment does not stand in for a loan that was never solved", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ pv: "200000" });
      await choose("mode", "amortization");
      const boxes = [await read(field("pv")), await read(field("pmt"))];
      const no = await refused(await calculate("bal"), "PMT");
      return { ok: boxes.join() === "200000," && no.ok, saw: [boxes, no.saw] };
    }],
    "loan-sample-note": ["Amortization says when its sample payment no longer fits the loan", "en", async () => {
      await finance("amortization");
      const note = () => read(LCD + '[data-finance-note="pmt"]', "textContent");
      const before = await note();
      await loan({ pv: "200000" });
      const after = await note();
      await loan({ pmt: "" });
      await keys("shift minus 1 2 0 0");
      return { ok: before === "" && after.includes("PMT") && await note() === "", saw: [before, after, await note()] };
    }],
    "loan-undo": ["Putting the old value back makes the payment current again", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await back();
      await loan({ rate: "7" });
      await loan({ rate: "6" });
      await choose("solve", "fv");
      return equal(await read(field("pmt")), payment);
    }],
    "loan-late": ["An answer that arrives after an edit is not kept", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await evaluate(`(() => {
        document.querySelector('[data-key-id="exe"]').click();
        const box = document.querySelector(${JSON.stringify(field("rate"))});
        box.value = "7";
        box.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      await new Promise(done => setTimeout(done, 400));
      await choose("solve", "fv");
      return equal(await read(field("pmt")), "");
    }],
    "loan-failed": ["A failed calculation leaves no old payment behind", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await back();
      await loan({ n: "0" });
      const no = await calculate("pmt");
      await choose("solve", "fv");
      return equal([no, await read(field("pmt"))], [null, ""]);
    }],
    "loan-browse": ["Looking through Solve for does not lose a typed value", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ ...A, fv: "-5000" });
      for (const name of ["fv", "pv", "n", "rate", "pmt"]) await choose("solve", name);
      return equal([await read(field("fv")), await read(field("pv")), await read(field("n")), await read(field("rate"))],
        ["-5000", "200000", "360", "6"]);
    }],
    "loan-balloon": ["The payment stays for a different number of months, marked as earlier", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await back();
      await choose("solve", "fv");
      const before = ascii(await read(LCD + '[data-finance-note="pmt"]', "textContent"));
      await loan({ n: "60" });
      const box = await read(field("pmt"));
      const after = ascii(await read(LCD + '[data-finance-note="pmt"]', "textContent"));
      const fv = await calculate("fv");
      return { ok: box === payment && before === "" && after.includes("PMT") &&
        near(fv ?? "", "-186108.71364563912030006552099489312"), saw: { payment, box, before, after, fv } };
    }],
    "loan-decimal-comma": ["A payment of 12.005 is not read as 12,005 in German", "de", async () => {
      await finance("tvm", "pmt");
      await evaluate(`(() => { for (const [name, value] of [["n","100"],["rate","0"],["pv","1200,5"],["fv","0"]]) {
        const box = document.querySelector('#sciLcdViewport [data-finance-field="' + name + '"]');
        box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); } })()`);
      const payment = await calculate("pmt");
      await back();
      await choose("solve", "fv");
      const box = await read(field("pmt"));
      const fv = await calculate("fv");
      await back();
      await choose("mode", "amortization");
      return equal([payment, box, fv, await read(field("pmt")), await calculate("bal")],
        ["-12.005", "-12,005", "0", "-12,005", "1056.44"]);
    }],
    "loan-result-comma": ["A reused payment is shown shortened in German too", "de", async () => {
      await finance("tvm", "pmt");
      await calculate("pmt");
      await choose("solve", "fv");
      await loan({ n: "60" });
      await calculate("fv");
      return equal(await read(LCD + 'tbody tr:nth-child(4) summary', "textContent"), "≈ -599.5505252");
    }],
    "loan-language": ["The payment keeps its value when the language changes", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ n: "100", rate: "0", pv: "1200.5", fv: "0" });
      await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      await language("de");
      const box = await read(field("pmt"));
      return equal([box, await calculate("bal")], ["-12,005", "1056.44"]);
    }],
    "loan-own-amortization": ["Amortization keeps its own edits when the loan changes", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      await loan({ pm1: "13", pm2: "24" });
      await type("pmt", "");
      await keys("shift minus 1 3 0 0");
      await choose("mode", "tvm");
      await choose("mode", "amortization");
      const own = await read(field("pmt"));
      await choose("mode", "tvm");
      await loan({ pv: "300000" });
      const payment = await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      return { ok: own === "-1300" && payment !== null && await read(field("pmt")) === "-1300" &&
        await read(field("pv")) === "200000" && await read(field("pm1")) === "13",
        saw: { own, payment, pmt: await read(field("pmt")), pm1: await read(field("pm1")) } };
    }],
    "loan-reload": ["A reload keeps the loan, the payment and the other calculation", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await back();
      await choose("mode", "amortization");
      await evaluate("dispatchEvent(new Event('pagehide'))");
      await open("en", true);
      await app("financial");
      const boxes = [await read(field("mode")), await read(field("pv")), await read(field("pmt"))];
      await choose("mode", "tvm");
      boxes.push(await read(field("pv")));
      await choose("solve", "fv");
      boxes.push(await read(field("pmt")));
      return equal(boxes, ["amortization", "200000", payment, "200000", payment]);
    }],
    "loan-reload-stale": ["A reload does not make an old payment current", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await back();
      await evaluate("dispatchEvent(new Event('pagehide'))");
      await open("en", true);
      await app("financial");
      await loan({ rate: "7" });
      await choose("solve", "fv");
      return equal([await read(field("rate")), await read(field("pmt"))], ["7", ""]);
    }],
    "loan-old-session": ["Work saved by an earlier version does not bring its sample payment along", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ pv: "200000" });
      await evaluate("dispatchEvent(new Event('pagehide'))");
      await evaluate(`(() => {
        const key = "pcalc:instrument:main", saved = JSON.parse(localStorage.getItem(key));
        const { mode, solve, n, rate, pv, fv, payments, compounds, begin } = saved.document.forms.financial.fields;
        saved.document.forms.financial.fields = { mode, solve, n, rate, pv, fv, payments, compounds, begin,
          pmt: "-599.550525152752394591461243684476" };
        const locales = saved.document.forms.financial.numberLocales;
        for (const name of Object.keys(locales)) if (name.includes("-")) delete locales[name];
        sessionStorage.setItem("old", JSON.stringify(saved));
      })()`);
      await open("en", true, `localStorage.setItem("pcalc:instrument:main", sessionStorage.getItem("old"))`);
      await app("financial");
      const pv = await read(field("pv"));
      await choose("solve", "fv");
      return equal([pv, await read(field("pmt"))], ["200000", ""]);
    }],
    "loan-history": ["Opening a saved loan from History offers its own payment", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await back();
      await loan({ pv: "100000" });
      await calculate("pmt");
      await settle(`document.querySelectorAll("#historyList .hcard-replay-btn").length >= 2`);
      await evaluate(`[...document.querySelectorAll("#historyList .history-item")].at(-1)
        .querySelectorAll(".hcard-replay-btn")[1].click()`);
      await settle(`document.querySelector(${JSON.stringify(LCD + '[data-finance-result="pmt"]')})?.textContent === ${JSON.stringify(payment)}`);
      await back();
      const pv = await read(field("pv"));
      await choose("solve", "fv");
      return equal([pv, await read(field("pmt"))], ["200000", payment]);
    }],
  };
  const faults = {
    "fault-reload-note": ["A reload still marks a payment that belongs to other values", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await choose("mode", "amortization");
      await loan({ rate: "5" });
      const before = await note("pmt");
      await reload();
      return { ok: before.includes("PMT") && await note("pmt") === before && await read(field("pmt")) === payment,
        saw: [before, await note("pmt")] };
    }],
    "fault-reload-emptied": ["A reload still says why a line is empty", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await loan({ rate: "7" });
      await choose("mode", "amortization");
      const before = await note("pmt");
      await reload();
      const after = await note("pmt");
      const no = await refused(await calculate("bal"), "PMT");
      return { ok: before.includes("PMT") && after === before && no.ok && no.saw.message === before, saw: [before, after, no.saw] };
    }],
    "fault-reload-emptied-hidden": ["Also when the old payment was not on screen yet", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await loan({ rate: "7" });
      await reload();
      await choose("solve", "fv");
      return { ok: await read(field("pmt")) === "" && (await note("pmt")).includes("PMT"),
        saw: [await read(field("pmt")), await note("pmt")] };
    }],
    "fault-history-restore": ["Restore original brings the payment and what it belongs to", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await loan({ pv: "100000" });
      await calculate("pmt");
      await back();
      await history(0, 2);
      // The saved answer opens in front of the lines. Back closes it.
      await settle(`!!document.querySelector("#sciLcd [data-option]")`);
      await keys("back");
      await back();
      const boxes = [await read(field("pv"))];
      await choose("solve", "fv");
      boxes.push(await read(field("pmt")), await note("pmt"));
      await loan({ rate: "7" });
      return { ok: JSON.stringify(boxes) === JSON.stringify(["200000", payment, ""]) && (await note("pmt")).includes("PMT"),
        saw: [boxes, await note("pmt")] };
    }],
    "fault-history-own-edits": ["Opening a loan from History leaves another calculation's typed lines", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await choose("mode", "simple");
      await loan({ pv: "4321" });
      await history(1, 1);
      await settle(`document.querySelector(${JSON.stringify(LCD + '[data-finance-result="pmt"]')})`);
      await choose("mode", "simple");
      return equal(await read(field("pv")), "4321");
    }],
    "fault-import": ["Opening a project does not mix in the loan that was open before", "en", async () => {
      await finance("simple");
      await loan({ pv: "5000" });
      await exportProject();
      await choose("mode", "tvm");
      await loan(A);
      await calculate("pmt");
      await back();
      await importProject();
      await settle(`document.querySelector(${JSON.stringify(field("mode"))})?.value === "simple"`, 8000);
      const boxes = [await read(field("mode")), await read(field("pv"))];
      await choose("mode", "tvm");
      boxes.push(await read(field("pv")));
      await choose("mode", "amortization");
      boxes.push(await read(field("pv")), await note("pmt"));
      return equal(boxes, ["simple", "5000", "100000", "100000", ""]);
    }],
    "fault-typed-payment": ["A typed payment is kept when the calculation is opened again", "en", async () => {
      await finance("tvm", "fv");
      await type("pmt", "");
      await keys("shift minus 1 3 0 0");
      await choose("solve", "pmt");
      await choose("mode", "simple");
      await choose("mode", "tvm");
      await loan({ rate: "7" });
      await choose("solve", "fv");
      return equal([await read(field("pmt")), await note("pmt")], ["-1300", ""]);
    }],
    "fault-untouched-zero": ["An untouched FV of 0 is not taken for an old answer", "en", async () => {
      await finance("tvm", "fv");
      await choose("mode", "simple");
      await choose("mode", "tvm");
      await loan({ rate: "7" });
      await choose("solve", "pmt");
      return equal([await read(field("fv")), await note("fv")], ["0", ""]);
    }],
    "fault-retyped-answer": ["Typing over an answer ends its link with the old loan", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await choose("solve", "fv");
      await type("pmt", "");
      await keys("shift minus 1 3 0 0");
      await loan({ rate: "7" });
      const before = await note("pmt");
      await reload();
      return equal([before, await read(field("pmt")), await note("pmt")], ["", "-1300", ""]);
    }],
    "fault-looked-at": ["Looking at another target does not keep a payment past a change of rate", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      await calculate("pmt");
      await choose("solve", "fv");
      await choose("solve", "pmt");
      await loan({ rate: "7" });
      await choose("mode", "amortization");
      const no = await refused(await calculate("bal"), "PMT");
      return { ok: await read(field("pmt")) === "" && no.ok, saw: [await read(field("pmt")), no.saw] };
    }],
    "fault-looked-at-sample": ["Nor does it let the sample payment through", "en", async () => {
      await finance("tvm", "fv");
      await choose("solve", "pmt");
      await loan({ pv: "200000" });
      await choose("mode", "amortization");
      const no = await refused(await calculate("bal"), "PMT");
      return { ok: await read(field("pmt")) === "" && no.ok, saw: [await read(field("pmt")), no.saw] };
    }],
    "fault-key-without-effect": ["A key that changes no text is not an edit", "en", async () => {
      await finance("tvm", "pmt");
      await loan(A);
      const payment = await calculate("pmt");
      await choose("mode", "amortization");
      await click(field("pmt"));
      await evaluate(`document.querySelector(${JSON.stringify(field("pmt"))}).dispatchEvent(new Event("input", { bubbles: true }))`);
      await loan({ pv: "150000" });
      return { ok: await read(field("pmt")) === payment && (await note("pmt")).includes("PMT"), saw: await note("pmt") };
    }],
    "fault-last-digit": ["Solving the amount back does not make the payment look old", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ n: "180", rate: "3", pv: "15000", fv: "0" });
      await calculate("pmt");
      await choose("solve", "pv");
      const pv = await calculate("pv");
      await choose("mode", "amortization");
      const same = await note("pmt");
      await loan({ pv: "15000.01" });
      return { ok: near(pv ?? "", "15000") && same === "" && (await note("pmt")).includes("PMT"), saw: [pv, same, await note("pmt")] };
    }],
    "fault-refused-seen": ["The date to correct is on the screen, with the message under it", "en", async () => {
      await finance("bond", "price");
      await type("start", "31/12/2024");
      await keys("exe");
      await settle(`!!document.querySelector(${JSON.stringify(LCD + '[role="alert"]:not(:empty)')})`);
      const message = await alertText();
      return { ok: message.includes("d₁") && await visible("start") && await note("start") === message,
        saw: [message, await note("start"), await visible("start")] };
    }],
    "fault-refused-corrected": ["The message under the box goes away with the first correction", "en", async () => {
      await finance("bond", "price");
      await type("start", "31/12/2024");
      await keys("exe");
      await settle(`!!document.querySelector(${JSON.stringify(LCD + '[role="alert"]:not(:empty)')})`);
      await keys("ac");
      const cleared = [await alertText(), await note("start"), await visible("start")];
      await type("start", "2024-12-31");
      const price = await calculate("price");
      return { ok: JSON.stringify(cleared) === '["","",true]' && price !== null, saw: [cleared, price] };
    }],
    "fault-date-language": ["A date the old language refused is read in the new one", "en", async () => {
      await finance("days", "between");
      await type("start", "13/1/2024");
      const no = await refused(await calculate("days"), "d₁");
      await language("de");
      const text = await note("start");
      return { ok: no.ok && text.includes("13. Januar 2024") && await calculate("days") === "1798", saw: [no.saw, text] };
    }],
    "fault-date-unfinished": ["An unfinished date still keeps its order after a language change", "en", async () => {
      await finance("days", "between");
      await type("start", "5/3");
      await language("de");
      const box = await read(field("start"));
      await language("en");
      await type("start", "/2024", false);
      return equal([box, await calculate("days")], ["5/3", "1687"]);
    }],
  };
  // The user's own lines in Loan amortization, and the button that offers the computed loan.
  const LINES = ["rate", "pv", "pmt", "payments", "compounds", "begin"];
  const lines = async () => { const values = []; for (const name of LINES) values.push(await read(field(name))); return values; };
  const offer = () => evaluate(`(() => {
    const block = document.querySelector('${LCD}.financial-offer');
    return block && !block.hidden && block.getClientRects().length ? block.innerText : null;
  })()`).then(text => text === null ? null : ascii(text).replace(/\s+/g, " ").trim());
  const useOffer = () => click(LCD + ".financial-offer button");
  const negative = async (name, digits) => {
    await type(name, "");
    await keys("shift minus " + [...digits].join(" "));
  };
  const solve = async values => {
    await choose("mode", "tvm");
    await choose("solve", "pmt");
    await loan(values);
    const payment = await calculate("pmt");
    await back();
    return payment;
  };
  // Solve a loan, type a payment of one's own in Loan amortization, then solve another loan.
  const ownPayment = async () => {
    await finance("tvm", "pmt");
    await solve(A);
    await choose("mode", "amortization");
    await loan({ pm1: "13", pm2: "24" });
    await negative("pmt", "1300");
  };
  const drafts = {
    "draft-kept": ["A new loan does not replace the lines the user typed, and is offered by name", "en", async () => {
      await ownPayment();
      const payment = await solve({ pv: "300000" });
      await choose("mode", "amortization");
      const text = await offer();
      return { ok: JSON.stringify(await lines()) === JSON.stringify(["6", "200000", "-1300", "12", "12", "false"]) &&
        !!text && text.includes("Compound interest") && text.includes("300000") && text.includes(payment.slice(0, 9)),
        saw: [await lines(), text] };
    }],
    "draft-use": ["The button brings the whole loan and leaves the payment range", "en", async () => {
      await ownPayment();
      const payment = await solve({ pv: "300000" });
      await choose("mode", "amortization");
      await useOffer();
      const boxes = [...await lines(), await read(field("pm1")), await read(field("pm2"))];
      const balance = await calculate("bal");
      return { ok: JSON.stringify(boxes) === JSON.stringify(["6", "300000", payment, "12", "12", "false", "13", "24"]) &&
        near(balance ?? "", "292404.706500268070403900538346681332") && await offer() === null,
        saw: [boxes, balance, await offer()] };
    }],
    "draft-live": ["The button appears while typing, and the line being typed in does not move", "en", async () => {
      await finance("tvm", "pmt");
      await solve(A);
      await choose("mode", "amortization");
      const before = await offer();
      await click(field("compounds"));
      const top = () => evaluate(`document.querySelector(${JSON.stringify(field("compounds"))}).getBoundingClientRect().top`);
      const at = await top();
      await keys("ac");
      const moved = Math.abs(await top() - at);
      await keys("4");
      return { ok: before === null && moved < 2 && Math.abs(await top() - at) < 2 && await offer() !== null &&
        await read(field("compounds")) === "4", saw: [before, at, moved, await top(), await offer()] };
    }],
    "draft-untouched": ["Lines nobody touched still receive each new loan, with no button", "en", async () => {
      await finance("tvm", "pmt");
      const first = await solve(A);
      await choose("mode", "amortization");
      const one = [...await lines(), await offer()];
      const second = await solve({ pv: "300000" });
      await choose("mode", "amortization");
      const two = [...await lines(), await offer()];
      return equal([one, two], [["6", "200000", first, "12", "12", "false", null], ["6", "300000", second, "12", "12", "false", null]]);
    }],
    "draft-range": ["Changing only the payment range does not hold back a new loan", "en", async () => {
      await finance("tvm", "pmt");
      await solve(A);
      await choose("mode", "amortization");
      await loan({ pm1: "13", pm2: "24" });
      const payment = await solve({ pv: "300000" });
      await choose("mode", "amortization");
      return equal([await read(field("pv")), await read(field("pmt")), await read(field("pm1")), await offer()],
        ["300000", payment, "13", null]);
    }],
    "draft-follows-again": ["After the button is used, the next loan arrives by itself again", "en", async () => {
      await ownPayment();
      await useOffer();
      const payment = await solve({ pv: "300000" });
      await choose("mode", "amortization");
      return equal([await read(field("pv")), await read(field("pmt")), await offer()], ["300000", payment, null]);
    }],
    "draft-edit-again": ["Editing after the button is used makes the lines the user's own again", "en", async () => {
      await ownPayment();
      await useOffer();
      await loan({ rate: "5" });
      await solve({ pv: "300000" });
      await choose("mode", "amortization");
      const text = await offer();
      return { ok: await read(field("rate")) === "5" && await read(field("pv")) === "200000" && !!text, saw: [await lines(), text] };
    }],
    "draft-every-line": ["Any one of the six loan lines counts", "en", async () => {
      const saw = [];
      let ok = true;
      await finance("tvm", "pmt");
      let pv = 200000;
      await solve(A);
      for (const [name, value] of [["rate", "5"], ["pv", "1234"], ["pmt", "77"], ["payments", "4"], ["compounds", "2"], ["begin", "true"]]) {
        await choose("mode", "amortization");
        if (name === "begin") await choose(name, value);
        else await loan({ [name]: value });
        await solve({ pv: String(pv += 1000) });
        await choose("mode", "amortization");
        const held = await read(field(name)), text = await offer();
        ok &&= held === value && !!text;
        saw.push([name, held, !!text]);
        if (text) await useOffer();
      }
      return { ok, saw };
    }],
    "draft-cleared": ["Emptying a line counts as an edit too", "en", async () => {
      await finance("tvm", "pmt");
      await solve(A);
      await choose("mode", "amortization");
      await loan({ pmt: "" });
      await solve({ pv: "300000" });
      await choose("mode", "amortization");
      return { ok: await read(field("pmt")) === "" && await read(field("pv")) === "200000" && await offer() !== null,
        saw: [await lines(), await offer()] };
    }],
    "draft-reload": ["A reload keeps the typed lines, the button and the rule", "en", async () => {
      await ownPayment();
      const payment = await solve({ pv: "300000" });
      await choose("mode", "amortization");
      const before = [await lines(), await offer()];
      await reload();
      const after = [await lines(), await offer()];
      await solve({ pv: "400000" });
      await choose("mode", "amortization");
      const later = await lines();
      return { ok: JSON.stringify(before) === JSON.stringify(after) && before[1]?.includes(payment.slice(0, 9)) &&
        later[1] === "200000" && later[2] === "-1300", saw: [before, after, later] };
    }],
    "draft-stale": ["A loan that was changed and not solved again is never offered half finished", "en", async () => {
      await ownPayment();
      const payment = await solve({ pv: "300000" });
      await loan({ rate: "7" });
      await choose("mode", "amortization");
      const text = await offer();
      await useOffer();
      const boxes = await lines();
      await choose("mode", "tvm");
      await choose("mode", "amortization");
      return { ok: !!text && text.includes("I% 6") && JSON.stringify(boxes) === JSON.stringify(["6", "300000", payment, "12", "12", "false"]) &&
        JSON.stringify(await lines()) === JSON.stringify(boxes), saw: [text, boxes, await lines()] };
    }],
    "draft-sample-solved": ["Solving the untouched sample does not replace typed lines", "en", async () => {
      await finance("amortization");
      await loan({ pv: "45000" });
      await choose("mode", "tvm");
      await choose("solve", "pmt");
      await calculate("pmt");
      await choose("mode", "amortization");
      return { ok: await read(field("pv")) === "45000" && await offer() !== null, saw: [await lines(), await offer()] };
    }],
    "draft-unsolved": ["An amount that was never solved is not passed on as if it were", "en", async () => {
      await finance("tvm", "pv");
      await loan({ rate: "7" });
      await choose("mode", "amortization");
      const boxes = [await read(field("rate")), await read(field("pv")), await note("pv")];
      const no = await refused(await calculate("bal"), "PV");
      return { ok: boxes[0] === "7" && boxes[1] === "" && boxes[2].includes("PV") && no.ok, saw: [boxes, no.saw] };
    }],
    "draft-unsolved-typed": ["A typed amount that is still to be solved for is not passed on either", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ pv: "250000" });
      await choose("solve", "pv");
      await negative("pmt", "1500");
      await choose("mode", "amortization");
      const boxes = [await read(field("pmt")), await read(field("pv")), await note("pv")];
      const no = await refused(await calculate("bal"), "PV");
      await choose("mode", "tvm");
      await choose("solve", "pmt");
      return { ok: boxes[0] === "-1500" && boxes[1] === "" && boxes[2].includes("PV") && no.ok &&
        await read(field("pv")) === "250000", saw: [boxes, no.saw, await read(field("pv"))] };
    }],
    "draft-looked-at": ["Looking at another target after solving passes the whole loan on", "en", async () => {
      await finance("tvm", "pmt");
      await loan({ pv: "100000", rate: "5" });
      const payment = await calculate("pmt");
      await choose("solve", "pv");
      await choose("mode", "amortization");
      return equal([await read(field("rate")), await read(field("pv")), await read(field("pmt")), await note("pv")],
        ["5", "100000", payment, ""]);
    }],
    "draft-nothing-computed": ["With no computed loan there is nothing to offer", "en", async () => {
      await finance("amortization");
      await loan({ pv: "45000" });
      return equal([await read(field("pv")), await offer()], ["45000", null]);
    }],
    "draft-same": ["A loan equal to the lines on screen is not offered", "en", async () => {
      await finance("tvm", "pmt");
      await solve(A);
      await choose("mode", "amortization");
      await loan({ rate: "5" });
      const one = await offer();
      await loan({ rate: "6" });
      return { ok: one !== null && await offer() === null, saw: [one, await offer()] };
    }],
    "draft-old-session": ["Work saved before this rule opens with its typed lines, and keeps them", "en", async () => {
      await ownPayment();
      await evaluate("dispatchEvent(new Event('pagehide'))");
      await evaluate(`(() => {
        const saved = JSON.parse(localStorage.getItem("pcalc:instrument:main")), form = saved.document.forms.financial;
        const wanted = ["mode", "solve", "rate", "pv", "pmt", "payments", "compounds", "begin", "pm1", "pm2"];
        for (const part of [form.fields, form.numberLocales])
          for (const name of Object.keys(part)) if (!wanted.includes(name)) delete part[name];
        sessionStorage.setItem("old", JSON.stringify(saved));
      })()`);
      await open("en", true, `localStorage.setItem("pcalc:instrument:main", sessionStorage.getItem("old"))`);
      await app("financial");
      const before = await lines();
      const payment = await solve({ pv: "300000" });
      await choose("mode", "amortization");
      const text = await offer();
      return { ok: before[1] === "200000" && before[2] === "-1300" && JSON.stringify(before) === JSON.stringify(await lines()) &&
        payment !== null && !!text, saw: [before, await lines(), text] };
    }],
    "draft-history": ["A schedule opened from History keeps its values when another loan is solved", "en", async () => {
      await ownPayment();
      const balance = await calculate("bal");
      await back();
      await useOffer();
      await history(0, 2);
      await settle(`document.querySelector(${JSON.stringify(field("pmt"))})?.value === "-1300"`);
      // The oldest entry is the loan. Open the schedule, which is the newest.
      await evaluate(`document.querySelector("#historyList .history-item .hcard-replay-btn").click()`);
      await settle(`!!document.querySelector("#sciLcd [data-option]")`);
      await keys("back");
      await back();
      const before = [await read(field("mode")), ...await lines()];
      await solve({ pv: "300000" });
      await choose("mode", "amortization");
      const text = await offer();
      return { ok: balance !== null && before[0] === "amortization" && before[3] === "-1300" &&
        JSON.stringify(before.slice(1)) === JSON.stringify(await lines()) && !!text, saw: [before, await lines(), text] };
    }],
    "draft-history-first": ["Also when Loan amortization has not been open since the other loan was solved", "en", async () => {
      await finance("tvm", "pmt");
      const payment = await solve(A);
      await choose("mode", "amortization");
      await calculate("bal");
      await solve({ pv: "300000" });
      await settle(`document.querySelectorAll("#historyList .history-item").length >= 3`);
      await evaluate(`document.querySelectorAll("#historyList .history-item")[1].querySelector(".hcard-replay-btn").click()`);
      await settle(`!!document.querySelector("#sciLcd [data-option]")`);
      await keys("back");
      await back();
      const before = [await read(field("mode")), ...await lines()];
      await choose("mode", "simple");
      await choose("mode", "amortization");
      const text = await offer();
      return { ok: before[0] === "amortization" && before[2] === "200000" && before[3] === payment &&
        JSON.stringify(before.slice(1)) === JSON.stringify(await lines()) && !!text?.includes("300000"), saw: [before, await lines(), text] };
    }],
    "draft-panel": ["In the side panel no line and no button moves while typing", "en", async () => {
      await finance("tvm", "pmt");
      await solve(A);
      await choose("mode", "amortization");
      const places = () => evaluate(`JSON.stringify([...document.querySelectorAll('#sciWbSolverPane .financial-form :is([data-finance-field], [type="submit"])')]
        .map(node => { const box = node.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.top)]; }))`);
      const before = await places();
      await evaluate(`(() => {
        const box = document.querySelector('#sciWbSolverPane [data-finance-field="pmt"]');
        box.focus(); box.value = "-1300"; box.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      const button = '#sciWbSolverPane .financial-offer button', shown = await evaluate(`!!document.querySelector('${button}')?.getClientRects().length`);
      const after = await places();
      await click(button);
      return { ok: before.length > 10 && before === after && shown && near(await read(field("pmt")), PAYMENT, 1e-32),
        saw: [before, after, shown, await read(field("pmt"))] };
    }],
    "draft-keys-after": ["After the button is used, the calculator's keys go to the line edited before", "en", async () => {
      await finance("tvm", "pmt");
      await solve(A);
      await choose("mode", "amortization");
      await loan({ rate: "5" });
      await useOffer();
      await keys("ac 4");
      return equal([await read(field("pm1")), await read(field("rate")), await offer() !== null], ["1", "4", true]);
    }],
    "draft-touch-arrows": ["On a touch phone the arrows do not leave OK on the button", "en", async () => {
      await ownPayment();
      await evaluate(`(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = query => /pointer:\\s*coarse/.test(query)
          ? { matches: true, addEventListener() {}, removeEventListener() {} } : real(query);
        document.querySelector(${JSON.stringify(field("mode"))}).focus();
      })()`);
      await keys("down");
      return { ok: await offer() !== null && await evaluate("!document.activeElement.matches('.financial-offer button')"),
        saw: await evaluate("document.activeElement.outerHTML.slice(0, 120)") };
    }],
    "draft-history-loan": ["A loan opened from History is offered, not forced", "en", async () => {
      await finance("tvm", "pmt");
      const payment = await solve(A);
      await solve({ pv: "300000" });
      await choose("mode", "amortization");
      await negative("pmt", "1300");
      await history(0, 2);
      await settle(`!!document.querySelector("#sciLcd [data-option]")`);
      await keys("back");
      await choose("mode", "amortization");
      const text = await offer();
      return { ok: await read(field("pmt")) === "-1300" && await read(field("pv")) === "300000" && !!text &&
        text.includes("200000") && text.includes(payment.slice(0, 9)), saw: [await lines(), text] };
    }],
    "draft-import": ["Opening a project brings its own typed lines and loan, not the ones before", "en", async () => {
      await ownPayment();
      const kept = [await lines(), await offer()];
      await exportProject();
      await solve({ pv: "300000" });
      await choose("mode", "amortization");
      await loan({ pv: "999" });
      await importProject();
      await settle(`document.querySelector(${JSON.stringify(field("pv"))})?.value === "200000"`, 8000);
      return equal([await lines(), await offer()], kept);
    }],
    "draft-arrows": ["The arrow keys go past the button to the next line", "en", async () => {
      await ownPayment();
      await evaluate(`document.querySelector(${JSON.stringify(field("mode"))}).focus()`);
      await keys("down");
      return { ok: await offer() !== null && await evaluate("document.activeElement.dataset.financeField") === "pm1",
        saw: [await offer(), await evaluate("document.activeElement.outerHTML.slice(0, 120)")] };
    }],
    "draft-keyboard": ["Tab reaches the button, and Enter uses it", "en", async () => {
      await ownPayment();
      await evaluate(`document.querySelector(${JSON.stringify(field("mode"))}).focus()`);
      await press("Tab");
      const button = await evaluate(`document.activeElement.matches('${LCD}.financial-offer button')`);
      await press("Return");
      return { ok: button && near(await read(field("pmt")), PAYMENT, 1e-32) && await offer() === null &&
        await evaluate("document.activeElement.dataset.financeField") === "pmt", saw: [button, await lines()] };
    }],
    "draft-names": ["The offer is written in all 12 languages", "en", async () => {
      await ownPayment();
      const names = [], sentences = [];
      for (const code of ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"]) {
        await language(code);
        names.push(await read(LCD + ".financial-offer button", "textContent"));
        sentences.push(await offer());
      }
      return { ok: new Set(names).size === 12 && names.every(name => name && !name.includes("finance.") && !name.includes("{")) &&
        sentences.every(text => text?.includes("200000") && !text.includes("finance.")), saw: [names, sentences] };
    }],
    "draft-comma": ["Typed lines and the offered loan keep their values in German", "de", async () => {
      await finance("tvm", "pmt");
      await evaluate(`(() => { for (const [name, value] of [["n","100"],["rate","0"],["pv","1200,5"],["fv","0"]]) {
        const box = document.querySelector('#sciLcdViewport [data-finance-field="' + name + '"]');
        box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); } })()`);
      await calculate("pmt");
      await choose("mode", "amortization");
      await loan({ pv: "900" });
      const text = await offer();
      await useOffer();
      return { ok: !!text?.includes("1200,5") && text.includes("-12,005") && await read(field("pv")) === "1200,5" && await read(field("pmt")) === "-12,005" && await calculate("bal") === "1056.44",
        saw: [text, await lines()] };
    }],
  };
  // The browser draws the calendar, so stand in for it: record each opening and
  // deliver a choice the way a date box does. A person has to try the real one.
  const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
  const standIn = (agent = CHROME, body = "window.calendars.push(this)") => evaluate(`(() => {
    window.calendars = [];
    // Windows WebKit exposes showPicker but reflects type=date as text.
    // In this isolated picker double only, let capability detection see
    // date inputs. Never change how the visible text fields behave.
    const probe = document.createElement("input");
    probe.type = "date";
    if (${Boolean(body)} && probe.type !== "date") {
      const input = HTMLInputElement.prototype;
      const type = Object.getOwnPropertyDescriptor(input, "type");
      Object.defineProperty(input, "type", { ...type, get() {
        return this.getAttribute("type") === "date" ? "date" : type.get.call(this);
      } });
    }
    Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => ${JSON.stringify(agent)} });
    HTMLInputElement.prototype.showPicker = ${body ? "function () { " + body + " }" : "undefined"};
  })()`);
  const calendar = name => LCD + '[data-finance-calendar="' + name + '"]';
  const opened = () => evaluate("window.calendars.map(box => box.value)");
  const pick = (iso, which = -1) => evaluate(`(() => {
    const box = window.calendars.at(${which});
    box.value = ${JSON.stringify(iso)};
    for (const type of ["input", "change"]) box.dispatchEvent(new Event(type, { bubbles: true }));
  })()`);
  const days = async (agent, body) => {
    await standIn(agent, body);
    await finance("days", "between");
  };
  const calendars = {
    "calendar-choose": ["A day chosen in the calendar is the day that is used", "en", async () => {
      await days();
      await click(calendar("start"));
      const at = await opened();
      await pick("2024-01-15");
      const box = await read(field("start")), note = await read(LCD + '[data-finance-note="start"]', "textContent");
      return equal([at, box, note, await calculate("days")],
        [["2024-06-01"], "2024-01-15", "Monday, January 15, 2024", "1796"]);
    }],
    "calendar-start": ["An unfinished date opens the calendar on no day, not on an earlier one", "de", async () => {
      await days();
      await click(calendar("start"));
      await type("start", "5.3");
      await click(calendar("start"));
      return equal((await opened()).at(-1), "");
    }],
    "calendar-start-value": ["A date typed in the language's order is handed to the calendar", "de", async () => {
      await days();
      await type("start", "5.3.2024");
      await click(calendar("start"));
      return equal(await opened(), ["2024-03-05"]);
    }],
    "calendar-cancel": ["Closing the calendar without a choice changes nothing", "en", async () => {
      await days();
      await type("start", "1/15/2024");
      await click(calendar("start"));
      const closed = await read(field("start"));
      // Some phones report the old date again when the choice is cancelled.
      await pick("2024-01-15");
      const repeated = await read(field("start"));
      return equal([closed, repeated, await calculate("days")], ["1/15/2024", "1/15/2024", "1796"]);
    }],
    "calendar-cancel-answer": ["Cancelling keeps an answer that is already shown", "en", async () => {
      await days();
      await calculate("days");
      await back();
      const shown = '#sciWbSolverPane [data-finance-result="days"]';
      const before = await read(shown, "textContent");
      await click(calendar("start"));
      await pick("2024-06-01");
      return equal([before, await read(shown, "textContent")], ["1658", "1658"]);
    }],
    "calendar-late": ["A choice that arrives after typing does not replace what was typed", "en", async () => {
      await days();
      await click(calendar("start"));
      await type("start", "2024-01-1");
      await pick("2020-02-02");
      const typed = await read(field("start"));
      await keys("5");
      return equal([typed, await calculate("days")], ["2024-01-1", "1796"]);
    }],
    "calendar-late-form": ["Nor does it reach another calculation", "en", async () => {
      await days();
      await click(calendar("start"));
      await choose("mode", "bond");
      await pick("2020-02-02");
      const bond = await read(field("start"));
      await choose("mode", "days");
      await pick("2020-02-02");
      return equal([bond, await read(field("start"))], ["2024-06-01", "2024-06-01"]);
    }],
    "calendar-again": ["Several choices in one opening, and a second opening, all count", "en", async () => {
      await days();
      await click(calendar("start"));
      await pick("2023-05-05");
      await pick("2023-05-06");
      const first = await read(field("start"));
      await type("start", "2024-02-02");
      await click(calendar("start"));
      const at = (await opened()).at(-1);
      await pick("2024-01-15");
      return equal([first, at, await calculate("days")], ["2023-05-06", "2024-02-02", "1796"]);
    }],
    "calendar-clear": ["Clear in the calendar empties the box, and EXE then refuses", "en", async () => {
      await days();
      await click(calendar("start"));
      await pick("");
      const box = await read(field("start"));
      const no = await refused(await calculate("days"), "d₁");
      return { ok: box === "" && no.ok, saw: [box, no.saw] };
    }],
    "calendar-tab": ["Tab goes from the date to its button to the next date", "en", async () => {
      await days();
      await click(field("start"));
      const at = [];
      for (let i = 0; i < 2; i++) {
        await press("Tab");
        at.push(await evaluate(`(document.activeElement.dataset.financeCalendar
          ? "button " + document.activeElement.dataset.financeCalendar : document.activeElement.dataset.financeField ?? document.activeElement.tagName)`));
      }
      const hidden = await evaluate(`[...document.querySelectorAll('.financial-form input[type="date"]')]
        .every(box => box.tabIndex === -1 && box.getAttribute("aria-hidden") === "true")`);
      return equal([at, hidden], [["button start", "end"], true]);
    }],
    "calendar-arrows": ["The arrow keys go from date to date, so the second date never lands in the first", "en", async () => {
      await days();
      await type("start", "2024-01-15");
      await keys("down");
      await keys([..."2024-03-15"].reduce((all, c) => all + " " + (KEY[c] ?? c), "ac"));
      const down = [await read(field("start")), await read(field("end"))];
      await keys("up");
      await keys([..."2024-01-14"].reduce((all, c) => all + " " + (KEY[c] ?? c), "ac"));
      return equal([down, await calculate("days")], [["2024-01-15", "2024-03-15"], "61"]);
    }],
    "calendar-enter": ["Enter on the button opens the calendar", "en", async () => {
      await days();
      await click(field("start"));
      await press("Tab");
      await press("Return");
      return equal(await opened(), ["2024-06-01"]);
    }],
    "calendar-escape": ["Looking through months and then cancelling puts the typed text back", "en", async () => {
      await days();
      await type("start", "1/15/2024");
      await click(calendar("start"));
      await pick("2024-02-15");
      await pick("2024-01-15");
      const whole = await read(field("start"));
      await type("start", "2024-1-");
      await click(calendar("start"));
      await pick("2026-11-26");
      await pick("");
      return equal([whole, await read(field("start"))], ["1/15/2024", "2024-1-"]);
    }],
    "calendar-keys": ["The calculator's keys then type in the same date", "en", async () => {
      await days();
      await click(field("start"));
      await click(calendar("end"));
      await evaluate("window.calendars.at(-1).focus()");
      await keys("ac 2 0 3 0 minus 1 minus 2");
      return equal([await read(field("start")), await read(field("end"))], ["2024-06-01", "2030-1-2"]);
    }],
    "calendar-companion": ["The right panel's button works on the same date", "en", async () => {
      await days();
      await click('#sciWbSolverPane [data-finance-calendar="start"]');
      await pick("2024-01-15");
      return equal([await read(field("start")), await read('#sciWbSolverPane [data-finance-field="start"]')],
        ["2024-01-15", "2024-01-15"]);
    }],
    "calendar-refused": ["A browser that refuses to open it says so, and typing goes on", "en", async () => {
      await days(CHROME, 'throw new DOMException("no", "NotAllowedError")');
      await type("start", "1/15/2024");
      await click(calendar("start"));
      const seen = await evaluate(`(() => {
        const text = document.querySelector('${LCD}[role="alert"]').getBoundingClientRect();
        const screen = document.querySelector("#sciLcdViewport").getBoundingClientRect();
        return text.top >= screen.top - 1 && text.bottom <= screen.bottom + 1;
      })()`);
      const said = await alertText(), box = await read(field("start"));
      const invalid = await evaluate(`document.querySelector(${JSON.stringify(field("start"))}).hasAttribute("aria-invalid")`);
      await keys("delete 5");
      const after = await alertText();
      return { ok: said.includes("d₁") && box === "1/15/2024" && !invalid && seen && after === "",
        saw: [said, box, invalid, seen, after] };
    }],
    "calendar-none": ["A local grid replaces a missing date picker and the silent phone picker", "en", async () => {
      const count = () => evaluate("document.querySelectorAll('#sciLcdViewport .financial-calendar-source').length");
      const grid = async () => {
        const before = await read(field("start"));
        await click(calendar("start"));
        const ready = await settle("!!document.querySelector('#sciLcdViewport .financial-picker .mini-cal-cell:focus')");
        await press("Escape");
        return [await count(), ready, await read(field("start")) === before,
          await read(calendar("start"), 'getAttribute("aria-expanded")'), await opened()];
      };
      await days(CHROME, "");
      const missing = await grid();
      await standIn(IPHONE);
      await choose("mode", "bond");
      const phone = await grid();
      await standIn();
      await choose("mode", "days");
      const supported = [0, true, true, "false", []];
      return equal([missing, phone, await count()], [supported, supported, 2]);
    }],
    "calendar-form": ["An unfinished choice in the hidden box does not block Calculate", "en", async () => {
      await days();
      await evaluate(`document.querySelector('${LCD}.financial-calendar-source').setCustomValidity("unfinished")`);
      await click(LCD + '.financial-form button[type="submit"]');
      return equal(await answer("days"), "1658");
    }],
    "calendar-names": ["The button is named for its date in all 12 languages", "en", async () => {
      await days();
      const names = [];
      for (const code of ["en", "ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"]) {
        await language(code);
        names.push(...await evaluate(`["start", "end"].map(name => {
          const button = document.querySelector('${LCD}[data-finance-calendar="' + name + '"]');
          return button.title === button.getAttribute("aria-label") ? button.title : "";
        })`));
      }
      return { ok: new Set(names).size === 24 && names.every((name, i) => name.includes(i % 2 ? "d₂" : "d₁") && !name.includes("finance.")),
        saw: names };
    }],
  };
  const list = (group, cases) => Object.entries(cases).map(([id, [title, lang, run]]) => ({ group, id, title, lang, run }));
  return [...list("dates", dates), ...list("loan", loans), ...list("faults", faults), ...list("draft", drafts), ...list("calendar", calendars)];
}

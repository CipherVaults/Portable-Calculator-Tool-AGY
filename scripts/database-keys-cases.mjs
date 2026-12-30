// The page of an element or constant in Database, worked with the calculator's own keys and with taps.
// The cases only need a page they can click, type into and evaluate, so one list serves every browser.
// Guide v2.20: p.189 (BACK or OK returns to the table) and p.190 (BACK cancels an edit, OK saves it).
// Expected values are the published ones: Au 196.966570 (IUPAC 2021), h 6.62607015e-34 (CODATA 2022).
const LCD = "#sciLcdViewport ";
const PANEL = "#sciWbSolverPane ";
const GOLD = "196.966570";
const wait = ms => new Promise(done => setTimeout(done, ms));

export function databaseKeyCases(page) {
  const { click, double, evaluate, press, hold, open, tap } = page;
  const keys = async text => { for (const id of text.trim().split(/\s+/)) await click('[data-key-id="' + id + '"]'); };
  const until = async (test, limit = 4000) => {
    for (let waited = 0; waited < limit; waited += 40) {
      if (await evaluate(test)) return true;
      await wait(40);
    }
    return false;
  };
  const button = async (name, tap = click) => {
    // A tap is a real click. The mark only finds the button by the name a person reads.
    await evaluate(`(() => {
      document.querySelectorAll("[data-qa-tap]").forEach(node => node.removeAttribute("data-qa-tap"));
      [...document.querySelectorAll(${JSON.stringify(LCD + ".db-surface")} + " :is(button, summary)")]
        .find(node => [node.textContent, node.getAttribute("aria-label")].includes(${JSON.stringify(name)}))
        .setAttribute("data-qa-tap", "");
    })()`);
    await tap("[data-qa-tap]");
  };
  const look = () => evaluate(`(() => {
    const lcd = document.querySelector(${JSON.stringify(LCD)}), active = document.activeElement;
    const home = document.querySelector("#sciHomeGrid");
    return {
      where: home?.getClientRects().length ? "home" : document.querySelector("#sciLcdMenu")?.getClientRects().length ? "list"
        : lcd.querySelector(".db-detail") ? "page" : lcd.querySelector(".db-surface") ? "table"
        : document.querySelector("#card-scientific").dataset.lcdApp,
      name: lcd.querySelector(".db-detail strong")?.textContent ?? "",
      chosen: lcd.contains(active) ? active.getAttribute("aria-label") || active.textContent : "",
      text: active.value ?? "",
      message: lcd.querySelector(".db-surface > [role=status]")?.textContent ?? "",
      line: document.querySelector("#sciExprInput")?.value ?? "",
    };
  })()`);
  // Everything a person could lose or gain: letters, cells, personal values, stars and the open line.
  const stored = async () => {
    await evaluate("(dispatchEvent(new Event('pagehide')), 1)");
    return evaluate(`(() => {
      const saved = JSON.parse(localStorage.getItem("pcalc:instrument:main")).document;
      const own = Object.keys(localStorage).filter(key => key.startsWith("pcalc:database:")).sort();
      return {
        letters: saved.symbols,
        cells: Object.fromEntries((saved.forms.sheet?.cells ?? []).map(cell => [cell.address, cell.source])),
        own: Object.fromEntries(own.map(key => [key.slice(18), localStorage.getItem(key)])),
        line: saved.calculator.expression,
      };
    })()`);
  };
  // Another window of the app writes to the same storage and the browser tells this one.
  const elsewhere = (key, value) => evaluate(`(() => {
    const name = "pcalc:database:v1:${key}";
    localStorage.setItem(name, "${value}");
    dispatchEvent(new StorageEvent("storage", { key: name, newValue: "${value}", storageArea: localStorage }));
  })()`);
  const touch = async text => {
    for (const id of text.split(" ")) await evaluate(`(() => {
      const key = document.querySelector('[data-key-id="${id}"]'), box = key.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, isPrimary: true, pointerId: 7, pointerType: "touch",
        clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
      key.dispatchEvent(new PointerEvent("pointerdown", at));
      key.dispatchEvent(new PointerEvent("pointerup", at));
    })()`);
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const nothing = { letters: {}, cells: {}, own: {}, line: "" };
  const verdict = (saw, expected) => ({ ok: same(saw, expected), saw, expected });
  const ready = () => until(`!!document.querySelector('${LCD}.db-surface')`);
  const table = async () => { await keys("home radical"); await ready(); };
  const gold = async () => { await table(); await keys("7 9 exe"); };
  const constant = async search => {
    await table();
    await keys("next");
    await click(LCD + "input[type=search]");
    for (const c of search) await press(c);
    await keys("exe");
  };
  // DOWN until the named control is chosen, as a person would.
  const go = async name => {
    for (let i = 0; i < 14; i++) {
      if ((await look()).chosen === name) return;
      await keys("down");
    }
    throw Error("DOWN never reaches " + name + ", it stops at " + ((await look()).chosen || "nothing"));
  };
  const typeCell = async text => {
    const id = { A: "var-x", B: "fraction" };
    await keys("ac");
    for (const c of text) await keys(id[c] ? "alpha " + id[c] : c);
  };
  const cells = async changes => {
    // The sample sheet appears with the first cell. Only the asked cell may differ from it.
    const sample = { A1: "2", B1: "6", C1: "=A1*B1", A2: "3", B2: "5", C2: "=A2*B2", A3: "4", B3: "3", C3: "=A3*B3" };
    const { cells: saw, letters, own } = await stored();
    const sort = all => Object.entries(all).sort(([a], [b]) => a < b ? -1 : 1);
    return verdict([sort(saw), letters, own], [sort({ ...sample, ...changes }), {}, {}]);
  };
  const sheetHas = (address, value) => until(`document.querySelector('${LCD}[data-address="${address}"]')?.textContent.includes("${value.slice(0, 6)}")`);

  const list = {
    // Insert
    "pending": ["SHIFT+EXE and FORMAT operate only on the visible screen", async () => {
      await keys("7 plus 3");
      await gold();
      await go("Cell");
      await typeCell("B5");
      await keys("shift exe");
      const focus = (await look()).chosen;
      await keys("format shift format");
      const state = await stored();
      const before = await evaluate('JSON.parse(localStorage.getItem("pcalc:instrument:main")).document');
      await keys("home 1 shift exe");
      const done = await until('!!document.querySelector("#sciDisplay")?.textContent.includes("10")');
      await stored();
      const after = await evaluate('JSON.parse(localStorage.getItem("pcalc:instrument:main")).document');
      return verdict([focus, state, before.worksheet.length, before.options.resultFormat, done,
        after.worksheet.length, after.calculator.approximate], ["Store to cell", { ...nothing, line: "7+3" },
        0, "exact", true, 1, true]);
    }],
    "pending-keyboard": ["Shift and Enter on the keyboard leave a pending worksheet assignment alone", async () => {
      await keys("8 shift var-x alpha var-x");
      await gold();
      await go("Cell");
      await press("Shift+Enter");
      const focus = (await look()).chosen;
      await keys("back back");
      const state = await stored();
      return verdict([focus, state], ["Store to cell", { ...nothing, line: "8→A" }]);
    }],
    "insert-ok": ["OK on Insert puts the value into the open formula", async () => {
      await keys("2 times");
      await gold();
      await go("Insert");
      await keys("ok");
      const { where, line } = await look();
      return verdict([where, line, (await stored()).letters], ["calculate", "2*" + GOLD, {}]);
    }],
    "insert-exe": ["EXE does the same, and the next EXE works it out", async () => {
      await keys("2 times");
      await gold();
      await go("Insert");
      await keys("exe exe");
      // The inserted decimal keeps decimal presentation on the worksheet.
      const answer = await until('document.querySelector("#sciDisplay")?.innerText.trim() === "393.93314"');
      const { where, line } = await look();
      return verdict([answer, where, line, (await stored()).letters], [true, "calculate", "2*" + GOLD, {}]);
    }],
    "insert-tap": ["A tap on Insert still works", async () => {
      await keys("2 times");
      await gold();
      await button("Insert");
      return verdict((await look()).line, "2*" + GOLD);
    }],
    "insert-constant": ["A constant with a power of ten goes in whole", async () => {
      await constant("Planck constant");
      await go("Insert");
      await keys("ok");
      return verdict((await look()).line, "6.62607015e-34");
    }],
    "insert-damaged": ["A damaged personal value is never inserted", async () => {
      await evaluate(`(localStorage.setItem("pcalc:database:v1:value:e:79", "19x"), 1)`);
      await gold();
      await go("Insert");
      await keys("ok");
      return verdict((await look()).line, GOLD);
    }],

    // Store to variable
    "letter-ok": ["OK on Store to variable stores in A, and only there", async () => {
      await gold();
      await go("Store to variable");
      const before = await stored();
      await keys("ok");
      const { where, name, chosen, message } = await look();
      return verdict([before, where, name, chosen, message, await stored()], [nothing, "page", "79 · Au   Gold",
        "Store to variable", "Done", { ...nothing, letters: { A: GOLD } }]);
    }],
    "letter-exe": ["EXE opens the list of letters and stores in the one that was picked", async () => {
      await gold();
      await go("Variable");
      await keys("exe");
      const open = (await look()).where;
      await keys("5");
      const before = await stored();
      await go("Store to variable");
      await keys("exe");
      return verdict([open, before, await stored()], ["list", nothing, { ...nothing, letters: { E: GOLD } }]);
    }],
    "letter-back": ["BACK in the list of letters changes nothing and keeps Variable chosen", async () => {
      await gold();
      await go("Variable");
      await keys("ok down down back");
      const { where, chosen, text } = await look();
      return verdict([where, chosen, text, await stored()], ["page", "Variable", "A", nothing]);
    }],
    "letter-twice": ["OK pressed twice on Variable keeps the letter", async () => {
      await gold();
      await go("Variable");
      await keys("ok 5 ok ok");
      return verdict([(await look()).text, await stored()], ["E", nothing]);
    }],
    "letter-late": ["OK keeps a letter from the end of the list, such as X", async () => {
      await gold();
      await go("Variable");
      // The 21st line of the list opens U to Z. X is the fourth of them.
      await keys("ok" + " down".repeat(20) + " ok 4 ok ok ok");
      return verdict([(await look()).text, await stored()], ["X", nothing]);
    }],
    "letter-tap": ["A tap stores once, and OK after it goes back to the table", async () => {
      await gold();
      await button("Store to variable");
      const after = await stored();
      await keys("ok");
      return verdict([after.letters, (await look()).where, (await stored()).letters], [{ A: GOLD }, "table", { A: GOLD }]);
    }],

    // Store to cell
    "cell-ok": ["Type B5, EXE goes to Store to cell, and only the next EXE stores", async () => {
      await gold();
      await go("Cell");
      await typeCell("B5");
      await keys("exe");
      const { where, chosen } = await look(), before = await stored();
      await keys("exe");
      const arrived = await sheetHas("B5", GOLD), after = await cells({ B5: GOLD });
      return { ok: where === "page" && chosen === "Store to cell" && same(before, nothing) && arrived && after.ok,
        saw: { where, chosen, before, arrived, after } };
    }],
    "cell-tap": ["A tap on Store to cell still works", async () => {
      await gold();
      await click(LCD + '[data-db-field="cell"]');
      await typeCell("B5");
      await button("Store to cell");
      await sheetHas("B5", GOLD);
      return cells({ B5: GOLD });
    }],
    "cell-twice": ["OK pressed twice on Store to cell fills one cell", async () => {
      await gold();
      await go("Store to cell");
      await keys("ok ok");
      await wait(200);
      return cells({ A1: GOLD });
    }],
    "cell-invalid": ["A wrong cell name is refused by key, and can then be corrected", async () => {
      const saw = [];
      await gold();
      await go("Cell");
      for (const text of ["5B", "A0", "AA1", "A", ""]) {
        await typeCell(text);
        await keys("ok ok");
        const { where, chosen, message } = await look();
        saw.push([where, chosen, message]);
        await keys("up");
      }
      const before = await stored();
      await typeCell("B5");
      await keys("ok ok");
      await sheetHas("B5", GOLD);
      const after = await cells({ B5: GOLD });
      return { ok: same(before, nothing) && after.ok && saw.every(row => same(row, ["page", "Store to cell", "Cell · A1–Z999"])),
        saw: { saw, before, after } };
    }],
    "cell-invalid-tap": ["A wrong cell name is refused by tap", async () => {
      await gold();
      await click(LCD + '[data-db-field="cell"]');
      await typeCell("5B");
      await button("Store to cell");
      const { where, message } = await look();
      return verdict([where, message, await stored()], ["page", "Cell · A1–Z999", nothing]);
    }],

    // Edit value
    "edit-ok": ["DOWN reaches Edit value, OK opens it, and OK saves what was typed", async () => {
      await gold();
      await go("Edit value");
      await keys("ok");
      const { chosen, text } = await look();
      await keys("2 decimal 5 ok");
      const { where, message } = await look(), after = await stored();
      await go("Edit value");
      for (let i = 0; i < 14 && (await look()).chosen !== "Insert"; i++) await keys("up");
      await keys("ok");
      return verdict([chosen, text, where, message, after, (await look()).line],
        ["Value", GOLD, "page", "Done", { ...nothing, own: { "value:e:79": "2.5" } }, "2.5"]);
    }],
    "edit-power": ["A constant takes a new power of ten from the ×10ˣ key", async () => {
      await constant("Planck constant");
      await go("Edit value");
      await keys("ok 6 decimal 5 exp10 minus 3 4 ok");
      return verdict((await stored()).own, { "value:c:Planck constant": "6.5e-34" });
    }],
    "edit-untouched": ["OK on an untouched value closes the editor and stores nothing", async () => {
      await gold();
      await go("Edit value");
      await keys("ok ok");
      const { where, chosen, message } = await look();
      return verdict([where, chosen, message, await stored()], ["page", "Edit value", "", nothing]);
    }],
    "edit-back": ["BACK cancels the edit, then the page, then the app", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 5 back");
      const first = await look();
      await keys("back");
      const second = await look();
      await keys("back");
      const third = await look();
      await keys("back ok");
      const again = await evaluate(`document.querySelector('${LCD}.db-detail details').open`);
      return verdict([first.where, first.chosen, second.where, third.where, again, await stored()],
        ["page", "Edit value", "table", "home", false, nothing]);
    }],
    "edit-invalid": ["A wrong value is refused, stays in the box and can be corrected", async () => {
      const saw = [];
      await gold();
      await go("Edit value");
      await keys("ok");
      for (const text of ["", "0", "minus 5", "1 decimal 2 decimal 3", "2 plus 3"]) {
        await keys("ac " + text + " ok");
        const { where, chosen, text: kept, message } = await look();
        saw.push([where, chosen, kept, message]);
      }
      const before = await stored();
      await keys("ac 2 decimal 5 ok");
      return verdict([saw, before.own, (await stored()).own], [["", "0", "-5", "1.2.3", "2+3"]
        .map(kept => ["page", "Value", kept, "Enter a valid number"]), {}, { "value:e:79": "2.5" }]);
    }],
    "edit-tap": ["Taps edit, refuse a wrong value and keep it on the screen", async () => {
      await gold();
      await button("Edit value");
      await click(LCD + '[aria-label="Value"]');
      await keys("ac 0");
      await button("Save");
      const wrong = [(await look()).message, await evaluate(`document.querySelector('${LCD}[aria-label="Value"]').value`)];
      const before = await stored();
      await click(LCD + '[aria-label="Value"]');
      await keys("ac 2 decimal 5");
      await button("Save");
      return verdict([wrong, before.own, (await stored()).own],
        [["Enter a valid number", "0"], {}, { "value:e:79": "2.5" }]);
    }],
    "edit-reset": ["Reset value by key brings the published value back", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 5 ok");
      const own = (await stored()).own;
      await go("Edit value");
      await keys("ok");
      await go("Reset value");
      await keys("ok");
      const shown = await evaluate(`document.querySelector('${LCD}[data-db-value]').textContent`);
      return verdict([own, shown, (await stored()).own], [{ "value:e:79": "5" }, "196.966570(4)", {}]);
    }],

    // Back, and keys with nothing chosen
    "back-table": ["BACK goes to the table, not HOME, whatever is chosen", async () => {
      const saw = [];
      await gold();
      for (const name of ["", "Favorite", "Back", "Variable", "Store to variable", "Cell", "Store to cell", "Insert", "Edit value"]) {
        if (name) await go(name);
        await keys("back");
        saw.push((await look()).where);
        await keys("ok");
      }
      return verdict([saw, await stored()], [Array(9).fill("table"), nothing]);
    }],
    "back-tap": ["A tap on the page's own arrow and OK on it both go to the table", async () => {
      await gold();
      await button("Back");
      const tap = (await look()).where;
      await keys("ok");
      await go("Back");
      await keys("ok");
      return verdict([tap, (await look()).where, await stored()], ["table", "table", nothing]);
    }],
    "ok-table": ["With nothing chosen, OK and EXE go back to the table (p.189)", async () => {
      await gold();
      await keys("ok");
      const ok = (await look()).where;
      await keys("ok exe");
      return verdict([ok, (await look()).where, await stored()], ["table", "table", nothing]);
    }],
    "stray-keys": ["Digits, letters and arrows with nothing chosen never lead to a store", async () => {
      await gold();
      const name = () => evaluate(`document.querySelector('${LCD}[data-db-field="cell"]')?.value`);
      await keys("5");
      const cell = [await name()];
      await keys("alpha fraction 5");
      cell.push(await name());
      await keys("exe ok 5 exe exe");
      const digits = await look();
      await keys("alpha fraction 5 exe exe");
      const letters = await look();
      await keys("right 7 exe exe");
      return verdict([cell, digits.where, letters.where, (await look()).where, await stored()],
        [["A1", "A1"], "page", "page", "page", nothing]);
    }],
    "stray-keyboard": ["Nor do digits and Enter on a computer keyboard", async () => {
      await gold();
      for (const key of ["7", "7", "Return", "Return", "7", "7"]) await press(key);
      const cell = await evaluate(`document.querySelector('${LCD}[data-db-field="cell"]').value`);
      for (const key of ["Return", "Return"]) await press(key);
      return verdict([cell, (await look()).where, await stored()], ["A1", "page", nothing]);
    }],
    "stray-after-cell": ["Nor after the cell box was left by a tap beside it", async () => {
      await gold();
      await go("Cell");
      await click(LCD + "[data-db-value]");
      for (const key of ["5", "5", "Return", "Return"]) await press(key);
      return verdict([(await look()).where, await stored()], ["page", nothing]);
    }],
    "stray-after-button": ["Nor after a store button was left by a tap beside it", async () => {
      await gold();
      await go("Store to variable");
      await click(LCD + "[data-db-value]");
      await press("7");
      await press("Return");
      return verdict([(await look()).where, await stored()], ["table", nothing]);
    }],
    "double-tap": ["A double tap on Store to variable, with large text, does not reach Insert", async () => {
      await keys("settings 8 2 3 back back back");
      await gold();
      await button("Store to variable", double);
      return verdict([(await look()).where, await stored()], ["page", { ...nothing, letters: { A: GOLD } }]);
    }],
    "menu-back": ["CATALOG and TOOLS closed with BACK leave the same button chosen", async () => {
      const saw = [];
      await gold();
      await go("Insert");
      for (const menu of ["catalog", "tools", "variable"]) {
        await keys(menu + " back");
        saw.push((await look()).chosen);
      }
      await keys("ok");
      return verdict([saw, (await look()).line], [Array(3).fill("Insert"), GOLD]);
    }],
    "no-element": ["With no element found, OK, EXE and BACK store nothing", async () => {
      await table();
      await keys("9 9 9 ok");
      const found = await look();
      await keys("exe down ok");
      const still = await look();
      await keys("home radical prev ok exe");
      const drawer = await look();
      await keys("back");
      return verdict([found.where, still.where, drawer.where, (await look()).where, await stored()],
        ["table", "table", "table", "home", nothing]);
    }],
    "sheet-question": ["BACK answers no to replacing 472 cells", async () => {
      await table();
      await button("Export to spreadsheet");
      const asked = await evaluate(`!!document.querySelector('${LCD}[data-db-confirm]')`);
      await keys("back");
      const { where } = await look();
      return verdict([asked, where, await evaluate(`!!document.querySelector('${LCD}[data-db-confirm]')`), await stored()],
        [true, "table", false, nothing]);
    }],

    // Edits that are still open
    "edit-tap-type": ["After a tap on Edit value the calculator's digits go into the value", async () => {
      await gold();
      await button("Edit value");
      await keys("3 ok");
      return verdict((await stored()).own, { "value:e:79": "3" });
    }],
    "edit-kept": ["OK never throws typed text away: it goes back to the box, then saves", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 2 decimal 5");
      await click(LCD + "[data-db-value]");
      await keys("ok");
      const beside = await look();
      await keys("home radical ok");
      const returned = await look(), before = (await stored()).own;
      await keys("ok");
      return verdict([beside.chosen, beside.text, returned.chosen, returned.text, before, (await stored()).own],
        ["Value", "2.5", "Value", "2.5", {}, { "value:e:79": "2.5" }]);
    }],
    "edit-newer": ["An untouched value never overwrites a newer one from another window", async () => {
      await gold();
      await go("Edit value");
      await keys("ok");
      await elsewhere("value:e:79", "5");
      const { text } = await look();
      await keys("ok");
      return verdict([text, (await stored()).own], ["5", { "value:e:79": "5" }]);
    }],
    "edit-redraw": ["A redraw keeps the value selected, so the next digit replaces it", async () => {
      await gold();
      await go("Edit value");
      await keys("ok");
      await elsewhere("star:e:79", "1");
      await keys("5 ok");
      return verdict((await stored()).own, { "star:e:79": "1", "value:e:79": "5" });
    }],

    "edit-summary": ["OK on Edit value with typed text goes back to the text", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 2 decimal 5 up ok");
      const { chosen, text } = await look();
      await keys("7 ok");
      return verdict([chosen, text, (await stored()).own], ["Value", "2.5", { "value:e:79": "2.57" }]);
    }],
    "edit-longer": ["A longer value from another window is replaced whole by the next digit", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 5 ok");
      await go("Edit value");
      await keys("ok");
      await elsewhere("value:e:79", "196.5");
      await keys("7 ok");
      return verdict((await stored()).own, { "value:e:79": "7" });
    }],
    "letter-redraw": ["A letter picked while another window redraws the page is the one used", async () => {
      await gold();
      await go("Variable");
      await keys("ok");
      await elsewhere("star:e:79", "1");
      await keys("5");
      const shown = await evaluate(`document.querySelector('${LCD}.db-detail select').value`);
      await button("Store to variable");
      return verdict([shown, (await stored()).letters], ["E", { E: GOLD }]);
    }],

    // The right panel shows the same record
    "panel-star": ["Enter in the right panel never presses what was used on the calculator", async () => {
      await gold();
      await click(LCD + '[data-db-field="cell"]');
      await click(PANEL + "[data-db-favorite]");
      for (const key of ["Return", "Return"]) await press(key);
      const { cells: saw, letters } = await stored();
      return verdict([saw, letters], [{}, {}]);
    }],
    "panel-edit": ["Edit value in the right panel does not save the calculator's open edit", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 2 decimal 5");
      await click(PANEL + "details summary");
      await press("Return");
      return verdict((await stored()).own, {});
    }],
    "panel-choices": ["The calculator stores in the cell and letter that it shows itself", async () => {
      await gold();
      await click(PANEL + '[data-db-field="cell"]');
      for (const key of ["BackSpace", "BackSpace", "BackSpace", "b", "7"]) await press(key);
      const shown = await evaluate(`document.querySelector('${LCD}[data-db-field="cell"]').value`);
      await button("Store to cell");
      const arrived = await sheetHas("B7", GOLD), after = await cells({ B7: GOLD });
      return { ok: shown === "b7" && arrived && after.ok, saw: { shown, arrived, after } };
    }],

    // What is chosen must be seen
    "marked": ["After a click in the search box, a button chosen by key is still marked", async () => {
      await table();
      await click(LCD + "input[type=search]");
      await keys("7 9 exe");
      const saw = [];
      for (const name of ["Favorite", "Store to variable", "Insert", "Edit value"]) {
        await go(name);
        saw.push(await evaluate("getComputedStyle(document.activeElement).outlineStyle"));
      }
      return verdict(saw, Array(4).fill("solid"));
    }],
    "on-screen": ["Every control that DOWN reaches is on the screen, and so is a refusal, in German", async () => {
      const inside = selector => evaluate(`(() => {
        const node = ${selector}, row = node.getBoundingClientRect();
        const pane = document.querySelector("${LCD}.lcd-content").getBoundingClientRect();
        return row.height > 0 && row.top >= pane.top - 1 && row.bottom <= pane.bottom + 1;
      })()`);
      const saw = [];
      await gold();
      for (let i = 0; i < 8; i++) {
        await keys("down");
        saw.push(await inside("document.activeElement"));
      }
      await keys("ok 0");
      for (let i = 0; i < 3; i++) {
        saw.push(await inside("document.activeElement"));
        if (i < 2) await keys("down");
      }
      await keys("up ok");
      saw.push(await inside("document.activeElement"), await inside(`document.querySelector("${LCD}.db-surface > [role=status]")`));
      return verdict([saw, (await stored()).own], [Array(13).fill(true), {}]);
    }, "de"],

    // A computer keyboard
    "keyboard": ["DOWN, Tab, Enter and Escape on a computer keyboard choose, press and leave", async () => {
      await gold();
      for (const key of ["Down", "Down", "Down", "Tab"]) await press(key);
      const { chosen } = await look();
      await press("Return");
      const after = await stored(), kept = (await look()).chosen;
      await press("Escape");
      return verdict([chosen, after.letters, kept, (await look()).where],
        ["Store to variable", { A: GOLD }, "Store to variable", "table"]);
    }],
    "held-cell": ["Enter held down in the cell box never reaches the store", async () => {
      await gold();
      await go("Cell");
      await hold("Return", 1200);
      const { where, chosen } = await look();
      return verdict([where, chosen, await stored()], ["page", "Store to cell", nothing]);
    }],
    "held-star": ["Enter held down on the star turns it on once", async () => {
      await gold();
      await go("Favorite");
      await hold("Return", 1200);
      const first = (await stored()).own;
      await hold("Return", 1200);
      return verdict([first, (await stored()).own], [{ "star:e:79": "1" }, {}]);
    }],

    // Phones. The finger is a synthetic touch, so this shows the logic, not a real phone.
    "phone": ["Touchscreen taps select a value, correct it and move past an address before storing", async () => {
      const deck = async text => {
        for (const id of text.split(" ")) await tap('[data-key-id="' + id + '"]');
      };
      await deck("home radical");
      await ready();
      await deck("7 9 exe");
      await deck("down down down down down down down down ok 2 decimal 5 ok");
      const value = (await stored()).own;
      await tap(LCD + '[data-db-field="cell"]');
      await deck("ac alpha fraction 5 exe");
      const before = await stored();
      await deck("exe");
      const shown = await sheetHas("B5", "2.5");
      return verdict([value, before.cells, shown, (await stored()).cells.B5], [{ "value:e:79": "2.5" }, {}, true, "2.5"]);
    }],
    "touch": ["Touched keys pass the boxes, and a tapped box is not lost", async () => {
      await gold();
      await touch("down down down down down down down down");
      const last = (await look()).chosen;
      await touch("ok 2 decimal 5 ok");
      const own = (await stored()).own;
      await button("Edit value");
      await click(LCD + '[aria-label="Value"]');
      await touch("ac 0 ok");
      const wrong = await evaluate(`document.querySelector('${LCD}[aria-label="Value"]').value`);
      await touch("ac 3 ok ok");
      return verdict([last, own, wrong, (await stored()).own, (await look()).where],
        ["Edit value", { "value:e:79": "2.5" }, "0", { "value:e:79": "3" }, "table"]);
    }],
    "touch-stray": ["A touched letter key with Insert chosen does not move the choice", async () => {
      await gold();
      await touch("down down down down");
      await click(LCD + '[data-db-field="cell"]');
      await touch("down down");
      const { chosen } = await look();
      await touch("alpha fraction ok");
      return verdict([chosen, (await look()).line, (await stored()).letters], ["Insert", GOLD, {}]);
    }],
    "done-word": ["The message after a store is not the word for money saved, in Japanese", async () => {
      await gold();
      await keys("down down down down ok");
      return verdict((await look()).message, "完了");
    }, "ja"],
    "arabic": ["The same keys work in Arabic, right to left", async () => {
      await gold();
      await keys("down down down down ok");
      const letters = (await stored()).letters;
      await keys("down down down ok");
      return verdict([letters, (await look()).line], [{ A: GOLD }, GOLD]);
    }, "ar"],
    "partial-address": ["An incomplete cell name remains incomplete on reload, so A1 is safe", async () => {
      await gold();
      await go("Cell");
      await typeCell("B");
      await stored();
      await open("en", true);
      await table();
      await go("Cell");
      const address = (await look()).text;
      await keys("exe exe");
      return verdict([address, (await look()).message, await stored()], ["B", "Cell · A1–Z999", nothing]);
    }],
    "partial-value": ["An unsaved value survives both a reload and a storage update without becoming an override", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 5 decimal");
      await stored();
      await open("en", true);
      await table();
      await elsewhere("star:e:79", "1");
      await keys("ok");
      const before = await look(), pending = (await stored()).own;
      await keys("3 exe");
      return verdict([before.chosen, before.text, pending, (await stored()).own],
        ["Value", "5.", { "star:e:79": "1" }, { "star:e:79": "1", "value:e:79": "5.3" }]);
    }],
    "partial-exponent": ["An unfinished power of ten is kept for correction, never saved as a number", async () => {
      await gold();
      await go("Edit value");
      await keys("ok 1 exp10 3 right delete ok");
      return verdict([(await look()).message, (await stored()).own], ["Enter a valid number", {}]);
    }],
    "reload": ["After a reload the open page has nothing chosen and OK leaves it", async () => {
      await gold();
      await go("Store to variable");
      await stored();
      await open("en", true);
      await table();
      const { where, chosen } = await look();
      await keys("ok");
      return verdict([where, chosen, (await look()).where, await stored()], ["page", "", "table", nothing]);
    }],
  };
  return Object.entries(list).map(([id, [title, run, lang = "en"]]) => ({ id, title, run, lang }));
}

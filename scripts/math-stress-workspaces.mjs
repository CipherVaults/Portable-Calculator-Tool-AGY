// Real keypad, dock and form routes shared by desktop and browser builds.
const clean = (value) => value.replace(/[\s,]/g, "").replaceAll("−", "-");
const numbers = (text) =>
  (
    text
      .replaceAll(",", "")
      .replaceAll("−", "-")
      .match(/[-+]?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) || []
  ).map(Number);

export async function crossWorkspaceCases(ui, cases) {
  const { loc, workspace, field, observe } = ui;
  const read = async (selector) => {
    await ui.page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    return ui.read(selector);
  };
  await workspace("standard");
  const stdKeys = async (keys) => {
    for (const key of keys) await loc('[data-std-key="' + key + '"]').click();
    return clean(await read("#stdDisplay"));
  };
  for (const c of cases.filter((c) => c.op === "calc.standard.eval")) {
    await observe(c.id, c.equation, c.checks.display, () => stdKeys(["clear", ...c.req.keys]));
  }
  const memory = cases.filter((c) => c.op === "calc.memory");
  if (memory.length) {
    // Fill from M20 toward M1 because each MS inserts at the top.
    if (await loc("#stdMemMc").isEnabled()) await stdKeys(["mc"]);
    for (let value = 20; value >= 1; value--) await stdKeys(["clear", ...String(value), "ms"]);
    await loc("#stdMemDrawerBtn").click();
    const slot = (i) => loc(".mem-slot-row").nth(i);
    const action = (i, index) => slot(i).locator("button").nth(index).click();
    const valueAt = async (i) => clean(await read(".mem-slot-row:nth-child(" + (i + 1) + ") .mem-slot-val"));
    for (const c of memory) {
      const r = c.req,
        i = r.slot;
      await observe(c.id, c.equation, Object.values(c.checks), async () => {
        if (r.action === "mr") {
          await action(i, 0);
          return [clean(await read("#stdDisplay"))];
        }
        if (r.action === "m_plus" || r.action === "m_minus") {
          await stdKeys(["clear", ...Array.from(r.value, (k) => (k === "." ? "decimal" : k))]);
          await action(i, r.action === "m_plus" ? 1 : 2);
          const actual = await valueAt(i);
          await action(i, r.action === "m_plus" ? 2 : 1);
          return [actual];
        }
        if (r.action === "ms") {
          await stdKeys(["clear", ...r.value, "ms"]);
          const values = [await valueAt(0), await valueAt(19)];
          await action(0, 3); // Restore the first slot for the MC check.
          return values;
        }
        await action(i, 3);
        return [await valueAt(0)];
      });
    }
  }
  await workspace("programmer");
  const progKey = (k) =>
    loc('[data-prog-key="' + k + '"]:visible')
      .first()
      .click();
  const readProg = async () => {
    // Wait for the actual input queue. Sampling five rows on different frames
    // can combine part of a number with its completed conversion.
    const rows = await loc('#card-programmer:not([aria-busy="true"])').evaluate((card) => {
      const readout = (id) => card.querySelector("#progVal" + id).innerText;
      return {
        signed: readout("Dec"),
        unsigned: card.querySelector("#progValDecUnsigned").getClientRects().length ? readout("DecUnsigned") : "",
        hex: readout("Hex"),
        oct: readout("Oct"),
        bin: readout("Bin"),
      };
    });
    const signed = clean(rows.signed);
    const digits = (text) => clean(text).replace(/^0+(?=.)/, "");
    return {
      "readouts.decUnsigned": rows.unsigned ? clean(rows.unsigned).match(/\d+$/)[0] : signed,
      "readouts.decSigned": signed,
      "readouts.hexRaw": digits(rows.hex),
      "readouts.octRaw": digits(rows.oct),
      "readouts.binRaw": digits(rows.bin),
    };
  };
  for (const c of cases.filter((c) => c.op.startsWith("prog."))) {
    await observe(c.id, c.equation, c.checks, async () => {
      await progKey("clear");
      await loc("#progRowHex").click();
      if (c.op === "prog.toggle_bit") {
        await loc('[data-bit-index="' + c.req.index + '"]').click();
      } else {
        const rotate = c.req.keys.find((k) => k === "rol_by" || k === "ror_by");
        if (rotate) {
          for (const d of c.req.keys[0].set_value.value.toLowerCase()) await progKey(d);
          const n = parseInt(c.req.keys[2].set_value.value, 16);
          for (let i = 0; i < n; i++) await progKey(rotate.slice(0, 3));
        } else {
          for (const k of c.req.keys) {
            if (k.set_value) {
              for (const d of k.set_value.value.toLowerCase()) await progKey(d);
            } else await progKey(k);
          }
        }
      }
      return readProg();
    });
  }
  await workspace("units");
  for (const c of cases.filter((c) => c.op === "units.convert")) {
    const r = c.req;
    await observe(
      c.id,
      c.equation,
      c.checks.value,
      async () => {
        await loc('[data-unit-cat="' + r.category + '"]').click();
        await field("#unitsFromSelect", r.from);
        await field("#unitsToSelect", r.to);
        await field("#unitsValueInput", r.value);
        await loc("#calcUnitsBtn").click();
        return clean((await read("#unitsResult .result-value")).split(/\s/)[0]);
      },
      { relative: c.rtol, absolute: c.atol },
    );
  }
  await workspace("percent");
  const forms = {
    change: ["changeOrig", "changeNew"],
    percent: ["isWhatX", "isWhatY"],
    what: ["whatX", "whatY"],
    discount: ["discountPrice", "discountPercent"],
    base: ["baseX", "baseY"],
    markup: ["markupCost", "markupPrice"],
    tax: ["taxAmount", "taxRate"],
    tip: ["tipBill", "tipPercent", "tipPeople"],
  };
  const order = {
    discount: ["finalPrice", "saved"],
    markup: ["profit", "markup", "margin"],
    tax: ["net", "tax", "total"],
    tip: ["perPerson", "totalBill", "tipAmount"],
  };
  for (const c of cases.filter((c) => c.op.startsWith("percent."))) {
    const mode = c.op.split(".")[1];
    const error = c.checks.$error;
    const fieldsInDisplayOrder =
      mode === "tax" && c.req.mode === "add" ? ["total", "tax", "net"] : order[mode] || ["value"];
    const handoff = c.id === "percent-percent-ui" || c.id === "percent-small-handoff";
    const expected = error ? "zero base" : fieldsInDisplayOrder.map((k) => c.checks[k]);
    if (handoff) expected.push(c.checks.value);
    await observe(c.id, c.equation, expected, async () => {
      let values = Object.values(c.req);
      if (c.inputFrom) {
        const prior = c.inputFrom;
        await loc('[data-pct-mode="discount"]').click();
        await field("#discountPrice", prior.req.price);
        await field("#discountPercent", prior.req.discountPercent);
        await loc("#calcDiscountBtn").click();
        const sale = numbers(await read("#discountResult .result-value"))[0];
        if (!Number.isFinite(sale)) throw Error("Discount returned no displayed selling price");
        values = Object.values({ ...c.req, [prior.target]: sale });
      }
      await loc('[data-pct-mode="' + mode + '"]').click();
      if (mode === "tax") await loc(c.req.mode === "add" ? "#taxModeAddBtn" : "#taxModeExtractBtn").click();
      for (const [i, id] of forms[mode].entries()) await field("#" + id, values[i]);
      await loc("#calc" + mode[0].toUpperCase() + mode.slice(1) + "Btn").click();
      const result = await read("#" + mode + "Result");
      if (error) return /zero|undefined/i.test(result) ? "zero base" : result;
      if (mode === "change" && /decrease/i.test(result)) return numbers(result).map((n) => -n);
      if (handoff) {
        await loc('[data-pct-source="percent"][data-pct-handoff="standard"]').click();
        const transferred = clean(await read("#stdDisplay"));
        await workspace("percent");
        return [...numbers(result), transferred];
      }
      return numbers(result);
    });
  }
  await workspace("date");
  async function dateMode(mode, inputs, submit, output) {
    await loc('[data-dct-mode="' + mode + '"]').click();
    for (const [id, v] of Object.entries(inputs)) await field("#" + id, v);
    await loc("#" + submit).click();
    return read("#" + output);
  }
  for (const c of cases.filter((c) => c.op.startsWith("date."))) {
    const r = c.req;
    await observe(c.id, c.equation, c.checks, async () => {
      if (c.op === "date.date_info") {
        const v = await dateMode("info", { infoDate: r.date }, "calcInfoBtn", "infoResult");
        return { isLeapYear: /Leap year/i.test(v), daysInYear: Number(v.match(/\/\s*(36[56])\b/)?.[1]) };
      }
      if (c.op === "date.days_between") {
        const v = await dateMode(
          "between",
          { betweenStart: r.startDate, betweenEnd: r.endDate },
          "calcBetweenBtn",
          "betweenResult",
        );
        return { totalDays: Number(v.match(/(\d+)\s+days?\b/i)?.[1]) };
      }
      if (c.op === "date.add_subtract") {
        const v = await dateMode("add", { addStart: r.date, addMonths: r.months }, "calcAddBtn", "addResult");
        return { resultDate: v.match(/\d{4}-\d{2}-\d{2}/)?.[0], monthClamped: /clamped/i.test(v) };
      }
      if (c.op === "date.age") {
        const v = await dateMode(
          "age",
          { ageBirth: r.birthDate, ageAsOf: r.asOfDate },
          "calcAgeBtn",
          "ageResult",
        );
        return {
          years: Number(v.match(/(\d+)\s+years?/i)?.[1]),
          totalDays: Number(v.replaceAll(",", "").match(/(\d{3,})\s+days?/i)?.[1]),
        };
      }
      if (c.op === "date.countdown") {
        await loc("[data-dct-mode=countdown]").click();
        await loc("#cdStartCustomBtn").click();
        for (const [id, v] of Object.entries({
          cdStartDate: r.now.date,
          cdStartTime: r.now.time,
          cdTarget: r.target.date,
          cdTime: r.target.time,
        }))
          await field("#" + id, v);
        await loc("#calcCdBtn").click();
        const [d, h, m, s] = await Promise.all(
          ["Days", "Hours", "Minutes", "Seconds"].map((k) => read("#cdSeg" + k)),
        );
        return { totalSeconds: ((Number(d) * 24 + Number(h)) * 60 + Number(m)) * 60 + Number(s) };
      }
      await loc("#settingsBtn").click();
      await loc('[data-settings-target="date"]').click();
      await loc('[data-weekend="satSun"]').click();
      await field("#holidayPresetSelect", "none");
      const holiday = r.calendar.customHolidays[0];
      await field("#customHolidayName", holiday.name);
      await field("#customHolidayDate", holiday.date);
      await loc("#addCustomHolidayBtn").click();
      await loc("#customHolidayList .custom-holiday-row").filter({ hasText: holiday.name }).waitFor();
      await loc("#closeSettingsBtn").click();
      await loc('[data-dct-mode="business"]').click();
      await loc("#bizIncludeEnd").setChecked(r.includeEndDay);
      const v = await dateMode(
        "business",
        { bizStart: r.startDate, bizEnd: r.endDate },
        "calcBizBtn",
        "bizResult",
      );
      return {
        businessDays: Number(v.match(/(\d+)\s+(?:business|working)\s+days?/i)?.[1]),
        holidayDays: Number(v.match(/(\d+)\s+holidays?/i)?.[1]),
      };
    });
  }
}

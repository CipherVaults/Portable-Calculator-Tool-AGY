export async function financialCases(cases, { page, loc, field, open, tab, observe }) {
  const financial = cases.filter((c) => c.op === "financial.calculate");
  if (!financial.length) return;
  await open("financial");
  for (const c of financial) {
    const expectError = "$error" in c.checks;
    await observe(
      c.id,
      c.equation,
      expectError ? "The rate is indeterminate." : c.checks,
      async () => {
        await tab("parameters");
        const control = (key) => '[data-finance-surface="lcd"] [data-finance-field="' + key + '"]';
        await field(control("mode"), c.req.mode);
        if (c.req.solve) await field(control("solve"), c.req.solve);
        for (const [key, value] of Object.entries(c.req)) {
          if (key !== "mode" && key !== "solve")
            await field(control(key), Array.isArray(value) ? value.join(", ") : value);
        }
        await loc('[data-finance-surface="lcd"] button[type="submit"]').click();
        if (expectError) {
          const alert = loc('[data-finance-surface="lcd"] [role="alert"]');
          await page.waitForFunction(() =>
            document.querySelector('[data-finance-surface="lcd"] [role="alert"]')?.textContent.trim(),
          );
          return alert.innerText();
        }
        await page.waitForSelector('#card-scientific[data-lcd-tab="result"]');
        const values = {};
        const host = loc("#sciLcdViewport");
        for (const path of Object.keys(c.checks)) {
          const [type, ...items] = path.split(".");
          const data = { values: "finance-result", schedule: "finance-row", coupons: "finance-coupon" }[type];
          const item = host.locator("[data-" + data + '="' + items.join(".") + '"]');
          const disclosure = item.locator("xpath=ancestor::details[1]");
          if ((await disclosure.count()) && !(await disclosure.evaluate((e) => e.open)))
            await disclosure.locator("summary").click();
          values[path] = await item.innerText();
        }
        return values;
      },
      { absolute: c.atol, relative: c.rtol },
    );
  }
  await observe(
    "financial-named-list",
    "Use worksheet cash flows in the companion and calculate on the LCD",
    ["List 26", "10"],
    async () => {
      await open("calculate");
      await tab("worksheet");
      await field("#sciExprInput", "{-100,0,121}→List 26");
      await loc('[data-key-id="exe"]').click();
      await page.waitForFunction(
        () => document.querySelector("#sciDisplay")?.textContent.trim() === "{-100, 0, 121}",
      );
      await open("financial");
      await tab("parameters");
      const control = (surface, key) =>
        '[data-finance-surface="' + surface + '"] [data-finance-field="' + key + '"]';
      await field(control("lcd", "mode"), "cash");
      await field(control("companion", "solve"), "irr");
      await field(control("companion", "flows"), "List 26");
      const mirrored = await loc(control("lcd", "flows")).inputValue();
      await loc('[data-finance-surface="lcd"] button[type="submit"]').click();
      await page.waitForSelector('#card-scientific[data-lcd-tab="result"]');
      return [mirrored, await loc('#sciLcdViewport [data-finance-result="irr"]').innerText()];
    },
    { absolute: "1e-28", relative: 0 },
  );
}

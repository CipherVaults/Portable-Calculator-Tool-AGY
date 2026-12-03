export async function financialCases(cases, {page,loc,field,open,tab,observe}) {
  const financial = cases.filter((c) => c.op === "financial.calculate");
  if (!financial.length) return;
  await open("financial");
  for (const c of financial) {
    await observe(c.id,c.equation,c.checks,async () => {
      await tab("parameters");
      const control = (key) => '[data-finance-surface="lcd"] [data-finance-field="' + key + '"]';
      await field(control("mode"),c.req.mode);
      if (c.req.solve) await field(control("solve"),c.req.solve);
      for (const [key,value] of Object.entries(c.req)) {
        if (key !== "mode" && key !== "solve") await field(control(key),Array.isArray(value) ? value.join(", ") : value);
      }
      await loc('[data-finance-surface="lcd"] button[type="submit"]').click();
      await page.waitForSelector('#card-scientific[data-lcd-tab="result"]');
      const values = {};
      const host = loc("#sciLcdViewport");
      for (const path of Object.keys(c.checks)) {
        const [type,...items] = path.split(".");
        const data = {values:"finance-result",schedule:"finance-row",coupons:"finance-coupon"}[type];
        const item = host.locator("[data-" + data + '="' + items.join(".") + '"]');
        const disclosure = item.locator("xpath=ancestor::details[1]");
        if (await disclosure.count() && !await disclosure.evaluate((e) => e.open)) await disclosure.locator("summary").click();
        values[path] = await item.innerText();
      }
      return values;
    }, {absolute:c.atol,relative:c.rtol});
  }
}

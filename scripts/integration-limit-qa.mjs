import assert from "node:assert/strict";
import { I18N_CATALOGS } from "../web/src/i18n-catalogs.js";
import { formatLocaleScalarInput } from "../web/src/locale-number.js";

// Mirror the two functions in scientific_contracts.rs. The cubic crosses zero
// after its shift. The second base only touches 1, so its peak can be missed.
export async function verifyIntegrationLimits(browser, server, locales = ["en", "ar", "ja"]) {
  for (const lang of locales) {
    const mobile = lang !== "en";
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
      isMobile: mobile, hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const key = id => page.locator('[data-key-id="' + id + '"]').click();
    const open = async app => {
      await key("home");
      await page.locator('#sciHomeGrid [data-app="' + app + '"]').click();
    };
    const label = id => I18N_CATALOGS[lang]["sci." + id];
    const field = id => page.locator("#sci-calculus-" + id);
    const answer = page.locator(".lcd-content .area-result");
    const details = page.locator(".lcd-content .area-details");
    const revise = page.locator("[data-area-review=breakpoints]");
    const formula = "(3*x^2+1)/2*exp(-(((x^3+x)/2-0.12345)/0.00001)^2)";
    const hidden = "(1+x^4-0.6*x^2+0.09)^(-1e14*(1+x))";
    const check = async (status, kind, note) => {
      await key("exe");
      await answer.waitFor();
      const text = await answer.innerText();
      assert.equal(await answer.getAttribute("data-area-status"), status, lang + " " + text);
      assert(text.includes(label(kind)), lang + " " + text);
      if (note) assert(text.includes(label(note)), lang + " " + text);
      assert.equal(await revise.count(), ["areaSplit", "areaLimit"].includes(note) ? 1 : 0);
      assert.equal(await answer.locator(".area-warning").count(), note ? 1 : 0);
      assert.equal(await answer.locator("bdi").count(), status === "unresolved_narrow_feature" ? 0 : 1);
      if (!mobile) {
        const mirrored = page.locator("#sciWbSolverPane .area-companion");
        await mirrored.waitFor();
        assert.equal(await mirrored.locator(".area-result").textContent(), await answer.textContent());
        assert.equal(await mirrored.locator("dd").count(), 4);
      }
      await details.locator("summary").click();
      assert.equal(await details.locator("dd").count(), 4);
      const meta = await details.innerText();
      for (const key of ["areaDetails", "areaError", "areaWork"]) assert(meta.includes(label(key)), meta);
      assert(!/unknown|undefined|adaptive_|budget_exhausted|unresolved_/.test(meta));
      return text;
    };
    try {
      await page.goto(server.url + "/?view=scientific&scale=" + (mobile ? "150" : "100") + "&lang=" + lang);
      await page.waitForSelector("html[data-engine-ready=true]");
      await open("calculate");
      await key("tools");
      await page.locator("#sciLcdMenu").getByRole("button", { name: label("calculus"), exact: true }).click();
      await field("action").selectOption("integral");
      await field("expression").fill(formula);
      await field("a").fill("0");
      await field("b").fill("1");
      // The engine now locates the peak. Check the known Gaussian area
      // both without a hint and with the original split point.
      const gaussianArea = /1[.,]77245|0[.,]0000177245/;
      assert.match(await check("converged", "goalMet"), gaussianArea);
      await key("prev");
      await field("breakpoints").fill(formatLocaleScalarInput("0.23407480414425896", lang));
      assert.match(await check("converged", "goalMet"), gaussianArea);
      await key("prev");
      await field("breakpoints").fill("");
      await field("expression").fill(hidden);
      await check("unresolved_narrow_feature", "areaUnknown", "areaSplit");
      await revise.click();
      assert(await field("breakpoints").evaluate(el => document.activeElement === el));
      assert.equal(await field("expression").inputValue(), hidden);
      // The base reaches 1 at sqrt(0.3). Supplying this point locates the
      // feature, but cancellation still limits the accuracy of the area.
      await field("breakpoints").fill(formatLocaleScalarInput("0.5477225575051661", lang));
      await check("rounding_limited", "areaEstimate", "areaRounding");
      await key("prev");
      await field("breakpoints").fill("");
      await field("expression").fill("x+1e-20/(exp(x)-2)^2");
      await check("unresolved_narrow_feature", "areaUnknown", "areaPole");
      await key("prev");
      await field("expression").fill("abs(sin(123456*x))");
      await field("breakpoints").fill("");
      await field("tolerance").fill("1e-16");
      await check("budget_exhausted", "areaEstimate", "areaLimit");
      // Rounding is no narrow peak: the value stays, and breakpoints are not offered.
      await key("prev");
      await field("expression").fill("x^3");
      await field("a").fill("-100");
      await field("b").fill("100");
      await field("tolerance").fill("");
      const rounded = await check("rounding_limited", "areaEstimate", "areaRounding");
      assert(!rounded.includes(label("areaSplit")), rounded);
      // A rejected finite endpoint can be reviewed without retyping
      // values. Changing methods is explicit and never submits the form.
      await key("prev");
      const prompt = page.locator("#sci-calculus-error");
      const review = page.locator("[data-area-open]");
      const sample = {
        expression: "1/sqrt(4*x-1)",
        a: formatLocaleScalarInput("0.25", lang),
        b: formatLocaleScalarInput("1.25", lang),
        tolerance: formatLocaleScalarInput("0.0000000001", lang),
      };
      async function expectIssue(id) {
        await key("exe");
        await prompt.getByText(label(id), { exact: true }).waitFor();
        assert.equal(await answer.count(), 0, lang + " " + id);
        assert.equal(await prompt.evaluate(node => getComputedStyle(node).direction), lang === "ar" ? "rtl" : "ltr");
      }
      // Restore [0, 1] after the rounding check. On [-100, 100] the
      // singularity is inside the interval, not at the endpoint under test.
      await field("expression").fill("1/x");
      await field("a").fill("0");
      await field("b").fill("1");
      await field("tolerance").fill("");
      await expectIssue("areaPole");
      assert.equal(await review.count(), 0);
      for (const [name, value] of Object.entries(sample)) await field(name).fill(value);
      await field("breakpoints").fill(formatLocaleScalarInput("0.5", lang));
      await expectIssue("areaDomain");
      assert.equal(await review.count(), 0);
      await field("breakpoints").fill("");
      await expectIssue("areaEndpoint");
      assert.equal(await review.textContent(), label("areaOpen"));
      assert.equal(await field("action").inputValue(), "integral");
      assert.equal(await review.getAttribute("aria-describedby"), "sci-calculus-error");
      await field("a").fill(formatLocaleScalarInput("0.5", lang));
      assert.equal(await review.count(), 0);
      assert.equal(await prompt.textContent(), "");
      await field("a").fill(sample.a);
      await expectIssue("areaEndpoint");
      if (mobile) await review.tap();
      else await review.press("Enter");
      assert.equal(await field("action").inputValue(), "improperIntegral");
      assert(await field("action").evaluate(node => node === document.activeElement));
      assert.equal(await review.count(), 0);
      assert.equal(await prompt.textContent(), "");
      assert.equal(await answer.count(), 0);
      for (const [name, value] of Object.entries(sample))
        assert.equal(await field(name).inputValue(), value, lang + " " + name);
      const openArea = await check("converged", "goalMet");
      assert.match(openArea, /\b1(?:[.,]0+)?\b/);
      assert((await details.innerText()).includes("Tanh–sinh"));
      await key("prev");
      await field("action").selectOption("integral");
      assert.equal(await field("expression").inputValue(), sample.expression);
      assert.equal(await field("a").inputValue(), sample.a);

      // Replay the printed example, including its sign and divergent counterexample.
      await field("expression").fill("1/sqrt(x)");
      await field("tolerance").fill("");
      for (const [a, b, expected] of [["0", "1", 2], ["1", "0", -2]]) {
        await field("action").selectOption("integral");
        await field("a").fill(a);
        await field("b").fill(b);
        await expectIssue("areaEndpoint");
        await review.click();
        assert.equal(await field("expression").inputValue(), "1/sqrt(x)");
        await check("converged", "goalMet");
        const numeric = (await answer.locator("bdi").first().textContent()).replace("−", "-").replace(",", ".");
        assert(Math.abs(Number(numeric) - expected) < 1e-10, lang + " " + numeric);
        await key("prev");
      }
      await field("expression").fill("1/x");
      await field("a").fill("0");
      await field("b").fill("1");
      await expectIssue("areaPole");
      assert.equal(await review.count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

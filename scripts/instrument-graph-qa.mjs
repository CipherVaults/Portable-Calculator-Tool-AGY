/* Exercise the physical deck and both views of the same Rust-backed graph document. */
export async function verifyInstrumentGraph(page) {
  const click = (selector) =>
    page.evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const key = (id) => click('[data-key-id="' + id + '"]');
  const menu = (name) =>
    page.evaluate(
      "Array.from(document.querySelectorAll('#sciLcdMenu button')).find(b=>b.textContent.replace('›','').trim()===" +
        JSON.stringify(name) +
        ").click()",
    );
  const field = async (id, value) =>
    page.evaluate(`(() => {
    const input=document.querySelector('[data-graph-field='+${JSON.stringify(id)}+']');
    input.value=${JSON.stringify(String(value))};input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const tab = (id) =>
    page.waitFor("document.querySelector('#card-scientific').dataset.lcdTab===" + JSON.stringify(id));
  const showTab = async (id) => {
    for (let i = 0; i < 4; i++) {
      if ((await page.evaluate("document.querySelector('#card-scientific').dataset.lcdTab")) == id)
        return;
      await key("next");
    }
    await tab(id);
  };
  const home = async (id) => {
    await key("home");
    await click('#sciHomeGrid [data-app="' + id + '"]');
  };
  const solve = async (name, values) => {
    await key("tools");
    await menu("G-Solv");
    await menu(name);
    for (const [id, value] of Object.entries(values)) await field(id, value);
    await key("exe");
    await tab("graph");
  };
  const draw = async () => {
    await key("exe");
    await page.waitFor("!!document.querySelector('.ig-window[data-review]')");
    await key("exe");
    await tab("graph");
  };
  const readout = "document.querySelector('.lcd-content .ig-readout')?.textContent";
  await click("#tabScientificBtn");
  await click('[data-wb-choice="graph"]');
  await home("graph");
  await showTab("functions");
  await field("y0", "x^3-x");
  await field("y1", "x/5-0.5");
  await draw();
  await key("tools");
  await menu("View window");
  for (const [k, v] of Object.entries({ xMin: -2.8, xMax: 2.8, yMin: -1.2, yMax: 1.2 }))
    await field(k, v);
  await key("exe");
  await key("tools");
  await menu("Table of Values");
  await field("start", -1);
  await field("step", 0.5);
  await field("count", 5);
  await key("exe");
  await page.waitFor("!!document.querySelector('.lcd-content tr[data-row=\"1\"]')");
  await click('.lcd-content tr[data-row="1"]');
  await showTab("graph");
  await solve("Integral", { a: -1, b: 0 });
  await page.waitFor(
    "document.querySelector('.ig-companion canvas')?.width>100 && document.querySelector('.lcd-content canvas')?.width>100",
  );
  await page.waitFor("document.querySelector('.ig-analysis output')?.textContent==='∫ = 0.25'");
  await key("tools");
  await menu("G-Solv");
  await key("back");
  await page.waitFor(
    "Array.from(document.querySelectorAll('#sciLcdMenu button')).some(b=>b.textContent.includes('G-Solv'))",
  );
  await key("back");
  await page.waitFor("!document.querySelector('#sciLcdMenu')");
  await key("next");
  await tab("table");
  await page.waitFor(
    "document.querySelectorAll('.lcd-content tbody tr').length===5 && document.querySelector('.lcd-content .ig-picked td:nth-child(2)').textContent==='0.375'",
  );
  await click('.lcd-content tr[data-row="4"]');
  await page.waitFor("document.querySelector('.ig-companion .ig-picked td')?.textContent==='1'");
  await click('.ig-companion tr[data-row="0"]');
  await page.waitFor("document.querySelector('.lcd-content .ig-picked td')?.textContent==='-1'");
  await key("prev");
  await tab("graph");
  await solve("Integral", { a: 0, b: -1 });
  await page.waitFor(
    readout +
      "==='∫ = -0.25' && document.querySelector('.ig-analysis output')?.textContent==='∫ = -0.25'",
  );

  await key("prev");
  await tab("functions");
  await field("y0", "x^2");
  await field("y1", "2*x+3");
  await key("catalog");
  await key("back");
  await page.waitFor("document.querySelector('[data-graph-field=y0]')?.value==='x^2'");
  await draw();
  await key("tools");
  await menu("View window");
  await field("xMin", -6);
  await field("xMax", 6);
  await key("exe");
  await solve("Intersect", {});
  await page.waitFor(readout + "?.includes('(-1, 1)')");
  await key("right");
  await page.waitFor(readout + "?.includes('(3, 9)')");
  await solve("Y-Cal", { input: 3 });
  await page.waitFor(readout + "?.includes('(3, 9)')");
  await solve("X-Cal", { input: 4 });
  await page.waitFor(readout + "?.includes('(-2, 4)')");
  await key("right");
  await page.waitFor(readout + "?.includes('(2, 4)')");
  await solve("Minimum", {});
  await page.waitFor(`(() => {
    const line=${readout}||'';
    const values=line.slice(line.indexOf('(')+1,-1).split(',').map(Number);
    return line.startsWith('Minimum') && values.length===2 && values.every(x=>Math.abs(x)<1e-7);
  })()`);
  await solve("Integral", { a: 0, b: 2 });
  await page.waitFor(readout + "?.startsWith('∫ = 2.666667')");
  await key("tools");
  await menu("Table of Values");
  await field("start", 4);
  await field("step", -2);
  await field("count", 4);
  await key("exe");
  await page.waitFor(
    "document.querySelectorAll('.lcd-content tbody tr').length===4 && document.querySelector('.lcd-content tbody tr:last-child td').textContent==='-2'",
  );
  await key("tools");
  await menu("Table of Values");
  await field("step", 0);
  await key("exe");
  await page.waitFor("!!document.querySelector('.lcd-content .ig-error')");
  await key("tools");
  await menu("Table of Values");
  await field("step", -2);
  await key("exe");
  await page.waitFor("document.querySelectorAll('.lcd-content tbody tr').length===4");
  await key("tools");
  await menu("Save Plot");
  const saved =
    "[...document.querySelectorAll('#historyList [data-entry-id]')].find(r=>r.querySelector('.history-result')?.textContent==='Table · 4')";
  await page.waitFor(saved + "!==undefined");
  const savedId = await page.evaluate(saved + ".dataset.entryId");

  await home("projected");
  await showTab("functions");
  await field("plotType", "parametric");
  await field("x0", "cos(t)");
  await field("y0", "sin(t)");
  await key("exe");
  await key("tools");
  await menu("Table of Values");
  await field("start", 0);
  await field("step", 0.25);
  await field("count", 3);
  await key("exe");
  await page.waitFor(
    "document.querySelector('.lcd-content tbody tr')?.textContent==='010' && document.querySelectorAll('.lcd-content tbody tr').length===3",
  );
  await key("next");
  await tab("functions");
  await field("plotType", "polar");
  await field("y0", "2");
  await key("exe");
  await key("next");
  await tab("table");
  await page.waitFor("document.querySelector('.lcd-content tbody tr')?.textContent==='020'");
  await key("tools");
  await menu("Save Plot");
  const savedProjected =
    "[...document.querySelectorAll('#historyList [data-entry-id]')].find(r=>r.querySelector('.history-result')?.textContent==='Table · 3')";
  await page.waitFor(savedProjected + "!==undefined");
  const projectedId = await page.evaluate(savedProjected + ".dataset.entryId");
  await click('[data-entry-id="' + savedId + '"] [title="Edit & re-run"]');
  await page.waitFor(
    "document.querySelector('#card-scientific').dataset.lcdApp==='graph' && document.querySelector('.ig-companion tbody tr:last-child td')?.textContent==='-2'",
  );
  await click('[data-entry-id="' + projectedId + '"] [title="Edit & re-run"]');
  await page.waitFor(
    "document.querySelector('#card-scientific').dataset.lcdApp==='projected' && document.querySelector('.lcd-content tbody tr')?.textContent==='020'",
  );
  await home("dynamic");
  await showTab("parameters");
  await field("start", -1);
  await field("end", 1);
  await field("step", 1);
  await key("exe");
  await showTab("functions");
  await field("y0", "A*x^2");
  await key("exe");
  await page.waitFor(readout + "==='A = -1'");
  await key("right");
  await page.waitFor(readout + "==='A = 0'");
  await home("conic");
  await showTab("parameters");
  for (const [i, k] of Array.from("ABCDEF").entries()) await field(k, [4, 0, 9, 0, 0, -36][i]);
  await key("exe");
  await key("next");
  await tab("features");
  await page.waitFor(
    "document.querySelector('.lcd-content .ig-features')?.textContent.includes('0.745356')",
  );
  await home("graph");
  // Restore the illustrated session for subsequent smoke journeys and capture callers.
  await click('[data-wb-choice="graph"]');
  await key("prev");
  await field("y0", "x^3-x");
  await field("y1", "x/5-0.5");
  await draw();
  await key("tools");
  await menu("View window");
  await field("xMin", -2.8);
  await field("xMax", 2.8);
  await key("exe");
  await key("tools");
  await menu("Table of Values");
  await field("start", -1);
  await field("step", 0.5);
  await field("count", 5);
  await key("exe");
  // The previous table is discarded on a range change. Wait for the
  // restored example's computed point before selecting it.
  await page.waitFor('document.querySelector(\'.lcd-content tr[data-row="1"] td:nth-child(2)\')?.textContent==="0.375"');
  await click('.lcd-content tr[data-row="1"]');
  await key("prev");
  await solve("Integral", { a: -1, b: 0 });
  await page.waitFor(readout + "==='∫ = 0.25'");
}

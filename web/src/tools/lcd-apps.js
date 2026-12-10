import { el, downloadTextFile } from "../dom.js";
import { worksheetCsvCells, worksheetCsvText, worksheetRangePoints, worksheetPlot } from "./worksheet-graphs.js";
import { engineCall } from "../engine.js";
import { t, normalizeAsciiDigits, localizeDigits, getCurrentLocale } from "../i18n.js";
import { parseLocalizedFiniteNumber } from "../locale-number.js";

function lcdField(parent, caption, value, options) {
  const control = options
    ? el("select")
    : el("input", {
        type: "text",
        attrs: { maxlength: 4096, dir: "ltr", autocomplete: "off", spellcheck: "false" },
      });
  if (options) for (const [id, text] of options) control.append(el("option", { value: id, text }));
  control.value = value;
  parent.append(el("label", { className: "lcd-field" }, [el("span", { text: caption }), control]));
  return control;
}

function lcdGrid(headers, rows, select) {
  const table = el("table", { className: "lcd-data", attrs: { dir: "ltr" } });
  const tr = el("tr");
  headers.forEach((text) => tr.append(el("th", { text })));
  table.append(el("thead", {}, [tr]));
  const body = el("tbody");
  for (const row of rows) {
    const record = el("tr");
    for (const [i, value] of row.entries()) {
      const cell = el("td", { text: localizeDigits(String(value ?? "")) });
      if (select && i) select(cell, body.children.length, i - 1);
      record.append(cell);
    }
    body.append(record);
  }
  table.append(body);
  return table;
}

export function createLcdApp(id, { angle, changeTab, record, publishVariable }) {
  const inputs = el("form", { className: "lcd-form" });
  const output = el("div", { className: "lcd-output", attrs: { "aria-live": "polite" } });
  const error = el("div", { className: "lcd-error", attrs: { role: "alert" } });
  const submit = el("button", { type: "submit", text: t("action.calculate") });
  const fields = new Map();
  let revision = 0,
    sheetCells = [],
    selected = "C3",
    generation = 0;
  const sources = new Map([
    ["A1", "2"],
    ["B1", "6"],
    ["C1", "=A1*B1"],
    ["A2", "3"],
    ["B2", "5"],
    ["C2", "=A2*B2"],
    ["A3", "4"],
    ["B3", "3"],
    ["C3", "=A3*B3"],
  ]);
  let values = new Map(),
    sheetDraft = null, sequenceRows = [], grabbing = false;
  let companion=null,activePlot=null,lcdHost=null;
  function syncCompanion() {
    if (!companion?.isConnected || lcdHost?.closest("#card-scientific")?.dataset.lcdApp!==id) return;
    const title=t(id==="sheet"?"lcd.sheet":"lcd.recursion");
    const children=[el("h2",{text:title})];
    if (activePlot) children.push(worksheetPlot(activePlot.series,activePlot.title));
    const data=output.querySelector("table")?.cloneNode(true);
    if(data){
      for(const cell of data.querySelectorAll("[data-address]")){
        const addr=cell.dataset.address;delete cell.dataset.address;
        cell.addEventListener("click",()=>{sheetSelect(addr);changeTab("formula");});
      }
      children.push(data);
    }
    companion.replaceChildren(...children);
  }
  function plot(host,series,title){
    activePlot={series,title};host.replaceChildren(worksheetPlot(series,title));syncCompanion();
  }

  function add(key, label, value, options) {
    const control = lcdField(inputs, label, value, options);
    control.dataset.field = key;
    fields.set(key, control);
    return control;
  }
  function value(key) {
    return normalizeAsciiDigits(fields.get(key).value.trim());
  }
  function number(key) {
    const parsed = parseLocalizedFiniteNumber(fields.get(key).value, getCurrentLocale());
    if (!parsed.ok || parsed.empty) throw Error(t(parsed.messageKey || "error.invalidNumber"));
    return parsed.number;
  }
  function list(key) {
    return value(key)
      .split(/[\s,;،]+/)
      .filter(Boolean);
  }
  const sheetAddress = /^[A-Z][1-9]\d{0,2}$/;
  function sheetSelect(address) {
    if (!sheetAddress.test(address)) return;
    selected = address;
    fields.get("address").value = address;
    fields.get("source").value = sources.get(address) || "";
    output
      .querySelectorAll("[data-address]")
      .forEach((cell) => cell.setAttribute("aria-selected", String(cell.dataset.address === address)));
  }
  function drawSheet() {
    // Keep the initial four-column grid compact. Address entry can commit a cell
    // anywhere in A1:Z999; keep that cell visible after recalculating.
    const colCount = Math.max(4, ...[selected, ...values.keys()].map(a => a.charCodeAt(0) - 64));
    const cols = Array.from({ length: Math.min(colCount, 26) }, (_, i) => String.fromCharCode(65 + i));
    const firstRow = Math.floor((Number(selected.slice(1)) - 1) / 10) * 10 + 1;
    const rows = Array.from({ length: 10 }, (_, r) => [
      r + firstRow,
      ...cols.map((c) => values.get(c + (r + firstRow)) ?? ""),
    ]).filter(row => row[0] <= 999);
    const grid = lcdGrid(["", ...cols], rows, (cell, r, c) => {
      const addr = cols[c] + (r + firstRow);
      cell.dataset.address = addr;
      cell.tabIndex = -1;
      cell.setAttribute("aria-selected", String(addr === selected));
      cell.addEventListener("click", (event) => {
        if(event.shiftKey) {
          fields.get("chartRange").value=selected+":"+addr;
          changeTab("chart");return;
        }
        if (grabbing) {
          const source = fields.get("source");
          source.setRangeText(addr, source.selectionStart, source.selectionEnd, "end");
          grabbing = false;
          changeTab("formula");
          source.focus();
          return;
        }
        sheetSelect(addr);
        changeTab("formula");
      });
    });
    output.replaceChildren(grid);
  }
  function drawResult(data) {
    if (id === "sheet") {
      sheetCells = data.cells;
      for (const cell of sheetCells) {
        if (!cell.source) sources.delete(cell.address);
        else sources.set(cell.address, cell.source);
      }
      values = new Map(
        sheetCells.map((c) => [c.address, c.error ? "#" + (c.error.code || c.error) : c.value]),
      );
      drawSheet();
    } else if (id === "recursion") {
      sequenceRows = data.rows;
      const names=Object.keys(sequenceRows[0]?.values||{});
      const matrix=sequenceRows.map(r=>[r.n,...names.map(n=>r.values[n]),...names.map(n=>r.sums?.[n])]);
      publishVariable?.("RResult",matrix);
      output.replaceChildren(lcdGrid(["n",...names.map(n=>n+"ₙ"),...names.map(n=>"Σ"+n+"ₖ")],matrix));
    } else if (id === "inequality") {
      const intervals = data.intervals.map(
        (i) => (i.loClosed ? "[" : "(") + (i.lo ?? "−∞") + ", " + (i.hi ?? "+∞") + (i.hiClosed ? "]" : ")"),
      );
      for (const p of data.points || []) intervals.push("{" + p + "}");
      output.textContent = intervals.join(" ∪ ") || "∅";
    } else if (id === "base") {
      const r = data.readouts;
      output.replaceChildren(
        lcdGrid(
          ["", ""],
          [
            ["DEC", r.decUnsigned],
            ["HEX", r.hexRaw],
            ["BIN", r.bin],
            ["OCT", r.oct],
          ],
        ),
      );
    }
  }
  function request(fill, readSheet = false) {
    if (id === "sheet") {
      const address = value("address").toUpperCase();
      sheetDraft = readSheet || fill ? null : { address, sourceOrNull: value("source") || null };
      return [
        "calc.sheet.recalculate",
        {
          version: 1,
          revision: ++revision,
          angleUnit: angle(),
          cells: [...sources].map(([address, source]) => ({ address, source })),
          edits: sheetDraft ? [sheetDraft] : [],
          ...(fill ? { fill } : {}),
        },
      ];
    }
    if (id === "recursion") {
      const seeds = list("seeds");
      return [
        "calc.recurrence.table",
        {
          rules: [
            { id: "a", order: seeds.length, rhs: value("rhs"), seeds },
            ...(value("rhsB") ? [{ id:"b", order:list("seedsB").length, rhs:value("rhsB"), seeds:list("seedsB") }] : [])
          ],
          initialIndex: number("initial"),
          start: number("start"),
          count: number("count"),
          step: number("step"),
          withCumulative: true,
          angleUnit: angle(),
        },
      ];
    }
    if (id === "inequality") {
      const bounded = value("model") === "expression";
      const args = bounded
        ? { expression: value("expression"), xMin: number("lo"), xMax: number("hi"), angleUnit: angle() }
        : { coefficients: list("coefficients") };
      return ["calc.inequality.solve", { ...args, relation: value("relation") }];
    }
    const width = value("width"),
      radix = value("radix");
    const keys = [
      { set_width: { width } },
      { set_radix: { radix } },
      { set_value: { value: value("a"), radix } },
    ];
    const op = value("op");
    if (op === "not") keys.push("not");
    else if (op !== "convert") keys.push(op, ...Array.from(value("b").toLowerCase()), "equals");
    return ["prog.eval", { keys }];
  }
  async function calculate(save = true, show = save, fill = null, readSheet = false) {
    const ticket = ++generation;
    try {
      const [op, req] = request(fill, readSheet);
      const result = await engineCall(op, req);
      if (ticket !== generation) return;
      if (result.ok !== "true") throw Error(result.error?.message || t("sci.invalid"));
      error.textContent = "";
      if (id === "sheet" && sheetDraft) {
        if (sheetDraft.sourceOrNull === null) sources.delete(sheetDraft.address);
        selected = sheetDraft.address;
      }
      drawResult(result.result);
      syncCompanion();
      if (show) changeTab(id === "sheet" ? "cells" : id === "recursion" ? "table" : "result");
      if (save) {
        record?.(id, capture(), output.innerText.slice(0, 512));
      }
    } catch (e) {
      if (ticket === generation) error.textContent = e.message;
      return false;
    }
    return true;
  }
  function capture() {
    const data = { fields: Object.fromEntries([...fields].map(([k, f]) => [k, f.value])) };
    if (id === "sheet") data.cells = [...sources].map(([address, source]) => ({ address, source }));
    return data;
  }
  if (id === "sheet") {
    add("address", t("lcd.cell"), selected);
    add("source", t("lcd.formula"), sources.get(selected));
    const grab = el("button",{type:"button",text:t("bundle.grab")});
    grab.addEventListener("click",()=>{grabbing=true;changeTab("cells");});
    inputs.append(grab);
    const csvFile=el("input",{type:"file",attrs:{accept:".csv,text/csv","aria-label":t("bundle.importCsv")}});
    csvFile.addEventListener("change",async()=>{
      const file=csvFile.files[0]; if(!file)return;
      const token=++generation;
      try{
        if(file.size>1024*1024)throw Error(t("sci.invalid"));
        const cells=worksheetCsvCells(await file.text());
        const response=await engineCall("calc.sheet.recalculate",{version:1,revision:revision+1,angleUnit:angle(),cells});
        if(token!==generation)return;
        if(response.ok!=="true")throw Error(response.error?.message||t("sci.invalid"));
        sources.clear();revision++; selected="A1";drawResult(response.result);sheetSelect("A1");error.textContent="";
        changeTab("cells");
      }catch(e){if(token===generation)error.textContent=e.message;}finally{csvFile.value="";}
    });
    const csvExport=el("button",{type:"button",text:t("action.exportCsv")});
    csvExport.addEventListener("click",()=>downloadTextFile("worksheet.csv",worksheetCsvText(sheetCells),"text/csv;charset=utf-8"));
    inputs.append(el("label",{className:"lcd-field"},[el("span",{text:t("bundle.importCsv")}),csvFile]),csvExport);
    add("chartRange",t("bundle.chartRange"),"A1:B3");
    const fillGroup = el("details", {}, [el("summary", { text: t("lcd.fill") })]);
    inputs.append(fillGroup);
    const range = lcdField(fillGroup, "A1:D10", "C1:C10");
    const fillBtn = el("button", { type: "button", text: t("lcd.fill") });
    fillGroup.append(fillBtn);
    fillBtn.addEventListener("click", () => {
      const [topLeft, bottomRight] = range.value.toUpperCase().trim().split(":");
      calculate(true, true, {
        from: value("address").toUpperCase(),
        topLeft,
        bottomRight: bottomRight || topLeft,
      });
    });
    fields.get("address").addEventListener("change", () => sheetSelect(value("address").toUpperCase()));
  } else if (id === "recursion") {
    add("rhs", "aₙ₊ₛ =", "a(n+1)+a(n)");
    add("seeds", t("lcd.seeds"), "0,1");
    add("rhsB", "bₙ₊ₛ =", "");
    add("seedsB", "b₀, b₁", "1");
    add("initial", "n₀", "0");
    add("start", "n", "0");
    add("count", "N", "6");
    add("step", "Δn", "1");
  } else if (id === "inequality") {
    const model = add("model", t("sci.operation"), "polynomial", [
      ["polynomial", "p(x)"],
      ["expression", "f(x), x ∈ [a, b]"],
    ]);
    add("coefficients", t("lcd.coefficients"), "1,0,-1");
    add("expression", "f(x)", "sin(x)");
    add("lo", "a", "-4");
    add("hi", "b", "4");
    const update = () => {
      for (const k of ["expression", "lo", "hi"])
        fields.get(k).parentElement.hidden = model.value !== "expression";
      fields.get("coefficients").parentElement.hidden = model.value === "expression";
    };
    model.addEventListener("change", update);
    update();
    add("relation", "p(x) ⋚ 0", "le", [
      ["lt", "<"],
      ["le", "≤"],
      ["gt", ">"],
      ["ge", "≥"],
    ]);
  } else {
    add("a", "A", "42");
    add(
      "radix",
      t("lcd.base"),
      "dec",
      ["dec", "hex", "bin", "oct"].map((k) => [k, k.toUpperCase()]),
    );
    add("width", t("sci.dimensions"), "word", [
      ["byte", "8"],
      ["word", "16"],
      ["dword", "32"],
      ["qword", "64"],
    ]);
    add(
      "op",
      t("sci.operation"),
      "convert",
      ["convert", "and", "or", "xor", "not", "lsh", "rsh"].map((k) => [
        k,
        k === "convert" ? t("lcd.convert") : k.toUpperCase(),
      ]),
    );
    add("b", "B", "1");
  }
  inputs.append(submit, error);
  inputs.addEventListener("submit", (e) => {
    e.preventDefault();
    calculate();
  });
  inputs.addEventListener("input", () => {
    generation++;
    error.textContent = "";
  });
  if (id === "sheet") calculate(false, false, null, true);
  return {
    renderCompanion(host) {companion=host;syncCompanion();},
    render(host, tab) {
      lcdHost=host;activePlot=null;
      if (id === "sheet" && tab === "chart") {
        try {plot(host,[worksheetRangePoints(sheetCells,value("chartRange"))],value("chartRange"));}
        catch(e){host.replaceChildren(el("output",{text:e.message}));}
        return;
      }
      if (id === "recursion" && ["phase","web"].includes(tab)) {
        const container=el("div",{className:"lcd-output"});host.replaceChildren(container);
        const draw = async()=>{
          if (!await calculate(false,false)) throw Error(error.textContent);
          if (!container.isConnected) return;
          if (tab==="phase") {
            const points=sequenceRows.map(r=>[Number(r.values.a),Number(r.values.b)]);
            if (!points.every(p=>p.every(Number.isFinite))) throw Error(t("bundle.twoRules"));
            plot(container,[points],"aₙ, bₙ");return;
          }
          if (list("seeds").length!==1 || number("step")!==1) throw Error(t("bundle.webRule"));
          const sequence=sequenceRows.map(r=>Number(r.values.a));
          if (sequence.length<2 || !sequence.every(Number.isFinite)) throw Error(t("sci.invalid"));
          const staircase=[[sequence[0],0]];
          for(let i=1;i<sequence.length;i++)staircase.push([sequence[i-1],sequence[i]],[sequence[i],sequence[i]]);
          const lo=Math.min(...sequence),hi=Math.max(...sequence),pad=Math.max((hi-lo)/12,0.05);
          const expression=value("rhs").replace(/\ba\s*\(\s*n\s*\)/gi,"(x)");
          const curve=await engineCall("graph.sample",{functions:[{id:"a",expression}],angleUnit:angle(),xMin:lo-pad,xMax:hi+pad,yMin:lo-pad,yMax:hi+pad,pixelWidth:256});
          if(!container.isConnected)return;
          if(curve.ok!=="true" || curve.result.curves[0].error)throw Error(t("bundle.webRule"));
          const paths=curve.result.curves[0].segments;
          plot(container,[[[lo-pad,lo-pad],[hi+pad,hi+pad]],staircase,...paths],"aₙ, aₙ₊₁");
        };
        draw().catch(e=>{container.textContent=e.message;});
        return;
      }
      host.replaceChildren(["result", "table", "cells"].includes(tab) ? output : inputs);
    },
    calculate,
    async storeTable(address, rows) {
      if (id !== "sheet" || !sheetAddress.test(address) || !rows.length || !rows[0].length) return false;
      const column = address.charCodeAt(0), row = Number(address.slice(1));
      if (column + rows[0].length > 91 || row + rows.length > 1000) return false;
      const next = new Map(sources);
      for (const [r, cells] of rows.entries()) {
        if (cells.length !== rows[0].length || !cells.every(Number.isFinite)) return false;
        cells.forEach((v, c) => next.set(String.fromCharCode(column + c) + (row + r), String(v)));
      }
      if (next.size > 2048) return false;
      const ticket = ++generation;
      const result = await engineCall("calc.sheet.recalculate", {
        version: 1, revision: revision + 1, angleUnit: angle(),
        cells: Array.from(next, ([key, source]) => ({ address: key, source })),
      });
      if (ticket !== generation || result.ok !== "true") return false;
      revision++;
      selected = address;
      drawResult(result.result);
      sheetSelect(address);
      syncCompanion();
      return true;
    },
    async storeCell(address,valueToStore) {
      if(id!=="sheet" || !sheetAddress.test(address)) return false;
      fields.get("address").value=address;
      fields.get("source").value=String(valueToStore);
      return calculate(false,false);
    },
    move(key) {
      if (id !== "sheet" || !output.isConnected) return false;
      const c = Math.max(0, Math.min(25, selected.charCodeAt(0) - 65 + ({ left: -1, right: 1 }[key] || 0)));
      const r = Math.max(1, Math.min(999, Number(selected.slice(1)) + ({ up: -1, down: 1 }[key] || 0)));
      sheetSelect(String.fromCharCode(65 + c) + r);
      if (!output.querySelector('[aria-selected="true"]')) drawSheet();
      output.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
      return true;
    },
    capture,
    restore(data, commit = true) {
      if (id === "sheet" && Array.isArray(data.cells)) {
        sources.clear();
        for (const cell of data.cells)
          if (cell && typeof cell.address === "string" && typeof cell.source === "string")
            sources.set(cell.address, cell.source);
      }
      for (const [key, v] of Object.entries(data.fields || {}))
        if (fields.has(key) && typeof v === "string") fields.get(key).value = v;
      if (id === "inequality") fields.get("model").dispatchEvent(new Event("change"));
      if (id === "sheet" && sheetAddress.test(value("address").toUpperCase())) {
        selected = value("address").toUpperCase();
      }
      return id === "sheet"
        ? calculate(false, false, null, true)
        : commit
          ? calculate(false)
          : Promise.resolve();
    },
  };
}

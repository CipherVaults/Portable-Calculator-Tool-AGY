import { el } from "../dom.js";
import { t, normalizeAsciiDigits, localizeDigits } from "../i18n.js";
import { engineCall } from "../engine.js";

const dbSeries = [
  "alkali-metal",
  "alkaline-earth-metal",
  "transition-metal",
  "post-transition-metal",
  "metalloid",
  "nonmetal",
  "halogen",
  "noble-gas",
  "lanthanide",
  "actinide",
];
const dbCategories = [
  "universal",
  "electromagnetic",
  "atomic",
  "chemical",
  "adopted",
  "conversion",
];
const dbNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/;
const dbKeyPrefix = "pcalc:database:v1:";
// The ×10ˣ key writes a power of ten in its own way. Store it like the other values.
const dbPower = /(?:\*10\^\(|ᴇ\(?)([+-]?\d{1,3})\)?$/;

function dbCaption(key) {
  return t(
    "db." + key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
  );
}

function dbPosition(number) {
  if (number >= 57 && number <= 71) return [8, number - 54];
  if (number >= 89 && number <= 103) return [9, number - 86];
  const starts = [1, 3, 11, 19, 37, 55, 87];
  const row = starts.findLastIndex((start) => number >= start);
  let column = number - starts[row] + 1;
  if (row === 0 && number === 2) column = 18;
  else if ((row === 1 || row === 2) && column > 2) column += 10;
  else if (row >= 5 && column > 2) column -= 14;
  return [row + 1, column];
}

// A closed editor can still report boxes for what it hides.
function dbVisible(node) {
  return Boolean(node && !node.disabled && node.getClientRects().length &&
    (node.tagName === "SUMMARY" || !node.closest("details:not([open])")));
}

function dbButton(label, run, attrs = {}) {
  const button = el("button", { type: "button", text: label, attrs });
  button.addEventListener("click", run);
  return button;
}

function dbSelector(label, choices, value, update) {
  const select = el("select", { attrs: { "aria-label": label } });
  for (const [id, name] of choices)
    select.append(el("option", { value: id, text: name }));
  select.value = value;
  select.addEventListener("change", () => update(select.value));
  return select;
}

export function createDatabaseApp({
  storeVariable,
  storeCell,
  writeTable,
  insertValue,
  changeTab,
}) {
  const elements = [],
    constants = [],
    byKey = new Map(),
    cellMap = new Map(),
    overrides = new Map(),
    favorites = new Set();
  const views = new Map();
  let view = "elements",
    selected = "e:1",
    query = "",
    searchBy = "any",
    group = "",
    zoom = false,
    detail = false;
  let variable = "A",
    cell = "A1",
    notice = "",
    confirmAction = "",
    ready = false,
    loading = null,
    error = "";
  // The page of one record on the calculator's own screen. OK presses the chosen control.
  // With nothing chosen it goes back to the table (guide p.189).
  let editing = false, // Edit value is open
    draft = null, // what was typed there, null while it is untouched
    box = null, // the last text box in use, because a phone key takes the focus off it
    cellChosen = false, // a person went to the cell box, not a stray key
    left = null, // the control in use before a calculator menu opened
    tapped = false;
  const pageSize = 30;
  let page = 0;
  const numberValue = (r) => overrides.get(r.key) ?? r.value;
  const decimal = (s) =>
    typeof s === "string" &&
    s.length <= 96 &&
    dbNumber.test(s) &&
    Number.isFinite(Number(s));

  function loadPreference(record) {
    try {
      const value = window.localStorage.getItem(
        dbKeyPrefix + "value:" + record.key,
      );
      if (decimal(value)) overrides.set(record.key, value);
      else overrides.delete(record.key);
      if (
        window.localStorage.getItem(dbKeyPrefix + "star:" + record.key) === "1"
      )
        favorites.add(record.key);
      else favorites.delete(record.key);
    } catch {
      /* Read-only browsing is available when storage is disabled. */
    }
  }

  function savePreference(kind, record, val, done) {
    const key = dbKeyPrefix + kind + ":" + record.key;
    try {
      if (val === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, val);
      loadPreference(record);
      done?.();
      notice = t("action.done");
    } catch {
      notice = t("db.unavailable");
    }
    repaint();
  }

  window.addEventListener("storage", (ev) => {
    if (ev.key === null) {
      for (const record of byKey.values()) loadPreference(record);
    } else {
      if (!ev.key.startsWith(dbKeyPrefix)) return;
      const key = ev.key
        .slice(dbKeyPrefix.length)
        .replace(/^(star|value):/, "");
      const record = byKey.get(key);
      if (record) loadPreference(record);
    }
    repaint();
  });

  async function load() {
    if (ready || loading) return loading;
    error = "";
    loading = Promise.all(
      ["elements", "constants"].map(async (library) => {
        const response = await engineCall("database.lookup", { library });
        if (response.ok !== "true")
          throw Error(response.error?.message || t("calc.error"));
        return response.result.rows.map((row) =>
          Object.fromEntries(
            response.result.columns.map((c, i) => [c, row[i]]),
          ),
        );
      }),
    )
      .then(([es, cs]) => {
        for (const record of es) {
          record.key = "e:" + record.number;
          [record.row, record.col] = dbPosition(Number(record.number));
          cellMap.set(record.row + "," + record.col, record);
          elements.push(record);
        }
        for (const record of cs) {
          record.key = "c:" + record.name;
          constants.push(record);
        }
        for (const record of [...es, ...cs]) {
          byKey.set(record.key, record);
          loadPreference(record);
        }
        ready = true;
      })
      .catch((e) => {
        error = e.message;
      })
      .finally(() => {
        loading = null;
        repaint();
      });
    return loading;
  }

  async function writePeriodicTable() {
    if (elements.length !== 118) return;
    const rows = elements.map(r => [r.number, r.symbol, r.configuration, numberValue(r)]);
    confirmAction = "";
    try {
      notice = t(await writeTable("A1", rows) ? "action.done" : "db.unavailable");
    } catch (err) { notice = err.message; }
    repaint();
  }

  function resetOverrides() {
    confirmAction = "";
    try {
      for (const id of overrides.keys()) {
        window.localStorage.removeItem(dbKeyPrefix + "value:" + id);
        overrides.delete(id);
      }
      notice = t("action.done");
    } catch { notice = t("db.unavailable"); }
    repaint();
  }

  function results() {
    const library =
      view === "elements"
        ? elements
        : view === "constants"
          ? constants
          : [...favorites].map((key) => byKey.get(key)).filter(Boolean);
    const input = normalizeAsciiDigits(query).trim();
    const q = input.toLowerCase();
    const symbolMatches = r => r.number ? r.symbol.toLowerCase() === q : r.symbol !== "-" && r.symbol === input;
    const picked = library.filter((r) => !group || r.category === group);
    if (!q) return picked;
    if (view === "elements" && searchBy === "weight") {
      if (!decimal(q)) return [];
      return picked
        .filter((r) => Number(numberValue(r)) >= Number(q))
        .sort((a, b) => Number(numberValue(a)) - Number(numberValue(b)));
    }
    const matches = picked.filter((r) => {
      if (view === "elements" && searchBy === "number") return r.number === q;
      if (view === "elements" && searchBy === "symbol")
        return r.symbol.toLowerCase() === q;
      if (view === "elements" && searchBy === "name")
        return r.name.toLowerCase().includes(q);
      return (
        r.name.toLowerCase().includes(q) ||
        symbolMatches(r) ||
        r.number === q ||
        numberValue(r) === q ||
        (r.number && decimal(q) && Number(numberValue(r)) === Number(q))
      );
    });
    // Keep an exact symbol such as I visible before paging name matches such
    // as lithium. The original edition order breaks ties.
    const exactMatch = (r) =>
      r.name.toLowerCase() === q ||
      symbolMatches(r) ||
      r.number === q;
    return matches.sort(
      (a, b) => Number(exactMatch(b)) - Number(exactMatch(a)),
    );
  }

  function closeEditor() {
    editing = false;
    draft = null;
  }

  function closePage() {
    detail = false;
    closeEditor();
    notice = "";
    repaint();
  }

  function choose(r, details = true) {
    if (!r) return;
    selected = r.key;
    closeEditor();
    cellChosen = false;
    detail = details;
    confirmAction = "";
    notice = "";
    repaint();
  }

  function searchChanged() {
    page = 0;
    detail = false;
    notice = "";
    selected = results()[0]?.key || "";
    repaint();
  }

  function controls() {
    const row = el("div", { className: "db-controls" });
    const search = el("input", {
      type: "search",
      value: query,
      attrs: {
        "aria-label": t("db.search"),
        placeholder: t("db.search"),
        autocapitalize: "off",
        spellcheck: "false",
        maxlength: 96,
        "data-db-field": "search",
      },
    });
    search.addEventListener("input", () => {
      query = search.value;
      searchChanged();
    });
    row.append(search);
    if (view === "elements") {
      row.append(
        dbSelector(
          t("db.searchBy"),
          ["any", "name", "symbol", "number", "weight"].map((k) => [
            k,
            dbCaption(k),
          ]),
          searchBy,
          (v) => {
            searchBy = v;
            searchChanged();
          },
        ),
      );
    }
    if (view !== "drawer") {
      const choices = [
        ["", t("db.any")],
        ...(view === "elements" ? dbSeries : dbCategories).map((k) => [
          k,
          dbCaption(k),
        ]),
      ];
      row.append(
        dbSelector(t("db.category"), choices, group, (v) => {
          group = v;
          searchChanged();
        }),
      );
    }
    if (view === "elements")
      row.append(
        dbButton(
          zoom ? "−" : "+",
          () => {
            zoom = !zoom;
            repaint();
          },
          {
            "aria-label": t(zoom ? "access.zoomOut" : "access.zoomIn"),
            "aria-pressed": String(zoom),
          },
        ),
      );
    if (view === "constants")
      row.append(el("small", { text: "NIST-CODATA-2022 · BIPM-SI-9th-v4.01-2026" }));
    if (view === "elements" && elements.length === 118)
      row.append(dbButton(t("geo.exportSheet"), () => { confirmAction = "sheet"; repaint(); },
        { "data-db-export-table": "" }));
    if (overrides.size)
      row.append(dbButton(t("db.resetAll"), () => { confirmAction = "reset"; repaint(); }));
    if (confirmAction) {
      const sheet = confirmAction === "sheet";
      row.append(el("strong", { text: t(sheet ? "db.replaceRange" : "db.resetAll") }),
        dbButton(t("geo.apply"), sheet ? writePeriodicTable : resetOverrides, { "data-db-confirm": "" }),
        dbButton(t("geo.close"), () => { confirmAction = ""; repaint(); }));
    }
    return row;
  }

  function periodic() {
    const scroller = el("div", { className: "db-grid-scroll" });
    const grid = el("div", {
      className: "db-grid" + (zoom ? " db-zoom" : ""),
      attrs: { dir: "ltr" },
    });
    const matches = new Set(results());
    const axis = (label) =>
      el("span", {
        className: "db-axis",
        text: localizeDigits(String(label)),
        attrs: { "aria-hidden": "true" },
      });
    grid.append(axis(""));
    for (let groupNumber = 1; groupNumber <= 18; groupNumber++)
      grid.append(axis(groupNumber));
    for (let row = 1; row <= 9; row++) {
      grid.append(axis(row <= 7 ? row : row === 8 ? "*" : "**"));
      for (let col = 1; col <= 18; col++) {
        const r = cellMap.get(row + "," + col);
        if (!r) {
          grid.append(el("span", { attrs: { "aria-hidden": "true" } }));
          continue;
        }
        const b = dbButton(r.symbol, () => choose(r), {
          "aria-label": r.number + " " + r.name + " (" + r.symbol + ")",
          title: r.name,
          "aria-pressed": String(selected === r.key),
          "data-series": r.category,
          "data-element": r.symbol,
        });
        b.tabIndex = selected === r.key ? 0 : -1;
        if (group && !matches.has(r)) b.classList.add("db-muted");
        grid.append(b);
      }
    }
    scroller.append(grid);
    if (zoom)
      queueMicrotask(() => {
        const active = grid.querySelector('[aria-pressed="true"]');
        if (active && scroller.isConnected) {
          scroller.scrollLeft = Math.max(
            0,
            active.offsetLeft - scroller.clientWidth / 2,
          );
          scroller.scrollTop = Math.max(
            0,
            active.offsetTop - scroller.clientHeight / 2,
          );
        }
      });
    return scroller;
  }

  function recordName(r) {
    if (r.number) return r.number + " · " + r.symbol + "   " + r.name;
    return r.symbol === "-" ? r.name : r.symbol + " · " + r.name;
  }

  function listBox(items) {
    const list = el("div", { className: "db-list" });
    if (!items.length) return el("p", { text: t("db.empty") });
    for (const record of items.slice(page * pageSize, (page + 1) * pageSize)) {
      const b = dbButton(
        record.number ? record.symbol + " · " + record.name : recordName(record),
        () => choose(record),
        {
          "aria-pressed": String(record.key === selected),
          "data-db-entry": record.name,
        },
      );
      b.append(
        el("small", {
          text:
            (overrides.has(record.key) ? t("db.custom") + " · " : "") +
            localizeDigits(numberValue(record)) +
            (record.unit && record.unit !== "1" ? " " + record.unit : ""),
        }),
      );
      list.append(b);
    }
    if (items.length > pageSize) {
      const prev = dbButton(
        "‹",
        () => {
          page--;
          repaint();
        },
        { "aria-label": t("db.previous") },
      );
      const next = dbButton(
        "›",
        () => {
          page++;
          repaint();
        },
        { "aria-label": t("db.next") },
      );
      prev.disabled = page === 0;
      next.disabled = (page + 1) * pageSize >= items.length;
      list.append(
        el("div", { className: "db-actions" }, [
          prev,
          el("span", {
            text:
              localizeDigits(String(page + 1)) +
              " / " +
              localizeDigits(String(Math.ceil(items.length / pageSize))),
          }),
          next,
        ]),
      );
    }
    return list;
  }

  function details(r, companion) {
    const panel = el("section", { className: "db-detail" });
    const custom = overrides.has(r.key);
    const weight = custom ? numberValue(r) : r.reference;
    const value = r.number
      ? weight
      : numberValue(r) + (r.unit === "1" ? "" : " " + r.unit);
    const heading = el("strong", {
      text: recordName(r),
    });
    const headingRow = el("div", { className: "db-actions" }, [
      heading,
      dbButton(
        favorites.has(r.key) ? "★" : "☆",
        () => savePreference("star", r, favorites.has(r.key) ? null : "1"),
        {
          "aria-label": t("db.favorite"),
          "aria-pressed": String(favorites.has(r.key)),
          "data-db-favorite": "",
          "data-db-control": "favorite",
        },
      ),
    ]);
    if (!companion)
      headingRow.append(
        dbButton("‹", closePage, { "aria-label": t("db.back") }),
      );
    panel.append(
      headingRow,
      el("output", {
        text: localizeDigits(value),
        attrs: { dir: "ltr", "data-db-value": "" },
      }),
      el("p", { text: dbCaption(r.category) }),
    );
    if (custom) panel.append(el("small", { text: t("db.custom"), attrs: { "data-db-custom": "" } }));
    if (!custom && r.number && /^\[\d+\]$/.test(r.reference))
      panel.append(el("small", { text: t("db.massNumber") + " · " + r.reference }));
    if (!custom && !r.number) panel.append(el("small", {
      text: "NIST-CODATA-2022 · BIPM-SI-9th-v4.01-2026", attrs: { dir: "ltr" },
    }));
    if (r.configuration)
      panel.append(el("p", { text: r.configuration, attrs: { dir: "ltr" } }));
    if (!custom && r.low && r.low !== "-")
      panel.append(
        el("p", {
          text: "[" + r.low + ", " + r.high + "]",
          attrs: { dir: "ltr" },
        }),
      );
    if (!custom && r.uncertainty) {
      const measured = r.uncertainty !== "(exact)";
      const unit = r.unit === "1" ? "" : " " + r.unit;
      panel.append(el("p", {
        text: measured
          ? localizeDigits("u = " + r.uncertainty + unit)
          : t(r.valueStatus === "rounded" ? "units.approxFactor" : "db.exact"),
        attrs: { "data-db-precision": r.valueStatus, dir: measured ? "ltr" : "auto" },
      }));
    }
    const actions = el("div", { className: "db-actions" });
    const select = dbSelector(
      t("db.variable"),
      [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((v) => [v, v]),
      variable,
      (v) => {
        variable = v;
        const shown = !companion && views.get(false).querySelector('[data-db-control="variable"]');
        if (shown) shown.value = v;
      },
    );
    select.dataset.dbControl = "variable";
    const address = el("input", {
      type: "text",
      value: cell,
      attrs: {
        "aria-label": t("lcd.cell"),
        maxlength: 4,
        dir: "ltr",
        "data-db-field": "cell",
      },
    });
    address.addEventListener("input", (ev) => {
      if (ev.isTrusted) cellChosen = true;
      // The calculator sends keys typed with nothing chosen to the first box, which is
      // this one. They must not rename the cell or leave the cursor here.
      if (companion || cellChosen) cell = normalizeAsciiDigits(address.value.trim()).toUpperCase();
      else {
        address.value = cell;
        if (document.activeElement !== address) return;
        if (panel.contains(before)) before.focus({ preventScroll: true });
        else address.blur();
      }
    });
    async function transfer(run) {
      try {
        if ((await run()) === false) throw Error(t("db.unavailable"));
        notice = t("action.done");
      } catch (e) {
        notice = e.message;
      }
      repaint();
    }
    actions.append(
      select,
      dbButton(t("db.toVariable"), () =>
        // The right panel shares these choices. Store where this screen says.
        transfer(() => storeVariable(variable = select.value, numberValue(r))),
        { "data-db-control": "toVariable" },
      ),
      address,
      dbButton(t("db.toCell"), () =>
        transfer(() => {
          cell = normalizeAsciiDigits(address.value.trim()).toUpperCase();
          if (!/^[A-Z][1-9]\d{0,2}$/.test(cell))
            throw Error(t("lcd.cell") + " · A1–Z999");
          return storeCell(cell, numberValue(r));
        }),
        { "data-db-control": "toCell" },
      ),
      dbButton(t("lcd.insert"), () =>
        transfer(() => insertValue(numberValue(r))),
        { "data-db-control": "insert" },
      ),
    );
    const summary = el("summary", { text: t("db.edit"), attrs: { "data-db-control": "edit" } });
    const edit = el("details", {}, [summary]);
    const input = el("input", {
      type: "text",
      value: (companion ? null : draft) ?? numberValue(r),
      attrs: { "aria-label": t("db.value"), dir: "ltr", maxlength: 96 },
    });
    let before = null; // the control that had the focus when the cell box took it
    if (!companion) {
      input.dataset.dbField = "value";
      input.addEventListener("input", () => { draft = input.value; });
      edit.open = editing;
      summary.addEventListener("click", (ev) => {
        ev.preventDefault();
        if (draft !== null && draft !== numberValue(r)) focusValue();
        else toggleEditor();
      });
      panel.addEventListener("focusin", (ev) => {
        // A calculator menu that closes puts the cursor in the first box. Go back to
        // the control that was chosen before it opened.
        const back = ev.target === address && !cellChosen && left;
        left = null;
        if (back && back !== address) queueMicrotask(() => back.focus({ preventScroll: true }));
        if (ev.target === address) before = ev.relatedTarget;
        else cellChosen = false;
        box = ev.target.matches("input") ? ev.target : null;
      });
      panel.addEventListener("focusout", (ev) => {
        if (!panel.isConnected || panel.contains(ev.relatedTarget)) return;
        left = panel.closest("[inert]") ? ev.target : null;
        if (ev.target !== address) cellChosen = false;
      });
      panel.addEventListener("pointerdown", (ev) => {
        tapped = true;
        // Reached by key, a box keeps the phone's keyboard away. A tap asks for it.
        if (ev.target.inputMode === "none") {
          ev.target.inputMode = "";
          ev.target.blur();
        }
        cellChosen = ev.target === address;
      });
      panel.addEventListener("keydown", (ev) => {
        tapped = false;
        if (ev.code === "Tab" && !ev.ctrlKey) cellChosen = true;
      });
    }
    edit.append(
      input,
      dbButton(t("db.save"), (ev) => {
        if (ev.detail > 1) return;
        const v = normalizeAsciiDigits(input.value.trim()).replace(dbPower, "e$1");
        if (!decimal(v) || (r.number && Number(v) <= 0)) {
          notice = t("db.invalid");
          repaint();
          return;
        }
        savePreference("value", r, v, companion ? null : closeEditor);
      }, { "data-db-control": "save" }),
      dbButton(t("db.reset"), () => savePreference("value", r, null, companion ? null : closeEditor),
        { "data-db-control": "reset" }),
    );
    panel.append(actions, edit);
    return panel;
  }

  function paint(host, companion) {
    if (!ready) {
      host.replaceChildren(
        el("span", { className: "db-loading" }, [
          error ? dbButton(error, load) : "…",
        ]),
      );
      return;
    }
    const body = el("div", {
      className: "db-surface" + (companion ? " db-companion" : ""),
    });
    body.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter") return;
      // One press, one action. A held Enter would press the chosen button again and again.
      if (ev.repeat) ev.preventDefault();
      // Edit value in the right panel opens there. It is not an EXE for the calculator.
      if (companion && ev.target.matches("summary")) ev.stopPropagation();
    });
    const r = byKey.get(selected);
    if (companion) {
      const tabs = el("div", { className: "db-actions" });
      for (const tab of ["elements", "constants", "drawer"])
        tabs.append(
          dbButton(dbCaption(tab), () => changeTab(tab), {
            "aria-pressed": String(view === tab),
          }),
        );
      body.append(tabs);
    }
    if (companion || !detail || !r) {
      body.append(
        controls(),
        view === "elements" && !query.trim() ? periodic() : listBox(results()),
      );
      if (!companion && r && view === "elements" && !query.trim())
        body.append(
          dbButton(
            r.number +
              " " +
              r.symbol +
              " · " +
              r.name +
              "   " +
              localizeDigits(numberValue(r)),
            () => choose(r),
            { "data-db-selection": "" },
          ),
        );
    }
    if (r && (companion || detail)) body.append(details(r, companion));
    if (notice)
      body.append(el("span", { text: notice, attrs: { role: "status" } }));
    host.replaceChildren(body);
  }

  function repaint() {
    const active = document.activeElement;
    for (const [companion, host] of views) {
      if (!host.isConnected) continue;
      // The containing workbench can reuse its host after switching apps.
      if (
        host.childElementCount &&
        !host.querySelector(".db-surface,.db-loading")
      )
        continue;
      const focused = host.contains(active) ? active : companion ? null : phoneBox();
      const field = focused?.dataset.dbField;
      const range = field ? [focused.selectionStart, focused.selectionEnd] : null, length = field && focused.value.length;
      const control = !companion && !tapped && (field === "value" ? "edit" : focused?.dataset.dbControl);
      const scroll = host.scrollTop;
      paint(host, companion);
      const next = field && host.querySelector('[data-db-field="' + field + '"]');
      if (dbVisible(next)) {
        if (focused !== active || focused.inputMode === "none") next.inputMode = "none";
        next.focus({ preventScroll: true });
        if (range[0] === 0 && range[1] === length) next.select();
        else if (range[0] !== null) next.setSelectionRange(...range);
      } else if (control && detail) {
        const same = host.querySelector('[data-db-control="' + control + '"]');
        (dbVisible(same) ? same : host.querySelector('[data-db-control="edit"]'))
          ?.focus({ preventScroll: true });
      }
      if (!companion && detail) {
        host.scrollTop = scroll;
        if (!tapped) reveal(host.querySelector(".db-surface > [role=status]"));
        if (host.contains(document.activeElement)) reveal(document.activeElement);
      }
    }
  }
  // Move only the calculator's screen, never the page around it.
  function reveal(node) {
    const pane = views.get(false);
    if (!node || !pane) return;
    const view = pane.getBoundingClientRect(), row = node.getBoundingClientRect();
    if (row.bottom > view.bottom) pane.scrollTop += row.bottom - view.bottom;
    else if (row.top < view.top) pane.scrollTop += row.top - view.top;
  }
  function mount(host, companion) {
    views.set(companion, host);
    if (ready) paint(host, companion);
    else {
      host.replaceChildren(el("span", { className: "db-loading", text: "…" }));
      load();
    }
  }
  // Only an empty focus means that a phone key took it. A cursor elsewhere is a choice.
  function phoneBox() {
    return document.activeElement === document.body && box?.isConnected && views.get(false)?.contains(box)
      ? box : null;
  }
  document.addEventListener("pointerdown", (ev) => {
    // A tap beside the controls lets go of them. A calculator key does not.
    if (ev.target.closest?.("[data-key-id]") || (box && ev.target === box)) return;
    box = null;
    if (!ev.target.matches?.('[data-db-field="cell"]')) cellChosen = false;
  }, true);
  // The control that OK acts on.
  function current() {
    const active = document.activeElement;
    return active !== document.body && views.get(false)?.contains(active) ? active : phoneBox();
  }
  function focusControl(node) {
    if (!node) return;
    if (node.tagName === "INPUT") node.inputMode = "none";
    if (node.dataset.dbField === "cell") cellChosen = true;
    node.focus({ preventScroll: true });
    reveal(node);
  }
  function focusValue() {
    const value = views.get(false).querySelector('[data-db-field="value"]');
    focusControl(value);
    value?.setSelectionRange(draft === null ? 0 : value.value.length, value.value.length);
  }
  function toggleEditor() {
    editing = !editing;
    draft = null;
    notice = "";
    repaint();
    if (editing) focusValue();
  }
  function press() {
    const node = current(), host = views.get(false);
    const field = node?.dataset.dbField;
    const page = detail && byKey.get(selected);
    if (field === "value") {
      // Guide p.190: OK saves an edited value. An untouched one stores nothing.
      if (draft === null || draft === numberValue(page)) toggleEditor();
      else host.querySelector('[data-db-control="save"]').click();
    } else if (field === "cell" && cellChosen) {
      tapped = false;
      focusControl(host.querySelector('[data-db-control="toCell"]'));
    } else if (node?.tagName === "SELECT") {
      // The calculator opens its own list of choices, as it does for a tap.
      node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    } else if (node?.matches("button, summary")) {
      tapped = false;
      node.click();
    } else if (page && editing) focusValue();
    else if (page) closePage();
    else choose(byKey.get(selected));
    return true;
  }
  function back() {
    if (!ready) return false;
    if (detail && byKey.has(selected)) {
      if (editing) toggleEditor();
      else closePage();
    } else if (confirmAction) {
      confirmAction = "";
      repaint();
    } else return false;
    return true;
  }
  function move(key) {
    if (!ready) return false;
    if (key === "ok" || key === "exe") return press();
    if (detail && byKey.has(selected)) {
      const down = key === "down" || key === "page-down";
      if (!down && key !== "up" && key !== "page-up") {
        // Other keys type or move the cursor, which needs a chosen box.
        return !current()?.matches("input");
      }
      tapped = false;
      const controls = [...views.get(false).querySelectorAll("button, input, select, summary")]
        .filter(dbVisible);
      const index = controls.indexOf(current()) + (down ? 1 : -1);
      focusControl(controls[Math.max(0, Math.min(controls.length - 1, index))]);
      return true;
    }
    if (key === "plus" || key === "minus") {
      zoom = key === "plus";
      repaint();
      return true;
    }
    if (!["left", "right", "up", "down"].includes(key)) return false;
    const entries = results();
    const cur = byKey.get(selected);
    if (view === "elements" && !query && cur) {
      const dx = key === "right" ? 1 : key === "left" ? -1 : 0,
        dy = key === "down" ? 1 : key === "up" ? -1 : 0;
      let row = cur.row + dy,
        col = cur.col + dx;
      for (
        ;
        row >= 1 && row <= 9 && col >= 1 && col <= 18;
        row += dy, col += dx
      ) {
        const val = cellMap.get(row + "," + col);
        if (val && (!group || val.category === group)) {
          choose(val, false);
          break;
        }
      }
    } else {
      const index =
        entries.indexOf(cur) + (key === "up" || key === "left" ? -1 : 1);
      if (entries[index]) {
        page = Math.floor(index / pageSize);
        choose(entries[index], false);
      }
    }
    return true;
  }
  return {
    render(host, tab) {
      cellChosen = false;
      if (view !== tab) {
        view = tab;
        confirmAction = "";
        query = "";
        group = "";
        detail = false;
        closeEditor();
        page = 0;
        notice = "";
        selected =
          tab === "constants"
            ? "c:speed of light in vacuum"
            : tab === "elements"
              ? "e:1"
              : [...favorites][0] || "";
      }
      mount(host, false);
    },
    renderCompanion(host) {
      mount(host, true);
    },
    move,
    back,
    calculate() {
      return move("exe");
    },
    capture() {
      return {
        fields: {
          view,
          selected,
          query,
          group,
          searchBy,
          zoom: String(zoom),
          detail: String(detail),
          variable,
          cell,
        },
      };
    },
    restore(data) {
      const f = data?.fields;
      if (!f) return;
      if (["elements", "constants", "drawer"].includes(f.view)) view = f.view;
      selected = f.selected || "e:1";
      query = (f.query || "").slice(0, 96);
      group = [...dbSeries, ...dbCategories].includes(f.group) ? f.group : "";
      searchBy = ["any", "name", "symbol", "number", "weight"].includes(
        f.searchBy,
      )
        ? f.searchBy
        : "any";
      zoom = f.zoom === "true";
      closeEditor();
      detail = f.detail === "true";
      variable = /^[A-Z]$/.test(f.variable) ? f.variable : "A";
      cell = /^[A-Z][1-9]\d{0,2}$/.test(f.cell) ? f.cell : "A1";
    },
  };
}

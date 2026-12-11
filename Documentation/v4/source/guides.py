# Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.
# Authoring source: builds guides/recipes.v1.json and the guide strings.

S = {}  # key -> English text


def s(key, text):
    if key in S:
        raise SystemExit("duplicate key " + key)
    S[key] = text
    return key


ALL = ["desktop", "web", "tablet", "phone"]

COMMON_INVARIANTS = [
    "sandbox_only: every change happens in the guide's own sample project; no open or saved user project, history entry, memory slot, list file, note or setting changes",
    "history_isolated: anything a calculation would record in history during a guide (an auto-save, or the entry Copy adds in v3) goes to the sample project's own history, never to the user's",
    "clipboard_untouched: Copy inside a guide shows a preview of the text it would copy and does not write the device clipboard",
    "offline: the guide needs no network, account or AI model",
    "guide_state_only: progress is stored as guide state, separate from user data",
    "skippable: Skip, Back, Pause, Replay and Reset are available at every step (A4-038)",
]


def L(*items, braces=False):
    """A list value. The app joins the items with the locale's list separator."""
    v = {"type": "list", "items": list(items)}
    if braces:
        v["brackets"] = "braces"
    return v


def Pt(*coords, label=None):
    """A point value. Coordinates are canonical numbers, formatted for the locale at display time."""
    v = {"type": "point", "coords": list(coords)}
    if label:
        v["label"] = label
    return v


def ui(kind, **args):
    """A user-interface action for a step that changes no project data through a command."""
    a = {"kind": kind}
    if args:
        a["args"] = args
    return a


def step(gid, n, text, alt, target, commands=None, expect=None, values=None, help_id=None, platforms=None, depends=None, ui_action=None):
    base = "v4guide.%s.s%d" % (gid, n)
    st = {
        "id": "s%d" % n,
        "textKey": s(base + ".text", text),
        "altTextKey": s(base + ".alt", alt),
        "highlightTarget": target,
        "commands": commands or [],
        "expect": expect or [],
    }
    if ui_action:
        st["uiAction"] = ui_action
    if values:
        st["values"] = values
    if help_id:
        st["helpId"] = help_id
    if platforms:
        st["platforms"] = platforms
    if depends:
        st["dependsOn"] = depends
    return st


def cmd(cid, args=None):
    c = {"id": cid, "provisional": True}
    if args:
        c["args"] = args
    return c


R = []
FIN = [{"field": "userHistoryEntriesAdded", "equals": 0}, {"field": "userDataChanged", "equals": False}]

# 1 Quick essentials -------------------------------------------------------
g = "quickEssentials"
R.append({
    "id": "guide.quick-essentials",
    "recipeVersion": 1,
    "minAppVersion": "4.0.0",
    "titleKey": s("v4guide.quickEssentials.title", "Quick essentials"),
    "summaryKey": s("v4guide.quickEssentials.summary", "Work out a percentage change, read how it was calculated, copy the result and undo a change."),
    "workspace": "percentage",
    "workspacesUsed": ["percentage"],
    "platforms": ALL,
    "desktopOnly": False,
    "designTargetMinutes": 1.5,
    "prerequisites": [],
    "dependsOnWorkPackages": ["V4-01", "V4-03"],
    "sampleProject": {"kind": "guide_scratch", "seedData": "none"},
    "learnKeys": [
        s("v4guide.quickEssentials.learn1", "Choose the percentage tool that matches your question."),
        s("v4guide.quickEssentials.learn2", "The order of the two amounts matters."),
        s("v4guide.quickEssentials.learn3", "Undo works inside the guide without touching your own work."),
    ],
    "steps": [
        step(g, 1, "Open Percentage and choose Percentage Change.",
             "The Percentage workspace is open with the Percentage Change form selected.",
             "percentage.mode.change", help_id="help.percentage", ui_action=ui("navigate", workspace="percentage", mode="change")),
        step(g, 2, "Enter {{old}} as the original value and {{new}} as the new value.",
             "Original value {{old}}, new value {{new}}. The result reads an increase of {{result}} percent.",
             "percentage.change.inputs",
             commands=[cmd("percent.calculate", {"mode": "change", "original": "150", "new": "180"})],
             expect=[{"field": "result", "equals": "20", "unit": "percent", "tier": "decimal34", "checkId": "pct-change-150-180"}],
             values={"old": "150", "new": "180", "result": "20"}),
        step(g, 3, "Open the working steps. They show ({{new}} − {{old}}) ÷ {{old}} × 100 = {{result}}.",
             "The working steps list the subtraction, the division by the original value and the result {{result}} percent.",
             "percentage.change.steps", ui_action=ui("open_panel", panel="steps"),
             values={"old": "150", "new": "180", "result": "20"}),
        step(g, 4, "Press Copy. Inside a guide, Copy shows the text it would copy, the result {{result}} with its label, and leaves your clipboard alone.",
             "A preview shows the text Copy would place on the clipboard. It contains the result {{result}}. The clipboard was not changed.",
             "percentage.change.copy", ui_action=ui("copy_preview", source="result"),
             expect=[{"field": "copyPreview", "containsResultOf": "s2"}, {"field": "systemClipboardWrites", "equals": 0},
                     {"field": "userHistoryEntriesAdded", "equals": 0}],
             values={"result": "20%"}),
        step(g, 5, "Swap the two values. Now the original is {{new}}, so the same gap is a smaller share: {{swapped}}.",
             "After swapping, the original value is {{new}} and the result is a decrease of about {{swappedAbs}} percent.",
             "percentage.change.swap",
             commands=[cmd("percent.calculate", {"mode": "change", "original": "180", "new": "150"})],
             expect=[{"field": "result", "approxEquals": "-50/3", "relTol": "5e-32", "tier": "decimal34", "checkId": "pct-change-180-150"}],
             values={"new": "180", "swapped": "≈ −16.67%", "swappedAbs": "16.67"}),
        step(g, 6, "Press Undo. The guide returns to {{old}} → {{new}} and {{result}}.",
             "Undo restored the original value {{old}} and the result {{result}}.",
             "guide.undo",
             commands=[cmd("project.undo", {"project": "guide_scratch"})],
             expect=[{"field": "result", "equals": "20", "checkId": "pct-change-150-180"}],
             values={"old": "150", "new": "180", "result": "20%"}),
        step(g, 7, "That is the end of this guide. Your own history and saved work were not changed.",
             "Guide finished. Your own history and saved work were not changed.",
             "guide.finish", ui_action=ui("finish"), expect=FIN),
    ],
})

# 2 AGY-100 PRO basics -----------------------------------------------------
g = "agyBasics"
R.append({
    "id": "guide.agy-basics",
    "recipeVersion": 1,
    "minAppVersion": "4.0.0",
    "titleKey": s("v4guide.agyBasics.title", "AGY-100 PRO basics"),
    "summaryKey": s("v4guide.agyBasics.summary", "Use the scientific instrument: the HOME launcher, fractions, exact and decimal results, Real and Complex mode, and the SHIFT key."),
    "workspace": "calculate",
    "workspacesUsed": ["scientific-pro", "calculate"],
    "platforms": ALL,
    "desktopOnly": False,
    "designTargetMinutes": 1.5,
    "prerequisites": [],
    "dependsOnWorkPackages": ["V4-01", "V4-03"],
    "sampleProject": {"kind": "guide_scratch", "seedData": "none", "settingsOverride": {"angleUnit": "rad", "complexMode": "real", "scope": "guide_only"}},
    "learnKeys": [
        s("v4guide.agyBasics.learn1", "Exact answers and decimal answers are two views of a result."),
        s("v4guide.agyBasics.learn2", "Real and Complex mode change what some inputs mean."),
        s("v4guide.agyBasics.learn3", "Check the mode indicators before you trust a result."),
    ],
    "steps": [
        step(g, 1, "Open Scientific Pro, press {{home}} and choose Calculate.",
             "The instrument shows the app launcher. Calculate is selected.",
             "instrument.key.home", help_id="help.scientific-pro", values={"home": "HOME"}, ui_action=ui("navigate", workspace="calculate")),
        step(g, 2, "Use the fraction key to enter {{input}}, then press {{exe}}. The result is the exact fraction {{result}}.",
             "Input {{input}}. Exact result {{result}}.",
             "instrument.key.fraction",
             commands=[cmd("scientific.calculate", {"expression": "1/3+1/6", "display": "exact"})],
             expect=[{"field": "result", "equals": "1/2", "exactness": "exact", "checkId": "frac-1-3-plus-1-6"}],
             values={"input": "1/3 + 1/6", "exe": "EXE", "result": "1/2"}, help_id="help.calculate"),
        step(g, 3, "Press {{format}} to switch between the exact fraction and its decimal form, {{decimal}}.",
             "The same result is now shown as the decimal {{decimal}}. The value did not change, only how it is shown.",
             "instrument.key.format", ui_action=ui("key", key="FORMAT"),
             expect=[{"field": "displayDecimal", "equals": "0.5", "checkId": "frac-1-3-plus-1-6"}],
             values={"format": "FORMAT", "decimal": "0.5"}),
        step(g, 4, "Enter {{input}}. The result is shown exactly as {{exact}}. Press {{approx}} to see a decimal that starts {{decimal}}.",
             "Exact result square root of two. The decimal form starts {{decimal}}.",
             "instrument.key.sqrt",
             commands=[cmd("scientific.calculate", {"expression": "sqrt(2)"})],
             expect=[{"field": "result", "equals": "√2", "exactness": "exact", "checkId": "sqrt2"},
                     {"field": "approximation", "startsWith": "1.41421356", "tier": "decimal34", "checkId": "sqrt2"}],
             values={"input": "√2", "exact": "√2", "approx": "SHIFT + EXE", "decimal": "1.41421356…"}),
        step(g, 5, "Check the mode indicators at the top of the screen. In Real mode, {{input}} gives a domain error.",
             "The status line shows Real mode and radians. The input {{input}} gives a domain error in Real mode.",
             "instrument.status.complexMode",
             commands=[cmd("scientific.calculate", {"expression": "sqrt(-9)", "complexMode": "real"})],
             expect=[{"field": "error.code", "category": "domain"}],
             values={"input": "√(−9)"}),
        step(g, 6, "Switch to Complex mode in the guide's settings and evaluate again. The result is the principal root {{result}}.",
             "Complex mode is on for this guide only. The result is {{result}}.",
             "instrument.settings.complexMode",
             commands=[cmd("scientific.calculate", {"expression": "sqrt(-9)", "complexMode": "complex"})],
             expect=[{"field": "result", "equals": "3i", "checkId": "sqrt-minus-9"}],
             values={"result": "3i"}),
        step(g, 7, "That is the end of this guide. The Complex mode setting applied only inside the guide.",
             "Guide finished. Your own settings were not changed.",
             "guide.finish", ui_action=ui("finish"), expect=FIN),
    ],
})

# 3 Graph & Table ------------------------------------------------------------
g = "graphTable"
R.append({
    "id": "guide.graph-table",
    "recipeVersion": 1,
    "minAppVersion": "4.0.0",
    "titleKey": s("v4guide.graphTable.title", "Graph & Table"),
    "summaryKey": s("v4guide.graphTable.summary", "Draw a curve, find where it crosses zero, compare it with a table of values and prepare a picture of the plot."),
    "workspace": "graph-table",
    "workspacesUsed": ["graph-table"],
    "platforms": ALL,
    "desktopOnly": False,
    "designTargetMinutes": 2,
    "prerequisites": ["guide.agy-basics"],
    "prerequisitesAreAdvisory": True,
    "dependsOnWorkPackages": ["V4-01", "V4-03", "V4-08"],
    "sampleProject": {"kind": "guide_scratch", "seedData": "none", "settingsOverride": {"angleUnit": "rad", "scope": "guide_only"}},
    "learnKeys": [
        s("v4guide.graphTable.learn1", "A drawn curve is made of sample points. Roots come from a calculation, not from the picture."),
        s("v4guide.graphTable.learn2", "Zooming changes the view, not the function."),
        s("v4guide.graphTable.learn3", "A table shows exact rows you can check by hand."),
    ],
    "steps": [
        step(g, 1, "Open Graph & Table and enter {{curve}} as the first function.",
             "Function slot 1 contains {{curve}}.",
             "graph.function.slot1",
             commands=[cmd("graph.define", {"project": "guide_scratch", "slot": 1, "expression": "x^2-4"})],
             values={"curve": "y₁ = x² − 4"}, help_id="help.graph-table"),
        step(g, 2, "Draw the graph, then use {{solve}} and choose the minimum. The lowest point of the curve is at {{vertex}}.",
             "A U-shaped curve. The minimum was calculated at x = 0, y = −4.",
             "graph.canvas",
             commands=[cmd("graph.analyze", {"slot": 1, "feature": "minimum", "window": [-10, 10]})],
             expect=[{"field": "minimum", "approxEquals": ["0", "-4"], "absTol": "2e-12", "checkId": "parabola-vertex"}],
             values={"solve": "G-Solv", "vertex": Pt("0", "−4")}),
        step(g, 3, "Use {{solve}} to find the roots. The curve crosses zero at {{roots}}.",
             "Two roots were found: x equals minus 2 and x equals 2.",
             "graph.tools.solve",
             commands=[cmd("graph.analyze", {"slot": 1, "feature": "roots", "window": [-10, 10]})],
             expect=[{"field": "roots", "approxEquals": ["-2", "2"], "absTol": "2e-12", "checkId": "parabola-roots"},
                     {"field": "status", "equals": "converged"}],
             values={"solve": "G-Solv", "roots": L("x = −2", "x = 2")}),
        step(g, 4, "Open the table. Start at {{start}} with a step of {{step}}. The rows read {{rows}}.",
             "Table rows: x −2, y 0; x −1, y −3; x 0, y −4; x 1, y −3; x 2, y 0.",
             "graph.table", ui_action=ui("settings", panel="table", start="-2", step="1"),
             expect=[{"field": "rows", "equals": [["-2", "0"], ["-1", "-3"], ["0", "-4"], ["1", "-3"], ["2", "0"]], "checkId": "parabola-table"}],
             values={"start": "−2", "step": "1", "rows": L(Pt("−2", "0"), Pt("−1", "−3"), Pt("0", "−4"), Pt("1", "−3"), Pt("2", "0"))}),
        step(g, 5, "Zoom in or out. The view changes, but the function and its roots stay the same.",
             "The view was zoomed. The function and the two roots are unchanged.",
             "graph.view.zoom", ui_action=ui("view_change", change="zoom"),
             expect=[{"field": "roots", "unchangedFrom": "s3"}]),
        step(g, 6, "Open the export preview for the plot. It lists what the picture will contain. Saving a file is your choice.",
             "The export preview lists the curve, the view window and the axis labels. No file was saved.",
             "export.preview",
             commands=[cmd("export.preview", {"target": "graph.plot", "formats": ["svg", "png"]})],
             expect=[{"field": "filesWritten", "equals": 0}],
             depends=["V4-08"], help_id="help.export-center"),
        step(g, 7, "That is the end of this guide. Your own graph slots were not changed.",
             "Guide finished. Your own graph slots were not changed.",
             "guide.finish", ui_action=ui("finish"), expect=FIN),
    ],
})

# 4 Geometry & 3D ------------------------------------------------------------
g = "geometry3d"
R.append({
    "id": "guide.geometry-3d",
    "recipeVersion": 1,
    "minAppVersion": "4.0.0",
    "titleKey": s("v4guide.geometry3d.title", "Geometry & 3D"),
    "summaryKey": s("v4guide.geometry3d.summary", "Build a right triangle, move a point and watch the measurements follow, then slice a sphere with a flat plane."),
    "workspace": "geometry",
    "workspacesUsed": ["geometry", "graph3d"],
    "platforms": ALL,
    "desktopOnly": False,
    "designTargetMinutes": 2.5,
    "prerequisites": ["guide.agy-basics"],
    "prerequisitesAreAdvisory": True,
    "dependsOnWorkPackages": ["V4-01", "V4-03"],
    "sampleProject": {"kind": "guide_scratch", "seedData": "none"},
    "learnKeys": [
        s("v4guide.geometry3d.learn1", "Points you build from other objects follow them when you drag."),
        s("v4guide.geometry3d.learn2", "Rotating a 3D view does not change the model."),
        s("v4guide.geometry3d.learn3", "A slice of a sphere can be a circle, a single point or nothing."),
    ],
    "steps": [
        step(g, 1, "Open Geometry. Draw the free points {{a}}, {{b}} and {{c}}, then select them in order to make a triangle.",
             "Triangle with corners at (0, 0), (4, 0) and (0, 3).",
             "geometry.canvas",
             commands=[cmd("geometry.define", {"project": "guide_scratch", "points": {"A": ["0", "0"], "B": ["4", "0"], "C": ["0", "3"]}, "polygon": ["A", "B", "C"]})],
             values={"a": Pt("0", "0", label="A"), "b": Pt("4", "0", label="B"), "c": Pt("0", "3", label="C")}, help_id="help.geometry"),
        step(g, 2, "Measure the sides, the angle at A and the area. You get {{sides}}, {{angle}} and an area of {{area}}.",
             "Side AB 4, side AC 3, side BC 5. Angle at A 90 degrees. Area 6.",
             "geometry.measurements",
             commands=[cmd("geometry.measure", {"lengths": ["AB", "AC", "BC"], "angle": "BAC", "area": "ABC"})],
             expect=[{"field": "AB", "approxEquals": "4", "relTol": "1e-12", "checkId": "triangle-3-4-5"},
                     {"field": "AC", "approxEquals": "3", "relTol": "1e-12", "checkId": "triangle-3-4-5"},
                     {"field": "BC", "approxEquals": "5", "relTol": "1e-12", "checkId": "triangle-3-4-5"},
                     {"field": "angleBAC", "approxEquals": "90", "relTol": "1e-12", "unit": "deg", "checkId": "triangle-3-4-5"},
                     {"field": "area", "approxEquals": "6", "relTol": "1e-12", "checkId": "triangle-3-4-5"}],
             values={"sides": L("AB = 4", "AC = 3", "BC = 5"), "angle": "∠BAC = 90°", "area": "6"}),
        step(g, 3, "Move C to {{c2}}: drag it, or type its new coordinates in the point's X and Y fields. The measurements follow: {{bc2}} and an area of {{area2}}.",
             "Point C moved to (0, 6). Side BC is now about 7.21. Area 12. The angle at A is still 90 degrees.",
             "geometry.point.C",
             commands=[cmd("geometry.define", {"project": "guide_scratch", "points": {"C": ["0", "6"]}})],
             expect=[{"field": "BC", "approxEquals": "sqrt(52)", "relTol": "1e-12", "checkId": "triangle-4-6"},
                     {"field": "area", "approxEquals": "12", "relTol": "1e-12", "checkId": "triangle-4-6"},
                     {"field": "angleBAC", "approxEquals": "90", "relTol": "1e-12", "unit": "deg", "checkId": "triangle-4-6"}],
             values={"c2": Pt("0", "6"), "bc2": "BC = √52 ≈ 7.2111", "area2": "12"}),
        step(g, 4, "Open 3D Graph. Add a sphere with centre {{centre}} and radius {{r}}.",
             "A sphere of radius 5 centred at the origin.",
             "graph3d.objects.slot1",
             commands=[cmd("graph3d.define", {"project": "guide_scratch", "slot": 1, "type": "sphere", "center": ["0", "0", "0"], "radius": "5"})],
             values={"centre": Pt("0", "0", "0"), "r": "5"}, help_id="help.graph3d"),
        step(g, 5, "Choose Cross Z and enter {{z}}. The section is the circle {{circle}}: radius {{radius}}, area {{area}}.",
             "Slice at z equals 3. The section is a circle of radius 4 and area 16 pi, about 50.27.",
             "graph3d.slice",
             commands=[cmd("graph3d.slice", {"slot": 1, "axis": "z", "value": "3"})],
             expect=[{"field": "sectionKind", "equals": "circle", "checkId": "sphere-slice-z3"},
                     {"field": "sectionRadius", "approxEquals": "4", "relTol": "1e-12", "checkId": "sphere-slice-z3"},
                     {"field": "sectionArea", "approxEquals": "16π", "relTol": "1e-12", "checkId": "sphere-slice-z3"},
                     {"field": "sectionAreaExact", "equals": "16π", "checkId": "sphere-slice-z3"}],
             values={"z": "z = 3", "circle": "x² + y² = 16", "radius": "4", "area": "16π ≈ 50.27"}),
        step(g, 6, "Move the slice to {{zTangent}}: the plane only touches the sphere at one point. At {{zEmpty}} there is no section at all.",
             "At z equals 5 the section is a single point. At z equals 6 the section is empty.",
             "graph3d.slice",
             commands=[cmd("graph3d.slice", {"slot": 1, "axis": "z", "value": "5"}), cmd("graph3d.slice", {"slot": 1, "axis": "z", "value": "6"})],
             expect=[{"field": "sectionKind", "equals": "point", "checkId": "sphere-slice-z5"},
                     {"field": "sectionKind", "equals": "empty", "checkId": "sphere-slice-z6"}],
             values={"zTangent": "z = 5", "zEmpty": "z = 6"}),
        step(g, 7, "Rotate the view. The picture turns, but the sphere and the slice values stay the same.",
             "The view rotated. The sphere and the slice values are unchanged.",
             "graph3d.view", ui_action=ui("view_change", change="rotate"),
             expect=[{"field": "model", "unchangedFrom": "s6"}]),
        step(g, 8, "That is the end of this guide. Your own geometry and 3D graphs were not changed.",
             "Guide finished. Your own geometry and 3D graphs were not changed.",
             "guide.finish", ui_action=ui("finish"), expect=FIN),
    ],
})

# 5 Data & statistics --------------------------------------------------------
g = "dataStats"
R.append({
    "id": "guide.data-statistics",
    "recipeVersion": 1,
    "minAppVersion": "4.0.0",
    "titleKey": s("v4guide.dataStats.title", "Data & statistics"),
    "summaryKey": s("v4guide.dataStats.summary", "Enter a small dataset, summarise it with frequencies, fit a straight line and look at what the line misses."),
    "workspace": "statistics",
    "workspacesUsed": ["statistics"],
    "platforms": ALL,
    "desktopOnly": False,
    "designTargetMinutes": 2.5,
    "prerequisites": ["guide.agy-basics"],
    "prerequisitesAreAdvisory": True,
    "dependsOnWorkPackages": ["V4-01", "V4-03"],
    "sampleProject": {"kind": "guide_scratch", "seedData": "guide-sample-lists", "note": "Uses its own sample list file; the user's six Statistics files are never opened or changed."},
    "learnKeys": [
        s("v4guide.dataStats.learn1", "A frequency list says how many times each value counts."),
        s("v4guide.dataStats.learn2", "Population and sample standard deviation divide by different numbers."),
        s("v4guide.dataStats.learn3", "A fitted line is a summary. The leftovers (residuals) show what it misses."),
    ],
    "steps": [
        step(g, 1, "Open Statistics. The guide has its own sample file. Enter the values {{values}} in List 1 and the frequencies {{freq}} in List 2.",
             "List 1 holds 2, 4 and 6. List 2 holds the frequencies 1, 2 and 1.",
             "statistics.lists", ui_action=ui("enter_data", lists={"List 1": ["2", "4", "6"], "List 2": ["1", "2", "1"]}),
             values={"values": L("2", "4", "6", braces=True), "freq": L("1", "2", "1", braces=True)}, help_id="help.statistics"),
        step(g, 2, "Run a one-variable summary with List 2 as the frequency. You get {{n}}, {{mean}}, {{popSd}} and {{sampleSd}}.",
             "Count 4. Mean 4. Population standard deviation about 1.414. Sample standard deviation about 1.633.",
             "statistics.summary",
             commands=[cmd("statistics.analyze", {"kind": "one_variable", "data": "List 1", "frequency": "List 2"})],
             expect=[{"field": "n", "equals": "4", "checkId": "weighted-summary"}, {"field": "mean", "equals": "4", "checkId": "weighted-summary"},
                     {"field": "populationSd", "approxEquals": "sqrt(2)", "relTol": "1e-12", "checkId": "weighted-summary"},
                     {"field": "sampleSd", "approxEquals": "sqrt(8/3)", "relTol": "1e-12", "checkId": "weighted-summary"}],
             values={"n": "n = 4", "mean": "x̄ = 4", "popSd": "σ = √2 ≈ 1.414", "sampleSd": "s = √(8/3) ≈ 1.633"}),
        step(g, 3, "Enter the paired data X = {{x}} in List 3 and Y = {{y}} in List 4, then draw a scatter plot.",
             "Scatter plot of five points: (1, 2), (2, 4), (3, 5), (4, 4) and (5, 5).",
             "statistics.chart", ui_action=ui("enter_data", lists={"List 3": ["1", "2", "3", "4", "5"], "List 4": ["2", "4", "5", "4", "5"]}),
             values={"x": L("1", "2", "3", "4", "5", braces=True), "y": L("2", "4", "5", "4", "5", braces=True)}),
        step(g, 4, "In Regression, choose List 3 for X, List 4 for Y and the straight-line model {{model}}. The fitted line is {{line}} with {{r2}}. At x = {{xp}} it predicts {{yp}}.",
             "Fitted line y equals 2.2 plus 0.6 x. R squared 0.6. Prediction at x equals 6 is 5.8.",
             "statistics.regression",
             commands=[cmd("statistics.analyze", {"kind": "regression", "model": "linearABx", "x": "List 3", "y": "List 4", "predictAt": "6", "residualList": "List 5"})],
             expect=[{"field": "intercept", "equals": "2.2", "checkId": "linreg-5pt"}, {"field": "slope", "equals": "0.6", "checkId": "linreg-5pt"},
                     {"field": "r2", "equals": "0.6", "checkId": "linreg-5pt"}, {"field": "prediction", "equals": "5.8", "checkId": "linreg-5pt"}],
             values={"model": "a + bx", "line": "ŷ = 2.2 + 0.6x", "r2": "r² = 0.6", "xp": "6", "yp": "5.8"}),
        step(g, 5, "Open List 5, where the residuals (observed minus predicted) were saved: {{res}}. They add up to zero.",
             "List 5 holds the residuals minus 0.8, 0.6, 1, minus 0.6 and minus 0.2. Their sum is zero.",
             "statistics.regression.residuals", ui_action=ui("open_panel", panel="List 5"),
             expect=[{"field": "residuals", "approxEquals": ["-0.8", "0.6", "1", "-0.6", "-0.2"], "absTol": "1e-12", "checkId": "linreg-5pt"}],
             values={"res": L("−0.8", "0.6", "1", "−0.6", "−0.2", braces=True)}),
        step(g, 6, "Five points are a small sample, and a straight line is an assumption. A good fit does not show that one thing causes the other. That is the end of this guide.",
             "Guide finished. Your own Statistics files were not changed.",
             "guide.finish", ui_action=ui("finish"), expect=FIN),
    ],
})

# 6 Scientific practice ------------------------------------------------------
g = "sciPractice"
R.append({
    "id": "guide.scientific-practice",
    "recipeVersion": 1,
    "minAppVersion": "4.0.0",
    "titleKey": s("v4guide.sciPractice.title", "Scientific practice"),
    "summaryKey": s("v4guide.sciPractice.summary", "Calculate with units, keep temperatures and temperature differences apart, carry a measurement uncertainty and check the answer a second way."),
    "workspace": "quantities-uncertainty",
    "workspacesUsed": ["units", "quantities-uncertainty"],
    "platforms": ALL,
    "desktopOnly": False,
    "designTargetMinutes": 3,
    "prerequisites": ["guide.agy-basics"],
    "prerequisitesAreAdvisory": True,
    "dependsOnWorkPackages": ["V4-01", "V4-02", "V4-03", "V4-09"],
    "availability": "upcoming_v4: steps 3 to 6 need the v4 science engine (branch duet/v4-science-uncertainty, not merged) and v4 receipts (V4-02). Do not ship this guide until both are merged and qualified.",
    "sampleProject": {"kind": "guide_scratch", "seedData": "none"},
    "learnKeys": [
        s("v4guide.sciPractice.learn1", "Some conversions are exact by definition."),
        s("v4guide.sciPractice.learn2", "A temperature and a temperature difference are different things."),
        s("v4guide.sciPractice.learn3", "An uncertainty result depends on stated assumptions, such as independent inputs."),
    ],
    "steps": [
        step(g, 1, "Open Units, choose Length and convert {{in}}. The answer {{out}} is exact, because a kilometre is defined as a thousand metres.",
             "1 kilometre converts to exactly 1000 metres.",
             "units.length",
             commands=[cmd("units.convert", {"value": "1", "from": "km", "to": "m"})],
             expect=[{"field": "value", "equals": "1000", "exact": True, "checkId": "km-to-m"}],
             values={"in": "1 km", "out": "1000 m"}, help_id="help.units"),
        step(g, 2, "Choose Temperature and convert {{t}}. You get {{k}}. This is a temperature on a scale, so the offset applies.",
             "0 degrees Celsius converts to 273.15 kelvin.",
             "units.temperature",
             commands=[cmd("units.convert", {"value": "0", "from": "degC", "to": "K"})],
             expect=[{"field": "value", "equals": "273.15", "exact": True, "checkId": "degc-to-k"}],
             values={"t": "0 °C", "k": "273.15 K"}),
        step(g, 3, "Open Quantities. A temperature difference of {{d}} equals {{dk}}: a change has no offset. Adding a length to a time is refused, and so is dividing one Celsius temperature by another, because that scale has an arbitrary zero. Use kelvin for ratios.",
             "A difference of 1 degree Celsius equals 1 kelvin. Adding metres to seconds gives a units error. Dividing two Celsius temperatures gives an error that suggests kelvin.",
             "quantities.input",
             commands=[cmd("quantity.evaluate", {"expression": "1 degC_diff", "to": "K"}), cmd("quantity.evaluate", {"expression": "1 m + 1 s"}), cmd("quantity.evaluate", {"expression": "(30 degC_abs) / (15 degC_abs)"})],
             expect=[{"field": "value", "equals": "1", "unit": "K", "checkId": "delta-degc-to-k"},
                     {"field": "error.code", "category": "incompatible_dimensions"},
                     {"field": "error.code", "category": "affine_scaling", "decision": "D-002"}],
             values={"d": "1 °C", "dk": "1 K"}, depends=["V4-09"], help_id="help.quantities-uncertainty"),
        step(g, 4, "Enter a rectangle with sides {{a}} and {{b}}. The inputs are treated as independent unless you choose Some inputs are linked; leave that off here. The area is {{area}} with a standard uncertainty of {{u}}.",
             "Area 12 square metres. Standard uncertainty about 0.0721 square metres, assuming independent inputs and a first-order method.",
             "uncertainty.inputs",
             commands=[cmd("uncertainty.propagate", {"model": "a*b", "inputs": {"a": {"value": "3", "u": "0.01", "unit": "m"}, "b": {"value": "4", "u": "0.02", "unit": "m"}}, "correlation": "identity", "correlationSource": "default_independent_D-001", "method": "first_order"})],
             expect=[{"field": "value", "equals": "12", "unit": "m^2", "checkId": "area-uncertainty"},
                     {"field": "standardUncertainty", "approxEquals": "sqrt(0.0052)", "relTol": "1e-30", "unit": "m^2", "checkId": "area-uncertainty"},
                     {"field": "coverageClaim", "equals": None}],
             values={"a": "a = 3 m ± 0.01 m", "b": "b = 4 m ± 0.02 m", "area": "12 m²", "u": "√0.0052 m² ≈ 0.0721 m²"}, depends=["V4-09"]),
        step(g, 5, "Open the calculation record (receipt). It lists the method, the number type, the stated assumptions, the unit table version and any warnings.",
             "The receipt shows the method first order, independent inputs, the unit table version, and that no nonlinearity warning applies.",
             "receipt.panel",
             commands=[cmd("receipt.get", {"of": "s4"})],
             expect=[{"field": "assumptions", "contains": "independent_inputs"}, {"field": "correlationUsed", "equals": False},
                     {"field": "warnings", "excludes": "linearization_inadequate"}, {"field": "unknownFieldsShownAsUnknown", "equals": True}],
             depends=["V4-02", "V4-09"], help_id="help.projects-receipts"),
        step(g, 6, "Check it a second way: ({{ta}})² + ({{tb}})² = {{sum}}, and its square root is the same {{u}}. A check you can redo by hand is worth having. That is the end of this guide.",
             "Hand check: 0.04 squared plus 0.06 squared is 0.0052. Its square root matches the result. Guide finished.",
             "uncertainty.check", ui_action=ui("finish"),
             expect=[{"field": "standardUncertainty", "approxEquals": "sqrt(0.0052)", "relTol": "1e-30", "checkId": "area-uncertainty"}] + FIN,
             values={"ta": "4 × 0.01", "tb": "3 × 0.02", "sum": "0.0052", "u": "≈ 0.0721 m²"}),
    ],
})

# 7 Agent Control ------------------------------------------------------------
g = "agentControl"
R.append({
    "id": "guide.agent-control",
    "recipeVersion": 1,
    "minAppVersion": "4.0.0",
    "titleKey": s("v4guide.agentControl.title", "Agent Control"),
    "summaryKey": s("v4guide.agentControl.summary", "See how an outside AI assistant could work with the calculator only after you allow it, only in a demo project, and only with your approval for each change."),
    "workspace": "agent-control",
    "workspacesUsed": ["agent-control", "graph3d"],
    "platforms": ["desktop"],
    "desktopOnly": True,
    "desktopOnlyReason": "AI access through the command line or MCP and live control are native desktop features. The web and phone app do not show this guide.",
    "designTargetMinutes": 2.5,
    "prerequisites": ["guide.geometry-3d"],
    "prerequisitesAreAdvisory": True,
    "dependsOnWorkPackages": ["V4-01", "V4-02", "V4-03", "V4-05", "V4-06"],
    "availability": "upcoming_v4: needs the command registry (V4-01), receipts (V4-02), the project store (V4-03), the desktop CLI/MCP adapter (V4-05) and live control (V4-06). The guide plays back a recorded session through the same command service, so no AI model, account or network is needed.",
    "sampleProject": {"kind": "guide_demo", "seedData": "none", "note": "A separate demo project. Agent access stays off for every other project."},
    "learnKeys": [
        s("v4guide.agentControl.learn1", "AI access is off unless you turn it on."),
        s("v4guide.agentControl.learn2", "You see a preview of every change before it happens."),
        s("v4guide.agentControl.learn3", "You can pause or take back access at any moment."),
    ],
    "steps": [
        step(g, 1, "Open Agent Control. Access is off. The guide uses a separate demo project and plays back a recorded assistant session. No AI model or network is used.",
             "Agent access is off. A demo project is ready.",
             "agent.settings.access", ui_action=ui("navigate", workspace="agent-control"),
             help_id="help.agent-control"),
        step(g, 2, "Allow access for the demo project only, with permission to read, to propose drafts and to present views. Your other projects stay closed to it.",
             "Access is on for the demo project only, with read, draft and view permission.",
             "agent.grant", ui_action=ui("grant", project="guide_demo", permissions=["project.read", "project.draft", "view.present"]),
             expect=[{"field": "grant.scope", "equals": "demo_project_only"}]),
        step(g, 3, "The assistant proposes a plan: a sphere of radius {{r}} and a slice at {{z}}. Read the preview. Nothing has changed yet.",
             "Preview of a proposed change: add a sphere of radius 5 and slice it at z equals 3. Nothing has changed yet.",
             "agent.plan.preview",
             commands=[cmd("plan.preview", {"project": "guide_demo"})],
             expect=[{"field": "projectChanged", "equals": False}],
             values={"r": "5", "z": "z = 3"}),
        step(g, 4, "Approve the plan. The demo project now shows the section: radius {{radius}}, area {{area}}, with a calculation record.",
             "Plan approved. The section has radius 4 and area 16 pi. A calculation record was saved in the demo project.",
             "agent.plan.apply",
             commands=[cmd("plan.apply", {"project": "guide_demo"}), cmd("receipt.get", {"of": "latest"})],
             expect=[{"field": "sectionRadius", "approxEquals": "4", "relTol": "1e-12", "checkId": "sphere-slice-z3"},
                     {"field": "sectionAreaExact", "equals": "16π", "checkId": "sphere-slice-z3"}],
             values={"radius": "4", "area": "16π"}),
        step(g, 5, "While the assistant animates the camera, press Pause, then Revoke. It stops at once and cannot make further changes.",
             "Paused and revoked. The assistant can make no further changes.",
             "agent.revoke", ui_action=ui("revoke", project="guide_demo"),
             expect=[{"field": "writesAfterRevoke", "equals": 0}]),
        step(g, 6, "Press Undo to remove the assistant's change from the demo project. Agent access is off again.",
             "The change was undone. Agent access is off again.",
             "guide.undo",
             commands=[cmd("project.undo", {"project": "guide_demo"})],
             expect=[{"field": "agentAccess", "equals": "off"}]),
        step(g, 7, "That is the end of this guide. Your own projects were not changed, and the assistant has no access.",
             "Guide finished. Your own projects were not changed, and the assistant has no access.",
             "guide.finish", ui_action=ui("finish"), expect=[{"field": "agentAccess", "equals": "off"}] + FIN),
    ],
})

POLICY = {
    "progress": {
        "storedAs": "guide_state",
        "fields": ["recipeId", "recipeVersion", "stepId", "mode", "updatedAt"],
        "rule": "Progress is saved separately from projects, history, memory, lists and settings. If the recipe version changes, that guide restarts at step 1.",
    },
    "reset": {
        "rule": "Reset clears guide progress only (A4-038). It never touches user projects, history, memory, lists, notes or settings. Starting a guide again uses a fresh sample project; the old sample project is removed then, unless the user saved a copy of it.",
    },
    "undo": {
        "rule": "Back and Undo inside a guide act only on the guide's sample project. They never undo the user's own work.",
    },
    "sandbox": {
        "rule": "Every guide runs in its own sample project (guide_scratch or guide_demo). At the end the user may choose Save a copy, which creates a new named project; it never overwrites an existing one.",
    },
    "interruption": {
        "rule": "If a guide is interrupted (app closed, crash, platform switch), only its own progress is saved. On return the user can resume, restart or leave.",
    },
    "modes": ["interactive", "guided", "demo_playback", "reference"],
    "modesNote": "Interactive: the user performs the step and the guide checks it. Guided: the guide shows the instruction and checks the result. Demo playback: the guide replays the step's commands through the same command service and performs its uiAction (navigation, data entry, key presses, view changes, grants) through the interface, so every step can be replayed and checked. Reference: links to the help page only.",
    "firstRun": "A first-launch choice offers Start calculating, Take a short tour, or Explore scientific workspaces. It is optional, never blocks the app and asks for no account or AI consent.",
    "themes": "Highlights, diagrams and pictures in a guide must work in all three themes (Terminal, Daylight, Retro), in the device theme and in high contrast. Highlights use the theme's own focus and accent tokens, never a fixed colour, and meet WCAG 2.2 AA contrast (4.5:1 for text, 3:1 for the highlight outline against its background) in every theme.",
    "accessibility": "Every step has alternative text. Nothing relies on hover, colour, dragging or animation alone; every drag has a typed or single-tap alternative (WCAG 2.2 SC 2.5.7). Highlights and check results are announced to screen readers as status messages (SC 4.1.3). Respects reduced motion. All 12 languages, with right-to-left layout for Arabic; recipe ids and canonical maths stay the same in every language.",
    "dataPolicy": "Guides use synthetic examples only and never copy the user's history, lists or projects into a tour.",
    "timing": "designTargetMinutes is a design aim, not a forced timer.",
    "values": "A plain value is canonical text: numbers use a period as the decimal point and ASCII digits, and the app reformats every number in it for the user's locale (decimal separator, digit shapes such as Arabic-Indic) at display time. A value with several numbers is typed instead: a list ({type: list, items}), a point ({type: point, coords, label}) or a matrix ({type: matrix, rows}), so the app can choose the locale's list separator and keep each item's reading order left to right inside right-to-left text.",
    "comparison": "approxEquals always states relTol or absTol. Binary64 results (geometry, graphs, statistics) are compared with a tolerance, never with exact text, and the runner compares the full value before any display rounding.",
}

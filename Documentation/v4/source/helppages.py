# Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.
# Authoring source: help pages. Imports S/s from guides.py.
from guides import S, s, L, Pt
from why import WHY, WHY_BASIS

ALL = ["desktop", "web", "tablet", "phone"]
SECTIONS = ["what", "how", "example", "method", "why", "limits", "export"]

for sec, txt in [("what", "What it does"), ("how", "How to use"), ("example", "Example"),
                 ("method", "Method and assumptions"), ("why", "Why it works this way"), ("limits", "Result and limits"),
                 ("export", "Export"), ("related", "Related tools")]:
    s("v4help.heading." + sec, txt)

P = []


def page(hid, slug, workspace, status, title, texts, related, commands, values=None,
         platforms=None, desktop_only=False, checks=None, depends=None, note=None):
    texts = dict(texts, why=WHY[hid])
    assert set(texts) == set(SECTIONS), hid
    pg = {
        "helpId": hid,
        "workspace": workspace,
        "status": status,
        "platforms": platforms or ALL,
        "desktopOnly": desktop_only,
        "titleKey": s("v4help.%s.title" % slug, title),
        "sections": {sec: s("v4help.%s.%s" % (slug, sec), texts[sec]) for sec in SECTIONS},
        "relatedHelpIds": related,
        "commandIds": commands,
        "whyBasis": WHY_BASIS[hid],
    }
    if values:
        pg["values"] = values
    if checks:
        pg["checkIds"] = checks
    if depends:
        pg["dependsOnWorkPackages"] = depends
    if note:
        pg["note"] = note
    P.append(pg)


SH = "shipped_v3"
UP = "upcoming_v4"

page("help.standard", "standard", "standard", SH, "Standard calculator", {
    "what": "Everyday arithmetic, run as you type, with a percent key and a shared memory bank.",
    "how": "Type digits and operators, then press equals. Press equals again to repeat the last operation. Use MS to store a result and MR to recall it.",
    "example": "{{sum}} gives {{five}}. {{pctIn}} gives {{pctOut}}: the percent key takes ten percent of the first amount before adding.",
    "method": "Decimal arithmetic with up to 34 significant digits, so amounts such as 0.1 are stored exactly.",
    "limits": "Results are rounded to 34 significant digits. Dividing by zero shows an error; clear the entry and enter a nonzero divisor.",
    "export": "Copy the result or its steps, or send it to Percentage or Scientific with Use result in. History can be exported as JSON or CSV.",
}, ["help.percentage", "help.history-memory", "help.scientific-pro"], ["standard.calculate"],
    values={"sum": "2 + 3", "five": "5", "pctIn": "200 + 10%", "pctOut": "220"}, checks=["std-2-plus-3", "std-200-plus-10pct"])

page("help.percentage", "percentage", "percentage", SH, "Percentage", {
    "what": "Eight percentage calculations: percentage change, a percent of a number, what percent one number is of another, discount, finding the original amount, markup and margin, tax, and tip.",
    "how": "Choose the calculation that matches your question, enter the amounts in the order the form shows, then read the result and its working steps.",
    "example": "Change from {{old}} to {{new}} is {{change}}. Markup and margin differ: a cost of {{cost}} sold at {{price}} is a {{markup}} markup but a {{margin}} margin.",
    "method": "Decimal arithmetic to 34 significant digits, rounded to nearest with ties to even. Percentage change divides the difference by the original amount, so the order of the two amounts matters.",
    "limits": "A change from an original amount of zero is undefined and shows an error. Rounded displays are for reading; the stored value keeps full precision.",
    "export": "Copy the result or the working steps.",
}, ["help.standard", "help.financial"], ["percent.calculate"],
    values={"old": "80", "new": "100", "change": "+25%", "cost": "80", "price": "100", "markup": "25%", "margin": "20%"},
    checks=["pct-change-80-100", "markup-margin"])

page("help.date", "date", "date", SH, "Date and countdown", {
    "what": "Date arithmetic, elapsed time, age, ISO week numbers, business days and saved countdowns.",
    "how": "Choose a mode and enter the dates. For business days, first choose the first weekday, the weekend days and a holiday region, and add any local closures.",
    "example": "{{start}} plus one month is {{end}}: when the day does not exist in the target month, the result moves to the last day of that month.",
    "method": "Calendar arithmetic on civil dates. A live countdown measures from your device clock; a saved countdown with a custom start can be reproduced.",
    "limits": "Dates from {{lo}} to {{hi}}. Regional holiday presets cover {{years}}. Tabular Islamic holiday estimates can be adjusted by up to two days, because the actual dates depend on local announcements.",
    "export": "Copy the result.",
}, ["help.financial", "help.history-memory"], ["date.calculate"],
    values={"start": "2024-01-31", "end": "2024-02-29", "lo": "0001-01-01", "hi": "9999-12-31", "years": "1900–2199"},
    checks=["date-month-end"])

page("help.programmer", "programmer", "programmer", SH, "Programmer", {
    "what": "Whole-number work in hexadecimal, decimal, octal and binary, with bit flips, shifts, rotations and logic operations.",
    "how": "Choose the word size (8, 16, 32 or 64 bits) before entering a number. The four readouts show the same bit pattern in each base.",
    "example": "In 8-bit mode, {{hex}} has all eight bits set: {{unsigned}} unsigned, {{signed}} signed. XNOR of {{a}} and {{b}} gives {{xnor}}.",
    "method": "Two's complement integers of the chosen width. Logical right shift fills with zeros; arithmetic right shift copies the sign bit.",
    "limits": "Whole numbers only, within the chosen word size. Results wrap around at the word size, as they do in hardware.",
    "export": "Copy any of the four readouts.",
}, ["help.standard"], ["programmer.calculate"],
    values={"hex": "FF", "unsigned": "255", "signed": "−1", "a": "0F", "b": "33", "xnor": "C3"}, checks=["prog-ff", "prog-xnor"])

page("help.units", "units", "units", SH, "Unit converters", {
    "what": "Conversions within twelve families: length, mass, temperature, area, volume, speed, time, data, energy, power, pressure and angle.",
    "how": "Choose a family, the source unit and the target unit, then enter the value. Swap the units to check the reverse conversion.",
    "example": "{{inch}} is exactly {{metres}}. {{cold}} is also {{coldF}}, the one temperature where the two scales meet.",
    "method": "Conversion factors come from unit definitions, so many are exact, such as the inch, the pound and the kilowatt-hour. Temperature uses an offset as well as a scale factor.",
    "limits": "Units from different families cannot be converted into each other. Data units keep KB (1000 bytes; the SI symbol is kB) separate from KiB (1024 bytes).",
    "export": "Copy the result, or use Copy canonical for the value in the family's base unit.",
}, ["help.database", "help.quantities-uncertainty"], ["units.convert"],
    values={"inch": "1 in", "metres": "0.0254 m", "cold": "−40 °C", "coldF": "−40 °F"}, checks=["unit-inch", "unit-minus-40"])

page("help.graphing", "graphing", "graphing", SH, "Graphing", {
    "what": "A graphing workspace for up to six y = f(x) curves, with trace, roots, intersections and a table of values.",
    "how": "Enter a function in a slot and draw. Use trace to read points, and the solve tools to find roots and intersections. Open the table to read values at chosen steps.",
    "example": "{{curve}} has its lowest point at {{vertex}} and crosses zero at {{roots}}.",
    "method": "The curve is drawn from sampled points using binary64 numbers. Roots and intersections are found numerically inside the visible window.",
    "limits": "A drawing can hide very narrow features between sample points. A root outside the window is not found; widen the window and solve again. The table holds up to 200 rows.",
    "export": "Save the plot as SVG or PNG, or copy the table as CSV. Copied cells are protected so a spreadsheet does not run them as formulas.",
}, ["help.graph-table", "help.equation"], ["graph.define", "graph.analyze"],
    values={"curve": "y = x² − 4", "vertex": Pt("0", "−4"), "roots": L("x = −2", "x = 2")}, checks=["parabola-vertex", "parabola-roots"])

page("help.scientific-pro", "scientificPro", "scientific-pro", SH, "Scientific Pro instrument", {
    "what": "A scientific instrument with an app launcher. Its apps include Calculate, Statistics, Distribution, Spreadsheet, Graph & Table, Dynamic graph, Conic, Param and Polar, Recursion, Equation, Inequality, Matrix and Vector, Database, Financial, Probability Simulation, 3D Graph and Geometry.",
    "how": "Press HOME to open the launcher, choose an app and press OK. EXE evaluates, the back key returns one level, SHIFT and ALPHA select the printed secondary legends, CATALOG lists functions and TOOLS lists operations for the current app.",
    "example": "HOME, then Calculate, then {{input}} and EXE gives {{result}}.",
    "method": "Three number types. Exact keeps supported symbolic results such as fractions and square roots. Decimal34 rounds to 34 significant digits. Graphs and statistical inference use binary64.",
    "limits": "Check the angle unit and Real or Complex mode on the status line before trusting a result. An unavailable error estimate is shown as unknown, never as zero.",
    "export": "Copy the screen text, capture the screen, or send results to lists and the spreadsheet where an app offers it.",
}, ["help.calculate", "help.trust-center"], ["scientific.calculate"],
    values={"input": "1/3 + 1/6", "result": "1/2"}, checks=["frac-1-3-plus-1-6"])

page("help.calculate", "calculate", "calculate", SH, "Calculate", {
    "what": "The main calculation screen: fractions, roots, powers, functions, complex numbers, integrals and a history you can edit.",
    "how": "Enter an expression and press EXE. By default FORMAT switches between exact and decimal display and SHIFT and EXE asks for a decimal approximation; Settings can swap these two keys. Editing a history entry updates later answers that use Ans.",
    "example": "{{fracIn}} = {{fracOut}}. In Complex mode, {{cIn}} = {{cOut}}. {{intIn}} ≈ {{intOut}}.",
    "method": "Exact where the result is supported symbolically; otherwise decimal34. Numerical integrals and solvers are approximations.",
    "limits": "In Real mode, the square root of a negative number is a domain error. For an improper integral, split the interval at known trouble spots: on [0, 1], 1/√x integrates to 2, while 1/x diverges.",
    "export": "Copy the result or the screen text.",
}, ["help.scientific-pro", "help.equation"], ["scientific.calculate"],
    values={"fracIn": "1/3 + 1/6", "fracOut": "1/2", "cIn": "(3 + 4i) ÷ (1 − 2i)", "cOut": "−1 + 2i", "intIn": "∫₀¹ x² dx", "intOut": "0.3333333333"},
    checks=["frac-1-3-plus-1-6", "complex-div", "int-x2"])

page("help.statistics", "statistics", "statistics", SH, "Statistics and Data Lab", {
    "what": "Lists of data, one- and two-variable summaries, regression, charts, tests and confidence intervals.",
    "how": "Choose one of six files and one of its 26 lists, enter the data, then pick a calculation. In Regression, choose the X and Y lists, a model and an optional prediction point.",
    "example": "For {{data}}, the mean is {{mean}}. For X = {{x}} and Y = {{y}}, the fitted line is {{line}}.",
    "method": "Summaries and fits use binary64 numbers. Tests and intervals use the stated distribution and assumptions; the method you choose, such as Wilson or Clopper–Pearson for a proportion, is part of the result.",
    "limits": "A test result depends on its assumptions, such as independent samples or a known population deviation. A good fit does not show that one thing causes another.",
    "export": "Export a file as CSV with a comma or semicolon separator. Save a fitted equation to an empty graph slot or residuals to an empty list. A CSV import replaces the selected file, so export first to keep a copy.",
}, ["help.distribution", "help.spreadsheet", "help.graph-table"], ["statistics.analyze"],
    values={"data": L("1", "2", "3", "4"), "mean": "2.5", "x": L("1", "2", "3", "4", braces=True), "y": L("3", "5", "7", "9", braces=True), "line": "ŷ = 2x + 1"},
    checks=["mean-1-4", "linreg-4pt"])

page("help.distribution", "distribution", "distribution", SH, "Distribution", {
    "what": "Probabilities, densities and inverse lookups for common distributions, including normal, Student t, chi-squared, F, binomial, Poisson, geometric and hypergeometric.",
    "how": "Choose a distribution and whether you want a density, a cumulative probability or an inverse lookup, then enter the parameters. A list of inputs gives a batch of results.",
    "example": "For the standard normal distribution, the probability of a value at or below {{z}} is {{phi}}.",
    "method": "Binary64 numerical methods for each distribution family, using incomplete beta and gamma functions. PCT accepts positive fractional degrees of freedom for chi-squared and F. For a discrete inverse, the answer is the smallest whole number whose cumulative probability reaches the target.",
    "limits": "Some results lose accuracy at extreme settings, such as very large degrees of freedom; the Trust Center lists the known cases and their status.",
    "export": "Copy results, or send a batch to a list.",
}, ["help.statistics", "help.trust-center"], ["distribution.calculate"],
    values={"z": "0", "phi": "0.5"}, checks=["phi-0"])

page("help.spreadsheet", "spreadsheet", "spreadsheet", SH, "Spreadsheet", {
    "what": "A small spreadsheet with formulas, ranges and charts.",
    "how": "Enter values and formulas in cells. Edit a source cell and evaluate again to update the cells that depend on it. Enter a range such as A1:B3 to chart it.",
    "example": "With {{a1}} and {{b1}}, the formula {{c1}} gives {{result}}.",
    "method": "Cells recalculate in dependency order using the same number types as Calculate.",
    "limits": "Up to 2048 occupied cells in A1:Z999.",
    "export": "Export CSV. A CSV import replaces the current sheet, so export first if you need a copy.",
}, ["help.statistics", "help.geometry", "help.database"], ["sheet.recalculate"],
    values={"a1": "A1 = 5", "b1": "B1 = 7", "c1": "C1 = A1 + B1", "result": "12"}, checks=["sheet-sum"])

page("help.graph-table", "graphTable", "graph-table", SH, "Graph & Table", {
    "what": "Graphs of functions, regions and curves linked to a table of values, with trace, solve tools and sketch tools.",
    "how": "Enter functions in the slots, draw them, then use TOOLS for trace and G-Solv for roots, minimums and intersections. Open the table and set a start and step.",
    "example": "{{curve}}: roots {{roots}}, lowest point {{vertex}}. A table from {{start}} with step {{step}} reads {{rows}}.",
    "method": "Curves are drawn from sampled binary64 points. Solve tools search numerically inside the current window.",
    "limits": "Graph & Table shares 20 graph slots with Dynamic graph. If a solution lies outside the window, widen the window and try again.",
    "export": "Copy table values, or send a fitted curve from Statistics into an empty slot.",
}, ["help.graphing", "help.dynamic-graph", "help.equation"], ["graph.define", "graph.analyze"],
    values={"curve": "y₁ = x² − 4", "roots": "x = ±2", "vertex": Pt("0", "−4"), "start": "−2", "step": "1", "rows": L(Pt("−2", "0"), Pt("−1", "−3"), Pt("0", "−4"), Pt("1", "−3"), Pt("2", "0"))},
    checks=["parabola-vertex", "parabola-roots", "parabola-table"])

page("help.dynamic-graph", "dynamicGraph", "dynamic-graph", SH, "Dynamic graph", {
    "what": "Shows how a curve changes as one coefficient varies.",
    "how": "Enter a function with coefficients such as A and B. Vary one while holding the others fixed, and watch which part of the curve moves.",
    "example": "In y = A·x² + B, changing B moves the curve up or down without changing its shape.",
    "method": "Each frame redraws the curve from sampled binary64 points.",
    "limits": "Shares 20 graph slots with Graph & Table.",
    "export": "Copy the current function or its values.",
}, ["help.graph-table"], ["graph.define", "graph.sweep"])

page("help.conic", "conic", "conic", SH, "Conic sections", {
    "what": "Circles, ellipses, parabolas and hyperbolas from templates, with their key features.",
    "how": "Choose a template, enter its coefficients and draw. Trace a point and check it in the defining equation.",
    "example": "For {{ellipse}}, the focus distance is {{c}} and the eccentricity is {{e}}.",
    "method": "Features come from the standard formulas for each conic form.",
    "limits": "Drawn outlines are sampled. Polar and parametric templates use the selected angle unit.",
    "export": "Copy the features or the screen text.",
}, ["help.param-polar", "help.graph-table"], ["graph.define", "graph.analyze"],
    values={"ellipse": "x²/25 + y²/9 = 1", "c": "c = 4", "e": "e = 0.8"}, checks=["ellipse-c-e"])

page("help.param-polar", "paramPolar", "param-polar", SH, "Parametric and polar graphs", {
    "what": "Curves given by x(t) and y(t), or by a radius r(θ), drawn together with ordinary graphs.",
    "how": "Choose Parametric or Polar, enter the functions and set the parameter interval, then draw and trace.",
    "example": "In radians, {{param}} for t from 0 to 2π draws the unit circle.",
    "method": "The curve is sampled across the parameter interval in binary64.",
    "limits": "The angle unit matters for polar curves and for parametric curves that use trigonometric functions. Too few samples can make a curve look jagged.",
    "export": "Copy the current definitions or the screen text.",
}, ["help.conic", "help.graph-table"], ["graph.define"],
    values={"param": L("x = cos t", "y = sin t")})

page("help.recursion", "recursion", "recursion", SH, "Recursion (sequences)", {
    "what": "Sequences defined by a rule, with tables, cobweb graphs and phase graphs.",
    "how": "Enter the rule and the starting terms, then open the table or a graph. For a cobweb graph, use a first-order rule with step 1.",
    "example": "The Fibonacci rule {{rule}} with {{start}} gives {{terms}}.",
    "method": "Terms are computed one after another from the rule.",
    "limits": "An explicit table can request up to 999 rows. Long runs can grow beyond the number range.",
    "export": "Copy the table or send terms to a list.",
}, ["help.spreadsheet"], ["recurrence.calculate"],
    values={"rule": "aₙ₊₂ = aₙ₊₁ + aₙ", "start": "a₁ = a₂ = 1", "terms": L("1", "1", "2", "3", "5", "8")}, checks=["fibonacci"])

page("help.equation", "equation", "equation", SH, "Equation solver", {
    "what": "Solves polynomial equations, systems of linear equations and general equations in one unknown.",
    "how": "Choose the equation type, enter the coefficients or the equation, and solve. In the general solver, set the other variables and an interval or starting value. Check both sides after solving.",
    "example": "{{cubic}} has the roots {{roots}}.",
    "method": "Polynomials up to degree 4 and linear systems use closed-form and exact methods. Degrees 5 and 6 use Aberth–Ehrlich iteration with polishing, which needs no starting guess from you. The general solver searches numerically and can miss closely spaced roots.",
    "limits": "A numerical search may not converge, for example when the answer is extremely large. Set the angle unit before solving a trigonometric equation.",
    "export": "Copy the solutions or store them in variables.",
}, ["help.inequality", "help.calculate", "help.graph-table"], ["equation.solve"],
    values={"cubic": "x³ − 6x² + 11x − 6 = 0", "roots": L("1", "2", "3")}, checks=["cubic-roots"])

page("help.inequality", "inequality", "inequality", SH, "Inequality solver", {
    "what": "Finds where a polynomial is above or below zero.",
    "how": "Choose the degree and the inequality sign, enter the coefficients and solve.",
    "example": "{{ineq}} holds for {{range}}.",
    "method": "Finds the polynomial's real roots, then tests the sign between them.",
    "limits": "Whether the end points are included depends on the sign you chose (< or ≤).",
    "export": "Copy the solution.",
}, ["help.equation"], ["equation.solve"],
    values={"ineq": "x² − 5x + 6 < 0", "range": "2 < x < 3"}, checks=["inequality"])

page("help.matrix-vector", "matrixVector", "matrix-vector", SH, "Matrix and vector", {
    "what": "Matrices and vectors: arithmetic, determinant, inverse, transpose, dot and cross products, including complex entries.",
    "how": "Store matrices in Mat A to Z and vectors in Vct A to Z, then use them in calculations. A matrix cell uses a row and column numbered from 1.",
    "example": "The determinant of {{m}} is {{det}}.",
    "method": "Real matrices up to 16 × 16. Row reduction uses exact fractions; inversion can fall back to decimal arithmetic. Complex matrices keep real and imaginary parts separately.",
    "limits": "A singular matrix has no inverse and shows an error. For a nearly singular matrix, a small leftover error in a check does not guarantee an accurate answer.",
    "export": "Copy a matrix or send it to the spreadsheet.",
}, ["help.calculate", "help.equation"], ["matrix.operate", "vector.operate"],
    values={"m": {"type": "matrix", "rows": [["1", "2"], ["3", "4"]]}, "det": "−2"}, checks=["det-2x2"])

page("help.database", "database", "database", SH, "Periodic table and constants", {
    "what": "The 118 elements and a table of physical constants, with values, units and uncertainties.",
    "how": "Open Database from HOME. Search an element by symbol, name or atomic number. Select a constant to read its value, unit and uncertainty, then insert it into Calculate or transfer it to a cell.",
    "example": "The speed of light in vacuum is exactly {{c}} by definition.",
    "method": "Constants come from CODATA 2022 (355 rows) and atomic weights from the 2021 IUPAC/CIAAW recommendations. The data files are checked against fixed fingerprints.",
    "limits": "A personal value you save replaces the published value only for you, and can be reset. Published values change when new editions appear.",
    "export": "Insert into Calculate, transfer to a spreadsheet cell, or transfer all 118 elements to the sheet.",
}, ["help.units", "help.quantities-uncertainty"], ["database.lookup"],
    values={"c": "299792458 m/s"}, checks=["speed-of-light"])

page("help.financial", "financial", "financial", SH, "Financial", {
    "what": "Simple and compound interest, cash flows, amortization, interest-rate conversion, cost and margin, depreciation, bonds and break-even.",
    "how": "Choose a mode and the value to solve. Enter money going out with a minus sign. For a loan, enter the number of periods, the rate, the present and future values and the payment timing, then solve for the payment.",
    "example": "A nominal rate of {{nominal}} compounded {{times}} times a year is an effective rate of {{eff}}.",
    "method": "Standard time-value-of-money formulas. Internal rate of return is found by numerical search.",
    "limits": "With three cash flows, IRR picks the valid rate closest to zero. Longer lists use a sign-change search that can miss rates. Results are not financial advice.",
    "export": "Copy results; amortization and depreciation schedules can be read as tables and charts.",
}, ["help.percentage", "help.date"], ["finance.calculate"],
    values={"nominal": "12%", "times": "2", "eff": "12.36%"}, checks=["eff-rate"])

page("help.probability", "probability", "probability", SH, "Probability simulation", {
    "what": "Simulates coins, dice, spinners, marbles, cards and random integers, and shows the frequency of each outcome.",
    "how": "Choose an experiment, set the seed, the number of trials and any weights, then run it and inspect the frequency bars.",
    "example": "Two fair coins land on two heads with probability {{p}}. A long simulation gives a fraction near {{p}}, not exactly {{p}}.",
    "method": "A seeded pseudo-random generator (a 32-bit linear congruential generator). Repeating the same seed and settings repeats the same results.",
    "limits": "A simulation estimates; it does not prove. Small runs can be far from the exact probability. This generator is made for repeatable classroom and checking experiments, not for security or large-scale scientific simulation.",
    "export": "Send draws or frequencies to lists before exporting.",
}, ["help.distribution", "help.statistics"], ["simulation.run"],
    values={"p": "1/4"}, checks=["two-heads"])

page("help.graph3d", "graph3d", "graph3d", SH, "3D Graph", {
    "what": "Up to three 3D objects at once: lines, planes, spheres, cylinders, cones, surfaces and curves, with slices and relations between objects.",
    "how": "Open 3D Graph from HOME, choose a slot and an object type, and enter its values. Drag or use the arrow keys to rotate. Choose Cross X, Y or Z to slice at a fixed coordinate.",
    "example": "Slicing a sphere of radius {{r}} at {{z}} gives the circle {{circle}}, with radius {{radius}}.",
    "method": "Closed formulas for spheres and flat objects, evaluated in binary64; an exact form of the area, such as 16π, is also given where one exists. Surfaces from formulas are sampled on a grid.",
    "limits": "A finite grid can miss small features or touching points of a sampled surface; increase the grid divisions to look closer. Angles and distances are rounded for display.",
    "export": "Copy values or capture the screen.",
}, ["help.geometry", "help.graph-table"], ["graph3d.define", "graph3d.slice", "graph3d.analyze"],
    values={"r": "5", "z": "z = 3", "circle": "x² + y² = 16", "radius": "4"}, checks=["sphere-slice-z3"])

page("help.geometry", "geometry", "geometry", SH, "Dynamic geometry", {
    "what": "Points, lines, circles and polygons you can drag, with constructions, transformations, measurements and animations.",
    "how": "Draw free points first, then select them in order to make a segment, circle or polygon. Measure lengths, angles and areas. Drag a free point and the objects built from it follow.",
    "example": "The triangle {{tri}} has sides {{sides}} and area {{area}}. Dilating it by 2 multiplies the area by 4, to {{area2}}.",
    "method": "Coordinates and measurements use binary64 numbers and are rounded for display.",
    "limits": "Animation tables exported to the spreadsheet must fit in 2048 occupied cells; reduce steps or measurements if space runs out.",
    "export": "Save a figure by name. Export an animation table to lists or spreadsheet cells.",
}, ["help.graph3d", "help.spreadsheet"], ["geometry.define", "geometry.measure", "geometry.animate"],
    values={"tri": L(Pt("0", "0", label="A"), Pt("4", "0", label="B"), Pt("0", "3", label="C")), "sides": L("3", "4", "5"), "area": "6", "area2": "24"}, checks=["triangle-3-4-5", "dilate-area"])

page("help.history-memory", "historyMemory", "history", SH, "History, memory and backup", {
    "what": "A searchable history of results with notes and pins, 20 shared memory slots, and backups.",
    "how": "Open the dock with Ctrl+H. Search history by tool, open an entry to see its steps or add a note, and pin results you want to keep. Ctrl+Z undoes a deletion.",
    "example": "Store a result with MS, clear the display, then recall it with MR.",
    "method": "Everything is stored locally on your device. Unprotected history entries expire after the retention period; pinned entries, entries with notes and marked entries are kept.",
    "limits": "An import file can be up to 128 MiB. A document from a newer, unsupported version opens read-only.",
    "export": "Export JSON for a full backup, or CSV to examine history in a spreadsheet. CSV cells are protected so a spreadsheet does not run them as formulas.",
}, ["help.settings-appearance", "help.standard"], ["artifact.read", "import.preview"])

page("help.minis", "minis", "minis", SH, "Minis (desktop)", {
    "what": "Small Basic or Scientific calculator windows that stay open beside your other work.",
    "how": "Press Ctrl+Shift+M to open a Mini. Pin it to keep it on top. On Windows you can bind the Calculator key to open a new Mini.",
    "example": "Open a Basic Mini, pin it, and keep it beside a document while you work.",
    "method": "Each Mini remembers its size and dock state.",
    "limits": "Up to 50 Minis can be open at once. Minis are part of the desktop app only.",
    "export": "Results from Minis join the shared history.",
}, ["help.standard", "help.history-memory"], [], platforms=["desktop"], desktop_only=True,
    note="Desktop only (A4-075, A4-076). The web and phone app use the calculator workspace instead and do not show this page.")

page("help.settings-appearance", "settings", "settings", SH, "Settings, appearance and shortcuts", {
    "what": "Themes, language, text size, keyboard shortcuts and privacy.",
    "how": "Choose Terminal, Daylight, Retro or your device's theme. Choose one of twelve languages and a text size from 100% to 150%. Press Ctrl+K (⌘K on Apple devices) to find a tool or command, Alt+1 to Alt+6 to switch workspaces and F1 for help.",
    "example": "Switch to Arabic: navigation mirrors to right-to-left and digits can show as Arabic-Indic, while formulas keep their reading order.",
    "method": "Settings are stored on your device. After the first load (web) or install (desktop) the app works offline, and it sends no usage data.",
    "limits": "High contrast is the default. Some layouts differ between desktop, tablet and phone.",
    "export": "Settings travel with a JSON backup.",
}, ["help.history-memory", "help.guides"], ["capabilities.list"])

# ---------------- upcoming v4 ----------------
page("help.quantities-uncertainty", "quantities", "quantities-uncertainty", UP, "Quantities and uncertainty", {
    "what": "Calculations that carry units and measurement uncertainty, with clear warnings when an input or a method does not fit.",
    "how": "Enter values with units and their standard uncertainties. Say whether the inputs are independent or linked, then calculate. Read the result together with its method and warnings.",
    "example": "A rectangle with sides {{a}} and {{b}}, independent inputs: area {{area}}, standard uncertainty {{u}}.",
    "method": "Units follow the SI. Uncertainty uses the first-order method from the GUM guide, with an optional seeded Monte Carlo check. Adding a length to a time is refused, and temperatures are kept separate from temperature differences.",
    "limits": "The result depends on your stated assumptions, such as independent inputs. A warning appears when the model is too curved for the first-order method. The app reports no coverage interval unless the method supports one. Results support your judgement; they do not approve a design.",
    "export": "Results will carry a calculation record (receipt) that can be exported with the project.",
}, ["help.units", "help.projects-receipts", "help.trust-center"], ["quantity.evaluate", "uncertainty.propagate"],
    values={"a": "3 m ± 0.01 m", "b": "4 m ± 0.02 m", "area": "12 m²", "u": "≈ 0.0721 m²"}, checks=["area-uncertainty"],
    depends=["V4-09", "V4-02"], note="Science engine is on branch duet/v4-science-uncertainty and is not merged or wired to the app yet.")

page("help.projects-receipts", "projects", "project", UP, "Projects and calculation records", {
    "what": "Projects keep related calculations, graphs and notes together. Each result can carry a calculation record (receipt) that says how it was produced.",
    "how": "Create a project, work in it, and open a result's receipt to see its inputs, method, number type, settings and warnings. Replay a receipt to repeat the calculation.",
    "example": "A receipt for 1/3 + 1/6 records the input, the exact method, the result 1/2 and the app version.",
    "method": "Receipts record what was used, not a judgement. Any field the app does not know is shown as unknown, never as zero.",
    "limits": "Replaying a receipt on a different app version may give a different result if a method changed; the receipt shows both versions.",
    "export": "Projects and receipts export together.",
}, ["help.export-center", "help.trust-center"], ["project.inspect", "project.draft", "plan.preview", "plan.apply", "project.undo", "receipt.get", "receipt.replay", "job.status", "job.cancel"],
    depends=["V4-02", "V4-03"])

page("help.export-center", "exportCenter", "artifact", UP, "Export center", {
    "what": "One place to preview and create exports of plots, tables, reports and projects.",
    "how": "Choose what to export and a format, check the preview, then save. Nothing is written until you confirm.",
    "example": "Preview a plot export: the preview lists the curves, the view window and the labels before any file is saved.",
    "method": "The preview and the file come from the same data, so the file matches what you checked.",
    "limits": "Formats differ by platform. Spreadsheet exports protect cells so they are not run as formulas.",
    "export": "SVG, PNG, CSV, JSON and report formats, where supported.",
}, ["help.projects-receipts", "help.graphing"], ["export.preview", "export.create", "artifact.read", "import.preview"],
    depends=["V4-08"])

page("help.agent-control", "agentControl", "agent-control", UP, "Agent Control (desktop)", {
    "what": "Lets an AI assistant you run on your own computer use the calculator through a command line or MCP connection, only after you allow it.",
    "how": "Turn on access for one project and choose what it may do: read, propose drafts, or present views. Review each plan before it applies. Pause or revoke access at any time.",
    "example": "An assistant proposes a sphere and a slice. You read the preview, approve it, and the receipt shows exactly what changed. Undo removes it.",
    "method": "The assistant uses the same commands as the app's own buttons, so its results match yours and carry the same receipts.",
    "limits": "Off by default. Desktop only. No cloud service or account is involved. The assistant cannot change projects you have not allowed.",
    "export": "Receipts of assistant actions export with the project.",
}, ["help.projects-receipts", "help.guides"], ["capabilities.list", "project.inspect", "project.draft", "plan.preview", "plan.apply", "project.undo", "view.present", "view.inspect"],
    platforms=["desktop"], desktop_only=True, depends=["V4-05", "V4-06"],
    note="Desktop only. The web and phone app do not show this page.")

page("help.guides", "guides", "guides", UP, "Guided tours", {
    "what": "Short tours that teach a workspace by doing it, in a separate sample project.",
    "how": "Open Guides, pick a tour and follow the steps. Skip, go back, pause, replay or reset at any time. At the end you can save a copy of the sample project.",
    "example": "Quick essentials: work out the change from {{old}} to {{new}} ({{result}}), preview a copy, swap the values and undo.",
    "method": "Tours run the same commands as the app and check each result. They use made-up examples, not your data.",
    "limits": "Tours never change your own projects, history, memory, lists, notes or settings, and Copy inside a tour does not touch your clipboard. Reset clears tour progress only.",
    "export": "Save a copy of the sample project at the end of a tour.",
}, ["help.trust-center", "help.agent-control"], ["help.search", "help.get", "demo.replay"],
    values={"old": "150", "new": "180", "result": "20%"}, depends=["V4-07"])

page("help.trust-center", "trustCenter", "trust", UP, "Trust Center", {
    "what": "Explains how PCT checks its maths, what each result type means, what the app is for and what it is not for.",
    "how": "Open the Trust Center from Help. Read the number types, the checks behind each workspace, the reference standards and the known limits.",
    "example": "Each result shows whether it is exact, a rounded decimal, or a numerical approximation, and any warning that applies.",
    "method": "Results are compared with independent high-precision calculations and with public reference datasets. The checks can be rerun from the source code.",
    "limits": "PCT is a calculation aid. It does not approve, certify or sign off a design, a measurement or a report. Responsibility for a decision stays with the people who make it.",
    "export": "Calculation records can be exported so someone else can check a result.",
}, ["help.quantities-uncertainty", "help.projects-receipts"], ["capabilities.list"], depends=["V4-07", "V4-10"])

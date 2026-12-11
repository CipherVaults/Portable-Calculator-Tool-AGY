# Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.
# Authoring source: writes Documentation/v4 JSON/CSV files.
import csv
import io
import json
import os
import sys

from guides import S, s, R, POLICY, COMMON_INVARIANTS
from helppages import P

OUT = sys.argv[1]
LOCALES = ["ar", "es", "fr", "de", "pt-BR", "it", "ru", "tr", "zh-Hans", "ja", "ko"]
HEADER = "Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0."


def dump(rel, obj):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")


reg = json.load(open(sys.argv[2], encoding="utf-8"))
reg_ids = [c["id"] for c in reg["commands"]]
WP = {c["id"]: c["workPackage"] for c in reg["commands"]}


def wp_key(w):
    return int(w.split("-")[1])


# Work packages each guide needs: what it declares, plus the package of every command it
# runs, plus V4-07 (guide runner and demo playback). Upcoming help pages likewise.
for r in R:
    need = set(r["dependsOnWorkPackages"]) | {"V4-07"}
    need |= {WP[c["id"]] for st in r["steps"] for c in st["commands"]}
    r["dependsOnWorkPackages"] = sorted(need, key=wp_key)
for pg in P:
    if pg["status"] == "upcoming_v4":
        need = set(pg.get("dependsOnWorkPackages", [])) | {WP[c] for c in pg["commandIds"]}
        pg["dependsOnWorkPackages"] = sorted(need, key=wp_key)

# ---------------- Trust Center short strings (in-app) ----------------
T = [
    ("title", "Trust Center"),
    ("intro", "How PCT checks its maths, what each kind of result means, and what the app is for."),
    ("numberTypes.title", "Kinds of result"),
    ("numberTypes.exact", "Exact: a fraction, root or other symbolic result kept without rounding, within the supported cases."),
    ("numberTypes.decimal34", "Decimal: rounded to 34 significant digits."),
    ("numberTypes.binary64", "Numerical: a fast approximation used for graphs, solvers and statistics. Its accuracy is stated where it is known, and shown as unknown where it is not."),
    ("checks.title", "How results are checked"),
    ("checks.body", "Results are compared with independent high-precision calculations and with public reference datasets. The checks are part of the source code and can be rerun by anyone."),
    ("standards.title", "Reference standards"),
    ("standards.body", "PCT uses published standards as references for its methods. Following a reference is not the same as being certified against it."),
    ("limits.title", "Known limits"),
    ("limits.body", "Some results lose accuracy at extreme settings. The full list, with the status of each fix, is in the Mathematical Methods document."),
    ("intendedUse.title", "What PCT is for"),
    ("intendedUse.body", "PCT is a calculation aid for study, engineering, science and everyday work. You remain responsible for choosing the right model, the right inputs and for checking results that matter."),
    ("approval.question", "Can PCT approve my design?"),
    ("approval.answer", "No. PCT can help you calculate, check and document a result. It cannot approve, certify or sign off a design, a measurement or a report. That decision belongs to the qualified people and processes responsible for it."),
    ("reproduce.title", "Check a result yourself"),
    ("reproduce.body", "Open a result's calculation record to see its inputs, method and settings. You can repeat it in PCT or in another tool."),
    ("privacy.body", "After the first load (web) or install (desktop), all of this works offline. PCT sends no usage data."),
]
for k, v in T:
    s("v4trust." + k, v)

# Accessibility / guide shell strings
for k, v in [
    ("v4guide.shell.start", "Start"), ("v4guide.shell.skip", "Skip step"), ("v4guide.shell.back", "Back"),
    ("v4guide.shell.pause", "Pause"), ("v4guide.shell.resume", "Resume"), ("v4guide.shell.replay", "Replay"),
    ("v4guide.shell.reset", "Reset guide progress"),
    ("v4guide.shell.resetConfirm", "Reset clears progress for guides only. Your projects, history, memory, lists, notes and settings stay as they are."),
    ("v4guide.shell.saveCopy", "Save a copy"),
    ("v4guide.shell.saveCopyHint", "Saves the guide's sample project as a new project. Nothing existing is overwritten."),
    ("v4guide.shell.exit", "Leave guide"),
    ("v4guide.shell.stepOf", "Step {{current}} of {{total}}"),
    ("v4guide.shell.checkPassed", "Done. The result matches."),
    ("v4guide.shell.checkFailed", "That result is different from the one this step expects. Check the input and try again, or skip the step."),
    ("v4guide.shell.sandboxNotice", "This guide uses its own sample project. Your own work is not changed."),
    ("v4guide.shell.interrupted", "This guide was interrupted. Resume where you left off, start again, or leave."),
    ("v4guide.shell.recipeChanged", "This guide was updated since you last used it, so it starts again from step 1."),
    ("v4guide.shell.upcoming", "Available in a later version."),
    ("v4guide.shell.desktopOnly", "Available in the desktop app."),
    ("v4guide.mode.interactive", "Try it yourself"), ("v4guide.mode.guided", "Step by step"),
    ("v4guide.mode.demoPlayback", "Watch a demo"), ("v4guide.mode.reference", "Read only"),
    ("v4guide.firstRun.title", "Welcome"),
    ("v4guide.firstRun.calculate", "Start calculating"), ("v4guide.firstRun.tour", "Take a short tour"),
    ("v4guide.firstRun.explore", "Explore scientific workspaces"),
    ("v4guide.firstRun.note", "You can open guides at any time from Help."),
    ("v4help.search.placeholder", "Search help"), ("v4help.search.empty", "No help page matches that search."),
    ("v4help.status.upcoming", "Coming in a later version. This describes planned behaviour."),
    ("v4help.status.desktopOnly", "Desktop app only."),
]:
    s(k, v)

# ---------------- synonyms ----------------
SYN = [
    ("interest", ["help.financial"], None),
    ("compound interest", ["help.financial"], None),
    ("loan payment", ["help.financial"], None),
    ("mortgage", ["help.financial"], None),
    ("effective rate", ["help.financial"], None),
    ("internal rate of return", ["help.financial"], "IRR"),
    ("depreciation", ["help.financial"], None),
    ("percent", ["help.percentage", "help.standard"], None),
    ("percentage change", ["help.percentage"], None),
    ("percentage points", ["help.percentage"], "A difference between two rates (for example 5% to 7% is 2 percentage points) is a plain subtraction. Percentage change gives the relative change instead (40%)."),
    ("discount", ["help.percentage"], None),
    ("markup", ["help.percentage"], None),
    ("margin", ["help.percentage", "help.financial"], None),
    ("vat", ["help.percentage"], "Tax mode."),
    ("sales tax", ["help.percentage"], None),
    ("tip", ["help.percentage"], None),
    ("standard deviation", ["help.statistics"], "Population (σ) divides by n; sample (s) divides by n − 1."),
    ("variance", ["help.statistics"], None),
    ("mean", ["help.statistics"], None),
    ("average", ["help.statistics"], None),
    ("median", ["help.statistics"], None),
    ("quartile", ["help.statistics"], None),
    ("regression", ["help.statistics"], None),
    ("line of best fit", ["help.statistics"], None),
    ("residual", ["help.statistics"], None),
    ("correlation", ["help.statistics", "help.quantities-uncertainty"], "Statistics: correlation between two data lists. Uncertainty: linked (correlated) inputs."),
    ("hypothesis test", ["help.statistics"], None),
    ("p-value", ["help.statistics", "help.distribution"], None),
    ("confidence interval", ["help.statistics"], None),
    ("inverse distribution", ["help.distribution"], "Inverse lookup: the value that has a given cumulative probability."),
    ("quantile", ["help.distribution"], None),
    ("critical value", ["help.distribution"], None),
    ("normal distribution", ["help.distribution"], None),
    ("bell curve", ["help.distribution"], None),
    ("t distribution", ["help.distribution"], None),
    ("binomial", ["help.distribution"], None),
    ("rank", ["help.matrix-vector", "help.statistics"], "Row reduction of a matrix (RREF) is in Matrix and vector. Ordering data (median, quartiles) is in Statistics."),
    ("determinant", ["help.matrix-vector"], None),
    ("inverse matrix", ["help.matrix-vector"], None),
    ("cross product", ["help.matrix-vector"], None),
    ("dot product", ["help.matrix-vector"], None),
    ("circle section", ["help.graph3d", "help.geometry"], "A slice through a sphere at a fixed coordinate (3D Graph, Cross X/Y/Z). For circles in a plane, see Geometry."),
    ("cross section", ["help.graph3d"], None),
    ("slice", ["help.graph3d"], None),
    ("sphere", ["help.graph3d"], None),
    ("triangle", ["help.geometry"], None),
    ("angle", ["help.geometry", "help.calculate"], None),
    ("area", ["help.geometry", "help.quantities-uncertainty"], None),
    ("roots", ["help.equation", "help.graph-table"], None),
    ("zeros", ["help.equation", "help.graph-table"], None),
    ("solve", ["help.equation"], None),
    ("plot", ["help.graphing", "help.graph-table"], None),
    ("graph", ["help.graphing", "help.graph-table"], None),
    ("table of values", ["help.graph-table", "help.graphing"], None),
    ("parabola", ["help.graph-table", "help.conic"], None),
    ("ellipse", ["help.conic"], None),
    ("polar", ["help.param-polar"], None),
    ("sequence", ["help.recursion"], None),
    ("fibonacci", ["help.recursion"], None),
    ("fraction", ["help.calculate"], None),
    ("complex number", ["help.calculate"], None),
    ("imaginary", ["help.calculate"], None),
    ("integral", ["help.calculate"], None),
    ("hex", ["help.programmer"], None),
    ("binary", ["help.programmer"], None),
    ("two's complement", ["help.programmer"], None),
    ("bitwise", ["help.programmer"], None),
    ("convert units", ["help.units"], None),
    ("temperature", ["help.units", "help.quantities-uncertainty"], None),
    ("kelvin", ["help.units", "help.quantities-uncertainty"], None),
    ("constant", ["help.database"], None),
    ("periodic table", ["help.database"], None),
    ("atomic weight", ["help.database"], None),
    ("days between dates", ["help.date"], None),
    ("business days", ["help.date"], None),
    ("age", ["help.date"], None),
    ("countdown", ["help.date"], None),
    ("week number", ["help.date"], None),
    ("random", ["help.probability"], None),
    ("dice", ["help.probability"], None),
    ("simulation", ["help.probability"], None),
    ("monte carlo", ["help.quantities-uncertainty", "help.probability"], None),
    ("uncertainty", ["help.quantities-uncertainty"], None),
    ("error propagation", ["help.quantities-uncertainty"], None),
    ("tolerance", ["help.quantities-uncertainty"], "A tolerance is a limit you set; an uncertainty describes doubt about a measured value. PCT works with standard uncertainties."),
    ("units of measure", ["help.units", "help.quantities-uncertainty"], None),
    ("spreadsheet", ["help.spreadsheet"], None),
    ("csv", ["help.statistics", "help.spreadsheet", "help.history-memory"], None),
    ("backup", ["help.history-memory"], None),
    ("memory", ["help.history-memory", "help.standard"], None),
    ("history", ["help.history-memory"], None),
    ("shortcuts", ["help.settings-appearance"], None),
    ("dark mode", ["help.settings-appearance"], None),
    ("language", ["help.settings-appearance"], None),
    ("mini calculator", ["help.minis"], None),
    ("receipt", ["help.projects-receipts"], None),
    ("export", ["help.history-memory", "help.graphing", "help.export-center"], "Today: export history from History (JSON or CSV) and plots from Graphing (SVG, PNG or CSV). The Export Center comes with version 4."),
    ("ai", ["help.agent-control"], None),
    ("mcp", ["help.agent-control"], None),
    ("tour", ["help.guides"], None),
    ("accuracy", ["help.trust-center"], None),
    ("certified", ["help.trust-center"], "PCT is not certified and cannot certify results. See the Trust Center."),
]
syn_entries = []
for i, (term, ids, note) in enumerate(SYN):
    e = {"term": term, "helpIds": ids}
    plats = sorted({pl for pg in P if pg["helpId"] in ids for pl in pg["platforms"]})
    if plats != sorted(["desktop", "web", "tablet", "phone"]):
        e["platforms"] = plats  # search shows this term only where its pages exist
    if note:
        e["noteKey"] = s("v4help.synonym.n%03d" % i, note)
    syn_entries.append(e)

dump("help/synonyms.en.json", {
    "schemaVersion": "pct.help-synonyms/1",
    "copyright": HEADER,
    "locale": "en",
    "note": "English search terms. Each locale gets its own synonyms file; terms are not machine translated. Matching is case-insensitive. Search filters every result by the target page's platforms, so desktop-only pages never appear on web, tablet or phone; an entry with a platforms list is shown only there.",
    "entries": syn_entries,
})

# ---------------- help pages ----------------
dump("help/help-pages.v1.json", {
    "schemaVersion": "pct.help-pages/1",
    "copyright": HEADER,
    "status": "draft_content_not_implemented",
    "headingKeys": {k: "v4help.heading." + k for k in ["what", "how", "example", "method", "why", "limits", "export", "related"]},
    "pages": P,
})

# ---------------- command -> help map ----------------
by_cmd = {}
for pg in P:
    for c in pg["commandIds"]:
        by_cmd.setdefault(c, []).append(pg["helpId"])
for st_r in R:
    for st in st_r["steps"]:
        for c in st["commands"]:
            assert c["id"] in reg_ids, c["id"]
PRIMARY = {"capabilities.list": "help.trust-center", "help.search": "help.guides", "help.get": "help.guides"}
mapping = {}
for cid in reg_ids:
    hids = by_cmd.get(cid)
    if not hids:
        raise SystemExit("no help page for " + cid)
    mapping[cid] = {"primaryHelpId": PRIMARY.get(cid, hids[0]), "helpIds": hids}
dump("help/command-help-map.json", {
    "schemaVersion": "pct.command-help-map/1",
    "copyright": HEADER,
    "registrySource": "rev02 proposed_command_registry.json, registryVersion %s, status %s" % (reg["registryVersion"], reg["status"]),
    "provisional": True,
    "note": "Command ids are provisional until the V4-01 registry lands (owned by Codex). CI should fail when a registry command has no entry here and no exclusion, or when an entry points to a missing help page (A4-039, A4-052).",
    "exclusions": [],
    "commands": mapping,
})

# ---------------- guide recipes ----------------
dump("guides/recipes.v1.json", {
    "schemaVersion": "pct.guide-recipes/1",
    "copyright": HEADER,
    "status": "draft_content_not_implemented",
    "commandIdsProvisional": True,
    "commonInvariants": COMMON_INVARIANTS,
    "policy": POLICY,
    "recipes": R,
})

# ---------------- strings ----------------
dump("i18n/strings.en.json", dict(sorted(S.items())))


def placeholders(t):
    import re
    return sorted(set(re.findall(r"\{\{([A-Za-z0-9_]+)\}\}", t)))


def context(k):
    if k.startswith("v4guide.") and (k.endswith(".alt")):
        return "Screen-reader text for a guide step"
    if k.startswith("v4guide.") and k.endswith(".text"):
        return "Guide step instruction"
    if k.startswith("v4guide.shell") or k.startswith("v4guide.mode") or k.startswith("v4guide.firstRun"):
        return "Guide controls (button or short notice)"
    if k.startswith("v4guide."):
        return "Guide title, summary or learning point"
    if k.startswith("v4help.heading"):
        return "Help section heading"
    if k.startswith("v4help.synonym"):
        return "Help search note"
    if k.startswith("v4help."):
        return "Help page text"
    if k.startswith("v4trust."):
        return "Trust Center text"
    return ""


TR = {}
for loc in LOCALES:
    lp = os.path.join(OUT, "i18n/strings.%s.json" % loc)
    TR[loc] = json.load(open(lp, encoding="utf-8")) if os.path.exists(lp) else {}


def status(loc, k):
    # "done" only when the locale catalog has the key with the same placeholders.
    v = TR[loc].get(k)
    return "done" if v and placeholders(v) == placeholders(S[k]) else "todo"


buf = io.StringIO()
w = csv.writer(buf, lineterminator="\n")
w.writerow(["key", "type", "en", "context", "placeholders"] + LOCALES)
for k in sorted(S):
    w.writerow([k, "string", S[k], context(k), " ".join(placeholders(S[k]))] + [status(loc, k) for loc in LOCALES])
for doc in ["trust/TRUST_CENTER.md", "trust/MATHEMATICAL_METHODS.md", "trust/ACCESSIBILITY.md"]:
    w.writerow(["doc:" + doc, "document", "", "Long document; translate as a whole after review", ""] + ["todo"] * len(LOCALES))
w.writerow(["doc:help/synonyms.en.json", "document", "", "Write native search terms per locale; do not translate word by word", ""]
          + ["done" if os.path.exists(os.path.join(OUT, "help/synonyms.%s.json" % loc)) else "todo" for loc in LOCALES])
with open(os.path.join(OUT, "i18n/LOCALE_KEYS.csv"), "w", encoding="utf-8", newline="\n") as f:
    f.write(buf.getvalue())

print("strings", len(S), "pages", len(P), "recipes", len(R), "synonyms", len(syn_entries), "commands", len(mapping))

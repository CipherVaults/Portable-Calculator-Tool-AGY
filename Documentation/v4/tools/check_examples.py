#!/usr/bin/env python3
# Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.
"""Recompute every number in the v4 guides and help pages independently.

Expected values come from Python's fractions module and mpmath at 60 digits,
never from PCT's own code. The script reads only the v4 JSON files and, for app
limits and counts, the v3 manual source (Documentation/manual-source/locales/en.json).
It checks four things:

1. Each check id computes the values claimed in guide `expect` entries, and
   every numeric expectation carries a check id.
2. Each displayed value in guides and help pages, at each place it is used, is a
   stated input, an app fact found in the v3 manual, or a result that matches the
   independent computation (with stated rounding).
3. Every number written in an English string is accounted for: a checked value,
   a stated input, or a fixed fact with a recorded source (manual-sourced counts
   and limits must appear in the v3 manual).
4. Cell references such as A1:Z999 are scanned too.

It does not read the Trust Center Markdown files; numbers there are checked by
review, and links in them by validate_v4_docs.py.

Run: python3 -I Documentation/v4/tools/check_examples.py
Needs: mpmath (pip install mpmath). Exit code 0 means every check passed.
"""
import calendar
import json
import re
import sys
from fractions import Fraction as F
from pathlib import Path

try:
    import mpmath as mp
except ImportError:  # pragma: no cover
    sys.exit("check_examples: mpmath is required (python3 -m pip install mpmath)")

mp.mp.dps = 60
ROOT = Path(__file__).resolve().parent.parent
# The v3 manual is its English strings plus the worked examples they are filled from.
MANUAL = "\n".join((ROOT.parent / "manual-source" / f).read_text(encoding="utf-8")
                   for f in ("locales/en.json", "examples.mjs"))
# Other repo texts that some fixed facts come from.
SRC_TEXT = {
    "doc": (ROOT.parent / "SCIENTIFIC_METHODS_AND_LIMITS.md").read_text(encoding="utf-8"),
    "app": (ROOT.parent.parent / "web/src/i18n-catalogs.js").read_text(encoding="utf-8"),
}


def canon(v):
    """Canonical English text of a displayed value (typed values joined with ', ')."""
    if isinstance(v, str):
        return v
    if v["type"] == "list":
        inner = ", ".join(canon(i) for i in v["items"])
        return "{" + inner + "}" if v.get("brackets") == "braces" else inner
    if v["type"] == "point":
        return v.get("label", "") + "(" + ", ".join(v["coords"]) + ")"
    if v["type"] == "matrix":
        return "[" + ", ".join("[" + ", ".join(r) + "]" for r in v["rows"]) + "]"
    raise ValueError(v)
FAILS = []


def fail(msg):
    FAILS.append(msg)


def close(a, b, rel=mp.mpf("1e-40")):
    a, b = mp.mpmathify(a), mp.mpmathify(b)
    return abs(a - b) <= rel * max(1, abs(b))


def parse_num(text):
    """Parse a claim like '-50/3', 'sqrt(52)', '16π', '2.2'."""
    t = str(text).replace("−", "-").replace(" ", "")
    if t.startswith("√"):
        return mp.sqrt(mp.mpf(F(t[1:].strip("()"))))
    if t.endswith("π"):
        return mp.mpf(F(t[:-1] or "1")) * mp.pi
    m = re.fullmatch(r"sqrt\((.+)\)", t)
    if m:
        return mp.sqrt(mp.mpf(F(m.group(1))))
    return mp.mpf(F(t))


def rounds_to(x, shown, places):
    """True when x rounded half-even to `places` decimals prints as `shown`."""
    q = mp.nstr(mp.mpf(x), 60, strip_zeros=False)
    dec = __import__("decimal")
    d = dec.Decimal(q).quantize(dec.Decimal(1).scaleb(-places), rounding=dec.ROUND_HALF_EVEN)
    return str(d) == shown.replace("−", "-")


# ---------------- independent computations ----------------
def linreg(xs, ys):
    n = len(xs)
    xs = [F(x) for x in xs]
    ys = [F(y) for y in ys]
    mx, my = sum(xs) / n, sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    syy = sum((y - my) ** 2 for y in ys)
    b = sxy / sxx
    a = my - b * mx
    r2 = sxy * sxy / (sxx * syy)
    res = [y - (a + b * x) for x, y in zip(xs, ys)]
    return a, b, r2, res


def add_months(y, m, d, k):
    m2 = m - 1 + k
    y2, m2 = y + m2 // 12, m2 % 12 + 1
    return y2, m2, min(d, calendar.monthrange(y2, m2)[1])


def sphere_section(r, z):
    h = F(r) ** 2 - F(z) ** 2
    if h < 0:
        return "empty", None
    if h == 0:
        return "point", F(0)
    return "circle", h  # radius squared


C = {}
C["std-2-plus-3"] = {"result": F(2) + 3}
C["std-200-plus-10pct"] = {"result": F(200) + F(200) * F(10, 100)}
C["pct-change-150-180"] = {"result": (F(180) - 150) / 150 * 100}
C["pct-change-180-150"] = {"result": (F(150) - 180) / 180 * 100}
C["pct-change-80-100"] = {"result": (F(100) - 80) / 80 * 100}
C["markup-margin"] = {"markup": (F(100) - 80) / 80 * 100, "margin": (F(100) - 80) / 100 * 100}
C["date-month-end"] = {"result": "%04d-%02d-%02d" % add_months(2024, 1, 31, 1)}
C["prog-ff"] = {"unsigned": 0xFF, "signed": 0xFF - 256 if 0xFF & 0x80 else 0xFF}
C["prog-xnor"] = {"result": "%02X" % (~(0x0F ^ 0x33) & 0xFF)}
C["unit-inch"] = {"result": F("0.0254")}  # SI definition of the international inch
C["unit-minus-40"] = {"result": F(-40) * 9 / 5 + 32}
C["frac-1-3-plus-1-6"] = {"result": F(1, 3) + F(1, 6), "displayDecimal": F(1, 3) + F(1, 6)}
C["sqrt2"] = {"approximation": mp.sqrt(2), "result": mp.sqrt(2)}
C["sqrt-minus-9"] = {"result": mp.sqrt(mp.mpc(-9, 0))}
C["complex-div"] = {"result": mp.mpc(3, 4) / mp.mpc(1, -2)}
C["int-x2"] = {"result": mp.quad(lambda x: x ** 2, [0, 1])}
C["parabola-vertex"] = {"minimum": [F(0), F(0) ** 2 - 4]}
C["parabola-roots"] = {"roots": sorted(mp.polyroots([1, 0, -4]))}
C["parabola-table"] = {"rows": [(x, x * x - 4) for x in range(-2, 3)]}
C["triangle-3-4-5"] = {"AB": F(4), "AC": F(3), "BC": mp.sqrt(4 ** 2 + 3 ** 2), "angleBAC": F(90), "area": F(4 * 3, 2)}
C["triangle-4-6"] = {"BC": mp.sqrt(4 ** 2 + 6 ** 2), "area": F(4 * 6, 2), "angleBAC": F(90)}
C["dilate-area"] = {"area": F(6) * 2 ** 2}
k3, r2_3 = sphere_section(5, 3)
C["sphere-slice-z3"] = {"sectionKind": k3, "sectionRadius": mp.sqrt(r2_3), "sectionArea": mp.pi * r2_3,
                        "sectionAreaExact": "%sπ" % r2_3}
C["sphere-slice-z5"] = {"sectionKind": sphere_section(5, 5)[0]}
C["sphere-slice-z6"] = {"sectionKind": sphere_section(5, 6)[0]}
vals, freq = [2, 4, 6], [1, 2, 1]
n = sum(freq)
mean = F(sum(v * f for v, f in zip(vals, freq)), n)
ss = sum(f * (v - mean) ** 2 for v, f in zip(vals, freq))
C["weighted-summary"] = {"n": F(n), "mean": mean, "populationSd": mp.sqrt(mp.mpf(ss / n)), "sampleSd": mp.sqrt(mp.mpf(ss / (n - 1)))}
a5, b5, r25, res5 = linreg([1, 2, 3, 4, 5], [2, 4, 5, 4, 5])
C["linreg-5pt"] = {"intercept": a5, "slope": b5, "r2": r25, "prediction": a5 + b5 * 6, "residuals": res5}
a4, b4, _, _ = linreg([1, 2, 3, 4], [3, 5, 7, 9])
C["linreg-4pt"] = {"intercept": a4, "slope": b4}
C["mean-1-4"] = {"mean": F(1 + 2 + 3 + 4, 4)}
C["km-to-m"] = {"value": F(1) * 1000}
C["degc-to-k"] = {"value": F(0) + F("273.15")}
C["delta-degc-to-k"] = {"value": F(1)}
ua, ub, va, vb = F("0.01"), F("0.02"), F(3), F(4)
u2 = (vb * ua) ** 2 + (va * ub) ** 2  # GUM eq. (10), independent inputs, f = a*b
C["area-uncertainty"] = {"value": va * vb, "standardUncertainty": mp.sqrt(mp.mpf(u2)), "u2": u2,
                         "termA": vb * ua, "termB": va * ub,
                         "secondOrderRatio": (ua * ua * ub * ub) / u2}
C["phi-0"] = {"result": mp.ncdf(0)}
C["sheet-sum"] = {"result": F(5) + 7}
C["ellipse-c-e"] = {"c": mp.sqrt(25 - 9), "e": mp.sqrt(25 - 9) / 5}
fib = [1, 1]
while len(fib) < 6:
    fib.append(fib[-1] + fib[-2])
C["fibonacci"] = {"terms": fib}
C["cubic-roots"] = {"roots": sorted(mp.re(r) for r in mp.polyroots([1, -6, 11, -6]))}
C["inequality"] = {"roots": sorted(mp.polyroots([1, -5, 6])), "signMid": mp.sign(mp.mpf("2.5") ** 2 - 5 * mp.mpf("2.5") + 6)}
C["det-2x2"] = {"result": F(1 * 4 - 2 * 3)}
C["speed-of-light"] = {"result": F(299792458)}  # exact by the 2019 SI definition
C["eff-rate"] = {"result": ((1 + F(12, 100) / 2) ** 2 - 1) * 100}
C["two-heads"] = {"result": F(1, 2) * F(1, 2)}

# A few relationships that must hold for the examples to make sense at all.
assert C["sphere-slice-z3"]["sectionKind"] == "circle"
assert C["area-uncertainty"]["secondOrderRatio"] < F(5, 100), "nonlinearity warning would fire"
assert sum(C["linreg-5pt"]["residuals"]) == 0
assert C["inequality"]["signMid"] < 0

# ---------------- 1. guide expect entries ----------------
recipes = json.loads((ROOT / "guides/recipes.v1.json").read_text(encoding="utf-8"))
pages = json.loads((ROOT / "help/help-pages.v1.json").read_text(encoding="utf-8"))
strings = json.loads((ROOT / "i18n/strings.en.json").read_text(encoding="utf-8"))


def compare(claim, computed, where):
    if isinstance(claim, list):
        if not isinstance(computed, list) or len(claim) != len(computed):
            return fail("%s: list %r vs %r" % (where, claim, computed))
        for i, (c, v) in enumerate(zip(claim, computed)):
            compare(c, v, "%s[%d]" % (where, i))
        return None
    if isinstance(computed, str):
        if str(claim) != computed:
            fail("%s: %r != %r" % (where, claim, computed))
        return None
    if isinstance(computed, tuple):
        nums = re.findall(r"[−-]?\d+(?:\.\d+)?", str(claim))
        if len(nums) != len(computed):
            return fail("%s: %r vs %r" % (where, claim, computed))
        for c, v in zip(nums, computed):
            compare(c, v, where)
        return None
    if isinstance(computed, mp.mpc):
        m = re.fullmatch(r"([−-]?\d*)\+?([−-]?\d*)i", str(claim).replace(" ", ""))
        if not m:
            return fail("%s: cannot parse complex %r" % (where, claim))
        re_, im = m.group(1), m.group(2)
        if im == "" and re_ != "":  # e.g. '3i'
            re_, im = "0", re_
        if not (close(parse_num(re_ or "0"), computed.real) and close(parse_num(im or "1"), computed.imag)):
            fail("%s: %r != %s" % (where, claim, computed))
        return None
    if not close(parse_num(claim), computed):
        fail("%s: %r != %s" % (where, claim, mp.nstr(mp.mpmathify(computed), 20)))


def numeric(claim):
    if isinstance(claim, list):
        return any(numeric(c) for c in claim)
    if isinstance(claim, (bool, type(None))):
        return False
    try:
        parse_num(claim)
        return True
    except (ValueError, ZeroDivisionError, TypeError):
        return False


checked_expect = 0
for r in recipes["recipes"]:
    for st in r["steps"]:
        for e in st["expect"]:
            cid = e.get("checkId")
            if not cid:
                if any(numeric(e[k]) for k in ("equals", "approxEquals") if k in e) and not isinstance(e.get("equals"), int):
                    fail("%s/%s: numeric expectation on %s has no checkId" % (r["id"], st["id"], e["field"]))
                continue
            if cid not in C:
                fail("%s/%s: unknown checkId %s" % (r["id"], st["id"], cid))
                continue
            comp = C[cid].get(e["field"])
            if comp is None:
                fail("%s/%s: check %s has no field %s" % (r["id"], st["id"], cid, e["field"]))
                continue
            for key in ("equals", "approxEquals"):
                if key in e:
                    claim = e[key]
                    if cid == "parabola-table":
                        claim = [tuple(F(c) for c in row) for row in claim]
                        if claim != [tuple(F(c) for c in row) for row in comp]:
                            fail("%s/%s: table rows differ" % (r["id"], st["id"]))
                    elif isinstance(claim, list) and isinstance(comp, list):
                        compare(claim, comp, "%s/%s.%s" % (r["id"], st["id"], e["field"]))
                    else:
                        compare(claim, comp, "%s/%s.%s" % (r["id"], st["id"], e["field"]))
                    checked_expect += 1
            if "startsWith" in e:
                if not mp.nstr(comp, 34).startswith(e["startsWith"]):
                    fail("%s/%s: %s does not start %s" % (r["id"], st["id"], mp.nstr(comp, 34), e["startsWith"]))
                checked_expect += 1
for pg in pages["pages"]:
    for cid in pg.get("checkIds", []):
        if cid not in C:
            fail("%s: unknown checkId %s" % (pg["helpId"], cid))

# ---------------- 2. displayed values ----------------
# Each displayed value is either a stated input (INPUT) or a result with its check.
INPUT = "input"


def manual(*needles):
    """An app fact: every needle must appear in the v3 manual source."""
    return lambda: all(n in MANUAL for n in needles)


cu = C["area-uncertainty"]
V = {
    "(0, 0, 0)": INPUT, "(0, 6)": INPUT, "(3 + 4i) ÷ (1 − 2i)": INPUT, "0": INPUT, "0 °C": INPUT,
    "0001-01-01": manual("0001-01-01"), "9999-12-31": manual("9999-12-31"), "1900–2199": manual("1900", "2199"), "0F": INPUT, "33": INPUT, "FF": INPUT,
    "1": INPUT, "1 in": INPUT, "1 km": INPUT, "1 °C": INPUT, "1/3 + 1/6": INPUT, "100": INPUT, "12%": INPUT,
    "150": INPUT, "180": INPUT, "2": INPUT, "2 + 3": INPUT, "200 + 10%": INPUT, "2024-01-31": INPUT,
    "3 m ± 0.01 m": INPUT, "4 m ± 0.02 m": INPUT, "a = 3 m ± 0.01 m": INPUT, "b = 4 m ± 0.02 m": INPUT,
    "5": INPUT, "6": INPUT, "80": INPUT, "A(0, 0)": INPUT, "B(4, 0)": INPUT, "C(0, 3)": INPUT,
    "A(0, 0), B(4, 0), C(0, 3)": INPUT, "A1 = 5": INPUT, "B1 = 7": INPUT, "C1 = A1 + B1": INPUT,
    "EXE": INPUT, "FORMAT": INPUT, "G-Solv": INPUT, "HOME": INPUT, "SHIFT + EXE": INPUT, "[[1, 2], [3, 4]]": INPUT,
    "a₁ = a₂ = 1": INPUT, "aₙ₊₂ = aₙ₊₁ + aₙ": INPUT, "x = cos t, y = sin t": INPUT, "x² − 5x + 6 < 0": INPUT,
    "x²/25 + y²/9 = 1": INPUT, "x³ − 6x² + 11x − 6 = 0": INPUT, "y = x² − 4": INPUT, "y₁ = x² − 4": INPUT,
    "z = 3": INPUT, "z = 5": INPUT, "z = 6": INPUT, "{1, 2, 1}": INPUT, "{1, 2, 3, 4, 5}": INPUT,
    "{1, 2, 3, 4}": INPUT, "{2, 4, 5, 4, 5}": INPUT, "{2, 4, 6}": INPUT, "{3, 5, 7, 9}": INPUT,
    "1, 2, 3, 4": INPUT, "−40 °C": INPUT, "√(−9)": INPUT, "√2": INPUT, "∫₀¹ x² dx": INPUT, "3 × 0.02": INPUT,
    "4 × 0.01": INPUT, "a + bx": INPUT,
    "−1": lambda: C["prog-ff"]["signed"] == -1,
    "255": lambda: C["prog-ff"]["unsigned"] == 255,
    "C3": lambda: C["prog-xnor"]["result"] == "C3",
    "(0, −4)": lambda: C["parabola-vertex"]["minimum"] == [0, -4],
    "(−2, 0), (−1, −3), (0, −4), (1, −3), (2, 0)": lambda: C["parabola-table"]["rows"] == [(-2, 0), (-1, -3), (0, -4), (1, -3), (2, 0)],
    "+25%": lambda: C["pct-change-80-100"]["result"] == 25 and C["markup-margin"]["markup"] == 25,
    "25%": lambda: C["markup-margin"]["markup"] == 25,
    "20%": lambda: C["markup-margin"]["margin"] == 20 and C["pct-change-150-180"]["result"] == 20,
    "20": lambda: C["pct-change-150-180"]["result"] == 20,
    "≈ −16.67%": lambda: rounds_to(C["pct-change-180-150"]["result"], "-16.67", 2),
    "16.67": lambda: rounds_to(-C["pct-change-180-150"]["result"], "16.67", 2),
    "0.0052": lambda: cu["u2"] == F("0.0052"),
    "0.0254 m": lambda: C["unit-inch"]["result"] == F("0.0254"),
    "0.3333333333": lambda: rounds_to(C["int-x2"]["result"], "0.3333333333", 10),
    "0.5": lambda: C["frac-1-3-plus-1-6"]["result"] == F(1, 2) and close(C["phi-0"]["result"], "0.5"),
    "1 K": lambda: C["delta-degc-to-k"]["value"] == 1,
    "1, 1, 2, 3, 5, 8": lambda: C["fibonacci"]["terms"] == [1, 1, 2, 3, 5, 8],
    "1, 2, 3": lambda: all(close(a, b) for a, b in zip(C["cubic-roots"]["roots"], [1, 2, 3])),
    "1.41421356…": lambda: mp.nstr(C["sqrt2"]["approximation"], 12).startswith("1.41421356"),
    "1/2": lambda: C["frac-1-3-plus-1-6"]["result"] == F(1, 2),
    "1/4": lambda: C["two-heads"]["result"] == F(1, 4),
    "1000 m": lambda: C["km-to-m"]["value"] == 1000,
    "12": lambda: C["triangle-4-6"]["area"] == 12 and C["sheet-sum"]["result"] == 12,
    "12 m²": lambda: cu["value"] == 12,
    "12.36%": lambda: C["eff-rate"]["result"] == F("12.36"),
    "16π": lambda: close(C["sphere-slice-z3"]["sectionArea"], 16 * mp.pi),
    "16π ≈ 50.27": lambda: rounds_to(C["sphere-slice-z3"]["sectionArea"], "50.27", 2),
    "2 < x < 3": lambda: all(close(a, b) for a, b in zip(C["inequality"]["roots"], [2, 3])),
    "2.5": lambda: C["mean-1-4"]["mean"] == F(5, 2),
    "2024-02-29": lambda: C["date-month-end"]["result"] == "2024-02-29",
    "220": lambda: C["std-200-plus-10pct"]["result"] == 220,
    "24": lambda: C["dilate-area"]["area"] == 24,
    "273.15 K": lambda: C["degc-to-k"]["value"] == F("273.15"),
    "299792458 m/s": lambda: C["speed-of-light"]["result"] == 299792458,
    "3, 4, 5": lambda: close(C["triangle-3-4-5"]["BC"], 5),
    "3i": lambda: close(C["sqrt-minus-9"]["result"].imag, 3) and close(C["sqrt-minus-9"]["result"].real, 0),
    "4": lambda: close(C["sphere-slice-z3"]["sectionRadius"], 4),
    "5.8": lambda: C["linreg-5pt"]["prediction"] == F("5.8"),
    "AB = 4, AC = 3, BC = 5": lambda: close(C["triangle-3-4-5"]["BC"], 5),
    "BC = √52 ≈ 7.2111": lambda: rounds_to(C["triangle-4-6"]["BC"], "7.2111", 4),
    "c = 4": lambda: close(C["ellipse-c-e"]["c"], 4),
    "e = 0.8": lambda: close(C["ellipse-c-e"]["e"], "0.8"),
    "n = 4": lambda: C["weighted-summary"]["n"] == 4,
    "r² = 0.6": lambda: C["linreg-5pt"]["r2"] == F("0.6"),
    "s = √(8/3) ≈ 1.633": lambda: rounds_to(C["weighted-summary"]["sampleSd"], "1.633", 3),
    "σ = √2 ≈ 1.414": lambda: rounds_to(C["weighted-summary"]["populationSd"], "1.414", 3),
    "x = ±2": lambda: [float(x) for x in C["parabola-roots"]["roots"]] == [-2.0, 2.0],
    "x = −2, x = 2": lambda: [float(x) for x in C["parabola-roots"]["roots"]] == [-2.0, 2.0],
    "x² + y² = 16": lambda: C["sphere-slice-z3"]["sectionArea"] / mp.pi == 16,
    "x̄ = 4": lambda: C["weighted-summary"]["mean"] == 4,
    "{−0.8, 0.6, 1, −0.6, −0.2}": lambda: C["linreg-5pt"]["residuals"] == [F(x) for x in ["-0.8", "0.6", "1", "-0.6", "-0.2"]],
    "ŷ = 2.2 + 0.6x": lambda: (C["linreg-5pt"]["intercept"], C["linreg-5pt"]["slope"]) == (F("2.2"), F("0.6")),
    "ŷ = 2x + 1": lambda: (C["linreg-4pt"]["intercept"], C["linreg-4pt"]["slope"]) == (1, 2),
    "−1 + 2i": lambda: close(C["complex-div"]["result"].real, -1) and close(C["complex-div"]["result"].imag, 2),
    "−2": lambda: C["det-2x2"]["result"] == -2,
    "−40 °F": lambda: C["unit-minus-40"]["result"] == -40,
    "√0.0052 m² ≈ 0.0721 m²": lambda: rounds_to(cu["standardUncertainty"], "0.0721", 4),
    "≈ 0.0721 m²": lambda: rounds_to(cu["standardUncertainty"], "0.0721", 4),
    "∠BAC = 90°": lambda: C["triangle-3-4-5"]["angleBAC"] == 90,
    "6": lambda: C["triangle-3-4-5"]["area"] == 6,
    "5": INPUT,
}
# The same text can mean different things in different places. These overrides
# classify a value at one place (guide id/step/name or help id/name).
LOC = {
    "guide.data-statistics/s4/xp": INPUT,
    "guide.agent-control/s3/r": INPUT,
    "guide.geometry-3d/s4/r": INPUT,
    "help.graph3d/r": INPUT,
    "help.spreadsheet/result": lambda: C["sheet-sum"]["result"] == 12,
    "guide.geometry-3d/s3/area2": lambda: C["triangle-4-6"]["area"] == 12,
    "help.percentage/margin": lambda: C["markup-margin"]["margin"] == 20,
    "help.distribution/phi": lambda: close(C["phi-0"]["result"], "0.5"),
    "guide.agy-basics/s3/decimal": lambda: C["frac-1-3-plus-1-6"]["result"] == F(1, 2),
}
V["4"] = lambda: close(C["sphere-slice-z3"]["sectionRadius"], 4)
V["0.5"] = lambda: C["frac-1-3-plus-1-6"]["result"] == F(1, 2)
V["12"] = lambda: C["triangle-4-6"]["area"] == 12
V["20%"] = lambda: C["pct-change-150-180"]["result"] == 20

places = []  # (place, canonical text)
for r in recipes["recipes"]:
    for st in r["steps"]:
        for k, v in st.get("values", {}).items():
            places.append(("%s/%s/%s" % (r["id"], st["id"], k), canon(v)))
for pg in pages["pages"]:
    for k, v in pg.get("values", {}).items():
        places.append(("%s/%s" % (pg["helpId"], k), canon(v)))
for loc_ in LOC:
    if loc_ not in {p_ for p_, _ in places}:
        fail("override %s points to no value" % loc_)
seen_values = {v for _, v in places}
checked_values = 0
for place, v in places:
    spec = LOC.get(place, V.get(v))
    if spec is None:
        fail("%s: value %r is not classified as an input or a checked result" % (place, v))
    elif spec is not INPUT:
        if not spec():
            fail("%s: value %r does not match its independent computation" % (place, v))
        checked_values += 1

# ---------------- 3. numbers inside English strings ----------------
# Fixed facts quoted in text, each with where it comes from. These are limits,
# counts or editions taken from the app's manual or the plan, not results.
# Each fixed number records its source. "manual" numbers must appear in the v3
# manual source; the others are standard editions, definitions or worked inputs.
FIXED_SRC = {
    "0.1": "worked input (0.1 + 0.2 = 0.3, checked below)", "0.2": "worked input", "0.3": "worked result, checked below",
    "0.0254": "exact definition of the inch (NIST SP 811)", "0.45359237": "exact definition of the pound (NIST SP 811)",
    "8": "manual", "16": "manual", "32": "manual", "64": "manual",
    "2": "dilation factor in the geometry example", "4": "area factor of a dilation by 2",
    "6": "manual", "26": "manual", "20": "manual", "50": "manual", "12": "manual", "3": "manual",
    "999": "manual", "2048": "manual", "128": "app: import size limit message", "118": "manual", "355": "doc: CODATA table row count", "200": "manual",
    "100": "manual", "150": "manual", "1": "manual",
    "34": "decimal34 profile: 34 significant digits", "9": "SI Brochure, 9th edition",
    "5": "manual (polynomial degree 5) and worked inputs", "7": "worked input (B1 = 7)",
    "754": "IEEE 754-2019", "2019": "IEEE 754-2019", "2021": "IUPAC/CIAAW 2021 atomic weights",
    "2022": "CODATA 2022", "8601": "ISO 8601", "80000": "IEC 80000-13 and ISO 80000-5", "13": "IEC 80000-13",
    "101": "JCGM 101", "811": "NIST SP 811", "1959": "1959 international yard and pound agreement",
    "1000": "SI prefix kilo", "1024": "IEC binary prefix kibi",
    "31": "worked input (January 31)", "40": "relative change 5% to 7% (checked below)", "90": "right angle in the example",
    "0": "zero", "−9": "worked input √(−9)", "−1": "worked value", "−2": "worked value", "−3": "worked value", "−4": "worked value",
}
assert F("0.1") + F("0.2") == F("0.3")
assert (F(7) - 5) / 5 * 100 == 40
for num, src in FIXED_SRC.items():
    kind = src.split(":")[0].split(" ")[0]
    text = MANUAL if kind == "manual" else SRC_TEXT.get(kind)
    if text is not None and not re.search(r"(?<![0-9.])%s(?![0-9])" % re.escape(num), text):
        fail("fixed number %s is said to come from %s but does not appear there" % (num, kind))
FIXED = set(FIXED_SRC)
for place, v in places:
    if LOC.get(place, V.get(v)) is not None:
        FIXED.update(re.findall(r"[−-]?\d+(?:\.\d+)?", v))
# Specific sentences whose numbers are spelled out in alt text.
ALT = {
    "v4guide.geometry3d.s3.alt": ("7.21", lambda: rounds_to(C["triangle-4-6"]["BC"], "7.21", 2)),
    "v4guide.geometry3d.s5.alt": ("50.27", lambda: rounds_to(C["sphere-slice-z3"]["sectionArea"], "50.27", 2)),
    "v4guide.dataStats.s2.alt": ("1.633", lambda: rounds_to(C["weighted-summary"]["sampleSd"], "1.633", 3)),
    "v4guide.sciPractice.s4.alt": ("0.0721", lambda: rounds_to(cu["standardUncertainty"], "0.0721", 4)),
    "v4guide.sciPractice.s6.alt": ("0.0052", lambda: cu["termA"] == F("0.04") and cu["termB"] == F("0.06") and cu["u2"] == F("0.0052")),
    "v4guide.sciPractice.s6.alt#a": ("0.04", lambda: cu["termA"] == F("0.04")),
    "v4guide.sciPractice.s6.alt#b": ("0.06", lambda: cu["termB"] == F("0.06")),
}

for key, (needle, ok) in ALT.items():
    text = strings.get(key.split("#")[0], "")
    if needle not in text:
        fail("%s: expected to mention %s" % (key, needle))
    elif not ok():
        fail("%s: %s does not match its computation" % (key, needle))
    else:
        FIXED.add(needle)

for key, text in strings.items():
    for tok in re.findall(r"(?<![A-Za-z0-9_{.\-])[−-]?\d+(?:\.\d+)?", text):
        if tok not in FIXED:
            fail("%s: number %s is not a checked value or a documented fixed fact" % (key, tok))
    # cell references (A1:Z999) and similar letter-number tokens
    for tok in re.findall(r"(?<![A-Za-z0-9_])[A-Z]([0-9]+)(?![0-9.])", text):
        if tok not in FIXED:
            fail("%s: number %s in a reference is not a documented fixed fact" % (key, tok))

if FAILS:
    print("check_examples: %d problem(s)" % len(FAILS))
    for f_ in FAILS:
        print("  -", f_)
    sys.exit(1)
print("check_examples: ok (%d checks, %d guide expectations, %d displayed results, %d strings scanned)"
      % (len(C), checked_expect, checked_values, len(strings)))

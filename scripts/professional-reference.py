"""Synthetic professional workload references, independent of PCT.
All monetary and measurement examples are fictional. No project design or
investment decision is represented. Requires Python 3.10+ and mpmath 1.3.
"""

import hashlib
import json
import math
import sys

from mpmath import mp

mp.dps = 110
M = mp.mpf
cases = []
roles = ("civil", "economics", "science", "mathematics", "teaching")
# (absolute, relative) in answer units. Never absorb a small probability in a
# large absolute tolerance. Challenge cases may be outside documented accuracy.
limits = {
    "identity": ("0", "0"),
    "decimal": ("1e-29", "1e-29"),
    "survey": ("1e-9", "2e-12"),
    "amount": ("0.00001", "0"),
    "percentage": ("1e-10", "1e-12"),
    "tail": ("0", "1e-10"),
    "fit": ("1e-8", "1e-10"),
    "calculus": ("1e-9", "1e-9"),
    "condition": ("1e-8", "1e-8"),
    "elementary": ("1e-14", "1e-12"),
}


def encode(x):
    if isinstance(x, mp.mpf):
        assert mp.isfinite(x)
        return mp.nstr(x, 85)
    if type(x) is list:
        return [encode(i) for i in x]
    if type(x) is dict:
        return {k: encode(v) for k, v in x.items()}
    return x


def add(role, key, label, op, req, checks, goal="decimal", kind="ordinary", ui=False):
    assert role in roles and goal in limits and kind in ("ordinary", "boundary", "stress", "refusal")
    atol, rtol = limits[goal]
    cases.append(
        {
            "id": role + "-" + key,
            "role": role,
            "equation": label,
            "op": op,
            "req": req,
            "checks": encode(checks),
            "goal": goal,
            "atol": atol,
            "rtol": rtol,
            "kind": kind,
            "ui": ui,
        }
    )


def expr(role, key, label, expression, value, angle="rad", goal="elementary", kind="ordinary", ui=True):
    add(
        role,
        key,
        label,
        "calc.scientific.eval",
        {"expression": expression, "angleUnit": angle},
        {"value": value},
        goal,
        kind,
        ui,
    )


def integral(role, key, label, formula, a, b, value, kind="ordinary", ui=True):
    add(
        role,
        key,
        label,
        "calc.calculus",
        {"action": "integral", "expression": formula, "angleUnit": "rad", "a": a, "b": b},
        {"value": value},
        "calculus",
        kind,
        ui,
    )


def civil():
    role = "civil"
    for name, cat, value, start, end, scale in [
        ("drawing", "length", "246.75", "in", "m", ".0254"),
        ("route", "length", "3.125", "mi", "m", "1609.344"),
        ("parcel", "area", "2.65", "acre", "m2", "4046.8564224"),
        ("capacity", "volume", "7850", "us_gal", "L", "3.785411784"),
        ("test-mass", "mass", "38.25", "lb", "kg", ".45359237"),
        ("speed", "speed", "81", "km_h", "m_s", M(5) / 18),
    ]:
        expected = M(value) * M(scale)
        add(
            role,
            name,
            value + " " + start + " to " + end,
            "units.convert",
            {"category": cat, "value": value, "from": start, "to": end},
            {"value": expected},
            "decimal",
            ui=True,
        )
    expr(
        role,
        "rise",
        "Rise over a 240 m run at 2.75 degrees",
        "240*tan(2.75)",
        240 * mp.tan(mp.radians(M("2.75"))),
        "deg",
        "survey",
    )
    expr(
        role,
        "grade",
        "Angle of an 8.5 percent grade",
        "atan(8.5/100)",
        mp.degrees(mp.atan(M(".085"))),
        "deg",
        "survey",
    )
    expr(
        role,
        "chain",
        "Plan distance between two large coordinates",
        "sqrt((462345.075-462344.475)^2+(3389000.5-3388999.7)^2)",
        M(1),
        goal="survey",
    )
    # Uniformly varying sections. Simpson's rule is exact on a quadratic.
    f = lambda x: M("8.5") + M(".032") * x + M(".00024") * x * x
    v = 40 * (f(0) + 4 * f(120) + f(240))
    integral(
        role,
        "earthwork",
        "Volume from a quadratic cross-section in square metres",
        "8.5+0.032*x+0.00024*x^2",
        0,
        240,
        v,
    )
    add(
        role,
        "survey-network",
        "Recover offsets of a coupled survey adjustment",
        "calc.equation",
        {
            "action": "linear",
            "matrix": [["3", "-1", "0"], ["-1", "3", "-1"], ["0", "-1", "2"]],
            "rhs": ["0.75", "-1.9375", "1.75"],
        },
        {"values": [M(".125"), M("-.375"), M(".6875")]},
        "survey",
        ui=True,
    )
    for n in (4, 8, 12, 16, 20, 24, 28, 30):
        r = "0" * (n - 1)
        add(
            role,
            "conditioning-" + str(n),
            "Resolve two nearly parallel measurement equations",
            "calc.equation",
            {
                "action": "linear",
                "matrix": [["1", "1"], ["1", "1." + r + "1"]],
                "rhs": ["3", "3." + r + "2"],
            },
            {"values": [1, 2]},
            "condition",
            "stress" if n >= 12 else "boundary",
            n in (8, 16),
        )
    add(
        role,
        "duplicate",
        "Reject a duplicate survey equation",
        "calc.equation",
        {"action": "linear", "matrix": [["2", "-1"], ["4", "-2"]], "rhs": ["7.5", "15"]},
        {"$error": "domain_error"},
        "identity",
        "refusal",
    )


def economics():
    role = "economics"
    for tag, n, rate, pv, pay, comp in [
        ("monthly", 360, "6.375", "318500", 12, 12),
        ("semiannual", 300, "5.25", "260000", 12, 2),
        ("promotional", 60, "0", "12000", 12, 12),
        ("below-zero", 48, "-0.75", "16800", 12, 12),
        ("tiny", 360, "0.000000001", "318500", 12, 12),
        ("vanishing", 360, "1e-22", "318500", 12, 12),
    ]:
        growth = (1 + M(rate) / (100 * comp)) ** (M(comp) / pay)
        for begin in (False, True):
            # Sum discounted unit payments instead of using the engine's
            # annuity formula. The two endpoints differ by one period.
            discount = mp.fsum(growth ** (-k) for k in range(1 - int(begin), n + 1 - int(begin)))
            add(
                role,
                "loan-" + tag + ("-due" if begin else "-end"),
                "Signed level payment with "
                + str(n)
                + " instalments, "
                + rate
                + "% nominal, "
                + str(comp)
                + " compounds/year, "
                + ("start" if begin else "end")
                + " of period",
                "financial.calculate",
                {
                    "mode": "tvm",
                    "solve": "pmt",
                    "n": str(n),
                    "rate": rate,
                    "pv": pv,
                    "fv": "0",
                    "payments": pay,
                    "compounds": comp,
                    "begin": begin,
                },
                {"values.pmt": -M(pv) / discount},
                "amount",
                "stress"
                if tag == "vanishing"
                else "boundary"
                if tag in ("tiny", "below-zero", "promotional")
                else "ordinary",
                True,
            )
    for basis in (360, 365):
        add(
            role,
            "simple-" + str(basis),
            "91 day accrual on the " + str(basis) + " basis",
            "financial.calculate",
            {"mode": "simple", "pv": "-375000", "rate": "4.875", "days": 91, "basis": basis},
            {"values.si": 375000 * M(".04875") * 91 / basis},
            "amount",
            ui=True,
        )
    flows = ["-120000", "31500", "28000", "34000", "39000", "35000"]
    for r in ("0", "8.25", "-1.5"):
        value = mp.fsum(M(t) / (1 + M(r) / 100) ** k for k, t in enumerate(flows))
        add(
            role,
            "npv-" + str(abs(int(100 * M(r)))),
            "Value of a project at " + r + "%",
            "financial.calculate",
            {"mode": "cash", "solve": "npv", "rate": r, "flows": flows},
            {"values.npv": value},
            "amount",
            ui=True,
        )
    # For three cash flows, multiply by (1+i)^2 and factor exactly.
    for tag, flows, roots, status in [
        ("usual", ["-100", "0", "144"], [20], "unique"),
        ("two", ["-100", "230", "-132"], [10, 20], "multiple"),
        ("double", ["-100", "220", "-121"], [10], "tangent"),
        ("near", ["-100", "220.0001", "-121.00011"], [10, "10.0001"], "multiple"),
    ]:
        add(
            role,
            "irr-" + tag,
            "Inspect all feasible IRRs, including repeated roots",
            "financial.calculate",
            {"mode": "cash", "solve": "irr", "flows": flows},
            {"values.irr": roots[0], "roots": roots, "status": status},
            "percentage",
            "ordinary" if tag == "usual" else "boundary",
        )
    add(
        role,
        "leap-days",
        "Actual days from leap day to 31 March",
        "financial.calculate",
        {"mode": "days", "solve": "between", "start": "2024-02-29", "end": "2024-03-31", "basis": 365},
        {"values.days": 31},
        "identity",
        ui=True,
    )
    add(
        role,
        "revenue",
        "Revenue change from 12.8 million to 12.16 million",
        "percent.change",
        {"originalValue": 12800000, "newValue": 12160000},
        {"value": -5},
        "percentage",
        ui=True,
    )


def science():
    role = "science"
    for z in (2, 5, 8, 9, 12, 20, 26, 32, 36, 37, 38):
        goal = mp.erfc(M(z) / mp.sqrt(2)) / 2
        for tag, op, req, field in [
            (
                "gaussian",
                "calc.stats",
                {
                    "action": "distribution",
                    "family": {"kind": "normal", "mean": 0, "sigma": 1},
                    "query": {"kind": "survival", "x": z},
                },
                "value",
            ),
            (
                "test",
                "stats.inference",
                {
                    "kind": "z1",
                    "sample": {"n": 100, "mean": 100 + z},
                    "sigma": 10,
                    "null": 100,
                    "alternative": "greater",
                },
                "p",
            ),
        ]:
            add(
                role,
                tag + "-" + str(z),
                str(z) + " sigma upper tail without subtracting a rounded CDF",
                op,
                req,
                {field: goal},
                "tail",
                "stress" if z >= 37 else "boundary" if z >= 8 else "ordinary",
                z in (2, 8, 12, 36),
            )
    for n, x, prob in [(12, 4, 0.25), (800, 85, 0.05), (1000, 75, 0.025), (500, 12, 0.001)]:
        p = M(str(prob))
        goal = mp.fsum(math.comb(n, k) * p**k * (1 - p) ** (n - k) for k in range(x + 1, n + 1))
        add(
            role,
            "defects-" + str(n),
            "Probability of more than " + str(x) + " defects in " + str(n),
            "calc.stats",
            {
                "action": "distribution",
                "family": {"kind": "binomial", "n": n, "p": prob},
                "query": {"kind": "survival", "x": x},
            },
            {"value": goal},
            "tail",
            "boundary",
            True,
        )
    for offset in (0, 10**6, 10**9, 10**12, 10**14):
        # All calibration abscissae are exactly representable in binary64.
        xs = [offset + i for i in range(7)]
        ys = [4 * i + 3 + e for i, e in enumerate([1, -1, 0, 0, 0, -1, 1])]
        add(
            role,
            "calibration-" + str(offset),
            "Slope, midpoint forecast and mean squared residual with shifted timestamps",
            "stats.regression",
            {"model": "linearAxB", "x": xs, "y": ys, "forecastAt": offset + 3},
            {"coefficients": [4, 3 - 4 * offset], "forecast": 15, "mse": "0.8"},
            "fit",
            "stress" if offset >= 10**12 else "boundary" if offset else "ordinary",
            offset in (0, 10**9),
        )
    expr(
        role,
        "decay",
        "Half-life from an exponential decay constant",
        "ln(2)/0.000012",
        mp.log(2) / M("0.000012"),
    )
    for name, category, start, end, val, goal in [
        ("pressure", "pressure", "atm", "Pa", "2.75", "278643.75"),
        ("temperature", "temperature", "C", "F", "-12.5", "9.5"),
        ("energy", "energy", "kWh", "J", "13.75", "49500000"),
    ]:
        add(
            role,
            name,
            "Laboratory conversion from " + start + " to " + end,
            "units.convert",
            {"category": category, "from": start, "to": end, "value": val},
            {"value": goal},
            "decimal",
            ui=True,
        )


def mathematics():
    role = "mathematics"
    for k in (6, 15, 20, 25, 30, 31, 32, 33):
        expr(
            role,
            "cancel-" + str(k),
            "Keep a one-unit increment through cancellation",
            "10^" + str(k) + "+1-10^" + str(k),
            "1",
            goal="identity",
            kind="boundary",
            ui=k in (20, 33),
        )
    integral(role, "even", "Integral of an even quartic", "x^4-2*x^2+1", -1, 1, M(16) / 15)
    integral(role, "reversed", "Reverse the limits of an integral", "x^4-2*x^2+1", 1, -1, -M(16) / 15)
    integral(
        role, "oscillation", "Moderate oscillation on [0,1]", "sin(77*x)", 0, 1, (1 - mp.cos(77)) / 77
    )
    # Every member is positive and smooth throughout the interval. The
    # antiderivative is arctan((x-c)/w), with neither endpoint singular.
    for place in ("0.18371", "0.51234", "0.98765"):
        for m in (2, 4, 6, 8, 10):
            w = M(10) ** -m
            c = M(place)
            width = "0." + "0" * (m - 1) + "1"
            formula = width + "/((x-" + place + ")^2+" + width + "^2)"
            target = mp.atan((1 - c) / w) + mp.atan(c / w)
            integral(
                role,
                "peak-" + place[2:] + "-" + str(m),
                "Unit-interval Lorentzian, width 10^-" + str(m),
                formula,
                0,
                1,
                target,
                "stress" if m >= 6 else "boundary",
                place == "0.18371" and m in (2, 8),
            )
    for k in (5, 15, 25, 30):
        dx = "0." + "0" * (k - 1) + "1"
        add(
            role,
            "det-" + str(k),
            "Determinant of an almost rank-one matrix",
            "calc.matrix",
            {"action": "det", "a": [["1", "1"], ["1", "1." + dx[2:]]]},
            {"value": dx},
            "tail",
            "boundary",
            k in (5, 25),
        )
    # One ordinary derivative and a tiny derivative after a large translation.
    for j in (0, 4, 8, 12):
        add(
            role,
            "derivative-" + str(j),
            "Local gradient is invariant under a constant offset",
            "calc.calculus",
            {"action": "derivative", "expression": str(10**j) + "+x^3", "x0": 1, "angleUnit": "rad"},
            {"value": "3"},
            "calculus",
            "stress" if j >= 8 else "ordinary",
            j in (0, 8),
        )


def teaching():
    role = "teaching"
    for values in [[2, 4, 4, 4, 5, 5, 7, 9], [81, 83, 88, 89, 89, 90], [8, 8, 8, 8]]:
        a = list(map(M, values))
        mean = mp.fsum(a) / len(a)
        ss = mp.fsum((x - mean) ** 2 for x in a)
        add(
            role,
            "spread-" + str(len(a)),
            "Compare sample and population spread on the same scores",
            "calc.stats",
            {"action": "summary", "values": values},
            {
                "n": len(a),
                "mean": mean,
                "populationStd": mp.sqrt(ss / len(a)),
                "sampleStd": mp.sqrt(ss / (len(a) - 1)),
            },
            "elementary",
            ui=True,
        )
    for key, angle, want in [("degrees", "deg", M(".5")), ("radians", "rad", mp.sin(30))]:
        expr(role, key, "Check angle mode before evaluating a sine", "sin(30)", want, angle)
    for key, formula, value in [
        ("priority", "(6/2)*(1+2)", 9),
        ("parens", "6/(2*(1+2))", 1),
        ("power", "-(3^2)", -9),
        ("negative", "(-3)^2", 9),
        ("fraction", "1/3+1/7", M(10) / 21),
        ("mark", "(68+79+91+84)/4", M("80.5")),
    ]:
        expr(role, key, "Read grouping and arithmetic exactly", formula, value, goal="decimal")
    add(
        role,
        "no-unique",
        "Do not invent a unique answer for dependent equations",
        "calc.equation",
        {"action": "linear", "matrix": [["1", "2"], ["2", "4"]], "rhs": ["3", "6"]},
        {"$error": "domain_error"},
        "identity",
        "refusal",
    )
    add(
        role,
        "inconsistent",
        "Classify contradictory equations",
        "calc.equation",
        {"action": "classifiedLinear", "matrix": [["1", "2"], ["2", "4"]], "rhs": ["3", "7"]},
        {"classification": "inconsistent"},
        "identity",
        "boundary",
    )
    add(
        role,
        "corrected",
        "Correct one coefficient and solve the system",
        "calc.equation",
        {"action": "linear", "matrix": [["1", "2"], ["2", "5"]], "rhs": ["3", "7"]},
        {"values": [1, 1]},
        "identity",
        ui=True,
    )


def build():
    for f in (civil, economics, science, mathematics, teaching):
        f()
    assert len({c["id"] for c in cases}) == len(cases)
    payload = {"cases": cases, "limits": limits, "precision": mp.dps, "version": 1}
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    return dict(payload, sha256=hashlib.sha256(raw.encode("ascii")).hexdigest())


def at(result, path):
    for part in path.split("."):
        result = result[int(part)] if isinstance(result, list) else result[part]
    return result


def judge(case, envelope):
    verdicts = []

    def visit(field, want, got):
        if isinstance(want, list):
            if not isinstance(got, list) or len(want) != len(got):
                verdicts.append({"field": field, "pass": False, "issue": "shape"})
                return
            for i, (w, g) in enumerate(zip(want, got)):
                visit(field + "." + str(i), w, g)
            return
        row = {"field": field, "expected": want, "actual": got}
        if field in ("status", "classification", "$error"):
            row["pass"] = want == got
        elif type(got) not in (str, int, float):
            row["pass"] = False
        else:
            try:
                w = M(str(want))
                g = M(str(got).replace("−", "-"))
                delta = abs(w - g)
                budget = M(case["atol"]) + abs(w) * M(case["rtol"])
                row.update(error=mp.nstr(delta, 12), tolerance=mp.nstr(budget, 12))
                row["pass"] = bool(mp.isfinite(g) and delta <= budget)
            except (ValueError, ZeroDivisionError, TypeError):
                row["pass"] = False
        verdicts.append(row)

    try:
        if "$error" in case["checks"]:
            if envelope["ok"] != "false":
                return [{"pass": False, "issue": "expected refusal"}]
            visit("$error", case["checks"]["$error"], envelope["error"]["code"])
        else:
            if envelope["ok"] != "true":
                return [
                    {"pass": False, "issue": "refused", "actual": envelope.get("error", {}).get("code")}
                ]
            for key, value in case["checks"].items():
                visit(key, value, at(envelope["result"], key))
    except (KeyError, IndexError, TypeError) as e:
        verdicts.append({"pass": False, "issue": "missing field", "field": str(e)})
    assert verdicts
    return verdicts


def assess(case, text):
    envelope = json.loads(text, parse_float=str)
    ordinary = judge(case, envelope)
    result = envelope.get("result", {})
    # Apply the same targets and same error limits independently to
    # the compatibility field and the decimal used by the display.
    extended = result.get("normalTail")
    checks = ordinary
    if extended is not None:
        probability = "value" if case["op"] == "calc.stats" else "p"
        if probability not in case["checks"] or type(extended.get("decimal")) is not str:
            checks = [{"pass": False, "issue": "unusable tail"}]
        else:
            display = {**result, probability: extended["decimal"]}
            checks = judge(case, {**envelope, "result": display})
    status = result.get("status")
    stopped = (
        result.get("convergence") == "not_converged"
        or result.get("exactness") == "inconclusive"
        or status in ("budget_exhausted", "unresolved_narrow_feature")
    )
    if (
        case["req"].get("action") == "integral"
        and not stopped
        and (status != "converged" or result.get("convergence") != "converged")
    ):
        checks = checks + [{"pass": False, "issue": "missing convergence status"}]
    return {
        "checks": checks,
        "raw": ordinary,
        "extended": extended,
        "status": status,
        "stopped": stopped,
    }


def check(plan, evidence):
    if evidence["plan"] != plan["sha256"] or len(evidence["pairs"]) != len(plan["cases"]):
        raise ValueError("Evidence does not match the registered plan")
    rows = []
    for c, p in zip(plan["cases"], evidence["pairs"]):
        if p["id"] != c["id"]:
            raise ValueError("Unexpected order or missing result")
        both = [assess(c, p[key]) for key in ("native", "wasm")]
        parity = p["native"] == p["wasm"]
        ok = parity and all(v["pass"] for side in both for v in side["checks"])
        raw = parity and all(v["pass"] for side in both for v in side["raw"])
        stopped = any(side["stopped"] for side in both)
        verdict = (
            "failed"
            if not ok
            else "inconclusive"
            if stopped
            else "expected_refusal"
            if c["kind"] == "refusal"
            else "matched"
        )
        rows.append(
            dict(
                id=c["id"],
                role=c["role"],
                kind=c["kind"],
                matches=ok,
                rawMatches=raw,
                parity=parity,
                verdict=verdict,
                native=both[0],
                **({} if parity else {"wasm": both[1]}),
            )
        )
    return {
        "plan": plan["sha256"],
        "results": rows,
        "total": len(rows),
        "matches": sum(r["matches"] for r in rows),
        "parity": sum(r["parity"] for r in rows),
        "rawMatches": sum(r["rawMatches"] for r in rows),
        "rawMisses": [r["id"] for r in rows if not r["rawMatches"]],
        "refusals": [r["id"] for r in rows if r["verdict"] == "expected_refusal"],
        "inconclusive": [r["id"] for r in rows if r["verdict"] == "inconclusive"],
        "failures": [r["id"] for r in rows if r["verdict"] == "failed"],
    }


if __name__ == "__main__":
    experiment = build()
    if sys.argv[1] == "plan":
        print(json.dumps(experiment, ensure_ascii=True, allow_nan=False))
    elif sys.argv[1] == "judge":
        print(json.dumps(check(experiment, json.load(sys.stdin)), ensure_ascii=True, allow_nan=False))
    else:
        raise SystemExit("Use plan or judge")

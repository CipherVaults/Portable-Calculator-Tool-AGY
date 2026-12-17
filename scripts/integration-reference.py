"""Closed-form integration references with registered inputs and tolerances.

Require mpmath 1.3.0. Keep the two original plans independent. The runner
compares a digest of each serialized plan before sending any of its cases
to either engine. No integration routine from the application is used.
"""

import hashlib
import json

import mpmath as m


def register(rows, sorted_keys):
    doc = json.dumps(
        {"atol": "1e-9", "rtol": "1e-9", "rows": rows},
        sort_keys=sorted_keys,
        separators=(",", ":"),
    )
    return {"sha256": hashlib.sha256(doc.encode("ascii")).hexdigest(), "payload": doc}


def translated():
    """Integrate Lorentz, Gaussian, Laplace, two-peak and power families."""
    m.mp.dps = 94
    p = m.mpf
    rows = []

    def add(tag, expr, a, b, goal, kind="ordinary", forced=False):
        r = {
            "action": "integral",
            "expression": expr,
            "a": a,
            "b": b,
            "angleUnit": "rad",
        }
        if forced:
            r["breakpoints"] = [float(forced)]
        rows.append(
            {
                "op": "calc.calculus",
                "name": tag,
                "req": r,
                "want": m.nstr(goal, 73),
                "kind": kind,
            }
        )

    for place in ["0.18371", "0.51234", "0.98765", "0.3456789", "-0.279", "1337.2345"]:
        z = p(place)
        a = int(m.floor(z))
        b = a + 1
        for power in [2, 4, 6, 8, 10, 12]:
            w = "0." + "0" * (power - 1) + "1"
            width = p(w)
            x = "(x-" + place + ")" if z >= 0 else "(x+" + place[1:] + ")"
            ref = m.atan((b - z) / width) + m.atan((z - a) / width)
            g = m.sqrt(m.pi) / 2 * (m.erf((b - z) / width) + m.erf((z - a) / width))
            laplace = 2 - m.exp(-abs(b - z) / width) - m.exp(-abs(z - a) / width)
            kind = "stress" if power >= 8 else "ordinary"
            for name, f, goal in [
                ("lorentz", w + "/(" + x + "^2+" + w + "^2)", ref),
                ("normal", "exp(-(" + x + "/" + w + ")^2)/" + w, g),
                ("laplace", "exp(-abs(" + x + ")/" + w + ")/" + w, laplace),
                ("shift", "1+exp(-(" + x + "/" + w + ")^2)/" + w, 1 + g),
            ]:
                tag = name + place + "-" + str(power)
                add(tag, f, a, b, goal, kind)
                add(tag + "-reverse", f, b, a, -goal, kind)
                add(tag + "-guided", f, a, b, goal, kind, place)
    for k in [2, 5, 8, 10, 12]:
        w = "0." + "0" * (k - 1) + "1"
        a = p("0.33331")
        b = p("0.77777")
        target = (
            m.sqrt(m.pi)
            / 2
            * sum(m.erf((1 - t) / p(w)) + m.erf(t / p(w)) for t in [a, b])
        )
        add(
            "two" + str(k),
            "(exp(-((x-0.33331)/" + w + ")^2)+exp(-((x-0.77777)/" + w + ")^2))/" + w,
            0,
            1,
            target,
            "stress",
        )
    for n in [0, 1, 7, 10, 20, 100, 400]:
        for x in ["(x-0.5)", "(0.5-x)", "(x+0.25)"]:
            z = p("-0.25") if "+" in x else p("0.5")
            goal = ((1 - z) ** (n + 1) - (-z) ** (n + 1)) / (n + 1)
            if "-" in x and x[1] != "x":
                goal *= (-1) ** n
            add(x + str(n), x + "^" + str(n), 0, 1, goal)
    return register(rows, True)


def transformed():
    """Change variables to u = g(x)/w and include the Jacobian.

    The complete Gaussian is a sufficient reference here. Even the
    nearest endpoint lies over 1,000 widths from the center. The omitted
    tail is below exp(-1000**2), far smaller than the comparison limits.
    """
    m.mp.dps = 85
    r = []

    def add(label, expr, low, high, area, breakpoint=None):
        req = {
            "action": "integral",
            "expression": expr,
            "a": low,
            "b": high,
            "angleUnit": "rad",
        }
        if breakpoint is not None:
            req["breakpoints"] = [float(breakpoint)]
        r.append(
            {"op": "calc.calculus", "name": label, "req": req, "want": m.nstr(area, 72)}
        )

    for p in [4, 6, 8, 10]:
        w = "0." + "0" * (p - 1) + "1"
        weight = m.sqrt(m.pi)
        for term, scale in [
            ("2*x-0.2469", 2),
            ("0.2469-2*x", 2),
            ("x/2-0.061725", 0.5),
            ("0.061725-x/2", 0.5),
            ("x-3/4", 1),
            ("x-(1/8)", 1),
            ("((x+0.25)-0.625)", 1),
            ("(-x+0.75)", 1),
            ("(x+(-0.25))", 1),
        ]:
            add(
                "affine" + str(p) + ":" + term,
                "1+exp(-((" + term + ")/" + w + ")^2)/" + w,
                0,
                1,
                1 + weight / scale,
            )
        add(
            "origin" + str(p),
            "2+exp(-(x/" + w + ")^2)/" + w,
            -0.234,
            1,
            2 * m.mpf("1.234") + weight,
        )
        for term, jacobian, t0 in [
            ("sin(x)-0.12345", "cos(x)", m.asin(m.mpf("0.12345"))),
            ("x^2-0.09", "2*x", m.mpf("0.3")),
            ("exp(x)-1.625", "exp(x)", m.log(m.mpf("1.625"))),
        ]:
            for shift in [0, 1]:
                for guided in [False, True]:
                    add(
                        f"curve{p}:{term} {shift} {guided}",
                        str(shift)
                        + "+"
                        + jacobian
                        + "*exp(-(("
                        + term
                        + ")/"
                        + w
                        + ")^2)/"
                        + w,
                        0,
                        1,
                        shift + weight,
                        t0 if guided else None,
                    )
    return register(r, False)


if __name__ == "__main__":
    print(json.dumps({"translated": translated(), "transformed": transformed()}))

"""Independent periodic return checks. Run via financial-reference.mjs.

Build the reference plan before observing either engine. Both the original
flow strings and the expected answers are pinned, including the error cases.
"""

import argparse
from decimal import Decimal as D, localcontext
import hashlib
import json
import random
import sys


def reference():
    def show(v):
        return str(v.normalize()) if v else "0"

    cases = []

    def add(label, flows, outcome, rates=()):
        vals = [D(f) for f in flows]
        assert all(len(s.normalize().as_tuple().digits) <= 34 for s in vals), label
        if rates:
            rates = sorted(set(map(D, rates)))
            assert (outcome == "multiple") == (len(rates) > 1)
            for i in rates:
                x = 1 + i / 100
                a, h = D(0), D(0)
                for f in vals:
                    a = a * x + f
                    h = h * x + abs(f)
                assert x > 0 and abs(a) < h * D("1e-83"), (label, a, h)
        row = {
            "id": label,
            "op": "financial.calculate",
            "req": {"mode": "cash", "solve": "irr", "flows": [show(v) for v in vals]},
            "status": outcome,
            "roots": list(map(show, rates)),
            "selected": show(min(rates, key=lambda v: (abs(v), v))) if rates else None,
        }
        cases.append(row)

    def factored(label, roots, scale=1, pad=(0, 0)):
        c = [D(scale)]
        for val in roots:
            g = D(1) + D(val) / 100
            c = [a - b * g for a, b in zip(c + [D(0)], [D(0)] + c)]
        irrs = [D(v) for v in roots if D(v) > -100]
        state = (
            "multiple"
            if len(set(irrs)) > 1
            else "tangent"
            if len(irrs) > 1
            else "unique"
            if irrs
            else "none"
        )
        add(label, [D(0)] * pad[0] + c + [D(0)] * pad[1], state, irrs)

    def split_cubic(label, gap):
        # 100*g^3 - 120*g^2 - 99*g + 121 = (10g - 11)^2 (g + 1).
        # Increasing the constant removes both roots. Decreasing splits them about 1.1.
        gap = D(gap)

        def f(x):
            return (10 * x - 11) ** 2 * (x + 1) - gap

        def root(left, right):
            assert f(left) * f(right) < 0
            for _ in range(360):
                mid = (left + right) / 2
                if f(left) * f(mid) <= 0:
                    right = mid
                else:
                    left = mid
            return ((left + right) / 2 - 1) * 100

        add(label + "-none", [100, -120, -99, 121 + gap], "none")
        add(
            label + "-pair",
            [100, -120, -99, 121 - gap],
            "multiple",
            [root(0, D("1.1")), root(D("1.1"), 2)],
        )

    with localcontext() as ctx:
        ctx.prec = 132
        add("original-N029", [100, -120, -99, 121], "tangent", [10])
        add("original-N030", [-100, 220, -121, 0], "tangent", [10])
        add("original-N031", [-100, 220, -121], "tangent", [10])
        for i in [4, 14, 19, 23, 27, 30, 31]:
            split_cubic("cubic-e-" + str(i), "1e-" + str(i))
        for tag, vs in [
            ("unique", [10]),
            ("none", [-110, -130]),
            ("multiple", [10, 20]),
            ("tie", [-10, 10]),
            ("more", [5, 10, 20]),
            ("mixed", [-50, 0, 15, 30]),
            ("fifth", [10] * 5),
            ("triple", [10, 10, 10, -200]),
            ("samefactor", [-25, -25, 30, 30]),
            ("mixed-factor", [-20, -20, 10, 40]),
            ("dyadic", [100, 100]),
            ("neutral", [0, 0, 0]),
            ("negative", [-90]),
            ("near-floor", ["-99.99999999999999999999999999999"]),
            ("near-pair", ["5", "5.000000000000000000001"]),
            ("small", ["1e-26"]),
            ("zero", [0]),
        ]:
            factored(tag, vs)
        for exp in [-9000, -200, -25, 0, 25, 200, 9000]:
            factored("scaled-double-" + str(exp), [10, 10, -200], "-1e" + str(exp + 2))
            factored("scaled-split-" + str(exp), [10, 20], "1e" + str(exp))
            factored("scaled-none-" + str(exp), [-120, -135, -170], "1e" + str(exp))
            factored("padded-" + str(exp), [10, 10, -200], "1e" + str(exp), pad=(3, 4))
        add("three-growth-rates", [-100, 360, -431, "171.6"], "multiple", [10, 20, 30])
        add("irrational-growth", [1, 0, -4, 0, 4], "tangent", [(D(2).sqrt() - 1) * 100])
        add("mixed-sign-no-root", [-100, 200, -101], "none")
        add("all-zero", [0, 0, 0], "indeterminate")
        add("all-positive", [1, 2, 1], "none")
        add("all-negative", [-1, -4, -2], "none")
        add("two-period-zero", [-10, 0, 10], "unique", [0])
        add("periods-254-zero", [-100] + [0] * 253 + [100], "unique", [0])
        add(
            "periods-254",
            [-100] + [0] * 253 + [130],
            "unique",
            [(ctx.power(D("1.3"), 1 / D(254)) - 1) * 100],
        )
        add("sparse-middle", [-1] + [0] * 119 + [2] + [0] * 119 + [-1], "tangent", [0])
        add("guard-floor", [1, "-1e-75"], "unresolved")
        add(
            "close-zero-pair",
            [1, -2, "0.9999999999999999999999999999999999"],
            "multiple",
            ["-1e-15", "1e-15"],
        )
        add("floor-wide", [-1, "1e80"], "unique", [(D("1e80") - 1) * 100])

    return cases


def symbolic():
    """Count distinct roots by Sturm's theorem and isolate them over the rationals."""
    import sympy as sp

    g = sp.symbols("g")
    rng = random.Random(121526111)
    cases = []

    def add(name, coeffs, scale):
        poly = sp.Poly.from_list([int(c) for c in coeffs], gens=g)
        sq = poly.sqf_part()
        n = int(sq.count_roots(0, sp.oo))
        raw = poly.intervals(eps=sp.Rational(1, 10**48), inf=sp.Integer(0))
        assert n == len(raw)
        expected = []
        for (lo, hi), multiplicity in raw:
            assert lo > 0 and hi - lo <= sp.Rational(1, 10**48)
            t = (lo + hi) * 50 - 100
            expected.append(D(int(t.p)) / D(int(t.q)))
        status = (
            "multiple" if n > 1 else ("tangent" if raw[0][1] > 1 else "unique") if n else "none"
        )
        cases.append(
            {
                "id": name,
                "op": "financial.calculate",
                "req": {
                    "mode": "cash",
                    "solve": "irr",
                    "flows": [str(v) + "e" + str(scale) for v in coeffs],
                },
                "status": status,
                "roots": list(map(str, expected)),
                "selected": str(min(expected, key=lambda v: (abs(v), v))) if n else None,
            }
        )

    with localcontext() as ctx:
        ctx.prec = 128
        for i in range(600):
            degree = 1 + (i % 15)
            coeffs = [rng.randint(-999, 999) for _ in range(degree + 1)]
            coeffs[0] = coeffs[0] or 1
            coeffs[-1] = coeffs[-1] or -1
            add("random-" + str(i), coeffs, rng.choice([0, 0, 0, -15, 15, -900, 900]))
        for i in range(125):
            # Exact repeated roots, including irrational roots of quadratic factors.
            a, b = rng.randint(1, 12), rng.randint(1, 17)
            f = a * g - b if i % 2 else a * g * g - b
            p = sp.Poly(f ** (2 + i % 3) * (rng.randint(1, 7) * g + rng.randint(1, 19)), g)
            add("repeated-" + str(i), p.all_coeffs(), rng.choice([0, -900, 900]))
        for i in range(75):
            a, b = rng.randint(1, 100), rng.randint(1, 100)
            d = rng.randint(8, 26)
            # Raise/lower a double minimum by one unit before common scaling.
            e = rng.choice([1, -1])
            p = sp.Poly((a * g - b) ** 2 * (g + 1) * (10**d) + e, g)
            add("perturb-" + str(i), p.all_coeffs(), -d)
    assert len(cases) == 800

    return cases


def close(est, ref):
    ref = D(ref)
    return abs(D(est) - ref) <= max(D("1e-27"), abs(ref) * D("1e-29"))


def evaluate(ref, row):
    assert ref["id"] == row["id"]
    if row["native"] != row["wasm"]:
        return "parity"
    reply = json.loads(row["native"])
    if not ref["roots"]:
        if reply["ok"] != "false" or "result" in reply:
            return "unexpected solution"
        e = reply["error"]
        return (
            ""
            if {
                "none": "domain_error",
                "unresolved": "irr_unresolved",
                "indeterminate": "irr_indeterminate",
            }[ref["status"]]
            == e["code"]
            else "different refusal"
        )
    if reply["ok"] != "true":
        return "unexpected refusal"
    out = reply["result"]
    rr = out.get("roots", [])
    if len(rr) != len(ref["roots"]):
        return "root count"
    if out.get("status") != ref["status"]:
        return "classification"
    if any(not close(a, b) for a, b in zip(rr, ref["roots"])):
        return "accuracy"
    if (
        out.get("method") != "descartesSubdivision"
        or out.get("arithmeticTier") != "decimal34"
        or out.get("exactness") != "approximate"
    ):
        return "method"
    chosen = out["values"]["irr"]
    if (
        chosen not in rr
        or chosen != min(rr, key=lambda r: (abs(D(r)), D(r)))
        or not close(chosen, ref["selected"])
    ):
        return "selection"
    if list(map(D, rr)) != sorted(set(map(D, rr))):
        return "duplicate or order"
    for r in rr:
        g = 1 + D(r) / 100
        if g <= 0:
            return "outside domain"
        p = h = D(0)
        for f in ref["req"]["flows"]:
            p = p * g + D(f)
            h = h * g + abs(D(f))
        if abs(p) > h * D("1e-27"):
            return "backward error"
        if r == out["values"]["irr"]:
            if "residual" not in out or abs(
                D(out["residual"]) * (g ** (len(ref["req"]["flows"]) - 1)) - p
            ) > h * D("1e-30"):
                return "residual"
    return ""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--symbolic", action="store_true")
    parser.add_argument("--score", action="store_true")
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Run with assertions enabled.")
    if args.symbolic:
        digest = "698f723cab1b442322130eccfb2af9e282057a84d46fdd3849d9355a526e9c5d"
    else:
        digest = "c70c15bad7bbf7d7e10a34c94448b2b154b8c331de1dcabdc84ec8eba622e3d2"
    if args.score:
        observed = json.load(sys.stdin)
        cases = observed["cases"]
    else:
        cases = symbolic() if args.symbolic else reference()
    encoded = json.dumps(cases, sort_keys=True, separators=(",", ":")).encode()
    assert hashlib.sha256(encoded).hexdigest() == digest, (
        "The reference plan differs from the reviewed cases."
    )
    if not args.score:
        print(json.dumps({"cases": cases, "digest": digest}))
        return
    with localcontext() as ctx:
        ctx.prec = 155
        rows = [
            {"id": ref["id"], "failure": evaluate(ref, obs)}
            for ref, obs in zip(cases, observed["rows"], strict=True)
        ]
    print(
        json.dumps(
            {
                "total": len(rows),
                "roots": sum(len(c["roots"]) for c in cases),
                "failures": [row for row in rows if row["failure"]],
            }
        )
    )


if __name__ == "__main__":
    main()

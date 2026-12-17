"""Normal probability checks that share no calculation code with the engine.
Generate the three registered plans before collecting any responses.
"""

import hashlib
import json
import math

import mpmath as m


def register(payload, digest, count):
    if hashlib.sha256(payload.encode("ascii")).hexdigest() != digest:
        raise ValueError("Reference inputs or expected values changed")
    plan = json.loads(payload)
    if len(plan["rows"]) != count:
        raise ValueError("Incomplete normal reference plan")
    plan["sha256"] = digest
    return plan


def tails():
    m.mp.dps = 100

    def Q(x):
        return m.erfc(m.mpf(x) / m.sqrt(2)) / 2

    rows = []

    def dist(q, mu=0, sigma=1):
        r = {
            "action": "distribution",
            "family": {"kind": "normal", "mean": mu, "sigma": sigma},
            "query": q,
        }
        return ["calc.stats", r]

    def case(args, want):
        op, r = args
        if want < m.mpf("1e-9999"):
            goal = {"upperBound": "1e-9999"}
        else:
            goal = {"decimal": m.nstr(want, 75)}
        rows.append({"op": op, "req": r, "goal": goal})

    for z in [
        37,
        37.5,
        37.519,
        38,
        38.25,
        38.5,
        39,
        40,
        50,
        64,
        100,
        128,
        200,
        210,
        214,
        214.5,
        214.55,
        214.575,
        214.6,
        215,
        216,
        1000,
    ]:
        base = Q(z)
        for kind, x in [("survival", z), ("cdf", -z), ("rightInclusive", z)]:
            case(dist({"kind": kind, "x": x}), base)
        for alternative, y, f in [
            ("greater", z, 1),
            ("less", -z, 1),
            ("twoSided", z, 2),
            ("twoSided", -z, 2),
        ]:
            case(
                [
                    "stats.inference",
                    {
                        "kind": "z1",
                        "sample": {"n": 100, "mean": y},
                        "null": 0,
                        "sigma": 10,
                        "alternative": alternative,
                    },
                ],
                base * f,
            )
        for b in [
            math.nextafter(float(z), math.inf),
            z + 1e-9,
            z + 0.00001,
            z + 0.01,
            z + 0.1,
            z + 1,
            z + 20,
        ]:
            w = base - Q(b)
            for lo, hi in [(z, b), (-b, -z)]:
                case(dist({"kind": "interval", "lo": lo, "hi": hi}), w)
        for mu, sig in [(181, 2), (-78, 0.125)]:
            x = mu + sig * z
            zz = (m.mpf(x) - mu) / sig
            if zz >= 37:
                case(dist({"kind": "survival", "x": x}, mu, sig), Q(zz))
    for i in range(513):
        z = 37 + i * 178 / 512
        case(dist({"kind": "survival", "x": z}), Q(z))
    data = json.dumps(
        {"version": 1, "rtol": "1e-10", "atol": "0", "rows": rows},
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
    )
    return register(data, "0c78a6f88a9e7baf5467d8372e5954dd877c483b109e06fbd8771b379ec2f0e1", 1019)


def narrow():

    # For tiny widths use the integral over an independent unit interval,
    # retaining each binary64 endpoint exactly before forming the difference.
    m.mp.dps = 90
    rows = []

    def interval(lo, hi, mu, sig):
        a, b, u, s = map(m.mpf, (lo, hi, mu, sig))
        z = (a - u) / s
        w = (b - a) / s
        assert w > 0
        p = (
            w
            * m.exp(-z * z / 2)
            / m.sqrt(2 * m.pi)
            * m.quad(lambda t: m.exp(-w * t * (z + w * t / 2)), [0, 1])
        )
        r = {
            "action": "distribution",
            "family": {"kind": "normal", "mean": mu, "sigma": sig},
            "query": {"kind": "interval", "lo": lo, "hi": hi},
        }
        rows.append(
            {"op": "calc.stats", "req": r, "goal": {"decimal": m.nstr(p, 65, min_fixed=0, max_fixed=0)}}
        )

    for z in [
        0.0,
        1e-308,
        0.1,
        0.25,
        1.0,
        4.0,
        8.0,
        12.0,
        18.0,
        25.0,
        33.0,
        36.0,
        36.99,
        37.0,
        38.0,
        40.0,
        50.0,
        125.0,
        200.0,
    ]:
        for w in [0.0, 1e-12, 1e-8, 0.0001, 0.00125]:
            x = z + w or z
            if x == z:
                x = math.nextafter(z, math.inf)
            for a, b in [(z, x), (-x, -z)]:
                interval(a, b, 0, 1)
    for u, s in [(0, 1e307), (1, 1e300), (1e308, 1e307), (-5, 1), (38, 1), (-200, 1)]:
        for d in [5e-324, 2e-315, 1e-307, 1e-200, 1e-29]:
            for a, b in [(0, d), (-d, 0), (-d, d)]:
                interval(a, b, u, s)
    data = json.dumps({"rtol": "1e-10", "rows": rows}, ensure_ascii=False, separators=(",", ":"))
    return register(data, "adee321bdb3c0148198919a7f62eaa56cd4254ceb5303dcfdc6a95c959dcc968", 280)


def cutoff():
    m.mp.dps = 100
    rows = []

    def Q(x):
        return m.erfc(x / m.sqrt(2)) / 2

    for k in [1, 2]:
        for power in [-302, -309, -333, -350, -899, -4732, -9240, -9998, -9999]:
            seed = float(m.sqrt(2 * abs(power) * m.log(10)))
            center = m.findroot(lambda z, k=k, power=power: m.log10(k * Q(z)) - power, (seed - 1, seed))
            for off in range(-3, 4):
                z = float(center) + off * math.ulp(float(center))
                p = k * Q(z)
                goal = {"upperBound": "1e-9999"} if p < m.mpf("1e-9999") else {"decimal": m.nstr(p, 75)}
                rows.append(
                    {
                        "op": "stats.inference",
                        "req": {
                            "kind": "z1",
                            "sigma": 1,
                            "sample": {"mean": z, "n": 1},
                            "alternative": "greater" if k == 1 else "twoSided",
                        },
                        "goal": goal,
                    }
                )
    data = json.dumps({"rtol": "1e-10", "rows": rows}, separators=(",", ":"))
    return register(data, "24acdd8087b51bfdefa5acbf432640e8feff965d55281efea8b22574bd04d155", 126)


if __name__ == "__main__":
    print(json.dumps({"tails": tails(), "narrow": narrow(), "cutoff": cutoff()}))

"""Independent Student t checks at the exact binary64 distribution inputs.

Use regularized incomplete beta at 110 digits. Close endpoints and very small
degrees of freedom get additional precision. The engine instead uses a local
quadrature for narrow intervals. Compare coefficients and exponents separately.
"""

import hashlib
import json
import math
from functools import lru_cache

import mpmath as m


@lru_cache(maxsize=None)
def tail(df, x, precision=110):
    with m.workdps(precision):
        nu = m.mpf(df)
        z = nu / (nu + m.mpf(x) ** 2)
        a = nu / 2
        if a >= 10000 and x >= 20 and z > m.mpf("0.7"):
            # Substitute u = z exp(-t/a) in B_z(a, 1/2) to avoid
            # cancellation in the hypergeometric continuation at z near 1.
            # The omitted relative contribution is at most exp(-260).
            integral = m.quadgl(
                lambda t: m.exp(-t) / m.sqrt(1 - z * m.exp(-t / a)),
                [0, 10, 40, 120, 260], maxdegree=5,
            )
            return z ** a * integral / (2 * a * m.beta(a, m.mpf("0.5")))
        return m.betainc(a, m.mpf("0.5"), 0, z, regularized=True) / 2


def area(df, lo, hi):
    # Around zero use I_{x²/(df+x²)} directly to avoid a subtraction
    # from 0.5. In the far tail take the difference of the small sides.
    with m.workdps(480 if df < 1e-60 else 110):
        nu = m.mpf(df)

        def middle(x):
            r = m.mpf(x) ** 2
            return m.betainc(m.mpf("0.5"), nu / 2, 0, r / (nu + r), regularized=True) / 2

        if lo < 0:
            return middle(-lo) + middle(hi)
        if hi <= min(1, m.sqrt(nu)):
            return middle(hi) - middle(lo)
        return tail(df, lo, m.mp.dps) - tail(df, hi, m.mp.dps)


def plan():
    m.mp.dps = 110
    rows = []

    def add(op, req, want):
        if not 0 < want <= 1:
            raise ValueError(f"Expected a strictly positive probability for {req}")
        if want < m.mpf("1e-9999"):
            goal = {"upperBound": "1e-9999"}
        else:
            goal = {"decimal": m.nstr(want, 45, min_fixed=0, max_fixed=0)}
        rows.append({"op": op, "req": req, "goal": goal})

    def distribution(df, q, want):
        req = {"action": "distribution", "family": {"kind": "studentT", "df": df}, "query": q}
        add("calc.stats", req, want)

    # Include the fractional-df overflow, Cauchy and inverse-square
    # special cases, subnormal tails, and both sides of the worksheet limit.
    samples = {
        0.01: [1e99, 1e100, 1e101, 1e308],
        1: [1e200, 1e299, 1e308],
        1.5: [1e199, 1e220, 1e308],
        2: [1e149, 1e155, 1e162, 1e200, 1e308],
        10: [1e30, 1e32, 1e40, 1e45, 1e100, 1e308],
        32.5: [1e10, 1e50, 1e200, 1e307, 1e308],
        99: [1e4, 1e5, 1e50, 1e100, 1e103],
        999: [50, 55, 60, 100, 1e6, 1e11, 1e12],
        99998: [37, 38, 39, 40, 100, 158.11388300841895, 160, 241, 242, 500],
        2000000: [36, 37, 38, 40, 50, 91, 150, 214, 215, 216, 217, 500],
    }
    for df, xs in samples.items():
        for x in xs:
            want = tail(df, x)
            distribution(df, {"kind": "survival", "x": x}, want)
            distribution(df, {"kind": "cdf", "x": -x}, want)
            if x < 1e308:
                hi = x * 1.25
                distribution(df, {"kind": "interval", "lo": x, "hi": hi}, area(df, x, hi))

    for df in [1e-320, 1e-100, 1e-20, 1e-5, 0.01, 0.05, 0.5, 1, 2, 10, 999, 99998, 2000000]:
        for x in [0, 1e-30, 1, 8, 40, 160, 1e100, 1e308]:
            hi = math.nextafter(x, math.inf)
            want = area(df, x, hi)
            distribution(df, {"kind": "interval", "lo": x, "hi": hi}, want)
            distribution(df, {"kind": "interval", "lo": -hi, "hi": -x}, want)
        for lo, hi in [(-1e-299, 1e-299), (-0.005, 0.002), (0, 1), (0.3, 2), (1, 1e300)]:
            distribution(df, {"kind": "interval", "lo": lo, "hi": hi}, area(df, lo, hi))

    for n in [1250, 2500, 10000, 50000]:
        for mean in [1, 2, 3]:
            for pooled in [True, False]:
                want = tail(2 * n - 2, mean * m.sqrt(m.mpf(n) / 2))
                for alternative in ["greater", "less", "twoSided"]:
                    req = {
                        "kind": "t2", "pooled": pooled, "alternative": alternative,
                        "sample": {"mean": -mean if alternative == "less" else mean, "sd": 1, "n": n},
                        "sample2": {"mean": 0, "sd": 1, "n": n},
                    }
                    add("stats.inference", req, want * (2 if alternative == "twoSided" else 1))

    payload = json.dumps({"rtol": "1e-10", "rows": rows}, separators=(",", ":"))
    digest = hashlib.sha256(payload.encode("ascii")).hexdigest()
    if digest != "316789dfe50c22b995a7f68b8ea0f035ce58aff42c0afe2eaaba7b185eb08244" or len(rows) != 519:
        raise ValueError("Student reference inputs or expected values changed")
    result = json.loads(payload)
    result["sha256"] = digest
    return result


def cutoff():
    # Find the centre of each sweep by solving Q_df(x)=10^-9999 or
    # P(x < T < x+width)=10^-9999 at high precision. Freeze the inputs,
    # then recompute the expected result at the exact rounded endpoints.
    m.mp.dps = 110
    rows = []

    def case(df, query, want):
        if want < m.mpf("1e-9999"):
            goal = {"upperBound": "1e-9999"}
        else:
            goal = {"decimal": m.nstr(want, 45, min_fixed=0, max_fixed=0)}
        req = {"action": "distribution", "family": {"kind": "studentT", "df": df}, "query": query}
        rows.append({"op": "calc.stats", "req": req, "goal": goal})

    def neighbors(center, steps):
        yield center
        lo = hi = center
        for _ in range(steps):
            lo = math.nextafter(lo, 0)
            hi = math.nextafter(hi, math.inf)
            yield lo
            yield hi

    for df, center in [
        (34, 6.60117363338727e+294),
        (40, 5.5713333699832295e+250),
        (51.25, 8.565990023280092e+195),
        (64, 1.3094590441254336e+157),
        (99, 9.63155352781457e+101),
        (150, 5.471754036644237e+67),
        (350, 6.852198327856316e+29),
        (512, 7.594622600408735e+20),
        (998, 328625135104.4495),
        (999, 321285311440.3511),
        (1500.5, 178062443.27971432),
        (2000, 4456461.594984576),
        (4999, 7065.942049937282),
        (9999, 994.3831244742388),
        (10000, 994.20163225984),
        (49999, 274.86913790176305),
        (80000, 249.46400920767346),
        (99998, 241.79068061771025),
        (100000, 241.79008150339897),
        (453201, 220.1222424888466),
        (1000000, 217.04972309908345),
        (1999999, 215.7971645859423),
        (2000000, 215.79716396266397),
    ]:
        for x in neighbors(center, 3):
            case(df, {"kind": "survival", "x": x}, tail(df, x))

    for df, center, width in [
        (34, 2.5879412087660934e+294, 1.134503866941668e+279),
        (34, 6.171255547284625e+294, 1.9415216568786097e+292),
        (34, 6.551146932443563e+294, 2.9122824853179142e+293),
        (99, 6.994578018364424e+101, 1.2433080910244666e+86),
        (99, 9.407490497241391e+101, 9.728841947287468e+98),
        (99, 9.606812707643226e+101, 1.4593262920931203e+100),
        (999, 312010439727.2894, 6.103515625e-05),
        (999, 320530429952.7371, 32160691.83586921),
        (999, 321204052661.6838, 482410377.5380382),
        (99998, 241.61919441789934, 2.842170943040401e-14),
        (99998, 241.77526509398618, 0.0006553651769731151),
        (99998, 241.78902594409084, 0.009830477654596725),
        (2000000, 215.6745992997473, 2.842170943040401e-14),
        (2000000, 215.7860100092696, 0.00047417779587659157),
        (2000000, 215.79596676505122, 0.007112666938148873),
    ]:
        for x in neighbors(center, 2):
            case(df, {"kind": "interval", "lo": x, "hi": x + width}, area(df, x, x + width))

    payload = json.dumps({"rtol": "1e-10", "rows": rows}, separators=(",", ":"))
    digest = hashlib.sha256(payload.encode("ascii")).hexdigest()
    if digest != "44aa49ce2d759030ea7ee580fc3c59dbb6257599d5021c9dac1e7d3b7e582be5" or len(rows) != 236:
        raise ValueError("Student cutoff inputs or expected values changed")
    result = json.loads(payload)
    result["sha256"] = digest
    return result


if __name__ == "__main__":
    print(json.dumps({"student": plan(), "student-cutoff": cutoff()}))

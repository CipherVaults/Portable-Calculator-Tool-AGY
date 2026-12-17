"""Independent decimal and SciPy reference for the Statistics mean procedures.

Use decimal-inference-reference.mjs. Python builds the plan before the
engines run, then scores observations against the saved targets.
"""

import collections
import hashlib
import json
import platform
import random
import sys
from decimal import Decimal as D
from decimal import getcontext, localcontext

import scipy
from scipy import stats

getcontext().prec = 140
SEED = 20261217
TOLERANCES = {
    "decimal": 2e-33,
    "sd": 3e-15,
    "critical": 5e-10,
    "p": 2e-9,
    "radius": 6e-10,
    "other": 5e-13,
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def inputs_digest(rows):
    inputs = [{"id": row["id"], "req": row["req"]} for row in rows]
    data = json.dumps(inputs, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(data).hexdigest()


def moments(s):
    """Use the definition of sample variance with frequency counts."""

    if "decimalValues" in s:
        rows = list(zip(map(D, s["decimalValues"]), s.get("freq", [1] * len(s["decimalValues"]))))
        n = sum(w for x, w in rows)
        sm = sum(x * w for x, w in rows)
        mean = sm / n
        sd = (sum(w * (x - mean) ** 2 for x, w in rows) / (n - 1)).sqrt() if n > 1 else None
        return n, sm, mean, sd
    n = s["n"]
    mean = D(s["decimalMean"])
    return n, n * mean, mean, D(str(s["sd"])) if "sd" in s else None


def loc(value):
    """Round only the returned decimal representation, not the comparison."""
    with localcontext() as c:
        c.prec = 34
        return str(+value)


def expected(req):
    """Keep mean differences as ratios until after subtracting the null."""
    kind = req["kind"]
    n, total, mean, sd = moments(req["sample"])
    one = "sample2" not in req
    m, total2, mean2, sd2 = (1, D(0), D(0), None) if one else moments(req["sample2"])
    num = total * m - total2 * n
    den = n * m
    data = {
        "sampleMeans": [loc(mean)] + ([] if one else [loc(mean2)]),
        "n": [n] + ([] if one else [m]),
        "sd": [str(sd) if sd is not None else None]
        + ([] if one else [str(sd2) if sd2 is not None else None]),
    }
    if kind == "f2":
        stat = float((sd / sd2) ** 2)
        data.update(
            statistic=stat,
            df=n - 1,
            df2=m - 1,
            p=min(1, 2 * min(stats.f.cdf(stat, n - 1, m - 1), stats.f.sf(stat, n - 1, m - 1))),
        )
        return data
    if kind.startswith("z"):
        se = (
            D(str(req["sigma"])) ** 2 / n + (D(0) if one else D(str(req["sigma2"])) ** 2 / m)
        ).sqrt()
        dist = stats.norm
    else:
        x = sd**2 / n
        y = D(0) if one else sd2**2 / m
        if one:
            df = n - 1
            se = x.sqrt()
        elif req.get("pooled"):
            df = n + m - 2
            pooled = (sd**2 * (n - 1) + sd2**2 * (m - 1)) / df
            se = (pooled * (D(1) / n + D(1) / m)).sqrt()
            data["pooledSd"] = float(pooled.sqrt())
        else:
            df = float((x + y) ** 2 / (x * x / (n - 1) + y * y / (m - 1)))
            se = (x + y).sqrt()
        data["df"] = df
        dist = stats.t(df)
    data.update(se=float(se), estimate=loc(num / den))
    if req.get("interval"):
        crit = dist.isf((1 - req.get("level", 0.95)) / 2)
        data.update(critical=crit, radius=str(se * D(str(crit))))
    else:
        diff = (num - den * D(req.get("decimalNull", "0"))) / den
        stat = float(diff / se)
        alt = req.get("alternative", "twoSided")
        p = (
            2 * dist.sf(abs(stat))
            if alt == "twoSided"
            else dist.sf(stat)
            if alt == "greater"
            else dist.cdf(stat)
        )
        data.update(statistic=stat, p=p, difference=loc(diff))
    return data


def plan(sources):
    rng = random.Random(SEED)
    rows = []

    def add(name, req, error=None):
        rows.append(
            {"id": name, "req": req, "target": expected(req) if not error else {"error": error}}
        )

    require(
        sources["sha256"] == "bb79fce98e85f12f1054f97cd66742962d7223afb265218940c130035aeda9d5",
        "Unexpected decimal reference catalog",
    )
    # Retain exact rows and multiplicities, then construct a hypothesis one
    # standard error below the sample mean. These tests extend the source data.
    for c in sources["cases"]:
        if c["op"] != "calc.stats" or "source" not in c:
            continue
        sample = {"decimalValues": c["req"]["decimalValues"]}
        if "frequency" in c["req"]:
            sample["freq"] = c["req"]["frequency"]
        n, _, mean, sd = moments(sample)
        if not sd or not all(x.is_finite() for x in [mean, sd]):
            continue
        add(
            "catalog/" + c["id"],
            {"kind": "t1", "decimalNull": loc(mean - sd / D(n).sqrt()), "sample": sample},
        )
    for shift in [
        "0",
        "10000000000000000",
        "-10000000000000000",
        "100000000000000000000000000000000",
    ]:
        for factor in ["1", "1e-190", "1e-75", "1e73", "1e185"]:
            a, b = D(shift), D(factor)
            vals = [str((a + x) * b) for x in (1, 2, 3, 4)]
            add(
                "translate/" + shift + "/" + factor,
                {"kind": "t1", "sample": {"decimalValues": vals}, "decimalNull": str(a * b)},
            )
    # Probe both very small and very large units. The outlier has zero
    # weight, so it must never affect a moment or the reference scale.
    for idx in range(1240):
        kind = ["t1", "t2", "z1", "z2", "f2"][idx % 5]
        two = kind.endswith("2")
        scale = D(10) ** rng.choice([-196, -157, -103, -7, -1, 0, 1, 46, 100, 162, 205])
        base = rng.choice([-1, 1]) * (10 ** rng.choice([0, 5, 11, 15, 17, 19, 21]))

        def sample(base=base, scale=scale):
            m = rng.randrange(3, 43)
            d = rng.randrange(-6, 9)
            freq = [rng.randrange(1, 14) for _ in range(m)] + [0]
            xs = [str((base + d + rng.randrange(-101, 102)) * scale) for _ in range(m)]
            return {"decimalValues": xs + ["1e9999"], "freq": freq}

        one = sample()
        req = {"kind": kind, "sample": one}
        if two:
            req["sample2"] = sample()
        if kind.startswith("z"):
            req["sigma"] = float(scale * 70)
            if two:
                req["sigma2"] = float(scale * 110)
        if kind == "t2":
            req["pooled"] = bool(rng.randrange(2))
        if kind != "f2":
            if rng.randrange(3) == 0:
                req.update(interval=True, level=rng.choice([0.5, 0.8, 0.9, 0.95, 0.99, 0.999]))
            else:
                req.update(
                    decimalNull=str((0 if two else base) * scale),
                    alternative=rng.choice(["twoSided", "less", "greater"]),
                )
        add("weighted/" + str(idx), req)
    for i in range(120):
        base = D(rng.choice([10**16, 10**20, -(10**24), 10**29]))

        def summary(base=base):
            return {
                "n": rng.randrange(2, 100001),
                "decimalMean": str(base + D(rng.randrange(-80, 100)) / 10),
                "sd": rng.randint(100, 1100),
            }

        add(
            "summary/" + str(i),
            {
                "kind": "t2",
                "sample": summary(),
                "sample2": summary(),
                "decimalNull": "0.125",
                "pooled": bool(i % 2),
            },
        )
    for n, req in [
        (
            "tenth",
            {"kind": "t1", "sample": {"decimalValues": ["1.1", "2.1", "3.1"]}, "decimalNull": "2.1"},
        ),
        (
            "odd-cancel",
            {"kind": "t1", "sample": {"decimalValues": ["1e40", "3", "-1e40"]}, "decimalNull": "0"},
        ),
        (
            "near-34",
            {
                "kind": "t2",
                "sample": {"decimalValues": ["9" * 33 + "8", "9" * 34], "freq": [2, 1]},
                "sample2": {"decimalValues": ["9" * 33 + "8", "9" * 34], "freq": [4, 1]},
            },
        ),
        (
            "huge-n",
            {
                "kind": "t1",
                "sample": {"decimalValues": ["1", "2"], "freq": [50000, 50000]},
                "decimalNull": "1.5",
            },
        ),
        ("n-1", {"kind": "z1", "sample": {"decimalValues": ["4.5"]}, "sigma": 2, "decimalNull": "6"}),
    ]:
        add(n, req)
    for i, req in enumerate(
        [
            {"kind": "t1", "sample": {"decimalValues": ["1", "2"], "freq": f}}
            for f in ([0, 0], [0], [3, 0], [100001, 0], [50000, 50001], [-1, 3], [1.2, 1])
        ]
        + [
            {"kind": "t1", "sample": {"decimalValues": ["1", "2", "NaN"]}},
            {"kind": "t1", "sample": {"decimalValues": ["2", "2"]}},
            {"kind": "z1", "sample": {"n": 4, "decimalMean": "1e90"}, "sigma": 1, "interval": True},
            {
                "kind": "f2",
                "sample": {"decimalValues": ["2", "3"]},
                "sample2": {"decimalValues": ["1", "1"]},
            },
        ]
    ):
        add("reject/" + str(i), req, "refuse")

    return {
        "rows": rows,
        "seed": SEED,
        "inputsSha256": inputs_digest(rows),
        "catalog": sources["sha256"],
        "scipy": scipy.__version__,
        "python": platform.python_version(),
        "relativeTolerance": TOLERANCES,
    }


def score(cases, observations):
    require(len(cases) == len(observations), "Missing observations")
    miss = []
    checks = collections.Counter()
    errors = {}

    def check(t, ok, *detail):
        checks[t] += 1
        if not ok:
            miss.append([c["id"], t, *detail])

    def rel(a, b):
        return float(abs((D(str(a)) - D(str(b))) / D(str(b)))) if D(str(b)) else float(abs(D(str(a))))

    for c, r in zip(cases, observations):
        require(c["id"] == r["id"], "Mismatched observation")
        target = c["target"]
        res = r["response"]
        if "error" in target:
            check("refused", res["ok"] == "false", str(res)[:130])
            continue
        check("success", res["ok"] == "true", res.get("error"))
        if res["ok"] != "true":
            continue
        outp = res["result"]
        location = outp.get("location", {})
        check(
            "treatment",
            outp["inputTreatment"] == "decimal34_moments" and outp["arithmeticTier"] == "mixed",
        )
        for k in ["estimate", "difference"]:
            if k in target:
                a = location[k]
                b = target[k]
                check(k, rel(a, b) <= TOLERANCES["decimal"] if D(b) else D(a) == 0, a, b)
        require(len(outp["sampleMeans"]) == len(outp["samples"]) == len(target["n"]), c["id"])
        for i, s in enumerate(outp["samples"]):
            check("n", s["n"] == target["n"][i])
            a = outp["sampleMeans"][i]
            b = target["sampleMeans"][i]
            check("mean", rel(a, b) < TOLERANCES["decimal"] if D(b) else D(a) == 0, a, b)
            if target["sd"][i] is not None:
                a = s["sd"]
                b = target["sd"][i]
                check("sd", rel(a, b) < TOLERANCES["sd"] if D(b) else a == 0, a, b)
        for k in ["df", "df2", "se", "critical", "statistic", "p", "pooledSd"]:
            if k not in target:
                continue
            a = outp[k]
            b = target[k]
            tol = TOLERANCES.get(k, TOLERANCES["other"])
            error = rel(a, b)
            if error > errors.get(k, (0, 0))[0]:
                errors[k] = (error, c["id"])
            check(k, error <= tol if b else a == 0, a, b, error)
        # A large shared origin can hide a collapsed interval in a relative
        # comparison of endpoints. Check both half-widths instead.
        if "radius" in target:
            center, lo, hi = [D(location[k]) for k in ["estimate", "lower", "upper"]]
            check("order", lo < center < hi)
            for k, v in [("lo", center - lo), ("hi", hi - center)]:
                err = rel(v, target["radius"])
                if err > errors.get(k, (0, 0))[0]:
                    errors[k] = (err, c["id"])
                check(k, err <= TOLERANCES["radius"], str(v), target["radius"], err)
    return {"checks": checks, "total": sum(checks.values()), "largest": errors, "miss": miss}


def main():
    data = json.load(sys.stdin)
    if sys.argv[1:] == ["plan"]:
        result = plan(data)
    elif sys.argv[1:] == ["judge"]:
        inputs = data["plan"]
        require(inputs["relativeTolerance"] == TOLERANCES, "Different tolerance policy")
        require(inputs["inputsSha256"] == inputs_digest(inputs["rows"]), "Changed input")
        result = score(inputs["rows"], data["observations"])
    else:
        raise SystemExit("Use plan or judge")
    print(json.dumps(result, allow_nan=False, separators=(",", ":")))


if __name__ == "__main__":
    main()

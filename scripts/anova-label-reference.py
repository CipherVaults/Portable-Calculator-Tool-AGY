"""Independent ANOVA checks with decimal identifiers and fixed request order.

Python with NumPy and SciPy >= 1.16. No calculator code or observed answers
are read here. Run through anova-label-reference.mjs.
"""
import hashlib
import itertools
import json
import platform
import random
from fractions import Fraction

import numpy as np
import scipy
import scipy.stats as stats

SEED = 62312026


def names(n, variant):
    """Five ordered encodings of the same n different factor levels."""
    if variant == 0:
        return list(range(1, n + 1))
    if variant == 1:
        return [str(10**16 + j) for j in range(n)]
    if variant == 2:
        return [str(-(10**33 + n - j)) for j in range(n)]
    if variant == 3:
        return [str(j - n // 2) for j in range(n)]
    return ["0." + str(10**33 + j) for j in range(n)]


def label(code, idx):
    """Vary spelling within the same level, including negative zero."""
    if isinstance(code, int) or idx % 3 == 0:
        return code
    if code == "0":
        return "-0.000e-3"
    if idx % 3 == 1:
        return code + ("0" if "." in code else ".00")
    if "." in code:
        return code.replace(".", "") + "e-34"
    return code + "0e-1"


def variants(rng, name, position, a, b, y, target):
    indices = list(range(len(a)))
    rng.shuffle(indices)
    for style in range(5):
        levels_a = names(max(a) + 1, style)
        request = dict(
            kind="anova2" if b else "anova1",
            decimalValues=[str(y[i]) for i in indices],
            factorA=[label(levels_a[a[i]], j) for j, i in enumerate(indices)],
        )
        ref = dict(target)
        if b:
            levels_b = names(max(b) + 1, (1 + style % 4) if style else 0)
            request["factorB"] = [label(levels_b[b[i]], j + 1) for j, i in enumerate(indices)]
            ref.update(levelsA=levels_a, levelsB=levels_b)
        elif name == "welch":
            request["welch"] = True
        yield dict(id=f"{name}-{position}-{style}", req=request, ref=ref)


def two_way(rng, i):
    # Complete designs. Six possible A levels, five possible B levels.
    m, n, design = 2 + i % 5, 2 + i % 4, i % 3
    a, b, y = [], [], []
    means = [[0] * m for _ in range(n)]
    for j, k in itertools.product(range(m), range(n)):
        if design == 2:
            count = 1 + rng.randrange(5)
            if j == k == 0:
                count = 3
        else:
            count = 1 if design == 0 else 3
        for v in rng.sample(range(-25, 26), count):
            a.append(j)
            b.append(k)
            y.append(10 * j - 3 * k + v)
        means[k][j] = float(Fraction(sum(y[-count:]), count))

    # Fit nested models independently by least squares. PCT reports
    # sequential sums in A, B, A x B order, including unequal designs.
    observed = np.asarray(y, float)
    size = len(y)

    def rss(columns):
        x = np.asarray(columns, float).T
        residual = observed - x @ np.linalg.lstsq(x, observed, rcond=None)[0]
        return float(residual @ residual)

    intercept = [[1] * size]
    da = [[int(v == level) for v in a] for level in range(1, m)]
    db = [[int(v == level) for v in b] for level in range(1, n)]
    d0 = rss(intercept)
    d1 = rss(intercept + da)
    d2 = rss(intercept + da + db)
    effects = [("factorA", m - 1, d0 - d1), ("factorB", n - 1, d1 - d2)]
    if design:
        products = [[x * y for x, y in zip(c, d)] for c, d in itertools.product(da, db)]
        ess = rss(intercept + da + db + products)
        edf = size - m * n
        effects.append(("interaction", (m - 1) * (n - 1), d2 - ess))
    else:
        # One observation per cell leaves no independent interaction test.
        edf, ess = (m - 1) * (n - 1), d2
    if edf <= 0 or ess <= 1e-8:
        raise ValueError(f"Unusable reference error term for design {i}")
    table = []
    for source, df, ss in effects:
        f = ss / df / (ess / edf)
        table.append(dict(source=source, df=df, ss=ss, f=f, p=float(stats.f.sf(f, df, edf))))
    table.append(dict(source="error", df=edf, ss=ess))
    table.append(dict(source="total", df=size - 1, ss=d0))
    ref = dict(means=means, rows=table, statistic=table[0]["f"], p=table[0]["p"])
    name = ["one-per-cell", "balanced", "unequal"][design]
    yield from variants(rng, name, i, a, b, y, ref)


def cases():
    rng = random.Random(SEED)
    for i in range(60):
        groups = [
            rng.sample(range(-32 + j * 4, 48 + j * 4), 3 + (j + i) % 9)
            for j in range(2 + i % 8)
        ]
        a = [j for j, group in enumerate(groups) for _ in group]
        for name in ("classical", "welch"):
            stat, p = stats.f_oneway(*groups, equal_var=(name == "classical"))
            ref = dict(statistic=float(stat), p=float(p))
            yield from variants(rng, name, i, a, [], sum(groups, []), ref)
    for i in range(84):
        yield from two_way(rng, i)


if __name__ == "__main__":
    rows = list(cases())
    data = json.dumps([(row["id"], row["req"]) for row in rows], separators=(",", ":"))
    plan = dict(seed=SEED, python=platform.python_version(), numpy=np.__version__, scipy=scipy.__version__,
                inputsSha256=hashlib.sha256(data.encode()).hexdigest(), rows=rows)
    print(json.dumps(plan, allow_nan=False, separators=(",", ":")))
